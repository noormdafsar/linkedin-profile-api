import { config } from '../config';
import { logger } from '../logger';
import { AppError, linkedinNotConfigured, profileNotFound } from '../errors';
import { MemoryCache } from '../cache/memoryCache';
import { buildDb, NormalizedDb } from './normalized';
import { endpoints } from './endpoints';
import { voyagerClient, type VoyagerClient } from './client';
import { detectPublicFailure, parsePublicProfileHtml, toPartialResponse } from './publicProfile';
import type { LiResponse } from './types';
import type { ParsedProfileInput } from '../util/url';
import { urnId } from '../util/url';
import {
  findProfileEntity,
  mapCertifications,
  mapContactInfo,
  mapCourses,
  mapEducation,
  mapExperience,
  mapHonors,
  mapLanguages,
  mapProfile,
  mapProjects,
  mapPublications,
  mapSkills,
  mapVolunteer,
} from '../mappers/profile';
import type { ProfileResponse, ProfileSource } from '../schema/profile';

/**
 * Orchestrates the several Voyager calls a complete profile takes, merges them,
 * and degrades cleanly when any one of them is refused.
 *
 * ## Why more than one request
 * No single Voyager endpoint returns everything the profile page shows:
 *
 *  1. `identity/dash/profiles` (FullProfileWithEntities) — the bulk: identity,
 *     about, educations, skills, certifications, languages, honors, projects,
 *     publications, courses, volunteering.
 *  2. `identity/dash/profilePositionGroups` — experience *in rendered order*,
 *     with employer grouping. The positions inside (1) come back unordered.
 *  3. `identity/profiles/{id}/profileContactInfo` — email/phone/websites, gated
 *     on how connected the session is to the member.
 *  4. `identity/profiles/{id}/skillCategory` — endorsement counts.
 *
 * Only (1) is required. Each of (2)-(4) is attempted, and a failure is recorded
 * as a warning rather than propagated, so a profile that hides its contact
 * details still returns 200 with everything else.
 */

export interface FetchProfileOptions {
  refresh?: boolean;
}

interface Attempt {
  source: ProfileSource;
  db: NormalizedDb;
}

export class ProfileService {
  private readonly cache: MemoryCache<ProfileResponse>;

  constructor(private readonly client: VoyagerClient = voyagerClient) {
    this.cache = new MemoryCache<ProfileResponse>(
      config.cache.ttlSeconds * 1000,
      config.cache.maxEntries
    );
  }

  cacheStats() {
    return this.cache.stats();
  }

  async fetchProfile(
    input: ParsedProfileInput,
    options: FetchProfileOptions = {}
  ): Promise<ProfileResponse> {
    const cacheKey = input.publicIdentifier.toLowerCase();

    if (config.cache.enabled && !options.refresh) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        return { ...hit, meta: { ...hit.meta, cached: true, requestedUrl: input.input } };
      }
    }

    const startedAt = Date.now();
    const warnings: string[] = [];
    const response = await this.build(input, warnings, startedAt);

    if (config.cache.enabled && response.meta.completeness === 'full') {
      this.cache.set(cacheKey, response);
    }

    return response;
  }

  /** Raw, unmapped Voyager payload — behind ENABLE_RAW_ENDPOINT. */
  async fetchRaw(input: ParsedProfileInput): Promise<LiResponse> {
    const body = await this.client.fetchJson(endpoints.dashFullProfile(input.publicIdentifier), {
      referer: input.canonicalUrl,
    });
    if (!body) throw profileNotFound(input.publicIdentifier);
    return body;
  }

  /* ────────────────────────────── internals ───────────────────────────── */

  private async build(
    input: ParsedProfileInput,
    warnings: string[],
    startedAt: number
  ): Promise<ProfileResponse> {
    const { publicIdentifier } = input;

    if (!this.client.configured) {
      if (!config.features.publicFallback) throw linkedinNotConfigured();
      warnings.push('No LinkedIn session configured; served from the public page only.');
      return this.publicFallback(input, warnings, startedAt, linkedinNotConfigured());
    }

    let primary: Attempt;
    try {
      primary = await this.fetchPrimary(input, warnings);
    } catch (err) {
      if (config.features.publicFallback && shouldFallBack(err)) {
        warnings.push(`Authenticated fetch failed (${describe(err)}); fell back to the public page.`);
        return this.publicFallback(input, warnings, startedAt, err);
      }
      throw err;
    }

    const sources: ProfileSource[] = [primary.source];
    const profileEntity = findProfileEntity(primary.db, publicIdentifier);

    if (!profileEntity) throw profileNotFound(publicIdentifier);

    const profile = mapProfile(primary.db, profileEntity, publicIdentifier);
    const profileUrnIdValue = urnId(profile.profileUrn);

    /*
     * Supplementary calls are where the anti-scraping risk concentrates.
     * Fetching contact info for someone the account is not connected to is a
     * strong automation signal, and each extra call widens the footprint —
     * LinkedIn revokes sessions for the pattern, not just the volume. So they
     * are skippable: LINKEDIN_MINIMAL_REQUESTS=true gets the profile in a
     * single call, losing contact info, endorsement counts and guaranteed
     * experience ordering.
     *
     * They share the one throttle queue, so they run strictly one at a time.
     */
    const skipSupplementary = config.linkedin.minimalRequests;
    if (skipSupplementary) {
      warnings.push('Minimal-request mode: skipped experience ordering.');
    }

    /*
     * `contactInfo` and `skillCategory` live on the retired legacy family and
     * answer 410 Gone, so calling them costs two guaranteed-failed requests
     * per profile — doubling the very footprint we are trying to keep small.
     * They stay behind a flag purely so the retirement can be re-tested.
     */
    const tryLegacy = config.linkedin.tryLegacyEndpoints;

    const [positionsDb, contactDb, skillsDb] = await Promise.all([
      !skipSupplementary && profileUrnIdValue
        ? this.optional(
            () =>
              this.client.fetchJson(endpoints.dashPositionGroups(profileUrnIdValue), {
                referer: input.canonicalUrl,
                optional: true,
              }),
            'experience ordering',
            warnings
          )
        : Promise.resolve(null),
      tryLegacy
        ? this.optional(
            () =>
              this.client.fetchJson(endpoints.contactInfo(publicIdentifier), {
                referer: input.canonicalUrl,
                optional: true,
              }),
            'contact info',
            warnings
          )
        : Promise.resolve(null),
      tryLegacy
        ? this.optional(
            () =>
              this.client.fetchJson(endpoints.skillCategory(publicIdentifier), {
                referer: input.canonicalUrl,
                optional: true,
              }),
            'skill endorsements',
            warnings
          )
        : Promise.resolve(null),
    ]);

    // Ordered position groups beat the unordered positions in the primary doc.
    let experience = positionsDb ? mapExperience(buildDb(positionsDb)) : [];
    if (experience.length === 0) experience = mapExperience(primary.db);

    let skills = mapSkills(primary.db);
    if (skillsDb) {
      const enriched = mapSkills(buildDb(skillsDb));
      if (enriched.length >= skills.length) skills = enriched;
    }

    const contact = contactDb ? mapContactInfo(buildDb(contactDb)) : undefined;
    if (contactDb) sources.push('voyager-dash');

    const sections = {
      education: mapEducation(primary.db),
      certifications: mapCertifications(primary.db),
      languages: mapLanguages(primary.db),
      projects: mapProjects(primary.db),
      publications: mapPublications(primary.db),
      honors: mapHonors(primary.db),
      courses: mapCourses(primary.db),
      volunteer: mapVolunteer(primary.db),
    };

    if (experience.length === 0) warnings.push('No experience entries were visible to this session.');
    if (sections.education.length === 0) {
      warnings.push('No education entries were visible to this session.');
    }

    return {
      meta: {
        requestedUrl: input.input,
        publicIdentifier: profile.publicIdentifier ?? publicIdentifier,
        canonicalUrl: profile.profileUrl ?? input.canonicalUrl,
        sources: dedupeSources(sources),
        cached: false,
        fetchedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        warnings,
        completeness: 'full',
      },
      profile,
      ...(contact ? { contact } : {}),
      experience,
      skills,
      ...sections,
    };
  }

  /**
   * The dash endpoint first, the legacy `profileView` second. The legacy
   * document is thinner on modern accounts but still answers for some, so it
   * is worth one retry before declaring the profile unreachable.
   */
  private async fetchPrimary(input: ParsedProfileInput, warnings: string[]): Promise<Attempt> {
    const referer = input.canonicalUrl;
    let primaryError: unknown;

    try {
      const body = await this.client.fetchJson(endpoints.dashFullProfile(input.publicIdentifier), {
        referer,
      });
      if (body) {
        const db = buildDb(body);
        if (findProfileEntity(db, input.publicIdentifier)) {
          return { source: 'voyager-dash', db };
        }
        warnings.push('The dash profile endpoint returned no profile entity.');
      }
      primaryError = profileNotFound(input.publicIdentifier);
    } catch (err) {
      if (err instanceof AppError && err.code === 'PROFILE_NOT_FOUND') throw err;
      logger.warn(
        { err: (err as Error)?.message, publicId: input.publicIdentifier },
        'Dash profile endpoint failed'
      );
      warnings.push(`The dash profile endpoint failed (${describe(err)}).`);
      primaryError = err;
    }

    // The legacy view is retired (410), so attempting it normally just burns a
    // request and a rate-limit slot to rediscover that. Behind the flag it is
    // still reachable, for confirming whether the retirement still holds.
    if (!config.linkedin.tryLegacyEndpoints) {
      throw primaryError;
    }

    const legacy = await this.client.fetchJson(endpoints.profileView(input.publicIdentifier), {
      referer,
    });
    if (!legacy) throw profileNotFound(input.publicIdentifier);
    return { source: 'voyager-profile-view', db: buildDb(legacy) };
  }

  /** Run a supplementary call, converting any failure into a warning. */
  private async optional(
    task: () => Promise<LiResponse | null>,
    label: string,
    warnings: string[]
  ): Promise<LiResponse | null> {
    try {
      return await task();
    } catch (err) {
      logger.debug({ label, err: (err as Error)?.message }, 'Optional Voyager call failed');
      warnings.push(`Could not load ${label} (${describe(err)}).`);
      return null;
    }
  }

  private async publicFallback(
    input: ParsedProfileInput,
    warnings: string[],
    startedAt: number,
    originalError: unknown
  ): Promise<ProfileResponse> {
    const html = await this.client.fetchPublicHtml(
      endpoints.publicProfilePage(input.publicIdentifier)
    );
    const parsed = html ? parsePublicProfileHtml(html, input.publicIdentifier) : null;

    if (!parsed) {
      /*
       * Both paths are now exhausted, and the error has to say so.
       *
       * Reporting only the authenticated failure produced a confusing
       * asymmetry: with the same dead session, a public figure came back 200
       * (their logged-out page carries JSON-LD) while an ordinary member came
       * back 502 — identical cause, opposite-looking outcomes, and nothing in
       * the message to explain the difference. The session is still the root
       * cause worth fixing, so the code stays; the detail now covers both legs.
       */
      const reason = html ? detectPublicFailure(html) : 'auth-wall';
      const suffix =
        reason === 'auth-wall'
          ? 'The public-page fallback also returned nothing: LinkedIn shows an auth wall for this profile to logged-out visitors, as it does for most members who are not public figures. Only a working session can read it.'
          : 'The public-page fallback also returned nothing usable — the logged-out page carried no structured profile data.';

      if (originalError instanceof AppError) {
        throw new AppError(originalError.status, originalError.code, originalError.message, {
          details: `${originalError.details ?? ''} ${suffix}`.trim(),
        });
      }
      throw profileNotFound(input.publicIdentifier);
    }

    warnings.push(
      'Partial result: only the logged-out public page was available, so skills, certifications, languages and descriptions are missing.'
    );

    return toPartialResponse(parsed, {
      requestedUrl: input.input,
      publicIdentifier: input.publicIdentifier,
      canonicalUrl: input.canonicalUrl,
      sources: ['public-page'],
      cached: false,
      fetchedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      warnings,
      completeness: 'partial',
    });
  }
}

/**
 * Render an error for a warning string: the code plus whatever specific detail
 * the client attached. Two different upstream conditions can share one code, so
 * the code alone is not enough to act on.
 */
function describe(err: unknown): string {
  if (!(err instanceof AppError)) return 'UNKNOWN';
  const detail = typeof err.details === 'string' ? err.details : undefined;
  return detail ? `${err.code}: ${detail}` : err.code;
}

/** Only session-level failures are worth retrying anonymously. */
function shouldFallBack(err: unknown): boolean {
  if (!(err instanceof AppError)) return true;
  return (
    err.code === 'LINKEDIN_AUTH_FAILED' ||
    err.code === 'LINKEDIN_FORBIDDEN' ||
    err.code === 'LINKEDIN_CHALLENGE' ||
    err.code === 'LINKEDIN_NOT_CONFIGURED' ||
    err.code === 'LINKEDIN_UNAVAILABLE' ||
    err.code === 'LINKEDIN_ENDPOINT_RETIRED' ||
    err.code === 'UPSTREAM_TIMEOUT'
  );
}

function dedupeSources(sources: ProfileSource[]): ProfileSource[] {
  return [...new Set(sources)];
}

export const profileService = new ProfileService();

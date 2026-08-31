import type {
  Education,
  Experience,
  ProfileBasics,
  ProfileResponse,
} from '../schema/profile';
import { prune, str, toDateRange } from '../mappers/primitives';

/**
 * Degraded fallback: parse the *logged-out* profile page.
 *
 * When LinkedIn serves an anonymous visitor it embeds a schema.org JSON-LD
 * block describing the member. It is a fraction of what Voyager returns — no
 * skills, no certifications, no descriptions — but it is enough to keep the API
 * answering when the session cookie expires mid-deployment, and it needs no
 * credentials at all.
 *
 * This path is best-effort by construction: LinkedIn shows an auth-wall to many
 * datacenter IPs, in which case there is no JSON-LD and we return `null`.
 */

interface JsonLdPerson {
  '@type'?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  jobTitle?: string | string[];
  description?: string;
  image?: { contentUrl?: string; '@type'?: string } | string;
  address?: { addressLocality?: string; addressCountry?: string; addressRegion?: string };
  url?: string;
  worksFor?: Array<{ name?: string; member?: JsonLdMember }> | { name?: string };
  alumniOf?: Array<JsonLdOrg> | JsonLdOrg;
  sameAs?: string | string[];
  interactionStatistic?: { userInteractionCount?: number; interactionType?: string };
}

interface JsonLdMember {
  startDate?: string;
  endDate?: string;
  description?: string;
}

interface JsonLdOrg {
  name?: string;
  url?: string;
  member?: JsonLdMember | JsonLdMember[];
  startDate?: string;
  endDate?: string;
}

export interface PublicProfileResult {
  profile: ProfileBasics;
  experience: Experience[];
  education: Education[];
}

const JSON_LD_RE = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/**
 * Why the public page yielded nothing.
 *
 * The distinction matters because the two causes call for different answers.
 * LinkedIn only serves a real logged-out page for profiles it exposes publicly
 * — largely public figures and members who opted in. For everyone else an
 * anonymous visitor gets an auth wall, so "no data" there says nothing about
 * whether the profile exists; it is simply unreadable without a session.
 */
export type PublicFailure = 'auth-wall' | 'no-structured-data';

const AUTH_WALL_MARKERS = [
  /authwall/i,
  /\/uas\/login/i,
  /join now to see/i,
  /sign in to view/i,
  /<title>[^<]*sign\s*up[^<]*<\/title>/i,
];

export function detectPublicFailure(html: string): PublicFailure {
  return AUTH_WALL_MARKERS.some((marker) => marker.test(html))
    ? 'auth-wall'
    : 'no-structured-data';
}

export function parsePublicProfileHtml(
  html: string,
  publicId: string
): PublicProfileResult | null {
  const person = findPerson(html);
  if (!person) return null;

  const fullName = unmask(person.name);
  const [derivedFirst, ...derivedRest] = (fullName ?? '').split(' ');

  const profile = prune<ProfileBasics>({
    publicIdentifier: publicId,
    profileUrl: `https://www.linkedin.com/in/${encodeURIComponent(publicId)}/`,
    firstName: unmask(person.givenName) ?? str(derivedFirst),
    lastName: unmask(person.familyName) ?? str(derivedRest.join(' ')),
    fullName,
    headline: firstOf(person.jobTitle),
    summary: unmask(person.description),
    location: buildLocation(person),
    photo: buildPhoto(person),
    followerCount:
      typeof person.interactionStatistic?.userInteractionCount === 'number'
        ? person.interactionStatistic.userInteractionCount
        : undefined,
    supportedLocales: [],
  });

  return {
    profile,
    experience: buildExperience(person),
    education: buildEducation(person),
  };
}

/** Assemble the partial-completeness response the router returns for this path. */
export function toPartialResponse(
  result: PublicProfileResult,
  meta: ProfileResponse['meta']
): ProfileResponse {
  return {
    meta,
    profile: result.profile,
    experience: result.experience,
    education: result.education,
    skills: [],
    certifications: [],
    languages: [],
    projects: [],
    publications: [],
    honors: [],
    courses: [],
    volunteer: [],
  };
}

/* ─────────────────────────────── internals ─────────────────────────────── */

function findPerson(html: string): JsonLdPerson | null {
  JSON_LD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = JSON_LD_RE.exec(html)) !== null) {
    const body = match[1];
    if (!body) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(body.trim());
    } catch {
      continue;
    }

    // LinkedIn wraps the person inside an @graph alongside the Organization,
    // BreadcrumbList and WebPage nodes.
    const candidates: unknown[] = [];
    const push = (value: unknown) => {
      if (Array.isArray(value)) candidates.push(...value);
      else if (value) candidates.push(value);
    };

    push(parsed);
    if (parsed && typeof parsed === 'object' && '@graph' in (parsed as object)) {
      push((parsed as { '@graph'?: unknown })['@graph']);
    }

    for (const candidate of candidates) {
      if (candidate && typeof candidate === 'object') {
        const node = candidate as JsonLdPerson;
        if (node['@type'] === 'Person' && (node.name || node.givenName)) return node;
      }
    }
  }

  return null;
}

function firstOf(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return unmask(value[0]);
  return unmask(value);
}

/**
 * LinkedIn redacts job titles and some company names for logged-out visitors,
 * replacing them with runs of asterisks ("********"). Reporting that verbatim
 * would be worse than reporting nothing, so those values are dropped.
 */
function unmask(value: unknown): string | undefined {
  const text = str(value);
  if (!text) return undefined;
  return /^[*\s·]+$/.test(text) ? undefined : text;
}

function buildLocation(person: JsonLdPerson): ProfileBasics['location'] {
  const address = person.address;
  if (!address) return undefined;

  const locality = unmask(address.addressLocality);
  const region = unmask(address.addressRegion);
  const country = unmask(address.addressCountry);

  // `addressLocality` is inconsistent: sometimes just a city ("Seattle"), and
  // sometimes the whole rendered line ("Seattle, Washington, United States").
  // In the latter case it is already the complete location, and `addressCountry`
  // is a two-letter code that would append as a redundant ", US". So a
  // comma-bearing locality is taken as authoritative and split for its parts.
  if (locality?.includes(',')) {
    const segments = locality.split(',').map((s) => s.trim()).filter(Boolean);
    return prune({
      full: locality,
      city: segments[0],
      state: segments.length > 2 ? segments[1] : region,
      country: segments.length > 1 ? segments[segments.length - 1] : country,
    });
  }

  const parts = [locality, region, country].filter((p): p is string => Boolean(p));
  if (parts.length === 0) return undefined;

  return prune({
    full: parts.join(', '),
    city: locality,
    state: region,
    country,
  });
}

function buildPhoto(person: JsonLdPerson): ProfileBasics['photo'] {
  const image = person.image;
  const url = typeof image === 'string' ? str(image) : str(image?.contentUrl);
  if (!url) return undefined;
  return { url, artifacts: [{ url }] };
}

function buildExperience(person: JsonLdPerson): Experience[] {
  const employers = Array.isArray(person.worksFor)
    ? person.worksFor
    : person.worksFor
      ? [person.worksFor]
      : [];

  return employers
    .map((employer) => {
      const name = unmask((employer as JsonLdOrg).name);
      if (!name) return undefined;
      const member = normaliseMember((employer as JsonLdOrg).member);
      return prune<Experience>({
        title: unmask(member?.description) ?? firstOf(person.jobTitle),
        company: { name },
        dates: toDateRange({
          start: isoToLiDate(member?.startDate ?? (employer as JsonLdOrg).startDate),
          end: isoToLiDate(member?.endDate ?? (employer as JsonLdOrg).endDate),
        }),
        skills: [],
      }) as Experience;
    })
    .filter((e): e is Experience => Boolean(e));
}

function buildEducation(person: JsonLdPerson): Education[] {
  const schools = Array.isArray(person.alumniOf)
    ? person.alumniOf
    : person.alumniOf
      ? [person.alumniOf]
      : [];

  return schools
    .map((school) => {
      const name = unmask(school.name);
      if (!name) return undefined;
      const member = normaliseMember(school.member);
      return prune<Education>({
        school: name,
        schoolUrl: str(school.url),
        degree: unmask(member?.description),
        dates: toDateRange({
          start: isoToLiDate(member?.startDate ?? school.startDate),
          end: isoToLiDate(member?.endDate ?? school.endDate),
        }),
      }) as Education;
    })
    .filter((e): e is Education => Boolean(e));
}

function normaliseMember(member: JsonLdMember | JsonLdMember[] | undefined): JsonLdMember | undefined {
  if (Array.isArray(member)) return member[0];
  return member;
}

/** JSON-LD carries ISO strings; our date mapper speaks LinkedIn's part-wise shape. */
function isoToLiDate(iso: string | undefined): { year?: number; month?: number; day?: number } | undefined {
  const value = str(iso);
  if (!value) return undefined;
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(value);
  if (!match) return undefined;
  const [, year, month, day] = match;
  return prune({
    year: year ? Number(year) : undefined,
    month: month ? Number(month) : undefined,
    day: day ? Number(day) : undefined,
  });
}

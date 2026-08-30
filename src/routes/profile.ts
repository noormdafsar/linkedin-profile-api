import { Router, type Response } from 'express';
import { config } from '../config';
import { badRequest, notFound } from '../errors';
import { asyncHandler, requireApiKey, apiRateLimit } from '../middleware';
import { profileService } from '../linkedin/profileService';
import { parseProfileInput } from '../util/url';
import { ProfileBodySchema, ProfileQuerySchema, type ProfileResponse } from '../schema/profile';

export const profileRouter = Router();

profileRouter.use(apiRateLimit, requireApiKey);

/**
 * `GET /api/v1/profile?url=https://www.linkedin.com/in/<name>`
 *
 * The primary endpoint. `username` is accepted as an alias so a bare vanity
 * name works too, and `refresh=true` bypasses the response cache.
 */
profileRouter.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const query = ProfileQuerySchema.parse(req.query);
    const target = query.url ?? query.username;

    if (!target) {
      throw badRequest(
        'Provide a LinkedIn profile URL via the `url` query parameter, e.g. /api/v1/profile?url=https://www.linkedin.com/in/williamhgates'
      );
    }

    const input = parseProfileInput(target);
    const profile = await profileService.fetchProfile(input, { refresh: query.refresh });

    applyCacheHeaders(res, profile);
    res.json(query.compact ? compact(profile) : profile);
  })
);

/**
 * `POST /api/v1/profile` with `{ "url": "..." }`.
 *
 * Same semantics as the GET, for callers that would rather not URL-encode a
 * profile link into a query string.
 */
profileRouter.post(
  '/profile',
  asyncHandler(async (req, res) => {
    const body = ProfileBodySchema.parse(req.body ?? {});
    const target = body.url ?? body.username;

    if (!target) {
      throw badRequest('Request body must contain a `url` field with a LinkedIn profile URL.');
    }

    const input = parseProfileInput(target);
    const profile = await profileService.fetchProfile(input, { refresh: body.refresh });

    applyCacheHeaders(res, profile);
    res.json(body.compact ? compact(profile) : profile);
  })
);

/**
 * `GET /api/v1/profile/raw?url=...` — the untouched Voyager payload.
 *
 * Off by default. It is the fastest way to diagnose a mapping gap after
 * LinkedIn changes a decorationId, but it leaks LinkedIn's internal shape, so
 * it stays behind ENABLE_RAW_ENDPOINT.
 */
profileRouter.get(
  '/profile/raw',
  asyncHandler(async (req, res) => {
    if (!config.features.rawEndpoint) {
      throw notFound('The raw endpoint is disabled. Set ENABLE_RAW_ENDPOINT=true to enable it.');
    }

    const query = ProfileQuerySchema.parse(req.query);
    const target = query.url ?? query.username;
    if (!target) throw badRequest('Provide a LinkedIn profile URL via the `url` query parameter.');

    const input = parseProfileInput(target);
    res.json(await profileService.fetchRaw(input));
  })
);

function applyCacheHeaders(res: Response, profile: ProfileResponse): void {
  res.setHeader('X-Cache', profile.meta.cached ? 'HIT' : 'MISS');
  res.setHeader('X-Profile-Completeness', profile.meta.completeness);

  // Only advertise cacheability for complete results. A partial response is a
  // symptom of a degraded session, and pinning it in a CDN would keep serving
  // the degraded answer long after the session is repaired.
  if (config.cache.enabled && profile.meta.completeness === 'full') {
    res.setHeader('Cache-Control', `public, max-age=${config.cache.ttlSeconds}`);
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
}

/** Drop empty sections so small profiles produce small payloads. */
function compact(profile: ProfileResponse): Partial<ProfileResponse> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(profile)) {
    if (Array.isArray(value) && value.length === 0) continue;
    if (value === undefined) continue;
    out[key] = value;
  }
  return out as Partial<ProfileResponse>;
}

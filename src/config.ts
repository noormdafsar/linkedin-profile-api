import 'dotenv/config';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizeCookieString } from './util/cookies';

/**
 * Environment parsing. Anything that is required to run is validated here so
 * the process fails loudly at boot instead of mysteriously at request time.
 */

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return def;
      return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
    });

const int = (def: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? def : Number(v)))
    .pipe(z.number().int().min(min));

const csv = () =>
  z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: int(8080, 1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().default('*'),

  API_KEY: csv(),

  LINKEDIN_LI_AT: z.string().optional().default(''),
  LINKEDIN_JSESSIONID: z.string().optional().default(''),
  LINKEDIN_EXTRA_COOKIES: z.string().optional().default(''),
  LINKEDIN_LOCALE: z.string().default('en_US'),

  PROXY_URL: z.string().optional().default(''),

  LINKEDIN_MIN_REQUEST_INTERVAL_MS: int(1500),
  LINKEDIN_TIMEOUT_MS: int(20_000, 1000),
  LINKEDIN_MAX_RETRIES: int(2),
  LINKEDIN_SESSION_COOLDOWN_MS: int(600_000),

  CACHE_TTL_SECONDS: int(900),
  CACHE_MAX_ENTRIES: int(500),

  RATE_LIMIT_WINDOW_MS: int(60_000, 1000),
  RATE_LIMIT_MAX: int(20, 1),

  ENABLE_RAW_ENDPOINT: bool(false),
  LINKEDIN_MINIMAL_REQUESTS: bool(false),
  LINKEDIN_TRY_LEGACY_ENDPOINTS: bool(false),
  ENABLE_PUBLIC_FALLBACK: bool(true),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:\n', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

/** `JSESSIONID` arrives from the browser wrapped in literal double quotes. */
const jsessionid = env.LINKEDIN_JSESSIONID.replace(/^"+|"+$/g, '').trim();
const liAt = env.LINKEDIN_LI_AT.trim();

/*
 * The supporting cookies pass through a normaliser because `.env` quoting
 * mangles them so easily — see util/cookies.ts. Repairs and drops are kept so
 * `npm run diagnose` can report what it had to fix rather than hiding it.
 */
const extraCookies = normalizeCookieString(env.LINKEDIN_EXTRA_COOKIES);

/**
 * A short, non-reversible fingerprint of the loaded cookie set.
 *
 * A long-running server reads `.env` once, at boot. Editing the file after that
 * changes nothing until it restarts — so `npm run diagnose` (a fresh process)
 * can report a healthy session while the server is still presenting the old,
 * revoked one, and the two disagree with no way to see why. Printing this at
 * boot, in diagnose, and on /health/session makes the comparison a glance:
 * same fingerprint means same cookies, different means the server is stale.
 *
 * Eight hex characters is far too little to attack the cookie with and plenty
 * to tell two cookie sets apart.
 */
const sessionFingerprint = createHash('sha256')
  .update(`${liAt}|${jsessionid}|${extraCookies.value}`)
  .digest('hex')
  .slice(0, 8);

export const config = {
  env: env.NODE_ENV,
  isProd: env.NODE_ENV === 'production',
  port: env.PORT,
  logLevel: env.LOG_LEVEL,
  corsOrigin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((s) => s.trim()),

  apiKeys: env.API_KEY,
  /** When no API_KEY is configured the API is intentionally open. */
  get authEnabled() {
    return env.API_KEY.length > 0;
  },

  linkedin: {
    liAt,
    jsessionid,
    extraCookies: extraCookies.value,
    extraCookieNames: extraCookies.names,
    extraCookieRepairs: extraCookies.repaired,
    extraCookieDrops: extraCookies.dropped,
    extraCookieNameless: extraCookies.nameless,
    fingerprint: sessionFingerprint,
    locale: env.LINKEDIN_LOCALE,
    minRequestIntervalMs: env.LINKEDIN_MIN_REQUEST_INTERVAL_MS,
    timeoutMs: env.LINKEDIN_TIMEOUT_MS,
    maxRetries: env.LINKEDIN_MAX_RETRIES,
    /**
     * How long to stop calling Voyager after LinkedIn rejects the session.
     * Repeated failures from one IP are an abuse signal in their own right.
     */
    sessionCooldownMs: env.LINKEDIN_SESSION_COOLDOWN_MS,
    /**
     * Fetch the profile with a single Voyager call, skipping the
     * supplementary ones. Fewer requests per profile means a much smaller
     * anti-scraping footprint, at the cost of contact info, endorsement
     * counts and guaranteed experience ordering.
     */
    minimalRequests: env.LINKEDIN_MINIMAL_REQUESTS,
    /**
     * Call the retired `/identity/profiles/{id}/*` endpoints anyway. They
     * answer 410 Gone as of August 2026, so this exists only to re-test
     * whether the retirement was reversed — not for normal operation.
     */
    tryLegacyEndpoints: env.LINKEDIN_TRY_LEGACY_ENDPOINTS,
    /** A Voyager (authenticated) fetch is only possible with both cookies. */
    get configured() {
      return liAt.length > 0 && jsessionid.length > 0;
    },
  },

  proxyUrl: env.PROXY_URL.trim(),

  cache: {
    ttlSeconds: env.CACHE_TTL_SECONDS,
    maxEntries: env.CACHE_MAX_ENTRIES,
    get enabled() {
      return env.CACHE_TTL_SECONDS > 0 && env.CACHE_MAX_ENTRIES > 0;
    },
  },

  rateLimit: {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
  },

  features: {
    rawEndpoint: env.ENABLE_RAW_ENDPOINT,
    publicFallback: env.ENABLE_PUBLIC_FALLBACK,
  },
} as const;

export type Config = typeof config;

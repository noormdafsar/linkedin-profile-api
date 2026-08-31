/**
 * Typed application errors. Every error that reaches the client is one of
 * these, so the JSON error shape is uniform and the HTTP status is deliberate.
 */
export type ErrorCode =
  | 'BAD_REQUEST'
  | 'INVALID_PROFILE_URL'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'PROFILE_NOT_FOUND'
  | 'PROFILE_PRIVATE'
  | 'LINKEDIN_NOT_CONFIGURED'
  | 'LINKEDIN_AUTH_FAILED'
  | 'LINKEDIN_FORBIDDEN'
  | 'LINKEDIN_RATE_LIMITED'
  | 'LINKEDIN_CHALLENGE'
  | 'LINKEDIN_ENDPOINT_RETIRED'
  | 'LINKEDIN_UNAVAILABLE'
  | 'UPSTREAM_TIMEOUT'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;
  /** Advertised to the client via `Retry-After` when present. */
  readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    opts: { details?: unknown; retryAfterSeconds?: number; cause?: unknown } = {}
  ) {
    super(message, { cause: opts.cause });
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = opts.details;
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'BAD_REQUEST', message, { details });

export const invalidProfileUrl = (message: string, details?: unknown) =>
  new AppError(400, 'INVALID_PROFILE_URL', message, { details });

export const unauthorized = (message = 'Missing or invalid API key.') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const profileNotFound = (identifier: string) =>
  new AppError(404, 'PROFILE_NOT_FOUND', `No LinkedIn profile found for "${identifier}".`);

export const notFound = (message = 'Resource not found.') => new AppError(404, 'NOT_FOUND', message);

export const linkedinNotConfigured = () =>
  new AppError(
    503,
    'LINKEDIN_NOT_CONFIGURED',
    'The server has no LinkedIn session configured. Set LINKEDIN_LI_AT and LINKEDIN_JSESSIONID.'
  );

export const linkedinAuthFailed = (detail?: string) =>
  new AppError(
    502,
    'LINKEDIN_AUTH_FAILED',
    'The configured LinkedIn session was rejected — the li_at cookie is likely expired or revoked. Refresh it and redeploy.',
    { details: detail }
  );

/**
 * Voyager answered 403: authenticated, but refused.
 *
 * Almost always the CSRF pairing. `csrf-token` must equal the `JSESSIONID`
 * cookie exactly, and both are reissued on every fresh login — so a new
 * `li_at` paired with a `JSESSIONID` copied earlier fails here even though
 * neither value is individually wrong.
 */
export const linkedinForbidden = () =>
  new AppError(
    502,
    'LINKEDIN_FORBIDDEN',
    'LinkedIn authenticated the request but refused it (403). The usual cause is a JSESSIONID that does not match the li_at it was paired with — both are reissued on every login, so they must be copied together.',
    {
      details:
        'Re-copy all five cookies in one go from one logged-in tab: li_at, JSESSIONID, bcookie, bscookie, lidc. Run `npm run diagnose` to confirm. If it persists, open linkedin.com in a browser and check the account is not being asked to verify itself.',
    }
  );

export const linkedinRateLimited = (retryAfterSeconds = 60) =>
  new AppError(
    429,
    'LINKEDIN_RATE_LIMITED',
    'LinkedIn is throttling this session. Slow down and retry shortly.',
    { retryAfterSeconds }
  );

export const linkedinChallenge = () =>
  new AppError(
    502,
    'LINKEDIN_CHALLENGE',
    'LinkedIn served a security checkpoint/CAPTCHA for this session. Log in from a browser on the same IP to clear it.'
  );

/**
 * LinkedIn answered 410 Gone: the endpoint itself has been withdrawn. Not a
 * session problem and not transient — the client has to move to a newer
 * endpoint, so this is reported separately from a generic upstream failure.
 */
export const linkedinEndpointRetired = (endpoint: string) =>
  new AppError(
    502,
    'LINKEDIN_ENDPOINT_RETIRED',
    `LinkedIn has retired the endpoint ${endpoint} (410 Gone). It needs replacing in src/linkedin/endpoints.ts.`
  );

export const linkedinUnavailable = (detail?: string) =>
  new AppError(502, 'LINKEDIN_UNAVAILABLE', 'LinkedIn returned an unexpected response.', {
    details: detail,
  });

export const upstreamTimeout = () =>
  new AppError(504, 'UPSTREAM_TIMEOUT', 'Timed out while talking to LinkedIn.');

export const internalError = (cause?: unknown) =>
  new AppError(500, 'INTERNAL_ERROR', 'Unexpected server error.', { cause });

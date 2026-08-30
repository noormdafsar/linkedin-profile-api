import type { ApiErrorBody, HealthSession, ProfileResponse } from './types';

/**
 * Thin client over the API. Same-origin in production (Express serves this
 * bundle); proxied by Vite in dev, so the request path is identical either way
 * and there is no base-URL branching to get wrong.
 */

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Human-facing explanation per error code.
 *
 * The server's messages are written for an operator ("refresh the cookie and
 * redeploy"); a visitor to the page can do none of those things, so each code
 * is restated in terms of what it means *for them*.
 */
export const ERROR_GUIDANCE: Record<string, string> = {
  INVALID_PROFILE_URL:
    'That does not look like a LinkedIn member profile. It needs to be a /in/ URL — company and school pages are not supported.',
  BAD_REQUEST: 'The request was missing something. Check the URL and try again.',
  PROFILE_NOT_FOUND:
    'No profile came back for that URL. Either it does not exist, or it is restricted to the member’s own network.',
  RATE_LIMITED: 'This demo limits how often it can be called. Give it a minute.',
  LINKEDIN_RATE_LIMITED:
    'LinkedIn is throttling the server’s session right now. This is a limit on the backend account, not on you.',
  LINKEDIN_AUTH_FAILED:
    'The server’s LinkedIn session was rejected — LinkedIn revokes sessions used from datacenter IPs. The operator needs to refresh the cookie.',
  LINKEDIN_CHALLENGE:
    'LinkedIn served a security checkpoint to the server’s session. It needs clearing from a browser.',
  LINKEDIN_NOT_CONFIGURED:
    'This deployment has no LinkedIn session configured, so only public data is available.',
  LINKEDIN_ENDPOINT_RETIRED:
    'LinkedIn withdrew the endpoint this data came from. The API needs pointing at its replacement.',
  LINKEDIN_UNAVAILABLE: 'LinkedIn returned something unexpected. Usually transient — try again.',
  UPSTREAM_TIMEOUT: 'LinkedIn did not respond in time. Try again.',
  INTERNAL_ERROR: 'Something broke on the server. That one is on us.',
};

async function parseError(response: Response): Promise<ApiError> {
  let body: ApiErrorBody | undefined;
  try {
    body = (await response.json()) as ApiErrorBody;
  } catch {
    /* a non-JSON error body is still an error; fall through to the default */
  }

  const code = body?.error?.code ?? 'INTERNAL_ERROR';
  const message = body?.error?.message ?? `Request failed with status ${response.status}.`;
  return new ApiError(response.status, code, message, body?.error?.details);
}

export async function fetchProfile(
  url: string,
  opts: { refresh?: boolean; signal?: AbortSignal } = {}
): Promise<ProfileResponse> {
  const params = new URLSearchParams({ url });
  if (opts.refresh) params.set('refresh', 'true');

  const response = await fetch(`/api/v1/profile?${params}`, {
    headers: { accept: 'application/json' },
    signal: opts.signal ?? null,
  });

  if (!response.ok) throw await parseError(response);
  return (await response.json()) as ProfileResponse;
}

/**
 * Session health. Returns `null` rather than throwing: the banner that uses it
 * is informational, and a failed health check must never break the page.
 */
export async function fetchSessionHealth(): Promise<HealthSession | null> {
  try {
    const response = await fetch('/health/session', { headers: { accept: 'application/json' } });
    // 503 is a *valid* answer here — it means the session is degraded, which is
    // exactly what the banner exists to report.
    return (await response.json()) as HealthSession;
  } catch {
    return null;
  }
}

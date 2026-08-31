import { ProxyAgent, type Dispatcher } from 'undici';
import { config } from '../config';
import { logger } from '../logger';
import {
  linkedinAuthFailed,
  linkedinChallenge,
  linkedinEndpointRetired,
  linkedinForbidden,
  linkedinNotConfigured,
  linkedinRateLimited,
  linkedinUnavailable,
  profileNotFound,
  upstreamTimeout,
  AppError,
} from '../errors';
import { backoffDelay, sleep, ThrottleQueue } from '../util/async';
import { LINKEDIN_ORIGIN } from './endpoints';
import type { LiResponse } from './types';

/**
 * Authenticated HTTP client for LinkedIn's Voyager API.
 *
 * ## How the auth actually works
 * Voyager does not use OAuth or bearer tokens. It trusts the same cookies the
 * web app holds, plus one anti-CSRF echo:
 *
 *   Cookie:      li_at=<session>; JSESSIONID="ajax:1234..."
 *   csrf-token:  ajax:1234...        <- JSESSIONID, quotes stripped
 *
 * `li_at` is the actual session (valid ~1 year). `JSESSIONID` is echoed back in
 * the `csrf-token` header; a mismatch is a hard 403. Add
 * `x-restli-protocol-version: 2.0.0` so Rest.li parses the List(...)-style
 * query grammar, and the `accept` header that selects the normalised graph
 * encoding instead of a deeply nested document.
 *
 * ## Looking like a browser rather than a bot
 * - Every request carries a plausible Host, Referer, sec-fetch-* and
 *   user-agent, because Voyager 400s on a missing Host and scores the rest.
 * - All calls funnel through one {@link ThrottleQueue} so concurrent API
 *   requests can never burst against LinkedIn.
 * - Redirects are *not* followed: a 302 to /checkpoint/... or /uas/login is how
 *   LinkedIn signals "expired session" or "prove you are human", and following
 *   it would turn a diagnosable failure into an HTML 200.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/**
 * The one place Voyager request headers are defined.
 *
 * `diagnose` and the server both call this, and that is the point. They used to
 * build their own header sets, which meant a green diagnosis proved nothing
 * about what the server would send — and in practice the two diverged enough
 * that one survived where the other got its session revoked.
 *
 * ## What is deliberately *not* sent
 * `x-li-track` and `x-li-page-instance` were included as guesses at looking
 * more browser-like. The evidence went the other way: request sets carrying
 * them had sessions revoked, while the same calls without them survived. A
 * hand-written `x-li-track` pins a `clientVersion` that goes stale the moment
 * LinkedIn ships a release, so it advertises an inconsistency rather than
 * hiding one. Absent beats wrong; leave them out unless there is evidence.
 */
export function buildVoyagerHeaders(
  opts: FetchOptions & { cookie: string }
): Record<string, string> {
  return {
    accept: 'application/vnd.linkedin.normalized+json+2.1',
    'accept-language': 'en-US,en;q=0.9',
    'csrf-token': config.linkedin.jsessionid,
    'x-restli-protocol-version': '2.0.0',
    'x-li-lang': config.linkedin.locale,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'user-agent': USER_AGENT,
    // Voyager returns "400 invalid hostname" without an explicit Host.
    host: 'www.linkedin.com',
    referer: opts.referer ?? `${LINKEDIN_ORIGIN}/feed/`,
    cookie: opts.cookie,
    ...opts.headers,
  };
}

/** The cookie header, exported so `diagnose` sends byte-identical requests. */
export function buildCookieHeader(): string {
  const parts = [`li_at=${config.linkedin.liAt}`, `JSESSIONID="${config.linkedin.jsessionid}"`];
  if (config.linkedin.extraCookies) parts.push(config.linkedin.extraCookies);
  return parts.join('; ');
}

export interface FetchOptions {
  /** Sent as `Referer`; LinkedIn cross-checks it against the resource. */
  referer?: string;
  /** Extra headers merged last. */
  headers?: Record<string, string>;
  /** Treat 404 as "no data" and resolve to `null` instead of throwing. */
  optional?: boolean;
  /** Bypass the revoked-session breaker — used by health checks to probe recovery. */
  force?: boolean;
}

export class VoyagerClient {
  private readonly queue = new ThrottleQueue(config.linkedin.minRequestIntervalMs);
  private readonly dispatcher?: Dispatcher;

  /**
   * Circuit breaker for a revoked session.
   *
   * Once LinkedIn rejects the cookie, every later call carries the same dead
   * cookie and will be rejected identically. Sending them anyway is not merely
   * wasted work: repeated authentication failures from one IP are themselves
   * an abuse signal, so a dead session left unchecked digs the hole deeper for
   * whatever cookie replaces it. After a rejection, requests short-circuit for
   * a cooldown and callers fall through to the public path immediately.
   */
  private circuit: { openUntil: number; error: AppError | null } = {
    openUntil: 0,
    error: null,
  };

  constructor() {
    if (config.proxyUrl) {
      this.dispatcher = new ProxyAgent(config.proxyUrl);
      logger.info({ proxy: redactProxy(config.proxyUrl) }, 'Routing LinkedIn traffic through proxy');
    }
  }

  get configured(): boolean {
    return config.linkedin.configured;
  }

  /**
   * The cookie header LinkedIn's own web client would send.
   *
   * `li_at` and `JSESSIONID` are what authenticate the call, but a browser
   * never sends them alone — `bcookie`, `bscookie` and `lidc` always ride
   * along. A request carrying only the first two is a detectable anomaly, and
   * LinkedIn's response is to *revoke* the session rather than merely refuse
   * the request. Hence `LINKEDIN_EXTRA_COOKIES`: it is not cosmetic.
   */
  private cookieHeader(): string {
    return buildCookieHeader();
  }

  private baseHeaders(opts: FetchOptions): Record<string, string> {
    return buildVoyagerHeaders({ ...opts, cookie: this.cookieHeader() });
  }

  /**
   * Fetch a Voyager JSON endpoint. Resolves to the parsed body, or `null` when
   * `optional` is set and LinkedIn has nothing for that resource.
   */
  async fetchJson(url: string, opts: FetchOptions = {}): Promise<LiResponse | null> {
    if (!this.configured) throw linkedinNotConfigured();

    // Fail fast on a known-dead session rather than spending a request, the
    // throttle slot and another authentication failure to relearn it.
    const open = this.circuitOpen();
    if (open && !opts.force) throw open;

    return this.queue.run(async () => {
      let lastError: unknown;

      for (let attempt = 0; attempt <= config.linkedin.maxRetries; attempt++) {
        if (attempt > 0) await sleep(backoffDelay(attempt));

        try {
          const result = await this.attempt(url, opts);
          this.closeCircuit();
          return result;
        } catch (err) {
          lastError = err;
          if (err instanceof AppError) {
            this.recordFailure(err);
            // Only transient upstream conditions are worth retrying. Auth
            // failures, challenges and 404s will not improve on a second try.
            if (!isRetryable(err)) throw err;
          }
          logger.warn(
            { url: shortUrl(url), attempt, err: (err as Error)?.message },
            'Voyager request failed, retrying'
          );
        }
      }

      throw lastError instanceof AppError
        ? lastError
        : linkedinUnavailable((lastError as Error)?.message);
    });
  }

  /** The stored error while the breaker is open, else `undefined`. */
  private circuitOpen(): AppError | undefined {
    if (this.circuit.openUntil > Date.now() && this.circuit.error) return this.circuit.error;
    return undefined;
  }

  /** A rejected or challenged session is dead for every later call too. */
  private recordFailure(err: AppError): void {
    const fatal = ['LINKEDIN_AUTH_FAILED', 'LINKEDIN_CHALLENGE', 'LINKEDIN_FORBIDDEN'];
    if (!fatal.includes(err.code)) return;
    if (this.circuit.openUntil > Date.now()) return;

    this.circuit = {
      openUntil: Date.now() + config.linkedin.sessionCooldownMs,
      error: err,
    };
    logger.error(
      { code: err.code, cooldownMs: config.linkedin.sessionCooldownMs },
      'LinkedIn session rejected — pausing Voyager calls until a fresh cookie is deployed'
    );
  }

  private closeCircuit(): void {
    if (this.circuit.error) {
      logger.info('LinkedIn session is working again — resuming Voyager calls');
    }
    this.circuit = { openUntil: 0, error: null };
  }

  /** Breaker state, surfaced by `/health/session`. */
  sessionState(): { healthy: boolean; retryInSeconds?: number; reason?: string } {
    const open = this.circuitOpen();
    if (!open) return { healthy: true };
    return {
      healthy: false,
      retryInSeconds: Math.ceil((this.circuit.openUntil - Date.now()) / 1000),
      reason: open.message,
    };
  }

  private async attempt(url: string, opts: FetchOptions): Promise<LiResponse | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.linkedin.timeoutMs);
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: this.baseHeaders(opts),
        redirect: 'manual',
        signal: controller.signal,
        // undici honours a per-request dispatcher; the DOM typings omit it.
        ...(this.dispatcher ? ({ dispatcher: this.dispatcher } as object) : {}),
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw upstreamTimeout();
      throw linkedinUnavailable(`Network error: ${(err as Error)?.message}`);
    } finally {
      clearTimeout(timer);
    }

    logger.debug(
      { url: shortUrl(url), status: response.status, ms: Date.now() - startedAt },
      'Voyager response'
    );

    this.assertNotChallenged(response, url);

    if (response.status === 404) {
      if (opts.optional) return null;
      throw profileNotFound(shortUrl(url));
    }

    /*
     * 401 and 403 are different failures and want different remedies.
     *
     * 401 — the request was not authenticated: `li_at` is missing or invalid.
     *
     * 403 — the request *was* authenticated but refused. Overwhelmingly this
     * is the CSRF check: Voyager requires the `csrf-token` header to equal the
     * `JSESSIONID` cookie, and both rotate on every fresh login. Refreshing
     * only one of the pair — or pairing a new `li_at` with a stale
     * `JSESSIONID` — produces exactly this. Reporting it as "the cookie
     * expired, refresh li_at" sends you to fix the half that is already fine.
     */
    if (response.status === 401) {
      throw linkedinAuthFailed('Voyager returned 401 — the request was not authenticated.');
    }

    if (response.status === 403) {
      throw linkedinForbidden();
    }

    // 410 Gone is LinkedIn retiring an endpoint outright — as it has done to
    // the legacy `profileView`. Distinct from 404 (this member has no such
    // resource) and never worth retrying, so say so plainly.
    if (response.status === 410) {
      throw linkedinEndpointRetired(shortUrl(url));
    }

    // 999 is LinkedIn's bespoke "request denied" anti-scraping status.
    if (response.status === 429 || response.status === 999) {
      const retryAfter = Number(response.headers.get('retry-after')) || 60;
      throw linkedinRateLimited(retryAfter);
    }

    if (response.status >= 500) {
      throw linkedinUnavailable(`Voyager returned ${response.status}.`);
    }

    if (!response.ok) {
      const body = await safeText(response);
      throw linkedinUnavailable(`Voyager returned ${response.status}: ${body.slice(0, 200)}`);
    }

    const text = await safeText(response);
    if (!text.trim()) {
      if (opts.optional) return null;
      throw linkedinUnavailable('Voyager returned an empty body.');
    }

    let parsed: LiResponse;
    try {
      parsed = JSON.parse(text) as LiResponse;
    } catch {
      // A 200 that is HTML means we were silently handed a login wall.
      if (/^\s*</.test(text)) throw linkedinAuthFailed('Voyager returned HTML instead of JSON.');
      throw linkedinUnavailable('Voyager returned malformed JSON.');
    }

    if (!parsed || typeof parsed !== 'object') {
      throw linkedinUnavailable('Voyager returned an unexpected payload shape.');
    }

    return parsed;
  }

  /**
   * Classify a redirect. Voyager never legitimately redirects a successful API
   * call, so any 3xx here is a signal, and which signal it is determines what
   * the operator has to do about it.
   *
   * Observed behaviour:
   *  - **No cookie at all** -> plain `403` (handled by the caller).
   *  - **Invalid or expired `li_at`** -> `302` back to *the same URL*, carrying
   *    `Set-Cookie: li_at=delete me; Max-Age=0`. That cookie deletion is
   *    LinkedIn explicitly rejecting the session, so it is an auth failure —
   *    not the generic "unexpected response" a same-URL redirect would
   *    otherwise look like, and not something a retry can fix.
   *  - **Challenged session** -> redirect into `/checkpoint/...`.
   */
  private assertNotChallenged(response: Response, requestUrl: string): void {
    if (response.status < 300 || response.status >= 400) return;

    const location = response.headers.get('location') ?? '';

    if (/checkpoint|challenge|captcha/i.test(location)) throw linkedinChallenge();
    if (/login|uas\/login|authwall/i.test(location)) {
      throw linkedinAuthFailed(`Redirected to login (${location}).`);
    }

    if (deletesSessionCookie(response)) {
      throw linkedinAuthFailed(
        'LinkedIn rejected the session and expired the li_at cookie (302 + "li_at=delete me"). ' +
          'Copy a fresh li_at from a logged-in browser.'
      );
    }

    // A redirect back to the same resource is LinkedIn refusing to serve it to
    // this session; following it just returns the same 302.
    if (sameResource(location, requestUrl)) {
      throw linkedinAuthFailed(
        `LinkedIn redirected ${shortUrl(requestUrl)} back to itself, which means the session was not accepted. ` +
          'The li_at cookie is most likely expired, truncated or from a logged-out session.'
      );
    }

    throw linkedinUnavailable(`Unexpected redirect to ${location || 'unknown location'}.`);
  }

  /**
   * Fetch the logged-out public profile page as HTML. Used by the degraded
   * fallback path; deliberately sends no cookies so LinkedIn serves the
   * anonymous version with its JSON-LD block intact.
   */
  async fetchPublicHtml(url: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.linkedin.timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          'user-agent': USER_AGENT,
        },
        redirect: 'follow',
        signal: controller.signal,
        ...(this.dispatcher ? ({ dispatcher: this.dispatcher } as object) : {}),
      });
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Cheap liveness probe for the configured session.
   *
   * Reports the error `code` and `details` alongside the message: the whole
   * point of this endpoint is telling an operator *what to fix*, and the
   * generic message alone ("LinkedIn returned an unexpected response") does not.
   */
  async checkSession(): Promise<{
    ok: boolean;
    reason?: string;
    code?: string;
    details?: unknown;
  }> {
    if (!this.configured) {
      return {
        ok: false,
        code: 'LINKEDIN_NOT_CONFIGURED',
        reason: 'LinkedIn cookies are not configured.',
      };
    }
    try {
      // `force` so the probe can detect a session that has started working
      // again; otherwise the breaker would keep reporting its own stale verdict.
      await this.fetchJson(`${LINKEDIN_ORIGIN}/voyager/api/me`, { optional: true, force: true });
      return { ok: true };
    } catch (err) {
      if (err instanceof AppError) {
        return {
          ok: false,
          code: err.code,
          reason: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        };
      }
      return { ok: false, code: 'INTERNAL_ERROR', reason: String(err) };
    }
  }
}

function isRetryable(err: AppError): boolean {
  return err.code === 'LINKEDIN_UNAVAILABLE' || err.code === 'UPSTREAM_TIMEOUT';
}

/**
 * True when the response expires `li_at` — LinkedIn's unambiguous "this
 * session token is not valid" signal, sent as `li_at=delete me; Max-Age=0`.
 */
export function deletesSessionCookie(response: Response): boolean {
  const cookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? ''];

  return cookies.some(
    (cookie) => /^\s*li_at=/i.test(cookie) && /max-age=0|expires=thu, 01[- ]jan[- ]1970/i.test(cookie)
  );
}

/** Whether a `Location` points back at the resource we just requested. */
export function sameResource(location: string, requestUrl: string): boolean {
  if (!location) return false;
  try {
    const target = new URL(location, requestUrl);
    const source = new URL(requestUrl);
    return target.origin === source.origin && target.pathname === source.pathname;
  } catch {
    return false;
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search.slice(0, 80)}`;
  } catch {
    return url.slice(0, 120);
  }
}

function redactProxy(url: string): string {
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = '***';
      u.password = '***';
    }
    return u.toString();
  } catch {
    return '[invalid proxy url]';
  }
}

export const voyagerClient = new VoyagerClient();

import { Router } from 'express';
import { config } from '../config';
import { asyncHandler } from '../middleware';
import { voyagerClient } from '../linkedin/client';
import { profileService } from '../linkedin/profileService';
import { openApiDocument } from '../openapi';

export const systemRouter = Router();

const startedAt = Date.now();

/**
 * Liveness. Deliberately does *not* touch LinkedIn: a platform health check
 * must not consume the session's rate budget, and the process being up is a
 * separate question from the cookie being valid.
 */
systemRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    version: process.env['npm_package_version'] ?? '1.0.0',
    environment: config.env,
    linkedinConfigured: voyagerClient.configured,
    timestamp: new Date().toISOString(),
  });
});

/**
 * Readiness. This one *does* hit LinkedIn (a single `/me` call) to prove the
 * session cookie still works — the failure mode this API is most likely to hit
 * in production. Returns 503 when the session is dead so a monitor can alert.
 */
systemRouter.get(
  '/health/session',
  asyncHandler(async (_req, res) => {
    const session = await voyagerClient.checkSession();
    res.status(session.ok ? 200 : 503).json({
      status: session.ok ? 'ok' : 'degraded',
      linkedinConfigured: voyagerClient.configured,
      sessionFingerprint: config.linkedin.fingerprint,
      sessionValid: session.ok,
      ...(session.code ? { code: session.code } : {}),
      ...(session.reason ? { reason: session.reason } : {}),
      ...(session.details !== undefined ? { details: session.details } : {}),
      ...(session.ok ? {} : { hint: hintFor(session.code) }),
      // The breaker's own view, so an operator can see the service has
      // stopped calling LinkedIn and when it will try again.
      circuit: voyagerClient.sessionState(),
      publicFallbackEnabled: config.features.publicFallback,
      cache: profileService.cacheStats(),
      timestamp: new Date().toISOString(),
    });
  })
);

/** Turn an error code into the next concrete action, not just a description. */
function hintFor(code: string | undefined): string {
  switch (code) {
    case 'LINKEDIN_NOT_CONFIGURED':
      return 'Set LINKEDIN_LI_AT and LINKEDIN_JSESSIONID in your environment, then restart. Run `npm run diagnose` for a guided check.';
    case 'LINKEDIN_AUTH_FAILED':
      return 'LinkedIn rejected the session. Log into linkedin.com in a browser, re-copy the full li_at cookie value (DevTools > Application > Cookies), update LINKEDIN_LI_AT and restart. Run `npm run diagnose` to confirm.';
    case 'LINKEDIN_CHALLENGE':
      return 'LinkedIn served a checkpoint/CAPTCHA. Open linkedin.com in a browser from this machine, clear the challenge, then copy a fresh li_at.';
    case 'LINKEDIN_RATE_LIMITED':
      return 'LinkedIn is throttling this session. Wait a few minutes, raise LINKEDIN_MIN_REQUEST_INTERVAL_MS, and consider setting PROXY_URL.';
    case 'UPSTREAM_TIMEOUT':
      return 'LinkedIn did not respond in time. Check outbound connectivity and any proxy configured via PROXY_URL.';
    default:
      return 'Run `npm run diagnose` to see the raw LinkedIn response and identify the failure mode.';
  }
}

/** Machine-readable API description. */
systemRouter.get('/openapi.json', (_req, res) => {
  res.json(openApiDocument);
});

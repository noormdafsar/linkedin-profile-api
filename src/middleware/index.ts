import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { config } from '../config';
import { logger } from '../logger';
import { AppError, badRequest, internalError, notFound, unauthorized } from '../errors';

/**
 * Timing-safe-ish comparison over a small key set. The keys are short and the
 * set is tiny, so a plain scan is fine; the length check just avoids leaking
 * key length through an early return on the first byte.
 */
function keyMatches(provided: string, expected: readonly string[]): boolean {
  let matched = false;
  for (const key of expected) {
    if (key.length === provided.length && key === provided) matched = true;
  }
  return matched;
}

/**
 * Optional API-key gate. When `API_KEY` is unset the API runs open, which is
 * the sensible default for a public demo deployment; setting it turns every
 * `/api/*` route into an authenticated one.
 */
export const requireApiKey: RequestHandler = (req, _res, next) => {
  if (!config.authEnabled) return next();

  const header = req.header('x-api-key');
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '');
  const provided = (header ?? bearer ?? '').trim();

  if (!provided) return next(unauthorized('Missing API key. Send it as the `x-api-key` header.'));
  if (!keyMatches(provided, config.apiKeys)) return next(unauthorized('Invalid API key.'));

  return next();
};

/** Per-IP throttle protecting this API (distinct from the LinkedIn-side one). */
export const apiRateLimit = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Slow down and try again shortly.',
    },
  },
});

/** Wrap an async handler so rejected promises reach the error middleware. */
export const asyncHandler =
  <T extends RequestHandler>(handler: T): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No route matches ${req.method} ${req.path}.`));
};

/**
 * Single exit point for every error. Converts the internal error taxonomy into
 * a stable JSON envelope and decides what is safe to reveal: `AppError`
 * messages are written for callers, anything else is collapsed into a generic
 * 500 with the detail kept in the logs.
 */
export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  let appError: AppError;

  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof ZodError) {
    appError = badRequest('Request validation failed.', err.flatten().fieldErrors);
  } else if (err instanceof SyntaxError && 'body' in err) {
    appError = badRequest('Request body is not valid JSON.');
  } else {
    appError = internalError(err);
  }

  const logPayload = {
    code: appError.code,
    status: appError.status,
    path: req.path,
    err: appError.status >= 500 ? (err as Error)?.stack ?? String(err) : undefined,
  };

  if (appError.status >= 500) logger.error(logPayload, appError.message);
  else logger.warn(logPayload, appError.message);

  if (appError.retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(appError.retryAfterSeconds));
  }

  res.status(appError.status).json(appError.toJSON());
};

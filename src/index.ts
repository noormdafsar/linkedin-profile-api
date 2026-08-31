import { createApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { voyagerClient } from './linkedin/client';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      env: config.env,
      linkedinConfigured: voyagerClient.configured,
      // Compare against `npm run diagnose` to confirm the server is not
      // running on cookies from before the last .env edit.
      sessionFingerprint: config.linkedin.fingerprint,
      publicFallback: config.features.publicFallback,
      apiKeyRequired: config.authEnabled,
      cache: config.cache.enabled ? `${config.cache.ttlSeconds}s` : 'disabled',
    },
    `LinkedIn Profile API listening on :${config.port}`
  );

  // Only li_at + JSESSIONID is enough to authenticate, but not enough to look
  // like a browser — LinkedIn tends to revoke such a session after a request
  // or two. Worth saying at boot rather than after the session dies.
  if (voyagerClient.configured && !config.linkedin.extraCookies) {
    logger.warn(
      'LINKEDIN_EXTRA_COOKIES is empty. Add bcookie, bscookie and lidc from the same ' +
        'browser session, or LinkedIn is likely to revoke this session mid-use. ' +
        'Run `npm run diagnose` for details.'
    );
  }

  if (!voyagerClient.configured) {
    logger.warn(
      'LINKEDIN_LI_AT / LINKEDIN_JSESSIONID are not set. ' +
        (config.features.publicFallback
          ? 'Requests will fall back to the public page and return partial data.'
          : 'Profile requests will fail with LINKEDIN_NOT_CONFIGURED.')
    );
  }
});

/** Let in-flight requests finish before the platform kills the container. */
function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close((err) => {
    if (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
    process.exit(0);
  });
  // Backstop in case a socket refuses to drain.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection');
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception — exiting');
  process.exit(1);
});

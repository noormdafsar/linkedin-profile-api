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
      publicFallback: config.features.publicFallback,
      apiKeyRequired: config.authEnabled,
      cache: config.cache.enabled ? `${config.cache.ttlSeconds}s` : 'disabled',
    },
    `LinkedIn Profile API listening on :${config.port}`
  );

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

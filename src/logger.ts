import pino from 'pino';
import { config } from './config';

export const logger = pino({
  level: config.logLevel,
  base: undefined,
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers.authorization',
      'headers.cookie',
      'headers["csrf-token"]',
    ],
    censor: '[redacted]',
  },
  transport: config.isProd
    ? undefined
    : { target: 'pino/file', options: { destination: 1 } },
});

export type Logger = typeof logger;

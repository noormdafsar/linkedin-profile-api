import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import pinoHttp from 'pino-http';
import { config } from './config';
import { logger } from './logger';
import { errorHandler, notFoundHandler } from './middleware';
import { profileRouter } from './routes/profile';
import { systemRouter } from './routes/system';

export function createApp() {
  const app = express();

  // Render/Railway/Fly terminate TLS at a proxy; without this the per-IP rate
  // limiter would key every request to the load balancer's address.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      // The landing page is a single self-contained document with inline
      // styles; relaxing this one directive keeps it working without moving
      // the CSS into a separate asset request.
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https://media.licdn.com'],
          scriptSrc: ["'self'", "'unsafe-inline'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(cors({ origin: config.corsOrigin, methods: ['GET', 'POST', 'OPTIONS'] }));
  app.use(compression());
  app.use(express.json({ limit: '32kb' }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === '/health' },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    })
  );

  app.use('/', systemRouter);
  app.use('/api/v1', profileRouter);

  /*
   * The UI. `ui/dist` is the built React app; `public` holds a dependency-free
   * fallback page. Serving both, in that order, means the API still presents
   * something usable if the UI build was skipped — a deploy that forgets the
   * UI step degrades to plain docs rather than to a 404 at the root.
   */
  const uiDir = path.join(__dirname, '..', 'ui', 'dist');
  if (fs.existsSync(uiDir)) {
    app.use(express.static(uiDir, { index: 'index.html' }));
  }
  app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

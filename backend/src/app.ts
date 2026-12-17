import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import type { HealthResponse } from '@phoenix/shared';
import type { Env } from './config/env';
import { configuredMemoryBackend, effectiveAiProvider } from './config/env';

export interface AppDeps {
  env: Env;
  /** Returns true when the DB connection is up. Injected so tests can run without Mongo. */
  isDbUp: () => boolean;
}

const startedAt = Date.now();

/**
 * Builds the Express app. Wave 0: health only. Routers, middleware (requestId, auth, rbac,
 * rate limits, error handler) are mounted here by the lead as Wave 1 modules land.
 */
export function createApp({ env, isDbUp }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: [env.FRONTEND_URL], credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    const db = isDbUp() ? 'up' : 'down';
    const body: HealthResponse = {
      status: db === 'up' ? 'ok' : 'degraded',
      version: process.env.npm_package_version ?? '0.1.0',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      db,
      aiMode: effectiveAiProvider(env) === 'fallback' ? 'FALLBACK' : 'LIVE',
      aiProvider: effectiveAiProvider(env),
      memoryBackend: configuredMemoryBackend(env),
      time: new Date().toISOString(),
    };
    res.json(body);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', message: 'Route not found', requestId: 'n/a' });
  });

  return app;
}

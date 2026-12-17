import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import type { HealthResponse } from '@phoenix/shared';
import type { Env } from './config/env';
import { configuredMemoryBackend, effectiveAiProvider } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createHttpLogger, createLogger, type Logger } from './middleware/logger';
import { requestId } from './middleware/requestId';
import { domainErrorMapper } from './orchestrator/routes';

export interface AppDeps {
  env: Env;
  /** Returns true when the DB connection is up. Injected so tests can run without Mongo. */
  isDbUp: () => boolean;
  logger?: Logger;
  /** API routers mounted under /api (core + lead routers). */
  routers?: Router[];
  /** Live memory backend (Hindsight reachable?) for /api/health. */
  memoryBackend?: () => 'hindsight' | 'local-fallback';
}

const startedAt = Date.now();

export function createApp({ env, isDbUp, logger, routers = [], memoryBackend }: AppDeps): Express {
  const log = logger ?? createLogger({ level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);
  if (env.NODE_ENV !== 'test') app.use(createHttpLogger(log));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );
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
      memoryBackend: memoryBackend?.() ?? configuredMemoryBackend(env),
      time: new Date().toISOString(),
    };
    res.json(body);
  });

  for (const r of routers) app.use('/api', r);
  app.use('/api', notFoundHandler);
  app.use(domainErrorMapper);
  app.use(errorHandler({ logger: log, production: env.NODE_ENV === 'production' }));
  return app;
}

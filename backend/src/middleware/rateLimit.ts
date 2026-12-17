import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from './errors';

export interface RateLimitOptions {
  enabled?: boolean;
  /** Multiplier for tests/demo (e.g. 10 = ten times more permissive). */
  scale?: number;
}

export interface RateLimiters {
  general: RequestHandler;
  auth: RequestHandler;
  simulation: RequestHandler;
  ai: RequestHandler;
  ingest: RequestHandler;
}

const passthrough: RequestHandler = (_req, _res, next) => next();

function limiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req: Request, _res: Response, next: NextFunction) =>
      next(new AppError('RATE_LIMITED', 'Too many requests, slow down')),
  });
}

/** Rate limits: stricter on auth, simulation and AI (spec §20). */
export function createRateLimiters(opts: RateLimitOptions = {}): RateLimiters {
  if (opts.enabled === false) {
    return { general: passthrough, auth: passthrough, simulation: passthrough, ai: passthrough, ingest: passthrough };
  }
  const s = opts.scale ?? 1;
  return {
    general: limiter(60_000, 600 * s),
    auth: limiter(15 * 60_000, 30 * s),
    simulation: limiter(60_000, 10 * s),
    ai: limiter(60_000, 20 * s),
    ingest: limiter(60_000, 1200 * s),
  };
}

import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import './types';

const VALID = /^[A-Za-z0-9._-]{8,64}$/;

/** Assigns a request id (accepts a well-formed incoming `x-request-id`) and echoes it back. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && VALID.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

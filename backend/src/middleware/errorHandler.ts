import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import type { ApiError } from '@phoenix/shared';
import { redactText, redactValue } from '../security/redact';
import { AppError } from './errors';
import type { Logger } from './logger';
import './types';

export interface ErrorHandlerOptions {
  logger: Logger;
  production: boolean;
}

/** 404 for unmatched /api routes. */
export function notFoundHandler(req: Request, res: Response): void {
  const body: ApiError = { code: 'NOT_FOUND', message: 'Route not found', requestId: req.requestId ?? 'n/a' };
  res.status(404).json(body);
}

/**
 * Final error handler → `{ code, message, requestId, details? }`. Messages are redacted;
 * no stack traces or internals are returned in production.
 */
export function errorHandler(opts: ErrorHandlerOptions) {
  // Express identifies error handlers by arity, so all four params are required.
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'n/a';
    let status = 500;
    let body: ApiError = { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId };

    if (err instanceof AppError) {
      status = err.status;
      body = { code: err.code, message: redactText(err.message), requestId };
      if (err.details !== undefined) body.details = redactValue(err.details);
    } else if (isBodyParserError(err)) {
      status = err.status;
      body = {
        code: status === 413 ? 'VALIDATION_ERROR' : 'VALIDATION_ERROR',
        message: status === 413 ? 'Request body too large' : 'Malformed JSON body',
        requestId,
      };
    } else if (err instanceof mongoose.Error.CastError) {
      status = 400;
      body = { code: 'VALIDATION_ERROR', message: 'Invalid identifier', requestId };
    } else if (err instanceof mongoose.Error.ValidationError) {
      status = 400;
      body = { code: 'VALIDATION_ERROR', message: 'Validation failed', requestId };
    } else if (isDuplicateKey(err)) {
      status = 409;
      body = { code: 'CONFLICT', message: 'Resource already exists', requestId };
    }

    if (status >= 500) {
      opts.logger.error({ requestId, err: describe(err) }, 'request failed');
      if (!opts.production && err instanceof Error && !(err instanceof AppError)) {
        body.details = { error: redactText(err.message) };
      }
    }
    res.status(status).json(body);
  };
}

function isBodyParserError(err: unknown): err is { status: number; type: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { status?: unknown }).status === 'number' &&
    typeof (err as { type?: unknown }).type === 'string' &&
    ['entity.parse.failed', 'entity.too.large', 'encoding.unsupported'].includes((err as { type: string }).type)
  );
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

function describe(err: unknown): { type: string; message: string; stack?: string } {
  if (err instanceof Error) {
    return { type: err.name, message: redactText(err.message), stack: err.stack ? redactText(err.stack) : undefined };
  }
  return { type: typeof err, message: 'non-error thrown' };
}

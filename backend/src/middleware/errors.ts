import type { ErrorCode } from '@phoenix/shared';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  ILLEGAL_TRANSITION: 409,
  POLICY_DENIED: 403,
  APPROVAL_EXPIRED: 410,
  ACCOUNT_LOCKED: 423,
  INTERNAL_ERROR: 500,
};

/** Expected, client-visible error. Message must be safe to show (no secrets/internals). */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    status?: number,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status ?? STATUS[code];
  }
}

export const notFound = (what = 'Resource'): AppError => new AppError('NOT_FOUND', `${what} not found`);
export const forbidden = (msg = 'You do not have permission to do this'): AppError =>
  new AppError('FORBIDDEN', msg);
export const unauthenticated = (msg = 'Authentication required'): AppError =>
  new AppError('UNAUTHENTICATED', msg);
export const conflict = (msg: string): AppError => new AppError('CONFLICT', msg);
/** A port (implemented by another module) is not wired yet. */
export const unavailable = (what: string): AppError =>
  new AppError('INTERNAL_ERROR', `${what} is not available`, undefined, 503);

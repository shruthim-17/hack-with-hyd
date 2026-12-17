import type { ErrorCode } from '@phoenix/shared';

const HTTP_STATUS: Partial<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  ILLEGAL_TRANSITION: 409,
  POLICY_DENIED: 403,
  APPROVAL_EXPIRED: 410,
};

/**
 * Domain error thrown by the healing / verification / incident engines.
 * The HTTP layer maps `code` to the shared ApiError body.
 */
export class HealingError extends Error {
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'HealingError';
    this.code = code;
    this.details = details;
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code] ?? 500;
  }
}

export const isHealingError = (err: unknown): err is HealingError => err instanceof HealingError;

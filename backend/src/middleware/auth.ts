import type { NextFunction, Request, Response } from 'express';
import { hasPermission, roleAtLeast, type Permission, type Role } from '@phoenix/shared';
import { verifyAccessToken } from '../services/tokenService';
import { forbidden, unauthenticated } from './errors';
import './types';

/** Requires a valid Bearer access token; sets `req.user`. */
export function authenticate(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    const match = header ? /^Bearer\s+([A-Za-z0-9._-]+)$/.exec(header) : null;
    if (!match?.[1]) return next(unauthenticated());
    const user = verifyAccessToken(match[1], { secret: jwtSecret });
    if (!user) return next(unauthenticated('Invalid or expired token'));
    req.user = user;
    next();
  };
}

/** RBAC guard using ROLE_PERMISSIONS from @phoenix/shared. Never trusts client-sent roles. */
export function requirePermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(unauthenticated());
    const role = req.user.role;
    if (!permissions.every((p) => hasPermission(role, p))) return next(forbidden());
    next();
  };
}

export function requireRole(role: Role) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(unauthenticated());
    if (!roleAtLeast(req.user.role, role)) return next(forbidden());
    next();
  };
}

import jwt from 'jsonwebtoken';
import { accessTokenClaimsSchema } from '@phoenix/shared';
import type { AuthUser } from '../middleware/types';

export const JWT_ISSUER = 'phoenix-ai';
export const JWT_AUDIENCE = 'phoenix-ai-api';
export const ACCESS_TOKEN_TTL_S = 15 * 60;

export interface TokenConfig {
  secret: string;
  ttlSeconds?: number;
}

export function signAccessToken(user: AuthUser, cfg: TokenConfig): string {
  return jwt.sign({ role: user.role, name: user.name }, cfg.secret, {
    algorithm: 'HS256',
    expiresIn: cfg.ttlSeconds ?? ACCESS_TOKEN_TTL_S,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    subject: user.id,
  });
}

/** Verifies signature, alg, iss, aud and exp. Returns null when invalid or expired. */
export function verifyAccessToken(token: string, cfg: TokenConfig): AuthUser | null {
  try {
    const decoded = jwt.verify(token, cfg.secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (typeof decoded === 'string') return null;
    const claims = accessTokenClaimsSchema.safeParse(decoded);
    if (!claims.success) return null;
    return { id: claims.data.sub, role: claims.data.role, name: claims.data.name };
  } catch {
    return null;
  }
}

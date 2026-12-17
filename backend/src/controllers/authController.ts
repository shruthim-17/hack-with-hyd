import type { CookieOptions, Request, Response } from 'express';
import type { AuthResponse, LoginInput, RegisterInput } from '@phoenix/shared';
import { unauthenticated } from '../middleware/errors';
import { REFRESH_COOKIE, REFRESH_COOKIE_PATH, type AuthResult, type AuthService } from '../services/authService';

export function refreshCookieOptions(production: boolean, expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: production,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    ...(expires ? { expires } : {}),
  };
}

const ctx = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, requestId: req.requestId });

const readCookie = (req: Request): string | undefined => {
  const v: unknown = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof v === 'string' ? v : undefined;
};

export function createAuthController(auth: AuthService, production: boolean) {
  const send = (res: Response, result: AuthResult, status = 200) => {
    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions(production, result.refreshExpiresAt));
    res.setHeader('Cache-Control', 'no-store');
    const body: AuthResponse = { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user };
    res.status(status).json(body);
  };
  return {
    register: async (req: Request, res: Response) => send(res, await auth.register(req.body as RegisterInput, ctx(req)), 201),
    login: async (req: Request, res: Response) => send(res, await auth.login(req.body as LoginInput, ctx(req))),
    refresh: async (req: Request, res: Response) => {
      try {
        send(res, await auth.refresh(readCookie(req), ctx(req)));
      } catch (e) {
        res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(production));
        throw e;
      }
    },
    logout: async (req: Request, res: Response) => {
      await auth.logout(readCookie(req), { ...ctx(req), user: req.user });
      res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(production));
      res.status(204).end();
    },
    me: async (req: Request, res: Response) => {
      if (!req.user) throw unauthenticated();
      res.json(await auth.me(req.user.id));
    },
  };
}

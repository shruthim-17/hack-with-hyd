import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { LoginInput, RegisterInput, User } from '@phoenix/shared';
import { RefreshTokenModel, UserModel } from '../models/user';
import { leanToDto } from '../models/plugins';
import { AppError, conflict, unauthenticated } from '../middleware/errors';
import type { AuthUser } from '../middleware/types';
import { hashToken, randomToken } from '../security/tokens';
import { appendAudit } from './auditService';
import { ACCESS_TOKEN_TTL_S, signAccessToken } from './tokenService';

export const BCRYPT_COST = 12;
export const LOCKOUT = { maxAttempts: 5, lockMs: 15 * 60_000 };
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60_000;
export const REFRESH_COOKIE = 'phoenix_rt';
export const REFRESH_COOKIE_PATH = '/api/auth';

export interface AuthContext {
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  user: User;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface AuthServiceConfig {
  jwtSecret: string;
  bcryptCost?: number;
  accessTtlSeconds?: number;
  refreshTtlMs?: number;
}

/** Pre-computed hash used to equalise timing when the email does not exist. */
let dummyHash: string | undefined;

export function toUserDto(doc: Record<string, unknown>): User {
  return leanToDto<User>(doc, ['passwordHash', 'failedLoginAttempts', 'lockUntil', 'updatedAt']);
}

export class AuthService {
  private readonly cost: number;
  private readonly accessTtl: number;
  private readonly refreshTtl: number;

  constructor(private readonly cfg: AuthServiceConfig) {
    this.cost = cfg.bcryptCost ?? BCRYPT_COST;
    this.accessTtl = cfg.accessTtlSeconds ?? ACCESS_TOKEN_TTL_S;
    this.refreshTtl = cfg.refreshTtlMs ?? REFRESH_TTL_MS;
  }

  private async issue(user: AuthUser, userDto: User, ctx: AuthContext, familyId: string = randomUUID()): Promise<AuthResult> {
    const refreshToken = randomToken(48);
    const refreshExpiresAt = new Date(Date.now() + this.refreshTtl);
    await RefreshTokenModel.create({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId,
      expiresAt: refreshExpiresAt,
      createdByIp: ctx.ip ?? null,
      userAgent: ctx.userAgent?.slice(0, 256) ?? null,
    });
    return {
      accessToken: signAccessToken(user, { secret: this.cfg.jwtSecret, ttlSeconds: this.accessTtl }),
      expiresIn: this.accessTtl,
      user: userDto,
      refreshToken,
      refreshExpiresAt,
    };
  }

  /** Self-registration. New users are always VIEWER. */
  async register(input: RegisterInput, ctx: AuthContext = {}): Promise<AuthResult> {
    const exists = await UserModel.exists({ email: input.email });
    if (exists) throw conflict('An account with this email already exists');
    const passwordHash = await bcrypt.hash(input.password, this.cost);
    const doc = await UserModel.create({ name: input.name, email: input.email, passwordHash, role: 'VIEWER' });
    const dto = toUserDto(doc.toObject());
    await appendAudit({
      action: 'auth.register',
      actor: `${dto.name} <${dto.id}>`,
      actorRole: dto.role,
      target: `user:${dto.id}`,
      requestId: ctx.requestId ?? null,
    });
    return this.issue({ id: dto.id, role: dto.role, name: dto.name }, dto, ctx);
  }

  async login(input: LoginInput, ctx: AuthContext = {}): Promise<AuthResult> {
    const user = await UserModel.findOne({ email: input.email })
      .select('+passwordHash +failedLoginAttempts +lockUntil')
      .lean();
    const now = Date.now();
    if (!user) {
      dummyHash ??= await bcrypt.hash('phoenix-timing-equaliser', this.cost);
      await bcrypt.compare(input.password, dummyHash);
      throw unauthenticated('Invalid email or password');
    }
    if (user.lockUntil && user.lockUntil.getTime() > now) {
      throw new AppError('ACCOUNT_LOCKED', 'Account temporarily locked after repeated failed logins. Try again later.');
    }
    const ok = await bcrypt.compare(input.password, user.passwordHash);
    if (!ok) {
      const updated = await UserModel.findOneAndUpdate(
        { _id: user._id },
        { $inc: { failedLoginAttempts: 1 } },
        { returnDocument: 'after', projection: { failedLoginAttempts: 1 } },
      ).lean();
      if ((updated?.failedLoginAttempts ?? 0) >= LOCKOUT.maxAttempts) {
        await UserModel.updateOne(
          { _id: user._id },
          { $set: { lockUntil: new Date(now + LOCKOUT.lockMs), failedLoginAttempts: 0 } },
        );
        await appendAudit({
          action: 'auth.lockout',
          actor: 'system',
          target: `user:${String(user._id)}`,
          data: { attempts: LOCKOUT.maxAttempts, lockMinutes: LOCKOUT.lockMs / 60_000 },
          requestId: ctx.requestId ?? null,
        });
      }
      throw unauthenticated('Invalid email or password');
    }
    const fresh = await UserModel.findOneAndUpdate(
      { _id: user._id },
      { $set: { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: new Date(now) } },
      { returnDocument: 'after' },
    ).lean();
    const dto = toUserDto((fresh ?? user) as unknown as Record<string, unknown>);
    await appendAudit({
      action: 'auth.login',
      actor: `${dto.name} <${dto.id}>`,
      actorRole: dto.role,
      target: `user:${dto.id}`,
      requestId: ctx.requestId ?? null,
    });
    return this.issue({ id: dto.id, role: dto.role, name: dto.name }, dto, ctx);
  }

  /**
   * Rotates a refresh token. Reusing an already-rotated/revoked token revokes the whole family
   * (theft detection) and fails.
   */
  async refresh(token: string | undefined, ctx: AuthContext = {}): Promise<AuthResult> {
    if (!token || token.length > 200) throw unauthenticated('Missing refresh token');
    const tokenHash = hashToken(token);
    const now = new Date();
    const nextToken = randomToken(48);
    const current = await RefreshTokenModel.findOneAndUpdate(
      { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { revokedAt: now, revokedReason: 'rotated', replacedByHash: hashToken(nextToken) } },
      { returnDocument: 'before' },
    ).lean();

    if (!current) {
      const known = await RefreshTokenModel.findOne({ tokenHash }).lean();
      if (known?.revokedAt) {
        await RefreshTokenModel.updateMany(
          { familyId: known.familyId, revokedAt: null },
          { $set: { revokedAt: now, revokedReason: 'reuse_detected' } },
        );
        await appendAudit({
          action: 'auth.refresh_reuse_detected',
          actor: 'system',
          target: `user:${String(known.userId)}`,
          data: { familyId: known.familyId },
          requestId: ctx.requestId ?? null,
        });
      }
      throw unauthenticated('Invalid refresh token');
    }

    const user = await UserModel.findById(current.userId).lean();
    if (!user) throw unauthenticated('Invalid refresh token');
    const dto = toUserDto(user as unknown as Record<string, unknown>);
    const refreshExpiresAt = new Date(Date.now() + this.refreshTtl);
    await RefreshTokenModel.create({
      userId: user._id,
      tokenHash: hashToken(nextToken),
      familyId: current.familyId,
      expiresAt: refreshExpiresAt,
      createdByIp: ctx.ip ?? null,
      userAgent: ctx.userAgent?.slice(0, 256) ?? null,
    });
    return {
      accessToken: signAccessToken(
        { id: dto.id, role: dto.role, name: dto.name },
        { secret: this.cfg.jwtSecret, ttlSeconds: this.accessTtl },
      ),
      expiresIn: this.accessTtl,
      user: dto,
      refreshToken: nextToken,
      refreshExpiresAt,
    };
  }

  /** Revokes the presented refresh token's whole family. Idempotent. */
  async logout(token: string | undefined, ctx: AuthContext & { user?: AuthUser } = {}): Promise<void> {
    if (token && token.length <= 200) {
      const known = await RefreshTokenModel.findOne({ tokenHash: hashToken(token) }).lean();
      if (known) {
        await RefreshTokenModel.updateMany(
          { familyId: known.familyId, revokedAt: null },
          { $set: { revokedAt: new Date(), revokedReason: 'logout' } },
        );
        await appendAudit({
          action: 'auth.logout',
          actor: ctx.user ? `${ctx.user.name} <${ctx.user.id}>` : `user:${String(known.userId)}`,
          actorRole: ctx.user?.role ?? null,
          target: `user:${String(known.userId)}`,
          requestId: ctx.requestId ?? null,
        });
      }
    }
  }

  async me(userId: string): Promise<User> {
    const user = await UserModel.findById(userId).lean();
    if (!user) throw unauthenticated('Account no longer exists');
    return toUserDto(user as unknown as Record<string, unknown>);
  }
}

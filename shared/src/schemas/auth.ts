import { z } from 'zod';
import { ROLES } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';

export const passwordSchema = z
  .string()
  .min(10, 'At least 10 characters')
  .max(128)
  .regex(/[a-z]/, 'Needs a lowercase letter')
  .regex(/[A-Z]/, 'Needs an uppercase letter')
  .regex(/[0-9]/, 'Needs a digit');

export const registerSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const userSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  createdAt: isoDateSchema,
  lastLoginAt: isoDateSchema.nullable().optional(),
});
export type User = z.infer<typeof userSchema>;

/** Body of login/register/refresh. Refresh token travels only in the httpOnly cookie. */
export const authResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int(),
  user: userSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const updateRoleSchema = z.strictObject({ role: z.enum(ROLES) });
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

/** JWT access-token claims (besides iss/aud/exp/iat). */
export const accessTokenClaimsSchema = z.object({
  sub: objectIdSchema,
  role: z.enum(ROLES),
  name: z.string(),
});
export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>;

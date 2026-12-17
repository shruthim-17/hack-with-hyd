import { z } from 'zod';
import { SECRET_NAMES } from '../constants/enums';
import { isoDateSchema } from './common';

/** Stored ciphertext envelope (spec §4.2). Never sent to the browser. */
export const encryptedEnvelopeSchema = z.object({
  v: z.literal(1),
  kid: z.string(),
  alg: z.literal('AES-256-GCM'),
  iv: z.string(),
  tag: z.string(),
  ct: z.string(),
  wrappedDek: z.string(),
});
export type EncryptedEnvelope = z.infer<typeof encryptedEnvelopeSchema>;

/** What the API returns about a secret: masked only. */
export const secretStatusSchema = z.object({
  name: z.enum(SECRET_NAMES),
  configured: z.boolean(),
  masked: z.string().nullable(),
  kid: z.string().nullable(),
  lastRotatedAt: isoDateSchema.nullable(),
});
export type SecretStatus = z.infer<typeof secretStatusSchema>;

export const securityStatusSchema = z.object({
  masterKeyLoaded: z.boolean(),
  activeKid: z.string(),
  fallbackMode: z.boolean(),
  envEncrypted: z.boolean(),
  secrets: z.array(secretStatusSchema),
  redactions: z.object({ last7Days: z.number().int(), total: z.number().int() }),
  auditChainIntact: z.boolean(),
});
export type SecurityStatus = z.infer<typeof securityStatusSchema>;

export const putSecretSchema = z.strictObject({ value: z.string().min(1).max(8192) });
export const rotateKeySchema = z.strictObject({
  newKid: z.string().regex(/^kek-[a-z0-9-]{1,40}$/),
});

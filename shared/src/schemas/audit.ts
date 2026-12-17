import { z } from 'zod';
import { isoDateSchema, objectIdSchema } from './common';

/** Tamper-evident audit entry: hash = sha256(prevHash + canonicalJSON(entry without hash)). */
export const auditEntrySchema = z.object({
  id: objectIdSchema,
  seq: z.number().int().min(0),
  action: z.string(),
  actor: z.string(),
  actorRole: z.string().nullable(),
  target: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  requestId: z.string().nullable(),
  prevHash: z.string(),
  hash: z.string(),
  at: isoDateSchema,
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditVerifySchema = z.object({
  intact: z.boolean(),
  checked: z.number().int(),
  firstBrokenSeq: z.number().int().nullable(),
  headHash: z.string().nullable(),
});
export type AuditVerifyResult = z.infer<typeof auditVerifySchema>;

export const GENESIS_HASH = '0'.repeat(64);

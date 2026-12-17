/**
 * Tamper-evident, append-only audit log (spec §11.2).
 * hash = sha256(prevHash + canonicalJSON(entry without hash)); entries are chained by `seq`.
 * Mongoose updates and deletes are blocked; `verifyChain()` recomputes the whole chain.
 */
import { createHash } from 'node:crypto';
import { Schema, model, type InferSchemaType } from 'mongoose';
import { GENESIS_HASH, type AuditVerifyResult } from '@phoenix/shared';
import { canonicalJson } from '../security/tokens';
import { applyToJSON } from './plugins';

const auditSchema = new Schema(
  {
    seq: { type: Number, required: true, unique: true, min: 0 },
    action: { type: String, required: true, maxlength: 120 },
    actor: { type: String, required: true, maxlength: 200 },
    actorRole: { type: String, default: null },
    target: { type: String, default: null, maxlength: 200 },
    data: { type: Schema.Types.Mixed, default: {} },
    requestId: { type: String, default: null },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { versionKey: false, minimize: false },
);
auditSchema.index({ at: -1 });
auditSchema.index({ action: 1, at: -1 });

const APPEND_ONLY = 'AuditLog is append-only';
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  auditSchema.pre(op, function () {
    throw new Error(APPEND_ONLY);
  });
}
auditSchema.pre('save', function () {
  if (!this.isNew) throw new Error(APPEND_ONLY);
});
auditSchema.pre('bulkWrite', function () {
  throw new Error(APPEND_ONLY);
});
applyToJSON(auditSchema);

export type AuditLogAttrs = InferSchemaType<typeof auditSchema>;
export const AuditLogModel = model('AuditLog', auditSchema);

export interface AuditHashInput {
  seq: number;
  action: string;
  actor: string;
  actorRole: string | null;
  target: string | null;
  data: Record<string, unknown>;
  requestId: string | null;
  prevHash: string;
  at: Date | string;
}

export function computeAuditHash(entry: AuditHashInput): string {
  const at = entry.at instanceof Date ? entry.at.toISOString() : new Date(entry.at).toISOString();
  const body = canonicalJson({
    seq: entry.seq,
    action: entry.action,
    actor: entry.actor,
    actorRole: entry.actorRole ?? null,
    target: entry.target ?? null,
    data: entry.data ?? {},
    requestId: entry.requestId ?? null,
    prevHash: entry.prevHash,
    at,
  });
  return createHash('sha256').update(entry.prevHash + body).digest('hex');
}

/** Recomputes every hash in seq order. Reports the first broken entry. */
export async function verifyChain(): Promise<AuditVerifyResult> {
  let prevHash = GENESIS_HASH;
  let expectedSeq = 0;
  let checked = 0;
  let headHash: string | null = null;
  const cursor = AuditLogModel.find().sort({ seq: 1 }).lean().cursor();
  for await (const e of cursor) {
    const recomputed = computeAuditHash({
      seq: e.seq,
      action: e.action,
      actor: e.actor,
      actorRole: e.actorRole ?? null,
      target: e.target ?? null,
      data: (e.data ?? {}) as Record<string, unknown>,
      requestId: e.requestId ?? null,
      prevHash: e.prevHash,
      at: e.at,
    });
    if (e.seq !== expectedSeq || e.prevHash !== prevHash || e.hash !== recomputed) {
      await cursor.close();
      return { intact: false, checked, firstBrokenSeq: e.seq, headHash };
    }
    prevHash = e.hash;
    headHash = e.hash;
    expectedSeq += 1;
    checked += 1;
  }
  return { intact: true, checked, firstBrokenSeq: null, headHash };
}

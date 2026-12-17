import { GENESIS_HASH, type AuditEntry, type AuditVerifyResult, type Paginated } from '@phoenix/shared';
import { AuditLogModel, computeAuditHash, verifyChain } from '../models/auditLog';
import { leanToDto } from '../models/plugins';
import { redactValue } from '../security/redact';

export interface AuditInput {
  action: string;
  actor: string;
  actorRole?: string | null;
  target?: string | null;
  data?: Record<string, unknown>;
  requestId?: string | null;
}

let tail: Promise<unknown> = Promise.resolve();

async function appendOnce(input: AuditInput): Promise<AuditEntry> {
  const head = await AuditLogModel.findOne().sort({ seq: -1 }).select({ seq: 1, hash: 1 }).lean();
  const seq = head ? head.seq + 1 : 0;
  const prevHash = head ? head.hash : GENESIS_HASH;
  const at = new Date();
  // Data is redacted and made JSON-safe, so the stored value hashes identically on re-read.
  const data = JSON.parse(JSON.stringify(redactValue(input.data ?? {}))) as Record<string, unknown>;
  const entry = {
    seq,
    action: input.action,
    actor: input.actor,
    actorRole: input.actorRole ?? null,
    target: input.target ?? null,
    data,
    requestId: input.requestId ?? null,
    prevHash,
    at,
  };
  const hash = computeAuditHash(entry);
  const doc = await AuditLogModel.create({ ...entry, hash });
  return leanToDto<AuditEntry>(doc.toObject());
}

/**
 * Appends an entry to the hash chain. Writes are serialised in-process; across processes the
 * unique `seq` index rejects a racing append, which is retried against the new head.
 */
export function appendAudit(input: AuditInput): Promise<AuditEntry> {
  const run = async (): Promise<AuditEntry> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await appendOnce(input);
      } catch (e) {
        if ((e as { code?: number }).code === 11000 && attempt < 5) continue;
        throw e;
      }
    }
  };
  const result = tail.then(run, run);
  tail = result.catch(() => undefined);
  return result;
}

export interface AuditListQuery {
  page: number;
  limit: number;
  action?: string;
  actor?: string;
}

export async function listAudit(q: AuditListQuery): Promise<Paginated<AuditEntry>> {
  const filter: Record<string, unknown> = {};
  if (q.action) filter.action = q.action;
  if (q.actor) filter.actor = q.actor;
  const [items, total] = await Promise.all([
    AuditLogModel.find(filter)
      .sort({ seq: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    AuditLogModel.countDocuments(filter),
  ]);
  return {
    items: items.map((i) => leanToDto<AuditEntry>(i as unknown as Record<string, unknown>)),
    page: q.page,
    limit: q.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.limit)),
  };
}

export function verifyAuditChain(): Promise<AuditVerifyResult> {
  return verifyChain();
}

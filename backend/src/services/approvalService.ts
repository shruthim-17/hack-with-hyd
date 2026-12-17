import { Types } from 'mongoose';
import type { Approval, ApprovalStatus, Paginated } from '@phoenix/shared';
import { ApprovalModel } from '../models/healing';
import { unavailable } from '../middleware/errors';
import type { AuthUser } from '../middleware/types';
import { normalisePage, type PageQuery } from './pagination';
import type { ApprovalPort } from './ports';

type Lean = Record<string, unknown>;
const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);

export function toApprovalDto(a: Lean): Approval {
  return {
    id: String(a._id),
    incidentId: String(a.incidentId),
    incidentNumber: a.incidentNumber as string,
    actionId: a.actionId as Approval['actionId'],
    riskLevel: a.riskLevel as Approval['riskLevel'],
    requiredRole: a.requiredRole as Approval['requiredRole'],
    reason: a.reason as string,
    evidenceRefs: (a.evidenceRefs as string[]) ?? [],
    expectedResult: (a.expectedResult as string) ?? '',
    blastRadius: (a.blastRadius as string) ?? '',
    memoryNote: (a.memoryNote as string | null) ?? null,
    status: a.status as ApprovalStatus,
    requestedBy: a.requestedBy as string,
    decidedBy: (a.decidedBy as string | null) ?? null,
    decisionReason: (a.decisionReason as string | null) ?? null,
    expiresAt: iso(a.expiresAt) as string,
    decidedAt: iso(a.decidedAt),
    createdAt: iso(a.createdAt) as string,
  };
}

/** Lists approvals locally; approve/reject delegate to the healing engine's ApprovalPort. */
export class ApprovalService {
  constructor(private readonly port?: ApprovalPort) {}

  async list(q: PageQuery & { status?: ApprovalStatus; incidentId?: string }): Promise<Paginated<Approval>> {
    // Lazy expiry so the list never shows a stale PENDING approval as actionable.
    await ApprovalModel.updateMany({ status: 'PENDING', expiresAt: { $lte: new Date() } }, { $set: { status: 'EXPIRED' } });
    const { page, limit, skip } = normalisePage(q);
    const filter: Record<string, unknown> = {};
    if (q.status) filter.status = q.status;
    if (q.incidentId) filter.incidentId = new Types.ObjectId(q.incidentId);
    const [docs, total] = await Promise.all([
      ApprovalModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ApprovalModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => toApprovalDto(d as unknown as Lean)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  approve(id: string, actor: AuthUser, note: string | undefined, requestId: string): Promise<Approval> {
    if (!this.port) throw unavailable('Approval engine');
    return this.port.approve(id, actor, note, requestId);
  }

  reject(id: string, actor: AuthUser, reason: string, requestId: string): Promise<Approval> {
    if (!this.port) throw unavailable('Approval engine');
    return this.port.reject(id, actor, reason, requestId);
  }
}

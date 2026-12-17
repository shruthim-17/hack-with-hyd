import type { Request } from 'express';
import type { AuditEntry } from '@phoenix/shared';
import { appendAudit } from '../services/auditService';
import './types';

/** Appends an audit entry attributed to the authenticated user of this request. */
export function audit(
  req: Request,
  action: string,
  target: string | null = null,
  data: Record<string, unknown> = {},
): Promise<AuditEntry> {
  return appendAudit({
    action,
    actor: req.user ? `${req.user.name} <${req.user.id}>` : 'anonymous',
    actorRole: req.user?.role ?? null,
    target,
    data: { ...data, ip: req.ip ?? null },
    requestId: req.requestId ?? null,
  });
}

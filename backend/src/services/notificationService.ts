import { Types } from 'mongoose';
import {
  ROOMS,
  SOCKET_EVENTS,
  type Notification,
  type NotificationType,
  type Paginated,
  type Role,
  type Severity,
} from '@phoenix/shared';
import { NotificationModel } from '../models/system';
import { notFound } from '../middleware/errors';
import type { AuthUser } from '../middleware/types';
import { redactText } from '../security/redact';
import type { Broadcaster } from '../sockets/broadcaster';
import { normalisePage } from './pagination';
import type { EmailPort } from './ports';

export interface CreateNotificationInput {
  type: NotificationType;
  title: string;
  body?: string;
  severity?: Severity | null;
  incidentId?: string | null;
  audienceRoles?: Role[];
}

interface NotificationLean {
  _id: Types.ObjectId;
  type: NotificationType;
  title: string;
  body?: string | null;
  severity?: Severity | null;
  incidentId?: Types.ObjectId | null;
  readBy?: Types.ObjectId[];
  createdAt: Date;
}

function toDto(n: NotificationLean, userId?: string): Notification {
  return {
    id: String(n._id),
    type: n.type,
    title: n.title,
    body: n.body ?? '',
    severity: n.severity ?? null,
    incidentId: n.incidentId ? String(n.incidentId) : null,
    read: userId ? (n.readBy ?? []).some((r) => String(r) === userId) : false,
    createdAt: new Date(n.createdAt).toISOString(),
  };
}

function audienceFilter(role: Role): Record<string, unknown> {
  return { $or: [{ audienceRoles: { $size: 0 } }, { audienceRoles: role }] };
}

export class NotificationService {
  constructor(
    private readonly broadcaster: Broadcaster,
    private readonly email?: EmailPort,
    private readonly emailEnabled: () => Promise<boolean> = async () => false,
  ) {}

  /** Persists, then broadcasts `notification:new`. Text is redacted. */
  async create(input: CreateNotificationInput): Promise<Notification> {
    const doc = await NotificationModel.create({
      type: input.type,
      title: redactText(input.title).slice(0, 200),
      body: redactText(input.body ?? '').slice(0, 2000),
      severity: input.severity ?? null,
      incidentId: input.incidentId ?? null,
      audienceRoles: input.audienceRoles ?? [],
    });
    const dto = toDto(doc.toObject() as unknown as NotificationLean);
    const rooms = input.audienceRoles?.length ? input.audienceRoles.map((r) => ROOMS.role(r)) : ROOMS.all;
    this.broadcaster.broadcast(SOCKET_EVENTS.NOTIFICATION_NEW, dto, { room: rooms });
    if (this.email && (input.type === 'CRITICAL_INCIDENT' || input.type === 'INCIDENT_ESCALATED')) {
      if (await this.emailEnabled().catch(() => false)) {
        void this.email.send(`[Phoenix] ${dto.title}`, dto.body).catch(() => undefined);
      }
    }
    return dto;
  }

  async list(user: AuthUser, q: { page?: number; limit?: number; unread?: boolean }): Promise<Paginated<Notification> & { unread: number }> {
    const { page, limit, skip } = normalisePage(q);
    const uid = new Types.ObjectId(user.id);
    const base = audienceFilter(user.role);
    const filter = q.unread ? { ...base, readBy: { $ne: uid } } : base;
    const [docs, total, unread] = await Promise.all([
      NotificationModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      NotificationModel.countDocuments(filter),
      NotificationModel.countDocuments({ ...base, readBy: { $ne: uid } }),
    ]);
    return {
      items: docs.map((d) => toDto(d as unknown as NotificationLean, user.id)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      unread,
    };
  }

  async markRead(user: AuthUser, id: string): Promise<Notification> {
    const doc = await NotificationModel.findOneAndUpdate(
      { _id: id, ...audienceFilter(user.role) },
      { $addToSet: { readBy: new Types.ObjectId(user.id) } },
      { returnDocument: 'after' },
    ).lean();
    if (!doc) throw notFound('Notification');
    return toDto(doc as unknown as NotificationLean, user.id);
  }

  async markAllRead(user: AuthUser): Promise<{ updated: number }> {
    const uid = new Types.ObjectId(user.id);
    const res = await NotificationModel.updateMany(
      { ...audienceFilter(user.role), readBy: { $ne: uid } },
      { $addToSet: { readBy: uid } },
    );
    return { updated: res.modifiedCount };
  }
}

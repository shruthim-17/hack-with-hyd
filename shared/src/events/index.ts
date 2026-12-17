import { z } from 'zod';
import { AI_SOURCES, APP_HEALTH, INCIDENT_STATUSES } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from '../schemas/common';
import { incidentSchema } from '../schemas/incident';
import { investigationProgressSchema, investigationReportSchema } from '../schemas/investigation';
import { metricSchema } from '../schemas/monitoring';
import {
  approvalSchema,
  recoveryActionSchema,
  verificationProgressSchema,
} from '../schemas/healing';
import { notificationSchema } from '../schemas/notification';
import { memoryRecallSchema } from '../schemas/memory';
import { MEMORY_BACKENDS } from '../constants/enums';

/** Socket.IO event names (spec §16). Server → client unless noted. */
export const SOCKET_EVENTS = {
  APP_HEALTH_CHANGED: 'app:health-changed',
  METRIC_NEW: 'metric:new',
  INCIDENT_CREATED: 'incident:created',
  INCIDENT_UPDATED: 'incident:updated',
  INVESTIGATION_PROGRESS: 'investigation:progress',
  INVESTIGATION_COMPLETED: 'investigation:completed',
  APPROVAL_REQUESTED: 'approval:requested',
  APPROVAL_RESOLVED: 'approval:resolved',
  RECOVERY_STARTED: 'recovery:started',
  RECOVERY_EXECUTED: 'recovery:executed',
  VERIFICATION_PROGRESS: 'verification:progress',
  RECOVERY_VERIFIED: 'recovery:verified',
  RECOVERY_FAILED: 'recovery:failed',
  INCIDENT_ESCALATED: 'incident:escalated',
  NOTIFICATION_NEW: 'notification:new',
  MEMORY_RECALLED: 'memory:recalled',
  SYSTEM_AI_MODE: 'system:ai-mode',
} as const;
export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

/** Client → server events. */
export const CLIENT_EVENTS = {
  SUBSCRIBE_INCIDENT: 'incident:subscribe',
  UNSUBSCRIBE_INCIDENT: 'incident:unsubscribe',
} as const;

/** Rooms: `role:<ROLE>` and `incident:<id>`. All authenticated sockets join `all`. */
export const ROOMS = {
  all: 'all',
  role: (role: string) => `role:${role}`,
  incident: (id: string) => `incident:${id}`,
} as const;

export const socketPayloadSchemas = {
  [SOCKET_EVENTS.APP_HEALTH_CHANGED]: z.object({
    applicationId: objectIdSchema,
    name: z.string(),
    from: z.enum(APP_HEALTH),
    to: z.enum(APP_HEALTH),
    at: isoDateSchema,
  }),
  [SOCKET_EVENTS.METRIC_NEW]: metricSchema,
  [SOCKET_EVENTS.INCIDENT_CREATED]: incidentSchema,
  [SOCKET_EVENTS.INCIDENT_UPDATED]: incidentSchema.extend({
    previousStatus: z.enum(INCIDENT_STATUSES).nullable().optional(),
  }),
  [SOCKET_EVENTS.INVESTIGATION_PROGRESS]: investigationProgressSchema,
  [SOCKET_EVENTS.INVESTIGATION_COMPLETED]: investigationReportSchema,
  [SOCKET_EVENTS.APPROVAL_REQUESTED]: approvalSchema,
  [SOCKET_EVENTS.APPROVAL_RESOLVED]: approvalSchema,
  [SOCKET_EVENTS.RECOVERY_STARTED]: recoveryActionSchema,
  [SOCKET_EVENTS.RECOVERY_EXECUTED]: recoveryActionSchema,
  [SOCKET_EVENTS.VERIFICATION_PROGRESS]: verificationProgressSchema,
  [SOCKET_EVENTS.RECOVERY_VERIFIED]: recoveryActionSchema,
  [SOCKET_EVENTS.RECOVERY_FAILED]: recoveryActionSchema,
  [SOCKET_EVENTS.INCIDENT_ESCALATED]: z.object({
    incidentId: objectIdSchema,
    number: z.string(),
    reason: z.string(),
    at: isoDateSchema,
  }),
  [SOCKET_EVENTS.NOTIFICATION_NEW]: notificationSchema,
  [SOCKET_EVENTS.MEMORY_RECALLED]: memoryRecallSchema.extend({ incidentId: objectIdSchema }),
  [SOCKET_EVENTS.SYSTEM_AI_MODE]: z.object({
    provider: z.enum(AI_SOURCES),
    mode: z.enum(['LIVE', 'FALLBACK']),
    memoryBackend: z.enum(MEMORY_BACKENDS),
    reason: z.string().nullable(),
  }),
} as const;

export type SocketPayloads = {
  [K in SocketEventName]: z.infer<(typeof socketPayloadSchemas)[K]>;
};

/** Typed maps for socket.io generics: `Server<ClientToServer, ServerToClient>`. */
export type ServerToClientEvents = {
  [K in SocketEventName]: (payload: SocketPayloads[K]) => void;
};
export interface ClientToServerEvents {
  'incident:subscribe': (incidentId: string) => void;
  'incident:unsubscribe': (incidentId: string) => void;
}

/**
 * Internal domain events on the backend event bus (spec §3.2). Persisted to timeline/audit
 * before broadcast. Orchestrator subscribes to these.
 */
export const DOMAIN_EVENTS = {
  METRIC_RECORDED: 'metric.recorded',
  APP_HEALTH_CHANGED: 'app.health_changed',
  FAILURE_DETECTED: 'failure.detected',
  INCIDENT_CREATED: 'incident.created',
  INCIDENT_TRANSITIONED: 'incident.transitioned',
  INVESTIGATION_PROGRESS: 'investigation.progress',
  INVESTIGATION_COMPLETED: 'investigation.completed',
  MEMORY_MATCHED: 'memory.matched',
  MEMORY_RETAINED: 'memory.retained',
  ACTION_RECOMMENDED: 'action.recommended',
  POLICY_EVALUATED: 'policy.evaluated',
  APPROVAL_REQUESTED: 'approval.requested',
  APPROVAL_RESOLVED: 'approval.resolved',
  RECOVERY_STARTED: 'recovery.started',
  RECOVERY_EXECUTED: 'recovery.executed',
  VERIFICATION_PROGRESS: 'verification.progress',
  RECOVERY_VERIFIED: 'recovery.verified',
  RECOVERY_FAILED: 'recovery.failed',
  INCIDENT_ESCALATED: 'incident.escalated',
  LEARNING_RECORDED: 'learning.recorded',
} as const;
export type DomainEventName = (typeof DOMAIN_EVENTS)[keyof typeof DOMAIN_EVENTS];

/** Emitted by the detection engine when K-of-N rules trip (orchestrator creates/attaches the incident). */
export const failureDetectedSchema = z.object({
  applicationId: objectIdSchema,
  applicationName: z.string(),
  category: z.string(),
  severity: z.enum(['P0', 'P1', 'P2', 'P3']),
  fingerprint: z.string(),
  signature: z.string(),
  title: z.string(),
  description: z.string(),
  ruleIds: z.array(z.string()),
  evidenceRefs: z.array(z.string()),
  failureStartedAt: isoDateSchema,
  detectedAt: isoDateSchema,
});
export type FailureDetected = z.infer<typeof failureDetectedSchema>;

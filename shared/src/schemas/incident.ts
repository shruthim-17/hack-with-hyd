import { z } from 'zod';
import {
  ACTION_IDS,
  CATEGORIES,
  INCIDENT_STATUSES,
  LIFECYCLE_STAGES,
  SEVERITIES,
} from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';
import { investigationOutputSchema } from './investigation';

export const incidentNumberSchema = z.string().regex(/^INC-\d{4,}$/);

export const timelineEventSchema = z.object({
  id: objectIdSchema,
  incidentId: objectIdSchema,
  stage: z.enum(LIFECYCLE_STAGES),
  type: z.string(),
  message: z.string(),
  actor: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
  at: isoDateSchema,
});
export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export const incidentSchema = z.object({
  id: objectIdSchema,
  number: incidentNumberSchema,
  applicationId: objectIdSchema,
  applicationName: z.string(),
  title: z.string(),
  description: z.string(),
  category: z.enum(CATEGORIES),
  severity: z.enum(SEVERITIES),
  status: z.enum(INCIDENT_STATUSES),
  fingerprint: z.string(),
  detectedAt: isoDateSchema,
  failureStartedAt: isoDateSchema.nullable(),
  investigation: investigationOutputSchema.nullable(),
  rootCause: z.string().nullable(),
  evidenceRefs: z.array(z.string()),
  recommendedAction: z.enum(ACTION_IDS).nullable(),
  assignee: z.object({ id: objectIdSchema, name: z.string() }).nullable(),
  recoveryAttemptIds: z.array(objectIdSchema),
  resolvedAt: isoDateSchema.nullable(),
  closedAt: isoDateSchema.nullable(),
  resolutionNotes: z.string().nullable(),
  aiSummary: z.string().nullable(),
  reportId: objectIdSchema.nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});
export type Incident = z.infer<typeof incidentSchema>;

export const incidentDetailSchema = incidentSchema.extend({
  timeline: z.array(timelineEventSchema),
});
export type IncidentDetail = z.infer<typeof incidentDetailSchema>;

export const createIncidentSchema = z.strictObject({
  applicationId: objectIdSchema,
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(5000).default(''),
  category: z.enum(CATEGORIES).default('UNKNOWN'),
  severity: z.enum(SEVERITIES).default('P2'),
});
export type CreateIncidentInput = z.input<typeof createIncidentSchema>;

/** PATCH only allows descriptive fields; status changes go through the state machine. */
export const updateIncidentSchema = z.strictObject({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  severity: z.enum(SEVERITIES).optional(),
});
export const assignIncidentSchema = z.strictObject({ assigneeId: objectIdSchema.nullable() });
export const closeIncidentSchema = z.strictObject({
  resolutionNotes: z.string().trim().min(3).max(5000),
});

export const incidentListQuerySchema = z.object({
  severity: z.enum(SEVERITIES).optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  applicationId: objectIdSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  q: z.string().trim().max(200).optional(),
});
export type IncidentListQuery = z.infer<typeof incidentListQuerySchema>;

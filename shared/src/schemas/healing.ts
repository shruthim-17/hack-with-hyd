import { z } from 'zod';
import {
  ACTION_IDS,
  ACTION_MODES,
  APPROVAL_STATUSES,
  CATEGORIES,
  EXECUTION_STATUSES,
  RISK_LEVELS,
  ROLES,
} from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';
import { metricSnapshotSchema } from './memory';

/** Serialisable part of an action definition (handlers/preconditions live in backend/src/actions). */
export const actionDefinitionSchema = z.object({
  id: z.enum(ACTION_IDS),
  name: z.string(),
  description: z.string(),
  applicableCategories: z.array(z.enum(CATEGORIES)),
  riskLevel: z.enum(RISK_LEVELS),
  requiredRole: z.enum(ROLES),
  mode: z.enum(ACTION_MODES),
  timeoutMs: z.number().int(),
  verificationCriteria: z.string(),
  onFailure: z.enum(['compensate', 'escalate']),
  maxAttemptsPerIncident: z.number().int(),
  cooldownMs: z.number().int(),
  expectedResult: z.string(),
  blastRadius: z.string(),
});
export type ActionDefinition = z.infer<typeof actionDefinitionSchema>;

export const policyDecisionSchema = z.object({
  actionId: z.enum(ACTION_IDS),
  allowed: z.boolean(),
  mode: z.enum(ACTION_MODES),
  requiresApproval: z.boolean(),
  reasons: z.array(z.string()),
});
export type PolicyDecision = z.infer<typeof policyDecisionSchema>;

export const proposeActionSchema = z.strictObject({
  actionId: z.enum(ACTION_IDS),
  reason: z.string().trim().max(1000).optional(),
});
export const executeActionSchema = z.strictObject({ incidentId: objectIdSchema });

export const recoveryActionSchema = z.object({
  id: objectIdSchema,
  incidentId: objectIdSchema,
  actionId: z.enum(ACTION_IDS),
  attempt: z.number().int().min(1),
  idempotencyKey: z.string(),
  status: z.enum(EXECUTION_STATUSES),
  automatic: z.boolean(),
  triggeredBy: z.string(),
  approvalId: objectIdSchema.nullable(),
  startedAt: isoDateSchema.nullable(),
  finishedAt: isoDateSchema.nullable(),
  error: z.string().nullable(),
  verification: z
    .object({
      passed: z.boolean(),
      before: metricSnapshotSchema.nullable(),
      after: metricSnapshotSchema.nullable(),
      samples: z.number().int(),
      reason: z.string(),
    })
    .nullable(),
});
export type RecoveryAction = z.infer<typeof recoveryActionSchema>;

export const approvalSchema = z.object({
  id: objectIdSchema,
  incidentId: objectIdSchema,
  incidentNumber: z.string(),
  actionId: z.enum(ACTION_IDS),
  riskLevel: z.enum(RISK_LEVELS),
  requiredRole: z.enum(ROLES),
  reason: z.string(),
  evidenceRefs: z.array(z.string()),
  expectedResult: z.string(),
  blastRadius: z.string(),
  memoryNote: z.string().nullable(),
  status: z.enum(APPROVAL_STATUSES),
  requestedBy: z.string(),
  decidedBy: z.string().nullable(),
  decisionReason: z.string().nullable(),
  expiresAt: isoDateSchema,
  decidedAt: isoDateSchema.nullable(),
  createdAt: isoDateSchema,
});
export type Approval = z.infer<typeof approvalSchema>;

export const approveSchema = z.strictObject({ note: z.string().trim().max(1000).optional() });
export const rejectSchema = z.strictObject({ reason: z.string().trim().min(3).max(1000) });
export type RejectInput = z.infer<typeof rejectSchema>;

export const verificationProgressSchema = z.object({
  incidentId: objectIdSchema,
  recoveryActionId: objectIdSchema,
  sample: z.number().int(),
  required: z.number().int(),
  healthy: z.boolean(),
  metrics: metricSnapshotSchema,
  windowSeconds: z.number(),
  elapsedSeconds: z.number(),
});
export type VerificationProgress = z.infer<typeof verificationProgressSchema>;

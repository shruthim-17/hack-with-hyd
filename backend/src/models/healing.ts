import { Schema, model, type InferSchemaType } from 'mongoose';
import {
  ACTION_IDS,
  APPROVAL_STATUSES,
  CATEGORIES,
  RECOVERY_OUTCOMES,
  RISK_LEVELS,
  ROLES,
} from '@phoenix/shared';
import { applyToJSON } from './plugins';

const approvalSchema = new Schema(
  {
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    incidentNumber: { type: String, required: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', default: null },
    recoveryActionId: { type: Schema.Types.ObjectId, ref: 'RecoveryAction', default: null },
    actionId: { type: String, enum: ACTION_IDS, required: true },
    riskLevel: { type: String, enum: RISK_LEVELS, required: true },
    requiredRole: { type: String, enum: ROLES, required: true },
    reason: { type: String, required: true, maxlength: 2000 },
    evidenceRefs: { type: [String], default: [] },
    expectedResult: { type: String, default: '' },
    blastRadius: { type: String, default: '' },
    memoryNote: { type: String, default: null },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'PENDING' },
    requestedBy: { type: String, required: true },
    requestedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedBy: { type: String, default: null },
    decidedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decisionReason: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
approvalSchema.index({ status: 1, expiresAt: 1 });
approvalSchema.index({ incidentId: 1, createdAt: -1 });
applyToJSON(approvalSchema, ['updatedAt', 'requestedById', 'decidedById', 'applicationId', 'recoveryActionId']);
export type ApprovalAttrs = InferSchemaType<typeof approvalSchema>;
export const ApprovalModel = model('Approval', approvalSchema);

/** Atomic per-application execution lock with TTL (spec §11.2). `_id` is the lock key. */
const executionLockSchema = new Schema(
  {
    _id: { type: String, required: true },
    owner: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
executionLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const ExecutionLockModel = model('ExecutionLock', executionLockSchema);

const snapshot = new Schema(
  {
    responseTime: { type: Number, default: null },
    errorRate: { type: Number, default: null },
    cpuUsage: { type: Number, default: null },
    memoryUsage: { type: Number, default: null },
    status: { type: String, default: 'unknown' },
  },
  { _id: false },
);

/**
 * Mongo mirror of every memory retained to Hindsight (spec §10). Used for statistics and the
 * local cosine fallback when Hindsight is unreachable; `retainedToHindsight=false` rows are the
 * replay queue.
 */
const incidentMemorySchema = new Schema(
  {
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true, unique: true },
    incidentNumber: { type: String, required: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    applicationName: { type: String, required: true },
    fingerprint: { type: String, default: '' },
    description: { type: String, default: '' },
    category: { type: String, enum: CATEGORIES, required: true },
    errorSignature: { type: String, default: '' },
    rootCause: { type: String, default: '' },
    confirmedRootCause: { type: String, default: null },
    evidenceSummary: { type: String, default: '' },
    recoveryAction: { type: String, enum: [...ACTION_IDS, null], default: null },
    outcome: { type: String, enum: RECOVERY_OUTCOMES, required: true },
    executionStatus: { type: String, default: '' },
    confidence: { type: Number, default: null },
    verification: {
      before: { type: snapshot, default: null },
      after: { type: snapshot, default: null },
    },
    resolutionTimeMs: { type: Number, default: null },
    /** Text that was (or will be) retained to Hindsight. Redacted. */
    content: { type: String, default: '' },
    tags: { type: [String], default: [] },
    embedding: { type: [Number], default: [], select: false },
    embeddingModel: { type: String, default: 'hash-ngram' },
    embeddingVersion: { type: String, default: '1' },
    bankId: { type: String, default: null },
    hindsightDocumentId: { type: String, default: null },
    retainedToHindsight: { type: Boolean, default: false },
    retainAttempts: { type: Number, default: 0 },
    lastRetainError: { type: String, default: null },
  },
  { timestamps: true },
);
incidentMemorySchema.index({ category: 1 });
incidentMemorySchema.index({ applicationId: 1, category: 1, createdAt: -1 });
incidentMemorySchema.index({ fingerprint: 1, createdAt: 1 });
incidentMemorySchema.index({ retainedToHindsight: 1, updatedAt: 1 });
// Vector index: on Atlas, create a vectorSearch index on `embedding` (documented upgrade path).
applyToJSON(incidentMemorySchema, ['embedding', 'updatedAt']);
export type IncidentMemoryAttrs = InferSchemaType<typeof incidentMemorySchema>;
export const IncidentMemoryModel = model('IncidentMemory', incidentMemorySchema);

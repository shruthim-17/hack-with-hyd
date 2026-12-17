import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import {
  ACTION_IDS,
  AI_SOURCES,
  CATEGORIES,
  EXECUTION_STATUSES,
  INCIDENT_STATUSES,
  INVESTIGATION_STEPS,
  LIFECYCLE_STAGES,
  MEMORY_MODES,
  OPEN_INCIDENT_STATUSES,
  SEVERITIES,
} from '@phoenix/shared';
import { applyToJSON } from './plugins';

/** Atomic counters (incident numbers INC-0001…). */
const counterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } }, { versionKey: false });
export const CounterModel = model('Counter', counterSchema);

export async function nextSequence(name: string): Promise<number> {
  const doc = await CounterModel.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return doc?.seq ?? 1;
}

export async function nextIncidentNumber(): Promise<string> {
  return `INC-${String(await nextSequence('incident')).padStart(4, '0')}`;
}

const feedbackSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true },
    confirmed: { type: Boolean, required: true },
    correctedRootCause: { type: String, default: null, maxlength: 500 },
    recommendationHelpful: { type: Boolean, default: null },
    notes: { type: String, default: null, maxlength: 2000 },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const incidentSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    applicationName: { type: String, required: true },
    title: { type: String, required: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 5000 },
    category: { type: String, enum: CATEGORIES, default: 'UNKNOWN' },
    severity: { type: String, enum: SEVERITIES, default: 'P2' },
    status: { type: String, enum: INCIDENT_STATUSES, default: 'DETECTED' },
    fingerprint: { type: String, required: true },
    detectedAt: { type: Date, required: true },
    failureStartedAt: { type: Date, default: null },
    investigation: { type: Schema.Types.Mixed, default: null },
    rootCause: { type: String, default: null },
    evidenceRefs: { type: [String], default: [] },
    recommendedAction: { type: String, enum: [...ACTION_IDS, null], default: null },
    assignee: {
      type: new Schema({ id: { type: Schema.Types.ObjectId, ref: 'User' }, name: String }, { _id: false }),
      default: null,
    },
    recoveryAttemptIds: { type: [Schema.Types.ObjectId], default: [] },
    resolvedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    resolutionNotes: { type: String, default: null },
    aiSummary: { type: String, default: null },
    reportId: { type: Schema.Types.ObjectId, ref: 'InvestigationReport', default: null },
    feedback: { type: [feedbackSchema], default: [] },
    createdBy: { type: String, default: 'system' },
  },
  { timestamps: true },
);
incidentSchema.index({ status: 1, severity: 1, createdAt: -1 });
incidentSchema.index({ fingerprint: 1, status: 1 });
incidentSchema.index({ applicationId: 1, createdAt: -1 });
incidentSchema.index({ title: 'text', description: 'text', number: 'text', applicationName: 'text' });
/** Duplicate protection: at most one OPEN incident per (application, fingerprint). */
incidentSchema.index(
  { applicationId: 1, fingerprint: 1 },
  {
    unique: true,
    name: 'uniq_open_fingerprint',
    partialFilterExpression: { status: { $in: [...OPEN_INCIDENT_STATUSES] } },
  },
);
applyToJSON(incidentSchema, ['feedback', 'createdBy']);

export type IncidentAttrs = InferSchemaType<typeof incidentSchema>;
export type IncidentDoc = HydratedDocument<IncidentAttrs>;
export const IncidentModel = model('Incident', incidentSchema);

const timelineSchema = new Schema(
  {
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    stage: { type: String, enum: LIFECYCLE_STAGES, required: true },
    type: { type: String, required: true, maxlength: 80 },
    message: { type: String, required: true, maxlength: 2000 },
    actor: { type: String, required: true, default: 'system' },
    data: { type: Schema.Types.Mixed, default: undefined },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
timelineSchema.index({ incidentId: 1, at: 1 });
applyToJSON(timelineSchema);
export type TimelineEventAttrs = InferSchemaType<typeof timelineSchema>;
export const IncidentTimelineEventModel = model('IncidentTimelineEvent', timelineSchema);

const investigationReportSchema = new Schema(
  {
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    status: { type: String, enum: ['RUNNING', 'COMPLETED', 'FAILED'], default: 'RUNNING' },
    steps: {
      type: [
        new Schema(
          { step: { type: String, enum: INVESTIGATION_STEPS }, message: String, at: Date },
          { _id: false },
        ),
      ],
      default: [],
    },
    output: { type: Schema.Types.Mixed, default: null },
    memoryMode: { type: String, enum: MEMORY_MODES, default: 'ON' },
    memory: { type: Schema.Types.Mixed, default: null },
    provider: { type: String, enum: AI_SOURCES, default: 'fallback' },
    model: { type: String, default: null },
    latencyMs: { type: Number, default: null },
    tokens: { type: new Schema({ input: Number, output: Number }, { _id: false }), default: null },
    droppedFacts: { type: Number, default: 0 },
    suspiciousLines: { type: Number, default: 0 },
    fallbackReason: { type: String, default: null },
    startedAt: { type: Date, required: true, default: () => new Date() },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
investigationReportSchema.index({ incidentId: 1, startedAt: -1 });
investigationReportSchema.index({ incidentId: 1, memoryMode: 1, startedAt: -1 });
applyToJSON(investigationReportSchema, ['createdAt', 'updatedAt']);
export type InvestigationReportAttrs = InferSchemaType<typeof investigationReportSchema>;
export const InvestigationReportModel = model('InvestigationReport', investigationReportSchema);

const recoveryActionSchema = new Schema(
  {
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', required: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    actionId: { type: String, enum: ACTION_IDS, required: true },
    attempt: { type: Number, required: true, min: 1 },
    /** `${incidentId}:${actionId}:${attempt}`: duplicate-action protection. */
    idempotencyKey: { type: String, required: true, unique: true },
    status: { type: String, enum: EXECUTION_STATUSES, default: 'PENDING' },
    automatic: { type: Boolean, default: false },
    triggeredBy: { type: String, required: true },
    approvalId: { type: Schema.Types.ObjectId, ref: 'Approval', default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    error: { type: String, default: null },
    verification: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
recoveryActionSchema.index({ incidentId: 1, createdAt: 1 });
recoveryActionSchema.index({ actionId: 1, status: 1 });
applyToJSON(recoveryActionSchema, ['createdAt', 'updatedAt', 'applicationId']);
export type RecoveryActionAttrs = InferSchemaType<typeof recoveryActionSchema>;
export const RecoveryActionModel = model('RecoveryAction', recoveryActionSchema);

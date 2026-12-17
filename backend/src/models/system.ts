import { Schema, model, type InferSchemaType, type Model } from 'mongoose';
import { NOTIFICATION_TYPES, ROLES, SECRET_NAMES, SEVERITIES } from '@phoenix/shared';
import { encryptedField, type EncryptedFieldMethods } from '../security/encryptedField';
import { applyToJSON } from './plugins';

const notificationSchema = new Schema(
  {
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: '', maxlength: 2000 },
    severity: { type: String, enum: [...SEVERITIES, null], default: null },
    incidentId: { type: Schema.Types.ObjectId, ref: 'Incident', default: null },
    /** Roles that should see it (empty = everyone). */
    audienceRoles: { type: [{ type: String, enum: ROLES }], default: [] },
    readBy: { type: [Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true },
);
notificationSchema.index({ createdAt: -1 });
applyToJSON(notificationSchema, ['readBy', 'audienceRoles', 'updatedAt']);
export type NotificationAttrs = InferSchemaType<typeof notificationSchema>;
export const NotificationModel = model('Notification', notificationSchema);

const systemConfigurationSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    detection: { type: Schema.Types.Mixed, required: true },
    safety: { type: Schema.Types.Mixed, required: true },
    notifications: { type: Schema.Types.Mixed, required: true },
    updatedBy: { type: String, default: 'system' },
  },
  { timestamps: true, minimize: false },
);
applyToJSON(systemConfigurationSchema);
export type SystemConfigurationAttrs = InferSchemaType<typeof systemConfigurationSchema>;
export const SystemConfigurationModel = model('SystemConfiguration', systemConfigurationSchema);

export const ENCRYPTED_SECRET_COLLECTION = 'encryptedsecrets';
const encryptedSecretSchema = new Schema(
  {
    name: { type: String, enum: SECRET_NAMES, required: true, unique: true },
    /** Display-only mask computed at write time (e.g. `gsk_…a9F2`). */
    masked: { type: String, default: null },
    kid: { type: String, default: null },
    lastRotatedAt: { type: Date, default: null },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true, collection: ENCRYPTED_SECRET_COLLECTION },
);
applyToJSON(encryptedSecretSchema);
encryptedField(encryptedSecretSchema, { fields: ['value'], collection: ENCRYPTED_SECRET_COLLECTION });
export type EncryptedSecretAttrs = InferSchemaType<typeof encryptedSecretSchema>;
export const EncryptedSecretModel = model<EncryptedSecretAttrs, Model<EncryptedSecretAttrs, object, EncryptedFieldMethods>>(
  'EncryptedSecret',
  encryptedSecretSchema,
);

/** Daily redaction counter for the Security Center ("N secrets scrubbed this week"). */
const redactionStatSchema = new Schema(
  {
    day: { type: String, required: true, unique: true }, // YYYY-MM-DD (UTC)
    count: { type: Number, default: 0 },
  },
  { versionKey: false },
);
export const RedactionStatModel = model('RedactionStat', redactionStatSchema);

export async function recordRedactions(count: number, at = new Date()): Promise<void> {
  if (count <= 0) return;
  await RedactionStatModel.updateOne(
    { day: at.toISOString().slice(0, 10) },
    { $inc: { count } },
    { upsert: true },
  );
}

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'dead'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const jobSchema = new Schema(
  {
    type: { type: String, required: true, maxlength: 80 },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: JOB_STATUSES, default: 'queued' },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    runAt: { type: Date, required: true, default: () => new Date() },
    lockedBy: { type: String, default: null },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: null },
    result: { type: Schema.Types.Mixed, default: null },
    idempotencyKey: { type: String, default: undefined },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);
jobSchema.index({ status: 1, runAt: 1 });
jobSchema.index({ status: 1, lockedUntil: 1 });
jobSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
// Finished jobs are purged after 7 days.
jobSchema.index({ finishedAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
applyToJSON(jobSchema);
export type JobAttrs = InferSchemaType<typeof jobSchema>;
export const JobModel = model('Job', jobSchema);

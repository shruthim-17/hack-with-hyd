import { Schema, model, type InferSchemaType, type Model } from 'mongoose';
import { LOG_LEVELS } from '@phoenix/shared';
import { encryptedField, type EncryptedFieldMethods } from '../security/encryptedField';
import { applyToJSON } from './plugins';

const DAY_S = 24 * 60 * 60;

const metricSchema = new Schema(
  {
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    service: { type: String, required: true, maxlength: 120 },
    responseTime: { type: Number, default: null },
    errorRate: { type: Number, default: null },
    cpuUsage: { type: Number, default: null },
    memoryUsage: { type: Number, default: null },
    status: { type: String, enum: ['healthy', 'degraded', 'unhealthy', 'unknown'], required: true },
    statusCode: { type: Number, default: null },
    endpoint: { type: String, default: undefined, maxlength: 256 },
    timestamp: { type: Date, required: true },
  },
  { versionKey: false },
);
metricSchema.index({ applicationId: 1, timestamp: -1 });
metricSchema.index({ timestamp: 1 }, { expireAfterSeconds: 7 * DAY_S });
applyToJSON(metricSchema);
export type MonitoringMetricAttrs = InferSchemaType<typeof metricSchema>;
export const MonitoringMetricModel = model('MonitoringMetric', metricSchema);

/** 1-minute aggregates rolled up from raw metrics, kept 90 days (spec §18). */
const rollupSchema = new Schema(
  {
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    minute: { type: Date, required: true },
    samples: { type: Number, required: true },
    avgResponseTime: { type: Number, default: null },
    maxResponseTime: { type: Number, default: null },
    avgErrorRate: { type: Number, default: null },
    avgCpuUsage: { type: Number, default: null },
    avgMemoryUsage: { type: Number, default: null },
    unhealthySamples: { type: Number, default: 0 },
  },
  { versionKey: false, collection: 'metricrollups' },
);
rollupSchema.index({ applicationId: 1, minute: 1 }, { unique: true });
rollupSchema.index({ minute: 1 }, { expireAfterSeconds: 90 * DAY_S });
applyToJSON(rollupSchema);
export const MetricRollupModel = model('MetricRollup', rollupSchema);

const logSchema = new Schema(
  {
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    service: { type: String, required: true, maxlength: 120 },
    level: { type: String, enum: LOG_LEVELS, required: true },
    /** Always redacted before storage. */
    message: { type: String, required: true, maxlength: 8192 },
    context: { type: Schema.Types.Mixed, default: undefined },
    timestamp: { type: Date, required: true },
    suspicious: { type: Boolean, default: false },
    redactions: { type: Number, default: 0 },
  },
  { versionKey: false },
);
logSchema.index({ applicationId: 1, timestamp: -1 });
logSchema.index({ applicationId: 1, level: 1, timestamp: -1 });
logSchema.index({ timestamp: 1 }, { expireAfterSeconds: 14 * DAY_S });
applyToJSON(logSchema);
export type ApplicationLogAttrs = InferSchemaType<typeof logSchema>;
export const ApplicationLogModel = model('ApplicationLog', logSchema);

const deploymentSchema = new Schema(
  {
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    version: { type: String, required: true, maxlength: 64 },
    previousVersion: { type: String, default: null },
    status: { type: String, enum: ['SUCCEEDED', 'FAILED', 'ROLLED_BACK'], default: 'SUCCEEDED' },
    notes: { type: String, default: '', maxlength: 2000 },
    deployedBy: { type: String, default: 'ci' },
    deployedAt: { type: Date, required: true },
  },
  { timestamps: true },
);
deploymentSchema.index({ applicationId: 1, deployedAt: -1 });
applyToJSON(deploymentSchema, ['createdAt', 'updatedAt']);
export type DeploymentEventAttrs = InferSchemaType<typeof deploymentSchema>;
export const DeploymentEventModel = model('DeploymentEvent', deploymentSchema);

export const CONFIG_SNAPSHOT_COLLECTION = 'configsnapshots';
/** Config snapshots (contents encrypted at rest) used by RESTORE_CONFIGURATION. */
const configSnapshotSchema = new Schema(
  {
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true },
    configVersion: { type: String, required: true, maxlength: 64 },
    label: { type: String, default: '', maxlength: 200 },
    knownGood: { type: Boolean, default: false },
    source: { type: String, default: 'phoenix' },
    takenAt: { type: Date, required: true },
  },
  { timestamps: true, collection: CONFIG_SNAPSHOT_COLLECTION },
);
configSnapshotSchema.index({ applicationId: 1, takenAt: -1 });
configSnapshotSchema.index({ applicationId: 1, knownGood: 1, takenAt: -1 });
applyToJSON(configSnapshotSchema);
encryptedField(configSnapshotSchema, { fields: ['content'], collection: CONFIG_SNAPSHOT_COLLECTION });
export type ConfigSnapshotAttrs = InferSchemaType<typeof configSnapshotSchema>;
export const ConfigSnapshotModel = model<ConfigSnapshotAttrs, Model<ConfigSnapshotAttrs, object, EncryptedFieldMethods>>(
  'ConfigSnapshot',
  configSnapshotSchema,
);

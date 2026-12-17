import { Schema, model, type InferSchemaType, type HydratedDocument, type Model } from 'mongoose';
import { APP_HEALTH, ENVIRONMENTS } from '@phoenix/shared';
import { encryptedField, type EncryptedFieldMethods } from '../security/encryptedField';
import { applyToJSON } from './plugins';

export const APPLICATION_COLLECTION = 'applications';

const applicationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true, maxlength: 80 },
    baseUrl: { type: String, required: true, maxlength: 2048 },
    environment: { type: String, enum: ENVIRONMENTS, required: true },
    description: { type: String, default: '', maxlength: 500 },
    monitoringIntervalMs: { type: Number, default: 30_000, min: 5000 },
    healthEndpoint: { type: String, default: '/health' },
    endpoints: { type: [String], default: [] },
    status: { type: String, enum: APP_HEALTH, default: 'UNKNOWN', index: true },
    lastCheckedAt: { type: Date, default: null },
    currentVersion: { type: String, default: null },
    /** SHA-256 of the ingest token. The token itself is shown once and never stored. */
    ingestTokenHash: { type: String, select: false, index: { unique: true, sparse: true } },
    ingestTokenIssuedAt: { type: Date, default: null },
    authHeaderName: { type: String, default: null, maxlength: 64 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: APPLICATION_COLLECTION },
);
applyToJSON(applicationSchema, ['ingestTokenHash']);
encryptedField(applicationSchema, { fields: ['authHeaderValue'], collection: APPLICATION_COLLECTION });

export type ApplicationAttrs = InferSchemaType<typeof applicationSchema>;
export type ApplicationDoc = HydratedDocument<ApplicationAttrs, EncryptedFieldMethods>;
export const ApplicationModel = model<ApplicationAttrs, Model<ApplicationAttrs, object, EncryptedFieldMethods>>(
  'Application',
  applicationSchema,
);

import { z } from 'zod';
import { APP_HEALTH, LOG_LEVELS } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';

const pct = z.number().min(0).max(100);

/** Metric event format (spec §6). Used by pull probing and push ingest. */
export const metricEventSchema = z.strictObject({
  service: z.string().min(1).max(120),
  applicationId: objectIdSchema,
  responseTime: z.number().min(0).max(600_000).nullable(),
  errorRate: pct.nullable(),
  cpuUsage: pct.nullable(),
  memoryUsage: pct.nullable(),
  status: z.enum(['healthy', 'degraded', 'unhealthy', 'unknown']),
  statusCode: z.number().int().min(0).max(999).nullable().optional(),
  endpoint: z.string().max(256).optional(),
  timestamp: isoDateSchema,
});
export type MetricEvent = z.infer<typeof metricEventSchema>;

export const metricSchema = metricEventSchema.extend({ id: objectIdSchema });
export type Metric = z.infer<typeof metricSchema>;

/** A log line from a monitored app. `message` is redacted before storage. */
export const logEventSchema = z.strictObject({
  applicationId: objectIdSchema,
  service: z.string().min(1).max(120),
  level: z.enum(LOG_LEVELS),
  message: z.string().max(8192),
  context: z.record(z.string(), z.unknown()).optional(),
  timestamp: isoDateSchema,
});
export type LogEvent = z.infer<typeof logEventSchema>;

export const logSchema = logEventSchema.extend({
  id: objectIdSchema,
  /** True if the prompt-guard flagged the line as a possible injection attempt. */
  suspicious: z.boolean(),
  redactions: z.number().int().min(0),
});
export type AppLog = z.infer<typeof logSchema>;

/** Body of POST /api/monitoring/events (push path, ingest-token auth). */
export const ingestBatchSchema = z.strictObject({
  metrics: z.array(metricEventSchema).max(500).default([]),
  logs: z.array(logEventSchema).max(1000).default([]),
});
export type IngestBatch = z.input<typeof ingestBatchSchema>;

export const metricsQuerySchema = z.object({
  applicationId: objectIdSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(300),
});

export const healthSummarySchema = z.object({
  total: z.number().int(),
  byStatus: z.record(z.enum(APP_HEALTH), z.number().int()),
  applications: z.array(
    z.object({
      id: objectIdSchema,
      name: z.string(),
      status: z.enum(APP_HEALTH),
      lastCheckedAt: isoDateSchema.nullable(),
    }),
  ),
});
export type HealthSummary = z.infer<typeof healthSummarySchema>;

export const deploymentEventSchema = z.object({
  id: objectIdSchema,
  applicationId: objectIdSchema,
  version: z.string(),
  previousVersion: z.string().nullable(),
  status: z.enum(['SUCCEEDED', 'FAILED', 'ROLLED_BACK']),
  notes: z.string(),
  deployedAt: isoDateSchema,
});
export type DeploymentEvent = z.infer<typeof deploymentEventSchema>;

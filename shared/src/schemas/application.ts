import { z } from 'zod';
import { APP_HEALTH, ENVIRONMENTS } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';

const pathSchema = z.string().trim().startsWith('/').max(256);

export const applicationInputSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  baseUrl: z.url({ protocol: /^https?$/ }).max(2048),
  environment: z.enum(ENVIRONMENTS),
  description: z.string().trim().max(500).default(''),
  monitoringIntervalMs: z.number().int().min(5000).max(3_600_000).default(30_000),
  healthEndpoint: pathSchema.default('/health'),
  endpoints: z.array(pathSchema).max(20).default([]),
  /** Optional auth header value; stored encrypted, never returned. */
  authHeader: z
    .strictObject({ name: z.string().min(1).max(64), value: z.string().min(1).max(4096) })
    .optional(),
});
export type ApplicationInput = z.input<typeof applicationInputSchema>;
export const applicationUpdateSchema = applicationInputSchema.partial();
export type ApplicationUpdate = z.input<typeof applicationUpdateSchema>;

export const applicationSchema = z.object({
  id: objectIdSchema,
  name: z.string(),
  baseUrl: z.string(),
  environment: z.enum(ENVIRONMENTS),
  description: z.string(),
  monitoringIntervalMs: z.number().int(),
  healthEndpoint: z.string(),
  endpoints: z.array(z.string()),
  authHeaderConfigured: z.boolean(),
  status: z.enum(APP_HEALTH),
  lastCheckedAt: isoDateSchema.nullable(),
  latest: z
    .object({
      responseTime: z.number().nullable(),
      errorRate: z.number().nullable(),
      cpuUsage: z.number().nullable(),
      memoryUsage: z.number().nullable(),
    })
    .optional(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema,
});
export type Application = z.infer<typeof applicationSchema>;

/** Returned once on creation / rotation; stored hashed server-side. */
export const ingestTokenResponseSchema = z.object({ ingestToken: z.string() });

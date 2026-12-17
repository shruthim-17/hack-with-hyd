import { z } from 'zod';
import { ACTION_IDS, ACTION_MODES } from '../constants/enums';

/** Detection rules editable in Settings (SystemConfiguration). */
export const detectionRulesSchema = z.strictObject({
  errorRatePct: z.number().min(0).max(100),
  latencyMs: z.number().int().min(50).max(120_000),
  cpuPct: z.number().min(1).max(100),
  memoryPct: z.number().min(1).max(100),
  repeatedExceptions: z.number().int().min(1).max(1000),
  exceptionWindowMs: z.number().int().min(1000),
  breachesK: z.number().int().min(1).max(10),
  windowN: z.number().int().min(1).max(20),
  cooldownMs: z.number().int().min(0),
});
export type DetectionRules = z.infer<typeof detectionRulesSchema>;

export const safetyPolicySchema = z.strictObject({
  allowAutomaticInProd: z.boolean(),
  actionModes: z.partialRecord(z.enum(ACTION_IDS), z.enum(ACTION_MODES)),
  disabledActions: z.array(z.enum(ACTION_IDS)),
});
export type SafetyPolicy = z.infer<typeof safetyPolicySchema>;

export const systemConfigSchema = z.object({
  detection: detectionRulesSchema,
  safety: safetyPolicySchema,
  notifications: z.object({ emailEnabled: z.boolean(), webhookEnabled: z.boolean() }),
});
export type SystemConfig = z.infer<typeof systemConfigSchema>;
export const updateSystemConfigSchema = z.strictObject({
  detection: detectionRulesSchema.partial().optional(),
  safety: safetyPolicySchema.partial().optional(),
  notifications: z
    .object({ emailEnabled: z.boolean(), webhookEnabled: z.boolean() })
    .partial()
    .optional(),
});

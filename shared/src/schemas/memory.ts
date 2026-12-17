import { z } from 'zod';
import {
  ACTION_IDS,
  CATEGORIES,
  MEMORY_BACKENDS,
  MEMORY_MODES,
  RECOVERY_OUTCOMES,
} from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';

export const metricSnapshotSchema = z.object({
  responseTime: z.number().nullable(),
  errorRate: z.number().nullable(),
  cpuUsage: z.number().nullable(),
  memoryUsage: z.number().nullable(),
  status: z.string(),
});
export type MetricSnapshot = z.infer<typeof metricSnapshotSchema>;

export const memoryRecordSchema = z.object({
  id: objectIdSchema,
  incidentId: objectIdSchema,
  incidentNumber: z.string(),
  applicationId: objectIdSchema,
  applicationName: z.string(),
  description: z.string(),
  category: z.enum(CATEGORIES),
  errorSignature: z.string(),
  rootCause: z.string(),
  confirmedRootCause: z.string().nullable(),
  evidenceSummary: z.string(),
  recoveryAction: z.enum(ACTION_IDS).nullable(),
  outcome: z.enum(RECOVERY_OUTCOMES),
  executionStatus: z.string(),
  verification: z.object({
    before: metricSnapshotSchema.nullable(),
    after: metricSnapshotSchema.nullable(),
  }),
  resolutionTimeMs: z.number().nullable(),
  embeddingModel: z.string(),
  embeddingVersion: z.string(),
  createdAt: isoDateSchema,
});
export type MemoryRecord = z.infer<typeof memoryRecordSchema>;

/**
 * Mongo mirror of every retained memory (above). Used for statistics and as the local cosine
 * fallback when Hindsight is unreachable. Hindsight is the primary memory store.
 */

/**
 * Metadata Phoenix attaches to every Hindsight RETAIN (Hindsight metadata is string → string).
 * Returned on recalled memories, so outcomes can be labelled without trusting the text.
 */
export const hindsightRetainMetadataSchema = z.object({
  incidentId: z.string(),
  incidentNumber: z.string(),
  applicationId: z.string(),
  fingerprint: z.string(),
  category: z.enum(CATEGORIES),
  actionId: z.string(),
  outcome: z.enum(RECOVERY_OUTCOMES),
  confidence: z.string(),
  resolutionTimeMs: z.string(),
  source: z.literal('phoenix'),
});
export type HindsightRetainMetadata = z.infer<typeof hindsightRetainMetadataSchema>;

export const MEMORY_LABELS = [
  'SUCCESSFUL_FIX',
  'FAILED_FIX',
  'REJECTED',
  'ESCALATED',
  'CONTEXT',
] as const;
export type MemoryLabel = (typeof MEMORY_LABELS)[number];

/** One recalled memory, from Hindsight or the local fallback, labelled by outcome. */
export const memoryMatchSchema = z.object({
  /** Hindsight memory id, or Mongo id when from the local fallback. */
  memoryId: z.string(),
  backend: z.enum(MEMORY_BACKENDS),
  text: z.string(),
  /** Hindsight memory type: world | experience | observation | … */
  type: z.string().nullable(),
  incidentId: objectIdSchema.nullable(),
  incidentNumber: z.string().nullable(),
  actionId: z.enum(ACTION_IDS).nullable(),
  outcome: z.enum(RECOVERY_OUTCOMES).nullable(),
  label: z.enum(MEMORY_LABELS),
  /** Cosine similarity (local fallback only; Hindsight returns ranked results without a score). */
  similarity: z.number().min(-1).max(1).nullable(),
  /** Position in recall order (0 = most relevant). */
  rank: z.number().int().min(0),
  occurredAt: isoDateSchema.nullable(),
  /** Successful fix eligible to be recommended (relevant, permitted, preconditions hold). */
  recommendable: z.boolean(),
});
export type MemoryMatch = z.infer<typeof memoryMatchSchema>;

/** Result of a recall for one incident, attached to the investigation. */
export const memoryRecallSchema = z.object({
  backend: z.enum(MEMORY_BACKENDS),
  bankId: z.string().nullable(),
  query: z.string(),
  matches: z.array(memoryMatchSchema),
  latencyMs: z.number().nullable(),
  /** Set when Hindsight was unreachable and the local fallback answered. */
  fallbackReason: z.string().nullable(),
});
export type MemoryRecall = z.infer<typeof memoryRecallSchema>;

/** Per-service "learned runbook" produced by Hindsight REFLECT (spec §10). */
export const learnedRunbookSchema = z.object({
  applicationId: objectIdSchema,
  applicationName: z.string(),
  bankId: z.string(),
  backend: z.enum(MEMORY_BACKENDS),
  text: z.string(),
  basedOnCount: z.number().int().min(0),
  generatedAt: isoDateSchema,
});
export type LearnedRunbook = z.infer<typeof learnedRunbookSchema>;

export const memoryModeSchema = z.enum(MEMORY_MODES);

/** One point of the learning curve: repeated incidents with the same fingerprint (spec §13). */
export const learningCurvePointSchema = z.object({
  incidentId: objectIdSchema,
  incidentNumber: z.string(),
  detectedAt: isoDateSchema,
  memoryMode: z.enum(MEMORY_MODES),
  confidence: z.number().min(0).max(1).nullable(),
  mttrMs: z.number().nullable(),
  outcome: z.enum(RECOVERY_OUTCOMES).nullable(),
  memoriesUsed: z.array(
    memoryMatchSchema.pick({ memoryId: true, text: true, label: true, backend: true }),
  ),
});
export const learningCurveSchema = z.object({
  fingerprint: z.string(),
  applicationName: z.string(),
  category: z.enum(CATEGORIES),
  points: z.array(learningCurvePointSchema),
});
export type LearningCurve = z.infer<typeof learningCurveSchema>;

export const memorySearchSchema = z.strictObject({
  query: z.string().trim().min(1).max(2000),
  category: z.enum(CATEGORIES).optional(),
  topK: z.number().int().min(1).max(20).default(5),
});
export type MemorySearchInput = z.input<typeof memorySearchSchema>;

export const memoryListQuerySchema = z.object({
  category: z.enum(CATEGORIES).optional(),
  outcome: z.enum(RECOVERY_OUTCOMES).optional(),
  applicationId: objectIdSchema.optional(),
});

export const memoryStatisticsSchema = z.object({
  backend: z.enum(MEMORY_BACKENDS),
  hindsightReachable: z.boolean(),
  banks: z.number().int(),
  total: z.number().int(),
  byOutcome: z.record(z.enum(RECOVERY_OUTCOMES), z.number().int()),
  byCategory: z.array(z.object({ category: z.enum(CATEGORIES), count: z.number().int() })),
  actionPerformance: z.array(
    z.object({
      actionId: z.enum(ACTION_IDS),
      category: z.enum(CATEGORIES),
      successes: z.number().int(),
      failures: z.number().int(),
      effectiveness: z.number().min(0).max(1),
    }),
  ),
});
export type MemoryStatistics = z.infer<typeof memoryStatisticsSchema>;

/** Human feedback on an incident's diagnosis (spec §13). */
export const feedbackSchema = z.strictObject({
  confirmed: z.boolean(),
  correctedRootCause: z.string().trim().min(3).max(500).optional(),
  recommendationHelpful: z.boolean().optional(),
  notes: z.string().trim().max(2000).optional(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

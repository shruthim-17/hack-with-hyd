import { z } from 'zod';
import {
  ACTION_IDS,
  AI_SOURCES,
  CATEGORIES,
  INVESTIGATION_STEPS,
  SEVERITIES,
} from '../constants/enums';
import { MEMORY_BACKENDS, MEMORY_MODES } from '../constants/enums';
import { isoDateSchema, objectIdSchema } from './common';
import { memoryRecallSchema } from './memory';

/**
 * Evidence reference format: `<kind>:<id>` where kind is one of log|metric|deploy|config|memory|incident.
 * The backend drops any fact citing a ref that does not exist in the DB.
 */
export const EVIDENCE_KINDS = ['log', 'metric', 'deploy', 'config', 'memory', 'incident'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const evidenceRefSchema = z
  .string()
  .regex(
    /^(log|metric|deploy|config|memory|incident):[a-zA-Z0-9_-]{1,64}$/,
    'Invalid evidence ref',
  );

export const factSchema = z.strictObject({
  text: z.string().min(1).max(500),
  evidenceRefs: z.array(evidenceRefSchema).min(1).max(10),
});
export const hypothesisSchema = z.strictObject({
  text: z.string().min(1).max(500),
  likelihood: z.number().min(0).max(1),
});

/**
 * Investigation output (spec §8). Built as a factory so the server can restrict
 * `recommendedActionId` to the enum of currently-permitted actions.
 */
export const makeInvestigationOutputSchema = (
  allowedActions: readonly [string, ...string[]] = ACTION_IDS,
) =>
  z.strictObject({
    problem: z.string().min(1).max(300),
    affectedService: z.string().min(1).max(120),
    rootCause: z.string().min(1).max(500),
    category: z.enum(CATEGORIES),
    severity: z.enum(SEVERITIES),
    confidence: z.number().min(0).max(1),
    facts: z.array(factSchema).max(20),
    hypotheses: z.array(hypothesisSchema).max(10),
    impact: z.string().max(500),
    recommendedActionId: z.enum(allowedActions as readonly [string, ...string[]]).nullable(),
    alternativeActionIds: z.array(z.enum(allowedActions as readonly [string, ...string[]])).max(5),
    requiresApproval: z.boolean(),
    memoryInfluence: z.string().max(500).nullable(),
    summary: z.string().max(2000),
    source: z.enum(AI_SOURCES),
  });
export const investigationOutputSchema = makeInvestigationOutputSchema();
export type InvestigationOutput = z.infer<typeof investigationOutputSchema>;

export const investigationProgressSchema = z.object({
  incidentId: objectIdSchema,
  reportId: objectIdSchema,
  step: z.enum(INVESTIGATION_STEPS),
  message: z.string(),
  at: isoDateSchema,
});
export type InvestigationProgress = z.infer<typeof investigationProgressSchema>;

export const investigationReportSchema = z.object({
  id: objectIdSchema,
  incidentId: objectIdSchema,
  status: z.enum(['RUNNING', 'COMPLETED', 'FAILED']),
  steps: z.array(
    z.object({ step: z.enum(INVESTIGATION_STEPS), message: z.string(), at: isoDateSchema }),
  ),
  output: investigationOutputSchema.nullable(),
  /** ON = Hindsight recall fed the reasoning; OFF = no recall (generic, lower confidence). */
  memoryMode: z.enum(MEMORY_MODES),
  /** Memories used for this decision (empty when memoryMode is OFF). */
  memory: memoryRecallSchema.nullable(),
  provider: z.enum(AI_SOURCES),
  model: z.string().nullable(),
  latencyMs: z.number().nullable(),
  tokens: z.object({ input: z.number(), output: z.number() }).nullable(),
  droppedFacts: z.number().int().min(0),
  suspiciousLines: z.number().int().min(0),
  fallbackReason: z.string().nullable(),
  startedAt: isoDateSchema,
  completedAt: isoDateSchema.nullable(),
});
export type InvestigationReport = z.infer<typeof investigationReportSchema>;

export const aiStatusSchema = z.object({
  provider: z.enum(AI_SOURCES),
  mode: z.enum(['LIVE', 'FALLBACK']),
  model: z.string().nullable(),
  circuit: z.enum(['CLOSED', 'OPEN', 'HALF_OPEN']),
  embeddingProvider: z.string(),
  vectorSearch: z.boolean(),
  memoryBackend: z.enum(MEMORY_BACKENDS),
  hindsightReachable: z.boolean(),
  /** Global Memory ON/OFF used for automatic investigations (PUT /ai/memory-mode). */
  memoryMode: z.enum(MEMORY_MODES).optional(),
});
export type AIStatus = z.infer<typeof aiStatusSchema>;

/** Body of POST /ai/investigate/:incidentId. */
export const investigateRequestSchema = z.strictObject({
  memoryMode: z.enum(MEMORY_MODES).default('ON'),
});
export type InvestigateRequest = z.input<typeof investigateRequestSchema>;

/** GET /ai/compare/:incidentId: memory OFF vs ON side by side (spec: Memory ON/OFF toggle). */
export const memoryComparisonSchema = z.object({
  incidentId: objectIdSchema,
  off: investigationReportSchema.nullable(),
  on: investigationReportSchema.nullable(),
});
export type MemoryComparison = z.infer<typeof memoryComparisonSchema>;

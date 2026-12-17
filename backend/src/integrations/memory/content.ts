import {
  ACTION_IDS,
  CATEGORIES,
  RECOVERY_OUTCOMES,
  hindsightRetainMetadataSchema,
  type ActionId,
  type Category,
  type HindsightRetainMetadata,
  type MemoryLabel,
  type MetricSnapshot,
  type RecoveryOutcome,
} from '@phoenix/shared';
import { localRedactor } from '../ai/redaction';
import type { Redactor } from '../ai/types';
import type { RetainInput } from './types';

export const OUTCOME_LABEL: Record<RecoveryOutcome, MemoryLabel> = {
  SUCCESS: 'SUCCESSFUL_FIX',
  FAILED: 'FAILED_FIX',
  REJECTED: 'REJECTED',
  ESCALATED: 'ESCALATED',
};

const snap = (s: MetricSnapshot | null): string =>
  s
    ? `status=${s.status} rt=${s.responseTime ?? 'n/a'}ms err=${s.errorRate ?? 'n/a'}% cpu=${s.cpuUsage ?? 'n/a'}% mem=${s.memoryUsage ?? 'n/a'}%`
    : 'n/a';

/** Structured plain text retained to Hindsight (redacted). */
export function buildRetainContent(input: RetainInput, redactor: Redactor = localRedactor): string {
  const r = (s: string) => redactor.redact(s).text;
  const lines = [
    `Incident ${input.incidentNumber} on ${input.applicationName} (${input.occurredAt})`,
    `Problem: ${r(input.problem)}`,
    `Category: ${input.category}`,
    `Error signature: ${r(input.errorSignature)}`,
    `AI root cause: ${r(input.rootCause)}`,
    `Human-confirmed root cause: ${input.confirmedRootCause ? r(input.confirmedRootCause) : 'not confirmed'}`,
    `Evidence: ${r(input.evidenceSummary)}`,
    ...(input.keyLogLines.length ? ['Key log lines:', ...input.keyLogLines.slice(0, 8).map((l) => `- ${r(l).slice(0, 300)}`)] : []),
    `Action taken: ${input.actionId ?? 'none'}`,
    `Approval decision: ${input.approvalDecision ? r(input.approvalDecision) : 'n/a'}`,
    `Execution status: ${input.executionStatus}`,
    `Outcome: ${input.outcome}`,
    `Verification before: ${snap(input.verification.before)}`,
    `Verification after: ${snap(input.verification.after)}`,
    `Resolution time: ${input.resolutionTimeMs != null ? `${Math.round(input.resolutionTimeMs / 1000)}s` : 'n/a'}`,
  ];
  if (input.feedbackNotes) lines.push(`Engineer feedback: ${r(input.feedbackNotes)}`);
  return lines.join('\n');
}

/** Text embedded for the local fallback (same shape for stored records and queries). */
export function signatureText(p: { category: string; errorSignature: string; problem: string; keyLogLines?: string[] }): string {
  return [p.category, p.problem, p.errorSignature, ...(p.keyLogLines ?? []).slice(0, 5)].join('\n');
}

export function buildRetainMetadata(input: RetainInput): HindsightRetainMetadata {
  return hindsightRetainMetadataSchema.parse({
    incidentId: input.incidentId,
    incidentNumber: input.incidentNumber,
    applicationId: input.applicationId,
    fingerprint: input.fingerprint,
    category: input.category,
    actionId: input.actionId ?? 'NONE',
    outcome: input.outcome,
    confidence: input.confidence != null ? input.confidence.toFixed(2) : '',
    resolutionTimeMs: input.resolutionTimeMs != null ? String(Math.round(input.resolutionTimeMs)) : '',
    source: 'phoenix',
  });
}

export function buildRetainTags(input: RetainInput): string[] {
  return [`category:${input.category}`, `outcome:${input.outcome}`, `action:${input.actionId ?? 'NONE'}`];
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;
export const asObjectId = (v: string | null | undefined): string | null => (v && OBJECT_ID.test(v) ? v : null);
export const asActionId = (v: string | null | undefined): ActionId | null =>
  v && (ACTION_IDS as readonly string[]).includes(v) ? (v as ActionId) : null;
export const asCategory = (v: string | null | undefined): Category | null =>
  v && (CATEGORIES as readonly string[]).includes(v) ? (v as Category) : null;
export const asOutcome = (v: string | null | undefined): RecoveryOutcome | null =>
  v && (RECOVERY_OUTCOMES as readonly string[]).includes(v) ? (v as RecoveryOutcome) : null;

export interface StructuredLabel {
  incidentId: string | null;
  incidentNumber: string | null;
  actionId: ActionId | null;
  outcome: RecoveryOutcome | null;
  category: Category | null;
  label: MemoryLabel;
}

/** Label from Phoenix metadata (never from the free text). No Phoenix metadata → CONTEXT. */
export function labelFromMetadata(metadata: Record<string, string> | null | undefined): StructuredLabel | null {
  if (!metadata || metadata.source !== 'phoenix') return null;
  const parsed = hindsightRetainMetadataSchema.safeParse(metadata);
  if (!parsed.success) return null;
  const m = parsed.data;
  return {
    incidentId: asObjectId(m.incidentId),
    incidentNumber: m.incidentNumber,
    actionId: asActionId(m.actionId),
    outcome: m.outcome,
    category: m.category,
    label: OUTCOME_LABEL[m.outcome],
  };
}

/** Fallback when a recalled fact has tags but lost metadata (tags are set by Phoenix too). */
export function labelFromTags(tags: readonly string[] | null | undefined): Pick<StructuredLabel, 'actionId' | 'outcome' | 'category' | 'label'> | null {
  if (!tags?.length) return null;
  const get = (p: string) => tags.find((t) => t.startsWith(p))?.slice(p.length);
  const outcome = asOutcome(get('outcome:'));
  if (!outcome) return null;
  return { outcome, actionId: asActionId(get('action:')), category: asCategory(get('category:')), label: OUTCOME_LABEL[outcome] };
}

export const contextLabel = (): StructuredLabel => ({
  incidentId: null,
  incidentNumber: null,
  actionId: null,
  outcome: null,
  category: null,
  label: 'CONTEXT',
});

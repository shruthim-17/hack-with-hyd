import { randomBytes } from 'node:crypto';
import type {
  ActionId,
  InvestigationProgress,
  InvestigationReport,
  InvestigationStep,
  MemoryMode,
  MemoryRecall,
} from '@phoenix/shared';
import type { MemoryEngine } from '../engines/memoryEngine';
import { buildRecallQuery } from '../engines/memoryEngine';
import type { RootCauseEngine } from '../engines/rootCauseEngine';
import { analyse } from '../integrations/ai/deterministicProvider';
import { isSuspicious } from '../integrations/ai/redaction';
import { systemClock, type Clock, type InvestigationContext, type Redactor } from '../integrations/ai/types';

/** Port: Socket.IO + domain events (backend-core wires `investigation:progress`, `memory:recalled`, …). */
export interface InvestigationEmitter {
  progress(p: InvestigationProgress): void;
  memoryRecalled?(r: MemoryRecall & { incidentId: string }): void;
  completed?(report: InvestigationReport): void;
}

/** Port: persists `InvestigationReport` (upsert by id). */
export interface ReportRepo {
  save(report: InvestigationReport): Promise<void>;
}

export interface InvestigationAgentDeps {
  rootCause: RootCauseEngine;
  /** Null disables recall entirely (treated as Memory OFF). */
  memory: MemoryEngine | null;
  emitter?: InvestigationEmitter;
  reports?: ReportRepo;
  redactor?: Redactor;
  clock?: Clock;
  newId?: () => string;
  preconditionsHold?: (actionId: ActionId) => boolean;
  logger?: { warn(obj: object, msg?: string): void };
}

export const newObjectId = (): string => randomBytes(12).toString('hex');

/**
 * Investigation workflow (spec §8/§9): streams progress steps, recalls memory when ON,
 * runs root-cause analysis and returns a validated `InvestigationReport`. Never throws for AI failures.
 */
export class InvestigationAgent {
  private readonly clock: Clock;
  constructor(private readonly deps: InvestigationAgentDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  async investigate(
    ctx: InvestigationContext,
    opts: { memoryMode: MemoryMode; reportId?: string },
  ): Promise<InvestigationReport> {
    const iso = () => new Date(this.clock.now()).toISOString();
    const memoryMode: MemoryMode = this.deps.memory ? opts.memoryMode : 'OFF';
    const report: InvestigationReport = {
      id: opts.reportId ?? (this.deps.newId ?? newObjectId)(),
      incidentId: ctx.incident.id,
      status: 'RUNNING',
      steps: [],
      output: null,
      memoryMode,
      memory: null,
      provider: 'fallback',
      model: null,
      latencyMs: null,
      tokens: null,
      droppedFacts: 0,
      suspiciousLines: 0,
      fallbackReason: null,
      startedAt: iso(),
      completedAt: null,
    };
    const step = (s: InvestigationStep, message: string) => {
      const at = iso();
      report.steps.push({ step: s, message, at });
      this.deps.emitter?.progress({ incidentId: report.incidentId, reportId: report.id, step: s, message, at });
    };
    const save = async () => {
      try {
        await this.deps.reports?.save(structuredClone(report));
      } catch (err) {
        this.deps.logger?.warn({ err: (err as Error).message }, 'failed to persist investigation report');
      }
    };

    try {
      await save();
      step(
        'collecting_evidence',
        `Collected ${ctx.logs.length} log lines, ${ctx.metrics.length} metric samples, ${ctx.deployments.length} deployments, ${ctx.configChanges.length} config changes`,
      );
      const suspicious = ctx.logs.filter((l) => l.suspicious || isSuspicious(l.message)).length;
      const prelim = analyse({ ...ctx, memory: null });
      step(
        'analysing_logs',
        `Signature scan suggests ${prelim.category}${suspicious ? `; ${suspicious} suspicious line(s) flagged as possible prompt injection` : ''}`,
      );

      let memory: MemoryRecall | null = null;
      if (memoryMode === 'ON' && this.deps.memory) {
        const category = prelim.category !== 'UNKNOWN' ? prelim.category : ctx.incident.category ?? 'UNKNOWN';
        const query = buildRecallQuery(ctx, category, this.deps.redactor);
        try {
          memory = await this.deps.memory.recall({
            applicationId: ctx.incident.applicationId,
            category,
            query,
            allowedActions: ctx.allowedActions,
            preconditionsHold: this.deps.preconditionsHold,
          });
        } catch (err) {
          memory = {
            backend: 'local-fallback',
            bankId: null,
            query,
            matches: [],
            latencyMs: null,
            fallbackReason: `Memory unavailable: ${(err as Error).message.slice(0, 160)}`,
          };
        }
        const ok = memory.matches.filter((m) => m.label === 'SUCCESSFUL_FIX').length;
        const failed = memory.matches.filter((m) => m.label === 'FAILED_FIX').length;
        step(
          'querying_memory',
          `${memory.backend === 'hindsight' ? 'Hindsight' : 'LOCAL FALLBACK'} recall: ${memory.matches.length} memories (${ok} successful fixes, ${failed} failed fixes)${memory.fallbackReason ? `; ${memory.fallbackReason}` : ''}`,
        );
        this.deps.emitter?.memoryRecalled?.({ ...memory, incidentId: report.incidentId });
      } else {
        step('querying_memory', 'Memory OFF: recall skipped (generic diagnosis)');
      }
      report.memory = memory;

      step('reasoning', 'Reasoning over evidence');
      const run = await this.deps.rootCause.analyse({ ...ctx, memory }, memoryMode);
      step(
        'validating',
        `Validated output from ${run.provider}${run.droppedFacts ? `; dropped ${run.droppedFacts} fact(s) with unknown evidence` : ''}${run.fallbackReason ? `; fallback: ${run.fallbackReason}` : ''}`,
      );
      Object.assign(report, {
        output: run.output,
        provider: run.provider,
        model: run.model,
        latencyMs: run.latencyMs,
        tokens: run.tokens,
        droppedFacts: run.droppedFacts,
        suspiciousLines: run.suspiciousLines,
        fallbackReason: run.fallbackReason,
        status: 'COMPLETED',
      } satisfies Partial<InvestigationReport>);
      step('done', `${run.output.category}: ${run.output.recommendedActionId ?? 'no action'} (confidence ${Math.round(run.output.confidence * 100)}%)`);
    } catch (err) {
      report.status = 'FAILED';
      report.fallbackReason = `Investigation failed: ${(err as Error).message.slice(0, 200)}`;
      step('done', 'Investigation failed; escalate to an engineer');
    }
    report.completedAt = iso();
    await save();
    this.deps.emitter?.completed?.(report);
    return report;
  }
}

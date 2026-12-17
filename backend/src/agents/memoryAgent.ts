import type { LearnedRunbook } from '@phoenix/shared';
import type { MemoryEngine, RetainResult } from '../engines/memoryEngine';
import type { AppRef, RetainInput } from '../integrations/memory/types';

export interface MemoryAgentEmitter {
  retained?(e: { incidentId: string; result: RetainResult }): void;
  runbookUpdated?(runbook: LearnedRunbook): void;
}

/**
 * Retains every resolved or escalated incident (spec §10 RETAIN) and refreshes the
 * per-service learned runbook (REFLECT) afterwards.
 */
export class MemoryAgent {
  constructor(
    private readonly engine: MemoryEngine,
    private readonly emitter: MemoryAgentEmitter = {},
    private readonly logger?: { warn(obj: object, msg?: string): void },
  ) {}

  async retainOutcome(input: RetainInput, opts: { refreshRunbook?: boolean } = {}): Promise<RetainResult> {
    const result = await this.engine.retain(input);
    this.emitter.retained?.({ incidentId: input.incidentId, result });
    if (opts.refreshRunbook !== false) {
      await this.refreshRunbook(input).catch((err: unknown) =>
        this.logger?.warn({ err: (err as Error).message }, 'runbook refresh failed'),
      );
    }
    return result;
  }

  async refreshRunbook(app: AppRef): Promise<LearnedRunbook> {
    const runbook = await this.engine.learnedRunbook(
      { applicationId: app.applicationId, applicationName: app.applicationName },
      { refresh: true },
    );
    this.emitter.runbookUpdated?.(runbook);
    return runbook;
  }

  runbook(app: AppRef): Promise<LearnedRunbook> {
    return this.engine.learnedRunbook(app);
  }
}

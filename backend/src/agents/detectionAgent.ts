import { DOMAIN_EVENTS, metricEventSchema, type LogEvent, type MetricEvent } from '@phoenix/shared';
import type { DetectionEngine, DetectionOutcome } from '../engines/detectionEngine';
import type { DomainEventBus } from './monitoringAgent';

/**
 * Thin wiring: metrics/logs → DetectionEngine → `failure.detected`.
 * Only NEW failures are emitted; duplicates are attached to the open incident by the engine's repo.
 */
export class DetectionAgent {
  constructor(
    private readonly engine: DetectionEngine,
    private readonly bus: DomainEventBus,
    private readonly onError: (err: unknown) => void = () => undefined,
  ) {}

  /** Subscribe to `metric.recorded` when the bus supports `on`. */
  attach(): void {
    this.bus.on?.(DOMAIN_EVENTS.METRIC_RECORDED, (payload) => {
      const parsed = metricEventSchema.safeParse(payload);
      if (parsed.success) void this.handleMetric(parsed.data).catch(this.onError);
    });
  }

  async handleMetric(metric: MetricEvent): Promise<DetectionOutcome> {
    const outcome = await this.engine.evaluateMetric(metric);
    this.publish(outcome);
    return outcome;
  }

  async handleLogs(logs: LogEvent[]): Promise<DetectionOutcome[]> {
    const outcomes = await this.engine.ingestLogs(logs);
    outcomes.forEach((o) => this.publish(o));
    return outcomes;
  }

  private publish(outcome: DetectionOutcome): void {
    if (outcome.kind === 'new') this.bus.emit(DOMAIN_EVENTS.FAILURE_DETECTED, outcome.failure);
  }
}

import { DOMAIN_EVENTS, type LogEvent, type MetricEvent } from '@phoenix/shared';
import type { HealthChange, MonitoringEngine } from '../engines/monitoringEngine';

/** Minimal event-bus contract; the lead wires the real backend event bus. */
export interface DomainEventBus {
  emit(event: string, payload: unknown): void;
  on?(event: string, handler: (payload: unknown) => void): void;
}

export interface MonitoringAgentHooks {
  /** Throttled broadcast (socket `metric:new`). */
  onMetricBroadcast?(metric: MetricEvent): void;
  /** Logs from push ingest / pull collection (the lead forwards these to DetectionAgent). */
  onLogs?(logs: LogEvent[]): void;
  onError?(applicationId: string, err: unknown): void;
}

/**
 * Thin wiring: MonitoringEngine → domain events.
 * - every metric → `metric.recorded`
 * - health transitions (throttled 1/app/s) → `app.health_changed`
 */
export class MonitoringAgent {
  constructor(
    private readonly engine: MonitoringEngine,
    private readonly bus: DomainEventBus,
    private readonly hooks: MonitoringAgentHooks = {},
  ) {
    engine.listener = {
      onMetric: (m) => this.bus.emit(DOMAIN_EVENTS.METRIC_RECORDED, m),
      onMetricBroadcast: (m) => this.hooks.onMetricBroadcast?.(m),
      onHealthChanged: (c: HealthChange) => this.bus.emit(DOMAIN_EVENTS.APP_HEALTH_CHANGED, c),
      onLogs: (logs) => this.hooks.onLogs?.(logs),
      onError: (id, err) => this.hooks.onError?.(id, err),
    };
  }

  start(): void {
    this.engine.start();
  }

  stop(): void {
    this.engine.stop();
  }
}

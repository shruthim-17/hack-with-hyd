import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { FAULT_SCENARIOS } from '@phoenix/shared';
import type { FaultController } from './faults';

export interface AppMetrics {
  registry: Registry;
  httpRequests: Counter<'method' | 'route' | 'status'>;
  httpDuration: Histogram<'method' | 'route' | 'status'>;
  dbTimeouts: Counter;
}

/** Prometheus metrics for GET /metrics (own registry per app instance). */
export function createMetrics(faults: FaultController): AppMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: 'shopnest' });
  collectDefaultMetrics({ register: registry });

  const httpRequests = new Counter({
    name: 'http_requests_total',
    help: 'HTTP requests served',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [registry],
  });
  const httpDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 8],
    registers: [registry],
  });
  const dbTimeouts = new Counter({
    name: 'shopnest_db_timeouts_total',
    help: 'Database calls that failed with ECONNTIMEOUT',
    registers: [registry],
  });
  new Gauge({
    name: 'shopnest_fault_active',
    help: 'Active fault scenarios (1 = active)',
    labelNames: ['scenario'] as const,
    registers: [registry],
    collect() {
      for (const s of FAULT_SCENARIOS) this.set({ scenario: s }, faults.isActive(s) ? 1 : 0);
    },
  });
  new Gauge({
    name: 'shopnest_release_info',
    help: 'Running release (value always 1)',
    labelNames: ['version', 'config_version'] as const,
    registers: [registry],
    collect() {
      this.reset();
      this.set({ version: faults.version, config_version: faults.configVersion }, 1);
    },
  });
  new Gauge({
    name: 'shopnest_cpu_usage_percent',
    help: 'Process CPU usage (% of one core)',
    registers: [registry],
    collect() {
      this.set(faults.resourceUsage().cpuUsage);
    },
  });
  new Gauge({
    name: 'shopnest_memory_usage_percent',
    help: 'Accounted memory as % of container limit',
    registers: [registry],
    collect() {
      this.set(faults.resourceUsage().memoryUsage);
    },
  });
  return { registry, httpRequests, httpDuration, dbTimeouts };
}

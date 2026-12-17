import { metricColors } from '@/design/chartTheme';

export type MetricKey = 'responseTime' | 'errorRate' | 'cpuUsage' | 'memoryUsage';

export const METRIC_META: Record<MetricKey, { label: string; unit: string; color: string }> = {
  responseTime: { label: 'Latency', unit: 'ms', color: metricColors.latency },
  errorRate: { label: 'Error rate', unit: '%', color: metricColors.errorRate },
  cpuUsage: { label: 'CPU', unit: '%', color: metricColors.cpu },
  memoryUsage: { label: 'Memory', unit: '%', color: metricColors.memory },
};

export function formatMetric(key: MetricKey, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return METRIC_META[key].unit === 'ms' ? `${Math.round(v)} ms` : `${v.toFixed(1)}%`;
}

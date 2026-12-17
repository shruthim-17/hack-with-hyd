import type { ActionId } from '@phoenix/shared';
import type { MetricComparison, VerificationResult } from '../engines/verificationEngine';

const fmt = (row: MetricComparison): string | null => {
  if (row.before === null && row.after === null) return null;
  const unit = row.metric === 'responseTime' ? 'ms' : row.metric === 'status' ? '' : '%';
  const label: Record<MetricComparison['metric'], string> = {
    responseTime: 'latency',
    errorRate: 'errors',
    cpuUsage: 'CPU',
    memoryUsage: 'memory',
    status: 'status',
  };
  const v = (x: number | string | null) =>
    x === null ? 'n/a' : typeof x === 'number' ? `${Math.round(x * 10) / 10}${unit}` : x.toUpperCase();
  return `${label[row.metric]} ${v(row.before)}→${v(row.after)}`;
};

/** One-line before/after summary, e.g. "latency 4500ms→180ms, errors 35%→0%, status UNHEALTHY→HEALTHY". */
export function summarizeComparison(result: VerificationResult): string {
  return result.comparison
    .map(fmt)
    .filter((s): s is string => s !== null)
    .join(', ');
}

/** Deterministic resolution report text (used directly in fallback mode, or as AI input). */
export function buildVerificationReport(actionId: ActionId, result: VerificationResult): string {
  const metrics = summarizeComparison(result);
  if (result.passed) {
    return `${actionId} verified: ${result.reason}.${metrics ? ` ${metrics}.` : ''} Incident resolved by the verification engine.`;
  }
  return `${actionId} did not fix the incident: ${result.reason}.${metrics ? ` ${metrics}.` : ''} Automatic execution stopped and the incident was escalated; this attempt is stored as negative evidence.`;
}

/**
 * Retention rollup (spec §18): raw MonitoringMetric (7-day TTL) is rolled up into 1-minute
 * aggregates (90-day TTL) before it expires. Idempotent: re-running a window overwrites the same
 * (applicationId, minute) buckets via $merge.
 */
import { MetricRollupModel, MonitoringMetricModel } from '../models/monitoring';
import type { JobHandler } from './worker';

export const RETENTION_ROLLUP_JOB = 'retention.rollup';

export interface RollupWindow {
  from: Date;
  to: Date;
}

export async function rollupMetrics({ from, to }: RollupWindow): Promise<{ buckets: number }> {
  await MonitoringMetricModel.aggregate([
    { $match: { timestamp: { $gte: from, $lt: to } } },
    {
      $group: {
        _id: { applicationId: '$applicationId', minute: { $dateTrunc: { date: '$timestamp', unit: 'minute' } } },
        samples: { $sum: 1 },
        avgResponseTime: { $avg: '$responseTime' },
        maxResponseTime: { $max: '$responseTime' },
        avgErrorRate: { $avg: '$errorRate' },
        avgCpuUsage: { $avg: '$cpuUsage' },
        avgMemoryUsage: { $avg: '$memoryUsage' },
        unhealthySamples: { $sum: { $cond: [{ $eq: ['$status', 'unhealthy'] }, 1, 0] } },
      },
    },
    {
      $project: {
        _id: 0,
        applicationId: '$_id.applicationId',
        minute: '$_id.minute',
        samples: 1,
        avgResponseTime: 1,
        maxResponseTime: 1,
        avgErrorRate: 1,
        avgCpuUsage: 1,
        avgMemoryUsage: 1,
        unhealthySamples: 1,
      },
    },
    {
      $merge: {
        into: MetricRollupModel.collection.collectionName,
        on: ['applicationId', 'minute'],
        whenMatched: 'replace',
        whenNotMatched: 'insert',
      },
    },
  ]);
  const buckets = await MetricRollupModel.countDocuments({ minute: { $gte: from, $lt: to } });
  return { buckets };
}

/** Job handler: rolls up the window in the payload, or the previous full hour. */
export const retentionRollupHandler: JobHandler = async (job) => {
  const p = job.payload as { from?: string; to?: string };
  const to = p.to ? new Date(p.to) : new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  const from = p.from ? new Date(p.from) : new Date(to.getTime() - 3_600_000);
  return rollupMetrics({ from, to });
};

/** Idempotency key for the hourly rollup of the hour ending at `to`. */
export const rollupKey = (to: Date): string => `${RETENTION_ROLLUP_JOB}:${to.toISOString()}`;

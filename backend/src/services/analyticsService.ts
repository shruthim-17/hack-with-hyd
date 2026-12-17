import {
  ACTION_IDS,
  CATEGORIES,
  OPEN_INCIDENT_STATUSES,
  SEVERITIES,
  type ActionId,
  type Category,
  type IncidentAnalytics,
  type OverviewAnalytics,
  type PublicStats,
  type RecoveryAnalytics,
  type Severity,
} from '@phoenix/shared';
import { ApplicationModel } from '../models/application';
import { IncidentModel, RecoveryActionModel } from '../models/incident';

const DAY_MS = 24 * 3600_000;

function dayKeys(days: number, now = new Date()): string[] {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

const startOf = (days: number): Date => new Date(`${dayKeys(days)[0]}T00:00:00.000Z`);

const MTTR_EXPR = { $subtract: ['$resolvedAt', { $ifNull: ['$failureStartedAt', '$detectedAt'] }] };
const MTTD_EXPR = { $subtract: ['$detectedAt', '$failureStartedAt'] };

async function aiAccuracy(): Promise<{ confirmed: number; corrected: number; rate: number | null }> {
  // Latest feedback per incident decides whether the diagnosis was confirmed or corrected.
  const rows = await IncidentModel.aggregate<{ _id: boolean; n: number }>([
    { $match: { 'feedback.0': { $exists: true } } },
    { $project: { last: { $arrayElemAt: ['$feedback', -1] } } },
    { $group: { _id: '$last.confirmed', n: { $sum: 1 } } },
  ]);
  const confirmed = rows.find((r) => r._id === true)?.n ?? 0;
  const corrected = rows.find((r) => r._id === false)?.n ?? 0;
  const total = confirmed + corrected;
  return { confirmed, corrected, rate: total ? confirmed / total : null };
}

async function recoveryCounts(): Promise<{ succeeded: number; failed: number }> {
  const rows = await RecoveryActionModel.aggregate<{ _id: string; n: number }>([
    { $match: { status: { $in: ['SUCCEEDED', 'FAILED', 'TIMED_OUT'] } } },
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  const get = (s: string) => rows.find((r) => r._id === s)?.n ?? 0;
  return { succeeded: get('SUCCEEDED'), failed: get('FAILED') + get('TIMED_OUT') };
}

export class AnalyticsService {
  async overview(): Promise<OverviewAnalytics> {
    const since = startOf(14);
    const [appRows, active, critical, rec, mttr, acc, incidentsPerDay, recoveriesPerDay] = await Promise.all([
      ApplicationModel.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      IncidentModel.countDocuments({ status: { $in: [...OPEN_INCIDENT_STATUSES] } }),
      IncidentModel.countDocuments({ status: { $in: [...OPEN_INCIDENT_STATUSES] }, severity: 'P0' }),
      recoveryCounts(),
      IncidentModel.aggregate<{ mttr: number | null; mttd: number | null }>([
        { $match: { $or: [{ resolvedAt: { $ne: null } }, { failureStartedAt: { $ne: null } }] } },
        {
          $group: {
            _id: null,
            mttr: { $avg: { $cond: [{ $ne: ['$resolvedAt', null] }, MTTR_EXPR, null] } },
            mttd: { $avg: { $cond: [{ $ne: ['$failureStartedAt', null] }, MTTD_EXPR, null] } },
          },
        },
      ]),
      aiAccuracy(),
      IncidentModel.aggregate<{ _id: string; n: number }>([
        { $match: { detectedAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } }, n: { $sum: 1 } } },
      ]),
      RecoveryActionModel.aggregate<{ _id: string; n: number }>([
        { $match: { status: 'SUCCEEDED', finishedAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$finishedAt' } }, n: { $sum: 1 } } },
      ]),
    ]);
    const appCount = (s: string) => appRows.find((r) => r._id === s)?.n ?? 0;
    const monitored = appRows.reduce((a, r) => a + r.n, 0);
    const keys = dayKeys(14);
    const series = (rows: { _id: string; n: number }[]) => keys.map((k) => rows.find((r) => r._id === k)?.n ?? 0);
    const attempts = rec.succeeded + rec.failed;
    return {
      monitoredApps: monitored,
      healthyApps: appCount('HEALTHY'),
      unhealthyApps: appCount('UNHEALTHY') + appCount('DEGRADED'),
      activeIncidents: active,
      criticalIncidents: critical,
      successfulRecoveries: rec.succeeded,
      recoverySuccessRate: attempts ? rec.succeeded / attempts : 0,
      avgMttrMs: mttr[0]?.mttr ?? null,
      avgMttdMs: mttr[0]?.mttd ?? null,
      aiAccuracy: acc.rate,
      sparklines: { incidents: series(incidentsPerDay), recoveries: series(recoveriesPerDay) },
    };
  }

  async incidents(days = 30): Promise<IncidentAnalytics> {
    const since = startOf(days);
    const match = { detectedAt: { $gte: since } };
    const [trend, bySeverity, byCategory, top, mttr] = await Promise.all([
      IncidentModel.aggregate<{ _id: string; n: number }>([
        { $match: match },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } }, n: { $sum: 1 } } },
      ]),
      IncidentModel.aggregate<{ _id: Severity; n: number }>([{ $match: match }, { $group: { _id: '$severity', n: { $sum: 1 } } }]),
      IncidentModel.aggregate<{ _id: Category; n: number }>([{ $match: match }, { $group: { _id: '$category', n: { $sum: 1 } } }]),
      IncidentModel.aggregate<{ _id: string; n: number }>([
        { $match: match },
        { $group: { _id: '$applicationName', n: { $sum: 1 } } },
        { $sort: { n: -1, _id: 1 } },
        { $limit: 5 },
      ]),
      IncidentModel.aggregate<{ _id: string; mttr: number | null; mttd: number | null }>([
        { $match: match },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } },
            mttr: { $avg: { $cond: [{ $ne: ['$resolvedAt', null] }, MTTR_EXPR, null] } },
            mttd: { $avg: { $cond: [{ $ne: ['$failureStartedAt', null] }, MTTD_EXPR, null] } },
          },
        },
      ]),
    ]);
    const keys = dayKeys(days);
    return {
      trend: keys.map((date) => ({ date, count: trend.find((t) => t._id === date)?.n ?? 0 })),
      bySeverity: SEVERITIES.map((severity) => ({ severity, count: bySeverity.find((s) => s._id === severity)?.n ?? 0 })),
      byCategory: CATEGORIES.map((category) => ({ category, count: byCategory.find((c) => c._id === category)?.n ?? 0 })).filter(
        (c) => c.count > 0,
      ),
      topServices: top.map((t) => ({ applicationName: t._id, count: t.n })),
      mttrTrend: keys.map((date) => {
        const row = mttr.find((m) => m._id === date);
        return { date, mttrMs: row?.mttr ?? null, mttdMs: row?.mttd ?? null };
      }),
    };
  }

  async recovery(): Promise<RecoveryAnalytics> {
    const [rec, byAction, acc] = await Promise.all([
      recoveryCounts(),
      RecoveryActionModel.aggregate<{ _id: { actionId: ActionId; status: string }; n: number }>([
        { $match: { status: { $in: ['SUCCEEDED', 'FAILED', 'TIMED_OUT'] } } },
        { $group: { _id: { actionId: '$actionId', status: '$status' }, n: { $sum: 1 } } },
      ]),
      aiAccuracy(),
    ]);
    const total = rec.succeeded + rec.failed;
    return {
      total,
      succeeded: rec.succeeded,
      failed: rec.failed,
      successRate: total ? rec.succeeded / total : 0,
      byAction: ACTION_IDS.map((actionId) => {
        const succeeded = byAction.filter((r) => r._id.actionId === actionId && r._id.status === 'SUCCEEDED').reduce((a, r) => a + r.n, 0);
        const failed = byAction.filter((r) => r._id.actionId === actionId && r._id.status !== 'SUCCEEDED').reduce((a, r) => a + r.n, 0);
        return { actionId, succeeded, failed, effectiveness: succeeded + failed ? succeeded / (succeeded + failed) : 0 };
      }).filter((a) => a.succeeded + a.failed > 0),
      aiAccuracy: acc,
    };
  }

  async publicStats(): Promise<PublicStats> {
    const [systemsWatched, incidentsResolved] = await Promise.all([
      ApplicationModel.countDocuments(),
      IncidentModel.countDocuments({ status: { $in: ['RESOLVED', 'CLOSED'] }, resolvedAt: { $ne: null } }),
    ]);
    return { systemsWatched, incidentsResolved };
  }
}

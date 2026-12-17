import { z } from 'zod';
import { ACTION_IDS, CATEGORIES, SEVERITIES } from '../constants/enums';

export const overviewAnalyticsSchema = z.object({
  monitoredApps: z.number().int(),
  healthyApps: z.number().int(),
  unhealthyApps: z.number().int(),
  activeIncidents: z.number().int(),
  criticalIncidents: z.number().int(),
  successfulRecoveries: z.number().int(),
  recoverySuccessRate: z.number().min(0).max(1),
  avgMttrMs: z.number().nullable(),
  avgMttdMs: z.number().nullable(),
  aiAccuracy: z.number().min(0).max(1).nullable(),
  sparklines: z.record(z.string(), z.array(z.number())),
});
export type OverviewAnalytics = z.infer<typeof overviewAnalyticsSchema>;

export const incidentAnalyticsSchema = z.object({
  trend: z.array(z.object({ date: z.string(), count: z.number().int() })),
  bySeverity: z.array(z.object({ severity: z.enum(SEVERITIES), count: z.number().int() })),
  byCategory: z.array(z.object({ category: z.enum(CATEGORIES), count: z.number().int() })),
  topServices: z.array(z.object({ applicationName: z.string(), count: z.number().int() })),
  mttrTrend: z.array(
    z.object({ date: z.string(), mttrMs: z.number().nullable(), mttdMs: z.number().nullable() }),
  ),
});
export type IncidentAnalytics = z.infer<typeof incidentAnalyticsSchema>;

export const recoveryAnalyticsSchema = z.object({
  total: z.number().int(),
  succeeded: z.number().int(),
  failed: z.number().int(),
  successRate: z.number().min(0).max(1),
  byAction: z.array(
    z.object({
      actionId: z.enum(ACTION_IDS),
      succeeded: z.number().int(),
      failed: z.number().int(),
      effectiveness: z.number(),
    }),
  ),
  aiAccuracy: z.object({
    confirmed: z.number().int(),
    corrected: z.number().int(),
    rate: z.number().nullable(),
  }),
});
export type RecoveryAnalytics = z.infer<typeof recoveryAnalyticsSchema>;

/** Public, unauthenticated stats for the login screen. */
export const publicStatsSchema = z.object({
  systemsWatched: z.number().int(),
  incidentsResolved: z.number().int(),
});
export type PublicStats = z.infer<typeof publicStatsSchema>;

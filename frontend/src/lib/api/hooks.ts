import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InvestigationProgress,
  MemoryMode,
  MemoryRecall,
  Metric,
  VerificationProgress,
} from '@phoenix/shared';
import { api, type IncidentListParams, type TimeRangeParams } from './endpoints';
import { qk } from './queryKeys';

const LIVE = { staleTime: Infinity, gcTime: 10 * 60_000 } as const;

export const useAiStatus = () => useQuery({ queryKey: qk.aiStatus, queryFn: api.ai.status });
export const usePublicStats = () =>
  useQuery({ queryKey: qk.publicStats, queryFn: api.analytics.publicStats, retry: 1 });
export const useApplications = () =>
  useQuery({ queryKey: qk.applications, queryFn: api.applications.list });
export const useMonitoringHealth = () =>
  useQuery({ queryKey: qk.monitoringHealth, queryFn: api.monitoring.health });
export const useMetrics = (params: TimeRangeParams, enabled = true) =>
  useQuery({ queryKey: qk.metrics(params), queryFn: () => api.monitoring.metrics(params), enabled });
export const useLogs = (params: TimeRangeParams, enabled = true) =>
  useQuery({ queryKey: qk.logs(params), queryFn: () => api.monitoring.logs(params), enabled });

/** Ring buffer written by the socket (`metric:new`); never fetched. */
export const useLiveMetrics = (key: string) =>
  useQuery<Metric[]>({ queryKey: qk.liveMetrics(key), queryFn: () => [], ...LIVE });
export const useInvestigationLive = (incidentId: string) =>
  useQuery<InvestigationProgress[]>({
    queryKey: qk.investigationLive(incidentId),
    queryFn: () => [],
    ...LIVE,
  });
export const useVerificationLive = (incidentId: string) =>
  useQuery<VerificationProgress[]>({
    queryKey: qk.verification(incidentId),
    queryFn: () => [],
    ...LIVE,
  });
export const useMemoryRecallLive = (incidentId: string) =>
  useQuery<(MemoryRecall & { incidentId: string }) | null>({
    queryKey: qk.memoryRecall(incidentId),
    queryFn: () => null,
    ...LIVE,
  });
export const useRebirth = (incidentId: string) =>
  useQuery<number | null>({ queryKey: qk.rebirth(incidentId), queryFn: () => null, ...LIVE });

export const useIncidents = (params: IncidentListParams) =>
  useQuery({
    queryKey: qk.incidentList(params),
    queryFn: () => api.incidents.list(params),
    placeholderData: (prev) => prev,
  });
export const useIncident = (id: string | undefined) =>
  useQuery({
    queryKey: qk.incident(id ?? ''),
    queryFn: () => api.incidents.one(id!),
    enabled: Boolean(id),
  });
export const useInvestigation = (incidentId: string | undefined) =>
  useQuery({
    queryKey: qk.investigation(incidentId ?? ''),
    queryFn: () => api.ai.investigation(incidentId!),
    enabled: Boolean(incidentId),
  });
export const useComparison = (incidentId: string | undefined) =>
  useQuery({
    queryKey: qk.compare(incidentId ?? ''),
    queryFn: () => api.ai.compare(incidentId!),
    enabled: Boolean(incidentId),
  });
export const useLearningCurve = (incidentId: string | undefined) =>
  useQuery({
    queryKey: qk.learningCurve(incidentId ?? ''),
    queryFn: () => api.memory.learningCurve(incidentId!),
    enabled: Boolean(incidentId),
  });
export const useSimilar = (incidentId: string | undefined) =>
  useQuery({
    queryKey: qk.similar(incidentId ?? ''),
    queryFn: () => api.memory.similar(incidentId!),
    enabled: Boolean(incidentId),
  });
export const useRunbook = (applicationId: string | undefined) =>
  useQuery({
    queryKey: qk.runbook(applicationId ?? ''),
    queryFn: () => api.memory.runbook(applicationId!),
    enabled: Boolean(applicationId),
  });
export const useMemoryStats = () =>
  useQuery({ queryKey: qk.memoryStats, queryFn: api.memory.statistics });
export const useMemoryList = (params: { category?: string; outcome?: string; applicationId?: string }) =>
  useQuery({ queryKey: qk.memoryList(params), queryFn: () => api.memory.list(params) });

export const useHealingActions = () =>
  useQuery({ queryKey: qk.healingActions, queryFn: api.healing.actions, staleTime: 5 * 60_000 });
export const useHealingHistory = (params: { incidentId?: string } = {}) =>
  useQuery({ queryKey: qk.healingHistory(params), queryFn: () => api.healing.history(params) });
export const useApprovals = (params: { status?: string; incidentId?: string } = {}) =>
  useQuery({ queryKey: qk.approvals(params), queryFn: () => api.approvals.list(params) });

export const useOverview = () => useQuery({ queryKey: qk.overview, queryFn: api.analytics.overview });
export const useIncidentAnalytics = () =>
  useQuery({ queryKey: qk.incidentAnalytics, queryFn: api.analytics.incidents });
export const useRecoveryAnalytics = () =>
  useQuery({ queryKey: qk.recoveryAnalytics, queryFn: api.analytics.recovery });
export const useScenarios = () =>
  useQuery({ queryKey: qk.scenarios, queryFn: api.simulation.scenarios, staleTime: 5 * 60_000 });
export const useAudit = (enabled = true) =>
  useQuery({ queryKey: qk.audit, queryFn: api.audit.list, enabled });
export const useAuditVerify = () => useQuery({ queryKey: qk.auditVerify, queryFn: api.audit.verify });
export const useSecurityStatus = (enabled = true) =>
  useQuery({ queryKey: qk.security, queryFn: api.security.status, enabled });
export const useNotifications = () =>
  useQuery({ queryKey: qk.notifications, queryFn: api.notifications.list });
export const useConfig = () => useQuery({ queryKey: qk.config, queryFn: api.config.get });
export const useUsers = (enabled = true) =>
  useQuery({ queryKey: qk.users, queryFn: api.users.list, enabled });

/** Run (or re-run) an investigation with Memory ON or OFF. */
export function useInvestigate(incidentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memoryMode: MemoryMode) => api.ai.investigate(incidentId, memoryMode),
    onSuccess: (report) => {
      if (report && typeof report === 'object' && 'id' in report) {
        qc.setQueryData(qk.investigation(incidentId), report);
      }
      void qc.invalidateQueries({ queryKey: qk.compare(incidentId) });
      void qc.invalidateQueries({ queryKey: qk.learningCurve(incidentId) });
    },
  });
}

export function useApprovalDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      d: { id: string; decision: 'approve'; note?: string } | { id: string; decision: 'reject'; reason: string },
    ) => (d.decision === 'approve' ? api.approvals.approve(d.id, d.note) : api.approvals.reject(d.id, d.reason)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.approvalsAll });
      void qc.invalidateQueries({ queryKey: qk.incidentsAll });
    },
  });
}

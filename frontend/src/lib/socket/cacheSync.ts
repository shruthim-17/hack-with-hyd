import type { QueryClient } from '@tanstack/react-query';
import {
  SOCKET_EVENTS,
  socketPayloadSchemas,
  type AIStatus,
  type Application,
  type Approval,
  type Incident,
  type IncidentDetail,
  type InvestigationProgress,
  type InvestigationReport,
  type Metric,
  type Notification as PhoenixNotification,
  type Paginated,
  type SocketEventName,
  type SocketPayloads,
  type VerificationProgress,
} from '@phoenix/shared';
import { qk } from '../api/queryKeys';

export const LIVE_WINDOW_MS = 5 * 60_000;
export const LIVE_MAX_POINTS = 400;
export const FLEET_KEY = 'fleet';

/** Validate an incoming payload against the shared Zod schema. Invalid payloads are dropped. */
export function parseSocketPayload<E extends SocketEventName>(
  event: E,
  payload: unknown,
): SocketPayloads[E] | null {
  const result = socketPayloadSchemas[event].safeParse(payload);
  return result.success ? (result.data as SocketPayloads[E]) : null;
}

function appendLive(qc: QueryClient, key: string, metric: Metric): void {
  qc.setQueryData<Metric[]>(qk.liveMetrics(key), (prev = []) => {
    const cutoff = new Date(metric.timestamp).getTime() - LIVE_WINDOW_MS;
    const next = [...prev, metric].filter((m) => new Date(m.timestamp).getTime() >= cutoff);
    return next.length > LIVE_MAX_POINTS ? next.slice(-LIVE_MAX_POINTS) : next;
  });
}

function patchIncidentEverywhere(qc: QueryClient, incident: Incident): void {
  qc.setQueriesData<Paginated<Incident>>({ queryKey: qk.incidentLists }, (page) =>
    page && Array.isArray(page.items)
      ? {
          ...page,
          items: page.items.map((i) => (i.id === incident.id ? { ...i, ...incident } : i)),
        }
      : page,
  );
  qc.setQueryData<IncidentDetail>(qk.incident(incident.id), (prev) =>
    prev ? { ...prev, ...incident, timeline: prev.timeline } : prev,
  );
}

function upsertApproval(qc: QueryClient, approval: Approval): void {
  qc.setQueriesData<Approval[]>({ queryKey: qk.approvalsAll }, (list) => {
    if (!Array.isArray(list)) return list;
    const exists = list.some((a) => a.id === approval.id);
    return exists ? list.map((a) => (a.id === approval.id ? approval : a)) : [approval, ...list];
  });
}

export interface SocketSideEffects {
  /** Screen-reader announcement (aria-live polite). */
  announce?: (message: string, urgent?: boolean) => void;
  toast?: (kind: 'info' | 'success' | 'error' | 'warning', message: string) => void;
}

/**
 * Apply one validated socket event to the TanStack Query cache. Pure with respect to React:
 * everything goes through setQueryData / invalidateQueries so components re-render from cache.
 */
export function applySocketEvent<E extends SocketEventName>(
  qc: QueryClient,
  event: E,
  payload: SocketPayloads[E],
  fx: SocketSideEffects = {},
): void {
  switch (event) {
    case SOCKET_EVENTS.METRIC_NEW: {
      const m = payload as SocketPayloads['metric:new'];
      appendLive(qc, m.applicationId, m);
      appendLive(qc, FLEET_KEY, m);
      qc.setQueryData<Application[]>(qk.applications, (apps) =>
        apps?.map((a) =>
          a.id === m.applicationId
            ? {
                ...a,
                lastCheckedAt: m.timestamp,
                latest: {
                  responseTime: m.responseTime,
                  errorRate: m.errorRate,
                  cpuUsage: m.cpuUsage,
                  memoryUsage: m.memoryUsage,
                },
              }
            : a,
        ),
      );
      return;
    }
    case SOCKET_EVENTS.APP_HEALTH_CHANGED: {
      const p = payload as SocketPayloads['app:health-changed'];
      qc.setQueryData<Application[]>(qk.applications, (apps) =>
        apps?.map((a) => (a.id === p.applicationId ? { ...a, status: p.to } : a)),
      );
      void qc.invalidateQueries({ queryKey: qk.monitoringHealth });
      void qc.invalidateQueries({ queryKey: qk.overview });
      fx.announce?.(`${p.name} is now ${p.to.toLowerCase()}`);
      return;
    }
    case SOCKET_EVENTS.INCIDENT_CREATED: {
      const inc = payload as SocketPayloads['incident:created'];
      void qc.invalidateQueries({ queryKey: qk.incidentLists });
      void qc.invalidateQueries({ queryKey: qk.analyticsAll });
      const urgent = inc.severity === 'P0';
      fx.announce?.(`New incident ${inc.number}: ${inc.title}`, urgent);
      fx.toast?.(urgent ? 'error' : 'warning', `${inc.number} · ${inc.title}`);
      return;
    }
    case SOCKET_EVENTS.INCIDENT_UPDATED: {
      const inc = payload as SocketPayloads['incident:updated'];
      const { previousStatus: _prev, ...incident } = inc;
      patchIncidentEverywhere(qc, incident);
      // Timeline is not part of the payload: refetch detail so the Flight Path lights the new stage.
      void qc.invalidateQueries({ queryKey: qk.incident(inc.id) });
      void qc.invalidateQueries({ queryKey: qk.overview });
      if (inc.previousStatus && inc.previousStatus !== inc.status) {
        fx.announce?.(`${inc.number} is now ${inc.status.toLowerCase().replace('_', ' ')}`);
      }
      return;
    }
    case SOCKET_EVENTS.INVESTIGATION_PROGRESS: {
      const p = payload as InvestigationProgress;
      qc.setQueryData<InvestigationProgress[]>(qk.investigationLive(p.incidentId), (prev = []) =>
        prev.some((s) => s.reportId === p.reportId && s.step === p.step)
          ? prev
          : [...prev.filter((s) => s.reportId === p.reportId), p],
      );
      return;
    }
    case SOCKET_EVENTS.INVESTIGATION_COMPLETED: {
      const report = payload as InvestigationReport;
      qc.setQueryData(qk.investigation(report.incidentId), report);
      void qc.invalidateQueries({ queryKey: qk.compare(report.incidentId) });
      void qc.invalidateQueries({ queryKey: qk.incident(report.incidentId) });
      void qc.invalidateQueries({ queryKey: qk.learningCurve(report.incidentId) });
      fx.announce?.('Investigation complete');
      return;
    }
    case SOCKET_EVENTS.APPROVAL_REQUESTED: {
      const a = payload as Approval;
      upsertApproval(qc, a);
      fx.toast?.('warning', `Approval needed: ${a.incidentNumber} · ${a.actionId}`);
      fx.announce?.(`Approval requested for ${a.incidentNumber}`);
      return;
    }
    case SOCKET_EVENTS.APPROVAL_RESOLVED: {
      upsertApproval(qc, payload as Approval);
      void qc.invalidateQueries({ queryKey: qk.approvalsAll });
      return;
    }
    case SOCKET_EVENTS.RECOVERY_STARTED:
    case SOCKET_EVENTS.RECOVERY_EXECUTED:
    case SOCKET_EVENTS.RECOVERY_FAILED:
    case SOCKET_EVENTS.RECOVERY_VERIFIED: {
      const action = payload as SocketPayloads['recovery:started'];
      void qc.invalidateQueries({ queryKey: qk.healingAll });
      void qc.invalidateQueries({ queryKey: qk.incident(action.incidentId) });
      if (event === SOCKET_EVENTS.RECOVERY_VERIFIED) {
        qc.setQueryData(qk.rebirth(action.incidentId), Date.now());
        void qc.invalidateQueries({ queryKey: qk.analyticsAll });
        void qc.invalidateQueries({ queryKey: qk.memoryAll });
        fx.announce?.('Recovery verified');
        fx.toast?.('success', 'Recovery verified');
      } else if (event === SOCKET_EVENTS.RECOVERY_FAILED) {
        fx.announce?.('Recovery failed verification', true);
        fx.toast?.('error', 'Recovery failed verification');
      }
      return;
    }
    case SOCKET_EVENTS.VERIFICATION_PROGRESS: {
      const v = payload as VerificationProgress;
      qc.setQueryData<VerificationProgress[]>(qk.verification(v.incidentId), (prev = []) => [
        ...prev.filter((p) => p.recoveryActionId === v.recoveryActionId && p.sample !== v.sample),
        v,
      ]);
      return;
    }
    case SOCKET_EVENTS.INCIDENT_ESCALATED: {
      const p = payload as SocketPayloads['incident:escalated'];
      void qc.invalidateQueries({ queryKey: qk.incident(p.incidentId) });
      void qc.invalidateQueries({ queryKey: qk.incidentLists });
      fx.announce?.(`${p.number} escalated: ${p.reason}`, true);
      return;
    }
    case SOCKET_EVENTS.NOTIFICATION_NEW: {
      const n = payload as PhoenixNotification;
      qc.setQueryData<PhoenixNotification[]>(qk.notifications, (prev) =>
        prev ? [n, ...prev.filter((x) => x.id !== n.id)] : prev,
      );
      return;
    }
    case SOCKET_EVENTS.MEMORY_RECALLED: {
      const r = payload as SocketPayloads['memory:recalled'];
      qc.setQueryData(qk.memoryRecall(r.incidentId), r);
      return;
    }
    case SOCKET_EVENTS.SYSTEM_AI_MODE: {
      const p = payload as SocketPayloads['system:ai-mode'];
      qc.setQueryData<AIStatus>(qk.aiStatus, (prev) =>
        prev
          ? {
              ...prev,
              provider: p.provider,
              mode: p.mode,
              memoryBackend: p.memoryBackend,
              hindsightReachable: p.memoryBackend === 'hindsight',
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: qk.aiStatus });
      return;
    }
    default:
      return;
  }
}

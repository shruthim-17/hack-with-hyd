import {
  LIFECYCLE_STAGES,
  type IncidentStatus,
  type LifecycleStage,
  type TimelineEvent,
} from '@phoenix/shared';

export type StageState = 'pending' | 'active' | 'done' | 'failed' | 'skipped';

export interface StageView {
  stage: LifecycleStage;
  index: number;
  state: StageState;
  /** First event time for the stage. */
  at: string | null;
  /** Time spent in the stage (until the next reached stage, or now when active). */
  durationMs: number | null;
  events: TimelineEvent[];
}

export const STAGE_LABEL: Record<LifecycleStage, string> = {
  MONITOR: 'Monitor',
  DETECT: 'Detect',
  INVESTIGATE: 'Investigate',
  ROOT_CAUSE: 'Root cause',
  MEMORY: 'Memory',
  INCIDENT: 'Incident',
  RECOMMEND: 'Recommend',
  POLICY: 'Policy',
  EXECUTE: 'Execute',
  VERIFY: 'Verify',
  LEARN: 'Learn',
};

/** Minimum stage implied by an incident status, for when the timeline lags behind. */
export const STATUS_STAGE: Record<IncidentStatus, LifecycleStage> = {
  DETECTED: 'DETECT',
  INVESTIGATING: 'INVESTIGATE',
  IDENTIFIED: 'ROOT_CAUSE',
  AWAITING_APPROVAL: 'POLICY',
  MITIGATING: 'EXECUTE',
  MONITORING: 'VERIFY',
  RESOLVED: 'VERIFY',
  CLOSED: 'LEARN',
  ESCALATED: 'VERIFY',
};

const FAILURE_TYPE = /(fail|reject|escalat|denied|blocked|timed_out|timeout)/i;

export interface FlightPathInput {
  status: IncidentStatus;
  detectedAt: string;
  failureStartedAt: string | null;
  resolvedAt?: string | null;
  timeline: readonly TimelineEvent[];
}

/**
 * Map an incident's timeline + status onto the 11 lifecycle stages.
 * Rules: stages with events (or implied by status) before the furthest reached stage are done
 * (or skipped when they have no event); the furthest stage is active while the incident is open,
 * failed when escalated or its last event is a failure, done when resolved/closed.
 */
export function computeFlightPath(input: FlightPathInput, now: number = Date.now()): StageView[] {
  const byStage = new Map<LifecycleStage, TimelineEvent[]>();
  for (const e of [...input.timeline].sort((a, b) => a.at.localeCompare(b.at))) {
    const list = byStage.get(e.stage) ?? [];
    list.push(e);
    byStage.set(e.stage, list);
  }

  const implicitAt = new Map<LifecycleStage, string>();
  implicitAt.set('MONITOR', input.failureStartedAt ?? input.detectedAt);
  implicitAt.set('DETECT', input.detectedAt);

  const idx = (s: LifecycleStage) => LIFECYCLE_STAGES.indexOf(s);
  let furthest = idx(STATUS_STAGE[input.status]);
  for (const s of byStage.keys()) furthest = Math.max(furthest, idx(s));

  const closedOut = input.status === 'RESOLVED' || input.status === 'CLOSED';
  const escalated = input.status === 'ESCALATED';

  const views: StageView[] = LIFECYCLE_STAGES.map((stage, index) => {
    const events = byStage.get(stage) ?? [];
    const at = events[0]?.at ?? implicitAt.get(stage) ?? null;
    let state: StageState;
    if (index > furthest) state = 'pending';
    else if (index < furthest) state = at ? 'done' : 'skipped';
    else {
      const last = events[events.length - 1];
      if (escalated || (last && FAILURE_TYPE.test(last.type))) state = 'failed';
      else if (closedOut) state = 'done';
      else state = 'active';
    }
    return { stage, index, state, at, durationMs: null, events };
  });

  // Durations: from this stage's start to the next stage that has a start time.
  for (let i = 0; i < views.length; i++) {
    const v = views[i]!;
    if (!v.at || v.state === 'pending' || v.state === 'skipped') continue;
    const start = new Date(v.at).getTime();
    const next = views.slice(i + 1).find((n) => n.at && n.state !== 'pending');
    let end: number | null = next?.at ? new Date(next.at).getTime() : null;
    if (end === null) {
      if (v.state === 'active') end = now;
      else if (input.resolvedAt) end = new Date(input.resolvedAt).getTime();
      else {
        const lastEvent = v.events[v.events.length - 1];
        end = lastEvent ? new Date(lastEvent.at).getTime() : null;
      }
    }
    v.durationMs = end !== null && end >= start ? end - start : null;
  }
  return views;
}

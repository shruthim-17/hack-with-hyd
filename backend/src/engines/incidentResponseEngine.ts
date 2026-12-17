import {
  DOMAIN_EVENTS,
  isAllowedTransition,
  type IncidentStatus,
  type LifecycleStage,
} from '@phoenix/shared';
import { HealingError } from '../actions/errors';
import {
  systemClock,
  type Clock,
  type EventBus,
  type IncidentRepo,
  type IncidentState,
  type IncidentStatusPatch,
  type TimelineSink,
} from '../actions/ports';
import { redeemVerificationPass, type VerificationPass } from './verificationEngine';

export const STAGE_FOR_STATUS: Record<IncidentStatus, LifecycleStage> = {
  DETECTED: 'DETECT',
  INVESTIGATING: 'INVESTIGATE',
  IDENTIFIED: 'ROOT_CAUSE',
  AWAITING_APPROVAL: 'POLICY',
  MITIGATING: 'EXECUTE',
  MONITORING: 'VERIFY',
  RESOLVED: 'VERIFY',
  CLOSED: 'LEARN',
  ESCALATED: 'INCIDENT',
};

export interface IncidentTransitionedEvent {
  incident: IncidentState;
  from: IncidentStatus;
  to: IncidentStatus;
  reason: string;
  actor: string;
  at: string;
}

export interface IncidentResponseEngineDeps {
  incidents: IncidentRepo;
  timeline: TimelineSink;
  events: EventBus;
  clock?: Clock;
}

/**
 * The only way an incident status changes (spec §3.2, §9). Every change is an atomic CAS on the
 * expected `from` status, recorded to the timeline, then emitted. RESOLVED is reachable only
 * through `resolveVerified`, which requires a pass minted by the verification engine.
 */
export class IncidentResponseEngine {
  private readonly clock: Clock;

  constructor(private readonly deps: IncidentResponseEngineDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  async transition(
    id: string,
    from: IncidentStatus,
    to: IncidentStatus,
    reason: string,
    actor = 'system',
  ): Promise<IncidentState> {
    if (to === 'RESOLVED') {
      throw new HealingError(
        'ILLEGAL_TRANSITION',
        'An incident can only be RESOLVED by the verification engine',
        { from, to },
      );
    }
    return this.apply(id, from, to, reason, actor);
  }

  /** ESCALATED + `incident.escalated` event (notify humans). */
  async escalate(id: string, from: IncidentStatus, reason: string, actor = 'system'): Promise<IncidentState> {
    const incident = await this.transition(id, from, 'ESCALATED', reason, actor);
    await this.deps.events.emit(DOMAIN_EVENTS.INCIDENT_ESCALATED, {
      incidentId: incident.id,
      number: incident.number,
      reason,
      at: this.clock.now().toISOString(),
    });
    return incident;
  }

  /** MONITORING → RESOLVED. Requires an unforgeable, single-use pass from the verification engine. */
  async resolveVerified(id: string, pass: VerificationPass, reason: string): Promise<IncidentState> {
    if (!redeemVerificationPass(pass, id)) {
      throw new HealingError(
        'ILLEGAL_TRANSITION',
        'RESOLVED requires a passed verification issued by the verification engine',
      );
    }
    return this.apply(id, 'MONITORING', 'RESOLVED', reason, 'phoenix-verification');
  }

  private async apply(
    id: string,
    from: IncidentStatus,
    to: IncidentStatus,
    reason: string,
    actor: string,
  ): Promise<IncidentState> {
    if (!isAllowedTransition(from, to)) {
      throw new HealingError('ILLEGAL_TRANSITION', `Illegal transition ${from} → ${to}`, { from, to });
    }
    const now = this.clock.now().toISOString();
    const patch: IncidentStatusPatch = {};
    if (to === 'RESOLVED') patch.resolvedAt = now;
    if (to === 'CLOSED') patch.closedAt = now;

    const updated = await this.deps.incidents.updateStatusIfCurrent(id, from, to, patch);
    if (!updated) {
      const current = await this.deps.incidents.findById(id);
      if (!current) throw new HealingError('NOT_FOUND', 'Incident not found');
      throw new HealingError(
        'CONFLICT',
        `Incident is ${current.status}, expected ${from}; transition to ${to} not applied`,
        { expected: from, actual: current.status, to },
      );
    }
    await this.deps.timeline.append({
      incidentId: id,
      stage: STAGE_FOR_STATUS[to],
      type: 'incident.transitioned',
      message: `${from} → ${to}: ${reason}`,
      actor,
      data: { from, to },
    });
    const event: IncidentTransitionedEvent = { incident: updated, from, to, reason, actor, at: now };
    await this.deps.events.emit(DOMAIN_EVENTS.INCIDENT_TRANSITIONED, event);
    return updated;
  }
}

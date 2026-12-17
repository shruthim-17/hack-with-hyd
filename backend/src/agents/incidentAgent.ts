import {
  ALLOWED_TRANSITIONS,
  SEVERITY_LABEL,
  type IncidentStatus,
  type LifecycleStage,
  type Severity,
} from '@phoenix/shared';
import { STAGE_FOR_STATUS } from '../engines/incidentResponseEngine';

/** Statuses a caller may request next (RESOLVED is excluded: only verification can resolve). */
export function manualNextStatuses(status: IncidentStatus): IncidentStatus[] {
  return ALLOWED_TRANSITIONS[status].filter((s) => s !== 'RESOLVED');
}

export const stageForStatus = (status: IncidentStatus): LifecycleStage => STAGE_FOR_STATUS[status];

export const isTerminal = (status: IncidentStatus): boolean => ALLOWED_TRANSITIONS[status].length === 0;

/** Short human status line for notifications and the timeline header. */
export function describeIncidentState(input: {
  number: string;
  applicationName: string;
  severity: Severity;
  status: IncidentStatus;
}): string {
  const label = SEVERITY_LABEL[input.severity];
  const what: Record<IncidentStatus, string> = {
    DETECTED: 'detected',
    INVESTIGATING: 'under AI investigation',
    IDENTIFIED: 'root cause identified',
    AWAITING_APPROVAL: 'waiting for a human to approve the recovery action',
    MITIGATING: 'recovery action running',
    MONITORING: 'verifying recovery over the stability window',
    RESOLVED: 'resolved and verified',
    CLOSED: 'closed',
    ESCALATED: 'escalated to on-call',
  };
  return `${input.number} (${input.severity} ${label}) on ${input.applicationName}: ${what[input.status]}`;
}

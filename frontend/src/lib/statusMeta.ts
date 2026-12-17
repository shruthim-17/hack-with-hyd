import {
  Brain,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Flame,
  OctagonX,
  RefreshCw,
  Search,
  ShieldAlert,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { AppHealth, IncidentStatus, MemoryLabel, RiskLevel, Severity } from '@phoenix/shared';

export type Tone = 'ember' | 'gold' | 'sage' | 'amber' | 'crimson' | 'signal' | 'muted';

/** Static class map: Tailwind needs literal class names. Text stays `text` for AA in light mode. */
export const TONE: Record<Tone, { chip: string; icon: string; dot: string }> = {
  ember: { chip: 'bg-ember-soft border-ember', icon: 'text-ember', dot: 'bg-ember' },
  gold: { chip: 'bg-gold-soft border-gold', icon: 'text-gold', dot: 'bg-gold' },
  sage: { chip: 'bg-sage-soft border-sage', icon: 'text-sage', dot: 'bg-sage' },
  amber: { chip: 'bg-amber-soft border-amber', icon: 'text-amber', dot: 'bg-amber' },
  crimson: { chip: 'bg-crimson-soft border-crimson', icon: 'text-crimson', dot: 'bg-crimson' },
  signal: { chip: 'bg-signal-soft border-signal', icon: 'text-signal', dot: 'bg-signal' },
  muted: { chip: 'bg-surface-2 border-line-strong', icon: 'text-muted', dot: 'bg-muted' },
};

export function toneDotClass(tone: Tone): string {
  return TONE[tone].dot;
}

export function toneIconClass(tone: Tone): string {
  return TONE[tone].icon;
}

export const HEALTH_META: Record<AppHealth, { tone: Tone; icon: LucideIcon; label: string }> = {
  HEALTHY: { tone: 'sage', icon: CircleCheck, label: 'Healthy' },
  DEGRADED: { tone: 'amber', icon: TriangleAlert, label: 'Degraded' },
  UNHEALTHY: { tone: 'crimson', icon: OctagonX, label: 'Unhealthy' },
  UNKNOWN: { tone: 'muted', icon: CircleDashed, label: 'Unknown' },
};

export const SEVERITY_TONE: Record<Severity, Tone> = {
  P0: 'crimson',
  P1: 'ember',
  P2: 'amber',
  P3: 'signal',
};

export const STATUS_META: Record<
  IncidentStatus,
  { tone: Tone; icon: LucideIcon; label: string; spin?: boolean }
> = {
  DETECTED: { tone: 'ember', icon: Flame, label: 'Detected' },
  INVESTIGATING: { tone: 'ember', icon: Search, label: 'Investigating' },
  IDENTIFIED: { tone: 'ember', icon: Brain, label: 'Identified' },
  AWAITING_APPROVAL: { tone: 'amber', icon: ShieldAlert, label: 'Awaiting approval' },
  MITIGATING: { tone: 'gold', icon: RefreshCw, label: 'Mitigating', spin: true },
  MONITORING: { tone: 'gold', icon: RefreshCw, label: 'Verifying', spin: true },
  RESOLVED: { tone: 'sage', icon: CircleCheck, label: 'Resolved' },
  CLOSED: { tone: 'muted', icon: CircleCheck, label: 'Closed' },
  ESCALATED: { tone: 'crimson', icon: OctagonX, label: 'Escalated' },
};

export const MEMORY_LABEL_META: Record<
  MemoryLabel,
  { tone: Tone; icon: LucideIcon; label: string }
> = {
  SUCCESSFUL_FIX: { tone: 'sage', icon: CircleCheck, label: 'Successful fix' },
  FAILED_FIX: { tone: 'crimson', icon: OctagonX, label: 'Failed fix' },
  REJECTED: { tone: 'amber', icon: CircleSlash, label: 'Rejected' },
  ESCALATED: { tone: 'crimson', icon: TriangleAlert, label: 'Escalated' },
  CONTEXT: { tone: 'muted', icon: CircleDashed, label: 'Context' },
};

export const RISK_TONE: Record<RiskLevel, Tone> = {
  LOW: 'sage',
  MEDIUM: 'amber',
  HIGH: 'ember',
  CRITICAL: 'crimson',
};

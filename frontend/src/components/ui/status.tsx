import type { ReactNode } from 'react';
import {
  Brain,
  CircleCheck,
  CircleDashed,
  Flame,
  OctagonX,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import {
  SEVERITY_LABEL,
  type AppHealth,
  type IncidentStatus,
  type MemoryBackend,
  type MemoryLabel,
  type RiskLevel,
  type Severity,
} from '@phoenix/shared';
import { cn } from '@/lib/cn';
import {
  HEALTH_META,
  MEMORY_LABEL_META,
  RISK_TONE,
  SEVERITY_TONE,
  STATUS_META,
  TONE,
  type Tone,
} from '@/lib/statusMeta';

/** Chip = soft fill + 1px border + icon + mono label (status is never colour alone). */
export function Chip({
  tone = 'muted',
  icon: Icon,
  spin = false,
  children,
  className,
  title,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  spin?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const t = TONE[tone];
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-xs border px-1.5 font-mono text-2xs uppercase tracking-[0.06em] text-text',
        t.chip,
        className,
      )}
    >
      {Icon ? (
        <Icon
          aria-hidden
          className={cn('size-3.5 shrink-0', t.icon, spin && 'motion-safe:animate-spin')}
        />
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function HealthChip({ status }: { status: AppHealth }) {
  const m = HEALTH_META[status];
  return (
    <Chip tone={m.tone} icon={m.icon}>
      {m.label}
    </Chip>
  );
}

export function SeverityChip({
  severity,
  withLabel = true,
}: {
  severity: Severity;
  withLabel?: boolean;
}) {
  return (
    <Chip
      tone={SEVERITY_TONE[severity]}
      icon={severity === 'P0' ? OctagonX : severity === 'P1' ? Flame : TriangleAlert}
    >
      {severity}
      {withLabel ? ` ${SEVERITY_LABEL[severity]}` : ''}
    </Chip>
  );
}

export function IncidentStatusChip({ status }: { status: IncidentStatus }) {
  const m = STATUS_META[status];
  return (
    <Chip tone={m.tone} icon={m.icon} spin={m.spin}>
      {m.label}
    </Chip>
  );
}

export function MemoryLabelChip({ label }: { label: MemoryLabel }) {
  const m = MEMORY_LABEL_META[label];
  return (
    <Chip tone={m.tone} icon={m.icon}>
      {m.label}
    </Chip>
  );
}

/** Hindsight vs labelled local fallback. */
export function BackendBadge({ backend }: { backend: MemoryBackend }) {
  return backend === 'hindsight' ? (
    <Chip tone="signal" icon={Brain}>
      Hindsight
    </Chip>
  ) : (
    <Chip
      tone="muted"
      icon={CircleDashed}
      title="Hindsight unreachable: local cosine fallback answered"
    >
      Local fallback
    </Chip>
  );
}

export function RiskChip({ risk }: { risk: RiskLevel }) {
  return (
    <Chip tone={RISK_TONE[risk]} icon={risk === 'LOW' ? CircleCheck : TriangleAlert}>
      {risk} risk
    </Chip>
  );
}

export function LiveDot({ tone = 'signal', label }: { tone?: Tone; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className={cn('size-2 rounded-full motion-safe:animate-pulse-dot', TONE[tone].dot)}
      />
      {label ? <span className="text-xs text-text">{label}</span> : null}
    </span>
  );
}

import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, X } from 'lucide-react';
import type { IncidentStatus, TimelineEvent } from '@phoenix/shared';
import { stagePulse } from '@/design/motion';
import { cn } from '@/lib/cn';
import { formatDuration, formatTime } from '@/lib/format';
import { computeFlightPath, STAGE_LABEL, type StageView } from '@/lib/lifecycle';

export interface FlightPathProps {
  incident: {
    status: IncidentStatus;
    detectedAt: string;
    failureStartedAt: string | null;
    resolvedAt?: string | null;
    timeline?: readonly TimelineEvent[];
  };
  size?: 'md' | 'lg';
  /** Render the stage detail drawer under the rail on click. */
  interactive?: boolean;
}

const STATE_LABEL: Record<StageView['state'], string> = {
  pending: 'pending',
  active: 'in progress',
  done: 'complete',
  failed: 'failed',
  skipped: 'skipped',
};

function Node({
  v,
  size,
  selected,
  onSelect,
}: {
  v: StageView;
  size: 'md' | 'lg';
  selected: boolean;
  onSelect: () => void;
}) {
  const reduce = useReducedMotion();
  const dim = size === 'lg' ? 'size-11' : 'size-7';
  const icon = size === 'lg' ? 'size-5' : 'size-3.5';
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={v.state === 'active' ? 'step' : undefined}
      aria-pressed={selected}
      aria-label={`${STAGE_LABEL[v.stage]}: ${STATE_LABEL[v.state]}${v.at ? ` at ${formatTime(v.at)}` : ''}`}
      className="group flex min-w-0 flex-col items-center gap-2 rounded-sm px-1 pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <motion.span
        key={v.state}
        animate={v.state === 'active' && !reduce ? { scale: [...stagePulse.scale] } : undefined}
        transition={
          v.state === 'active'
            ? { ...stagePulse.transition, repeat: Infinity, repeatDelay: 1.2 }
            : undefined
        }
        className={cn(
          'relative z-10 grid place-items-center rounded-full border-2 bg-surface transition-colors duration-200',
          dim,
          v.state === 'pending' && 'border-line-strong',
          v.state === 'skipped' && 'border-dashed border-line-strong',
          v.state === 'active' && 'border-ember bg-ember shadow-glow-ember',
          v.state === 'done' && 'border-sage bg-sage-soft',
          v.state === 'failed' && 'border-crimson bg-crimson-soft',
          selected && 'ring-2 ring-text/30 ring-offset-2 ring-offset-surface',
        )}
      >
        {v.state === 'done' ? <Check className={cn(icon, 'text-sage')} aria-hidden /> : null}
        {v.state === 'failed' ? <X className={cn(icon, 'text-crimson')} aria-hidden /> : null}
        {v.state === 'active' ? (
          <span className="size-2 rounded-full bg-on-accent" aria-hidden />
        ) : null}
      </motion.span>
      <span
        className={cn(
          'font-mono uppercase tracking-[0.08em]',
          size === 'lg' ? 'text-xs' : 'text-2xs',
          v.state === 'pending' || v.state === 'skipped' ? 'text-muted' : 'text-text',
        )}
      >
        {STAGE_LABEL[v.stage]}
      </span>
      <span
        className={cn('font-mono tabular-nums text-muted', size === 'lg' ? 'text-xs' : 'text-2xs')}
      >
        {v.at && v.state !== 'pending' ? formatTime(v.at) : '—'}
        <br />
        {v.durationMs !== null && v.state !== 'pending' ? formatDuration(v.durationMs) : ' '}
      </span>
    </button>
  );
}

/** Signature 11-stage lifecycle rail (MONITOR → LEARN). */
export function FlightPath({ incident, size = 'md', interactive = true }: FlightPathProps) {
  const timeline = incident.timeline;
  const stages = useMemo(
    () =>
      computeFlightPath({
        status: incident.status,
        detectedAt: incident.detectedAt,
        failureStartedAt: incident.failureStartedAt,
        resolvedAt: incident.resolvedAt,
        timeline: timeline ?? [],
      }),
    [
      incident.status,
      incident.detectedAt,
      incident.failureStartedAt,
      incident.resolvedAt,
      timeline,
    ],
  );
  const [selected, setSelected] = useState<number | null>(null);
  const reached = stages.filter(
    (s) => s.state === 'done' || s.state === 'active' || s.state === 'failed',
  );
  const progress = reached.length
    ? (Math.max(...reached.map((s) => s.index)) / (stages.length - 1)) * 100
    : 0;
  const sel = selected !== null ? stages[selected] : null;
  const half = size === 'lg' ? 'top-[22px]' : 'top-[14px]';

  return (
    <div>
      <div className="-mx-1 overflow-x-auto pb-1">
        <div className={cn('relative min-w-[760px]', size === 'lg' && 'min-w-[1000px]')}>
          <div aria-hidden className={cn('absolute left-[4.5%] right-[4.5%] h-px bg-line', half)} />
          <div
            aria-hidden
            className={cn(
              'absolute left-[4.5%] h-0.5 origin-left bg-[linear-gradient(90deg,var(--sage),var(--sage)_70%,var(--ember))] transition-[width] duration-500 ease-out',
              half,
            )}
            style={{ width: `${progress * 0.91}%` }}
          />
          <ol className="relative grid grid-cols-11" aria-label="Incident lifecycle">
            {stages.map((v) => (
              <li key={v.stage} className="flex justify-center">
                <Node
                  v={v}
                  size={size}
                  selected={selected === v.index}
                  onSelect={() =>
                    interactive && setSelected((s) => (s === v.index ? null : v.index))
                  }
                />
              </li>
            ))}
          </ol>
        </div>
      </div>
      {interactive && sel ? (
        <div className="mt-3 rounded-sm border border-line bg-bg p-3" aria-live="polite">
          <p className="mb-2 font-mono text-2xs uppercase tracking-[0.08em] text-muted">
            {STAGE_LABEL[sel.stage]} · {STATE_LABEL[sel.state]}
          </p>
          {sel.events.length ? (
            <ul className="space-y-1.5">
              {sel.events.map((e) => (
                <li key={e.id} className="flex gap-3 text-sm">
                  <span className="shrink-0 font-mono text-xs text-muted">{formatTime(e.at)}</span>
                  <span className="text-text">{e.message}</span>
                  <span className="ml-auto shrink-0 font-mono text-2xs text-muted">{e.actor}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              {sel.state === 'pending'
                ? 'This stage has not started yet.'
                : 'No timeline events recorded for this stage.'}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

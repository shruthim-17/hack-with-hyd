import { ArrowRight } from 'lucide-react';
import type { MetricSnapshot, VerificationProgress } from '@phoenix/shared';
import { cn } from '@/lib/cn';
import { formatMetric, METRIC_META, type MetricKey } from '@/lib/metricMeta';
import { Label2xs } from '@/components/ui/panel';

const KEYS: MetricKey[] = ['responseTime', 'errorRate', 'cpuUsage', 'memoryUsage'];

/** Before → after metric cards (lower is better for all four). */
export function BeforeAfter({
  before,
  after,
}: {
  before: MetricSnapshot | null;
  after: MetricSnapshot | null;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      {KEYS.map((k) => {
        const b = before?.[k] ?? null;
        const a = after?.[k] ?? null;
        const better = b !== null && a !== null ? a < b : null;
        return (
          <div key={k} className="rounded-sm border border-line bg-bg p-3">
            <Label2xs>{METRIC_META[k].label}</Label2xs>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-sm tabular-nums">
              <span className="text-muted line-through decoration-line-strong">
                {formatMetric(k, b)}
              </span>
              <ArrowRight className="size-3.5 text-muted" aria-label="to" />
              <span className="font-medium text-text">{formatMetric(k, a)}</span>
              {better !== null ? (
                <span
                  aria-hidden
                  className={cn('ml-auto size-2 rounded-full', better ? 'bg-sage' : 'bg-crimson')}
                />
              ) : null}
            </p>
          </div>
        );
      })}
      <div className="col-span-2 rounded-sm border border-line bg-bg p-3 lg:col-span-1">
        <Label2xs>Status</Label2xs>
        <p className="mt-1 flex items-center gap-1.5 font-mono text-sm">
          <span className="text-muted">{before?.status?.toUpperCase() ?? '—'}</span>
          <ArrowRight className="size-3.5 text-muted" aria-label="to" />
          <span className="text-text">{after?.status?.toUpperCase() ?? '—'}</span>
        </p>
      </div>
    </div>
  );
}

/** Live stability window from `verification:progress`. */
export function VerificationMeter({ samples }: { samples: readonly VerificationProgress[] }) {
  const last = samples[samples.length - 1];
  if (!last) return null;
  const pct = Math.min(100, (last.elapsedSeconds / Math.max(1, last.windowSeconds)) * 100);
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-text">
          Stability window · {last.sample}/{last.required} healthy samples
        </span>
        <span className="font-mono text-xs tabular-nums text-muted">
          {Math.round(last.elapsedSeconds)}s / {last.windowSeconds}s
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-xs bg-surface-2" aria-hidden>
        <div
          className="h-full bg-gold transition-[width] duration-200 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex gap-1" aria-hidden>
        {samples.map((s) => (
          <span
            key={s.sample}
            className={cn('h-2 flex-1 rounded-xs', s.healthy ? 'bg-sage' : 'bg-crimson')}
          />
        ))}
      </div>
    </div>
  );
}

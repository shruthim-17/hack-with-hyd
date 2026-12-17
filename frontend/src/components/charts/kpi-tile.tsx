import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { CountUp } from '@/components/ui/count-up';
import { Label2xs } from '@/components/ui/panel';
import { Sparkline } from './sparkline';

/** KPI tile: label, display value (counts up once), optional sparkline. */
export function KpiTile({
  label,
  value,
  format,
  display,
  spark,
  sparkColor,
  accent,
  hint,
}: {
  label: string;
  value?: number | null;
  format?: (n: number) => string;
  /** Pre-formatted value (used when the number is null or not countable). */
  display?: ReactNode;
  spark?: readonly number[];
  sparkColor?: string;
  accent?: 'ember' | 'sage' | 'crimson';
  hint?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-28 flex-col justify-between rounded-md border border-line bg-surface p-4 transition-colors duration-150 hover:border-line-strong',
        accent === 'ember' && 'border-ember shadow-glow-ember',
      )}
    >
      <Label2xs>{label}</Label2xs>
      <div className="mt-2 flex items-end justify-between gap-3">
        <p className="font-display text-2xl font-semibold tabular-nums tracking-[-0.03em] text-text">
          {display ??
            (value === null || value === undefined ? (
              '—'
            ) : (
              <CountUp value={value} format={format} />
            ))}
        </p>
        {spark && spark.length > 1 ? (
          <div className="h-7 w-24 shrink-0">
            <Sparkline
              values={spark}
              color={sparkColor}
              width={96}
              height={28}
              label={`${label} trend`}
            />
          </div>
        ) : null}
      </div>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

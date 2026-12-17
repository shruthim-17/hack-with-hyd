import { cn } from '@/lib/cn';
import { confidenceLabel, formatRatio } from '@/lib/format';

/** Segmented 5-step meter + plain-English label. Never a lone number. */
export function ConfidenceMeter({
  value,
  size = 'md',
}: {
  value: number | null | undefined;
  size?: 'md' | 'lg';
}) {
  const v = value ?? 0;
  const filled = value === null || value === undefined ? 0 : Math.max(1, Math.round(v * 5));
  const tone = v >= 0.75 ? 'bg-sage' : v >= 0.5 ? 'bg-gold' : 'bg-amber';
  return (
    <div className="space-y-1.5">
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v * 100)}
        aria-valuetext={`${confidenceLabel(value)}, ${formatRatio(value)}`}
        aria-label="Confidence"
        className="flex gap-1"
      >
        {Array.from({ length: 5 }, (_, i) => (
          <span
            key={i}
            className={cn(
              'flex-1 rounded-xs',
              size === 'lg' ? 'h-3' : 'h-1.5',
              i < filled ? tone : 'bg-surface-2',
            )}
          />
        ))}
      </div>
      <p
        className={cn(
          'flex items-baseline justify-between gap-2',
          size === 'lg' ? 'text-lg' : 'text-sm',
        )}
      >
        <span className="font-medium text-text">{confidenceLabel(value)}</span>
        <span className="font-mono tabular-nums text-muted">{formatRatio(value)}</span>
      </p>
    </div>
  );
}

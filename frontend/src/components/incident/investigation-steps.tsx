import { Check, Loader2 } from 'lucide-react';
import { INVESTIGATION_STEPS, type InvestigationStep } from '@phoenix/shared';
import { cn } from '@/lib/cn';
import { formatTime, humanize } from '@/lib/format';

interface StepLike {
  step: InvestigationStep;
  message: string;
  at: string;
}

/** Live investigation progress (merged from the report and `investigation:progress`). */
export function InvestigationSteps({
  steps,
  running,
}: {
  steps: readonly StepLike[];
  running: boolean;
}) {
  const byStep = new Map(steps.map((s) => [s.step, s]));
  const doneIdx = Math.max(-1, ...steps.map((s) => INVESTIGATION_STEPS.indexOf(s.step)));
  return (
    <ol className="space-y-1.5" aria-live="polite">
      {INVESTIGATION_STEPS.map((step, i) => {
        const s = byStep.get(step);
        const current = running && i === doneIdx + 1;
        const done = i <= doneIdx;
        return (
          <li key={step} className="flex items-start gap-2.5 text-sm">
            <span
              className={cn(
                'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border',
                done ? 'border-sage bg-sage-soft' : current ? 'border-ember' : 'border-line-strong',
              )}
              aria-hidden
            >
              {done ? (
                <Check className="size-3 text-sage" />
              ) : current ? (
                <Loader2 className="size-3 animate-spin text-ember" />
              ) : null}
            </span>
            <span className={cn('min-w-0 flex-1', done || current ? 'text-text' : 'text-muted')}>
              {humanize(step)}
              {s?.message ? <span className="block text-xs text-muted">{s.message}</span> : null}
            </span>
            {s ? <span className="font-mono text-2xs text-muted">{formatTime(s.at)}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

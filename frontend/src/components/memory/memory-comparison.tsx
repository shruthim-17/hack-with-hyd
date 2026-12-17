import { Brain, BrainCircuit } from 'lucide-react';
import { toast } from 'sonner';
import type { InvestigationReport, MemoryMode } from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import { useComparison, useInvestigate } from '@/lib/api/hooks';
import { cn } from '@/lib/cn';
import { formatDuration, formatRatio, humanize } from '@/lib/format';
import { ConfidenceMeter } from '@/components/incident/confidence-meter';
import { Button } from '@/components/ui/button';
import { Label2xs } from '@/components/ui/panel';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { BackendBadge, Chip, MemoryLabelChip } from '@/components/ui/status';

const MODES = [
  { value: 'OFF', label: 'Memory off' },
  { value: 'ON', label: 'Memory on' },
] as const;

function Column({
  mode,
  report,
  large,
}: {
  mode: MemoryMode;
  report: InvestigationReport | null;
  large: boolean;
}) {
  const out = report?.output ?? null;
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-md border p-4',
        mode === 'ON'
          ? 'border-signal bg-signal-soft/30'
          : 'border-dashed border-line-strong bg-bg',
      )}
      aria-label={`Investigation with memory ${mode}`}
    >
      <div className="flex items-center gap-2">
        {mode === 'ON' ? (
          <Brain className="size-4 text-signal" aria-hidden />
        ) : (
          <BrainCircuit className="size-4 text-muted" aria-hidden />
        )}
        <p className={cn('font-medium text-text', large ? 'text-lg' : 'text-md')}>
          Memory {mode === 'ON' ? 'on: Hindsight recall' : 'off: no recall'}
        </p>
        {report ? (
          <Chip tone="muted" className="ml-auto">
            {report.provider === 'fallback' ? 'FALLBACK' : report.provider.toUpperCase()}
          </Chip>
        ) : null}
      </div>
      {!report ? (
        <p className="text-sm text-muted">Not run yet with memory {mode.toLowerCase()}.</p>
      ) : report.status === 'RUNNING' ? (
        <div className="space-y-2" role="status" aria-label="Investigation running">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-5/6" />
        </div>
      ) : !out ? (
        <p className="text-sm text-muted">
          {report.fallbackReason ?? 'The investigation did not produce a result.'}
        </p>
      ) : (
        <>
          <ConfidenceMeter value={out.confidence} size={large ? 'lg' : 'md'} />
          <div>
            <Label2xs>Root cause</Label2xs>
            <p className={cn('mt-0.5 text-text', large ? 'text-md' : 'text-sm')}>{out.rootCause}</p>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <div>
              <Label2xs>Recommends</Label2xs>
              <p className="mt-0.5 font-mono text-sm text-text">
                {humanize(out.recommendedActionId)}
              </p>
            </div>
            <div>
              <Label2xs>Latency</Label2xs>
              <p className="mt-0.5 font-mono text-sm tabular-nums text-text">
                {formatDuration(report.latencyMs)}
              </p>
            </div>
          </div>
          {out.memoryInfluence ? <p className="text-sm text-muted">{out.memoryInfluence}</p> : null}
          <div>
            <Label2xs>Memories used ({report.memory?.matches.length ?? 0})</Label2xs>
            {report.memory?.matches.length ? (
              <ul className="mt-1.5 space-y-1">
                {report.memory.matches.slice(0, 4).map((m) => (
                  <li key={m.memoryId} className="flex items-center gap-2 text-xs">
                    <MemoryLabelChip label={m.label} />
                    <span className="truncate text-muted">{m.incidentNumber ?? m.text}</span>
                  </li>
                ))}
                {report.memory.backend === 'local-fallback' ? (
                  <li>
                    <BackendBadge backend="local-fallback" />
                  </li>
                ) : null}
              </ul>
            ) : (
              <p className="mt-0.5 text-sm text-muted">
                {mode === 'OFF' ? 'None: recall disabled.' : 'Nothing similar recalled.'}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Memory ON/OFF toggle + side-by-side comparison. Toggling runs POST /ai/investigate/:id
 * with `{ memoryMode }`; GET /ai/compare/:id fills both columns.
 */
export function MemoryComparison({
  incidentId,
  large = false,
}: {
  incidentId: string;
  large?: boolean;
}) {
  const canInvestigate = useCan('ai:investigate');
  const compare = useComparison(incidentId);
  const investigate = useInvestigate(incidentId);
  const current: MemoryMode =
    investigate.variables ?? (compare.data?.on ? 'ON' : compare.data?.off ? 'OFF' : 'ON');

  const run = (mode: MemoryMode) =>
    investigate.mutate(mode, {
      onSuccess: () => toast.success(`Investigation started with memory ${mode.toLowerCase()}`),
      onError: (e) => toast.error(toApiError(e).message),
    });

  const on = compare.data?.on ?? null;
  const off = compare.data?.off ?? null;
  const delta = on?.output && off?.output ? on.output.confidence - off.output.confidence : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Memory mode"
          value={current}
          options={MODES}
          size={large ? 'lg' : 'sm'}
          disabled={!canInvestigate || investigate.isPending}
          onChange={(m) => run(m)}
        />
        {canInvestigate ? (
          <Button
            size={large ? 'md' : 'sm'}
            onClick={() => run(current)}
            loading={investigate.isPending}
          >
            Re-run with memory {current.toLowerCase()}
          </Button>
        ) : (
          <span className="text-xs text-muted">
            Your role can view comparisons but not run investigations.
          </span>
        )}
        {delta !== null ? (
          <span
            className={cn(
              'ml-auto font-mono tabular-nums text-text',
              large ? 'text-lg' : 'text-sm',
            )}
          >
            Memory adds {delta >= 0 ? '+' : ''}
            {formatRatio(delta)} confidence
          </span>
        ) : null}
      </div>
      {compare.isPending ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : compare.isError ? (
        <ErrorState
          error={compare.error}
          title="Could not load the comparison."
          onRetry={() => void compare.refetch()}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Column mode="OFF" report={off} large={large} />
          <Column mode="ON" report={on} large={large} />
        </div>
      )}
    </div>
  );
}

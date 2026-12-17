import { Brain, CircleDashed, Cpu } from 'lucide-react';
import type { InvestigationReport } from '@phoenix/shared';
import { useInvestigation, useInvestigationLive } from '@/lib/api/hooks';
import { cn } from '@/lib/cn';
import { formatDuration, humanize } from '@/lib/format';
import { memorySummary, mergeSteps } from '@/lib/incident';
import { ConfidenceMeter } from '@/components/incident/confidence-meter';
import { InvestigationSteps } from '@/components/incident/investigation-steps';
import { Label2xs } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { BackendBadge, Chip } from '@/components/ui/status';

/** "What memory changed": counts by outcome + backend label (Hindsight or labelled local fallback). */
export function MemoryInfluence({
  report,
  large = false,
}: {
  report: InvestigationReport;
  large?: boolean;
}) {
  const m = memorySummary(report);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip
          tone={report.memoryMode === 'ON' ? 'signal' : 'muted'}
          icon={report.memoryMode === 'ON' ? Brain : CircleDashed}
        >
          Memory {report.memoryMode}
        </Chip>
        {m.backend ? <BackendBadge backend={m.backend} /> : null}
        {report.memoryMode === 'ON' ? (
          <span className={cn('font-mono tabular-nums text-muted', large ? 'text-sm' : 'text-2xs')}>
            {m.used} recalled · {m.successes} successful fix{m.successes === 1 ? '' : 'es'} ·{' '}
            {m.failures} failed
          </span>
        ) : null}
      </div>
      {report.output?.memoryInfluence ? (
        <p className={cn('text-muted', large ? 'text-md' : 'text-sm')}>
          {report.output.memoryInfluence}
        </p>
      ) : report.memoryMode === 'OFF' ? (
        <p className={cn('text-muted', large ? 'text-md' : 'text-sm')}>
          Recall was off: this is a generic diagnosis.
        </p>
      ) : null}
    </div>
  );
}

/** Report summary: confidence, root cause, recommended action, memory influence. */
export function DecisionSummary({
  report,
  large = false,
}: {
  report: InvestigationReport;
  large?: boolean;
}) {
  const out = report.output;
  if (!out) {
    return (
      <p className="text-sm text-muted">
        {report.fallbackReason ?? 'The investigation finished without a usable result.'}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <ConfidenceMeter value={out.confidence} size={large ? 'lg' : 'md'} />
      <div>
        <Label2xs>Root cause</Label2xs>
        <p className={cn('mt-1 text-text', large ? 'text-lg leading-snug' : 'text-base')}>
          {out.rootCause}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <div>
          <Label2xs>Recommends</Label2xs>
          <p className={cn('mt-1 font-mono text-text', large ? 'text-lg' : 'text-sm')}>
            {out.recommendedActionId ?? 'No safe action'}
          </p>
        </div>
        <div>
          <Label2xs>Category</Label2xs>
          <p className={cn('mt-1 font-mono text-text', large ? 'text-lg' : 'text-sm')}>
            {humanize(out.category)}
          </p>
        </div>
        <div>
          <Label2xs>Provider</Label2xs>
          <p
            className={cn(
              'mt-1 flex items-center gap-1.5 font-mono text-text',
              large ? 'text-lg' : 'text-sm',
            )}
          >
            <Cpu className="size-3.5 text-muted" aria-hidden />
            {report.provider === 'fallback' ? 'Deterministic fallback' : report.provider}
            {report.latencyMs !== null ? (
              <span className="text-muted">· {formatDuration(report.latencyMs)}</span>
            ) : null}
          </p>
        </div>
      </div>
      <MemoryInfluence report={report} large={large} />
    </div>
  );
}

/** Live investigation card for one incident: streaming steps while running, then the decision. */
export function DecisionCard({
  incidentId,
  large = false,
}: {
  incidentId: string;
  large?: boolean;
}) {
  const q = useInvestigation(incidentId);
  const live = useInvestigationLive(incidentId);
  if (q.isPending) return <Skeleton className="h-48 w-full" />;
  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        title="Could not load the investigation."
        onRetry={() => void q.refetch()}
      />
    );
  const report = q.data;
  const steps = mergeSteps(report, live.data);
  if (!report && !steps.length) {
    return (
      <EmptyState
        glyph="∴"
        title="No investigation yet."
        description="Phoenix starts investigating as soon as an incident is detected."
      />
    );
  }
  if (!report || report.status === 'RUNNING') {
    return (
      <div className="space-y-3" role="status" aria-label="Investigation running">
        <Label2xs>Investigating</Label2xs>
        <InvestigationSteps steps={steps} running />
      </div>
    );
  }
  return <DecisionSummary report={report} large={large} />;
}

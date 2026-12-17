import { BookOpenText } from 'lucide-react';
import { useRunbook } from '@/lib/api/hooks';
import { formatDateTime } from '@/lib/format';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { BackendBadge } from '@/components/ui/status';

/** Per-service learned runbook (Hindsight REFLECT). */
export function LearnedRunbookCard({ applicationId }: { applicationId: string }) {
  const q = useRunbook(applicationId);
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        title="Could not load the learned runbook."
        onRetry={() => void q.refetch()}
      />
    );
  const rb = q.data;
  if (!rb || !rb.text.trim()) {
    return (
      <EmptyState
        glyph="§"
        title="No runbook learned yet."
        description="After the first resolved or escalated incident, Phoenix reflects on its memory and writes a runbook for this service."
      />
    );
  }
  return (
    <article className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BookOpenText className="size-4 text-signal" aria-hidden />
        <h3 className="text-md font-medium text-text">Learned runbook · {rb.applicationName}</h3>
        <BackendBadge backend={rb.backend} />
        <span className="ml-auto font-mono text-2xs text-muted">
          from {rb.basedOnCount} memories · {formatDateTime(rb.generatedAt)}
        </span>
      </div>
      <div className="max-h-80 overflow-y-auto whitespace-pre-line rounded-sm border border-line bg-bg p-3 text-sm leading-relaxed text-text">
        {rb.text}
      </div>
      <p className="font-mono text-2xs text-muted">bank {rb.bankId}</p>
    </article>
  );
}

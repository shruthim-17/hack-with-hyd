import { Link } from 'react-router';
import { CircleCheck, Loader2, OctagonX } from 'lucide-react';
import type { RecoveryAction } from '@phoenix/shared';
import { useHealingHistory, useVerificationLive } from '@/lib/api/hooks';
import { formatDateTime, formatDuration, humanize } from '@/lib/format';
import { latestRecovery } from '@/lib/incident';
import { BeforeAfter, VerificationMeter } from '@/components/incident/before-after';
import { Label2xs } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Chip } from '@/components/ui/status';
import type { Tone } from '@/lib/statusMeta';

const STATUS_TONE: Record<RecoveryAction['status'], Tone> = {
  SUCCEEDED: 'sage',
  FAILED: 'crimson',
  TIMED_OUT: 'crimson',
  BLOCKED: 'amber',
  RUNNING: 'gold',
  PENDING: 'muted',
};

export function RecoveryStatusChip({ status }: { status: RecoveryAction['status'] }) {
  const tone = STATUS_TONE[status];
  const Icon = tone === 'sage' ? CircleCheck : tone === 'crimson' ? OctagonX : Loader2;
  return (
    <Chip tone={tone} icon={Icon} spin={status === 'RUNNING'}>
      {humanize(status)}
    </Chip>
  );
}

/** Attempts list: action, status, trigger, verification verdict. */
export function RecoveryHistoryList({
  items,
  linkIncidents = false,
}: {
  items: readonly RecoveryAction[];
  linkIncidents?: boolean;
}) {
  if (!items.length) {
    return (
      <EmptyState
        glyph="↺"
        title="No recovery attempts yet."
        description="Actions appear here once policy allows them or a human approves."
      />
    );
  }
  return (
    <ul className="divide-y divide-line">
      {items.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
          <span className="font-mono text-xs text-muted">#{r.attempt}</span>
          <span className="font-mono text-text">{r.actionId}</span>
          <RecoveryStatusChip status={r.status} />
          {r.verification ? (
            <Chip
              tone={r.verification.passed ? 'sage' : 'crimson'}
              icon={r.verification.passed ? CircleCheck : OctagonX}
            >
              {r.verification.passed ? 'Verified' : 'Verification failed'}
            </Chip>
          ) : null}
          <span className="text-xs text-muted">
            {r.automatic ? 'automatic' : `by ${r.triggeredBy}`}
          </span>
          {linkIncidents ? (
            <Link
              to={`/incidents/${r.incidentId}`}
              className="font-mono text-2xs text-signal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              open incident
            </Link>
          ) : null}
          <span className="ml-auto font-mono text-2xs text-muted">
            {formatDateTime(r.startedAt)}
            {r.startedAt && r.finishedAt
              ? ` · ${formatDuration(new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime())}`
              : ''}
          </span>
          {r.verification?.reason || r.error ? (
            <p className="w-full text-xs text-muted">{r.error ?? r.verification?.reason}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Live stability window + before/after metrics of the latest attempt. */
export function VerificationPanel({
  incidentId,
  large = false,
}: {
  incidentId: string;
  large?: boolean;
}) {
  const history = useHealingHistory({ incidentId });
  const live = useVerificationLive(incidentId);
  if (history.isPending) return <Skeleton className="h-28 w-full" />;
  if (history.isError)
    return (
      <ErrorState
        error={history.error}
        title="Could not load recovery history."
        onRetry={() => void history.refetch()}
      />
    );
  const last = latestRecovery(history.data);
  const samples = (live.data ?? []).filter((s) => !last || s.recoveryActionId === last.id);
  const verifying = samples.length > 0 && !last?.verification;
  if (!last && !samples.length) {
    return (
      <p className={large ? 'text-md text-muted' : 'text-sm text-muted'}>
        Nothing has run yet. Verification starts after a recovery action.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {last ? (
        <div className="flex flex-wrap items-center gap-2">
          <Label2xs>Latest attempt</Label2xs>
          <span className="font-mono text-sm text-text">{last.actionId}</span>
          <RecoveryStatusChip status={last.status} />
          {last.verification ? (
            <Chip
              tone={last.verification.passed ? 'sage' : 'crimson'}
              icon={last.verification.passed ? CircleCheck : OctagonX}
            >
              {last.verification.passed ? 'Verified healthy' : 'Failed verification'}
            </Chip>
          ) : null}
        </div>
      ) : null}
      {verifying || (samples.length && !last?.verification) ? (
        <VerificationMeter samples={samples} />
      ) : null}
      {last?.verification ? (
        <>
          <BeforeAfter before={last.verification.before} after={last.verification.after} />
          <p className="text-xs text-muted">{last.verification.reason}</p>
        </>
      ) : null}
    </div>
  );
}

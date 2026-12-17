import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { toApiError } from '@/lib/api/client';
import { useApprovalDecision, useApprovals } from '@/lib/api/hooks';
import { pendingApprovalFor } from '@/lib/incident';
import { useCanDecide } from '@/lib/permissions';
import { humanize } from '@/lib/format';
import type { Approval } from '@phoenix/shared';
import { ApprovalCard } from '@/components/incident/approval';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';

/** One-click approve (Stage Mode). The backend re-checks role and policy. */
export function QuickApprove({ approval, large = false }: { approval: Approval; large?: boolean }) {
  const canDecide = useCanDecide(approval);
  const decide = useApprovalDecision();
  if (!canDecide) return null;
  return (
    <Button
      variant="primary"
      size={large ? 'lg' : 'md'}
      loading={decide.isPending}
      onClick={() =>
        decide.mutate(
          { id: approval.id, decision: 'approve', note: 'Approved from Stage Mode' },
          {
            onSuccess: () =>
              toast.success(
                `Approved ${humanize(approval.actionId).toLowerCase()}. Recovery is starting.`,
              ),
            onError: (e) => toast.error(toApiError(e).message),
          },
        )
      }
    >
      <Check aria-hidden /> Approve {humanize(approval.actionId).toLowerCase()}
    </Button>
  );
}

/**
 * Pending approval for an incident (live via `approval:*`). Renders nothing when none is pending,
 * unless `showNone` is set.
 */
export function ApprovalSlot({
  incidentId,
  large = false,
  quick = false,
  showNone = false,
}: {
  incidentId: string;
  large?: boolean;
  quick?: boolean;
  showNone?: boolean;
}) {
  const q = useApprovals({ status: 'PENDING', incidentId });
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        title="Could not load approvals."
        onRetry={() => void q.refetch()}
      />
    );
  const approval = pendingApprovalFor(q.data, incidentId);
  if (!approval) {
    return showNone ? (
      <p className="text-sm text-muted">No approval is waiting on this incident.</p>
    ) : null;
  }
  return (
    <div className="space-y-3">
      <ApprovalCard approval={approval} large={large} />
      {quick ? <QuickApprove approval={approval} large={large} /> : null}
    </div>
  );
}

import { useState } from 'react';
import { Brain, Check, Clock, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { rejectSchema, type Approval } from '@phoenix/shared';
import { useCanDecide } from '@/lib/permissions';
import { toApiError } from '@/lib/api/client';
import { useApprovalDecision } from '@/lib/api/hooks';
import { formatUntil, humanize } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Label2xs } from '@/components/ui/panel';
import { Chip, RiskChip } from '@/components/ui/status';

/**
 * Approve/Reject dialog. Reject requires a reason (≥ 3 chars, `rejectSchema`).
 */
export function ApprovalDialog({
  approval,
  open,
  onOpenChange,
  initialMode = 'approve',
}: {
  approval: Approval;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialMode?: 'approve' | 'reject';
}) {
  const [mode, setMode] = useState<'approve' | 'reject'>(initialMode);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const decide = useApprovalDecision();
  const reasonCheck = rejectSchema.safeParse({ reason });
  const reasonError =
    touched && !reasonCheck.success ? 'Give a reason of at least 3 characters.' : null;

  const submit = () => {
    if (mode === 'reject') {
      setTouched(true);
      if (!reasonCheck.success) return;
    }
    decide.mutate(
      mode === 'approve'
        ? { id: approval.id, decision: 'approve', note: note.trim() || undefined }
        : { id: approval.id, decision: 'reject', reason: reasonCheck.data!.reason },
      {
        onSuccess: () => {
          toast.success(
            mode === 'approve'
              ? 'Approved. Recovery is starting.'
              : 'Rejected. The action will not run.',
          );
          onOpenChange(false);
        },
        onError: (e) => toast.error(toApiError(e).message),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        mode === 'approve'
          ? `Approve ${humanize(approval.actionId).toLowerCase()}?`
          : `Reject ${humanize(approval.actionId).toLowerCase()}?`
      }
      description={`${approval.incidentNumber} · requested by ${approval.requestedBy}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {mode === 'approve' ? (
            <>
              <Button variant="danger" onClick={() => setMode('reject')}>
                Reject instead
              </Button>
              <Button variant="primary" onClick={submit} loading={decide.isPending}>
                <Check aria-hidden /> Approve and run
              </Button>
            </>
          ) : (
            <Button
              variant="dangerSolid"
              onClick={submit}
              loading={decide.isPending}
              disabled={!reasonCheck.success}
            >
              <X aria-hidden /> Reject action
            </Button>
          )}
        </>
      }
    >
      <ApprovalSummary approval={approval} />
      <div className="mt-4">
        {mode === 'approve' ? (
          <Field label="Note (optional)">
            {(p) => (
              <Textarea
                {...p}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
                placeholder="Anything the team should know"
              />
            )}
          </Field>
        ) : (
          <Field
            label="Reason for rejecting (required)"
            error={reasonError}
            hint="Stored in the audit log and in memory as a rejected fix."
          >
            {(p) => (
              <Textarea
                {...p}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onBlur={() => setTouched(true)}
                maxLength={1000}
                required
                placeholder="Why should this action not run?"
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function ApprovalSummary({ approval }: { approval: Approval }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div className="sm:col-span-2">
        <dt>
          <Label2xs>Why</Label2xs>
        </dt>
        <dd className="mt-0.5 text-text">{approval.reason}</dd>
      </div>
      <div>
        <dt>
          <Label2xs>Expected result</Label2xs>
        </dt>
        <dd className="mt-0.5 text-text">{approval.expectedResult}</dd>
      </div>
      <div>
        <dt>
          <Label2xs>Blast radius</Label2xs>
        </dt>
        <dd className="mt-0.5 text-text">{approval.blastRadius}</dd>
      </div>
      {approval.memoryNote ? (
        <div className="sm:col-span-2 rounded-sm border border-line bg-bg p-2.5">
          <dt className="flex items-center gap-1.5">
            <Brain className="size-3.5 text-signal" aria-hidden />
            <Label2xs>What memory says</Label2xs>
          </dt>
          <dd className="mt-1 text-text">{approval.memoryNote}</dd>
        </div>
      ) : null}
      {approval.evidenceRefs.length ? (
        <div className="sm:col-span-2">
          <dt>
            <Label2xs>Evidence</Label2xs>
          </dt>
          <dd className="mt-1 flex flex-wrap gap-1">
            {approval.evidenceRefs.map((r) => (
              <span
                key={r}
                className="rounded-xs border border-line px-1.5 py-0.5 font-mono text-2xs text-muted"
              >
                {r}
              </span>
            ))}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** Pending approval card with Approve / Reject. Updates live via `approval:*` events. */
export function ApprovalCard({ approval, large = false }: { approval: Approval; large?: boolean }) {
  const canDecide = useCanDecide(approval);
  const [open, setOpen] = useState<null | 'approve' | 'reject'>(null);
  return (
    <div id="approval" className="rounded-md border border-amber bg-amber-soft/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldAlert className="size-5 text-amber" aria-hidden />
        <p
          className={
            large ? 'font-display text-xl font-semibold text-text' : 'text-md font-medium text-text'
          }
        >
          Approval needed: {humanize(approval.actionId)}
        </p>
        <RiskChip risk={approval.riskLevel} />
        <Chip tone="muted" icon={Clock}>
          expires {formatUntil(approval.expiresAt)}
        </Chip>
      </div>
      <p className="mt-2 text-sm text-text">{approval.reason}</p>
      {approval.memoryNote ? (
        <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
          <Brain className="mt-0.5 size-3.5 shrink-0 text-signal" aria-hidden />{' '}
          {approval.memoryNote}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canDecide ? (
          <>
            <Button variant="primary" size={large ? 'lg' : 'md'} onClick={() => setOpen('approve')}>
              <Check aria-hidden /> Review & approve
            </Button>
            <Button variant="danger" size={large ? 'lg' : 'md'} onClick={() => setOpen('reject')}>
              <X aria-hidden /> Reject
            </Button>
          </>
        ) : (
          <p className="text-xs text-muted">
            Needs a {approval.requiredRole.toLowerCase()} or higher to decide.
          </p>
        )}
      </div>
      {open ? (
        <ApprovalDialog
          approval={approval}
          open
          onOpenChange={(o) => !o && setOpen(null)}
          initialMode={open}
        />
      ) : null}
    </div>
  );
}

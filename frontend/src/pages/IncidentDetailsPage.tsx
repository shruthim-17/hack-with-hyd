import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { Download, MonitorPlay, Search } from 'lucide-react';
import {
  API_ROUTES,
  feedbackSchema,
  type IncidentDetail,
  type TimelineEvent,
} from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import { ApiRequestError, toApiError } from '@/lib/api/client';
import { downloadFile } from '@/lib/api/endpoints';
import {
  useFeedback,
  useHealingHistory,
  useIncident,
  useIncidentRoom,
  useInvestigation,
  useLogs,
  useRebirth,
} from '@/lib/api/hooks';
import { formatDateTime, formatTime, humanize } from '@/lib/format';
import { citedRefs } from '@/lib/incident';
import { STAGE_LABEL } from '@/lib/lifecycle';
import { ApprovalSlot } from '@/components/incident/approval-slot';
import { DecisionCard } from '@/components/incident/decision-card';
import { EvidenceBoard } from '@/components/incident/evidence-board';
import { FlightPath } from '@/components/incident/flight-path';
import { LogStream } from '@/components/incident/log-stream';
import { Rebirth } from '@/components/incident/rebirth';
import { RecoveryHistoryList, VerificationPanel } from '@/components/incident/recovery-status';
import { LearningCurvePanel } from '@/components/memory/learning-curve';
import { MemoryComparison } from '@/components/memory/memory-comparison';
import { MemoryMatchList } from '@/components/memory/memory-match-list';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Label2xs, PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonGrid, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, QueryView } from '@/components/ui/states';
import { BackendBadge, IncidentStatusChip, SeverityChip } from '@/components/ui/status';

function Timeline({ events }: { events: readonly TimelineEvent[] }) {
  if (!events.length) return <EmptyState glyph="—" title="No timeline events yet." />;
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <ol className="relative space-y-3 border-l border-line pl-4">
      {sorted.map((e) => (
        <li key={e.id} className="relative">
          <span
            aria-hidden
            className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-line-strong bg-surface"
          />
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono text-xs tabular-nums text-muted">{formatTime(e.at)}</span>
            <Label2xs>{STAGE_LABEL[e.stage]}</Label2xs>
            <span className="ml-auto font-mono text-2xs text-muted">{e.actor}</span>
          </div>
          <p className="mt-0.5 text-sm text-text">{e.message}</p>
        </li>
      ))}
    </ol>
  );
}

function EvidenceAndLogs({ incident }: { incident: IncidentDetail }) {
  const report = useInvestigation(incident.id);
  const logs = useLogs({ applicationId: incident.applicationId, limit: 500 });
  const [focus, setFocus] = useState<string | null>(null);
  const refs = citedRefs(report.data);
  const output = report.data?.output ?? incident.investigation;
  return (
    <>
      <Panel title="Evidence board" eyebrow="Facts cite real log lines and metrics">
        {report.isPending ? (
          <Skeleton className="h-40" />
        ) : report.isError ? (
          <ErrorState
            error={report.error}
            title="Could not load evidence."
            onRetry={() => void report.refetch()}
          />
        ) : output ? (
          <EvidenceBoard output={output} onCite={(ref) => setFocus(ref)} />
        ) : (
          <EmptyState
            glyph="∅"
            title="No evidence yet."
            description="Evidence appears when the investigation finishes."
          />
        )}
        {report.data && report.data.droppedFacts + report.data.suspiciousLines > 0 ? (
          <p className="mt-3 font-mono text-2xs text-muted">
            {report.data.droppedFacts} uncited fact{report.data.droppedFacts === 1 ? '' : 's'}{' '}
            dropped · {report.data.suspiciousLines} suspicious log line
            {report.data.suspiciousLines === 1 ? '' : 's'} treated as untrusted
          </p>
        ) : null}
      </Panel>
      <Panel
        title="Log stream"
        eyebrow={`${incident.applicationName} · cited lines highlighted`}
        padded={false}
      >
        <QueryView
          query={logs}
          skeleton={
            <div className="p-4">
              <SkeletonRows rows={8} />
            </div>
          }
          isEmpty={(d) => d.length === 0}
          empty={<EmptyState glyph="▯" title="No logs captured for this application." />}
        >
          {(d) => (
            <LogStream
              logs={d}
              citedRefs={refs.length ? refs : incident.evidenceRefs}
              focusRef={focus}
              height={340}
            />
          )}
        </QueryView>
      </Panel>
    </>
  );
}

function MemoriesUsed({ incidentId }: { incidentId: string }) {
  const report = useInvestigation(incidentId);
  const mem = report.data?.memory;
  return (
    <Panel
      title="Hindsight memories used"
      eyebrow="Recalled for this decision, labelled by outcome"
      actions={mem ? <BackendBadge backend={mem.backend} /> : null}
    >
      {report.isPending ? (
        <SkeletonRows rows={3} />
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : !report.data ? (
        <EmptyState glyph="◌" title="No investigation yet." />
      ) : report.data.memoryMode === 'OFF' ? (
        <EmptyState
          glyph="◌"
          title="Memory was off for this decision."
          description="Re-run with memory on below to compare."
        />
      ) : (
        <div className="space-y-3">
          {mem ? (
            <p className="font-mono text-2xs text-muted">
              bank {mem.bankId ?? 'n/a'} · {mem.matches.length} recalled
              {mem.latencyMs !== null ? ` · ${mem.latencyMs}ms` : ''}
              {mem.fallbackReason ? ` · fallback: ${mem.fallbackReason}` : ''}
            </p>
          ) : null}
          <MemoryMatchList matches={mem?.matches ?? []} />
        </div>
      )}
    </Panel>
  );
}

function FeedbackForm({ incident }: { incident: IncidentDetail }) {
  const can = useCan('feedback:write');
  const feedback = useFeedback(incident.id);
  const [corrected, setCorrected] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!can) return null;
  const send = (confirmed: boolean) => {
    const parsed = feedbackSchema.safeParse({
      confirmed,
      correctedRootCause: confirmed ? undefined : corrected.trim() || undefined,
    });
    if (!parsed.success || (!confirmed && !parsed.data.correctedRootCause)) {
      setError('Describe the real root cause in at least 3 characters.');
      return;
    }
    setError(null);
    feedback.mutate(parsed.data, {
      onSuccess: () =>
        toast.success(
          confirmed ? 'Diagnosis confirmed. Phoenix will remember.' : 'Correction saved to memory.',
        ),
      onError: (e) => toast.error(toApiError(e).message),
    });
  };
  return (
    <Panel title="Feedback" eyebrow="Teach Phoenix">
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Was the AI root cause right? Your answer is stored with the memory of this incident.
        </p>
        <Button
          variant="sage"
          onClick={() => send(true)}
          loading={feedback.isPending && feedback.variables?.confirmed}
        >
          Confirm diagnosis
        </Button>
        <Field label="Correct root cause" error={error}>
          {(p) => (
            <Input
              {...p}
              value={corrected}
              onChange={(e) => setCorrected(e.target.value)}
              maxLength={500}
              placeholder="What actually broke?"
            />
          )}
        </Field>
        <Button
          onClick={() => send(false)}
          loading={feedback.isPending && feedback.variables?.confirmed === false}
        >
          Submit correction
        </Button>
      </div>
    </Panel>
  );
}

function Details({ incident }: { incident: IncidentDetail }) {
  useIncidentRoom(incident.id);
  const rebirth = useRebirth(incident.id);
  const history = useHealingHistory({ incidentId: incident.id });
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile(API_ROUTES.incidents.report(incident.id), `${incident.number}-report.pdf`);
    } catch (e) {
      toast.error(toApiError(e).message);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-lg text-muted">{incident.number}</span>
            <span>{incident.title}</span>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SeverityChip severity={incident.severity} />
            <IncidentStatusChip status={incident.status} />
            <span>
              {incident.applicationName} · {humanize(incident.category)} · detected{' '}
              {formatDateTime(incident.detectedAt)}
              {incident.assignee ? ` · assigned to ${incident.assignee.name}` : ''}
            </span>
          </span>
        }
        actions={
          <>
            <LinkButton to={`/investigation/${incident.id}`} variant="ghost">
              <Search aria-hidden /> AI investigation
            </LinkButton>
            <LinkButton to="/stage" variant="ghost">
              <MonitorPlay aria-hidden /> Stage mode
            </LinkButton>
            <Button onClick={() => void download()} loading={downloading}>
              <Download aria-hidden /> Download report
            </Button>
          </>
        }
      />

      <Rebirth trigger={rebirth.data} className="rounded-md">
        <Panel
          title="Flight path"
          eyebrow="Lifecycle · click a stage for its events"
          className={
            incident.status === 'RESOLVED' || incident.status === 'CLOSED'
              ? undefined
              : 'border-ember'
          }
        >
          <FlightPath incident={incident} />
        </Panel>
      </Rebirth>

      <div className="grid gap-4 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <Panel
            title="AI root cause"
            eyebrow={incident.description ? 'Detection summary below' : undefined}
          >
            <DecisionCard incidentId={incident.id} />
            {incident.description ? (
              <p className="mt-4 border-t border-line pt-3 text-sm text-muted">
                {incident.description}
              </p>
            ) : null}
          </Panel>
          <EvidenceAndLogs incident={incident} />
        </div>
        <div className="space-y-4 xl:col-span-4">
          <Panel title="Approval" eyebrow="Safety policy">
            <ApprovalSlot incidentId={incident.id} showNone />
          </Panel>
          <Panel title="Verification" eyebrow="Before → after">
            <VerificationPanel incidentId={incident.id} />
          </Panel>
          <Panel title="Recovery history">
            <QueryView query={history} skeleton={<SkeletonRows rows={3} />}>
              {(items) => <RecoveryHistoryList items={items} />}
            </QueryView>
          </Panel>
          <Panel title="Timeline">
            <div className="max-h-[420px] overflow-y-auto pr-1">
              <Timeline events={incident.timeline} />
            </div>
          </Panel>
          <FeedbackForm incident={incident} />
        </div>
      </div>

      <MemoriesUsed incidentId={incident.id} />
      <Panel title="Memory off vs memory on" eyebrow="Same incident, two investigations">
        <MemoryComparison incidentId={incident.id} />
      </Panel>
      <Panel title="Learning curve" eyebrow="Repeats of this failure">
        <LearningCurvePanel incidentId={incident.id} />
      </Panel>
    </div>
  );
}

export default function IncidentDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const q = useIncident(id);
  if (q.isPending) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-28 w-full" />
        <SkeletonGrid count={4} />
      </div>
    );
  }
  if (q.isError) {
    const notFound =
      q.error instanceof ApiRequestError && (q.error.status === 404 || q.error.status === 400);
    return (
      <Panel>
        {notFound ? (
          <EmptyState
            glyph="?"
            title="This incident does not exist."
            action={
              <Link to="/incidents" className="text-sm text-ember-ink hover:underline">
                Back to incidents
              </Link>
            }
          />
        ) : (
          <ErrorState
            error={q.error}
            title="Could not load this incident."
            onRetry={() => void q.refetch()}
          />
        )}
      </Panel>
    );
  }
  return <Details incident={q.data} />;
}

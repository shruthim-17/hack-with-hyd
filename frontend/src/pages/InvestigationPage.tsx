import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { RotateCw } from 'lucide-react';
import type { InvestigationReport } from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import {
  useIncidentRoom,
  useIncidents,
  useInvestigate,
  useInvestigation,
  useInvestigationLive,
} from '@/lib/api/hooks';
import { formatDateTime, formatDuration, formatNumber } from '@/lib/format';
import { mergeSteps } from '@/lib/incident';
import { DecisionSummary } from '@/components/incident/decision-card';
import { EvidenceBoard } from '@/components/incident/evidence-board';
import { InvestigationSteps } from '@/components/incident/investigation-steps';
import { MemoryComparison } from '@/components/memory/memory-comparison';
import { MemoryMatchList } from '@/components/memory/memory-match-list';
import { Button, LinkButton } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Label2xs, PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { BackendBadge, Chip } from '@/components/ui/status';

function RunInfo({ report }: { report: InvestigationReport }) {
  const rows: [string, string][] = [
    ['Provider', report.provider === 'fallback' ? 'Deterministic fallback' : report.provider],
    ['Model', report.model ?? '—'],
    ['Latency', formatDuration(report.latencyMs)],
    [
      'Tokens in / out',
      report.tokens
        ? `${formatNumber(report.tokens.input)} / ${formatNumber(report.tokens.output)}`
        : '—',
    ],
    ['Memory', report.memoryMode],
    ['Started', formatDateTime(report.startedAt)],
    ['Dropped uncited facts', String(report.droppedFacts)],
    ['Untrusted log lines', String(report.suspiciousLines)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>
            <Label2xs>{k}</Label2xs>
          </dt>
          <dd className="mt-0.5 font-mono text-sm tabular-nums text-text">{v}</dd>
        </div>
      ))}
      {report.fallbackReason ? (
        <div className="col-span-2">
          <dt>
            <Label2xs>Why fallback</Label2xs>
          </dt>
          <dd className="mt-0.5 text-sm text-muted">{report.fallbackReason}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function Investigation({ incidentId }: { incidentId: string }) {
  useIncidentRoom(incidentId);
  const can = useCan('ai:investigate');
  const q = useInvestigation(incidentId);
  const live = useInvestigationLive(incidentId);
  const rerun = useInvestigate(incidentId);
  const report = q.data;
  const steps = mergeSteps(report, live.data);
  const running = rerun.isPending || report?.status === 'RUNNING' || (!report && steps.length > 0);

  if (q.isPending) return <Skeleton className="h-72 w-full" />;
  if (q.isError)
    return (
      <Panel>
        <ErrorState
          error={q.error}
          title="Could not load the investigation."
          onRetry={() => void q.refetch()}
        />
      </Panel>
    );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-12">
        <Panel
          title="Progress"
          className="xl:col-span-4"
          actions={
            can ? (
              <Button
                loading={rerun.isPending}
                onClick={() =>
                  rerun.mutate(report?.memoryMode ?? 'ON', {
                    onError: (e) => toast.error(toApiError(e).message),
                  })
                }
              >
                <RotateCw aria-hidden /> Re-run
              </Button>
            ) : null
          }
        >
          {steps.length || running ? (
            <InvestigationSteps steps={steps} running={running} />
          ) : (
            <EmptyState glyph="∴" title="Not investigated yet." />
          )}
        </Panel>
        <Panel title="Root cause" eyebrow="AI explanation" className="xl:col-span-8">
          {report?.output ? (
            <div className="space-y-4">
              <DecisionSummary report={report} />
              {report.output.summary ? (
                <p className="whitespace-pre-line border-t border-line pt-3 text-sm text-muted">
                  {report.output.summary}
                </p>
              ) : null}
              {report.output.alternativeActionIds.length ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Label2xs>Alternatives</Label2xs>
                  {report.output.alternativeActionIds.map((a) => (
                    <Chip key={a} tone="muted">
                      {a}
                    </Chip>
                  ))}
                </div>
              ) : null}
            </div>
          ) : report ? (
            <DecisionSummary report={report} />
          ) : (
            <EmptyState
              glyph="∴"
              title="No result yet."
              description="The diagnosis appears here when reasoning finishes."
            />
          )}
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-12">
        <Panel title="Collected evidence" className="xl:col-span-8">
          {report?.output ? (
            <EvidenceBoard output={report.output} />
          ) : (
            <EmptyState glyph="∅" title="No evidence collected yet." />
          )}
        </Panel>
        <Panel title="Run details" className="xl:col-span-4">
          {report ? (
            <RunInfo report={report} />
          ) : (
            <p className="text-sm text-muted">No run recorded.</p>
          )}
        </Panel>
      </div>
      <Panel
        title="Hindsight memory matches"
        eyebrow="Labelled by outcome from metadata, not text"
        actions={report?.memory ? <BackendBadge backend={report.memory.backend} /> : null}
      >
        {report?.memoryMode === 'OFF' ? (
          <EmptyState glyph="◌" title="Memory was off for this run." />
        ) : (
          <MemoryMatchList matches={report?.memory?.matches ?? []} />
        )}
      </Panel>
      <Panel title="Memory off vs memory on">
        <MemoryComparison incidentId={incidentId} />
      </Panel>
    </div>
  );
}

export default function InvestigationPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const recent = useIncidents({ page: 1, limit: 25 });
  const incidentId = id ?? recent.data?.items[0]?.id;
  const items = recent.data?.items ?? [];
  const known = items.some((i) => i.id === incidentId);

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI investigation"
        description="Only real backend results: evidence cited from logs and metrics, labelled memory, and the provider that answered."
        actions={
          incidentId ? (
            <LinkButton to={`/incidents/${incidentId}`} variant="ghost">
              Open incident
            </LinkButton>
          ) : null
        }
      />
      {recent.isPending ? (
        <SkeletonRows rows={2} />
      ) : recent.isError ? (
        <Panel>
          <ErrorState
            error={recent.error}
            title="Could not load incidents."
            onRetry={() => void recent.refetch()}
          />
        </Panel>
      ) : !incidentId ? (
        <Panel>
          <EmptyState
            glyph="∴"
            title="No incidents to investigate."
            description="Phoenix investigates automatically when it detects a failure."
          />
        </Panel>
      ) : (
        <>
          <Field label="Incident" className="max-w-lg">
            {(p) => (
              <Select
                {...p}
                value={incidentId}
                onChange={(e) => navigate(`/investigation/${e.target.value}`)}
              >
                {!known ? <option value={incidentId}>{incidentId}</option> : null}
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.number} · {i.title}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Investigation key={incidentId} incidentId={incidentId} />
        </>
      )}
    </div>
  );
}

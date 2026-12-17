import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Brain, FlaskConical, LogOut, Play, RotateCcw } from 'lucide-react';
import type { Application, Incident, MemoryMode } from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import { useSocket } from '@/app/socketContext';
import { toApiError } from '@/lib/api/client';
import {
  useAiStatus,
  useApplications,
  useIncident,
  useIncidentRoom,
  useIncidents,
  useRebirth,
  useResetSimulation,
  useSetMemoryMode,
  useSimulationState,
  useTriggerSimulation,
} from '@/lib/api/hooks';
import { cn } from '@/lib/cn';
import { formatDuration, formatTime } from '@/lib/format';
import { isOpen } from '@/lib/incident';
import { formatMetric, type MetricKey } from '@/lib/metricMeta';
import { useNow } from '@/lib/useNow';
import { ApprovalSlot } from '@/components/incident/approval-slot';
import { DecisionCard } from '@/components/incident/decision-card';
import { FlightPath } from '@/components/incident/flight-path';
import { Rebirth } from '@/components/incident/rebirth';
import { VerificationPanel } from '@/components/incident/recovery-status';
import { LearningCurvePanel } from '@/components/memory/learning-curve';
import { MemoryComparison } from '@/components/memory/memory-comparison';
import { PhoenixMark } from '@/components/shell/phoenix-mark';
import { Button } from '@/components/ui/button';
import { Label2xs } from '@/components/ui/panel';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import {
  BackendBadge,
  Chip,
  HealthChip,
  IncidentStatusChip,
  LiveDot,
  SeverityChip,
} from '@/components/ui/status';

const MEMORY_OPTIONS = [
  { value: 'ON', label: 'Memory on' },
  { value: 'OFF', label: 'Memory off' },
] as const;

const SOCKET_LABEL = {
  idle: 'Idle',
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
} as const;

function StageCard({
  title,
  eyebrow,
  actions,
  className,
  children,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('rounded-xl border border-line bg-surface p-5 md:p-6', className)}>
      {title || eyebrow || actions ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {eyebrow ? <Label2xs className="text-xs">{eyebrow}</Label2xs> : null}
            {title ? (
              <h2 className="font-display text-2xl font-semibold tracking-[-0.03em] text-text">
                {title}
              </h2>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

function StageHeader() {
  const { state } = useSocket();
  const ai = useAiStatus();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-line bg-bg/95 px-4 md:px-8">
      <PhoenixMark size={28} />
      <p className="font-display text-lg font-semibold tracking-[-0.03em] text-text">
        Phoenix <span className="text-muted">· Stage mode</span>
      </p>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <LiveDot
          tone={state === 'live' ? 'signal' : state === 'offline' ? 'crimson' : 'amber'}
          label={SOCKET_LABEL[state]}
        />
        {ai.data ? (
          <>
            <Chip tone={ai.data.mode === 'LIVE' ? 'signal' : 'muted'}>
              {ai.data.provider === 'fallback' ? 'AI fallback' : ai.data.provider}
            </Chip>
            <BackendBadge backend={ai.data.memoryBackend} />
          </>
        ) : null}
        <Link
          to="/"
          className="inline-flex h-8 items-center gap-1.5 rounded-sm px-2 text-sm text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LogOut className="size-4" aria-hidden /> Exit
        </Link>
      </div>
    </header>
  );
}

function DemoControls() {
  const canRun = useCan('simulation:run');
  const ai = useAiStatus();
  const trigger = useTriggerSimulation();
  const reset = useResetSimulation();
  const setMode = useSetMemoryMode();
  const [stubborn, setStubborn] = useState(false);
  const mode: MemoryMode = setMode.variables ?? ai.data?.memoryMode ?? 'ON';

  if (!canRun) {
    return (
      <p className="text-md text-muted">
        Sign in as DevOps or Admin to run the demo. You can still watch every step live.
      </p>
    );
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          size="lg"
          loading={trigger.isPending}
          onClick={() =>
            trigger.mutate(
              { scenario: 'FAILED_DEPLOYMENT', stubborn },
              {
                onSuccess: () => toast.success('Deploy v2.3.1 shipped. Watch the database fail.'),
                onError: (e) => toast.error(toApiError(e).message),
              },
            )
          }
        >
          <Play aria-hidden /> Run demo: database failure after deploy
        </Button>
        <Button
          size="lg"
          variant="secondary"
          loading={reset.isPending}
          onClick={() =>
            reset.mutate(undefined, {
              onSuccess: () => toast.success('ShopNest reset to healthy.'),
              onError: (e) => toast.error(toApiError(e).message),
            })
          }
        >
          <RotateCcw aria-hidden /> Reset
        </Button>
        <label className="flex h-12 items-center gap-2 text-md text-text">
          <input
            type="checkbox"
            checked={stubborn}
            onChange={(e) => setStubborn(e.target.checked)}
            className="size-5 accent-[var(--ember)]"
          />
          <FlaskConical className="size-4 text-muted" aria-hidden /> Stubborn (first fix fails)
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Brain className="size-5 text-signal" aria-hidden />
        <span className="text-md text-text">Memory for new investigations</span>
        <Segmented
          label="Memory for new investigations"
          size="lg"
          value={mode}
          options={MEMORY_OPTIONS}
          disabled={setMode.isPending || ai.isPending}
          onChange={(m) =>
            setMode.mutate(m, {
              onSuccess: () =>
                toast.success(
                  m === 'ON'
                    ? 'Memory on: Phoenix recalls past incidents.'
                    : 'Memory off: generic diagnosis only.',
                ),
              onError: (e) => toast.error(toApiError(e).message),
            })
          }
        />
      </div>
    </div>
  );
}

const STAGE_METRICS: MetricKey[] = ['responseTime', 'errorRate'];

function AppStatus({ incident }: { incident: Incident | undefined }) {
  const apps = useApplications();
  const sim = useSimulationState();
  if (apps.isPending) return <Skeleton className="h-36 w-full" />;
  if (apps.isError)
    return (
      <ErrorState
        error={apps.error}
        title="Could not load applications."
        onRetry={() => void apps.refetch()}
      />
    );
  const app: Application | undefined =
    apps.data.find((a) => a.id === incident?.applicationId) ?? apps.data[0];
  if (!app)
    return (
      <EmptyState
        glyph="◇"
        title="No application is being watched."
        description="Run npm run seed to register ShopNest."
      />
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-display text-3xl font-semibold tracking-[-0.03em] text-text">
          {app.name}
        </p>
        <HealthChip status={app.status} />
      </div>
      <dl className="grid grid-cols-2 gap-4">
        {STAGE_METRICS.map((k) => (
          <div key={k}>
            <dt>
              <Label2xs>{k === 'responseTime' ? 'Latency' : 'Error rate'}</Label2xs>
            </dt>
            <dd className="mt-1 font-mono text-2xl tabular-nums text-text">
              {formatMetric(k, app.latest?.[k])}
            </dd>
          </div>
        ))}
      </dl>
      {sim.data ? (
        <p className="font-mono text-sm text-muted">
          deploy {sim.data.version}
          {sim.data.activeFaults.length ? (
            <span className="text-text">
              {' '}
              · faults: {sim.data.activeFaults.join(', ').toLowerCase().replaceAll('_', ' ')}
            </span>
          ) : (
            ' · no active faults'
          )}
        </p>
      ) : sim.isError ? (
        <p className="text-sm text-muted">Demo app state unavailable.</p>
      ) : null}
    </div>
  );
}

function IncidentStage({ incident }: { incident: Incident }) {
  useIncidentRoom(incident.id);
  const detail = useIncident(incident.id);
  const rebirth = useRebirth(incident.id);
  const open = isOpen(incident.status);
  const now = useNow(1000, open);
  const end = incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : now;
  const elapsed = end - new Date(incident.failureStartedAt ?? incident.detectedAt).getTime();
  const merged = detail.data ?? incident;

  return (
    <>
      <Rebirth trigger={rebirth.data} className="rounded-xl">
        <StageCard
          className={open ? 'border-ember shadow-glow-ember' : undefined}
          eyebrow={
            <span className="flex items-center gap-2">
              <Link
                to={`/incidents/${incident.id}`}
                className="font-mono text-signal hover:underline"
              >
                {incident.number}
              </Link>
              · detected {formatTime(incident.detectedAt)}
            </span>
          }
          title={incident.title}
          actions={
            <>
              <SeverityChip severity={incident.severity} />
              <IncidentStatusChip status={incident.status} />
              <span
                className="font-mono text-2xl tabular-nums text-text"
                aria-label={`Elapsed ${formatDuration(elapsed)}`}
              >
                {formatDuration(elapsed)}
              </span>
            </>
          }
        >
          {detail.isError ? (
            <ErrorState
              error={detail.error}
              title="Could not load the timeline."
              onRetry={() => void detail.refetch()}
            />
          ) : (
            <FlightPath incident={{ ...merged, timeline: detail.data?.timeline ?? [] }} size="lg" />
          )}
        </StageCard>
      </Rebirth>

      <div className="grid gap-5 xl:grid-cols-12">
        <StageCard eyebrow="AI root cause" title="What Phoenix found" className="xl:col-span-7">
          <DecisionCard incidentId={incident.id} large />
        </StageCard>
        <div className="space-y-5 xl:col-span-5">
          <StageCard eyebrow="Safety policy" title="Approval">
            <ApprovalSlot incidentId={incident.id} large quick showNone />
          </StageCard>
          <StageCard eyebrow="Verification" title="Before and after">
            <VerificationPanel incidentId={incident.id} large />
          </StageCard>
        </div>
      </div>

      <StageCard eyebrow="Hindsight memory" title="Memory off vs memory on">
        <MemoryComparison incidentId={incident.id} large />
      </StageCard>

      <StageCard eyebrow="Learning curve" title="Confidence up, MTTR down">
        <LearningCurvePanel incidentId={incident.id} />
      </StageCard>
    </>
  );
}

/** Full-screen presenter view (spec §15.5, demo script §26). Everything is live API + socket data. */
export default function StageModePage() {
  const latest = useIncidents({ page: 1, limit: 1 });
  const incident = latest.data?.items[0];

  return (
    <div className="min-h-full bg-bg">
      <StageHeader />
      <main id="main" className="mx-auto w-full max-w-[1800px] space-y-5 px-4 py-6 md:px-8">
        <h1 className="sr-only">Stage mode</h1>
        <div className="grid gap-5 lg:grid-cols-12">
          <StageCard eyebrow="Watched service" className="lg:col-span-5">
            <AppStatus incident={incident} />
          </StageCard>
          <StageCard eyebrow="Demo controls" className="lg:col-span-7">
            <DemoControls />
          </StageCard>
        </div>
        {latest.isPending ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : latest.isError ? (
          <StageCard>
            <ErrorState
              error={latest.error}
              title="Could not load incidents."
              onRetry={() => void latest.refetch()}
            />
          </StageCard>
        ) : incident ? (
          <IncidentStage key={incident.id} incident={incident} />
        ) : (
          <StageCard>
            <EmptyState
              glyph="◇"
              title="No incidents. Phoenix is watching."
              description="Press Run demo to ship deploy v2.3.1 and watch Phoenix detect, diagnose, fix and verify the failure."
            />
          </StageCard>
        )}
      </main>
    </div>
  );
}

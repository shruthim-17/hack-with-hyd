import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Brain, CircleCheck, CircleDashed, RefreshCw, Search } from 'lucide-react';
import {
  CATEGORIES,
  RECOVERY_OUTCOMES,
  memorySearchSchema,
  type Category,
  type MemorySearchInput,
  type RecoveryOutcome,
} from '@phoenix/shared';
import { toApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import {
  useAiStatus,
  useApplications,
  useIncidents,
  useMemoryList,
  useMemoryStats,
  useRefreshRunbook,
} from '@/lib/api/hooks';
import { formatDateTime, formatDuration, formatRatio, humanize } from '@/lib/format';
import { KpiTile } from '@/components/charts/kpi-tile';
import { LearnedRunbookCard } from '@/components/memory/learned-runbook';
import { LearningCurvePanel } from '@/components/memory/learning-curve';
import { MemoryMatchList } from '@/components/memory/memory-match-list';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { PageHeader, Panel } from '@/components/ui/panel';
import { SkeletonGrid, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, QueryView } from '@/components/ui/states';
import { BackendBadge, Chip } from '@/components/ui/status';

const OUTCOME_TONE: Record<RecoveryOutcome, 'sage' | 'crimson' | 'amber' | 'muted'> = {
  SUCCESS: 'sage',
  FAILED: 'crimson',
  REJECTED: 'amber',
  ESCALATED: 'crimson',
};

function MemoryStatus() {
  const stats = useMemoryStats();
  const ai = useAiStatus();
  if (stats.isPending) return <SkeletonGrid count={4} />;
  if (stats.isError)
    return (
      <Panel>
        <ErrorState
          error={stats.error}
          title="Could not load memory statistics."
          onRetry={() => void stats.refetch()}
        />
      </Panel>
    );
  const s = stats.data;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BackendBadge backend={s.backend} />
        <Chip
          tone={s.hindsightReachable ? 'sage' : 'amber'}
          icon={s.hindsightReachable ? CircleCheck : CircleDashed}
        >
          {s.hindsightReachable ? 'Hindsight reachable' : 'Hindsight unreachable'}
        </Chip>
        {ai.data?.memoryMode ? (
          <Chip tone={ai.data.memoryMode === 'ON' ? 'signal' : 'muted'} icon={Brain}>
            Memory {ai.data.memoryMode}
          </Chip>
        ) : null}
        {!s.hindsightReachable ? (
          <span className="text-xs text-muted">
            Recall is answered by the labelled local cosine fallback until Hindsight is back.
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="Memories" value={s.total} />
        <KpiTile label="Banks (one per app)" value={s.banks} />
        <KpiTile label="Successful fixes" value={s.byOutcome.SUCCESS ?? 0} />
        <KpiTile
          label="Failed or escalated"
          value={(s.byOutcome.FAILED ?? 0) + (s.byOutcome.ESCALATED ?? 0)}
        />
      </div>
    </div>
  );
}

function RecallSearch() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [error, setError] = useState<string | null>(null);
  const search = useMutation({
    mutationFn: (body: MemorySearchInput) => api.memory.search(body),
    onError: (e) => toast.error(toApiError(e).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = memorySearchSchema.safeParse({
      query,
      category: category || undefined,
      topK: 8,
    });
    if (!parsed.success) {
      setError('Describe a symptom, error or service to recall.');
      return;
    }
    setError(null);
    search.mutate(parsed.data);
  };
  return (
    <Panel title="Recall" eyebrow="Ask memory about a symptom">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3" role="search">
        <Field label="Symptom or error" error={error} className="min-w-64 flex-1">
          {(p) => (
            <Input
              {...p}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="checkout timeouts after deploy"
              maxLength={2000}
            />
          )}
        </Field>
        <Field label="Category">
          {(p) => (
            <Select
              {...p}
              value={category}
              onChange={(e) => setCategory(e.target.value as Category | '')}
            >
              <option value="">Any</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {humanize(c)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button type="submit" variant="primary" size="md" loading={search.isPending}>
          <Search aria-hidden /> Recall
        </Button>
      </form>
      <div className="mt-4" aria-live="polite">
        {search.data ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 font-mono text-2xs text-muted">
              <BackendBadge backend={search.data.backend} />
              <span>bank {search.data.bankId ?? 'all'}</span>
              {search.data.latencyMs !== null ? <span>· {search.data.latencyMs}ms</span> : null}
              {search.data.fallbackReason ? <span>· {search.data.fallbackReason}</span> : null}
            </div>
            <MemoryMatchList matches={search.data.matches} emptyText="Nothing similar in memory." />
          </div>
        ) : search.isError ? (
          <ErrorState error={search.error} title="Recall failed." />
        ) : (
          <p className="text-sm text-muted">
            Results are labelled by outcome so failed fixes are never recommended.
          </p>
        )}
      </div>
    </Panel>
  );
}

function Runbooks() {
  const apps = useApplications();
  const [picked, setPicked] = useState('');
  const appId = picked || apps.data?.[0]?.id || '';
  const refresh = useRefreshRunbook(appId);
  return (
    <Panel
      title="Learned runbook"
      eyebrow="Hindsight reflect, per service"
      actions={
        appId ? (
          <Button
            variant="ghost"
            loading={refresh.isPending}
            onClick={() =>
              refresh.mutate(undefined, { onError: (e) => toast.error(toApiError(e).message) })
            }
          >
            <RefreshCw aria-hidden /> Reflect again
          </Button>
        ) : null
      }
    >
      <QueryView
        query={apps}
        skeleton={<SkeletonRows rows={4} />}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="No applications registered." />}
      >
        {(list) => (
          <div className="space-y-3">
            <Field label="Service">
              {(p) => (
                <Select {...p} value={appId} onChange={(e) => setPicked(e.target.value)}>
                  {list.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {appId ? <LearnedRunbookCard applicationId={appId} /> : null}
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

function LearningCurveSection() {
  const recent = useIncidents({ page: 1, limit: 20 });
  const [picked, setPicked] = useState('');
  const incidentId = picked || recent.data?.items[0]?.id || '';
  return (
    <Panel title="Learning curve" eyebrow="Confidence and MTTR across repeats · memory on vs off">
      <QueryView
        query={recent}
        skeleton={<SkeletonRows rows={4} />}
        isEmpty={(d) => d.items.length === 0}
        empty={
          <EmptyState
            glyph="↗"
            title="No incidents yet."
            description="Run the same failure twice to see Phoenix learn."
          />
        }
      >
        {(d) => (
          <div className="space-y-4">
            <Field label="Incident" className="max-w-md">
              {(p) => (
                <Select {...p} value={incidentId} onChange={(e) => setPicked(e.target.value)}>
                  {d.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.number} · {i.title}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {incidentId ? <LearningCurvePanel incidentId={incidentId} /> : null}
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

function ActionPerformance() {
  const q = useMemoryStats();
  return (
    <Panel
      title="Fix effectiveness"
      eyebrow="Successful vs failed fixes by category"
      padded={false}
    >
      <QueryView
        query={q}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={4} />
          </div>
        }
        isEmpty={(d) => d.actionPerformance.length === 0}
        empty={<EmptyState glyph="—" title="No fixes remembered yet." />}
      >
        {(d) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead>
                <tr className="border-b border-line">
                  {['Action', 'Category', 'Successes', 'Failures', 'Effectiveness'].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="px-3 py-2 font-mono text-2xs font-normal uppercase tracking-[0.08em] text-muted"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.actionPerformance.map((a) => (
                  <tr
                    key={`${a.actionId}-${a.category}`}
                    className="border-b border-line last:border-0"
                  >
                    <td className="px-3 py-2 font-mono text-xs text-text">{a.actionId}</td>
                    <td className="px-3 py-2 text-muted">{humanize(a.category)}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-text">{a.successes}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-text">{a.failures}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div
                          className="h-1.5 w-24 overflow-hidden rounded-xs bg-surface-2"
                          aria-hidden
                        >
                          <div
                            className="h-full bg-sage"
                            style={{ width: `${Math.round(a.effectiveness * 100)}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs tabular-nums text-text">
                          {formatRatio(a.effectiveness)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

function History() {
  const [outcome, setOutcome] = useState<RecoveryOutcome | ''>('');
  const q = useMemoryList({ outcome: outcome || undefined });
  return (
    <Panel
      title="Memory history"
      actions={
        <Select
          aria-label="Filter by outcome"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value as RecoveryOutcome | '')}
          className="h-8 w-40"
        >
          <option value="">All outcomes</option>
          {RECOVERY_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {humanize(o)}
            </option>
          ))}
        </Select>
      }
    >
      <QueryView
        query={q}
        skeleton={<SkeletonRows rows={5} />}
        errorTitle="Could not load memories."
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            glyph="◌"
            title="Nothing remembered yet."
            description="Phoenix retains every resolved or escalated incident, including failed fixes."
          />
        }
      >
        {(list) => (
          <ul className="divide-y divide-line">
            {list.slice(0, 30).map((m) => (
              <li key={m.id} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Link
                    to={`/incidents/${m.incidentId}`}
                    className="font-mono text-xs text-signal hover:underline"
                  >
                    {m.incidentNumber}
                  </Link>
                  <Chip tone={OUTCOME_TONE[m.outcome]}>{m.outcome}</Chip>
                  {m.recoveryAction ? (
                    <span className="font-mono text-xs text-text">{m.recoveryAction}</span>
                  ) : null}
                  <span className="text-xs text-muted">
                    {m.applicationName} · {humanize(m.category)}
                  </span>
                  <span className="ml-auto font-mono text-2xs text-muted">
                    {m.resolutionTimeMs !== null
                      ? `MTTR ${formatDuration(m.resolutionTimeMs)} · `
                      : ''}
                    {formatDateTime(m.createdAt)}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted">
                  {m.confirmedRootCause ?? m.rootCause}
                </p>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Panel>
  );
}

export default function MemoryPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="AI memory"
        description="Phoenix remembers every incident in Hindsight, one bank per service: what broke, what fixed it, and what failed. It learns through memory and feedback."
      />
      <MemoryStatus />
      <LearningCurveSection />
      <div className="grid gap-4 xl:grid-cols-2">
        <RecallSearch />
        <Runbooks />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ActionPerformance />
        <History />
      </div>
    </div>
  );
}

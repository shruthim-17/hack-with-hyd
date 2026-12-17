import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Plus, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import {
  applicationInputSchema,
  ENVIRONMENTS,
  type Application,
  type Environment,
  type Metric,
} from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { useApplications, useLiveMetrics, useMetrics, useScenarios } from '@/lib/api/hooks';
import { qk } from '@/lib/api/queryKeys';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/format';
import { formatMetric } from '@/lib/metricMeta';
import { MetricChart } from '@/components/charts/metric-chart';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Label2xs, PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, QueryView } from '@/components/ui/states';
import { HealthChip, LiveDot } from '@/components/ui/status';

const FIVE_MIN = 5 * 60_000;

function LiveCharts({ app }: { app: Application }) {
  const [from] = useState(() => new Date(Date.now() - FIVE_MIN).toISOString());
  const history = useMetrics({ applicationId: app.id, from, limit: 300 });
  const live = useLiveMetrics(app.id);
  const merged = useMemo(() => {
    const map = new Map<string, Metric>();
    for (const m of history.data ?? []) map.set(m.id, m);
    for (const m of live.data ?? []) map.set(m.id, m);
    const all = [...map.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const last = all[all.length - 1];
    if (!last) return all;
    const cutoff = new Date(last.timestamp).getTime() - FIVE_MIN;
    return all.filter((m) => new Date(m.timestamp).getTime() >= cutoff);
  }, [history.data, live.data]);

  return (
    <Panel
      title={app.name}
      eyebrow="Last 5 minutes · streaming"
      actions={
        <>
          <LiveDot tone="signal" label="Live" />
          <HealthChip status={app.status} />
        </>
      }
    >
      {history.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : merged.length === 0 ? (
        <EmptyState
          glyph="〜"
          title="No samples yet."
          description={`Phoenix probes ${app.baseUrl}${app.healthEndpoint} every ${Math.round(app.monitoringIntervalMs / 1000)}s.`}
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <MetricChart metrics={merged} metric="responseTime" />
          <MetricChart metrics={merged} metric="errorRate" />
          <MetricChart metrics={merged} metric="cpuUsage" />
          <MetricChart metrics={merged} metric="memoryUsage" />
        </div>
      )}
    </Panel>
  );
}

function SimulationPanel({ apps }: { apps: Application[] }) {
  const can = useCan('simulation:run');
  const scenarios = useScenarios();
  const [appId, setAppId] = useState<string>('');
  const [stubborn, setStubborn] = useState(false);
  const trigger = useMutation({
    mutationFn: (scenario: Parameters<typeof api.simulation.trigger>[0]['scenario']) =>
      api.simulation.trigger({ scenario, applicationId: appId || undefined, stubborn }),
    onSuccess: (_d, s) => toast.success(`Fault injected: ${s.replaceAll('_', ' ').toLowerCase()}`),
    onError: (e) => toast.error(toApiError(e).message),
  });
  const reset = useMutation({
    mutationFn: api.simulation.reset,
    onSuccess: () => toast.success('Demo app reset to healthy'),
    onError: (e) => toast.error(toApiError(e).message),
  });

  return (
    <Panel
      title="Simulation panel"
      eyebrow="Fault injection (sandbox demo app)"
      actions={
        can ? (
          <Button variant="ghost" onClick={() => reset.mutate()} loading={reset.isPending}>
            <RotateCcw aria-hidden /> Reset
          </Button>
        ) : null
      }
    >
      {!can ? (
        <p className="text-sm text-muted">Your role can watch simulations but not start them.</p>
      ) : (
        <QueryView
          query={scenarios}
          skeleton={<SkeletonRows rows={4} />}
          isEmpty={(d) => d.length === 0}
          empty={
            <EmptyState title="No scenarios available." description="The simulator is offline." />
          }
        >
          {(list) => (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Target" className="min-w-48 flex-1">
                  {(p) => (
                    <Select {...p} value={appId} onChange={(e) => setAppId(e.target.value)}>
                      <option value="">Demo app (default)</option>
                      {apps.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <label className="flex h-9 items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={stubborn}
                    onChange={(e) => setStubborn(e.target.checked)}
                    className="size-4 accent-[var(--ember)]"
                  />
                  Stubborn (first fix fails)
                </label>
              </div>
              <ul className="grid gap-2 sm:grid-cols-2">
                {list.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      disabled={trigger.isPending}
                      onClick={() => trigger.mutate(s.id)}
                      className="flex h-full w-full flex-col items-start gap-1 rounded-sm border border-line bg-bg p-3 text-left transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
                    >
                      <span className="flex items-center gap-2 text-sm font-medium text-text">
                        <FlaskConical className="size-4 text-ember" aria-hidden /> {s.name}
                      </span>
                      <span className="text-xs text-muted">{s.description}</span>
                      <span className="font-mono text-2xs text-muted">
                        expects {s.expectedCategory} · fixed by {s.fixedBy.join(', ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </QueryView>
      )}
    </Panel>
  );
}

function RegisterAppDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name: '',
    baseUrl: '',
    environment: 'demo' as Environment,
    description: '',
    healthEndpoint: '/health',
    intervalS: '30',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [token, setToken] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: api.applications.create,
    onSuccess: (app) => {
      void qc.invalidateQueries({ queryKey: qk.applications });
      toast.success(`${app.name} registered`);
      if (app.ingestToken) setToken(app.ingestToken);
      else onOpenChange(false);
    },
    onError: (e) => setErrors({ form: toApiError(e).message }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = {
      name: form.name,
      baseUrl: form.baseUrl,
      environment: form.environment,
      description: form.description,
      healthEndpoint: form.healthEndpoint,
      monitoringIntervalMs: Number(form.intervalS) * 1000,
    };
    const parsed = applicationInputSchema.safeParse(body);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate(body);
  };
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setToken(null);
        onOpenChange(o);
      }}
      title={token ? 'Application registered' : 'Register application'}
      description={
        token
          ? 'Copy the ingest token now. It is shown only once.'
          : 'Phoenix will start probing its health endpoint.'
      }
    >
      {token ? (
        <div className="space-y-3">
          <Label2xs>Ingest token</Label2xs>
          <p className="break-all rounded-sm border border-line bg-bg p-2 font-mono text-xs text-text">
            {token}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              onClick={() =>
                void navigator.clipboard?.writeText(token).then(() => toast.success('Copied'))
              }
            >
              Copy
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setToken(null);
                onOpenChange(false);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
          <Field label="Name" error={errors.name}>
            {(p) => (
              <Input {...p} value={form.name} onChange={set('name')} placeholder="checkout-api" />
            )}
          </Field>
          <Field label="Environment" error={errors.environment}>
            {(p) => (
              <Select {...p} value={form.environment} onChange={set('environment')}>
                {ENVIRONMENTS.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Base URL" error={errors.baseUrl} className="sm:col-span-2">
            {(p) => (
              <Input
                {...p}
                value={form.baseUrl}
                onChange={set('baseUrl')}
                placeholder="http://localhost:5050"
                inputMode="url"
              />
            )}
          </Field>
          <Field label="Health endpoint" error={errors.healthEndpoint}>
            {(p) => <Input {...p} value={form.healthEndpoint} onChange={set('healthEndpoint')} />}
          </Field>
          <Field label="Probe interval (seconds)" error={errors.monitoringIntervalMs}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={5}
                value={form.intervalS}
                onChange={set('intervalS')}
              />
            )}
          </Field>
          <Field label="Description" error={errors.description} className="sm:col-span-2">
            {(p) => <Textarea {...p} value={form.description} onChange={set('description')} />}
          </Field>
          {errors.form ? (
            <p role="alert" className="text-sm text-crimson sm:col-span-2">
              {errors.form}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Register
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export default function MonitoringPage() {
  const apps = useApplications();
  const canManage = useCan('apps:manage');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const list = apps.data ?? [];
  const selected = list.find((a) => a.id === selectedId) ?? list[0];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Live monitoring"
        description="Every monitored application, streaming. Pick one to see the last five minutes."
        actions={
          canManage ? (
            <Button variant="primary" onClick={() => setRegisterOpen(true)}>
              <Plus aria-hidden /> Register application
            </Button>
          ) : null
        }
      />
      <Panel title="Applications" padded={false}>
        <QueryView
          query={apps}
          skeleton={
            <div className="p-4">
              <SkeletonRows rows={4} />
            </div>
          }
          isEmpty={(d) => d.length === 0}
          empty={
            <EmptyState
              glyph="◇"
              title="No applications registered."
              description="Register a service and Phoenix starts watching it."
              action={
                canManage ? (
                  <Button onClick={() => setRegisterOpen(true)}>Register application</Button>
                ) : undefined
              }
            />
          }
        >
          {(d) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line">
                    {[
                      'Application',
                      'Env',
                      'Status',
                      'Latency',
                      'Error rate',
                      'CPU',
                      'Memory',
                      'Checked',
                    ].map((h) => (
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
                  {d.map((a) => (
                    <tr
                      key={a.id}
                      tabIndex={0}
                      aria-selected={selected?.id === a.id}
                      onClick={() => setSelectedId(a.id)}
                      onKeyDown={(e) => e.key === 'Enter' && setSelectedId(a.id)}
                      className={cn(
                        'cursor-pointer border-b border-line last:border-0 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        selected?.id === a.id && 'bg-surface-2 shadow-[inset_2px_0_0_var(--ember)]',
                      )}
                    >
                      <td className="px-3 py-2">
                        <span className="text-text">{a.name}</span>
                        <span className="block font-mono text-2xs text-muted">{a.baseUrl}</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{a.environment}</td>
                      <td className="px-3 py-2">
                        <HealthChip status={a.status} />
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-text">
                        {formatMetric('responseTime', a.latest?.responseTime)}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-text">
                        {formatMetric('errorRate', a.latest?.errorRate)}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-text">
                        {formatMetric('cpuUsage', a.latest?.cpuUsage)}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-text">
                        {formatMetric('memoryUsage', a.latest?.memoryUsage)}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">
                        {formatRelative(a.lastCheckedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryView>
      </Panel>
      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
        {selected ? <LiveCharts key={selected.id} app={selected} /> : <div />}
        <SimulationPanel apps={list} />
      </div>
      <RegisterAppDialog open={registerOpen} onOpenChange={setRegisterOpen} />
    </div>
  );
}

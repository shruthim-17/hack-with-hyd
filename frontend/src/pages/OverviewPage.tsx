import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { APP_HEALTH, type Incident } from '@phoenix/shared';
import { axisProps, categorical, gridProps, marks, statusColors } from '@/design/chartTheme';
import {
  useIncident,
  useIncidentAnalytics,
  useIncidents,
  useMonitoringHealth,
  useOverview,
} from '@/lib/api/hooks';
import { formatDuration, formatRatio, formatRelative, humanize } from '@/lib/format';
import { HEALTH_META } from '@/lib/statusMeta';
import { ChartFrame, ChartTooltip } from '@/components/charts/chart-parts';
import { KpiTile } from '@/components/charts/kpi-tile';
import { FlightPath } from '@/components/incident/flight-path';
import { IncidentTable } from '@/components/incident/incident-table';
import { ConfidenceMeter } from '@/components/incident/confidence-meter';
import { LinkButton } from '@/components/ui/button';
import { PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonGrid } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, QueryView } from '@/components/ui/states';
import { Chip, IncidentStatusChip } from '@/components/ui/status';

const HEALTH_COLOR = {
  HEALTHY: statusColors.healthy,
  DEGRADED: statusColors.degraded,
  UNHEALTHY: statusColors.critical,
  UNKNOWN: statusColors.unknown,
} as const;

function Kpis() {
  const q = useOverview();
  if (q.isPending) return <SkeletonGrid count={9} className="xl:grid-cols-5" />;
  if (q.isError)
    return (
      <Panel>
        <ErrorState error={q.error} title="Could not load KPIs." onRetry={() => void q.refetch()} />
      </Panel>
    );
  const o = q.data;
  const s = (k: string) => o.sparklines[k];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <KpiTile label="Monitored apps" value={o.monitoredApps} spark={s('monitoredApps')} />
      <KpiTile
        label="Healthy"
        value={o.healthyApps}
        spark={s('healthyApps')}
        sparkColor="var(--sage)"
      />
      <KpiTile
        label="Unhealthy"
        value={o.unhealthyApps}
        spark={s('unhealthyApps')}
        sparkColor="var(--crimson)"
      />
      <KpiTile
        label="Active incidents"
        value={o.activeIncidents}
        spark={s('activeIncidents')}
        sparkColor="var(--ember)"
        accent={o.activeIncidents > 0 ? 'ember' : undefined}
      />
      <KpiTile
        label="Critical (P0)"
        value={o.criticalIncidents}
        spark={s('criticalIncidents')}
        sparkColor="var(--crimson)"
      />
      <KpiTile
        label="Successful recoveries"
        value={o.successfulRecoveries}
        spark={s('successfulRecoveries')}
        sparkColor="var(--sage)"
      />
      <KpiTile
        label="Recovery success"
        value={o.recoverySuccessRate * 100}
        format={(n) => `${Math.round(n)}%`}
        spark={s('recoverySuccessRate')}
      />
      <KpiTile
        label="Avg MTTR"
        display={formatDuration(o.avgMttrMs)}
        spark={s('avgMttrMs') ?? s('mttr')}
      />
      <KpiTile
        label="Avg MTTD"
        display={formatDuration(o.avgMttdMs)}
        spark={s('avgMttdMs') ?? s('mttd')}
      />
      <KpiTile
        label="AI accuracy"
        display={formatRatio(o.aiAccuracy)}
        hint="Diagnoses confirmed by humans"
      />
    </div>
  );
}

function HealthDistribution() {
  const q = useMonitoringHealth();
  return (
    <Panel title="Health distribution">
      <QueryView
        query={q}
        skeleton={<Skeleton className="h-24" />}
        isEmpty={(d) => d.total === 0}
        empty={
          <EmptyState
            glyph="◇"
            title="No applications yet."
            action={
              <Link to="/monitoring" className="text-sm text-ember-ink hover:underline">
                Register an application
              </Link>
            }
          />
        }
      >
        {(d) => (
          <div className="space-y-4">
            <div
              className="flex h-3 gap-0.5 overflow-hidden rounded-xs"
              role="img"
              aria-label={APP_HEALTH.map((s) => `${d.byStatus[s] ?? 0} ${s.toLowerCase()}`).join(
                ', ',
              )}
            >
              {APP_HEALTH.filter((s) => (d.byStatus[s] ?? 0) > 0).map((s) => (
                <div
                  key={s}
                  style={{ flexGrow: d.byStatus[s] ?? 0, background: HEALTH_COLOR[s] }}
                />
              ))}
            </div>
            <ul className="grid grid-cols-2 gap-2">
              {APP_HEALTH.map((s) => {
                const M = HEALTH_META[s];
                return (
                  <li key={s} className="flex items-center gap-2 text-sm">
                    <M.icon className="size-4" style={{ color: HEALTH_COLOR[s] }} aria-hidden />
                    <span className="text-text">{M.label}</span>
                    <span className="ml-auto font-mono tabular-nums text-text">
                      {d.byStatus[s] ?? 0}
                    </span>
                  </li>
                );
              })}
            </ul>
            <ul className="divide-y divide-line border-t border-line">
              {d.applications.slice(0, 5).map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                  <span className="truncate text-text">{a.name}</span>
                  <span className="font-mono text-2xs text-muted">
                    {formatRelative(a.lastCheckedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

function IncidentTrend() {
  const q = useIncidentAnalytics();
  return (
    <Panel title="Incident trend" eyebrow="per day">
      <QueryView
        query={q}
        skeleton={<Skeleton className="h-48" />}
        isEmpty={(d) => d.trend.length === 0}
        empty={<EmptyState glyph="—" title="No incidents recorded yet." />}
      >
        {(d) => (
          <ChartFrame
            height={190}
            summary={`Incidents per day over ${d.trend.length} days, total ${d.trend.reduce((a, b) => a + b.count, 0)}.`}
            table={{ columns: ['Date', 'Incidents'], rows: d.trend.map((t) => [t.date, t.count]) }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.trend} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
                <CartesianGrid {...gridProps} />
                <XAxis
                  dataKey="date"
                  {...axisProps}
                  tickFormatter={(v: string) => v.slice(5)}
                  minTickGap={16}
                />
                <YAxis allowDecimals={false} width={36} {...axisProps} />
                <Tooltip
                  cursor={{ fill: 'var(--surface-2)' }}
                  content={(p) => (
                    <ChartTooltip active={p.active} payload={p.payload} label={p.label} />
                  )}
                />
                <Bar
                  dataKey="count"
                  name="Incidents"
                  fill={categorical[0]}
                  radius={[...marks.barRadius]}
                  maxBarSize={marks.maxBarSize}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        )}
      </QueryView>
    </Panel>
  );
}

function LatestFlightPath({ incident }: { incident: Incident }) {
  const detail = useIncident(incident.id);
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Link
            to={`/incidents/${incident.id}`}
            className="font-mono text-sm text-signal hover:underline"
          >
            {incident.number}
          </Link>
          <span className="truncate">{incident.title}</span>
        </span>
      }
      eyebrow="Latest incident · Flight Path"
      actions={<IncidentStatusChip status={incident.status} />}
      className={
        incident.status !== 'RESOLVED' && incident.status !== 'CLOSED' ? 'border-ember' : undefined
      }
    >
      <FlightPath incident={{ ...incident, timeline: detail.data?.timeline ?? [] }} />
    </Panel>
  );
}

function AiDecisions({ incidents }: { incidents: Incident[] }) {
  const decided = incidents.filter((i) => i.investigation);
  if (!decided.length)
    return (
      <EmptyState
        glyph="∴"
        title="No AI decisions yet."
        description="Investigations appear here as incidents are analysed."
      />
    );
  return (
    <ul className="space-y-3">
      {decided.slice(0, 5).map((i) => (
        <li key={i.id} className="rounded-sm border border-line bg-bg p-3">
          <div className="flex items-center gap-2">
            <Link
              to={`/incidents/${i.id}`}
              className="font-mono text-xs text-signal hover:underline"
            >
              {i.number}
            </Link>
            <Chip tone="muted">
              {i.investigation!.source === 'fallback'
                ? 'FALLBACK'
                : i.investigation!.source.toUpperCase()}
            </Chip>
            <span className="ml-auto font-mono text-2xs text-muted">
              {formatRelative(i.updatedAt)}
            </span>
          </div>
          <p className="mt-1.5 text-sm text-text">{i.investigation!.rootCause}</p>
          <p className="mt-1 text-xs text-muted">
            Recommends {humanize(i.investigation!.recommendedActionId).toLowerCase()}
          </p>
          <div className="mt-2 max-w-64">
            <ConfidenceMeter value={i.investigation!.confidence} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function OverviewPage() {
  const recent = useIncidents({ page: 1, limit: 8 });
  const latest = recent.data?.items[0];
  return (
    <div className="space-y-4">
      <PageHeader
        title="Overview"
        description="Fleet health, live incidents and what Phoenix decided."
      />
      <Kpis />
      {latest ? <LatestFlightPath incident={latest} /> : null}
      <div className="grid gap-4 xl:grid-cols-3">
        <IncidentTrend />
        <HealthDistribution />
        <Panel title="Recent AI decisions">
          <QueryView query={recent} skeleton={<Skeleton className="h-48" />}>
            {(d) => <AiDecisions incidents={d.items} />}
          </QueryView>
        </Panel>
      </div>
      <Panel
        title="Recent incidents"
        padded={false}
        actions={
          <LinkButton to="/incidents" variant="ghost">
            View all
          </LinkButton>
        }
      >
        <QueryView
          query={recent}
          skeleton={
            <div className="p-4">
              <Skeleton className="h-40" />
            </div>
          }
          isEmpty={(d) => d.items.length === 0}
          empty={
            <EmptyState
              glyph="◇"
              title="No incidents. Phoenix is watching."
              action={
                <Link to="/monitoring" className="text-sm text-ember-ink hover:underline">
                  Run a simulation
                </Link>
              }
            />
          }
        >
          {(d) => <IncidentTable incidents={d.items} compact />}
        </QueryView>
      </Panel>
    </div>
  );
}

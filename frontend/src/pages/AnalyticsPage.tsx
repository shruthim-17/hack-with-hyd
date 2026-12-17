import { toast } from 'sonner';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { API_ROUTES, SEVERITY_LABEL } from '@phoenix/shared';
import {
  axisProps,
  categorical,
  chartChrome,
  gridProps,
  marks,
  severityColors,
} from '@/design/chartTheme';
import { toApiError } from '@/lib/api/client';
import { downloadFile } from '@/lib/api/endpoints';
import { useIncidentAnalytics, useOverview, useRecoveryAnalytics } from '@/lib/api/hooks';
import { formatDuration, formatRatio, humanize } from '@/lib/format';
import { BarList } from '@/components/charts/bar-list';
import { ChartFrame, ChartTooltip, Legend } from '@/components/charts/chart-parts';
import { KpiTile } from '@/components/charts/kpi-tile';
import { Button } from '@/components/ui/button';
import { PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonGrid } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, QueryView } from '@/components/ui/states';

const MTTR = categorical[0];
const MTTD = categorical[1];

function Kpis() {
  const o = useOverview();
  const r = useRecoveryAnalytics();
  if (o.isPending || r.isPending) return <SkeletonGrid count={4} />;
  if (o.isError)
    return (
      <Panel>
        <ErrorState error={o.error} onRetry={() => void o.refetch()} />
      </Panel>
    );
  if (r.isError)
    return (
      <Panel>
        <ErrorState error={r.error} onRetry={() => void r.refetch()} />
      </Panel>
    );
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiTile
        label="Avg MTTR"
        display={formatDuration(o.data.avgMttrMs)}
        spark={o.data.sparklines.avgMttrMs}
      />
      <KpiTile
        label="Avg MTTD"
        display={formatDuration(o.data.avgMttdMs)}
        spark={o.data.sparklines.avgMttdMs}
      />
      <KpiTile
        label="Recovery success"
        display={formatRatio(r.data.successRate)}
        hint={`${r.data.succeeded} of ${r.data.total} verified`}
      />
      <KpiTile
        label="AI accuracy"
        display={formatRatio(r.data.aiAccuracy.rate)}
        hint={`${r.data.aiAccuracy.confirmed} confirmed · ${r.data.aiAccuracy.corrected} corrected by humans`}
      />
    </div>
  );
}

function IncidentCharts() {
  const q = useIncidentAnalytics();
  return (
    <QueryView
      query={q}
      skeleton={
        <div className="grid gap-4 xl:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      }
      errorTitle="Could not load incident analytics."
      isEmpty={(d) => d.trend.length === 0 && d.byCategory.length === 0}
      empty={
        <Panel>
          <EmptyState
            glyph="—"
            title="No incidents recorded yet."
            description="Trends appear after the first detected failure."
          />
        </Panel>
      }
    >
      {(d) => (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Incident trend" eyebrow="per day · last 30 days">
              <ChartFrame
                height={220}
                summary={`Incidents per day, ${d.trend.reduce((a, b) => a + b.count, 0)} in total over ${d.trend.length} days.`}
                table={{
                  columns: ['Date', 'Incidents'],
                  rows: d.trend.map((t) => [t.date, t.count]),
                }}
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
            </Panel>
            <Panel title="MTTR and MTTD" eyebrow="per day">
              <ChartFrame
                height={220}
                summary="Mean time to recover and to detect per day."
                legend={
                  <Legend
                    items={[
                      { label: 'MTTR', color: MTTR },
                      { label: 'MTTD', color: MTTD },
                    ]}
                  />
                }
                table={{
                  columns: ['Date', 'MTTR', 'MTTD'],
                  rows: d.mttrTrend.map((t) => [
                    t.date,
                    formatDuration(t.mttrMs),
                    formatDuration(t.mttdMs),
                  ]),
                }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={d.mttrTrend.map((t) => ({
                      date: t.date,
                      mttr: t.mttrMs === null ? null : t.mttrMs / 1000,
                      mttd: t.mttdMs === null ? null : t.mttdMs / 1000,
                    }))}
                    margin={{ top: 4, right: 8, bottom: 0, left: -12 }}
                  >
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      dataKey="date"
                      {...axisProps}
                      tickFormatter={(v: string) => v.slice(5)}
                      minTickGap={16}
                    />
                    <YAxis width={44} {...axisProps} tickFormatter={(v: number) => `${v}s`} />
                    <Tooltip
                      cursor={{ stroke: chartChrome.cursor }}
                      content={(p) => (
                        <ChartTooltip
                          active={p.active}
                          payload={p.payload}
                          label={p.label}
                          formatValue={(v) => formatDuration(v * 1000)}
                        />
                      )}
                    />
                    <Line
                      dataKey="mttr"
                      name="MTTR"
                      stroke={MTTR}
                      strokeWidth={marks.lineWidth}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                    <Line
                      dataKey="mttd"
                      name="MTTD"
                      stroke={MTTD}
                      strokeWidth={marks.lineWidth}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </ChartFrame>
            </Panel>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="By severity">
              {d.bySeverity.length ? (
                <BarList
                  label="Incidents by severity"
                  items={d.bySeverity.map((s) => ({
                    label: `${s.severity} · ${SEVERITY_LABEL[s.severity]}`,
                    value: s.count,
                    color: severityColors[s.severity],
                  }))}
                />
              ) : (
                <EmptyState glyph="—" title="No data." />
              )}
            </Panel>
            <Panel title="By category">
              {d.byCategory.length ? (
                <BarList
                  label="Incidents by category"
                  items={[...d.byCategory]
                    .sort((a, b) => b.count - a.count)
                    .map((c) => ({ label: humanize(c.category), value: c.count }))}
                />
              ) : (
                <EmptyState glyph="—" title="No data." />
              )}
            </Panel>
            <Panel title="Most affected services">
              {d.topServices.length ? (
                <BarList
                  label="Incidents by service"
                  items={d.topServices.map((s) => ({ label: s.applicationName, value: s.count }))}
                />
              ) : (
                <EmptyState glyph="—" title="No data." />
              )}
            </Panel>
          </div>
        </div>
      )}
    </QueryView>
  );
}

function ActionEffectiveness() {
  const q = useRecoveryAnalytics();
  return (
    <Panel title="Action effectiveness" eyebrow="Verified successes per recovery action">
      <QueryView
        query={q}
        skeleton={<Skeleton className="h-32" />}
        isEmpty={(d) => d.byAction.length === 0}
        empty={<EmptyState glyph="↺" title="No recovery actions have run yet." />}
      >
        {(d) => (
          <BarList
            label="Effectiveness by action"
            items={[...d.byAction]
              .sort((a, b) => b.effectiveness - a.effectiveness)
              .map((a) => ({
                label: a.actionId,
                value: a.effectiveness,
                color: 'var(--sage)',
                display: `${formatRatio(a.effectiveness)} · ${a.succeeded}/${a.succeeded + a.failed}`,
              }))}
          />
        )}
      </QueryView>
    </Panel>
  );
}

export default function AnalyticsPage() {
  const exportCsv = async () => {
    try {
      await downloadFile(API_ROUTES.incidents.export, 'incidents.csv');
    } catch (e) {
      toast.error(toApiError(e).message);
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title="Analytics"
        description="How fast Phoenix detects and recovers, which fixes work, and how often humans agree with the AI."
        actions={
          <Button onClick={() => void exportCsv()}>
            <Download aria-hidden /> Download CSV
          </Button>
        }
      />
      <Kpis />
      <IncidentCharts />
      <ActionEffectiveness />
    </div>
  );
}

import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Link } from 'react-router';
import type { LearningCurve } from '@phoenix/shared';
import { axisProps, categorical, chartChrome, gridProps, marks } from '@/design/chartTheme';
import { useLearningCurve } from '@/lib/api/hooks';
import { cn } from '@/lib/cn';
import { formatDateTime, formatDuration, formatRatio, humanize } from '@/lib/format';
import { ChartFrame, ChartTooltip, Legend } from '@/components/charts/chart-parts';
import { Label2xs } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { BackendBadge, MemoryLabelChip } from '@/components/ui/status';

const CONF = categorical[0];
const MTTR = categorical[1];

interface Row {
  occurrence: string;
  n: number;
  confidence: number | null;
  mttrS: number | null;
  mode: 'ON' | 'OFF';
}

/** Hollow dot = memory OFF, filled = memory ON. */
function ModeDot(props: { cx?: number; cy?: number; payload?: Row }) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined || !payload) return null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={marks.dotRadius + 1}
      stroke={CONF}
      strokeWidth={2}
      fill={payload.mode === 'ON' ? CONF : 'var(--surface)'}
    />
  );
}

export function LearningCurveView({ curve }: { curve: LearningCurve }) {
  const [selected, setSelected] = useState<number>(curve.points.length - 1);
  const rows: Row[] = useMemo(
    () =>
      curve.points.map((p, i) => ({
        occurrence: `#${i + 1}`,
        n: i + 1,
        confidence: p.confidence === null ? null : Math.round(p.confidence * 100),
        mttrS: p.mttrMs === null ? null : Math.round(p.mttrMs / 1000),
        mode: p.memoryMode,
      })),
    [curve.points],
  );
  const point = curve.points[selected] ?? curve.points[curve.points.length - 1];
  const first = curve.points[0];
  const last = curve.points[curve.points.length - 1];

  if (!curve.points.length) {
    return (
      <EmptyState
        glyph="↗"
        title="No repeat occurrences yet."
        description="When this failure happens again, Phoenix plots confidence and MTTR per occurrence here."
      />
    );
  }

  const summary = `Learning curve for ${curve.applicationName} ${humanize(curve.category)}: ${curve.points.length} occurrences. Confidence ${formatRatio(first?.confidence)} → ${formatRatio(last?.confidence)}, MTTR ${formatDuration(first?.mttrMs)} → ${formatDuration(last?.mttrMs)}.`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Fingerprint <span className="font-mono text-text">{curve.fingerprint.slice(0, 16)}</span> ·{' '}
        {curve.applicationName} · {humanize(curve.category)}. Phoenix learns through memory and
        feedback.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartFrame
          height={170}
          summary={summary}
          legend={
            <div className="flex flex-wrap items-center gap-3">
              <Legend items={[{ label: 'Confidence %', color: CONF }]} />
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full border-2"
                  style={{ borderColor: CONF, background: CONF }}
                />{' '}
                memory on
              </span>
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <span
                  aria-hidden
                  className="size-2.5 rounded-full border-2 bg-surface"
                  style={{ borderColor: CONF }}
                />{' '}
                memory off
              </span>
            </div>
          }
          table={{
            columns: ['Occurrence', 'Memory', 'Confidence', 'MTTR'],
            rows: rows.map((r) => [
              r.occurrence,
              r.mode,
              r.confidence === null ? '—' : `${r.confidence}%`,
              r.mttrS === null ? '—' : formatDuration(r.mttrS * 1000),
            ]),
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={rows}
              margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
              onClick={(s) =>
                typeof s?.activeTooltipIndex === 'number' && setSelected(s.activeTooltipIndex)
              }
            >
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="occurrence" {...axisProps} />
              <YAxis domain={[0, 100]} width={40} {...axisProps} />
              <Tooltip
                cursor={{ stroke: chartChrome.cursor }}
                content={(p) => (
                  <ChartTooltip
                    active={p.active}
                    payload={p.payload}
                    label={p.label}
                    formatValue={(v) => `${v}%`}
                  />
                )}
              />
              <Line
                dataKey="confidence"
                name="Confidence"
                stroke={CONF}
                strokeWidth={marks.lineWidth}
                dot={<ModeDot />}
                isAnimationActive={false}
                connectNulls
              />
            </LineChart>
          </ResponsiveContainer>
        </ChartFrame>
        <ChartFrame
          height={170}
          summary={`MTTR per occurrence: ${rows.map((r) => (r.mttrS === null ? 'n/a' : formatDuration(r.mttrS * 1000))).join(', ')}.`}
          legend={<Legend items={[{ label: 'MTTR (seconds)', color: MTTR }]} />}
          table={{
            columns: ['Occurrence', 'MTTR'],
            rows: rows.map((r) => [
              r.occurrence,
              r.mttrS === null ? '—' : formatDuration(r.mttrS * 1000),
            ]),
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows}
              margin={{ top: 8, right: 8, bottom: 0, left: -16 }}
              barGap={marks.barGap}
              onClick={(s) =>
                typeof s?.activeTooltipIndex === 'number' && setSelected(s.activeTooltipIndex)
              }
            >
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="occurrence" {...axisProps} />
              <YAxis width={40} {...axisProps} />
              <Tooltip
                cursor={{ fill: 'var(--surface-2)' }}
                content={(p) => (
                  <ChartTooltip
                    active={p.active}
                    payload={p.payload}
                    label={p.label}
                    formatValue={(v) => formatDuration(v * 1000)}
                  />
                )}
              />
              <Bar
                dataKey="mttrS"
                name="MTTR"
                radius={[...marks.barRadius]}
                maxBarSize={marks.maxBarSize}
                isAnimationActive={false}
              >
                {rows.map((r, i) => (
                  <Cell
                    key={r.n}
                    fill={MTTR}
                    fillOpacity={r.mode === 'ON' ? 1 : 0.45}
                    stroke={i === selected ? 'var(--text)' : undefined}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartFrame>
      </div>

      <div>
        <Label2xs>Memories used per decision</Label2xs>
        <div className="mt-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Occurrences">
          {curve.points.map((p, i) => (
            <button
              key={p.incidentId}
              type="button"
              role="tab"
              aria-selected={i === selected}
              onClick={() => setSelected(i)}
              className={cn(
                'rounded-xs border px-2 py-1 font-mono text-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                i === selected
                  ? 'border-text bg-surface-2 text-text'
                  : 'border-line text-muted hover:text-text',
              )}
            >
              #{i + 1} {p.incidentNumber} · {p.memoryMode}
            </button>
          ))}
        </div>
        {point ? (
          <div role="tabpanel" className="mt-3 rounded-sm border border-line bg-bg p-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <Link
                to={`/incidents/${point.incidentId}`}
                className="font-mono text-signal hover:underline"
              >
                {point.incidentNumber}
              </Link>
              <span className="font-mono text-xs text-muted">
                {formatDateTime(point.detectedAt)}
              </span>
              <span className="text-muted">
                confidence{' '}
                <span className="font-mono text-text">{formatRatio(point.confidence)}</span>
              </span>
              <span className="text-muted">
                MTTR <span className="font-mono text-text">{formatDuration(point.mttrMs)}</span>
              </span>
              {point.outcome ? (
                <span className="font-mono text-xs text-muted">{point.outcome}</span>
              ) : null}
            </div>
            {point.memoriesUsed.length ? (
              <ul className="mt-2 space-y-1.5">
                {point.memoriesUsed.map((m) => (
                  <li key={m.memoryId} className="flex items-start gap-2 text-sm">
                    <MemoryLabelChip label={m.label} />
                    {m.backend !== 'hindsight' ? <BackendBadge backend={m.backend} /> : null}
                    <span className="line-clamp-2 text-text">{m.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">
                {point.memoryMode === 'OFF'
                  ? 'Memory was off for this decision.'
                  : 'No memories were recalled for this decision.'}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function LearningCurvePanel({ incidentId }: { incidentId: string }) {
  const q = useLearningCurve(incidentId);
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        title="Could not load the learning curve."
        onRetry={() => void q.refetch()}
      />
    );
  return <LearningCurveView curve={q.data} />;
}

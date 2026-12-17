import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Metric } from '@phoenix/shared';
import { axisProps, chartChrome, gridProps, marks } from '@/design/chartTheme';
import { METRIC_META, formatMetric, type MetricKey } from '@/lib/metricMeta';
import { formatTime } from '@/lib/format';
import { ChartFrame, ChartTooltip } from './chart-parts';

/** One metric, one y-axis (DESIGN.md §8). Time on x. */
export function MetricChart({
  metrics,
  metric,
  height = 160,
  marker,
}: {
  metrics: readonly Metric[];
  metric: MetricKey;
  height?: number;
  /** Optional ISO time to annotate (e.g. failure start). */
  marker?: string | null;
}) {
  const meta = METRIC_META[metric];
  const data = useMemo(
    () =>
      metrics
        .filter((m) => m[metric] !== null)
        .map((m) => ({ t: new Date(m.timestamp).getTime(), v: m[metric] as number })),
    [metrics, metric],
  );
  const last = data[data.length - 1]?.v;
  const fmt = (v: number) => formatMetric(metric, v);
  const markerT = marker ? new Date(marker).getTime() : null;
  return (
    <ChartFrame
      height={height}
      summary={`${meta.label}: ${data.length} samples${last !== undefined ? `, latest ${fmt(last)}` : ''}.`}
      legend={
        <p className="flex items-baseline gap-2">
          <span className="text-xs text-muted">{meta.label}</span>
          <span className="font-mono text-sm text-text tabular-nums">
            {last !== undefined ? fmt(last) : '—'}
          </span>
        </p>
      }
      table={{
        columns: ['Time', meta.label],
        rows: data.slice(-60).map((d) => [formatTime(new Date(d.t).toISOString()), fmt(d.v)]),
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -12 }}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(t: number) => formatTime(new Date(t).toISOString()).slice(0, 5)}
            minTickGap={40}
            {...axisProps}
          />
          <YAxis
            width={44}
            {...axisProps}
            domain={meta.unit === '%' ? [0, 'auto'] : ['auto', 'auto']}
          />
          <Tooltip
            cursor={{ stroke: chartChrome.cursor }}
            content={(p) => (
              <ChartTooltip
                active={p.active}
                payload={p.payload}
                label={p.label}
                formatLabel={(l) => formatTime(new Date(Number(l)).toISOString())}
                formatValue={(v) => fmt(v)}
              />
            )}
          />
          {markerT ? (
            <ReferenceLine
              x={markerT}
              stroke="var(--ember)"
              strokeDasharray="3 3"
              label={{
                value: 'failure',
                fill: 'var(--muted)',
                fontSize: 10,
                position: 'insideTopRight',
              }}
            />
          ) : null}
          <Line
            type="monotone"
            dataKey="v"
            name={meta.label}
            stroke={meta.color}
            strokeWidth={marks.lineWidth}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

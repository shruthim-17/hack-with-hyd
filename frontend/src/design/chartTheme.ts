/**
 * Ember Console chart theme (Recharts). All colours are CSS variables defined in
 * tokens.css, so light/dark switch automatically. Never use raw hex in charts.
 *
 * Rules (DESIGN.md "Charts"):
 * - Categorical slots are assigned in fixed order to entities, never by rank, never cycled.
 * - Max 6 categorical series (3 for scatter); fold the rest into "Other".
 * - Status colours (sage/amber/crimson) are reserved for health/severity, not series.
 * - One y-axis per chart. 2px lines, thin bars with 4px rounded data ends.
 */

/** Validated categorical order (dataviz validator, both modes PASS). */
export const categorical = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
] as const;

export type CategoricalColor = (typeof categorical)[number];

/** Sequential single-hue ramp, low -> high magnitude (heatmaps). */
export const sequential = [
  'var(--chart-seq-1)',
  'var(--chart-seq-2)',
  'var(--chart-seq-3)',
  'var(--chart-seq-4)',
  'var(--chart-seq-5)',
] as const;

/** Reserved semantic colours for status/severity charts. Always pair with a label. */
export const statusColors = {
  healthy: 'var(--sage)',
  degraded: 'var(--amber)',
  warning: 'var(--amber)',
  critical: 'var(--crimson)',
  down: 'var(--crimson)',
  recovering: 'var(--gold)',
  incident: 'var(--ember)',
  live: 'var(--signal)',
  unknown: 'var(--muted)',
} as const;

export const severityColors = {
  P0: 'var(--crimson)',
  P1: 'var(--ember)',
  P2: 'var(--amber)',
  P3: 'var(--signal)',
  P4: 'var(--muted)',
} as const;

/** Fixed metric -> colour mapping so a metric keeps its colour across pages. */
export const metricColors = {
  cpu: 'var(--chart-1)',
  memory: 'var(--chart-2)',
  latency: 'var(--chart-3)',
  errorRate: 'var(--chart-5)',
  throughput: 'var(--chart-6)',
} as const;

export const chartChrome = {
  grid: 'var(--chart-grid)',
  axis: 'var(--chart-axis)',
  text: 'var(--muted)',
  textStrong: 'var(--text)',
  surface: 'var(--surface)',
  tooltipBg: 'var(--surface-2)',
  tooltipBorder: 'var(--line)',
  cursor: 'var(--line-strong)',
  fontFamily: 'var(--font-mono)',
  fontSize: 11,
} as const;

export const marks = {
  lineWidth: 2,
  sparklineWidth: 1.5,
  dotRadius: 4,
  activeDotRadius: 5,
  barRadius: [4, 4, 0, 0] as const,
  barGap: 2,
  maxBarSize: 28,
  areaOpacity: 0.16,
} as const;

/** Spread onto Recharts <XAxis>/<YAxis>. */
export const axisProps = {
  stroke: chartChrome.axis,
  tick: {
    fill: chartChrome.text,
    fontSize: chartChrome.fontSize,
    fontFamily: chartChrome.fontFamily,
  },
  tickLine: false,
  axisLine: false,
} as const;

/** Spread onto Recharts <CartesianGrid>. */
export const gridProps = {
  stroke: chartChrome.grid,
  strokeDasharray: '0',
  vertical: false,
} as const;

/** Colour for the folded "Other" bucket (series 7+). */
export const otherColor = 'var(--muted)' as const;

/**
 * Colour for an entity's stable slot (e.g. index in a sorted key list), never its rank.
 * Never cycles: slots past the palette return `otherColor`; fold those series into "Other".
 */
export function colorForIndex(index: number): CategoricalColor | typeof otherColor {
  if (!Number.isInteger(index) || index < 0) return otherColor;
  return categorical[index] ?? otherColor;
}

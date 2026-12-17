import { useState, type ReactNode } from 'react';
import { Table2, LineChart as LineIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

interface TooltipEntry {
  name?: unknown;
  value?: unknown;
  color?: string;
  dataKey?: unknown;
}

/** Tooltip: surface-2, hairline border, mono values in `text`. */
export function ChartTooltip({
  active,
  payload,
  label,
  formatValue = (v) => String(v),
  formatLabel = (l) => String(l),
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: unknown;
  formatValue?: (v: number, name: string) => string;
  formatLabel?: (l: unknown) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-sm border border-line bg-surface-2 px-2.5 py-2 shadow-md">
      <p className="mb-1 font-mono text-2xs text-muted">{formatLabel(label)}</p>
      <ul className="space-y-0.5">
        {payload.map((p) => (
          <li key={String(p.dataKey ?? p.name)} className="flex items-center gap-2 text-xs">
            <span aria-hidden className="size-2 rounded-full" style={{ background: p.color }} />
            <span className="text-muted">{String(p.name ?? '')}</span>
            <span className="ml-auto font-mono text-text tabular-nums">
              {typeof p.value === 'number'
                ? formatValue(p.value, String(p.name))
                : String(p.value ?? '—')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5 text-xs text-muted">
          <span
            aria-hidden
            className={cn('h-0.5 w-3.5', i.dashed && 'border-t-2 border-dashed bg-transparent')}
            style={i.dashed ? { borderColor: i.color } : { background: i.color }}
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Chart wrapper with an accessible summary and a table-view toggle (DESIGN.md §8: light mode
 * categorical slots need direct labels or a table).
 */
export function ChartFrame({
  summary,
  legend,
  table,
  children,
  height = 200,
}: {
  summary: string;
  legend?: ReactNode;
  table: { columns: string[]; rows: (string | number)[][] };
  children: ReactNode;
  height?: number;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">{legend}</div>
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="rounded-xs p-1 text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-pressed={asTable}
          aria-label={asTable ? 'Show chart' : 'Show data table'}
        >
          {asTable ? (
            <LineIcon className="size-4" aria-hidden />
          ) : (
            <Table2 className="size-4" aria-hidden />
          )}
        </button>
      </div>
      {asTable ? (
        <div className="max-h-64 overflow-auto rounded-sm border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-surface-2">
              <tr>
                {table.columns.map((c) => (
                  <th
                    key={c}
                    className="px-2 py-1.5 font-mono text-2xs uppercase tracking-[0.06em] text-muted"
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {r.map((cell, j) => (
                    <td key={j} className="px-2 py-1 font-mono tabular-nums text-text">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div role="img" aria-label={summary} style={{ height }}>
          {children}
        </div>
      )}
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  );
}

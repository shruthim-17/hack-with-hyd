import { categorical } from '@/design/chartTheme';

export interface BarListItem {
  label: string;
  value: number;
  /** Token colour (e.g. `var(--crimson)`); defaults to the first categorical slot. */
  color?: string;
  display?: string;
}

/** Directly-labelled horizontal bars (one series): accessible without a legend or tooltip. */
export function BarList({ items, label }: { items: readonly BarListItem[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2" aria-label={label}>
      {items.map((i) => (
        <li
          key={i.label}
          className="grid grid-cols-[minmax(6rem,10rem)_1fr_auto] items-center gap-3 text-sm"
        >
          <span className="truncate text-text" title={i.label}>
            {i.label}
          </span>
          <span className="h-2 overflow-hidden rounded-xs bg-surface-2" aria-hidden>
            <span
              className="block h-full rounded-xs"
              style={{ width: `${(i.value / max) * 100}%`, background: i.color ?? categorical[0] }}
            />
          </span>
          <span className="min-w-10 text-right font-mono tabular-nums text-text">
            {i.display ?? i.value}
          </span>
        </li>
      ))}
    </ul>
  );
}

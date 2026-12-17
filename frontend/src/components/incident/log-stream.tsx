import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownToLine, Link2, TriangleAlert } from 'lucide-react';
import type { AppLog, LogLevel } from '@phoenix/shared';
import { cn } from '@/lib/cn';
import { formatTime } from '@/lib/format';
import { EmptyState } from '@/components/ui/states';

const LEVEL_CLS: Record<LogLevel, string> = {
  debug: 'text-muted',
  info: 'text-signal',
  warn: 'text-amber',
  error: 'text-crimson',
  fatal: 'text-crimson',
};

const ROW = 22;

/**
 * Terminal-style virtualised log list. Lines cited as evidence (`log:<id>`) are highlighted with an
 * ember bar; suspicious lines (possible prompt injection) get an "Untrusted" chip. Auto-scroll pauses
 * on hover with a "Jump to live" button.
 */
export function LogStream({
  logs,
  citedRefs = [],
  focusRef,
  height = 320,
}: {
  logs: readonly AppLog[];
  citedRefs?: readonly string[];
  /** Scroll to and flash this evidence ref (`log:<id>`). */
  focusRef?: string | null;
  height?: number;
}) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const cited = useMemo(
    () => new Set(citedRefs.filter((r) => r.startsWith('log:')).map((r) => r.slice(4))),
    [citedRefs],
  );
  const rows = useMemo(
    () => [...logs].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    [logs],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's API is intentionally used.
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW,
    overscan: 12,
  });

  useEffect(() => {
    if (!paused && rows.length && !focusRef) virt.scrollToIndex(rows.length - 1, { align: 'end' });
  }, [rows.length, paused, focusRef, virt]);

  useEffect(() => {
    if (!focusRef?.startsWith('log:')) return;
    const idx = rows.findIndex((r) => r.id === focusRef.slice(4));
    if (idx >= 0) virt.scrollToIndex(idx, { align: 'center' });
  }, [focusRef, rows, virt]);

  if (!rows.length) {
    return (
      <EmptyState
        glyph="›_"
        title="No log lines in this window."
        description="Logs appear here as the monitored app reports them."
      />
    );
  }

  return (
    <div
      className="relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div
        ref={parentRef}
        role="log"
        aria-label="Application logs"
        tabIndex={0}
        className="overflow-auto rounded-sm border border-line bg-bg font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ height }}
      >
        <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
          {virt.getVirtualItems().map((vi) => {
            const l = rows[vi.index]!;
            const isCited = cited.has(l.id);
            const isFocus = focusRef === `log:${l.id}`;
            return (
              <div
                key={l.id}
                data-cited={isCited || undefined}
                className={cn(
                  'absolute left-0 flex w-full items-center gap-3 whitespace-nowrap px-2',
                  isCited && 'bg-ember-soft shadow-[inset_2px_0_0_var(--ember)]',
                  isFocus && 'outline outline-1 outline-ember',
                )}
                style={{ height: ROW, transform: `translateY(${vi.start}px)` }}
              >
                <span className="w-[62px] shrink-0 text-muted tabular-nums">
                  {formatTime(l.timestamp)}
                </span>
                <span className={cn('w-10 shrink-0 uppercase', LEVEL_CLS[l.level])}>{l.level}</span>
                <span className="w-28 shrink-0 truncate text-muted">{l.service}</span>
                <span className="min-w-0 flex-1 truncate text-text" title={l.message}>
                  {l.message}
                </span>
                {l.suspicious ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-amber bg-amber-soft px-1 text-2xs text-text">
                    <TriangleAlert className="size-3 text-amber" aria-hidden /> Untrusted
                  </span>
                ) : null}
                {isCited ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-xs border border-ember px-1 text-2xs text-text">
                    <Link2 className="size-3 text-ember" aria-hidden /> evidence
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      {paused ? (
        <button
          type="button"
          onClick={() => {
            setPaused(false);
            virt.scrollToIndex(rows.length - 1, { align: 'end' });
          }}
          className="absolute bottom-2 right-3 inline-flex items-center gap-1 rounded-sm border border-line-strong bg-surface px-2 py-1 text-xs text-text shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowDownToLine className="size-3.5" aria-hidden /> Jump to live
        </button>
      ) : null}
    </div>
  );
}

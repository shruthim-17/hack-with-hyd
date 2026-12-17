import type { ReactNode } from 'react';
import { usePublicStats } from '@/lib/api/hooks';
import { formatNumber } from '@/lib/format';
import { CountUp } from '@/components/ui/count-up';
import { Label2xs } from '@/components/ui/panel';
import { DeccanLattice, PhoenixMark } from '@/components/shell/phoenix-mark';

function PublicStats() {
  const q = usePublicStats();
  if (!q.data) {
    return (
      <p className="font-mono text-xs text-muted">
        {q.isError ? 'Live stats unavailable' : 'Loading live stats…'}
      </p>
    );
  }
  return (
    <dl className="flex gap-10" aria-live="polite">
      <div>
        <dt>
          <Label2xs>Systems watched</Label2xs>
        </dt>
        <dd className="font-display text-3xl font-semibold tabular-nums tracking-[-0.03em] text-text">
          <CountUp value={q.data.systemsWatched} format={(n) => formatNumber(Math.round(n))} />
        </dd>
      </div>
      <div>
        <dt>
          <Label2xs>Incidents resolved</Label2xs>
        </dt>
        <dd className="font-display text-3xl font-semibold tabular-nums tracking-[-0.03em] text-text">
          <CountUp value={q.data.incidentsResolved} format={(n) => formatNumber(Math.round(n))} />
        </dd>
      </div>
    </dl>
  );
}

/** Split layout: brand + live stats on the lattice, form on the right. */
export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12">
        <DeccanLattice />
        <div className="relative flex items-center gap-3">
          <PhoenixMark size={36} />
          <span className="font-display text-lg font-semibold tracking-[-0.03em] text-text">
            Phoenix AI
          </span>
        </div>
        <div className="relative max-w-[30rem] space-y-5">
          <PhoenixMark size={96} />
          <p className="font-display text-3xl font-semibold leading-tight tracking-[-0.03em] text-text">
            Rise from failure.
          </p>
          <p className="max-w-[44ch] text-md text-muted">
            Phoenix watches your services, finds the root cause with cited evidence, proposes a safe
            fix and only calls it resolved after verification. It remembers every incident, so the
            next one is faster.
          </p>
        </div>
        <div className="relative">
          <PublicStats />
        </div>
      </aside>
      <main className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <PhoenixMark size={32} />
            <span className="font-display text-lg font-semibold tracking-[-0.03em] text-text">
              Phoenix AI
            </span>
          </div>
          <h1 className="font-display text-xl font-semibold tracking-[-0.03em] text-text">
            {title}
          </h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

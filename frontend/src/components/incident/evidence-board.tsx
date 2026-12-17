import { CircleCheck, Link2 } from 'lucide-react';
import type { InvestigationOutput } from '@phoenix/shared';
import { formatRatio } from '@/lib/format';
import { EmptyState } from '@/components/ui/states';
import { Label2xs } from '@/components/ui/panel';

/** Facts: solid border + cited refs. Hypotheses: dashed border + likelihood bar. */
export function EvidenceBoard({
  output,
  onCite,
}: {
  output: Pick<InvestigationOutput, 'facts' | 'hypotheses'>;
  /** Called with an evidence ref like `log:66f…` (Log Stream highlights it). */
  onCite?: (ref: string) => void;
}) {
  if (!output.facts.length && !output.hypotheses.length) {
    return (
      <EmptyState
        glyph="∅"
        title="No evidence recorded."
        description="The investigation produced no cited facts or hypotheses."
      />
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <Label2xs>Facts · cited</Label2xs>
        <ul className="mt-2 space-y-2">
          {output.facts.map((f, i) => (
            <li key={i} className="rounded-sm border border-line-strong bg-bg p-3">
              <p className="flex gap-2 text-sm text-text">
                <CircleCheck
                  className="mt-0.5 size-4 shrink-0 text-sage"
                  aria-label="Verified fact"
                />
                <span>{f.text}</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 pl-6">
                {f.evidenceRefs.map((ref) => (
                  <button
                    key={ref}
                    type="button"
                    onClick={() => onCite?.(ref)}
                    className="inline-flex items-center gap-1 rounded-xs border border-line px-1.5 py-0.5 font-mono text-2xs text-signal hover:bg-signal-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Show evidence ${ref}`}
                  >
                    <Link2 className="size-3" aria-hidden />
                    {ref.length > 22 ? `${ref.slice(0, 22)}…` : ref}
                  </button>
                ))}
              </div>
            </li>
          ))}
          {!output.facts.length ? <li className="text-sm text-muted">No cited facts.</li> : null}
        </ul>
      </div>
      <div>
        <Label2xs>Hypotheses · unverified</Label2xs>
        <ul className="mt-2 space-y-2">
          {[...output.hypotheses]
            .sort((a, b) => b.likelihood - a.likelihood)
            .map((h, i) => (
              <li key={i} className="rounded-sm border border-dashed border-line-strong p-3">
                <p className="text-sm text-text">{h.text}</p>
                <div className="mt-2 flex items-center gap-2">
                  <div className="h-1 flex-1 overflow-hidden rounded-xs bg-surface-2" aria-hidden>
                    <div
                      className="h-full bg-gold"
                      style={{ width: `${Math.round(h.likelihood * 100)}%` }}
                    />
                  </div>
                  <span className="font-mono text-2xs tabular-nums text-muted">
                    {formatRatio(h.likelihood)} likely
                  </span>
                </div>
              </li>
            ))}
          {!output.hypotheses.length ? (
            <li className="text-sm text-muted">No open hypotheses.</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}

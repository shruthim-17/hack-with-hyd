import { Link } from 'react-router';
import type { MemoryMatch } from '@phoenix/shared';
import { formatDateTime, formatRatio, humanize } from '@/lib/format';
import { outcomeWord } from '@/lib/incident';
import { BackendBadge, MemoryLabelChip } from '@/components/ui/status';
import { EmptyState } from '@/components/ui/states';

type MatchLike = Pick<MemoryMatch, 'memoryId' | 'text' | 'label' | 'backend'> &
  Partial<MemoryMatch>;

/** Recalled memories, labelled by outcome (labels come from Hindsight metadata, not text). */
export function MemoryMatchList({
  matches,
  emptyText = 'No similar incidents recalled.',
}: {
  matches: readonly MatchLike[];
  emptyText?: string;
}) {
  if (!matches.length)
    return (
      <EmptyState
        glyph="◌"
        title={emptyText}
        description="Phoenix will remember this incident once it is resolved or escalated."
      />
    );
  return (
    <ul className="space-y-2">
      {matches.map((m) => (
        <li key={m.memoryId} className="rounded-sm border border-line bg-bg p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <MemoryLabelChip label={m.label} />
            <span className="font-mono text-2xs text-muted">
              outcome {outcomeWord({ outcome: m.outcome ?? null, label: m.label })}
            </span>
            {m.backend !== 'hindsight' ? <BackendBadge backend={m.backend} /> : null}
            {m.actionId ? (
              <span className="font-mono text-2xs text-muted">{humanize(m.actionId)}</span>
            ) : null}
            {m.recommendable ? (
              <span className="font-mono text-2xs text-sage">· recommendable</span>
            ) : null}
            <span className="ml-auto flex items-center gap-2 font-mono text-2xs text-muted">
              {m.similarity !== null && m.similarity !== undefined ? (
                <span>sim {formatRatio(m.similarity)}</span>
              ) : null}
              {m.incidentNumber && m.incidentId ? (
                <Link
                  to={`/incidents/${m.incidentId}`}
                  className="text-signal hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {m.incidentNumber}
                </Link>
              ) : m.incidentNumber ? (
                <span>{m.incidentNumber}</span>
              ) : null}
              {m.occurredAt ? <span>{formatDateTime(m.occurredAt)}</span> : null}
            </span>
          </div>
          <p className="mt-2 line-clamp-4 whitespace-pre-line text-sm text-text">{m.text}</p>
        </li>
      ))}
    </ul>
  );
}

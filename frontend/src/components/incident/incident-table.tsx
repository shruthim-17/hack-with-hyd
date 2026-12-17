import { useNavigate } from 'react-router';
import type { Incident } from '@phoenix/shared';
import { cn } from '@/lib/cn';
import { formatDateTime, formatRelative } from '@/lib/format';
import { IncidentStatusChip, SeverityChip } from '@/components/ui/status';

/** Dense incident table. Rows are keyboard reachable (Enter opens). */
export function IncidentTable({
  incidents,
  compact = false,
}: {
  incidents: readonly Incident[];
  compact?: boolean;
}) {
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-line">
            {[
              'ID',
              'Title',
              'Application',
              'Severity',
              'Status',
              'Detected',
              ...(compact ? [] : ['Assignee']),
            ].map((h) => (
              <th
                key={h}
                scope="col"
                className="px-3 py-2 font-mono text-2xs font-normal uppercase tracking-[0.08em] text-muted"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {incidents.map((i) => {
            const open = i.status !== 'RESOLVED' && i.status !== 'CLOSED';
            return (
              <tr
                key={i.id}
                tabIndex={0}
                onClick={() => navigate(`/incidents/${i.id}`)}
                onKeyDown={(e) => e.key === 'Enter' && navigate(`/incidents/${i.id}`)}
                className={cn(
                  'cursor-pointer border-b border-line transition-colors duration-150 last:border-0 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  open && 'shadow-[inset_2px_0_0_var(--ember)]',
                )}
                aria-label={`${i.number} ${i.title}`}
              >
                <td className="px-3 py-2 font-mono text-xs text-muted">{i.number}</td>
                <td className="max-w-[360px] truncate px-3 py-2 text-text">{i.title}</td>
                <td className="px-3 py-2 text-muted">{i.applicationName}</td>
                <td className="px-3 py-2">
                  <SeverityChip severity={i.severity} withLabel={!compact} />
                </td>
                <td className="px-3 py-2">
                  <IncidentStatusChip status={i.status} />
                </td>
                <td
                  className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted"
                  title={formatDateTime(i.detectedAt)}
                >
                  {formatRelative(i.detectedAt)}
                </td>
                {!compact ? (
                  <td className="px-3 py-2 text-muted">{i.assignee?.name ?? '—'}</td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

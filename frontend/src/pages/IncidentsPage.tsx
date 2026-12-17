import { useDeferredValue, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { toast } from 'sonner';
import {
  API_ROUTES,
  INCIDENT_STATUSES,
  SEVERITIES,
  SEVERITY_LABEL,
  type IncidentStatus,
  type Severity,
} from '@phoenix/shared';
import { toApiError } from '@/lib/api/client';
import { downloadFile, type IncidentListParams } from '@/lib/api/endpoints';
import { useApplications, useIncidents } from '@/lib/api/hooks';
import { humanize } from '@/lib/format';
import { IncidentTable } from '@/components/incident/incident-table';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { PageHeader, Panel } from '@/components/ui/panel';
import { SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, QueryView } from '@/components/ui/states';
import { cn } from '@/lib/cn';

const LIMIT = 20;

/** Saved views: quick presets stored in the URL. */
const VIEWS: { label: string; params: Record<string, string> }[] = [
  { label: 'All', params: {} },
  { label: 'Awaiting approval', params: { status: 'AWAITING_APPROVAL' } },
  { label: 'Escalated', params: { status: 'ESCALATED' } },
  { label: 'Resolved', params: { status: 'RESOLVED' } },
  { label: 'P0 critical', params: { severity: 'P0' } },
];

export default function IncidentsPage() {
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? '') as IncidentStatus | '';
  const severity = (params.get('severity') ?? '') as Severity | '';
  const applicationId = params.get('app') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDeferredValue(search.trim());
  const apps = useApplications();

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if ((params.get('q') ?? '') === q) return;
    const next = new URLSearchParams(params);
    if (q) next.set('q', q);
    else next.delete('q');
    next.delete('page');
    setParams(next, { replace: true });
  }, [q, params, setParams]);

  const query: IncidentListParams = {
    page,
    limit: LIMIT,
    status: status || undefined,
    severity: severity || undefined,
    applicationId: applicationId || undefined,
    q: q.length >= 2 ? q : undefined,
  };
  const list = useIncidents(query);
  const filtered = Boolean(status || severity || applicationId || q);

  const exportCsv = async () => {
    try {
      await downloadFile(API_ROUTES.incidents.export, 'incidents.csv');
    } catch (e) {
      toast.error(toApiError(e).message);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Incidents"
        description="Every failure Phoenix detected, live. Open one to see its Flight Path, evidence and recovery."
        actions={
          <Button onClick={() => void exportCsv()}>
            <Download aria-hidden /> Export CSV
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Saved views">
        {VIEWS.map((v) => {
          const active =
            (v.params.status ?? '') === status &&
            (v.params.severity ?? '') === severity &&
            !applicationId &&
            !q;
          return (
            <button
              key={v.label}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setSearch('');
                setParams(new URLSearchParams(v.params), { replace: true });
              }}
              className={cn(
                'h-8 rounded-sm border px-3 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-text bg-surface-2 text-text'
                  : 'border-line text-muted hover:text-text',
              )}
            >
              {v.label}
            </button>
          );
        })}
      </div>
      <Panel padded={false}>
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search">
            {(p) => (
              <Input
                {...p}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Title or INC-0001"
              />
            )}
          </Field>
          <Field label="Status">
            {(p) => (
              <Select {...p} value={status} onChange={(e) => update({ status: e.target.value })}>
                <option value="">Any status</option>
                {INCIDENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanize(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Severity">
            {(p) => (
              <Select
                {...p}
                value={severity}
                onChange={(e) => update({ severity: e.target.value })}
              >
                <option value="">Any severity</option>
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {s} · {SEVERITY_LABEL[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Application">
            {(p) => (
              <Select
                {...p}
                value={applicationId}
                onChange={(e) => update({ app: e.target.value })}
              >
                <option value="">All applications</option>
                {(apps.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <QueryView
          query={list}
          skeleton={
            <div className="p-4">
              <SkeletonRows rows={8} />
            </div>
          }
          errorTitle="Could not load incidents."
          isEmpty={(d) => d.items.length === 0}
          empty={
            filtered ? (
              <EmptyState
                glyph="∅"
                title="No incidents match these filters."
                action={
                  <Button
                    onClick={() => {
                      setSearch('');
                      setParams(new URLSearchParams(), { replace: true });
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                glyph="◇"
                title="No incidents. Phoenix is watching."
                description="Run a simulation from Live monitoring or Stage mode to see one."
              />
            )
          }
        >
          {(d) => (
            <>
              <IncidentTable incidents={d.items} />
              <nav
                className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5"
                aria-label="Pagination"
              >
                <p className="font-mono text-2xs text-muted">
                  {d.total} incident{d.total === 1 ? '' : 's'} · page {d.page} of {d.totalPages}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    disabled={d.page <= 1}
                    onClick={() => update({ page: String(d.page - 1) })}
                    aria-label="Previous page"
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={d.page >= d.totalPages}
                    onClick={() => update({ page: String(d.page + 1) })}
                    aria-label="Next page"
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </div>
              </nav>
            </>
          )}
        </QueryView>
      </Panel>
    </div>
  );
}

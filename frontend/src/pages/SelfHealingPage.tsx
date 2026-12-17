import { Link } from 'react-router';
import { CircleCheck, Link2, OctagonX, ShieldCheck } from 'lucide-react';
import type { ActionDefinition, SystemConfig } from '@phoenix/shared';
import { useCan } from '@/app/authContext';
import {
  useApprovals,
  useAuditVerify,
  useConfig,
  useHealingActions,
  useHealingHistory,
  useRecoveryAnalytics,
} from '@/lib/api/hooks';
import { formatDateTime, formatDuration, formatRatio, humanize } from '@/lib/format';
import { KpiTile } from '@/components/charts/kpi-tile';
import { ApprovalCard } from '@/components/incident/approval';
import { RecoveryHistoryList } from '@/components/incident/recovery-status';
import { PageHeader, Panel } from '@/components/ui/panel';
import { Skeleton, SkeletonGrid, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, QueryView } from '@/components/ui/states';
import { Chip, RiskChip } from '@/components/ui/status';

function Stats() {
  const q = useRecoveryAnalytics();
  if (q.isPending) return <SkeletonGrid count={4} />;
  if (q.isError)
    return (
      <Panel>
        <ErrorState
          error={q.error}
          title="Could not load recovery stats."
          onRetry={() => void q.refetch()}
        />
      </Panel>
    );
  const d = q.data;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiTile label="Recovery attempts" value={d.total} />
      <KpiTile label="Verified recoveries" value={d.succeeded} sparkColor="var(--sage)" />
      <KpiTile label="Failed verification" value={d.failed} />
      <KpiTile
        label="Success rate"
        display={formatRatio(d.successRate)}
        hint="Resolved only after independent verification"
      />
    </div>
  );
}

function AuditChain() {
  const can = useCan('audit:read');
  const q = useAuditVerify();
  if (!can) return <p className="text-sm text-muted">Your role cannot read the audit log.</p>;
  return (
    <QueryView
      query={q}
      skeleton={<Skeleton className="h-16" />}
      errorTitle="Could not verify the audit chain."
    >
      {(v) => (
        <div className="space-y-2">
          <Chip tone={v.intact ? 'sage' : 'crimson'} icon={v.intact ? CircleCheck : OctagonX}>
            {v.intact ? 'Chain intact' : `Broken at #${v.firstBrokenSeq}`}
          </Chip>
          <p className="text-sm text-muted">
            {v.checked} entries checked. Each entry hashes the one before it, so any edit breaks the
            chain.
          </p>
          {v.headHash ? (
            <p className="flex items-center gap-1.5 font-mono text-2xs text-muted">
              <Link2 className="size-3" aria-hidden /> head {v.headHash.slice(0, 24)}…
            </p>
          ) : null}
        </div>
      )}
    </QueryView>
  );
}

function PolicyTable({
  actions,
  config,
}: {
  actions: readonly ActionDefinition[];
  config: SystemConfig | undefined;
}) {
  const disabled = new Set(config?.safety.disabledActions ?? []);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">Registered recovery actions and their safety policy</caption>
        <thead>
          <tr className="border-b border-line">
            {['Action', 'Risk', 'Mode', 'Min role', 'Timeout', 'Max attempts', 'Verified by'].map(
              (h) => (
                <th
                  key={h}
                  scope="col"
                  className="px-3 py-2 font-mono text-2xs font-normal uppercase tracking-[0.08em] text-muted"
                >
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {actions.map((a) => {
            const mode = config?.safety.actionModes[a.id] ?? a.mode;
            return (
              <tr key={a.id} className="border-b border-line last:border-0">
                <th scope="row" className="px-3 py-2 font-normal">
                  <span className="block font-mono text-xs text-text">{a.id}</span>
                  <span className="block text-xs text-muted">{a.description}</span>
                </th>
                <td className="px-3 py-2">
                  <RiskChip risk={a.riskLevel} />
                </td>
                <td className="px-3 py-2">
                  {disabled.has(a.id) ? (
                    <Chip tone="crimson">Disabled</Chip>
                  ) : (
                    <Chip
                      tone={
                        mode === 'AUTOMATIC'
                          ? 'sage'
                          : mode === 'HUMAN_APPROVAL'
                            ? 'amber'
                            : 'muted'
                      }
                    >
                      {humanize(mode)}
                    </Chip>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-muted">{a.requiredRole}</td>
                <td className="px-3 py-2 font-mono text-xs tabular-nums text-muted">
                  {formatDuration(a.timeoutMs)}
                </td>
                <td className="px-3 py-2 font-mono text-xs tabular-nums text-muted">
                  {a.maxAttemptsPerIncident}
                </td>
                <td className="max-w-64 px-3 py-2 text-xs text-muted">{a.verificationCriteria}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function SelfHealingPage() {
  const pending = useApprovals({ status: 'PENDING' });
  const decided = useApprovals({});
  const history = useHealingHistory({});
  const actions = useHealingActions();
  const config = useConfig();

  return (
    <div className="space-y-4">
      <PageHeader
        title="Self-healing"
        description="The AI only recommends. The backend policy decides what may run, a human approves risky actions, and nothing counts as fixed until verification passes."
      />
      <Stats />
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel
          title="Pending approvals"
          className="xl:col-span-2"
          actions={
            pending.data?.length ? (
              <Chip tone="amber">
                {pending.data.filter((a) => a.status === 'PENDING').length} waiting
              </Chip>
            ) : null
          }
        >
          <QueryView
            query={pending}
            skeleton={<SkeletonRows rows={3} />}
            errorTitle="Could not load approvals."
            isEmpty={(d) => !d.some((a) => a.status === 'PENDING')}
            empty={
              <EmptyState
                glyph="✓"
                title="Nothing is waiting for approval."
                description="High-risk actions land here with the evidence and what memory says."
              />
            }
          >
            {(d) => (
              <div className="space-y-3">
                {d
                  .filter((a) => a.status === 'PENDING')
                  .map((a) => (
                    <div key={a.id}>
                      <Link
                        to={`/incidents/${a.incidentId}`}
                        className="mb-1 inline-block font-mono text-xs text-signal hover:underline"
                      >
                        {a.incidentNumber}
                      </Link>
                      <ApprovalCard approval={a} />
                    </div>
                  ))}
              </div>
            )}
          </QueryView>
        </Panel>
        <Panel
          title="Audit chain"
          eyebrow="Tamper-evident log"
          actions={<ShieldCheck className="size-4 text-muted" aria-hidden />}
        >
          <AuditChain />
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Recovery history" className="xl:col-span-2">
          <QueryView
            query={history}
            skeleton={<SkeletonRows rows={5} />}
            errorTitle="Could not load recovery history."
          >
            {(items) => <RecoveryHistoryList items={items} linkIncidents />}
          </QueryView>
        </Panel>
        <Panel title="Approval decisions">
          <QueryView
            query={decided}
            skeleton={<SkeletonRows rows={4} />}
            isEmpty={(d) => !d.some((a) => a.status !== 'PENDING')}
            empty={<EmptyState glyph="—" title="No decisions yet." />}
          >
            {(d) => (
              <ul className="divide-y divide-line">
                {d
                  .filter((a) => a.status !== 'PENDING')
                  .slice(0, 12)
                  .map((a) => (
                    <li key={a.id} className="py-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/incidents/${a.incidentId}`}
                          className="font-mono text-xs text-signal hover:underline"
                        >
                          {a.incidentNumber}
                        </Link>
                        <span className="font-mono text-xs text-text">{a.actionId}</span>
                        <Chip
                          tone={
                            a.status === 'APPROVED'
                              ? 'sage'
                              : a.status === 'REJECTED'
                                ? 'crimson'
                                : 'muted'
                          }
                        >
                          {humanize(a.status)}
                        </Chip>
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {a.decidedBy ? `by ${a.decidedBy}` : 'no decision'} ·{' '}
                        {formatDateTime(a.decidedAt ?? a.expiresAt)}
                        {a.decisionReason ? ` · ${a.decisionReason}` : ''}
                      </p>
                    </li>
                  ))}
              </ul>
            )}
          </QueryView>
        </Panel>
      </div>
      <Panel
        title="Safety policy"
        eyebrow="Enforced on the server for every action"
        padded={false}
        actions={
          config.data ? (
            <Chip tone={config.data.safety.allowAutomaticInProd ? 'amber' : 'sage'}>
              {config.data.safety.allowAutomaticInProd
                ? 'Automatic allowed in prod'
                : 'No automatic actions in prod'}
            </Chip>
          ) : null
        }
      >
        <QueryView
          query={actions}
          skeleton={
            <div className="p-4">
              <SkeletonRows rows={5} />
            </div>
          }
          isEmpty={(d) => d.length === 0}
          empty={<EmptyState title="No recovery actions are registered." />}
        >
          {(d) => <PolicyTable actions={d} config={config.data} />}
        </QueryView>
      </Panel>
    </div>
  );
}

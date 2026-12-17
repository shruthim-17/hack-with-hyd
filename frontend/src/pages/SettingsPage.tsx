import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Tabs } from 'radix-ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleCheck, KeyRound, Lock, OctagonX, ShieldCheck, TriangleAlert } from 'lucide-react';
import {
  ROLES,
  SECRET_NAMES,
  detectionRulesSchema,
  putSecretSchema,
  rotateKeySchema,
  type DetectionRules,
  type Role,
  type SecretName,
  type SystemConfig,
} from '@phoenix/shared';
import { useAuth, useCan } from '@/app/authContext';
import { toApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import {
  useAiStatus,
  useAuditVerify,
  useConfig,
  useSecurityStatus,
  useUsers,
} from '@/lib/api/hooks';
import { qk } from '@/lib/api/queryKeys';
import { cn } from '@/lib/cn';
import { formatDateTime, formatNumber, humanize } from '@/lib/format';
import { KpiTile } from '@/components/charts/kpi-tile';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Label2xs, PageHeader, Panel } from '@/components/ui/panel';
import { SkeletonGrid, SkeletonRows } from '@/components/ui/skeleton';
import { EmptyState, QueryView } from '@/components/ui/states';
import { BackendBadge, Chip } from '@/components/ui/status';

const TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'detection', label: 'Thresholds' },
  { id: 'policy', label: 'Recovery policy' },
  { id: 'ai', label: 'AI provider' },
  { id: 'security', label: 'Security center' },
  { id: 'users', label: 'Users' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const RULE_FIELDS: { key: keyof DetectionRules; label: string; hint: string }[] = [
  {
    key: 'errorRatePct',
    label: 'Error rate (%)',
    hint: 'Breach when the error rate exceeds this.',
  },
  { key: 'latencyMs', label: 'Latency (ms)', hint: 'Breach when response time exceeds this.' },
  { key: 'cpuPct', label: 'CPU (%)', hint: '' },
  { key: 'memoryPct', label: 'Memory (%)', hint: '' },
  {
    key: 'repeatedExceptions',
    label: 'Repeated exceptions',
    hint: 'Same error signature within the window.',
  },
  { key: 'exceptionWindowMs', label: 'Exception window (ms)', hint: '' },
  {
    key: 'breachesK',
    label: 'Breaches (K)',
    hint: 'K breaches out of the last N samples opens an incident.',
  },
  { key: 'windowN', label: 'Window (N samples)', hint: '' },
  {
    key: 'cooldownMs',
    label: 'Cooldown (ms)',
    hint: 'Suppress duplicates of the same fingerprint.',
  },
];

function useUpdateConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.config.update,
    onSuccess: (cfg) => {
      qc.setQueryData(qk.config, cfg);
      toast.success('Settings saved.');
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
}

function Profile() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <Panel title="Profile">
      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt>
            <Label2xs>Name</Label2xs>
          </dt>
          <dd className="mt-1 text-text">{user.name}</dd>
        </div>
        <div>
          <dt>
            <Label2xs>Email</Label2xs>
          </dt>
          <dd className="mt-1 font-mono text-sm text-text">{user.email}</dd>
        </div>
        <div>
          <dt>
            <Label2xs>Role</Label2xs>
          </dt>
          <dd className="mt-1">
            <Chip tone="signal">{user.role}</Chip>
          </dd>
        </div>
      </dl>
      <p className="mt-4 text-sm text-muted">
        Application connections are managed in{' '}
        <Link to="/monitoring" className="text-signal hover:underline">
          Live monitoring
        </Link>
        .
      </p>
    </Panel>
  );
}

function DetectionForm({ config }: { config: SystemConfig }) {
  const can = useCan('config:manage');
  const update = useUpdateConfig();
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(RULE_FIELDS.map((f) => [f.key, String(config.detection[f.key])])),
  );
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = detectionRulesSchema.safeParse(
      Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)])),
    );
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join(' · '));
      return;
    }
    setError(null);
    update.mutate({ detection: parsed.data });
  };
  return (
    <Panel title="Monitoring thresholds" eyebrow="Detection rules">
      <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={!can} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <legend className="sr-only">Detection rules</legend>
          {RULE_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint || undefined}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  inputMode="decimal"
                  value={draft[f.key] ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                />
              )}
            </Field>
          ))}
        </fieldset>
        {error ? (
          <p role="alert" className="text-sm text-crimson">
            {error}
          </p>
        ) : null}
        {can ? (
          <Button type="submit" variant="primary" size="md" loading={update.isPending}>
            Save thresholds
          </Button>
        ) : (
          <p className="text-sm text-muted">Only admins can change thresholds.</p>
        )}
      </form>
    </Panel>
  );
}

function PolicyForm({ config }: { config: SystemConfig }) {
  const can = useCan('config:manage');
  const update = useUpdateConfig();
  const s = config.safety;
  const n = config.notifications;
  return (
    <div className="space-y-4">
      <Panel title="Recovery permissions" eyebrow="Safety policy">
        <div className="space-y-3">
          <label className="flex items-center gap-3 text-sm text-text">
            <input
              type="checkbox"
              className="size-4 accent-[var(--ember)]"
              checked={s.allowAutomaticInProd}
              disabled={!can || update.isPending}
              onChange={(e) =>
                update.mutate({ safety: { allowAutomaticInProd: e.target.checked } })
              }
            />
            Allow automatic (no approval) actions in production
          </label>
          <p className="text-sm text-muted">
            {s.disabledActions.length
              ? `Disabled actions: ${s.disabledActions.join(', ')}.`
              : 'No actions are disabled.'}{' '}
            Per-action modes and risk levels are listed in{' '}
            <Link to="/self-healing" className="text-signal hover:underline">
              Self-healing
            </Link>
            .
          </p>
          {!can ? (
            <p className="text-xs text-muted">Only admins can change the safety policy.</p>
          ) : null}
        </div>
      </Panel>
      <Panel title="Notifications">
        <div className="space-y-3">
          {(['emailEnabled', 'webhookEnabled'] as const).map((k) => (
            <label key={k} className="flex items-center gap-3 text-sm text-text">
              <input
                type="checkbox"
                className="size-4 accent-[var(--ember)]"
                checked={n[k]}
                disabled={!can || update.isPending}
                onChange={(e) => update.mutate({ notifications: { [k]: e.target.checked } })}
              />
              {k === 'emailEnabled' ? 'Email notifications' : 'Webhook notifications'}
            </label>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function AiProvider() {
  const q = useAiStatus();
  return (
    <Panel title="AI provider" eyebrow="Keys are stored encrypted and only shown masked">
      <QueryView query={q} skeleton={<SkeletonRows rows={3} />}>
        {(s) => (
          <div className="space-y-3">
            <dl className="grid gap-4 sm:grid-cols-3">
              <div>
                <dt>
                  <Label2xs>Provider</Label2xs>
                </dt>
                <dd className="mt-1 font-mono text-text">
                  {s.provider === 'fallback' ? 'Deterministic fallback' : s.provider}
                </dd>
              </div>
              <div>
                <dt>
                  <Label2xs>Model</Label2xs>
                </dt>
                <dd className="mt-1 font-mono text-text">{s.model ?? '—'}</dd>
              </div>
              <div>
                <dt>
                  <Label2xs>Circuit</Label2xs>
                </dt>
                <dd className="mt-1 font-mono text-text">{humanize(s.circuit)}</dd>
              </div>
              <div>
                <dt>
                  <Label2xs>Embeddings</Label2xs>
                </dt>
                <dd className="mt-1 font-mono text-text">{s.embeddingProvider}</dd>
              </div>
              <div>
                <dt>
                  <Label2xs>Memory</Label2xs>
                </dt>
                <dd className="mt-1">
                  <BackendBadge backend={s.memoryBackend} />
                </dd>
              </div>
              <div>
                <dt>
                  <Label2xs>Memory mode</Label2xs>
                </dt>
                <dd className="mt-1 font-mono text-text">{s.memoryMode ?? '—'}</dd>
              </div>
            </dl>
            <p className="text-sm text-muted">
              Set provider keys in the Security center. Phoenix runs fully offline on the fallback
              when no key is configured.
            </p>
          </div>
        )}
      </QueryView>
    </Panel>
  );
}

function SecretForm() {
  const qc = useQueryClient();
  const [name, setName] = useState<SecretName>(SECRET_NAMES[0]);
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: () => api.security.putSecret(name, value),
    onSuccess: () => {
      setValue('');
      void qc.invalidateQueries({ queryKey: qk.security });
      toast.success(`${humanize(name)} stored encrypted.`);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (putSecretSchema.safeParse({ value }).success) save.mutate();
      }}
    >
      <Field label="Secret">
        {(p) => (
          <Select {...p} value={name} onChange={(e) => setName(e.target.value as SecretName)}>
            {SECRET_NAMES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label="New value"
        hint="Encrypted with AES-256-GCM before storage. Never shown again."
        className="min-w-64 flex-1"
      >
        {(p) => (
          <Input
            {...p}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={8192}
          />
        )}
      </Field>
      <Button type="submit" variant="primary" size="md" disabled={!value} loading={save.isPending}>
        <Lock aria-hidden /> Store encrypted
      </Button>
    </form>
  );
}

function RotateForm() {
  const qc = useQueryClient();
  const [kid, setKid] = useState('');
  const valid = rotateKeySchema.safeParse({ newKid: kid }).success;
  const rotate = useMutation({
    mutationFn: () => api.security.rotate(kid),
    onSuccess: () => {
      setKid('');
      void qc.invalidateQueries({ queryKey: qk.security });
      toast.success('Key rotated. Secrets were re-wrapped.');
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) rotate.mutate();
      }}
    >
      <Field
        label="New key id"
        hint="Format kek-2027-01"
        error={kid && !valid ? 'Use kek- followed by lowercase letters, digits or dashes.' : null}
      >
        {(p) => (
          <Input
            {...p}
            value={kid}
            onChange={(e) => setKid(e.target.value)}
            placeholder="kek-2027-01"
          />
        )}
      </Field>
      <Button type="submit" disabled={!valid} loading={rotate.isPending}>
        <KeyRound aria-hidden /> Rotate key
      </Button>
    </form>
  );
}

function SecurityCenter() {
  const can = useCan('secrets:manage');
  const status = useSecurityStatus(can);
  const audit = useAuditVerify();
  if (!can) {
    return (
      <Panel>
        <EmptyState
          glyph="⚿"
          title="The Security center is for admins."
          description="Ask an admin to manage secrets and keys."
        />
      </Panel>
    );
  }
  return (
    <QueryView
      query={status}
      skeleton={<SkeletonGrid count={4} />}
      errorTitle="Could not load security status."
    >
      {(s) => (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile
              label="Master key"
              display={s.masterKeyLoaded ? 'Loaded' : 'Missing'}
              hint={`active ${s.activeKid}`}
            />
            <KpiTile
              label="Env file"
              display={s.envEncrypted ? 'Encrypted' : 'Plaintext'}
              hint="dotenvx"
            />
            <KpiTile
              label="Redactions (7 days)"
              display={formatNumber(s.redactions.last7Days)}
              hint={`${formatNumber(s.redactions.total)} total`}
            />
            <KpiTile
              label="Audit chain"
              display={
                audit.data
                  ? audit.data.intact
                    ? 'Intact'
                    : 'Broken'
                  : s.auditChainIntact
                    ? 'Intact'
                    : 'Broken'
              }
              hint={audit.data ? `${audit.data.checked} entries verified` : undefined}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip
              tone={s.masterKeyLoaded ? 'sage' : 'crimson'}
              icon={s.masterKeyLoaded ? CircleCheck : OctagonX}
            >
              {s.masterKeyLoaded ? 'Master key loaded' : 'Master key missing'}
            </Chip>
            <Chip
              tone={s.envEncrypted ? 'sage' : 'amber'}
              icon={s.envEncrypted ? Lock : TriangleAlert}
            >
              {s.envEncrypted ? '.env encrypted' : '.env not encrypted'}
            </Chip>
            {s.fallbackMode ? (
              <Chip tone="amber" icon={TriangleAlert}>
                Vault fallback mode
              </Chip>
            ) : null}
            <Chip
              tone={(audit.data?.intact ?? s.auditChainIntact) ? 'sage' : 'crimson'}
              icon={ShieldCheck}
            >
              Audit chain {(audit.data?.intact ?? s.auditChainIntact) ? 'intact' : 'broken'}
            </Chip>
          </div>
          <Panel
            title="Secrets"
            eyebrow="Masked only: plaintext never reaches the browser"
            padded={false}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line">
                    {['Name', 'Status', 'Masked', 'Key id', 'Last rotated'].map((h) => (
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
                  {s.secrets.map((x) => (
                    <tr key={x.name} className="border-b border-line last:border-0">
                      <th scope="row" className="px-3 py-2 font-mono text-xs font-normal text-text">
                        {x.name}
                      </th>
                      <td className="px-3 py-2">
                        <Chip
                          tone={x.configured ? 'sage' : 'muted'}
                          icon={x.configured ? CircleCheck : undefined}
                        >
                          {x.configured ? 'Configured' : 'Not set'}
                        </Chip>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{x.masked ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{x.kid ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">
                        {formatDateTime(x.lastRotatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Set a secret">
              <SecretForm />
            </Panel>
            <Panel title="Rotate the key-encryption key">
              <RotateForm />
            </Panel>
          </div>
        </div>
      )}
    </QueryView>
  );
}

function Users() {
  const can = useCan('users:manage');
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const users = useUsers(can);
  const setRole = useMutation({
    mutationFn: (v: { id: string; role: Role }) => api.users.setRole(v.id, v.role),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.users });
      toast.success('Role updated.');
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  if (!can)
    return (
      <Panel>
        <EmptyState glyph="◎" title="User management is for admins." />
      </Panel>
    );
  return (
    <Panel title="Users" padded={false}>
      <QueryView
        query={users}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={4} />
          </div>
        }
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="No users." />}
      >
        {(list) => (
          <ul className="divide-y divide-line">
            {list.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="text-text">{u.name}</span>
                <span className="font-mono text-xs text-muted">{u.email}</span>
                <Select
                  aria-label={`Role for ${u.name}`}
                  className="ml-auto h-8 w-32"
                  value={u.role}
                  disabled={u.id === me?.id || setRole.isPending}
                  onChange={(e) => setRole.mutate({ id: u.id, role: e.target.value as Role })}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Panel>
  );
}

function ConfigTab({ render }: { render: (c: SystemConfig) => ReactNode }) {
  const q = useConfig();
  return (
    <QueryView query={q} skeleton={<SkeletonRows rows={6} />} errorTitle="Could not load settings.">
      {(c) => render(c)}
    </QueryView>
  );
}

export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabId = TABS.some((t) => t.id === raw) ? (raw as TabId) : 'profile';
  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Profile, detection thresholds, recovery policy, AI provider and the Security center."
      />
      <Tabs.Root value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <Tabs.List
          aria-label="Settings sections"
          className="mb-4 flex flex-wrap gap-1 border-b border-line"
        >
          {TABS.map((t) => (
            <Tabs.Trigger
              key={t.id}
              value={t.id}
              className={cn(
                '-mb-px h-9 border-b-2 border-transparent px-3 text-sm text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                'data-[state=active]:border-ember data-[state=active]:text-text',
              )}
            >
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="profile">
          <Profile />
        </Tabs.Content>
        <Tabs.Content value="detection">
          <ConfigTab render={(c) => <DetectionForm config={c} />} />
        </Tabs.Content>
        <Tabs.Content value="policy">
          <ConfigTab render={(c) => <PolicyForm config={c} />} />
        </Tabs.Content>
        <Tabs.Content value="ai">
          <AiProvider />
        </Tabs.Content>
        <Tabs.Content value="security">
          <SecurityCenter />
        </Tabs.Content>
        <Tabs.Content value="users">
          <Users />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

import { useDeferredValue, useState } from 'react';
import { Command } from 'cmdk';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { FlaskConical, Flame, Moon, ShieldAlert } from 'lucide-react';
import { useCan } from '@/app/authContext';
import { api } from '@/lib/api/endpoints';
import { useApprovals, useIncidents, useScenarios } from '@/lib/api/hooks';
import { useAuth } from '@/app/authContext';
import { NAV_ITEMS } from '@/lib/nav';
import { useTheme } from '@/lib/theme';
import { hasPermission } from '@phoenix/shared';
import { toApiError } from '@/lib/api/client';

const groupCls =
  'px-1 py-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:text-muted';
const itemCls =
  'flex h-9 cursor-default items-center gap-2.5 rounded-sm px-2 text-sm text-text data-[selected=true]:bg-surface-2 [&_svg]:size-4 [&_svg]:text-muted';

/** ⌘K / Ctrl+K: jump anywhere, search incidents, trigger simulations, approve actions. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canSimulate = useCan('simulation:run');
  const canDecide = useCan('approvals:decide');
  const [, toggleTheme] = useTheme();
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const incidents = useIncidents({ q: q.length >= 2 ? q : undefined, limit: 8, page: 1 });
  const approvals = useApprovals({ status: 'PENDING' });
  const scenarios = useScenarios();

  const go = (to: string) => {
    onOpenChange(false);
    setSearch('');
    navigate(to);
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      overlayClassName="fixed inset-0 z-50 bg-bg/70"
      contentClassName="fixed left-1/2 top-[14vh] z-50 w-[min(620px,calc(100vw-1.5rem))] -translate-x-1/2 overflow-hidden rounded-lg border border-line bg-surface shadow-lg data-[state=open]:animate-[scale-in_200ms_var(--ease-out)]"
    >
      <Command.Input
        value={search}
        onValueChange={setSearch}
        placeholder="Search incidents, pages, actions…"
        className="h-12 w-full border-b border-line bg-transparent px-4 text-base text-text placeholder:text-muted focus:outline-none"
      />
      <Command.List className="max-h-[56vh] overflow-y-auto py-1">
        <Command.Empty className="px-4 py-8 text-center text-sm text-muted">
          No matches.
        </Command.Empty>

        {incidents.data?.items.length ? (
          <Command.Group heading="Incidents" className={groupCls}>
            {incidents.data.items.map((i) => (
              <Command.Item
                key={i.id}
                value={`${i.number} ${i.title} ${i.applicationName}`}
                onSelect={() => go(`/incidents/${i.id}`)}
                className={itemCls}
              >
                <Flame aria-hidden />
                <span className="font-mono text-xs text-muted">{i.number}</span>
                <span className="truncate">{i.title}</span>
                <span className="ml-auto font-mono text-2xs text-muted">{i.severity}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {canDecide && approvals.data?.filter((a) => a.status === 'PENDING').length ? (
          <Command.Group heading="Pending approvals" className={groupCls}>
            {approvals.data
              .filter((a) => a.status === 'PENDING')
              .map((a) => (
                <Command.Item
                  key={a.id}
                  value={`approve ${a.incidentNumber} ${a.actionId}`}
                  onSelect={() => go(`/incidents/${a.incidentId}#approval`)}
                  className={itemCls}
                >
                  <ShieldAlert aria-hidden />
                  Review {a.actionId.replaceAll('_', ' ').toLowerCase()} for {a.incidentNumber}
                </Command.Item>
              ))}
          </Command.Group>
        ) : null}

        <Command.Group heading="Go to" className={groupCls}>
          {NAV_ITEMS.filter(
            (i) => !i.permission || (user && hasPermission(user.role, i.permission)),
          ).map((item) => (
            <Command.Item
              key={item.to}
              value={`go ${item.label}`}
              onSelect={() => go(item.to)}
              className={itemCls}
            >
              <item.icon aria-hidden />
              {item.label}
            </Command.Item>
          ))}
        </Command.Group>

        {canSimulate && scenarios.data?.length ? (
          <Command.Group heading="Simulate failure" className={groupCls}>
            {scenarios.data.map((s) => (
              <Command.Item
                key={s.id}
                value={`simulate ${s.name} ${s.id}`}
                onSelect={() => {
                  onOpenChange(false);
                  api.simulation
                    .trigger({ scenario: s.id })
                    .then(() => toast.success(`Simulation started: ${s.name}`))
                    .catch((e: unknown) => toast.error(toApiError(e).message));
                }}
                className={itemCls}
              >
                <FlaskConical aria-hidden />
                {s.name}
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        <Command.Group heading="Preferences" className={groupCls}>
          <Command.Item value="toggle theme light dark" onSelect={toggleTheme} className={itemCls}>
            <Moon aria-hidden /> Toggle light / dark theme
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

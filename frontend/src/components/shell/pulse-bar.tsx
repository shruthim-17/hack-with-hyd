import { Link, useNavigate } from 'react-router';
import { DropdownMenu } from 'radix-ui';
import {
  Brain,
  CircleDashed,
  Command,
  Flame,
  LogOut,
  Moon,
  MonitorPlay,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '@/app/authContext';
import { useSocket } from '@/app/socketContext';
import { useAiStatus, useLiveMetrics, useOverview } from '@/lib/api/hooks';
import { FLEET_KEY } from '@/lib/socket/cacheSync';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/cn';
import { Chip, LiveDot } from '@/components/ui/status';
import { Kbd } from '@/components/ui/panel';
import { Sparkline } from '@/components/charts/sparkline';
import { NotificationBell } from './notification-bell';

function SocketChip() {
  const { state } = useSocket();
  if (state === 'live')
    return (
      <span className="inline-flex h-6 items-center gap-1.5 rounded-xs border border-signal bg-signal-soft px-1.5">
        <LiveDot tone="signal" />
        <span className="font-mono text-2xs uppercase tracking-[0.06em] text-text">Live</span>
      </span>
    );
  if (state === 'reconnecting' || state === 'connecting')
    return (
      <span className="inline-flex h-6 items-center gap-1.5 rounded-xs border border-amber bg-amber-soft px-1.5">
        <LiveDot tone="amber" />
        <span className="font-mono text-2xs uppercase tracking-[0.06em] text-text">
          {state === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
        </span>
      </span>
    );
  return (
    <Chip tone="muted" icon={CircleDashed}>
      Offline
    </Chip>
  );
}

function AiModeBadges() {
  const q = useAiStatus();
  if (!q.data) return <Chip tone="muted">AI …</Chip>;
  const fallback = q.data.mode === 'FALLBACK' || q.data.provider === 'fallback';
  return (
    <>
      <Chip
        tone={fallback ? 'muted' : 'signal'}
        title={
          fallback
            ? 'Deterministic engine (no LLM)'
            : `${q.data.provider} · ${q.data.model ?? 'default model'}`
        }
      >
        {fallback ? 'AI FALLBACK' : q.data.provider.toUpperCase()}
      </Chip>
      <Chip
        tone={q.data.memoryBackend === 'hindsight' ? 'signal' : 'muted'}
        icon={q.data.memoryBackend === 'hindsight' ? Brain : CircleDashed}
        title={
          q.data.memoryBackend === 'hindsight'
            ? 'Hindsight memory connected'
            : 'Hindsight unreachable: local fallback'
        }
        className="hidden lg:inline-flex"
      >
        {q.data.memoryBackend === 'hindsight' ? 'Hindsight' : 'Local fallback'}
      </Chip>
    </>
  );
}

function Heartbeat({ hot }: { hot: boolean }) {
  const live = useLiveMetrics(FLEET_KEY);
  const values = (live.data ?? []).slice(-80).map((m) => m.responseTime ?? 0);
  return (
    <div className="hidden min-w-0 flex-1 items-center px-4 sm:flex" aria-hidden>
      <div className="h-7 w-full max-w-[420px]">
        <Sparkline
          values={values}
          color={hot ? 'var(--ember)' : 'var(--signal)'}
          width={420}
          height={28}
        />
      </div>
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const navigate = useNavigate();
  if (!user) return null;
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const item =
    'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-text outline-none data-[highlighted]:bg-surface-2';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="grid size-8 place-items-center rounded-sm border border-line-strong bg-surface-2 font-mono text-2xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Account menu for ${user.name}`}
      >
        {initials}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 min-w-56 rounded-md border border-line bg-surface p-1 shadow-md"
        >
          <div className="px-2 py-1.5">
            <p className="text-sm text-text">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
            <p className="mt-1 font-mono text-2xs uppercase tracking-[0.08em] text-muted">
              {user.role}
            </p>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item className={item} onSelect={() => navigate('/settings')}>
            <UserIcon className="size-4 text-muted" aria-hidden /> Profile & settings
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => navigate('/stage')}>
            <MonitorPlay className="size-4 text-muted" aria-hidden /> Stage mode
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={toggleTheme}>
            {theme === 'dark' ? (
              <Sun className="size-4 text-muted" aria-hidden />
            ) : (
              <Moon className="size-4 text-muted" aria-hidden />
            )}
            {theme === 'dark' ? 'Light "paper" theme' : 'Dark theme'}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item className={item} onSelect={() => void logout()}>
            <LogOut className="size-4 text-muted" aria-hidden /> Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** 48px sticky Pulse Bar: heartbeat, socket state, AI + memory mode, active incidents, bell, user. */
export function PulseBar({ onOpenPalette }: { onOpenPalette: () => void }) {
  const overview = useOverview();
  const [theme, toggleTheme] = useTheme();
  const active = overview.data?.activeIncidents ?? 0;
  return (
    <header className="sticky top-0 z-30 flex h-pulse items-center gap-2 border-b border-line bg-bg/90 px-3 backdrop-blur-sm sm:px-4">
      <button
        type="button"
        onClick={onOpenPalette}
        className="flex h-8 items-center gap-2 rounded-sm border border-line bg-surface px-2.5 text-sm text-muted hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Open command palette"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Command className="size-3.5" aria-hidden />
        <span className="hidden sm:inline">Jump to…</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <Heartbeat hot={active > 0} />
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <SocketChip />
        <span className="hidden sm:contents">
          <AiModeBadges />
        </span>
        <Link
          to="/incidents?status=open"
          className={cn(
            'inline-flex h-6 items-center gap-1.5 rounded-xs border px-1.5 font-mono text-2xs uppercase tracking-[0.06em] text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            active > 0 ? 'border-ember bg-ember-soft' : 'border-line-strong bg-surface-2',
          )}
          aria-label={`${active} active incidents`}
        >
          <Flame className={cn('size-3.5', active > 0 ? 'text-ember' : 'text-muted')} aria-hidden />
          <span className="tabular-nums">{active}</span>
          <span className="hidden md:inline">active</span>
        </Link>
        <button
          type="button"
          onClick={toggleTheme}
          className="grid size-8 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? (
            <Sun className="size-4" aria-hidden />
          ) : (
            <Moon className="size-4" aria-hidden />
          )}
        </button>
        <NotificationBell />
        <UserMenu />
      </div>
    </header>
  );
}

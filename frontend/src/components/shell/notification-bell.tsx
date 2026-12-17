import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { Bell, CheckCheck } from 'lucide-react';
import { Link } from 'react-router';
import type { Notification as PhoenixNotification } from '@phoenix/shared';
import { api } from '@/lib/api/endpoints';
import { useNotifications } from '@/lib/api/hooks';
import { qk } from '@/lib/api/queryKeys';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/cn';
import { SEVERITY_TONE, toneDotClass } from '@/lib/statusMeta';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { SkeletonRows } from '@/components/ui/skeleton';

export function NotificationBell() {
  const qc = useQueryClient();
  const q = useNotifications();
  const unread = q.data?.filter((n) => !n.read).length ?? 0;

  const markRead = useMutation({
    mutationFn: (id: string) => api.notifications.read(id),
    onMutate: (id) =>
      qc.setQueryData<PhoenixNotification[]>(qk.notifications, (prev) =>
        prev?.map((n) => (n.id === id ? { ...n, read: true } : n)),
      ),
  });
  const readAll = useMutation({
    mutationFn: api.notifications.readAll,
    onMutate: () =>
      qc.setQueryData<PhoenixNotification[]>(qk.notifications, (prev) =>
        prev?.map((n) => ({ ...n, read: true })),
      ),
  });

  return (
    <Popover.Root>
      <Popover.Trigger
        className="relative grid size-8 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      >
        <Bell className="size-4" aria-hidden />
        {unread ? (
          <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-ember-ink px-1 font-mono text-[10px] leading-4 text-on-accent">
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-50 w-[min(380px,calc(100vw-1rem))] rounded-md border border-line bg-surface shadow-md focus:outline-none"
        >
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="text-sm font-medium text-text">Notifications</p>
            <button
              type="button"
              disabled={!unread}
              onClick={() => readAll.mutate()}
              className="inline-flex items-center gap-1 rounded-xs px-1.5 py-1 text-xs text-muted hover:text-text disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CheckCheck className="size-3.5" aria-hidden /> Mark all read
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {q.isPending ? (
              <SkeletonRows rows={3} className="p-3" />
            ) : q.isError ? (
              <ErrorState error={q.error} onRetry={() => void q.refetch()} />
            ) : !q.data?.length ? (
              <EmptyState
                glyph="○"
                title="You're all caught up."
                description="Critical incidents and approvals will appear here."
              />
            ) : (
              <ul>
                {q.data.slice(0, 30).map((n) => (
                  <li key={n.id} className="border-b border-line last:border-0">
                    <Link
                      to={n.incidentId ? `/incidents/${n.incidentId}` : '/'}
                      onClick={() => !n.read && markRead.mutate(n.id)}
                      className={cn(
                        'flex gap-2.5 px-3 py-2.5 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        !n.read && 'bg-surface-2/50',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-1.5 size-2 shrink-0 rounded-full',
                          n.read
                            ? 'bg-line-strong'
                            : toneDotClass(n.severity ? SEVERITY_TONE[n.severity] : 'signal'),
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-text">{n.title}</span>
                        <span className="line-clamp-2 block text-xs text-muted">{n.body}</span>
                        <span className="font-mono text-2xs text-muted">
                          {formatRelative(n.createdAt)}
                        </span>
                      </span>
                      {!n.read ? <span className="sr-only">unread</span> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

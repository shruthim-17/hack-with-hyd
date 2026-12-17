import { useState } from 'react';
import { NavLink } from 'react-router';
import { Pin, PinOff } from 'lucide-react';
import { useAuth } from '@/app/authContext';
import { hasPermission } from '@phoenix/shared';
import { cn } from '@/lib/cn';
import { NAV_ITEMS } from '@/lib/nav';
import { PhoenixMark } from './phoenix-mark';

/** 64px icon rail; expands to 220px on hover/focus or when pinned. Mobile: bottom bar. */
export function IconRail() {
  const { user } = useAuth();
  const [pinned, setPinned] = useState(false);
  const items = NAV_ITEMS.filter(
    (i) => !i.permission || (user && hasPermission(user.role, i.permission)),
  );

  return (
    <>
      <nav
        aria-label="Primary"
        data-pinned={pinned || undefined}
        className={cn(
          'group/rail fixed inset-y-0 left-0 z-40 hidden w-rail flex-col border-r border-line bg-surface transition-[width] duration-200 ease-out md:flex',
          'hover:w-rail-open focus-within:w-rail-open data-[pinned]:w-rail-open hover:shadow-lg',
        )}
      >
        <div className="flex h-pulse items-center gap-3 border-b border-line px-[18px]">
          <PhoenixMark size={28} />
          <span className="whitespace-nowrap font-display text-md font-semibold tracking-[-0.03em] text-text opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100 group-data-[pinned]/rail:opacity-100">
            Phoenix AI
          </span>
        </div>
        <ul className="flex flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden py-2">
          {items.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'relative mx-2 flex h-10 items-center gap-3 rounded-sm px-[14px] text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isActive
                      ? 'bg-surface-2 text-text before:absolute before:-left-2 before:top-2 before:h-6 before:w-0.5 before:bg-ember'
                      : 'text-muted hover:bg-surface-2 hover:text-text',
                  )
                }
              >
                <item.icon className="size-[18px] shrink-0" aria-hidden />
                <span className="whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-focus-within/rail:opacity-100 group-data-[pinned]/rail:opacity-100">
                  {item.label}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setPinned((p) => !p)}
          aria-pressed={pinned}
          aria-label={pinned ? 'Unpin navigation' : 'Pin navigation open'}
          className="m-2 flex h-9 items-center gap-3 rounded-sm px-[14px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {pinned ? (
            <PinOff className="size-4 shrink-0" aria-hidden />
          ) : (
            <Pin className="size-4 shrink-0" aria-hidden />
          )}
          <span className="whitespace-nowrap text-xs opacity-0 transition-opacity group-hover/rail:opacity-100 group-data-[pinned]/rail:opacity-100">
            {pinned ? 'Unpin' : 'Pin open'}
          </span>
        </button>
      </nav>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 flex h-16 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {items
          .filter((i) => i.mobile)
          .slice(0, 5)
          .map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  isActive ? 'text-text shadow-[inset_0_2px_0_var(--ember)]' : 'text-muted',
                )
              }
            >
              <item.icon className="size-5" aria-hidden />
              <span className="max-w-full truncate px-1">
                {item.label.replace('Live ', '').replace('AI ', '')}
              </span>
            </NavLink>
          ))}
      </nav>
    </>
  );
}

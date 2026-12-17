import { Suspense, useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { useSocket } from '@/app/socketContext';
import { SkeletonGrid } from '@/components/ui/skeleton';
import { CommandPalette } from './command-palette';
import { IconRail } from './icon-rail';
import { PulseBar } from './pulse-bar';

/** Polite + assertive live regions fed by socket events. */
export function LiveAnnouncer() {
  const { announcement } = useSocket();
  return (
    <>
      <div aria-live="polite" role="status" className="sr-only">
        {announcement && !announcement.urgent ? announcement.message : ''}
      </div>
      <div aria-live="assertive" role="alert" className="sr-only">
        {announcement?.urgent ? announcement.message : ''}
      </div>
    </>
  );
}

export function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="min-h-full">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-sm focus:bg-surface focus:px-3 focus:py-2 focus:text-text focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <IconRail />
      <div className="md:pl-rail">
        <PulseBar onOpenPalette={() => setPaletteOpen(true)} />
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1600px] px-3 pb-24 pt-5 focus:outline-none sm:px-5 md:pb-10"
        >
          <Suspense fallback={<SkeletonGrid count={8} />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <LiveAnnouncer />
    </div>
  );
}

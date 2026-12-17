import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  padded?: boolean;
}

/** Card: surface + 1px hairline, sharp radius. Section landmark when titled. */
export function Panel({
  title,
  eyebrow,
  actions,
  padded = true,
  className,
  children,
  ...rest
}: PanelProps) {
  return (
    <section className={cn('rounded-md border border-line bg-surface', className)} {...rest}>
      {title || actions ? (
        <header className="flex min-h-11 items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="min-w-0">
            {eyebrow ? <Label2xs>{eyebrow}</Label2xs> : null}
            {title ? <h2 className="truncate text-md font-medium text-text">{title}</h2> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn(padded && 'p-4')}>{children}</div>
    </section>
  );
}

/** Uppercase mono label (`text-2xs`, tracking-label). */
export function Label2xs({ className, children, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('font-mono text-2xs uppercase tracking-[0.08em] text-muted', className)}
      {...rest}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-xl font-semibold tracking-[-0.03em] text-text">{title}</h1>
        {description ? <p className="mt-1 max-w-[72ch] text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-xs border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-2xs text-muted">
      {children}
    </kbd>
  );
}

import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { OctagonX, RotateCw } from 'lucide-react';
import { ApiRequestError } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { Button } from './button';
import { SkeletonRows } from './skeleton';

/** Mono glyph + one calm sentence + one action (DESIGN.md §6). */
export function EmptyState({
  glyph = '◇',
  title,
  description,
  action,
  className,
}: {
  glyph?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 px-4 py-10 text-center',
        className,
      )}
    >
      <span aria-hidden className="font-mono text-xl text-muted">
        {glyph}
      </span>
      <p className="text-base font-medium text-text">{title}</p>
      {description ? <p className="max-w-[52ch] text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Crimson icon, plain-language message, request id, Retry. */
export function ErrorState({
  error,
  onRetry,
  title = 'Something went wrong loading this.',
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}) {
  const apiErr = error instanceof ApiRequestError ? error : null;
  const message =
    apiErr?.code === 'FORBIDDEN'
      ? 'Your role does not have access to this.'
      : apiErr?.status === 0
        ? 'Phoenix API is unreachable. Check that the backend is running.'
        : error instanceof Error
          ? error.message
          : 'Unknown error';
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center gap-2 px-4 py-8 text-center', className)}
    >
      <OctagonX className="size-6 text-crimson" aria-hidden />
      <p className="text-base font-medium text-text">{title}</p>
      <p className="max-w-[60ch] text-sm text-muted">{message}</p>
      {apiErr?.requestId ? (
        <p className="font-mono text-2xs text-muted">request {apiErr.requestId}</p>
      ) : null}
      {onRetry ? (
        <Button className="mt-1" onClick={onRetry}>
          <RotateCw aria-hidden /> Retry
        </Button>
      ) : null}
    </div>
  );
}

interface QueryViewProps<T> {
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'isPending' | 'isError' | 'refetch'>;
  skeleton?: ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  errorTitle?: string;
  children: (data: T) => ReactNode;
}

/** Renders skeleton → error (retry) → empty → content for one query. */
export function QueryView<T>({
  query,
  skeleton,
  isEmpty,
  empty,
  errorTitle,
  children,
}: QueryViewProps<T>) {
  if (query.isPending) return <>{skeleton ?? <SkeletonRows />}</>;
  if (query.isError)
    return (
      <ErrorState error={query.error} title={errorTitle} onRetry={() => void query.refetch()} />
    );
  const data = query.data as T;
  if (isEmpty?.(data)) return <>{empty ?? <EmptyState title="Nothing here yet." />}</>;
  return <>{children(data)}</>;
}

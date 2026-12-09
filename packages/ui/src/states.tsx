import * as React from 'react';
import { Card, CardContent } from './base';
import { Button } from './base';
import { cn } from './utils';

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 px-6 py-10 text-center',
        className,
      )}
      role="status"
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
        {icon ?? (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            className="h-6 w-6"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        )}
      </div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      {description ? (
        <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  description,
  retryLabel,
  onRetry,
  className,
}: {
  title: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <Card
      className={cn(
        'border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20',
        className,
      )}
    >
      <CardContent className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-300">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="h-5 w-5"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <div>
            <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">{title}</p>
            {description ? (
              <p className="mt-0.5 text-xs text-rose-600 dark:text-rose-300">{description}</p>
            ) : null}
          </div>
        </div>
        {onRetry && retryLabel ? (
          <Button variant="outline" size="sm" onClick={onRetry} className="shrink-0">
            {retryLabel}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function SkeletonLoader({
  variant = 'card',
  rows = 4,
  className,
}: {
  variant?: 'card' | 'kpi' | 'table' | 'chart';
  rows?: number;
  className?: string;
}) {
  if (variant === 'kpi') {
    return (
      <div
        className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}
        aria-busy="true"
      >
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="h-3 w-24 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-4 h-7 w-16 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'chart') {
    return (
      <div
        aria-busy="true"
        className={cn(
          'h-72 animate-pulse rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5',
          className,
        )}
      >
        <div className="h-4 w-44 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="mt-5 h-52 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
      </div>
    );
  }

  if (variant === 'table') {
    return (
      <div
        aria-busy="true"
        className={cn(
          'space-y-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5',
          className,
        )}
      >
        <div className="h-9 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-10 w-full animate-pulse rounded-lg bg-slate-100/80 dark:bg-slate-800/60"
          />
        ))}
      </div>
    );
  }

  return (
    <div
      aria-busy="true"
      className={cn(
        'animate-pulse space-y-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5',
        className,
      )}
    >
      <div className="h-4 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-3.5 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
      ))}
    </div>
  );
}

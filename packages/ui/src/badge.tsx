import * as React from 'react';
import { cn } from './utils';

export function Badge({
  className,
  tone = 'info',
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
}) {
  const tones = {
    info: 'bg-sky-50 text-[#0057B8] border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
    success:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    warning:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    danger:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
    neutral:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}

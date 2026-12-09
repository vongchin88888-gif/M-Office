import * as React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './base';
import { EmptyState } from './states';
import { StatusBadge } from './status-badge';
import { cn } from './utils';

export interface TimelineEntry {
  id: string;
  title: string;
  subtitle?: string;
  actor?: string;
  timestampFormatted: string;
  status?: string;
  statusLabel?: string;
  metadata?: string;
}

function TimelineList({ items, emptyLabel }: { items: TimelineEntry[]; emptyLabel: string }) {
  if (items.length === 0) {
    return <EmptyState title={emptyLabel} className="py-6" />;
  }

  return (
    <ol className="relative ml-2 border-l border-slate-200 dark:border-slate-800 space-y-4 pl-5">
      {items.map((item) => {
        const dotColor =
          item.status === 'APPROVED' || item.status === 'ACTIVE'
            ? 'bg-emerald-500'
            : item.status === 'REJECTED' || item.status === 'HIGH' || item.status === 'CRITICAL'
              ? 'bg-rose-500'
              : item.status === 'PENDING' || item.status === 'MEDIUM'
                ? 'bg-amber-500'
                : 'bg-[#0057B8] dark:bg-[#0EA5E9]';

        return (
          <li key={item.id} className="relative">
            <span
              aria-hidden="true"
              className={cn(
                'absolute -left-[25px] top-1.5 h-3 w-3 rounded-full ring-4 ring-white dark:ring-slate-900',
                dotColor,
              )}
            />
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {item.title}
                </p>
                {item.status ? (
                  <StatusBadge status={item.status} label={item.statusLabel ?? item.status} />
                ) : null}
              </div>
              {item.subtitle ? (
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{item.subtitle}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span>{item.timestampFormatted}</span>
                {item.actor ? <span className="font-medium">{item.actor}</span> : null}
                {item.metadata ? <span className="font-mono">{item.metadata}</span> : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function AuditTimeline({
  title,
  items,
  emptyLabel,
  className,
}: {
  title: string;
  items: TimelineEntry[];
  emptyLabel: string;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-sm sm:text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <TimelineList items={items} emptyLabel={emptyLabel} />
      </CardContent>
    </Card>
  );
}

export function ApprovalTimeline({
  title,
  items,
  emptyLabel,
  className,
}: {
  title: string;
  items: TimelineEntry[];
  emptyLabel: string;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-sm sm:text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <TimelineList items={items} emptyLabel={emptyLabel} />
      </CardContent>
    </Card>
  );
}

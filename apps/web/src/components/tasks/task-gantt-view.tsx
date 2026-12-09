'use client';

import * as React from 'react';
import type { TaskRowDto } from '@moffice/types';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, cn } from '@moffice/ui';
import { useAppContext } from '@/components/app-context';

export function TaskGanttView({
  tasks,
  onSelectTask,
}: {
  tasks: TaskRowDto[];
  onSelectTask: (taskId: string) => void;
}) {
  const { locale, t } = useAppContext();

  const timeline = React.useMemo(() => {
    if (tasks.length === 0) return null;
    const points = tasks.flatMap((tk) => {
      const start = new Date(tk.startAtUtc).getTime();
      const end = tk.dueAtUtc ? new Date(tk.dueAtUtc).getTime() : start + 2 * 86_400_000;
      return [start, Math.max(start + 86_400_000, end)];
    });
    const minMs = Math.min(...points, Date.now() - 3 * 86_400_000);
    const maxMs = Math.max(...points, minMs + 14 * 86_400_000);
    const totalMs = Math.max(maxMs - minMs, 86_400_000);

    const ticks: Array<{ label: string; pct: number }> = [];
    const totalDays = Math.ceil(totalMs / 86_400_000);
    const stepDays = Math.max(1, Math.ceil(totalDays / 7));
    for (let d = 0; d <= totalDays; d += stepDays) {
      const ts = minMs + d * 86_400_000;
      const pct = Math.min(100, Math.max(0, ((ts - minMs) / totalMs) * 100));
      const label = new Intl.DateTimeFormat(locale === 'lo' ? 'lo-LA' : 'en-GB', {
        timeZone: 'Asia/Vientiane',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(ts));
      ticks.push({ label, pct });
    }
    const todayPct = ((Date.now() - minMs) / totalMs) * 100;
    return { minMs, totalMs, ticks, todayPct };
  }, [tasks, locale]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold">{t.tasks.tabs.gantt}</CardTitle>
      </CardHeader>
      <CardContent>
        {!timeline || tasks.length === 0 ? (
          <EmptyState title={t.tasks.messages.ganttNoDates} className="py-8" />
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[760px] space-y-2">
              <div className="grid grid-cols-[240px_1fr] items-center gap-3 border-b border-slate-200 pb-2 text-[11px] font-semibold text-slate-500 dark:border-slate-800">
                <div>{t.tasks.fields.taskCode}</div>
                <div className="relative h-5">
                  {timeline.ticks.map((tick, idx) => (
                    <span
                      key={`${tick.label}-${idx}`}
                      style={{ left: `${tick.pct}%` }}
                      className="absolute -translate-x-1/2 whitespace-nowrap"
                    >
                      {tick.label}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                {tasks.map((tk) => {
                  const startMs = new Date(tk.startAtUtc).getTime();
                  const endMs = tk.dueAtUtc
                    ? Math.max(startMs + 86_400_000, new Date(tk.dueAtUtc).getTime())
                    : startMs + 2 * 86_400_000;
                  const leftPct = Math.max(
                    0,
                    Math.min(96, ((startMs - timeline.minMs) / timeline.totalMs) * 100),
                  );
                  const widthPct = Math.max(
                    4,
                    Math.min(100 - leftPct, ((endMs - startMs) / timeline.totalMs) * 100),
                  );

                  return (
                    <div
                      key={tk.id}
                      className="grid grid-cols-[240px_1fr] items-center gap-3 rounded-lg px-1 py-1 hover:bg-slate-50 dark:hover:bg-slate-900/60"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTask(tk.id)}
                        className="min-w-0 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                            {tk.taskCode}
                          </span>
                          {tk.blockedByCount > 0 ? (
                            <Badge tone="warning">{tk.blockedByCount}</Badge>
                          ) : null}
                        </div>
                        <div className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                          {locale === 'lo' ? tk.titleLo : tk.titleEn}
                        </div>
                      </button>

                      <div className="relative h-7 rounded-md bg-slate-100 dark:bg-slate-800/70">
                        {timeline.todayPct >= 0 && timeline.todayPct <= 100 ? (
                          <div
                            style={{ left: `${timeline.todayPct}%` }}
                            className="absolute inset-y-0 w-0.5 bg-rose-500/70"
                          />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onSelectTask(tk.id)}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: tk.isOverdue ? '#EF4444' : tk.statusColorHex,
                          }}
                          title={`${tk.taskCode} (${tk.progressPct}%)`}
                          className={cn(
                            'absolute top-1 bottom-1 flex items-center overflow-hidden rounded-md px-2 text-[10px] font-semibold text-white shadow-sm transition hover:opacity-90',
                          )}
                        >
                          <span
                            style={{ width: `${tk.progressPct}%` }}
                            className="pointer-events-none absolute inset-y-0 left-0 bg-black/20"
                          />
                          <span className="relative z-10 truncate">
                            {tk.progressPct}% ·{' '}
                            {locale === 'lo' ? tk.statusNameLo : tk.statusNameEn}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

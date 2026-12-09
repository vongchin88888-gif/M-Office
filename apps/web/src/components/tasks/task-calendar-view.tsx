'use client';

import * as React from 'react';
import type { TaskRowDto } from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, cn } from '@moffice/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAppContext } from '@/components/app-context';

export function TaskCalendarView({
  tasks,
  onSelectTask,
}: {
  tasks: TaskRowDto[];
  onSelectTask: (taskId: string) => void;
}) {
  const { locale, t } = useAppContext();

  const initialMonth = React.useMemo(() => {
    const firstDated = tasks.find((tk) => tk.dueDateLocal);
    const seed = firstDated?.dueDateLocal
      ? new Date(`${firstDated.dueDateLocal}T00:00:00Z`)
      : new Date();
    return { year: seed.getUTCFullYear(), month: seed.getUTCMonth() };
  }, [tasks]);

  const [cursor, setCursor] = React.useState(initialMonth);

  const monthLabel = React.useMemo(() => {
    const dt = new Date(Date.UTC(cursor.year, cursor.month, 1));
    return new Intl.DateTimeFormat(locale === 'lo' ? 'lo-LA' : 'en-US', {
      year: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(dt);
  }, [cursor, locale]);

  const cells = React.useMemo(() => {
    const firstDay = new Date(Date.UTC(cursor.year, cursor.month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(cursor.year, cursor.month + 1, 0)).getUTCDate();
    const grid: Array<{ day: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < firstDay; i += 1) {
      grid.push({ day: null, dateStr: null });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const mStr = String(cursor.month + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      grid.push({ day: d, dateStr: `${cursor.year}-${mStr}-${dStr}` });
    }
    while (grid.length % 7 !== 0) {
      grid.push({ day: null, dateStr: null });
    }
    return grid;
  }, [cursor]);

  const tasksByDate = React.useMemo(() => {
    const map = new Map<string, TaskRowDto[]>();
    for (const tk of tasks) {
      const key = tk.dueDateLocal ?? tk.startAtUtc.slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(tk);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  const weekdayLabels =
    locale === 'lo'
      ? ['ອາທິດ', 'ຈັນ', 'ອັງຄານ', 'ພຸດ', 'ພະຫັດ', 'ສຸກ', 'ເສົາ']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="text-sm font-semibold">
          {t.tasks.tabs.calendar} — {monthLabel}
        </CardTitle>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setCursor((prev) =>
                prev.month === 0
                  ? { year: prev.year - 1, month: 11 }
                  : { year: prev.year, month: prev.month - 1 },
              )
            }
            aria-label={t.app.previous}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const now = new Date();
              setCursor({ year: now.getUTCFullYear(), month: now.getUTCMonth() });
            }}
          >
            {monthLabel}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setCursor((prev) =>
                prev.month === 11
                  ? { year: prev.year + 1, month: 0 }
                  : { year: prev.year, month: prev.month + 1 },
              )
            }
            aria-label={t.app.next}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-7 gap-1 pb-1 text-center text-xs font-semibold text-slate-500">
              {weekdayLabels.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((cell, idx) => {
                const dayTasks = cell.dateStr ? (tasksByDate.get(cell.dateStr) ?? []) : [];
                return (
                  <div
                    key={cell.dateStr ?? `empty-${idx}`}
                    className={cn(
                      'min-h-[96px] rounded-xl border p-1.5 text-xs',
                      cell.day
                        ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                        : 'border-transparent bg-slate-50/40 dark:bg-slate-950/30',
                    )}
                  >
                    {cell.day ? (
                      <>
                        <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          <span>{cell.day}</span>
                          {dayTasks.length > 0 ? (
                            <Badge tone="neutral">{dayTasks.length}</Badge>
                          ) : null}
                        </div>
                        <div className="space-y-1">
                          {dayTasks.slice(0, 3).map((tk) => (
                            <button
                              key={tk.id}
                              type="button"
                              onClick={() => onSelectTask(tk.id)}
                              className={cn(
                                'w-full truncate rounded-md border px-1.5 py-0.5 text-left text-[11px] font-medium transition hover:opacity-90',
                                tk.isOverdue
                                  ? 'border-rose-400 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200'
                                  : 'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100',
                              )}
                              style={{ borderLeftWidth: '3px', borderLeftColor: tk.statusColorHex }}
                            >
                              {tk.taskCode} · {locale === 'lo' ? tk.titleLo : tk.titleEn}
                            </button>
                          ))}
                          {dayTasks.length > 3 ? (
                            <div className="text-[10px] text-slate-400">+{dayTasks.length - 3}</div>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

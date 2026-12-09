'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import type { Locale, ProjectRowDto, TaskRowDto, TaskStatusConfigDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Select,
  StatusBadge,
  cn,
} from '@moffice/ui';
import {
  AlertTriangle,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderKanban,
  GitBranch,
  Lock,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Users,
} from 'lucide-react';

const PRIORITY_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  URGENT: 'danger',
};

const PROJECT_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  PLANNING: 'neutral',
  ACTIVE: 'info',
  ON_HOLD: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'danger',
};

export function KanbanBoardView({
  statuses,
  tasks,
  locale,
  t,
  canMove,
  onMoveStatus,
  onSelectTask,
}: {
  statuses: TaskStatusConfigDto[];
  tasks: TaskRowDto[];
  locale: Locale;
  t: Dictionary;
  canMove: boolean;
  onMoveStatus: (task: TaskRowDto, targetStatus: TaskStatusConfigDto) => void;
  onSelectTask: (taskId: string) => void;
}) {
  const activeStatuses = React.useMemo(
    () => statuses.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
    [statuses],
  );
  const [draggingTaskId, setDraggingTaskId] = React.useState<string | null>(null);
  const [hoverStatusId, setHoverStatusId] = React.useState<string | null>(null);

  if (activeStatuses.length === 0) {
    return <EmptyState title={t.app.noData} />;
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500 dark:text-slate-400">{t.tasks.actions.dragHint}</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {activeStatuses.map((col) => {
          const colTasks = tasks.filter((item) => item.statusId === col.id);
          const isDropTarget = hoverStatusId === col.id;
          return (
            <div
              key={col.id}
              data-status-code={col.code}
              onDragOver={(e) => {
                if (!canMove) return;
                e.preventDefault();
                if (hoverStatusId !== col.id) setHoverStatusId(col.id);
              }}
              onDragLeave={() => {
                if (hoverStatusId === col.id) setHoverStatusId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setHoverStatusId(null);
                if (!canMove) return;
                const droppedId = e.dataTransfer.getData('text/plain') || draggingTaskId;
                setDraggingTaskId(null);
                if (!droppedId) return;
                const task = tasks.find((item) => item.id === droppedId);
                if (task && task.statusId !== col.id) {
                  onMoveStatus(task, col);
                }
              }}
              className={cn(
                'flex min-h-[340px] flex-col rounded-2xl border bg-slate-50/70 dark:bg-slate-900/50 p-3 transition-colors',
                isDropTarget
                  ? 'border-[#0057B8] ring-2 ring-[#0EA5E9] bg-sky-50/60 dark:bg-sky-950/30'
                  : 'border-slate-200/80 dark:border-slate-800',
              )}
            >
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: col.colorHex }}
                  />
                  <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                    {locale === 'lo' ? col.nameLo : col.nameEn}
                  </span>
                </div>
                <Badge tone="neutral" className="text-[11px]">
                  {colTasks.length}
                </Badge>
              </div>

              <div className="flex-1 space-y-2.5">
                {colTasks.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
                    {t.app.noData}
                  </p>
                ) : (
                  colTasks.map((task) => (
                    <div
                      key={task.id}
                      data-task-id={task.id}
                      draggable={canMove}
                      onDragStart={(e) => {
                        setDraggingTaskId(task.id);
                        e.dataTransfer.setData('text/plain', task.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => {
                        setDraggingTaskId(null);
                        setHoverStatusId(null);
                      }}
                      className={cn(
                        'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 shadow-sm transition-shadow hover:shadow-md',
                        canMove && 'cursor-grab active:cursor-grabbing',
                        draggingTaskId === task.id && 'opacity-50',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectTask(task.id)}
                          className="text-left font-mono text-[11px] font-semibold text-[#0057B8] dark:text-[#0EA5E9] hover:underline"
                        >
                          {task.taskCode}
                        </button>
                        <StatusBadge
                          status={task.priority}
                          toneOverride={PRIORITY_TONE[task.priority] ?? 'neutral'}
                          label={t.tasks.priorities[task.priority]}
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectTask(task.id)}
                        className="mt-1.5 block w-full text-left text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0057B8]"
                      >
                        {locale === 'lo' ? task.titleLo : task.titleEn}
                      </button>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <Badge tone="neutral" className="text-[10px]">
                          {task.departmentCode}
                        </Badge>
                        {task.projectCode ? (
                          <Badge tone="info" className="text-[10px]">
                            {task.projectCode}
                          </Badge>
                        ) : null}
                        {task.recurrenceRule !== 'NONE' ? (
                          <span className="inline-flex items-center gap-0.5 text-[#0057B8] dark:text-sky-300">
                            <RefreshCw className="h-3 w-3" />
                            {t.tasks.recurrenceRules[task.recurrenceRule]}
                          </span>
                        ) : null}
                        {task.blockedByCount > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                            <GitBranch className="h-3 w-3" />
                            {task.blockedByCount}
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-2.5">
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400">
                            {task.progressPct}%
                          </span>
                          {task.dueDateLocal ? (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 font-mono',
                                task.isOverdue
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400',
                              )}
                            >
                              {task.isOverdue ? <AlertTriangle className="h-3 w-3" /> : null}
                              {task.dueDateLocal}
                            </span>
                          ) : null}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, Math.max(0, task.progressPct))}%`,
                              backgroundColor: col.colorHex,
                            }}
                          />
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-0.5">
                            <CheckSquare className="h-3 w-3" />
                            {task.subtasksCompleted}/{task.subtasksTotal}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <MessageSquare className="h-3 w-3" />
                            {task.commentCount}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <Paperclip className="h-3 w-3" />
                            {task.attachmentCount}
                          </span>
                        </div>
                        <span className="truncate font-medium">
                          {task.assignees.length > 0
                            ? task.assignees
                                .slice(0, 2)
                                .map((a) => a.employeeCode)
                                .join(', ')
                            : '-'}
                        </span>
                      </div>

                      {canMove ? (
                        <div className="mt-2 border-t border-slate-100 dark:border-slate-800 pt-2">
                          <Select
                            aria-label={t.tasks.actions.moveToColumn}
                            value={task.statusId}
                            onChange={(e) => {
                              const nextSt = activeStatuses.find((s) => s.id === e.target.value);
                              if (nextSt && nextSt.id !== task.statusId) {
                                onMoveStatus(task, nextSt);
                              }
                            }}
                            className="h-7 text-[11px]"
                          >
                            {activeStatuses.map((s) => (
                              <option key={s.id} value={s.id}>
                                {locale === 'lo' ? s.nameLo : s.nameEn}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarMonthView({
  tasks,
  locale,
  t,
  todayStr,
  onSelectTask,
}: {
  tasks: TaskRowDto[];
  locale: Locale;
  t: Dictionary;
  todayStr: string;
  onSelectTask: (taskId: string) => void;
}) {
  const [monthCursor, setMonthCursor] = React.useState(() => todayStr.slice(0, 7));

  const [yearNum, monthNum] = React.useMemo(() => {
    const [y = 2026, m = 1] = monthCursor.split('-').map((n) => Number(n));
    return [y, m];
  }, [monthCursor]);

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(yearNum, monthNum - 1 + delta, 1));
    setMonthCursor(dt.toISOString().slice(0, 7));
  };

  const days = React.useMemo(() => {
    const firstDay = new Date(Date.UTC(yearNum, monthNum - 1, 1));
    const startWeekday = firstDay.getUTCDay();
    const daysInMonth = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
    const cells: Array<{ dateStr: string | null; day: number | null }> = [];
    for (let i = 0; i < startWeekday; i += 1) cells.push({ dateStr: null, day: null });
    for (let d = 1; d <= daysInMonth; d += 1) {
      const mm = String(monthNum).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ dateStr: `${yearNum}-${mm}-${dd}`, day: d });
    }
    return cells;
  }, [yearNum, monthNum]);

  const tasksByDay = React.useMemo(() => {
    const map = new Map<string, TaskRowDto[]>();
    for (const task of tasks) {
      const key = task.dueDateLocal ?? task.startAtUtc.slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(task);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <CalendarDays className="h-4 w-4 text-[#0057B8]" />
          <span>{t.tasks.tabs.calendar}</span>
          <Badge tone="neutral" className="font-mono">
            {monthCursor}
          </Badge>
        </CardTitle>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => shiftMonth(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMonthCursor(todayStr.slice(0, 7))}>
            {todayStr}
          </Button>
          <Button size="sm" variant="outline" onClick={() => shiftMonth(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-7 gap-2">
          {days.map((cell, idx) => {
            if (!cell.dateStr) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="min-h-[92px] rounded-xl bg-slate-50/40 dark:bg-slate-900/30"
                />
              );
            }
            const dayTasks = tasksByDay.get(cell.dateStr) ?? [];
            const isToday = cell.dateStr === todayStr;
            return (
              <div
                key={cell.dateStr}
                className={cn(
                  'min-h-[92px] rounded-xl border p-1.5 text-xs',
                  isToday
                    ? 'border-[#0057B8] bg-sky-50/50 dark:bg-sky-950/30'
                    : 'border-slate-200/80 dark:border-slate-800',
                )}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={cn(
                      'font-mono text-[11px] font-semibold',
                      isToday && 'text-[#0057B8]',
                    )}
                  >
                    {cell.day}
                  </span>
                  {dayTasks.length > 0 ? (
                    <Badge tone="neutral" className="text-[10px] px-1 py-0">
                      {dayTasks.length}
                    </Badge>
                  ) : null}
                </div>
                <div className="space-y-1">
                  {dayTasks.slice(0, 3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTask(item.id)}
                      className={cn(
                        'block w-full truncate rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-white',
                        item.isOverdue && 'ring-1 ring-rose-500',
                      )}
                      style={{ backgroundColor: item.statusColorHex }}
                    >
                      {item.taskCode} · {locale === 'lo' ? item.titleLo : item.titleEn}
                    </button>
                  ))}
                  {dayTasks.length > 3 ? (
                    <span className="block text-[10px] text-slate-400">+{dayTasks.length - 3}</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function GanttTimelineView({
  tasks,
  locale,
  t,
  todayStr,
  onSelectTask,
}: {
  tasks: TaskRowDto[];
  locale: Locale;
  t: Dictionary;
  todayStr: string;
  onSelectTask: (taskId: string) => void;
}) {
  const datedTasks = React.useMemo(
    () =>
      tasks
        .map((item) => {
          const startMs = new Date(item.startAtUtc).getTime();
          const endMs = item.dueAtUtc ? new Date(item.dueAtUtc).getTime() : startMs + 86_400_000;
          return { item, startMs, endMs: Math.max(endMs, startMs + 3_600_000) };
        })
        .sort((a, b) => a.startMs - b.startMs),
    [tasks],
  );

  if (datedTasks.length === 0) {
    return <EmptyState title={t.tasks.messages.ganttNoDates} />;
  }

  const minMs = Math.min(...datedTasks.map((d) => d.startMs));
  const maxMs = Math.max(...datedTasks.map((d) => d.endMs), minMs + 86_400_000);
  const spanMs = Math.max(86_400_000, maxMs - minMs);

  const minLabel = new Date(minMs).toISOString().slice(0, 10);
  const midLabel = new Date(minMs + spanMs / 2).toISOString().slice(0, 10);
  const maxLabel = new Date(maxMs).toISOString().slice(0, 10);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-sm font-semibold">{t.tasks.tabs.gantt}</CardTitle>
        <div className="flex items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
          <span>{minLabel}</span>
          <span>{midLabel}</span>
          <span>{maxLabel}</span>
          <Badge tone="neutral">{todayStr}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 overflow-x-auto">
        {datedTasks.map(({ item, startMs, endMs }) => {
          const leftPct = Math.max(0, Math.min(95, ((startMs - minMs) / spanMs) * 100));
          const widthPct = Math.max(4, Math.min(100 - leftPct, ((endMs - startMs) / spanMs) * 100));

          return (
            <div
              key={item.id}
              className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200/70 dark:border-slate-800 p-2.5 lg:grid-cols-12 lg:items-center"
            >
              <div className="lg:col-span-4 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectTask(item.id)}
                  className="text-left text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0057B8] truncate block w-full"
                >
                  <span className="font-mono text-[#0057B8] dark:text-[#0EA5E9] mr-1.5">
                    {item.taskCode}
                  </span>
                  {locale === 'lo' ? item.titleLo : item.titleEn}
                </button>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{item.departmentCode}</span>
                  <span>{item.dueDateLocal ?? '-'}</span>
                  {item.blockedByCount > 0 ? (
                    <span className="inline-flex items-center gap-0.5 text-amber-600">
                      <GitBranch className="h-3 w-3" />
                      {item.blockedByCount}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="lg:col-span-8">
                <div className="relative h-7 w-full rounded-lg bg-slate-100 dark:bg-slate-900 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onSelectTask(item.id)}
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      backgroundColor: item.statusColorHex,
                    }}
                    className="absolute top-1 bottom-1 rounded-md px-2 text-left text-[10px] font-semibold text-white shadow-sm overflow-hidden flex items-center justify-between"
                  >
                    <span
                      className="absolute inset-y-0 left-0 bg-black/20"
                      style={{ width: `${item.progressPct}%` }}
                    />
                    <span className="relative z-10 truncate">
                      {locale === 'lo' ? item.statusNameLo : item.statusNameEn} ({item.progressPct}
                      %)
                    </span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

export function ProjectAndDeadlinesPanel({
  projects,
  upcomingDeadlines,
  selectedProjectId,
  locale,
  t,
  canManageProjects,
  onSelectProject,
  onManageTeam,
  onSelectTask,
}: {
  projects: ProjectRowDto[];
  upcomingDeadlines: TaskRowDto[];
  selectedProjectId: string;
  locale: Locale;
  t: Dictionary;
  canManageProjects: boolean;
  onSelectProject: (projectId: string) => void;
  onManageTeam: (project: ProjectRowDto) => void;
  onSelectTask: (taskId: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <FolderKanban className="h-4 w-4 text-[#0057B8]" />
            {t.tasks.charts.projectProgress}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {projects.length === 0 ? (
            <EmptyState title={t.tasks.messages.noProjects} className="py-6" />
          ) : (
            projects.map((proj) => {
              const isSelected = selectedProjectId === proj.id;
              return (
                <div
                  key={proj.id}
                  className={cn(
                    'rounded-xl border p-3 transition-colors',
                    isSelected
                      ? 'border-[#0057B8] bg-sky-50/50 dark:bg-sky-950/30'
                      : 'border-slate-200/80 dark:border-slate-800',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectProject(isSelected ? '' : proj.id)}
                      className="text-left min-w-0"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {proj.code}
                        </span>
                        {proj.isRestricted ? <Lock className="h-3.5 w-3.5 text-amber-600" /> : null}
                        <StatusBadge
                          status={proj.status}
                          toneOverride={PROJECT_TONE[proj.status] ?? 'neutral'}
                          label={t.tasks.projectStatuses[proj.status]}
                        />
                      </div>
                      <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {locale === 'lo' ? proj.nameLo : proj.nameEn}
                      </p>
                    </button>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <Badge tone="neutral">{proj.departmentCode}</Badge>
                      {canManageProjects ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onManageTeam(proj)}
                          className="h-7 px-2 text-[11px]"
                        >
                          <Users className="mr-1 h-3 w-3" />
                          {proj.memberCount}
                        </Button>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {proj.memberCount}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-2">
                    <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {proj.completedTasks}/{proj.totalTasks} · {proj.progressPct}%
                      </span>
                      {proj.overdueTasks > 0 ? (
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          {t.tasks.kpis.overdue}: {proj.overdueTasks}
                        </span>
                      ) : (
                        <span>{proj.targetDate ?? '-'}</span>
                      )}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-[#0057B8] dark:bg-[#0EA5E9]"
                        style={{ width: `${proj.progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Clock className="h-4 w-4 text-amber-600" />
            {t.tasks.charts.upcomingDeadlines}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {upcomingDeadlines.length === 0 ? (
            <EmptyState title={t.tasks.messages.noUpcomingDeadlines} className="py-6" />
          ) : (
            upcomingDeadlines.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTask(item.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 p-2.5 text-left hover:border-[#0EA5E9]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                      {item.taskCode}
                    </span>
                    <StatusBadge
                      status={item.priority}
                      toneOverride={PRIORITY_TONE[item.priority] ?? 'neutral'}
                      label={t.tasks.priorities[item.priority]}
                    />
                  </div>
                  <p className="mt-0.5 truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                    {locale === 'lo' ? item.titleLo : item.titleEn}
                  </p>
                </div>
                <span
                  className={cn(
                    'shrink-0 font-mono text-xs',
                    item.isOverdue
                      ? 'font-bold text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400',
                  )}
                >
                  {item.dueDateLocal ?? '-'}
                </span>
              </button>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

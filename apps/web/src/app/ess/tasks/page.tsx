'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TaskPriorityDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { ExternalLink, FolderKanban, Plus } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, essApi, tasksApi } from '@/lib/api';

const PRIORITIES: TaskPriorityDto[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export default function EssTasksPage() {
  const { t, locale, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const dashQuery = useQuery({
    queryKey: ['ess-tasks-dash'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const tasksConfigQuery = useQuery({
    queryKey: ['ess-tasks-config'],
    queryFn: () => tasksApi.dashboard({ page: 1, pageSize: 20 }),
    enabled: hasPermission('tasks:item:view'),
  });

  const [search, setSearch] = React.useState('');
  const [priorityFilter, setPriorityFilter] = React.useState<TaskPriorityDto | ''>('');
  const [overdueOnly, setOverdueOnly] = React.useState(false);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [titleLo, setTitleLo] = React.useState('');
  const [titleEn, setTitleEn] = React.useState('');
  const [priority, setPriority] = React.useState<TaskPriorityDto>('MEDIUM');
  const [dueDateLocal, setDueDateLocal] = React.useState('');

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const dash = dashQuery.data?.data;
  const statuses = tasksConfigQuery.data?.data?.statuses ?? [];
  const departments = tasksConfigQuery.data?.data?.departments ?? [];

  const filteredTasks = React.useMemo(() => {
    const list = dash?.assignedTasks ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((tk) => {
      if (overdueOnly && !tk.isOverdue) return false;
      if (priorityFilter && tk.priority !== priorityFilter) return false;
      if (q && !`${tk.taskCode} ${tk.titleLo} ${tk.titleEn}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [dash, search, priorityFilter, overdueOnly]);

  const handleStatusChange = async (taskId: string, statusId: string) => {
    setBusyId(taskId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await tasksApi.moveStatus(taskId, { statusId });
      setNotice(t.app.save);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-tasks-dash'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : t.tasks.messages.optimisticRollback,
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('CREATE');
    setErrorMsg(null);
    setNotice(null);
    try {
      const ownDept = departments.find((d) => d.code === dash?.profileSummary?.departmentCode);
      await tasksApi.create({
        titleLo: titleLo.trim(),
        titleEn: titleEn.trim(),
        priority,
        ...(ownDept ? { departmentId: ownDept.id } : {}),
        ...(dueDateLocal ? { dueAtUtc: `${dueDateLocal}T17:00:00+07:00` } : {}),
        ...(dash?.profileSummary?.employeeId
          ? { assigneeEmployeeIds: [dash.profileSummary.employeeId] }
          : {}),
      });
      setTitleLo('');
      setTitleEn('');
      setDueDateLocal('');
      setCreateOpen(false);
      setNotice(t.app.save);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-tasks-dash'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <FolderKanban className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.tasks}
            </h1>
            <p className="text-xs text-slate-500">
              {t.tasks.kpis.overdue}: {dash?.kpis.overdueTasksCount ?? 0}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasPermission('tasks:item:create') ? (
              <Button
                variant="primary"
                className="min-h-[40px]"
                onClick={() => setCreateOpen((prev) => !prev)}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t.tasks.actions.newTask}
              </Button>
            ) : null}
            <Link href="/tasks">
              <Button variant="outline" className="min-h-[40px]">
                {t.ess.actions.openFullModule} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            {notice}
          </div>
        ) : null}

        {createOpen ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">{t.tasks.actions.newTask}</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => void handleCreateTask(e)}
                className="grid grid-cols-1 gap-3 sm:grid-cols-2"
              >
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.tasks.fields.titleLo}</label>
                  <Input
                    value={titleLo}
                    onChange={(e) => setTitleLo(e.target.value)}
                    required
                    minLength={2}
                    className="min-h-[42px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.tasks.fields.titleEn}</label>
                  <Input
                    value={titleEn}
                    onChange={(e) => setTitleEn(e.target.value)}
                    required
                    minLength={2}
                    className="min-h-[42px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.tasks.fields.priority}</label>
                  <Select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriorityDto)}
                    className="min-h-[42px]"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {t.tasks.priorities[p]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.tasks.fields.dueAt}</label>
                  <Input
                    type="date"
                    value={dueDateLocal}
                    onChange={(e) => setDueDateLocal(e.target.value)}
                    className="min-h-[42px]"
                  />
                </div>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button
                    type="submit"
                    variant="primary"
                    className="min-h-[42px]"
                    disabled={busyId === 'CREATE'}
                  >
                    {t.app.save}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-[42px]"
                    onClick={() => setCreateOpen(false)}
                  >
                    {t.app.cancel}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.app.searchPlaceholder}
            className="min-h-[40px] sm:w-64"
          />
          <Select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriorityDto | '')}
            className="min-h-[40px] sm:w-48"
          >
            <option value="">{t.tasks.fields.allPriorities}</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t.tasks.priorities[p]}
              </option>
            ))}
          </Select>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="h-4 w-4"
            />
            <span>{t.tasks.fields.overdueOnly}</span>
          </label>
        </div>

        {dashQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

        {dash ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.tasks.tabs.myTasks} ({filteredTasks.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {filteredTasks.length === 0 ? (
                <EmptyState title={t.tasks.messages.noUpcomingDeadlines} className="py-6" />
              ) : (
                filteredTasks.map((tk) => (
                  <div
                    key={tk.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {tk.taskCode}
                        </span>
                        <Badge
                          tone={
                            tk.priority === 'URGENT' || tk.priority === 'HIGH'
                              ? 'warning'
                              : 'neutral'
                          }
                        >
                          {t.tasks.priorities[tk.priority]}
                        </Badge>
                        {tk.isOverdue ? <Badge tone="danger">{t.tasks.kpis.overdue}</Badge> : null}
                        <StatusBadge
                          status={tk.statusCode}
                          label={locale === 'lo' ? tk.statusNameLo : tk.statusNameEn}
                        />
                      </div>
                      <Link
                        href={`/tasks?taskId=${tk.id}`}
                        className="block truncate text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
                      >
                        {locale === 'lo' ? tk.titleLo : tk.titleEn}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">
                        {tk.departmentCode} · {tk.dueDateLocal ?? '-'} · {tk.progressPct}%
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {statuses.length > 0 && hasPermission('tasks:item:update') ? (
                        <Select
                          value={tk.statusId}
                          disabled={busyId === tk.id}
                          onChange={(e) => void handleStatusChange(tk.id, e.target.value)}
                          aria-label={t.tasks.actions.moveToColumn}
                          className="min-h-[40px] w-44 text-xs"
                        >
                          {statuses.map((st) => (
                            <option key={st.id} value={st.id}>
                              {locale === 'lo' ? st.nameLo : st.nameEn}
                            </option>
                          ))}
                        </Select>
                      ) : null}
                      <Link href={`/tasks?taskId=${tk.id}`}>
                        <Button variant="outline" size="sm" className="min-h-[40px]">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </EssWorkspaceShell>
  );
}

'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  ApiSuccessEnvelope,
  ProjectMemberRoleDto,
  TaskDashboardPayload,
  TaskPriorityDto,
  TaskRecurrenceRuleDto,
  TaskRowDto,
  TaskStatusCategoryDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  Select,
  SkeletonLoader,
  StatusBadge,
  cn,
} from '@moffice/ui';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  FolderKanban,
  GanttChartSquare,
  Kanban,
  ListTodo,
  Lock,
  Percent,
  Play,
  Plus,
  Repeat,
  Settings,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, LineChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { TaskCalendarView } from '@/components/tasks/task-calendar-view';
import { TaskDetailDialog } from '@/components/tasks/task-detail-dialog';
import { TaskGanttView } from '@/components/tasks/task-gantt-view';
import { ApiClientError, downloadProtectedExport, tasksApi } from '@/lib/api';

type TaskWorkspaceView = 'kanban' | 'list' | 'calendar' | 'gantt' | 'my' | 'department';

const PRIORITY_TONE: Record<TaskPriorityDto, 'neutral' | 'info' | 'warning' | 'danger'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  URGENT: 'danger',
};

function TasksDashboardInner() {
  const { locale, t, hasPermission, user } = useAppContext();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'createdAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M06');
  const pageSize = 20;

  const [activeView, setActiveView] = React.useState<TaskWorkspaceView>('kanban');
  const [projectFilter, setProjectFilter] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState<TaskStatusCategoryDto | ''>('');
  const [priorityFilter, setPriorityFilter] = React.useState<TaskPriorityDto | ''>('');
  const [overdueOnly, setOverdueOnly] = React.useState(false);

  const [selectedTaskId, setSelectedTaskId] = React.useState<string | null>(null);
  const [draggingTaskId, setDraggingTaskId] = React.useState<string | null>(null);
  const [dragOverStatusId, setDragOverStatusId] = React.useState<string | null>(null);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [sweeping, setSweeping] = React.useState(false);

  // Sync deep links (?taskId=... & ?projectId=...)
  React.useEffect(() => {
    const deepTaskId = searchParams.get('taskId');
    const deepProjectId = searchParams.get('projectId');
    if (deepTaskId) setSelectedTaskId(deepTaskId);
    if (deepProjectId) setProjectFilter(deepProjectId);
  }, [searchParams]);

  // Create Task modal state
  const [createTaskOpen, setCreateTaskOpen] = React.useState(false);
  const [taskTitleLo, setTaskTitleLo] = React.useState('');
  const [taskTitleEn, setTaskTitleEn] = React.useState('');
  const [taskDescLo, setTaskDescLo] = React.useState('');
  const [taskDescEn, setTaskDescEn] = React.useState('');
  const [taskProjectId, setTaskProjectId] = React.useState('');
  const [taskDeptId, setTaskDeptId] = React.useState('');
  const [taskPriority, setTaskPriority] = React.useState<TaskPriorityDto>('MEDIUM');
  const [taskStartDate, setTaskStartDate] = React.useState(todayStr);
  const [taskDueDate, setTaskDueDate] = React.useState('');
  const [taskRecurrence, setTaskRecurrence] = React.useState<TaskRecurrenceRuleDto>('NONE');
  const [taskRecInterval, setTaskRecInterval] = React.useState(1);
  const [taskRecEnd, setTaskRecEnd] = React.useState('');
  const [taskAssignees, setTaskAssignees] = React.useState<string[]>([]);
  const [taskSubtasksInput, setTaskSubtasksInput] = React.useState('');

  // Create Project modal state
  const [createProjectOpen, setCreateProjectOpen] = React.useState(false);
  const [projCode, setProjCode] = React.useState('');
  const [projNameLo, setProjNameLo] = React.useState('');
  const [projNameEn, setProjNameEn] = React.useState('');
  const [projDeptId, setProjDeptId] = React.useState('');
  const [projStartDate, setProjStartDate] = React.useState(todayStr);
  const [projTargetDate, setProjTargetDate] = React.useState('');
  const [projRestricted, setProjRestricted] = React.useState(false);
  const [projMemberIds, setProjMemberIds] = React.useState<string[]>([]);

  // Manage Project Team modal state
  const [teamProjectId, setTeamProjectId] = React.useState<string | null>(null);
  const [teamDraft, setTeamDraft] = React.useState<
    Array<{ employeeId: string; role: ProjectMemberRoleDto }>
  >([]);

  // Configurable Task Statuses modal state
  const [statusesOpen, setStatusesOpen] = React.useState(false);
  const [newStatusCode, setNewStatusCode] = React.useState('');
  const [newStatusLo, setNewStatusLo] = React.useState('');
  const [newStatusEn, setNewStatusEn] = React.useState('');
  const [newStatusCat, setNewStatusCat] = React.useState<TaskStatusCategoryDto>('IN_PROGRESS');
  const [newStatusColor, setNewStatusColor] = React.useState('#0EA5E9');
  const [newStatusSort, setNewStatusSort] = React.useState(10);

  const scopeView: 'ALL' | 'MY' | 'DEPARTMENT' =
    activeView === 'my' ? 'MY' : activeView === 'department' ? 'DEPARTMENT' : 'ALL';

  const effectiveDepartmentId =
    filters.crossFilterKey === 'departmentId'
      ? filters.crossFilterValue
      : activeView === 'department' && !filters.departmentId && user?.departmentId
        ? user.departmentId
        : filters.departmentId;

  const queryParams = React.useMemo(
    () => ({
      from: filters.from || undefined,
      to: filters.to || undefined,
      departmentId: effectiveDepartmentId || undefined,
      projectId: projectFilter || undefined,
      category: categoryFilter || undefined,
      priority: priorityFilter || undefined,
      overdueOnly: overdueOnly || undefined,
      scopeView,
      q: filters.search || undefined,
      sortBy: filters.sortBy,
      sortDir: filters.sortDir,
      page: filters.page,
      pageSize,
    }),
    [
      filters.from,
      filters.to,
      effectiveDepartmentId,
      projectFilter,
      categoryFilter,
      priorityFilter,
      overdueOnly,
      scopeView,
      filters.search,
      filters.sortBy,
      filters.sortDir,
      filters.page,
    ],
  );

  const dashboardQuery = useQuery({
    queryKey: ['tasks-dashboard', queryParams],
    queryFn: () => tasksApi.dashboard(queryParams),
  });

  const detailQuery = useQuery({
    queryKey: ['tasks-detail', selectedTaskId],
    queryFn: () => tasksApi.getDetail(selectedTaskId!),
    enabled: Boolean(selectedTaskId),
  });

  const payload = dashboardQuery.data?.data;

  React.useEffect(() => {
    const fallbackDeptId = payload?.departments[0]?.id;
    if (fallbackDeptId && !taskDeptId) {
      setTaskDeptId(user?.departmentId ?? fallbackDeptId);
    }
    if (fallbackDeptId && !projDeptId) {
      setProjDeptId(user?.departmentId ?? fallbackDeptId);
    }
  }, [payload, taskDeptId, projDeptId, user?.departmentId]);

  const moveStatusMutation = useMutation({
    mutationFn: (vars: { taskId: string; statusId: string }) =>
      tasksApi.moveStatus(vars.taskId, { statusId: vars.statusId }),
    onMutate: async (vars) => {
      setBannerError(null);
      setBannerNotice(null);
      await queryClient.cancelQueries({ queryKey: ['tasks-dashboard'] });
      const snapshots = queryClient.getQueriesData<ApiSuccessEnvelope<TaskDashboardPayload>>({
        queryKey: ['tasks-dashboard'],
      });

      queryClient.setQueriesData<ApiSuccessEnvelope<TaskDashboardPayload>>(
        { queryKey: ['tasks-dashboard'] },
        (old) => {
          if (!old) return old;
          const nextStatus = old.data.statuses.find((s) => s.id === vars.statusId);
          if (!nextStatus) return old;

          const patchTask = (tk: TaskRowDto): TaskRowDto =>
            tk.id === vars.taskId
              ? {
                  ...tk,
                  statusId: nextStatus.id,
                  statusCode: nextStatus.code,
                  statusNameLo: nextStatus.nameLo,
                  statusNameEn: nextStatus.nameEn,
                  statusCategory: nextStatus.category,
                  statusColorHex: nextStatus.colorHex,
                  progressPct: nextStatus.category === 'COMPLETED' ? 100 : tk.progressPct,
                }
              : tk;

          const updatedTasks = old.data.tasks.map(patchTask);
          const updatedTableItems = old.data.table.items.map(patchTask);
          const todoCount = updatedTasks.filter((t2) => t2.statusCategory === 'TODO').length;
          const inProgressCount = updatedTasks.filter(
            (t2) => t2.statusCategory === 'IN_PROGRESS',
          ).length;
          const inReviewCount = updatedTasks.filter(
            (t2) => t2.statusCategory === 'IN_REVIEW',
          ).length;
          const completedCount = updatedTasks.filter(
            (t2) => t2.statusCategory === 'COMPLETED',
          ).length;
          const totalTasks = updatedTasks.length;
          const completionRatePercent =
            totalTasks > 0 ? Number(((completedCount / totalTasks) * 100).toFixed(1)) : 0;

          return {
            ...old,
            data: {
              ...old.data,
              tasks: updatedTasks,
              table: { ...old.data.table, items: updatedTableItems },
              summary: {
                ...old.data.summary,
                todoCount,
                inProgressCount,
                inReviewCount,
                completedCount,
                completionRatePercent,
              },
            },
          };
        },
      );

      return { snapshots };
    },
    onError: (err, _vars, context) => {
      if (context?.snapshots) {
        for (const [key, data] of context.snapshots) {
          queryClient.setQueryData(key, data);
        }
      }
      const detail = err instanceof ApiClientError ? err.message : '';
      setBannerError(
        detail
          ? `${t.tasks.messages.optimisticRollback} (${detail})`
          : t.tasks.messages.optimisticRollback,
      );
    },
    onSettled: (_data, _error, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks-detail', vars.taskId] });
    },
  });

  const handleMoveStatus = async (taskId: string, statusId: string) => {
    await moveStatusMutation.mutateAsync({ taskId, statusId });
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    const subtasks = taskSubtasksInput
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => ({ titleLo: line, titleEn: line }));

    try {
      await tasksApi.create({
        projectId: taskProjectId || null,
        departmentId: taskDeptId || undefined,
        titleLo: taskTitleLo.trim(),
        titleEn: taskTitleEn.trim(),
        descriptionLo: taskDescLo.trim() || undefined,
        descriptionEn: taskDescEn.trim() || undefined,
        priority: taskPriority,
        startAtUtc: new Date(`${taskStartDate}T08:00:00+07:00`).toISOString(),
        dueAtUtc: taskDueDate ? new Date(`${taskDueDate}T17:00:00+07:00`).toISOString() : null,
        recurrenceRule: taskRecurrence,
        recurrenceInterval: taskRecInterval,
        recurrenceEndDate: taskRecEnd || null,
        assigneeEmployeeIds: taskAssignees,
        leadEmployeeId: taskAssignees[0] ?? null,
        subtasks,
      });
      setCreateTaskOpen(false);
      setTaskTitleLo('');
      setTaskTitleEn('');
      setTaskDescLo('');
      setTaskDescEn('');
      setTaskSubtasksInput('');
      setTaskAssignees([]);
      await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    try {
      await tasksApi.createProject({
        ...(projCode.trim() ? { code: projCode.trim().toUpperCase() } : {}),
        nameLo: projNameLo.trim(),
        nameEn: projNameEn.trim(),
        departmentId: projDeptId,
        startDate: projStartDate,
        targetDate: projTargetDate || null,
        isRestricted: projRestricted,
        members: projMemberIds.map((empId, idx) => ({
          employeeId: empId,
          role: idx === 0 ? 'LEAD' : 'MEMBER',
        })),
      });
      setCreateProjectOpen(false);
      setProjCode('');
      setProjNameLo('');
      setProjNameEn('');
      setProjMemberIds([]);
      setProjRestricted(false);
      await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleSaveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamProjectId) return;
    setBannerError(null);
    try {
      await tasksApi.upsertProjectMembers(teamProjectId, teamDraft);
      setTeamProjectId(null);
      await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleCreateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    try {
      await tasksApi.createStatus({
        code: newStatusCode.trim().toUpperCase(),
        nameLo: newStatusLo.trim(),
        nameEn: newStatusEn.trim(),
        category: newStatusCat,
        colorHex: newStatusColor,
        sortOrder: newStatusSort,
      });
      setNewStatusCode('');
      setNewStatusLo('');
      setNewStatusEn('');
      await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleRunSweep = async () => {
    setSweeping(true);
    setBannerError(null);
    try {
      await tasksApi.runSweep();
      setBannerNotice(t.tasks.messages.sweepCompleted);
      await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSweeping(false);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/tasks/export',
        {
          format,
          locale,
          from: filters.from || undefined,
          to: filters.to || undefined,
          departmentId: effectiveDepartmentId || undefined,
          projectId: projectFilter || undefined,
          category: categoryFilter || undefined,
          priority: priorityFilter || undefined,
          scopeView,
          overdueOnly: overdueOnly || undefined,
          q: filters.search || undefined,
        },
        `moffice-m06.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const resetAllTaskFilters = () => {
    setProjectFilter('');
    setCategoryFilter('');
    setPriorityFilter('');
    setOverdueOnly(false);
    resetAllFilters();
  };

  const columns = React.useMemo<ColumnDef<TaskRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'taskCode',
        header: t.tasks.fields.taskCode,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setSelectedTaskId(row.original.id)}
            className="text-left font-mono text-xs font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
          >
            {row.original.taskCode}
          </button>
        ),
      },
      {
        accessorKey: 'titleEn',
        header: t.tasks.fields.titleEn,
        cell: ({ row }) => (
          <div className="max-w-xs">
            <div className="truncate font-medium">
              {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {row.original.departmentCode}
              {row.original.projectCode ? ` · ${row.original.projectCode}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: t.tasks.fields.status,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge
              status={row.original.statusCode}
              label={locale === 'lo' ? row.original.statusNameLo : row.original.statusNameEn}
            />
            {row.original.isOverdue ? <Badge tone="danger">{t.tasks.kpis.overdue}</Badge> : null}
          </div>
        ),
      },
      {
        accessorKey: 'priority',
        header: t.tasks.fields.priority,
        cell: ({ row }) => (
          <Badge tone={PRIORITY_TONE[row.original.priority]}>
            {t.tasks.priorities[row.original.priority]}
          </Badge>
        ),
      },
      {
        accessorKey: 'progressPct',
        header: t.tasks.fields.progress,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <div className="h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                style={{ width: `${row.original.progressPct}%` }}
                className="h-full bg-[#0057B8] dark:bg-[#0EA5E9]"
              />
            </div>
            <span className="font-mono text-xs">{row.original.progressPct}%</span>
          </div>
        ),
      },
      {
        accessorKey: 'dueAtUtc',
        header: t.tasks.fields.dueAt,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.dueDateLocal ?? '-'}</span>
        ),
      },
      {
        id: 'assignees',
        header: t.tasks.fields.assignees,
        cell: ({ row }) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {row.original.assignees.length > 0
              ? row.original.assignees
                  .slice(0, 2)
                  .map((a) => (locale === 'lo' ? a.fullNameLo : a.fullNameEn))
                  .join(', ') +
                (row.original.assignees.length > 2 ? ` +${row.original.assignees.length - 2}` : '')
              : '-'}
          </span>
        ),
      },
    ],
    [locale, t],
  );

  const activeStatuses = React.useMemo(
    () =>
      (payload?.statuses ?? []).filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
    [payload?.statuses],
  );

  const visibleTasks = payload?.tasks ?? [];

  return (
    <div className="space-y-4">
      {bannerError ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          {bannerError}
        </div>
      ) : null}
      {bannerNotice ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
          {bannerNotice}
        </div>
      ) : null}

      <DashboardLayout
        title={t.tasks.title}
        subtitle={t.tasks.subtitle}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        lastUpdatedFormatted={
          dashboardQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(dashboardQuery.data.meta.lastUpdatedUtc, locale)
            : '-'
        }
        onRefresh={() => void dashboardQuery.refetch()}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={
          dashboardQuery.error instanceof ApiClientError
            ? dashboardQuery.error.message
            : dashboardQuery.error
              ? t.app.retry
              : null
        }
        errorTitle={t.app.retry}
        retryLabel={t.app.retry}
        widgetCustomization={{
          widgets: [
            { id: 'charts-dept', label: t.tasks.charts.departmentWorkload },
            { id: 'charts-trend', label: t.tasks.charts.completionTrend },
            { id: 'charts-employee', label: t.tasks.charts.employeeWorkload },
            { id: 'widgets-projects', label: t.tasks.charts.projectProgress },
            { id: 'widgets-deadlines', label: t.tasks.charts.upcomingDeadlines },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            save: t.app.save,
            cancel: t.app.cancel,
            resetDefault: t.components.widgets.resetDefault,
            compactMode: t.components.widgets.compactMode,
          },
        }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('tasks:item:create') ? (
              <Button size="sm" onClick={() => setCreateTaskOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.tasks.actions.newTask}
              </Button>
            ) : null}
            {hasPermission('tasks:item:manage') ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setCreateProjectOpen(true)}>
                  <FolderKanban className="mr-1.5 h-3.5 w-3.5" />
                  {t.tasks.actions.newProject}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setStatusesOpen(true)}>
                  <Settings className="mr-1.5 h-3.5 w-3.5" />
                  {t.tasks.actions.manageStatuses}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sweeping}
                  onClick={() => void handleRunSweep()}
                >
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  {t.tasks.actions.runSweep}
                </Button>
              </>
            ) : null}
            {hasPermission('tasks:item:export') ? (
              <ExportMenu
                onExport={(fmt) => void handleExport(fmt)}
                exporting={exporting}
                labels={{
                  button: t.components.exportMenu.label,
                  exporting: t.components.exportMenu.exporting,
                  excel: t.app.exportExcel,
                  excelDesc: t.components.exportMenu.excelDesc,
                  pdf: t.app.exportPdf,
                  pdfDesc: t.components.exportMenu.pdfDesc,
                }}
              />
            ) : null}
          </div>
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeFilter
              from={filters.from}
              to={filters.to}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(next) => updateFilters({ from: next.from, to: next.to, page: 1 })}
            />
            <DepartmentFilter
              value={effectiveDepartmentId}
              onChange={(val) =>
                updateFilters({
                  departmentId: val,
                  crossFilterKey: '',
                  crossFilterValue: '',
                  page: 1,
                })
              }
              departments={payload?.departments ?? []}
              locale={locale}
              allLabel={t.app.allDepartments}
            />
            <Select
              value={projectFilter}
              onChange={(e) => {
                setProjectFilter(e.target.value);
                updateFilters({ page: 1 });
              }}
              className="w-48"
            >
              <option value="">{t.tasks.fields.allProjects}</option>
              {(payload?.projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {locale === 'lo' ? p.nameLo : p.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as TaskPriorityDto | '')}
              className="w-40"
            >
              <option value="">{t.tasks.fields.allPriorities}</option>
              {(Object.keys(t.tasks.priorities) as TaskPriorityDto[]).map((p) => (
                <option key={p} value={p}>
                  {t.tasks.priorities[p]}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant={overdueOnly ? 'danger' : 'outline'}
              onClick={() => setOverdueOnly((v) => !v)}
            >
              <AlertTriangle className="mr-1 h-3.5 w-3.5" />
              {t.tasks.fields.overdueOnly}
            </Button>
            {projectFilter ||
            categoryFilter ||
            priorityFilter ||
            overdueOnly ||
            filters.departmentId ||
            filters.from ||
            filters.to ||
            filters.crossFilterKey ? (
              <Button size="sm" variant="ghost" onClick={resetAllTaskFilters}>
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          payload ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
              <KpiCard
                id="total-tasks"
                label={t.tasks.kpis.total}
                value={payload.summary.totalTasks}
                locale={locale}
                icon={<ListTodo className="h-4 w-4" />}
                active={!categoryFilter && !overdueOnly}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setCategoryFilter('');
                  setOverdueOnly(false);
                }}
              />
              <KpiCard
                id="todo"
                label={t.tasks.kpis.todo}
                value={payload.summary.todoCount}
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                active={categoryFilter === 'TODO'}
                compact={prefs.compactDensity}
                onDrillDown={() => setCategoryFilter((prev) => (prev === 'TODO' ? '' : 'TODO'))}
              />
              <KpiCard
                id="in-progress"
                label={t.tasks.kpis.inProgress}
                value={payload.summary.inProgressCount}
                locale={locale}
                icon={<Play className="h-4 w-4" />}
                active={categoryFilter === 'IN_PROGRESS'}
                compact={prefs.compactDensity}
                onDrillDown={() =>
                  setCategoryFilter((prev) => (prev === 'IN_PROGRESS' ? '' : 'IN_PROGRESS'))
                }
              />
              <KpiCard
                id="in-review"
                label={t.tasks.kpis.inReview}
                value={payload.summary.inReviewCount}
                locale={locale}
                icon={<BarChart3 className="h-4 w-4" />}
                active={categoryFilter === 'IN_REVIEW'}
                compact={prefs.compactDensity}
                onDrillDown={() =>
                  setCategoryFilter((prev) => (prev === 'IN_REVIEW' ? '' : 'IN_REVIEW'))
                }
              />
              <KpiCard
                id="completed"
                label={t.tasks.kpis.completed}
                value={payload.summary.completedCount}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                active={categoryFilter === 'COMPLETED'}
                compact={prefs.compactDensity}
                onDrillDown={() =>
                  setCategoryFilter((prev) => (prev === 'COMPLETED' ? '' : 'COMPLETED'))
                }
              />
              <KpiCard
                id="overdue"
                label={t.tasks.kpis.overdue}
                value={payload.summary.overdueCount}
                locale={locale}
                icon={<AlertTriangle className="h-4 w-4" />}
                active={overdueOnly}
                compact={prefs.compactDensity}
                onDrillDown={() => setOverdueOnly((v) => !v)}
              />
              <KpiCard
                id="completion-rate"
                label={t.tasks.kpis.completionRate}
                value={payload.summary.completionRatePercent}
                unit="percent"
                locale={locale}
                icon={<Percent className="h-4 w-4" />}
                compact={prefs.compactDensity}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {prefs.isWidgetVisible('charts-dept') ? (
                  <StackedBarChart
                    title={t.tasks.charts.departmentWorkload}
                    categories={payload.charts.departmentWorkload.map((d) => d.code)}
                    activeFilterBadge={
                      filters.crossFilterKey === 'departmentId' ? filters.crossFilterValue : null
                    }
                    series={[
                      {
                        name: t.tasks.categories.TODO,
                        data: payload.charts.departmentWorkload.map((d) => d.todo),
                        color: '#64748B',
                      },
                      {
                        name: t.tasks.categories.IN_PROGRESS,
                        data: payload.charts.departmentWorkload.map((d) => d.inProgress),
                        color: '#0057B8',
                      },
                      {
                        name: t.tasks.categories.IN_REVIEW,
                        data: payload.charts.departmentWorkload.map((d) => d.inReview),
                        color: '#F59E0B',
                      },
                      {
                        name: t.tasks.categories.COMPLETED,
                        data: payload.charts.departmentWorkload.map((d) => d.completed),
                        color: '#10B981',
                      },
                    ]}
                    onPointClick={(pt) => {
                      const dept = payload.charts.departmentWorkload[pt.dataIndex];
                      if (!dept) return;
                      updateFilters({
                        crossFilterKey: 'departmentId',
                        crossFilterValue: dept.departmentId,
                        page: 1,
                      });
                    }}
                  />
                ) : null}

                {prefs.isWidgetVisible('charts-trend') ? (
                  <LineChart
                    title={t.tasks.charts.completionTrend}
                    categories={payload.charts.completionTrend.map((d) => d.date.slice(5))}
                    series={[
                      {
                        name: t.tasks.charts.createdSeries,
                        data: payload.charts.completionTrend.map((d) => d.created),
                        color: '#0EA5E9',
                      },
                      {
                        name: t.tasks.charts.completedSeries,
                        data: payload.charts.completionTrend.map((d) => d.completed),
                        color: '#10B981',
                      },
                    ]}
                  />
                ) : null}

                {prefs.isWidgetVisible('charts-employee') ? (
                  payload.canViewEmployeeWorkload ? (
                    <BarChart
                      title={t.tasks.charts.employeeWorkload}
                      horizontal
                      categories={payload.charts.employeeWorkload.map((e) =>
                        locale === 'lo' ? e.fullNameLo : e.fullNameEn,
                      )}
                      data={payload.charts.employeeWorkload.map((e) => ({
                        name: locale === 'lo' ? e.fullNameLo : e.fullNameEn,
                        value: e.activeCount,
                        color: e.overdueCount > 0 ? '#EF4444' : '#0057B8',
                      }))}
                    />
                  ) : (
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-sm font-semibold">
                          {t.tasks.charts.employeeWorkload}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="flex items-center gap-2 text-xs text-slate-500">
                        <ShieldAlert className="h-4 w-4 text-amber-500" />
                        <span>{t.tasks.charts.employeeWorkloadRestricted}</span>
                      </CardContent>
                    </Card>
                  )
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {prefs.isWidgetVisible('widgets-projects') ? (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold">
                        {t.tasks.charts.projectProgress} ({payload.projects.length})
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {payload.projects.length === 0 ? (
                        <EmptyState title={t.tasks.messages.noProjects} className="py-4" />
                      ) : (
                        payload.projects.slice(0, 6).map((proj) => (
                          <div
                            key={proj.id}
                            className="rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setProjectFilter((prev) => (prev === proj.id ? '' : proj.id))
                                }
                                className="flex items-center gap-1.5 text-left font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                              >
                                <span className="font-mono">{proj.code}</span>
                                <span>{locale === 'lo' ? proj.nameLo : proj.nameEn}</span>
                                {proj.isRestricted ? (
                                  <Lock className="h-3 w-3 text-amber-600" />
                                ) : null}
                              </button>
                              <div className="flex items-center gap-1.5">
                                <Badge tone="neutral">
                                  {proj.completedTasks}/{proj.totalTasks}
                                </Badge>
                                <span className="font-mono font-bold">{proj.progressPct}%</span>
                                {hasPermission('tasks:item:manage') ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setTeamProjectId(proj.id);
                                      setTeamDraft(
                                        proj.members.map((m) => ({
                                          employeeId: m.employeeId,
                                          role: m.role,
                                        })),
                                      );
                                    }}
                                  >
                                    <Users className="h-3.5 w-3.5" />
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                              <div
                                style={{ width: `${proj.progressPct}%` }}
                                className="h-full bg-[#0057B8] dark:bg-[#0EA5E9]"
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                ) : null}

                {prefs.isWidgetVisible('widgets-deadlines') ? (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold">
                        {t.tasks.charts.upcomingDeadlines}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {payload.upcomingDeadlines.length === 0 ? (
                        <EmptyState title={t.tasks.messages.noUpcomingDeadlines} className="py-4" />
                      ) : (
                        payload.upcomingDeadlines.map((tk) => (
                          <button
                            key={tk.id}
                            type="button"
                            onClick={() => setSelectedTaskId(tk.id)}
                            className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                                {tk.taskCode}
                              </span>{' '}
                              <span className="truncate font-medium">
                                {locale === 'lo' ? tk.titleLo : tk.titleEn}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {tk.isOverdue ? (
                                <Badge tone="danger">{t.tasks.kpis.overdue}</Badge>
                              ) : null}
                              <span className="font-mono text-[11px]">
                                {tk.dueDateLocal ?? '-'}
                              </span>
                            </div>
                          </button>
                        ))
                      )}
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            </div>
          ) : null
        }
      >
        {/* 6 Interactive Task Views Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['kanban', t.tasks.tabs.kanban, Kanban],
                ['list', t.tasks.tabs.list, ListTodo],
                ['calendar', t.tasks.tabs.calendar, Calendar],
                ['gantt', t.tasks.tabs.gantt, GanttChartSquare],
                ['my', t.tasks.tabs.myTasks, Users],
                ['department', t.tasks.tabs.departmentTasks, FolderKanban],
              ] as const
            ).map(([viewKey, label, Icon]) => (
              <Button
                key={viewKey}
                size="sm"
                variant={activeView === viewKey ? 'primary' : 'outline'}
                onClick={() => {
                  setActiveView(viewKey);
                  updateFilters({ page: 1 });
                }}
              >
                <Icon className="mr-1.5 h-3.5 w-3.5" />
                {label}
              </Button>
            ))}
          </div>
          {activeView === 'kanban' ? (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t.tasks.actions.dragHint}
            </span>
          ) : null}
        </div>

        {/* View 1: Kanban Board with HTML5 Drag & Drop + Optimistic Updates */}
        {activeView === 'kanban' ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {activeStatuses.map((col) => {
              const colTasks = visibleTasks.filter((tk) => tk.statusId === col.id);
              const isDropTarget = dragOverStatusId === col.id;
              return (
                <div
                  key={col.id}
                  data-kanban-column={col.code}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverStatusId !== col.id) setDragOverStatusId(col.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverStatusId === col.id) setDragOverStatusId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const tid = e.dataTransfer.getData('text/plain') || draggingTaskId;
                    setDragOverStatusId(null);
                    setDraggingTaskId(null);
                    if (tid) {
                      const sourceTask = visibleTasks.find((tk) => tk.id === tid);
                      if (sourceTask && sourceTask.statusId !== col.id) {
                        void handleMoveStatus(tid, col.id);
                      }
                    }
                  }}
                  className={cn(
                    'flex min-h-[340px] flex-col rounded-2xl border bg-slate-50/70 p-3 transition dark:bg-slate-900/50',
                    isDropTarget
                      ? 'border-[#0057B8] ring-2 ring-[#0EA5E9] dark:border-[#0EA5E9]'
                      : 'border-slate-200 dark:border-slate-800',
                  )}
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: col.colorHex }}
                      />
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {locale === 'lo' ? col.nameLo : col.nameEn}
                      </span>
                    </div>
                    <Badge tone="neutral">{colTasks.length}</Badge>
                  </div>

                  <div className="flex-1 space-y-2">
                    {colTasks.map((tk) => (
                      <div
                        key={tk.id}
                        draggable={hasPermission('tasks:item:update')}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', tk.id);
                          setDraggingTaskId(tk.id);
                        }}
                        onDragEnd={() => {
                          setDraggingTaskId(null);
                          setDragOverStatusId(null);
                        }}
                        className="cursor-grab rounded-xl border border-slate-200 bg-white p-2.5 text-xs shadow-sm transition hover:border-[#0EA5E9] active:cursor-grabbing dark:border-slate-800 dark:bg-slate-950"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedTaskId(tk.id)}
                            className="font-mono text-[11px] font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                          >
                            {tk.taskCode}
                          </button>
                          <div className="flex items-center gap-1">
                            {tk.isOverdue ? (
                              <Badge tone="danger">{t.tasks.kpis.overdue}</Badge>
                            ) : null}
                            <Badge tone={PRIORITY_TONE[tk.priority]}>
                              {t.tasks.priorities[tk.priority]}
                            </Badge>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedTaskId(tk.id)}
                          className="mt-1 block w-full text-left font-semibold text-slate-900 hover:text-[#0057B8] dark:text-slate-100"
                        >
                          {locale === 'lo' ? tk.titleLo : tk.titleEn}
                        </button>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                          <span>
                            {tk.departmentCode}
                            {tk.dueDateLocal ? ` · ${tk.dueDateLocal}` : ''}
                          </span>
                          <span className="font-mono">{tk.progressPct}%</span>
                        </div>

                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            style={{ width: `${tk.progressPct}%` }}
                            className="h-full bg-[#0057B8] dark:bg-[#0EA5E9]"
                          />
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-1 text-[11px] text-slate-500">
                          <div className="flex items-center gap-1.5">
                            {tk.subtasksTotal > 0 ? (
                              <span>
                                {tk.subtasksCompleted}/{tk.subtasksTotal}
                              </span>
                            ) : null}
                            {tk.recurrenceRule !== 'NONE' ? <Repeat className="h-3 w-3" /> : null}
                          </div>
                          {hasPermission('tasks:item:update') ? (
                            <Select
                              value={tk.statusId}
                              aria-label={t.tasks.actions.moveToColumn}
                              onChange={(e) => {
                                if (e.target.value !== tk.statusId) {
                                  void handleMoveStatus(tk.id, e.target.value);
                                }
                              }}
                              className="h-7 w-28 text-[11px]"
                            >
                              {activeStatuses.map((st) => (
                                <option key={st.id} value={st.id}>
                                  {locale === 'lo' ? st.nameLo : st.nameEn}
                                </option>
                              ))}
                            </Select>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* View 2 / 5 / 6: List View, My Tasks & Department Tasks Table */}
        {activeView === 'list' || activeView === 'my' || activeView === 'department' ? (
          <DataTable
            data={payload?.table.items ?? []}
            columns={columns}
            page={payload?.table.page ?? 1}
            pageSize={payload?.table.pageSize ?? pageSize}
            total={payload?.table.total ?? 0}
            onPageChange={(nextPage) => updateFilters({ page: nextPage })}
            searchValue={filters.search}
            onSearchChange={(q) => updateFilters({ search: q, page: 1 })}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            sortableColumnIds={['taskCode', 'priority', 'progressPct', 'dueAtUtc']}
            onSortChange={(colId, dir) => updateFilters({ sortBy: colId, sortDir: dir, page: 1 })}
            isLoading={dashboardQuery.isLoading}
          />
        ) : null}

        {/* View 3: Calendar View */}
        {activeView === 'calendar' ? (
          <TaskCalendarView tasks={visibleTasks} onSelectTask={(id) => setSelectedTaskId(id)} />
        ) : null}

        {/* View 4: Gantt Timeline */}
        {activeView === 'gantt' ? (
          <TaskGanttView tasks={visibleTasks} onSelectTask={(id) => setSelectedTaskId(id)} />
        ) : null}
      </DashboardLayout>

      {/* Task Detail Drawer / Modal */}
      <TaskDetailDialog
        taskDetail={detailQuery.data?.data ?? null}
        statuses={payload?.statuses ?? []}
        allTasks={payload?.tasks ?? []}
        employees={payload?.employeesForAssignment ?? []}
        onClose={() => setSelectedTaskId(null)}
        onMoveStatus={handleMoveStatus}
        onRefresh={async (taskId) => {
          await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
          await queryClient.invalidateQueries({ queryKey: ['tasks-detail', taskId] });
        }}
        onDeleted={async () => {
          await queryClient.invalidateQueries({ queryKey: ['tasks-dashboard'] });
        }}
      />

      {/* Create Task Dialog */}
      <FormDialog
        open={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
        closeLabel={t.app.cancel}
        maxWidthClass="max-w-2xl"
        title={t.tasks.actions.newTask}
      >
        <form onSubmit={(e) => void handleCreateTask(e)} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              required
              value={taskTitleLo}
              onChange={(e) => setTaskTitleLo(e.target.value)}
              placeholder={t.tasks.fields.titleLo}
            />
            <Input
              required
              value={taskTitleEn}
              onChange={(e) => setTaskTitleEn(e.target.value)}
              placeholder={t.tasks.fields.titleEn}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              value={taskDescLo}
              onChange={(e) => setTaskDescLo(e.target.value)}
              placeholder={t.tasks.fields.descriptionLo}
            />
            <Input
              value={taskDescEn}
              onChange={(e) => setTaskDescEn(e.target.value)}
              placeholder={t.tasks.fields.descriptionEn}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Select value={taskProjectId} onChange={(e) => setTaskProjectId(e.target.value)}>
              <option value="">{t.tasks.fields.noProject}</option>
              {(payload?.projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {locale === 'lo' ? p.nameLo : p.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={taskDeptId}
              disabled={Boolean(taskProjectId)}
              onChange={(e) => setTaskDeptId(e.target.value)}
            >
              {(payload?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as TaskPriorityDto)}
            >
              {(Object.keys(t.tasks.priorities) as TaskPriorityDto[]).map((p) => (
                <option key={p} value={p}>
                  {t.tasks.priorities[p]}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-500">{t.tasks.fields.startAt}</span>
              <Input
                type="date"
                value={taskStartDate}
                onChange={(e) => setTaskStartDate(e.target.value)}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-500">{t.tasks.fields.dueAt}</span>
              <Input
                type="date"
                value={taskDueDate}
                onChange={(e) => setTaskDueDate(e.target.value)}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-500">{t.tasks.fields.recurrence}</span>
              <Select
                value={taskRecurrence}
                onChange={(e) => setTaskRecurrence(e.target.value as TaskRecurrenceRuleDto)}
              >
                {(Object.keys(t.tasks.recurrenceRules) as TaskRecurrenceRuleDto[]).map((r) => (
                  <option key={r} value={r}>
                    {t.tasks.recurrenceRules[r]}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {taskRecurrence !== 'NONE' ? (
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                min={1}
                value={taskRecInterval}
                onChange={(e) => setTaskRecInterval(Number(e.target.value) || 1)}
                placeholder={t.tasks.fields.recurrenceInterval}
              />
              <Input
                type="date"
                value={taskRecEnd}
                onChange={(e) => setTaskRecEnd(e.target.value)}
              />
            </div>
          ) : null}

          <div className="space-y-1">
            <div className="font-semibold">{t.tasks.fields.assignees}</div>
            <div className="grid max-h-32 grid-cols-2 gap-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
              {(payload?.employeesForAssignment ?? []).map((emp) => (
                <label key={emp.id} className="flex items-center gap-1.5 truncate">
                  <input
                    type="checkbox"
                    checked={taskAssignees.includes(emp.id)}
                    onChange={() =>
                      setTaskAssignees((prev) =>
                        prev.includes(emp.id)
                          ? prev.filter((id) => id !== emp.id)
                          : [...prev, emp.id],
                      )
                    }
                  />
                  <span className="truncate">
                    {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <textarea
            rows={2}
            value={taskSubtasksInput}
            onChange={(e) => setTaskSubtasksInput(e.target.value)}
            placeholder={t.tasks.fields.subtasks}
            className="w-full rounded-xl border border-slate-200 bg-transparent px-3 py-2 text-xs dark:border-slate-800"
          />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateTaskOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit">{t.app.save}</Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Project Dialog */}
      <FormDialog
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        closeLabel={t.app.cancel}
        title={t.tasks.actions.newProject}
      >
        <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-3 text-xs">
          <Input
            value={projCode}
            onChange={(e) => setProjCode(e.target.value)}
            placeholder={t.tasks.fields.projectCode}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              required
              value={projNameLo}
              onChange={(e) => setProjNameLo(e.target.value)}
              placeholder={t.tasks.fields.titleLo}
            />
            <Input
              required
              value={projNameEn}
              onChange={(e) => setProjNameEn(e.target.value)}
              placeholder={t.tasks.fields.titleEn}
            />
          </div>
          <Select value={projDeptId} onChange={(e) => setProjDeptId(e.target.value)}>
            {(payload?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <Input
              required
              type="date"
              value={projStartDate}
              onChange={(e) => setProjStartDate(e.target.value)}
            />
            <Input
              type="date"
              value={projTargetDate}
              onChange={(e) => setProjTargetDate(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={projRestricted}
              onChange={(e) => setProjRestricted(e.target.checked)}
            />
            <span>{t.tasks.fields.restrictedProject}</span>
          </label>
          <div className="grid max-h-32 grid-cols-2 gap-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
            {(payload?.employeesForAssignment ?? []).map((emp) => (
              <label key={emp.id} className="flex items-center gap-1.5 truncate">
                <input
                  type="checkbox"
                  checked={projMemberIds.includes(emp.id)}
                  onChange={() =>
                    setProjMemberIds((prev) =>
                      prev.includes(emp.id)
                        ? prev.filter((id) => id !== emp.id)
                        : [...prev, emp.id],
                    )
                  }
                />
                <span className="truncate">
                  {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateProjectOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit">{t.app.save}</Button>
          </div>
        </form>
      </FormDialog>

      {/* Manage Project Team Dialog */}
      <FormDialog
        open={Boolean(teamProjectId)}
        onClose={() => setTeamProjectId(null)}
        closeLabel={t.app.cancel}
        title={t.tasks.actions.editTeam}
      >
        <form onSubmit={(e) => void handleSaveTeam(e)} className="space-y-3 text-xs">
          <div className="max-h-60 space-y-1.5 overflow-y-auto">
            {(payload?.employeesForAssignment ?? []).map((emp) => {
              const member = teamDraft.find((m) => m.employeeId === emp.id);
              return (
                <div
                  key={emp.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-800"
                >
                  <label className="flex items-center gap-2 truncate">
                    <input
                      type="checkbox"
                      checked={Boolean(member)}
                      onChange={() =>
                        setTeamDraft((prev) =>
                          member
                            ? prev.filter((m) => m.employeeId !== emp.id)
                            : [...prev, { employeeId: emp.id, role: 'MEMBER' }],
                        )
                      }
                    />
                    <span className="truncate">
                      {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                    </span>
                  </label>
                  {member ? (
                    <Select
                      value={member.role}
                      className="h-7 w-32"
                      onChange={(e) =>
                        setTeamDraft((prev) =>
                          prev.map((m) =>
                            m.employeeId === emp.id
                              ? { ...m, role: e.target.value as ProjectMemberRoleDto }
                              : m,
                          ),
                        )
                      }
                    >
                      {(Object.keys(t.tasks.memberRoles) as ProjectMemberRoleDto[]).map((r) => (
                        <option key={r} value={r}>
                          {t.tasks.memberRoles[r]}
                        </option>
                      ))}
                    </Select>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTeamProjectId(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit">{t.app.save}</Button>
          </div>
        </form>
      </FormDialog>

      {/* Configure Kanban Task Statuses Dialog */}
      <FormDialog
        open={statusesOpen}
        onClose={() => setStatusesOpen(false)}
        closeLabel={t.app.close}
        title={t.tasks.actions.manageStatuses}
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-1.5">
            {(payload?.statuses ?? []).map((st) => (
              <div
                key={st.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-800"
              >
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: st.colorHex }} />
                  <span className="font-mono font-bold">{st.code}</span>
                  <span>{locale === 'lo' ? st.nameLo : st.nameEn}</span>
                </div>
                <Badge tone="neutral">{t.tasks.categories[st.category]}</Badge>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => void handleCreateStatus(e)}
            className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800"
          >
            <div className="font-semibold">{t.tasks.actions.addStatus}</div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                required
                value={newStatusCode}
                onChange={(e) => setNewStatusCode(e.target.value)}
                placeholder={t.tasks.fields.statusCode}
              />
              <Select
                value={newStatusCat}
                onChange={(e) => setNewStatusCat(e.target.value as TaskStatusCategoryDto)}
              >
                {(Object.keys(t.tasks.categories) as TaskStatusCategoryDto[]).map((c) => (
                  <option key={c} value={c}>
                    {t.tasks.categories[c]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                required
                value={newStatusLo}
                onChange={(e) => setNewStatusLo(e.target.value)}
                placeholder={t.tasks.fields.titleLo}
              />
              <Input
                required
                value={newStatusEn}
                onChange={(e) => setNewStatusEn(e.target.value)}
                placeholder={t.tasks.fields.titleEn}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="color"
                value={newStatusColor}
                onChange={(e) => setNewStatusColor(e.target.value)}
              />
              <Input
                type="number"
                value={newStatusSort}
                onChange={(e) => setNewStatusSort(Number(e.target.value) || 10)}
                placeholder={t.tasks.fields.sortOrder}
              />
            </div>
            <Button type="submit">{t.app.save}</Button>
          </form>
        </div>
      </FormDialog>
    </div>
  );
}

export default function TasksPage() {
  return (
    <AppShell requiredPermission="tasks:item:view">
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <TasksDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

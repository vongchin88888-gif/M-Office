'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type { EssActivityRowDto, ModuleCode } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DateRangeFilter,
  EmptyState,
  ExportMenu,
  Input,
  KpiCard,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderKanban,
  LogIn,
  LogOut,
  Megaphone,
  Search,
  UserCheck,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { BarChart, DonutChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import {
  ApiClientError,
  attendanceApi,
  downloadProtectedExport,
  essApi,
  meetingsApi,
} from '@/lib/api';

function EssDashboardInner() {
  const { locale, t, hasPermission, user } = useAppContext();
  const router = useRouter();
  const queryClient = useQueryClient();

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'dateLocal',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M12');
  const pageSize = 20;

  const [moduleFilter, setModuleFilter] = React.useState<ModuleCode | ''>('');
  const [exporting, setExporting] = React.useState(false);
  const [punching, setPunching] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = React.useState<string | null>(null);

  const effectiveModuleFilter = (
    filters.crossFilterKey === 'sourceModule' && filters.crossFilterValue
      ? filters.crossFilterValue
      : moduleFilter
  ) as ModuleCode | '';

  const dashboardQuery = useQuery({
    queryKey: [
      'ess-dashboard',
      filters.from,
      filters.to,
      effectiveModuleFilter,
      filters.search,
      filters.sortBy,
      filters.sortDir,
      filters.page,
    ],
    queryFn: () =>
      essApi.dashboard({
        from: filters.from || undefined,
        to: filters.to || undefined,
        sourceModule: effectiveModuleFilter || undefined,
        q: filters.search || undefined,
        sortBy:
          (filters.sortBy as 'dateLocal' | 'sourceModule' | 'referenceCode' | 'status') ||
          'dateLocal',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize,
      }),
  });

  const payload = dashboardQuery.data?.data;

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] });
  };

  const handleQuickPunch = async (punchType: 'CHECK_IN' | 'CHECK_OUT') => {
    setPunching(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      await attendanceApi.recordPunch({ punchType });
      setBannerNotice(t.ess.messages.punchRecorded);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setPunching(false);
    }
  };

  const handleQuickRsvp = async (meetingId: string, rsvpStatus: 'ACCEPTED' | 'DECLINED') => {
    setBannerError(null);
    setBannerNotice(null);
    try {
      await meetingsApi.respondRsvp(meetingId, { rsvpStatus });
      setBannerNotice(t.meetings.messages.rsvpSaved);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setBannerError(null);
    try {
      await downloadProtectedExport(
        '/ess/export',
        {
          format,
          locale,
          from: filters.from || undefined,
          to: filters.to || undefined,
          sourceModule: effectiveModuleFilter || undefined,
          q: filters.search || undefined,
        },
        `moffice-m12-ess.${format}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setExporting(false);
    }
  };

  const handleResetFilters = () => {
    setModuleFilter('');
    resetAllFilters();
  };

  const columns = React.useMemo<ColumnDef<EssActivityRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'dateLocal',
        header: t.app.dateFrom,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.dateLocal}</span>,
      },
      {
        accessorKey: 'sourceModule',
        header: t.ess.dashboard.allModules,
        cell: ({ row }) => <Badge tone="info">{row.original.sourceModule}</Badge>,
      },
      {
        accessorKey: 'referenceCode',
        header: t.meetings.fields.bookingCode,
        cell: ({ row }) => (
          <Link
            href={row.original.route}
            className="font-mono text-xs font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
          >
            {row.original.referenceCode}
          </Link>
        ),
      },
      {
        id: 'title',
        header: t.ess.dashboard.activityLogTitle,
        cell: ({ row }) => (
          <Link href={row.original.route} className="block max-w-xs truncate text-xs font-medium">
            {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
          </Link>
        ),
      },
      {
        accessorKey: 'status',
        header: t.tasks.fields.status,
        cell: ({ row }) => <StatusBadge status={row.original.status} label={row.original.status} />,
      },
    ],
    [locale, t],
  );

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
        title={
          payload?.profileSummary
            ? `${locale === 'lo' ? payload.profileSummary.fullNameLo : payload.profileSummary.fullNameEn} (${payload.profileSummary.employeeCode})`
            : t.ess.nav.dashboard
        }
        subtitle={
          payload?.profileSummary
            ? `${payload.profileSummary.departmentCode} · ${
                locale === 'lo'
                  ? (payload.profileSummary.positionTitleLo ?? '')
                  : (payload.profileSummary.positionTitleEn ?? '')
              }`
            : t.ess.subtitle
        }
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        lastUpdatedFormatted={
          dashboardQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(dashboardQuery.data.meta.lastUpdatedUtc, locale)
            : '-'
        }
        onRefresh={() => void refreshAll()}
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
            { id: 'charts-att-hours', label: t.ess.dashboard.attendanceTrendChart },
            { id: 'charts-att-status', label: t.ess.dashboard.attendanceStatusChart },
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
            {hasPermission('attendance:record:view') && user?.employeeId ? (
              <>
                <Button
                  size="sm"
                  disabled={punching}
                  onClick={() => void handleQuickPunch('CHECK_IN')}
                  className="min-h-[40px]"
                >
                  <LogIn className="mr-1.5 h-4 w-4" />
                  {t.ess.actions.quickCheckIn}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={punching}
                  onClick={() => void handleQuickPunch('CHECK_OUT')}
                  className="min-h-[40px]"
                >
                  <LogOut className="mr-1.5 h-4 w-4" />
                  {t.ess.actions.quickCheckOut}
                </Button>
              </>
            ) : null}
            {hasPermission('ess:report:export') ? (
              <ExportMenu
                onExport={(fmt) => void handleExport(fmt)}
                exporting={exporting}
                labels={{
                  button: t.ess.actions.exportPersonalStatement,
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
            <div className="relative w-full sm:w-52">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={filters.search}
                onChange={(e) => updateFilters({ search: e.target.value, page: 1 })}
                placeholder={t.components.table.searchPlaceholder}
                className="pl-9"
              />
            </div>
            <DateRangeFilter
              from={filters.from}
              to={filters.to}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(next) => updateFilters({ from: next.from, to: next.to, page: 1 })}
            />
            <Select
              value={effectiveModuleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value as ModuleCode | '');
                updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 });
              }}
              className="w-40"
            >
              <option value="">{t.ess.dashboard.allModules}</option>
              <option value="M03">M03 Attendance</option>
              <option value="M05">M05 Documents</option>
              <option value="M06">M06 Tasks</option>
              <option value="M10">M10 Meetings</option>
              <option value="M12">M12 Profile Requests</option>
            </Select>
            {moduleFilter ||
            filters.search ||
            filters.from ||
            filters.to ||
            filters.crossFilterKey ? (
              <Button size="sm" variant="ghost" onClick={handleResetFilters}>
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          payload ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <KpiCard
                id="present-month"
                label={t.ess.kpis.presentMonth}
                value={payload.kpis.presentDaysMonth}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/attendance')}
              />
              <KpiCard
                id="attendance-rate"
                label={t.ess.kpis.attendanceRate}
                value={payload.kpis.attendanceRatePct}
                unit="percent"
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/timesheet')}
              />
              <KpiCard
                id="pending-requests"
                label={t.ess.kpis.pendingRequests}
                value={payload.kpis.pendingRequestsCount}
                locale={locale}
                icon={<AlertTriangle className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/profile')}
              />
              <KpiCard
                id="open-tasks"
                label={t.ess.kpis.openTasks}
                value={payload.kpis.openTasksCount}
                locale={locale}
                icon={<FolderKanban className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/tasks')}
              />
              <KpiCard
                id="upcoming-meetings"
                label={t.ess.kpis.upcomingMeetings}
                value={payload.kpis.upcomingMeetingsCount}
                locale={locale}
                icon={<Calendar className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/meetings')}
              />
              <KpiCard
                id="unread-notifs"
                label={t.ess.kpis.unreadNotifications}
                value={payload.kpis.unreadNotificationsCount}
                locale={locale}
                icon={<Bell className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => router.push('/ess/notifications')}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {prefs.isWidgetVisible('charts-att-hours') ? (
                <BarChart
                  title={t.ess.dashboard.attendanceTrendChart}
                  categories={payload.monthlyAttendance.dailySeries.map((d) => d.date.slice(5))}
                  data={payload.monthlyAttendance.dailySeries.map((d) => ({
                    name: d.date,
                    value: d.workedHours,
                    color: d.lateMinutes > 0 ? '#F59E0B' : '#0057B8',
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'sourceModule' ? filters.crossFilterValue : null
                  }
                  onPointClick={() =>
                    updateFilters({
                      crossFilterKey: 'sourceModule',
                      crossFilterValue: 'M03',
                      page: 1,
                    })
                  }
                />
              ) : null}

              {prefs.isWidgetVisible('charts-att-status') ? (
                <DonutChart
                  title={t.ess.dashboard.attendanceStatusChart}
                  data={payload.monthlyAttendance.statusBreakdown.map((s) => ({
                    name: s.status,
                    value: s.count,
                  }))}
                  onPointClick={() =>
                    updateFilters({
                      crossFilterKey: 'sourceModule',
                      crossFilterValue: 'M03',
                      page: 1,
                    })
                  }
                />
              ) : null}
            </div>
          ) : null
        }
      >
        {payload ? (
          <div className="space-y-4">
            {/* Row 1: Today Check-In/Out, Monthly Summary, Personal Leave Balance */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span>{t.ess.dashboard.todayAttendanceTitle}</span>
                    {payload.todayAttendance.status ? (
                      <StatusBadge
                        status={payload.todayAttendance.status}
                        label={payload.todayAttendance.status}
                      />
                    ) : null}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
                      <div className="text-[11px] text-slate-500">
                        {t.ess.dashboard.firstCheckIn}
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                        {payload.todayAttendance.firstInLocal ?? '--:--'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
                      <div className="text-[11px] text-slate-500">
                        {t.ess.dashboard.lastCheckOut}
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                        {payload.todayAttendance.lastOutLocal ?? '--:--'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>{t.ess.dashboard.scheduledShift}:</span>
                    <span className="font-mono font-semibold">
                      {payload.todayAttendance.scheduledStartLocal ?? '08:00'}–
                      {payload.todayAttendance.scheduledEndLocal ?? '17:00'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>{t.ess.dashboard.workedHoursToday}:</span>
                    <span className="font-mono font-semibold">
                      {Math.round((payload.todayAttendance.workedMinutes / 60) * 10) / 10}h
                    </span>
                  </div>
                  <Link href="/ess/attendance" className="block pt-1">
                    <Button size="sm" variant="outline" className="w-full min-h-[40px]">
                      {t.ess.actions.requestCorrection}
                    </Button>
                  </Link>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.ess.dashboard.monthlySummaryTitle} ({payload.monthlyAttendance.monthLabel})
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">{t.ess.kpis.presentMonth}</div>
                    <div className="font-mono text-base font-bold text-emerald-600">
                      {payload.monthlyAttendance.presentDays} /{' '}
                      {payload.monthlyAttendance.scheduledDays}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">{t.ess.kpis.lateMonth}</div>
                    <div className="font-mono text-base font-bold text-amber-600">
                      {payload.monthlyAttendance.lateDays}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Leave / Trip</div>
                    <div className="font-mono text-sm font-bold">
                      {payload.monthlyAttendance.leaveDays} /{' '}
                      {payload.monthlyAttendance.businessTripDays}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">OT Hours</div>
                    <div className="font-mono text-sm font-bold">
                      {Math.round((payload.monthlyAttendance.totalOvertimeMinutes / 60) * 10) / 10}h
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-amber-200/80 dark:border-amber-900/50">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span className="flex items-center gap-1.5">
                      <CalendarDays className="h-4 w-4 text-amber-600" />
                      {t.ess.dashboard.leaveBalanceCard}
                    </span>
                    <Badge tone="warning">
                      {payload.leaveIntegration.readiness.pendingOpenQuestions.join(', ')}
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <p className="text-slate-600 dark:text-slate-300">
                    {t.ess.dependencies.m04Notice}
                  </p>
                  <div className="flex items-center justify-between rounded-xl bg-slate-50 p-2 dark:bg-slate-900/60">
                    <span>M03 Leave Days Recorded:</span>
                    <span className="font-mono font-bold">
                      {payload.leaveIntegration.takenLeaveDaysInPeriod}
                    </span>
                  </div>
                  <Link href="/ess/leave" className="block pt-1">
                    <Button size="sm" variant="outline" className="w-full min-h-[40px]">
                      {t.ess.nav.leave}
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            </div>

            {/* Row 2: Pending Requests, Assigned Tasks, Upcoming Meetings, Recent Alerts */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      {t.ess.dashboard.pendingRequestsCard} ({payload.pendingRequests.total})
                    </span>
                    <Link
                      href="/ess/profile"
                      className="text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                    >
                      <UserCheck className="mr-1 inline h-3.5 w-3.5" />
                      {t.ess.actions.viewMyProfile}
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {payload.pendingRequests.items.length === 0 ? (
                    <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-4" />
                  ) : (
                    payload.pendingRequests.items.slice(0, 6).map((item) => (
                      <Link
                        key={`${item.requestCategory}-${item.id}`}
                        href={item.route}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Badge tone="info">{item.sourceModule}</Badge>
                            <span className="font-mono font-semibold">{item.requestCode}</span>
                          </div>
                          <div className="mt-0.5 truncate font-medium">
                            {locale === 'lo' ? item.titleLo : item.titleEn}
                          </div>
                        </div>
                        <StatusBadge status={item.status} label={item.status} />
                      </Link>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      {t.ess.dashboard.assignedTasksCard} ({payload.kpis.openTasksCount})
                    </span>
                    <Link
                      href="/ess/tasks"
                      className="text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                    >
                      {t.ess.nav.tasks} <ExternalLink className="ml-0.5 inline h-3 w-3" />
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {payload.assignedTasks.length === 0 ? (
                    <EmptyState title={t.tasks.messages.noUpcomingDeadlines} className="py-4" />
                  ) : (
                    payload.assignedTasks.slice(0, 5).map((tk) => (
                      <Link
                        key={tk.id}
                        href={`/tasks?taskId=${tk.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                            {tk.taskCode}
                          </span>{' '}
                          <span className="truncate font-medium">
                            {locale === 'lo' ? tk.titleLo : tk.titleEn}
                          </span>
                          <div className="text-[11px] text-slate-500">
                            {tk.dueDateLocal ?? '-'} · {tk.progressPct}%
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {tk.isOverdue ? <Badge tone="danger">Overdue</Badge> : null}
                          <StatusBadge
                            status={tk.statusCode}
                            label={locale === 'lo' ? tk.statusNameLo : tk.statusNameEn}
                          />
                        </div>
                      </Link>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      {t.ess.dashboard.upcomingMeetingsCard} ({payload.upcomingMeetings.length})
                    </span>
                    <Link
                      href="/ess/meetings"
                      className="text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                    >
                      {t.ess.nav.meetings}
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {payload.upcomingMeetings.length === 0 ? (
                    <EmptyState title={t.meetings.messages.noUpcomingMeetings} className="py-4" />
                  ) : (
                    payload.upcomingMeetings.slice(0, 5).map((m) => (
                      <div
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/meetings/${m.id}`}
                            className="font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                          >
                            {locale === 'lo' ? m.titleLo : m.titleEn}
                          </Link>
                          <div className="font-mono text-[11px] text-slate-500">
                            {m.occurrenceDateLocal} {m.startTimeLocal}–{m.endTimeLocal} ·{' '}
                            {m.roomCode}
                          </div>
                        </div>
                        {m.myRsvpStatus && m.myRsvpStatus === 'PENDING' ? (
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleQuickRsvp(m.id, 'ACCEPTED')}
                            >
                              {t.meetings.actions.acceptInvite}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void handleQuickRsvp(m.id, 'DECLINED')}
                            >
                              {t.meetings.actions.declineInvite}
                            </Button>
                          </div>
                        ) : (
                          <StatusBadge status={m.status} label={t.meetings.statuses[m.status]} />
                        )}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Megaphone className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                      {t.ess.dashboard.announcementsCard}
                    </span>
                    <Link
                      href="/ess/notifications"
                      className="text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                    >
                      {t.ess.nav.notifications}
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                    {t.ess.dependencies.m11Notice}
                  </div>
                  {payload.announcementsIntegration.recentNotifications.slice(0, 4).map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={n.isRead ? 'neutral' : 'info'}>{n.moduleCode}</Badge>
                          <span className="truncate font-semibold">
                            {locale === 'lo' ? n.titleLo : n.titleEn}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {locale === 'lo' ? n.messageLo : n.messageEn}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {formatVientianeTimestamp(n.createdAt, locale)}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>

            {/* Unified Personal ESS Activity DataTable */}
            <DataTable
              data={payload.activityTable.items}
              columns={columns}
              page={filters.page}
              pageSize={pageSize}
              total={payload.activityTable.total}
              onPageChange={(nextPage) => updateFilters({ page: nextPage })}
              searchValue={filters.search}
              onSearchChange={(val) => updateFilters({ search: val, page: 1 })}
              sortBy={filters.sortBy}
              sortDir={filters.sortDir}
              onSortChange={(col, dir) => updateFilters({ sortBy: col, sortDir: dir, page: 1 })}
              sortableColumnIds={['dateLocal', 'sourceModule', 'referenceCode', 'status']}
              isLoading={dashboardQuery.isLoading}
            />
          </div>
        ) : null}
      </DashboardLayout>
    </div>
  );
}

export default function EssHubPage() {
  return (
    <EssWorkspaceShell>
      <React.Suspense fallback={<SkeletonLoader className="h-64 w-full" />}>
        <EssDashboardInner />
      </React.Suspense>
    </EssWorkspaceShell>
  );
}

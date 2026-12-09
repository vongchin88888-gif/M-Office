'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  formatVientianeTime,
  formatVientianeTimestamp,
  getTodayVientianeDateStr,
} from '@moffice/config';
import type { AttendanceDailyRowDto, AttendanceStatusDto } from '@moffice/types';
import {
  Button,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Percent,
  Play,
  Settings,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { CalendarHeatmapChart, DonutChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { ApiClientError, attendanceApi, downloadProtectedExport } from '@/lib/api';

const ATTENDANCE_TONE_MAP: Record<
  AttendanceStatusDto,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  PRESENT: 'success',
  LATE: 'warning',
  LEAVE: 'info',
  ABSENT: 'danger',
  HOLIDAY: 'info',
  BUSINESS_TRIP: 'success',
  MISSING_PUNCH: 'warning',
  NOT_YET_DUE: 'neutral',
};

function AttendanceDashboardInner() {
  const { locale, t, hasPermission, user } = useAppContext();
  const queryClient = useQueryClient();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'attendanceDate',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M03');

  const effectiveFrom = filters.from || todayStr;
  const effectiveTo = filters.to || effectiveFrom;

  const [exporting, setExporting] = React.useState(false);
  const [punchBusy, setPunchBusy] = React.useState(false);
  const [processOpen, setProcessOpen] = React.useState(false);
  const [processFrom, setProcessFrom] = React.useState(todayStr);
  const [processTo, setProcessTo] = React.useState(todayStr);
  const [processLoading, setProcessLoading] = React.useState(false);
  const [feedbackMsg, setFeedbackMsg] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const queryParams = React.useMemo(() => {
    const p = new URLSearchParams({
      page: String(filters.page),
      pageSize: '20',
      sortBy: filters.sortBy,
      sortDir: filters.sortDir,
      from: effectiveFrom,
      to: effectiveTo,
    });
    if (filters.departmentId) p.set('departmentId', filters.departmentId);
    if (filters.search.trim()) p.set('search', filters.search.trim());
    if (filters.crossFilterKey && filters.crossFilterValue) {
      p.set('crossFilterKey', filters.crossFilterKey);
      p.set('crossFilterValue', filters.crossFilterValue);
    }
    return p;
  }, [filters, effectiveFrom, effectiveTo]);

  const dashboardQuery = useQuery({
    queryKey: ['attendance-dashboard', queryParams.toString()],
    queryFn: () => attendanceApi.dashboard(queryParams),
    enabled: hasPermission('attendance:record:view'),
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta.lastUpdatedUtc;

  const handleRecordPunch = async (punchType: 'CHECK_IN' | 'CHECK_OUT') => {
    setPunchBusy(true);
    setActionError(null);
    setFeedbackMsg(null);
    try {
      await attendanceApi.recordPunch({ punchType });
      setFeedbackMsg(
        punchType === 'CHECK_IN' ? t.attendance.punchCheckIn : t.attendance.punchCheckOut,
      );
      await queryClient.invalidateQueries({ queryKey: ['attendance-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setPunchBusy(false);
    }
  };

  const handleProcessDaily = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcessLoading(true);
    setActionError(null);
    setFeedbackMsg(null);
    try {
      const res = await attendanceApi.processDaily({
        from: processFrom,
        to: processTo,
        ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
      });
      setProcessOpen(false);
      setFeedbackMsg(
        `${t.attendance.processDaily}: ${res.data.processedCount} (${res.data.from} → ${res.data.to})`,
      );
      updateFilters({ from: processFrom, to: processTo, page: 1 });
      await queryClient.invalidateQueries({ queryKey: ['attendance-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setProcessLoading(false);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/attendance/export',
        {
          format,
          locale,
          from: effectiveFrom,
          to: effectiveTo,
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
          ...(filters.search ? { search: filters.search } : {}),
          ...(filters.crossFilterKey && filters.crossFilterValue
            ? { crossFilterKey: filters.crossFilterKey, crossFilterValue: filters.crossFilterValue }
            : {}),
        },
        `moffice-attendance.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const columns: Array<ColumnDef<AttendanceDailyRowDto, unknown>> = React.useMemo(
    () => [
      {
        accessorKey: 'attendanceDate',
        header: t.attendance.columns.date,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-700 dark:text-slate-200">
            {row.original.attendanceDate}
          </span>
        ),
      },
      {
        accessorKey: 'employeeCode',
        header: t.attendance.columns.employee,
        cell: ({ row }) => (
          <Link
            href={`/attendance/timesheet?employeeId=${row.original.employeeId}&anchorDate=${row.original.attendanceDate}`}
            className="block group"
          >
            <div className="font-medium text-[#0057B8] dark:text-[#0EA5E9] group-hover:underline">
              {locale === 'lo' ? row.original.fullNameLo : row.original.fullNameEn}
            </div>
            <div className="text-[11px] font-mono text-slate-500">{row.original.employeeCode}</div>
          </Link>
        ),
      },
      {
        id: 'department',
        header: t.attendance.columns.department,
        cell: ({ row }) => (
          <span className="text-xs text-slate-700 dark:text-slate-300">
            {row.original.departmentCode} ·{' '}
            {locale === 'lo' ? row.original.departmentNameLo : row.original.departmentNameEn}
          </span>
        ),
      },
      {
        id: 'shift',
        header: t.attendance.columns.shift,
        cell: ({ row }) => (
          <span className="text-xs text-slate-600 dark:text-slate-400">
            {row.original.shiftCode ?? '-'}
          </span>
        ),
      },
      {
        id: 'firstIn',
        header: t.attendance.columns.firstIn,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
            {formatVientianeTime(row.original.firstInUtc, locale)}
          </span>
        ),
      },
      {
        id: 'lastOut',
        header: t.attendance.columns.lastOut,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
            {formatVientianeTime(row.original.lastOutUtc, locale)}
          </span>
        ),
      },
      {
        accessorKey: 'workedMinutes',
        header: t.attendance.columns.workedMinutes,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US').format(
              row.original.workedMinutes,
            )}
          </span>
        ),
      },
      {
        accessorKey: 'lateMinutes',
        header: t.attendance.columns.lateMinutes,
        cell: ({ row }) =>
          row.original.lateMinutes > 0 ? (
            <span className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-400">
              {row.original.lateMinutes}
            </span>
          ) : (
            <span className="text-xs text-slate-400">0</span>
          ),
      },
      {
        id: 'overtime',
        header: t.attendance.columns.overtimeMinutes,
        cell: ({ row }) =>
          row.original.overtimeMinutes > 0 ? (
            <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              +{row.original.overtimeMinutes}
            </span>
          ) : (
            <span className="text-xs text-slate-400">0</span>
          ),
      },
      {
        accessorKey: 'status',
        header: t.attendance.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status}
            toneOverride={ATTENDANCE_TONE_MAP[row.original.status]}
            label={t.attendance.statuses[row.original.status]}
          />
        ),
      },
    ],
    [locale, t],
  );

  const kpiIcon = (key: string) => {
    switch (key) {
      case 'checkedIn':
        return <UserCheck className="h-4 w-4" />;
      case 'onTime':
        return <CheckCircle2 className="h-4 w-4" />;
      case 'late':
        return <Clock className="h-4 w-4" />;
      case 'approvedLeave':
        return <CalendarCheck className="h-4 w-4" />;
      case 'missingPunch':
        return <AlertTriangle className="h-4 w-4" />;
      case 'attendanceRate':
        return <Percent className="h-4 w-4" />;
      default:
        return <Users className="h-4 w-4" />;
    }
  };

  const kpiTitle = (labelKey: string) => {
    const shortKey = labelKey.split('.').pop() as keyof typeof t.attendance.kpis;
    return t.attendance.kpis[shortKey] ?? labelKey;
  };

  const statusChartData = (payload?.charts.byStatus ?? []).map((item) => ({
    name: `${item.status} · ${t.attendance.statuses[item.status]}`,
    value: item.value,
    rawStatus: item.status,
  }));

  const trendCategories = (payload?.charts.dailyTrend ?? []).map((d) => d.date);
  const trendSeries = [
    {
      name: t.attendance.statuses.PRESENT,
      data: (payload?.charts.dailyTrend ?? []).map((d) => d.present),
      color: '#10B981',
    },
    {
      name: t.attendance.statuses.LATE,
      data: (payload?.charts.dailyTrend ?? []).map((d) => d.late),
      color: '#F59E0B',
    },
    {
      name: `${t.attendance.statuses.LEAVE}/${t.attendance.statuses.BUSINESS_TRIP}`,
      data: (payload?.charts.dailyTrend ?? []).map((d) => d.leaveOrTrip),
      color: '#0EA5E9',
    },
    {
      name: `${t.attendance.statuses.MISSING_PUNCH}/${t.attendance.statuses.ABSENT}`,
      data: (payload?.charts.dailyTrend ?? []).map((d) => d.missingOrAbsent),
      color: '#EF4444',
    },
  ];

  const deptCategories = (payload?.charts.byDepartment ?? []).map((d) => d.code);
  const deptSeries = [
    {
      name: t.attendance.statuses.PRESENT,
      data: (payload?.charts.byDepartment ?? []).map((d) => d.present),
      color: '#0057B8',
    },
    {
      name: t.attendance.statuses.LATE,
      data: (payload?.charts.byDepartment ?? []).map((d) => d.late),
      color: '#F59E0B',
    },
    {
      name: `${t.attendance.statuses.MISSING_PUNCH}/${t.attendance.statuses.ABSENT}`,
      data: (payload?.charts.byDepartment ?? []).map((d) => d.missingOrAbsent),
      color: '#EF4444',
    },
  ];

  return (
    <div className="space-y-4">
      <DashboardLayout
        title={t.attendance.title}
        subtitle={t.attendance.subtitle}
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={dashboardQuery.isError ? t.components.states.errorDesc : null}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.app.retry}
        onRefresh={() => void dashboardQuery.refetch()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.components.widgets.customizeTitle },
            { id: 'charts', label: t.attendance.charts.byStatus },
            { id: 'table', label: t.attendance.navDashboard },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            compactMode: t.components.widgets.compactMode,
            resetDefault: t.components.widgets.resetDefault,
            save: t.app.save,
            cancel: t.app.cancel,
          },
        }}
        activeCrossFilter={
          filters.crossFilterKey && filters.crossFilterValue
            ? {
                label: `${t.components.crossFilterActive}: ${filters.crossFilterKey} = ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () => updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 }),
              }
            : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {user?.employeeId ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={punchBusy}
                  onClick={() => void handleRecordPunch('CHECK_IN')}
                >
                  <LogIn className="mr-1.5 h-3.5 w-3.5" />
                  {t.attendance.punchCheckIn}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={punchBusy}
                  onClick={() => void handleRecordPunch('CHECK_OUT')}
                >
                  <LogOut className="mr-1.5 h-3.5 w-3.5" />
                  {t.attendance.punchCheckOut}
                </Button>
              </>
            ) : null}
            <Link href="/attendance/timesheet">
              <Button variant="outline" size="sm">
                <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
                {t.attendance.navTimesheet}
              </Button>
            </Link>
            <Link href="/attendance/corrections">
              <Button variant="outline" size="sm">
                <ClipboardCheck className="mr-1.5 h-3.5 w-3.5" />
                {t.attendance.navCorrections}
              </Button>
            </Link>
            {hasPermission('attendance:schedule:manage') ? (
              <>
                <Link href="/attendance/schedules">
                  <Button variant="outline" size="sm">
                    <Settings className="mr-1.5 h-3.5 w-3.5" />
                    {t.attendance.navSchedules}
                  </Button>
                </Link>
                <Button variant="primary" size="sm" onClick={() => setProcessOpen(true)}>
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  {t.attendance.processDaily}
                </Button>
              </>
            ) : null}
            {hasPermission('attendance:import:manage') ? (
              <Link href="/attendance/import">
                <Button variant="outline" size="sm">
                  <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
                  {t.attendance.navImport}
                </Button>
              </Link>
            ) : null}
            {hasPermission('attendance:device:view') ? (
              <Link href="/attendance/devices">
                <Button variant="outline" size="sm">
                  <Clock className="mr-1.5 h-3.5 w-3.5" />
                  {t.attendance.navDevices}
                </Button>
              </Link>
            ) : null}
            {hasPermission('attendance:record:export') ? (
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
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-full sm:w-64">
              <DepartmentFilter
                value={filters.departmentId}
                onChange={(val) => updateFilters({ departmentId: val, page: 1 })}
                departments={payload?.departments ?? []}
                locale={locale}
                allLabel={t.app.allDepartments}
                ariaLabel={t.attendance.columns.department}
              />
            </div>
            <DateRangeFilter
              from={effectiveFrom}
              to={effectiveTo}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={({ from, to }) => updateFilters({ from, to, page: 1 })}
            />
            <Button variant="ghost" size="sm" onClick={resetAllFilters}>
              {t.app.clearFilter}
            </Button>
          </div>
        }
        kpis={
          prefs.isWidgetVisible('kpis') ? (
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
              {(payload?.kpis ?? []).map((kpi) => (
                <KpiCard
                  key={kpi.key}
                  id={kpi.key}
                  label={kpiTitle(kpi.labelKey)}
                  value={kpi.value}
                  unit={kpi.unit}
                  locale={locale}
                  compact={prefs.compactDensity}
                  icon={kpiIcon(kpi.key)}
                  active={
                    Boolean(kpi.drillDownFilterKey) &&
                    filters.crossFilterKey === kpi.drillDownFilterKey &&
                    filters.crossFilterValue === kpi.drillDownFilterValue
                  }
                  drillDownHint={kpi.drillDownFilterKey ? t.components.charts.clickHint : undefined}
                  onDrillDown={
                    kpi.drillDownFilterKey && kpi.drillDownFilterValue
                      ? () =>
                          updateFilters({
                            crossFilterKey: kpi.drillDownFilterKey!,
                            crossFilterValue: kpi.drillDownFilterValue!,
                            page: 1,
                          })
                      : undefined
                  }
                />
              ))}
            </div>
          ) : null
        }
        charts={
          prefs.isWidgetVisible('charts') ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <DonutChart
                title={t.attendance.charts.byStatus}
                data={statusChartData}
                activeFilterBadge={
                  filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                }
                onPointClick={(p) => {
                  const matched = statusChartData[p.dataIndex];
                  if (matched) {
                    updateFilters({
                      crossFilterKey: 'status',
                      crossFilterValue: matched.rawStatus,
                      page: 1,
                    });
                  }
                }}
              />
              <StackedBarChart
                title={t.attendance.charts.byDepartment}
                categories={deptCategories}
                series={deptSeries}
                activeFilterBadge={
                  filters.crossFilterKey === 'departmentCode' ? filters.crossFilterValue : null
                }
                onPointClick={(p) =>
                  updateFilters({
                    crossFilterKey: 'departmentCode',
                    crossFilterValue: p.name,
                    page: 1,
                  })
                }
              />
              <StackedBarChart
                title={t.attendance.charts.dailyTrend}
                categories={trendCategories}
                series={trendSeries}
                activeFilterBadge={
                  filters.crossFilterKey === 'date' ? filters.crossFilterValue : null
                }
                onPointClick={(p) =>
                  updateFilters({ crossFilterKey: 'date', crossFilterValue: p.name, page: 1 })
                }
              />
              <CalendarHeatmapChart
                title={t.attendance.charts.calendarHeatmap}
                range={payload?.charts.heatmapRange ?? [todayStr.slice(0, 8) + '01', todayStr]}
                data={payload?.charts.calendarHeatmap ?? []}
                activeFilterBadge={
                  filters.crossFilterKey === 'date' ? filters.crossFilterValue : null
                }
                onPointClick={(p) => {
                  const pair = payload?.charts.calendarHeatmap[p.dataIndex];
                  if (pair?.[0]) {
                    updateFilters({
                      from: pair[0],
                      to: pair[0],
                      crossFilterKey: '',
                      crossFilterValue: '',
                      page: 1,
                    });
                  }
                }}
              />
            </div>
          ) : null
        }
      >
        {feedbackMsg ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            {feedbackMsg}
          </div>
        ) : null}
        {actionError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            {actionError}
          </div>
        ) : null}

        {prefs.isWidgetVisible('table') ? (
          <DataTable
            data={payload?.table.items ?? []}
            columns={columns}
            total={payload?.table.total ?? 0}
            page={payload?.table.page ?? filters.page}
            pageSize={payload?.table.pageSize ?? 20}
            searchValue={filters.search}
            searchPlaceholder={t.app.searchPlaceholder}
            onSearchChange={(val) => updateFilters({ search: val, page: 1 })}
            onPageChange={(page) => updateFilters({ page })}
            sortableColumnIds={[
              'attendanceDate',
              'employeeCode',
              'workedMinutes',
              'lateMinutes',
              'status',
            ]}
            onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir, page: 1 })}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
          />
        ) : null}
      </DashboardLayout>

      <FormDialog
        open={processOpen}
        onClose={() => setProcessOpen(false)}
        title={t.attendance.processDaily}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleProcessDaily(e)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">{t.app.dateFrom}</label>
              <Input
                type="date"
                value={processFrom}
                onChange={(e) => setProcessFrom(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.app.dateTo}</label>
              <Input
                type="date"
                value={processTo}
                onChange={(e) => setProcessTo(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setProcessOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={processLoading}>
              {t.attendance.processDaily}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

export default function AttendanceDashboardPage() {
  return (
    <AppShell requiredPermission="attendance:record:view">
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <AttendanceDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

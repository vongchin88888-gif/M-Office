'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type { EmployeeRowDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  StatusBadge,
} from '@moffice/ui';
import {
  Building2,
  CalendarClock,
  Eye,
  FileSpreadsheet,
  Plus,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Award,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { AreaChart, BarChart, DonutChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { EmployeeForm } from '@/components/hr/employee-form';
import { ApiClientError, downloadProtectedExport, hrApi } from '@/lib/api';

function getVientianeDateOffset(daysOffset: number): string {
  const date = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(date);
}

function HrDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'employeeCode',
    sortDir: 'asc',
  });
  const prefs = useWidgetPreferences('M02');

  const [exporting, setExporting] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [deactivateTarget, setDeactivateTarget] = React.useState<EmployeeRowDto | null>(null);
  const [deactivateReason, setDeactivateReason] = React.useState('');
  const [actionLoading, setActionLoading] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const queryParams = React.useMemo(() => {
    const p = new URLSearchParams({
      page: String(filters.page),
      pageSize: '15',
      sortBy: filters.sortBy,
      sortDir: filters.sortDir,
    });
    if (filters.departmentId) p.set('departmentId', filters.departmentId);
    if (filters.from) p.set('from', filters.from);
    if (filters.to) p.set('to', filters.to);
    if (filters.search.trim()) p.set('search', filters.search.trim());
    if (filters.crossFilterKey && filters.crossFilterValue) {
      p.set('crossFilterKey', filters.crossFilterKey);
      p.set('crossFilterValue', filters.crossFilterValue);
    }
    return p;
  }, [filters]);

  const dashboardQuery = useQuery({
    queryKey: ['hr-dashboard', queryParams.toString()],
    queryFn: () => hrApi.dashboard(queryParams),
    enabled: hasPermission('hr:employee:view'),
  });

  const pickerQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: hasPermission('hr:employee:create') && createOpen,
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta.lastUpdatedUtc;

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setActionLoading(true);
    setActionError(null);
    try {
      await hrApi.deactivateEmployee(
        deactivateTarget.id,
        deactivateReason.trim() || 'HR deactivation',
      );
      setDeactivateTarget(null);
      setDeactivateReason('');
      await queryClient.invalidateQueries({ queryKey: ['hr-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setActionLoading(false);
    }
  };

  const handleReactivate = React.useCallback(
    async (empId: string) => {
      setActionError(null);
      try {
        await hrApi.reactivateEmployee(empId);
        await queryClient.invalidateQueries({ queryKey: ['hr-dashboard'] });
      } catch (err) {
        setActionError(
          err instanceof ApiClientError ? err.message : t.components.states.errorTitle,
        );
      }
    },
    [queryClient, t],
  );

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/hr/export',
        {
          format,
          locale,
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(filters.search ? { search: filters.search } : {}),
          ...(filters.crossFilterKey && filters.crossFilterValue
            ? {
                crossFilterKey: filters.crossFilterKey,
                crossFilterValue: filters.crossFilterValue,
              }
            : {}),
        },
        `moffice-hr-employees.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const columns = React.useMemo<Array<ColumnDef<EmployeeRowDto, unknown>>>(
    () => [
      {
        id: 'employeeCode',
        accessorKey: 'employeeCode',
        header: t.hr.columns.employeeCode,
        cell: ({ row }) => (
          <Link
            href={`/hr/employees/${row.original.id}`}
            className="font-mono text-xs font-semibold text-[#0057B8] dark:text-[#0EA5E9] hover:underline"
          >
            {row.original.employeeCode}
          </Link>
        ),
      },
      {
        id: 'fullName',
        header: t.hr.columns.fullName,
        cell: ({ row }) => (
          <div>
            <p className="font-medium">
              {locale === 'lo' ? row.original.fullNameLo : row.original.fullNameEn}
            </p>
            <p className="text-xs text-slate-500">{row.original.workEmail ?? '-'}</p>
          </div>
        ),
      },
      {
        id: 'department',
        header: t.hr.columns.department,
        cell: ({ row }) => (
          <span className="text-xs">
            {row.original.departmentCode} ·{' '}
            {locale === 'lo' ? row.original.departmentNameLo : row.original.departmentNameEn}
          </span>
        ),
      },
      {
        id: 'position',
        header: t.hr.columns.position,
        cell: ({ row }) => (
          <span className="text-xs">
            {(locale === 'lo' ? row.original.positionTitleLo : row.original.positionTitleEn) ?? '-'}
          </span>
        ),
      },
      {
        id: 'manager',
        header: t.hr.columns.manager,
        cell: ({ row }) => (
          <span className="text-xs">
            {row.original.managerId
              ? `${row.original.managerCode} · ${
                  locale === 'lo' ? row.original.managerNameLo : row.original.managerNameEn
                }`
              : '-'}
          </span>
        ),
      },
      {
        id: 'status',
        accessorKey: 'employmentStatus',
        header: t.hr.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.employmentStatus}
            toneOverride={
              row.original.employmentStatus === 'ACTIVE'
                ? 'success'
                : row.original.employmentStatus === 'PROBATION'
                  ? 'warning'
                  : row.original.employmentStatus === 'TERMINATED' ||
                      row.original.employmentStatus === 'SUSPENDED'
                    ? 'danger'
                    : 'info'
            }
            label={t.hr.statuses[row.original.employmentStatus]}
          />
        ),
      },
      {
        id: 'hireDate',
        header: t.hr.columns.hireDate,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.hireDate ?? '-'}</span>
        ),
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <Link href={`/hr/employees/${row.original.id}`}>
              <Button variant="outline" size="sm" title={t.hr.viewProfile}>
                <Eye className="h-3.5 w-3.5" />
              </Button>
            </Link>
            {hasPermission('hr:employee:delete') ? (
              row.original.employmentStatus === 'TERMINATED' ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleReactivate(row.original.id)}
                  title={t.hr.reactivateEmployee}
                >
                  <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDeactivateTarget(row.original);
                    setDeactivateReason('');
                  }}
                  title={t.hr.deactivateEmployee}
                >
                  <UserX className="h-3.5 w-3.5 text-rose-600" />
                </Button>
              )
            ) : null}
          </div>
        ),
      },
    ],
    [locale, t, hasPermission, handleReactivate],
  );

  const kpiMeta: Record<string, { label: string; icon: React.ReactNode }> = {
    total: { label: t.hr.kpis.total, icon: <Users className="h-4 w-4" /> },
    active: { label: t.hr.kpis.active, icon: <UserCheck className="h-4 w-4" /> },
    newHires: { label: t.hr.kpis.newHires, icon: <UserPlus className="h-4 w-4" /> },
    expiringContracts: {
      label: t.hr.kpis.expiringContracts,
      icon: <CalendarClock className="h-4 w-4" />,
    },
  };

  const today = getVientianeDateOffset(0);
  const datePresets = [
    { label: t.components.datePresets.last30d, from: getVientianeDateOffset(-30), to: today },
    { label: t.components.datePresets.thisMonth, from: `${today.slice(0, 7)}-01`, to: today },
  ];

  const errorMessage = dashboardQuery.isError
    ? dashboardQuery.error instanceof Error
      ? dashboardQuery.error.message
      : t.components.states.errorDesc
    : actionError;

  return (
    <AppShell requiredPermission="hr:employee:view">
      <DashboardLayout
        title={t.hr.title}
        subtitle={t.hr.subtitle}
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={errorMessage}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.components.states.retryButton}
        onRefresh={() => void dashboardQuery.refetch()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.hr.kpis.total },
            { id: 'chart-by-department', label: t.hr.charts.byDepartment },
            { id: 'chart-by-status', label: t.hr.charts.byStatus },
            { id: 'chart-age-service', label: t.hr.charts.byAgeGroup },
            { id: 'chart-comparison', label: t.hr.charts.departmentComparison },
            { id: 'expiring-contracts', label: t.hr.kpis.expiringContracts },
            { id: 'employees-table', label: t.hr.navDirectory },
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
        actions={
          <>
            <Link href="/hr/departments">
              <Button variant="outline" size="sm">
                <Building2 className="h-4 w-4 text-[#0057B8]" />
                <span className="hidden sm:inline">{t.hr.navDepartments}</span>
              </Button>
            </Link>
            {hasPermission('hr:kpi:view') ? (
              <Link href="/hr/kpi">
                <Button variant="outline" size="sm">
                  <Award className="h-4 w-4 text-[#0EA5E9]" />
                  <span className="hidden sm:inline">{t.nav.hrKpi}</span>
                </Button>
              </Link>
            ) : null}
            {hasPermission('hr:import:manage') ? (
              <Link href="/hr/import">
                <Button variant="outline" size="sm">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  <span className="hidden sm:inline">{t.hr.navImport}</span>
                </Button>
              </Link>
            ) : null}
            {hasPermission('hr:employee:export') ? (
              <ExportMenu
                onExport={handleExport}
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
            {hasPermission('hr:employee:create') ? (
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>{t.hr.addEmployee}</span>
              </Button>
            ) : null}
          </>
        }
        filters={
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="w-full lg:w-64">
              <DepartmentFilter
                value={filters.departmentId}
                onChange={(departmentId) => updateFilters({ departmentId, page: 1 })}
                departments={payload?.departments ?? []}
                locale={locale}
                allLabel={t.app.allDepartments}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DateRangeFilter
                from={filters.from}
                to={filters.to}
                onChange={({ from, to }) => updateFilters({ from, to, page: 1 })}
                fromLabel={t.app.dateFrom}
                toLabel={t.app.dateTo}
                presets={datePresets}
              />
              {filters.departmentId ||
              filters.from ||
              filters.to ||
              filters.search ||
              filters.crossFilterKey ? (
                <Button variant="ghost" size="sm" onClick={resetAllFilters}>
                  {t.components.filtersReset}
                </Button>
              ) : null}
            </div>
          </div>
        }
        activeCrossFilter={
          filters.crossFilterKey
            ? {
                label: `${t.components.crossFilterActive}: ${filters.crossFilterKey} = ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () => updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 }),
              }
            : null
        }
        kpis={
          prefs.isWidgetVisible('kpis') ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(payload?.kpis ?? []).map((kpi) => {
                const isActive =
                  Boolean(kpi.drillDownFilterKey) &&
                  filters.crossFilterKey === kpi.drillDownFilterKey &&
                  filters.crossFilterValue === kpi.drillDownFilterValue;
                const info = kpiMeta[kpi.key];
                return (
                  <KpiCard
                    key={kpi.key}
                    id={kpi.key}
                    label={info?.label ?? kpi.key}
                    value={kpi.value}
                    unit={kpi.unit}
                    locale={locale}
                    icon={info?.icon}
                    active={isActive}
                    compact={prefs.compactDensity}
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
                );
              })}
            </div>
          ) : null
        }
        charts={
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {prefs.isWidgetVisible('chart-by-department') ? (
                <BarChart
                  title={t.hr.charts.byDepartment}
                  height={250}
                  categories={(payload?.charts.byDepartment ?? []).map((d) => d.key)}
                  data={(payload?.charts.byDepartment ?? []).map((d) => ({
                    name: d.key,
                    value: d.value,
                    color: '#0057B8',
                  }))}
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
              ) : null}

              {prefs.isWidgetVisible('chart-by-status') ? (
                <DonutChart
                  title={t.hr.charts.byStatus}
                  height={250}
                  data={(payload?.charts.byStatus ?? []).map((s) => ({
                    name: s.key,
                    value: s.value,
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'status',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              ) : null}
            </div>

            {prefs.isWidgetVisible('chart-age-service') ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <BarChart
                  title={t.hr.charts.byAgeGroup}
                  height={240}
                  categories={(payload?.charts.byAgeGroup ?? []).map((g) => g.key)}
                  data={(payload?.charts.byAgeGroup ?? []).map((g) => ({
                    name: g.key,
                    value: g.value,
                    color: '#0EA5E9',
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'ageGroup' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'ageGroup',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />

                <BarChart
                  title={t.hr.charts.byServiceYears}
                  height={240}
                  categories={(payload?.charts.byServiceYears ?? []).map((g) => g.key)}
                  data={(payload?.charts.byServiceYears ?? []).map((g) => ({
                    name: g.key,
                    value: g.value,
                    color: '#10B981',
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'serviceYears' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'serviceYears',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              </div>
            ) : null}

            {prefs.isWidgetVisible('chart-comparison') ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <StackedBarChart
                  title={t.hr.charts.departmentComparison}
                  height={250}
                  categories={(payload?.charts.departmentComparison ?? []).map(
                    (c) => c.departmentCode,
                  )}
                  series={[
                    {
                      name: t.hr.statuses.ACTIVE,
                      data: (payload?.charts.departmentComparison ?? []).map((c) => c.active),
                      color: '#0057B8',
                    },
                    {
                      name: t.hr.statuses.PROBATION,
                      data: (payload?.charts.departmentComparison ?? []).map((c) => c.otherStatus),
                      color: '#F59E0B',
                    },
                    {
                      name: t.hr.kpis.expiringContracts,
                      data: (payload?.charts.departmentComparison ?? []).map(
                        (c) => c.expiringContracts,
                      ),
                      color: '#E11D48',
                    },
                  ]}
                />

                <AreaChart
                  title={t.hr.charts.newHiresTrend}
                  height={250}
                  categories={(payload?.charts.newHiresTrend ?? []).map((m) => m.month)}
                  series={[
                    {
                      name: t.hr.kpis.newHires,
                      data: (payload?.charts.newHiresTrend ?? []).map((m) => m.count),
                      color: '#0EA5E9',
                    },
                  ]}
                />
              </div>
            ) : null}
          </div>
        }
      >
        {prefs.isWidgetVisible('expiring-contracts') &&
        (payload?.expiringContracts.length ?? 0) > 0 ? (
          <Card className="border-amber-200 dark:border-amber-900/50">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base text-amber-800 dark:text-amber-300">
                <CalendarClock className="h-4 w-4" />
                <span>{t.hr.kpis.expiringContracts}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {payload!.expiringContracts.map((c) => (
                <Link
                  key={c.id}
                  href={`/hr/employees/${c.employeeId}?tab=contracts`}
                  className="flex items-center justify-between rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 px-3 py-2 text-xs hover:border-[#0EA5E9]"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate font-semibold">
                      {c.employeeCode} · {locale === 'lo' ? c.fullNameLo : c.fullNameEn}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {c.contractNo} · {c.departmentCode}
                    </p>
                  </div>
                  <Badge tone="warning" className="shrink-0 font-mono">
                    {c.endDate}
                  </Badge>
                </Link>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {prefs.isWidgetVisible('employees-table') ? (
          <DataTable
            data={payload?.table.items ?? []}
            columns={columns}
            page={filters.page}
            pageSize={15}
            total={payload?.table.total ?? 0}
            onPageChange={(page) => updateFilters({ page })}
            searchValue={filters.search}
            onSearchChange={(search) => updateFilters({ search, page: 1 })}
            searchPlaceholder={t.app.searchPlaceholder}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            sortableColumnIds={['employeeCode', 'fullName', 'hireDate', 'employmentStatus']}
            onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir, page: 1 })}
          />
        ) : null}
      </DashboardLayout>

      {/* Create Employee Dialog */}
      <FormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t.hr.addEmployee}
        closeLabel={t.app.cancel}
        maxWidthClass="max-w-3xl"
      >
        <EmployeeForm
          mode="create"
          departments={payload?.departments ?? []}
          positions={payload?.positions ?? []}
          managers={pickerQuery.data?.data ?? payload?.table.items ?? []}
          onSuccess={() => {
            setCreateOpen(false);
            void queryClient.invalidateQueries({ queryKey: ['hr-dashboard'] });
          }}
          onCancel={() => setCreateOpen(false)}
        />
      </FormDialog>

      {/* Deactivate ConfirmationDialog */}
      <ConfirmationDialog
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={handleConfirmDeactivate}
        title={
          deactivateTarget
            ? `${t.hr.deactivateEmployee}: ${deactivateTarget.employeeCode}`
            : t.hr.deactivateEmployee
        }
        description={t.hr.deactivateReasonPrompt}
        confirmLabel={t.hr.deactivateEmployee}
        cancelLabel={t.app.cancel}
        processingLabel={t.components.dialog.processing}
        variant="danger"
        loading={actionLoading}
      >
        <Input
          value={deactivateReason}
          onChange={(e) => setDeactivateReason(e.target.value)}
          placeholder={t.hr.deactivateReasonPrompt}
        />
      </ConfirmationDialog>
    </AppShell>
  );
}

export default function HrDirectoryDashboardPage() {
  return (
    <React.Suspense fallback={null}>
      <HrDashboardInner />
    </React.Suspense>
  );
}

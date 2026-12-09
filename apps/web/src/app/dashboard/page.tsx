'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  MasterDashboardVariantDto,
  MasterDatePresetDto,
  MasterFeedRowDto,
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
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { Bell, Clock, ExternalLink, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { MasterChartsGrid } from '@/components/master-dashboard/master-charts-grid';
import { MasterKpiGrid } from '@/components/master-dashboard/master-kpi-grid';
import {
  MasterFormulasAndActionsPanel,
  MasterSystemHealthPanel,
} from '@/components/master-dashboard/master-system-health';
import { ApiClientError, downloadProtectedExport, masterDashboardApi } from '@/lib/api';

const PRESET_LIST: MasterDatePresetDto[] = [
  'TODAY',
  'THIS_WEEK',
  'THIS_MONTH',
  'THIS_QUARTER',
  'THIS_YEAR',
  'CUSTOM',
];

function severityTone(sev: MasterFeedRowDto['severity']) {
  if (sev === 'CRITICAL') return 'danger';
  if (sev === 'WARNING') return 'warning';
  return 'neutral';
}

function MasterDashboardInner() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { locale, t, user, hasPermission } = useAppContext();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters();
  const prefs = useWidgetPreferences('M01');

  const [selectedVariant, setSelectedVariant] = React.useState<
    MasterDashboardVariantDto | undefined
  >(undefined);
  const [periodPreset, setPeriodPreset] = React.useState<MasterDatePresetDto>('TODAY');
  const [exporting, setExporting] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);

  const canAccessMaster = hasPermission('master:dashboard:view') || hasPermission('ess:self:view');

  const dashboardQuery = useQuery({
    queryKey: [
      'master-dashboard',
      selectedVariant ?? 'AUTO',
      periodPreset,
      filters.from,
      filters.to,
      filters.departmentId,
      filters.crossFilterKey,
      filters.crossFilterValue,
      filters.search,
      filters.sortBy,
      filters.sortDir,
      filters.page,
    ],
    queryFn: () =>
      masterDashboardApi.dashboard({
        ...(selectedVariant ? { variant: selectedVariant } : {}),
        periodPreset: filters.from || filters.to ? 'CUSTOM' : periodPreset,
        ...(filters.from ? { from: filters.from } : {}),
        ...(filters.to ? { to: filters.to } : {}),
        ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
        ...(filters.crossFilterKey ? { crossFilterKey: filters.crossFilterKey } : {}),
        ...(filters.crossFilterValue ? { crossFilterValue: filters.crossFilterValue } : {}),
        ...(filters.search ? { q: filters.search } : {}),
        sortBy:
          (filters.sortBy as
            'dateLocal' | 'sourceModule' | 'referenceCode' | 'status' | 'severity') || 'dateLocal',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize: 20,
      }),
    enabled: Boolean(user) && canAccessMaster,
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta?.lastUpdatedUtc;

  const refreshAll = async () => {
    setBannerError(null);
    await queryClient.invalidateQueries({ queryKey: ['master-dashboard'] });
  };

  const handleToggleCrossFilter = (key: string, value: string) => {
    if (filters.crossFilterKey === key && filters.crossFilterValue === value) {
      updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 });
    } else {
      updateFilters({ crossFilterKey: key, crossFilterValue: value, page: 1 });
    }
  };

  const handleSelectVariant = (variant: MasterDashboardVariantDto) => {
    setBannerError(null);
    setSelectedVariant(variant);
    if (variant === 'PERSONAL' && filters.departmentId) {
      updateFilters({ departmentId: '', page: 1 });
    } else {
      updateFilters({ page: 1 });
    }
  };

  const handleSelectPreset = (preset: MasterDatePresetDto) => {
    setPeriodPreset(preset);
    if (preset !== 'CUSTOM') {
      updateFilters({ from: '', to: '', page: 1 });
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    if (!payload?.canExport) return;
    setExporting(true);
    setBannerError(null);
    try {
      await downloadProtectedExport(
        '/master-dashboard/export',
        {
          format,
          locale,
          variant: payload.activeVariant,
          periodPreset: filters.from || filters.to ? 'CUSTOM' : periodPreset,
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(filters.departmentId && payload.activeVariant !== 'PERSONAL'
            ? { departmentId: filters.departmentId }
            : {}),
          ...(filters.crossFilterKey ? { crossFilterKey: filters.crossFilterKey } : {}),
          ...(filters.crossFilterValue ? { crossFilterValue: filters.crossFilterValue } : {}),
          ...(filters.search ? { q: filters.search } : {}),
        },
        `moffice-master-dashboard-${payload.activeVariant.toLowerCase()}.${format}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setExporting(false);
    }
  };

  const feedColumns = React.useMemo<ColumnDef<MasterFeedRowDto, unknown>[]>(
    () => [
      {
        id: 'sourceModule',
        accessorKey: 'sourceModule',
        header: t.masterDashboard.feed.moduleCol,
        cell: ({ row }) => (
          <Badge tone="info" className="font-mono text-[11px]">
            {row.original.sourceModule}
          </Badge>
        ),
      },
      {
        id: 'referenceCode',
        accessorKey: 'referenceCode',
        header: t.masterDashboard.feed.refCol,
        cell: ({ row }) => (
          <Link
            href={row.original.route}
            className="font-mono text-xs font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
          >
            {row.original.referenceCode}
          </Link>
        ),
      },
      {
        id: 'title',
        header: t.masterDashboard.feed.titleCol,
        cell: ({ row }) => (
          <div className="max-w-xs truncate text-xs font-medium">
            {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
          </div>
        ),
      },
      {
        id: 'departmentCode',
        header: t.masterDashboard.feed.deptCol,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
            {row.original.departmentCode ?? '-'}
          </span>
        ),
      },
      {
        id: 'dateLocal',
        accessorKey: 'dateLocal',
        header: t.masterDashboard.feed.dateCol,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.dateLocal}</span>,
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: t.masterDashboard.feed.statusCol,
        cell: ({ row }) => <StatusBadge status={row.original.status} label={row.original.status} />,
      },
      {
        id: 'severity',
        accessorKey: 'severity',
        header: t.masterDashboard.feed.severityCol,
        cell: ({ row }) => (
          <div className="flex items-center justify-between gap-2">
            <Badge tone={severityTone(row.original.severity)}>{row.original.severity}</Badge>
            <Link
              href={row.original.route}
              className="text-slate-400 hover:text-[#0057B8] dark:hover:text-[#0EA5E9]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>
        ),
      },
    ],
    [locale, t],
  );

  if (!canAccessMaster) {
    return (
      <Card>
        <CardContent className="py-10">
          <EmptyState title={t.masterDashboard.availability.restrictedBadge} />
        </CardContent>
      </Card>
    );
  }

  const activeVariant = payload?.activeVariant;

  return (
    <div className="space-y-4">
      {bannerError ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {bannerError}
        </div>
      ) : null}

      {/* Role-Scoped Variant Selector Tabs + Scope Badge */}
      {payload ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {payload.allowedVariants.map((variant) => (
                <Button
                  key={variant}
                  size="sm"
                  variant={payload.activeVariant === variant ? 'primary' : 'outline'}
                  className="min-h-[38px]"
                  onClick={() => handleSelectVariant(variant)}
                >
                  {t.masterDashboard.variants[variant]}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Badge tone="info">
                <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                {payload.appliedScope}
              </Badge>
              <Badge tone="neutral" className="font-mono">
                {t.masterDashboard.comparison.previousWindow}: {payload.period.previousFrom} →{' '}
                {payload.period.previousTo}
              </Badge>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <DashboardLayout
        title={t.masterDashboard.title}
        subtitle={
          payload
            ? `${t.masterDashboard.variants[payload.activeVariant]} · ${t.masterDashboard.subtitle}`
            : t.masterDashboard.subtitle
        }
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isLoading={dashboardQuery.isLoading}
        isFetching={dashboardQuery.isFetching}
        error={dashboardQuery.error instanceof Error ? dashboardQuery.error.message : null}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.app.retry}
        onRefresh={() => void refreshAll()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.masterDashboard.widgets.kpisSection },
            { id: 'charts', label: t.masterDashboard.widgets.chartsSection },
            { id: 'health', label: t.masterDashboard.widgets.systemHealthSection },
            { id: 'formulas', label: t.masterDashboard.widgets.formulasSection },
            { id: 'feed', label: t.masterDashboard.widgets.feedSection },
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
            {payload?.canExport ? (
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
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_LIST.map((preset) => (
                <Button
                  key={preset}
                  size="sm"
                  variant={
                    (filters.from || filters.to ? 'CUSTOM' : periodPreset) === preset
                      ? 'primary'
                      : 'outline'
                  }
                  onClick={() => handleSelectPreset(preset)}
                >
                  {t.masterDashboard.presets[preset]}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {activeVariant !== 'PERSONAL' ? (
                <div className="w-full sm:w-64">
                  <DepartmentFilter
                    value={filters.departmentId}
                    onChange={(val) => updateFilters({ departmentId: val, page: 1 })}
                    departments={payload?.departments ?? []}
                    locale={locale}
                    allLabel={t.app.allDepartments}
                    ariaLabel={t.masterDashboard.feed.deptCol}
                  />
                </div>
              ) : null}
              <DateRangeFilter
                from={filters.from || payload?.period.from || ''}
                to={filters.to || payload?.period.to || ''}
                fromLabel={t.app.dateFrom}
                toLabel={t.app.dateTo}
                onChange={({ from, to }) => {
                  setPeriodPreset('CUSTOM');
                  updateFilters({ from, to, page: 1 });
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPeriodPreset('TODAY');
                  resetAllFilters();
                }}
              >
                {t.app.clearFilter}
              </Button>
            </div>
          </div>
        }
        kpis={
          payload && prefs.isWidgetVisible('kpis') ? (
            <MasterKpiGrid
              kpis={payload.kpis}
              locale={locale}
              t={t}
              compact={prefs.compactDensity}
              activeCrossFilterKey={filters.crossFilterKey}
              activeCrossFilterValue={filters.crossFilterValue}
              onCrossFilter={handleToggleCrossFilter}
              onDrillDown={(route) => router.push(route)}
            />
          ) : null
        }
        charts={
          payload && prefs.isWidgetVisible('charts') ? (
            <MasterChartsGrid
              charts={payload.charts}
              locale={locale}
              t={t}
              activeCrossFilterKey={filters.crossFilterKey}
              activeCrossFilterValue={filters.crossFilterValue}
              onCrossFilter={handleToggleCrossFilter}
            />
          ) : null
        }
      >
        <div className="space-y-4">
          {/* Personal Snapshot Strip when viewing PERSONAL variant */}
          {payload?.personalSnapshot && payload.activeVariant === 'PERSONAL' ? (
            <Card className="border-sky-200/80 dark:border-sky-900/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-sm font-semibold">
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                    {t.masterDashboard.variants.PERSONAL}
                  </span>
                  <Link href="/ess">
                    <Button size="sm" variant="outline">
                      {t.masterDashboard.quickActions.openEss}
                    </Button>
                  </Link>
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <UserCheck className="h-3.5 w-3.5" />
                    {t.masterDashboard.kpis['on-time-employees']}
                  </div>
                  <div className="mt-1 font-mono font-bold">
                    {payload.personalSnapshot.todayStatus ?? '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    {t.masterDashboard.kpis['checked-in-employees']}
                  </div>
                  <div className="mt-1 font-mono font-bold">
                    {payload.personalSnapshot.firstInLocal ?? '--:--'} /{' '}
                    {payload.personalSnapshot.lastOutLocal ?? '--:--'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <Bell className="h-3.5 w-3.5" />
                    {t.modules.M12}
                  </div>
                  <div className="mt-1 font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                    {payload.personalSnapshot.unreadNotificationsCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">
                    {t.masterDashboard.kpis['pending-approvals']}
                  </div>
                  <div className="mt-1 font-mono font-bold text-amber-600 dark:text-amber-400">
                    {payload.personalSnapshot.myPendingApprovalsCount}
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* System Health Panel (for IT_HEALTH / EXECUTIVE / Authorized Admins) */}
          {payload?.systemHealth && prefs.isWidgetVisible('health') ? (
            <MasterSystemHealthPanel health={payload.systemHealth} t={t} />
          ) : null}

          {/* Formula Auditability & Role-Aware Quick Actions */}
          {payload && prefs.isWidgetVisible('formulas') ? (
            <MasterFormulasAndActionsPanel
              formulas={payload.formulas}
              quickActions={payload.quickActions}
              t={t}
            />
          ) : null}

          {/* Cross-Module Operational Feed Table */}
          {payload && prefs.isWidgetVisible('feed') ? (
            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.masterDashboard.widgets.feedSection} ({payload.feedTable.total})
              </h2>
              <DataTable
                data={payload.feedTable.items}
                columns={feedColumns}
                page={payload.feedTable.page}
                pageSize={payload.feedTable.pageSize}
                total={payload.feedTable.total}
                searchValue={filters.search}
                searchPlaceholder={t.app.searchPlaceholder}
                onSearchChange={(val) => updateFilters({ search: val, page: 1 })}
                onPageChange={(page) => updateFilters({ page })}
                sortableColumnIds={[
                  'sourceModule',
                  'referenceCode',
                  'dateLocal',
                  'status',
                  'severity',
                ]}
                sortBy={filters.sortBy}
                sortDir={filters.sortDir}
                onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir, page: 1 })}
              />
            </div>
          ) : null}
        </div>
      </DashboardLayout>
    </div>
  );
}

export default function MasterDashboardPage() {
  return (
    <AppShell>
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <MasterDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

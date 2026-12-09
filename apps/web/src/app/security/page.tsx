'use client';

import * as React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type { SecurityAuditRowDto } from '@moffice/types';
import {
  AuditTimeline,
  Badge,
  Button,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  ExportMenu,
  KpiCard,
  Select,
  StatusBadge,
  type TimelineEntry,
} from '@moffice/ui';
import { Activity, AlertTriangle, Database, Lock, ShieldCheck, Users } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { SecurityOpsPanels } from '@/components/security/security-ops-panels';
import {
  BarChart,
  CalendarHeatmapChart,
  DonutChart,
  GaugeChart,
  HeatmapChart,
  StackedBarChart,
} from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { downloadProtectedExport, securityApi } from '@/lib/api';

function getVientianeDateOffset(daysOffset: number): string {
  const date = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(date);
}

function SecurityAuditDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'occurredAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M14');
  const [exporting, setExporting] = React.useState(false);
  const [sourceFilter, setSourceFilter] = React.useState<'ALL' | 'SECURITY_EVENT' | 'AUDIT_LOG'>(
    'ALL',
  );
  const [backupMessage, setBackupMessage] = React.useState<string | null>(null);

  const params = React.useMemo(() => {
    const p = new URLSearchParams({
      page: String(filters.page),
      pageSize: '12',
      sortDir: filters.sortDir,
      sourceFilter,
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
  }, [filters, sourceFilter]);

  const auditQuery = useQuery({
    queryKey: ['security-audit-dashboard', params.toString()],
    queryFn: () => securityApi.auditDashboard(params),
    enabled: hasPermission('security:audit:audit'),
  });

  const runBackupMut = useMutation({
    mutationFn: () => securityApi.runBackup('MANUAL'),
    onSuccess: () => {
      setBackupMessage(t.audit.backups.backupStartedOk);
      void auditQuery.refetch();
    },
  });

  const runDrillMut = useMutation({
    mutationFn: () => securityApi.runRestoreDrill(),
    onSuccess: () => {
      setBackupMessage(t.audit.backups.drillCompletedOk);
      void auditQuery.refetch();
    },
  });

  const savePolicyMut = useMutation({
    mutationFn: (patch: { retentionDays: number; cronExpression: string }) =>
      securityApi.updateBackupPolicy(patch),
    onSuccess: () => {
      setBackupMessage(t.audit.backups.policySavedOk);
      void auditQuery.refetch();
    },
  });

  const payload = auditQuery.data?.data;
  const lastUpdated = auditQuery.data?.meta.lastUpdatedUtc;

  const kpiMeta: Record<string, { label: string; icon: React.ReactNode }> = {
    activeSessions: { label: t.audit.kpis.activeSessions, icon: <Users className="h-4 w-4" /> },
    loginSuccess24h: {
      label: t.audit.kpis.loginSuccess24h,
      icon: <ShieldCheck className="h-4 w-4" />,
    },
    loginFailed24h: {
      label: t.audit.kpis.loginFailed24h,
      icon: <AlertTriangle className="h-4 w-4" />,
    },
    lockedAccounts: { label: t.audit.kpis.lockedAccounts, icon: <Lock className="h-4 w-4" /> },
    highSeverityEvents: {
      label: t.audit.kpis.highSeverityEvents,
      icon: <Activity className="h-4 w-4" />,
    },
    auditEvents24h: {
      label: t.audit.kpis.auditEvents24h,
      icon: <Database className="h-4 w-4" />,
    },
  };

  const columns = React.useMemo<Array<ColumnDef<SecurityAuditRowDto, unknown>>>(
    () => [
      {
        id: 'occurredAt',
        header: t.audit.columns.occurredAt,
        cell: ({ row }) => (
          <span className="text-xs whitespace-nowrap">
            {formatVientianeTimestamp(row.original.occurredAt, locale)}
          </span>
        ),
      },
      {
        id: 'source',
        header: t.audit.columns.source,
        cell: ({ row }) => (
          <Badge tone={row.original.source === 'AUDIT_LOG' ? 'info' : 'neutral'}>
            {row.original.source}
          </Badge>
        ),
      },
      {
        id: 'eventType',
        header: t.audit.columns.eventType,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.eventType}</span>,
      },
      {
        id: 'severity',
        header: t.audit.columns.severity,
        cell: ({ row }) => (
          <StatusBadge status={row.original.severity} label={t.severities[row.original.severity]} />
        ),
      },
      {
        id: 'user',
        header: t.audit.columns.user,
        cell: ({ row }) => <span className="text-xs">{row.original.username ?? '-'}</span>,
      },
      {
        id: 'ip',
        header: t.audit.columns.ip,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.ipAddress ?? '-'}</span>
        ),
      },
      {
        id: 'details',
        header: t.audit.columns.details,
        cell: ({ row }) => (
          <span className="block max-w-xs truncate font-mono text-xs text-slate-500">
            {row.original.detailsSummary}
          </span>
        ),
      },
    ],
    [locale, t],
  );

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/security/audit/export',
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
        `moffice-security-audit.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const today = getVientianeDateOffset(0);
  const datePresets = [
    { label: t.components.datePresets.last7d, from: getVientianeDateOffset(-7), to: today },
    { label: t.components.datePresets.last30d, from: getVientianeDateOffset(-30), to: today },
    { label: t.components.datePresets.thisMonth, from: `${today.slice(0, 7)}-01`, to: today },
  ];

  const auditTimelineItems: TimelineEntry[] = React.useMemo(
    () =>
      (payload?.table.items ?? []).slice(0, 6).map((row) => ({
        id: row.id,
        title: row.eventType,
        subtitle: row.detailsSummary,
        actor: row.username ?? undefined,
        timestampFormatted: formatVientianeTimestamp(row.occurredAt, locale),
        status: row.severity,
        statusLabel: t.severities[row.severity],
        metadata: row.ipAddress ?? undefined,
      })),
    [payload, locale, t],
  );

  const calendarRange: [string, string] = [
    filters.from || getVientianeDateOffset(-30),
    filters.to || today,
  ];

  return (
    <AppShell requiredPermission="security:audit:audit">
      <DashboardLayout
        title={t.audit.title}
        subtitle={t.audit.subtitle}
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={auditQuery.isFetching}
        isLoading={auditQuery.isLoading}
        error={
          auditQuery.isError
            ? auditQuery.error instanceof Error
              ? auditQuery.error.message
              : t.components.states.errorDesc
            : null
        }
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.components.states.retryButton}
        onRefresh={() => void auditQuery.refetch()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.audit.kpis.activeSessions },
            { id: 'chart-timeline', label: t.audit.charts.timeline },
            { id: 'chart-severity', label: t.audit.charts.bySeverity },
            { id: 'chart-event-types', label: t.audit.charts.byEventType },
            { id: 'chart-mfa-gauge', label: t.components.charts.mfaAdoptionTitle },
            { id: 'chart-heatmap', label: t.components.charts.hourSeverityTitle },
            { id: 'chart-calendar', label: t.components.charts.calendarActivityTitle },
            { id: 'audit-timeline', label: t.components.timelines.auditTitle },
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
          hasPermission('security:audit:export') ? (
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
          ) : null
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
              <Select
                aria-label={t.audit.columns.source}
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value as 'ALL' | 'SECURITY_EVENT' | 'AUDIT_LOG');
                  updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 });
                }}
                className="h-9 w-48 text-xs"
              >
                <option value="ALL">{t.audit.sourceFilter.all}</option>
                <option value="SECURITY_EVENT">{t.audit.sourceFilter.security}</option>
                <option value="AUDIT_LOG">{t.audit.sourceFilter.audit}</option>
              </Select>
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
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
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {prefs.isWidgetVisible('chart-timeline') ? (
                <div className="lg:col-span-2">
                  <StackedBarChart
                    title={t.audit.charts.timeline}
                    height={270}
                    categories={(payload?.charts.authTimeline ?? []).map((p) => p.date)}
                    series={[
                      {
                        name: 'Success',
                        data: (payload?.charts.authTimeline ?? []).map((p) => p.success),
                        color: '#0057B8',
                      },
                      {
                        name: 'Failed',
                        data: (payload?.charts.authTimeline ?? []).map((p) => p.failed),
                        color: '#E11D48',
                      },
                    ]}
                  />
                </div>
              ) : null}

              {prefs.isWidgetVisible('chart-severity') ? (
                <DonutChart
                  title={t.audit.charts.bySeverity}
                  height={270}
                  data={(payload?.charts.bySeverity ?? []).map((s) => ({
                    name: s.key,
                    value: s.value,
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'severity' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'severity',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              {prefs.isWidgetVisible('chart-event-types') ? (
                <BarChart
                  title={t.audit.charts.byEventType}
                  height={260}
                  horizontal
                  categories={(payload?.charts.byEventType ?? []).map((e) => e.key)}
                  data={(payload?.charts.byEventType ?? []).map((e) => ({
                    name: e.key,
                    value: e.value,
                    color: '#0EA5E9',
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'eventType' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'eventType',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              ) : null}

              {prefs.isWidgetVisible('chart-mfa-gauge') ? (
                <GaugeChart
                  title={t.components.charts.mfaAdoptionTitle}
                  height={260}
                  value={payload?.charts.mfaCoveragePercent ?? 0}
                  metricLabel="MFA"
                />
              ) : null}

              {prefs.isWidgetVisible('chart-heatmap') ? (
                <HeatmapChart
                  title={t.components.charts.hourSeverityTitle}
                  height={260}
                  xLabels={['00-03', '04-07', '08-11', '12-15', '16-19', '20-23']}
                  yLabels={['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']}
                  data={payload?.charts.heatmapByHourSeverity ?? []}
                />
              ) : null}
            </div>

            {prefs.isWidgetVisible('chart-calendar') ? (
              <CalendarHeatmapChart
                title={t.components.charts.calendarActivityTitle}
                height={220}
                range={calendarRange}
                data={payload?.charts.calendarDensity ?? []}
              />
            ) : null}
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <DataTable
              data={payload?.table.items ?? []}
              columns={columns}
              page={filters.page}
              pageSize={12}
              total={payload?.table.total ?? 0}
              onPageChange={(page) => updateFilters({ page })}
              searchValue={filters.search}
              onSearchChange={(search) => updateFilters({ search, page: 1 })}
              searchPlaceholder={t.app.searchPlaceholder}
              sortBy="occurredAt"
              sortDir={filters.sortDir}
              sortableColumnIds={['occurredAt']}
              onSortChange={(_col, sortDir) => updateFilters({ sortDir, page: 1 })}
            />
          </div>
          {prefs.isWidgetVisible('audit-timeline') ? (
            <AuditTimeline
              title={t.components.timelines.auditTitle}
              items={auditTimelineItems}
              emptyLabel={t.components.timelines.empty}
            />
          ) : null}
        </div>
        <div className="mt-6">
          <SecurityOpsPanels
            payload={payload}
            locale={locale}
            t={t}
            canManageBackups={Boolean(
              payload?.canManageBackups || hasPermission('security:backup:manage'),
            )}
            isRunningBackup={runBackupMut.isPending}
            isRunningDrill={runDrillMut.isPending}
            isSavingPolicy={savePolicyMut.isPending}
            feedbackMessage={backupMessage}
            onRunBackup={() => runBackupMut.mutate()}
            onRunRestoreDrill={() => runDrillMut.mutate()}
            onSavePolicy={(patch) => savePolicyMut.mutate(patch)}
          />
        </div>
      </DashboardLayout>
    </AppShell>
  );
}

export default function SecurityAuditDashboardPage() {
  return (
    <React.Suspense fallback={null}>
      <SecurityAuditDashboardInner />
    </React.Suspense>
  );
}

'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  ReportFormatDto,
  ReportJobRowDto,
  ReportScheduleDto,
  ReportScheduleFrequencyDto,
} from '@moffice/types';
import { Button, DashboardLayout, KpiCard, SkeletonLoader } from '@moffice/ui';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  FileCheck2,
  FolderKanban,
  ShieldCheck,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart } from '@/components/dashboard/charts';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { ReportBuilderPanel } from '@/components/reports/report-builder-panel';
import {
  ReportJobsPanel,
  ReportSchedulesPanel,
} from '@/components/reports/report-jobs-and-schedules';
import {
  ApiClientError,
  downloadProtectedExport,
  downloadProtectedGetFile,
  reportsApi,
} from '@/lib/api';

function ReportsCenterInner() {
  const queryClient = useQueryClient();
  const { locale, t, user } = useAppContext();
  const prefs = useWidgetPreferences('M13');

  const [activeTab, setActiveTab] = React.useState<'builder' | 'jobs' | 'schedules'>('builder');
  const [selectedTemplateCode, setSelectedTemplateCode] = React.useState('RPT-HR-DIRECTORY');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [departmentId, setDepartmentId] = React.useState('');
  const [searchQ, setSearchQ] = React.useState('');
  const [selectedColumns, setSelectedColumns] = React.useState<string[]>([]);
  const [groupBy, setGroupBy] = React.useState('');
  const [sortBy, setSortBy] = React.useState('');
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc');
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = React.useState<string | null>(null);
  const [actionBusy, setActionBusy] = React.useState(false);

  const dashboardQuery = useQuery({
    queryKey: ['reports-dashboard'],
    queryFn: () => reportsApi.dashboard({ page: 1, pageSize: 30 }),
    enabled: Boolean(user),
    refetchInterval: (q) => {
      const pending = q.state.data?.data?.kpis.pendingJobsCount ?? 0;
      return pending > 0 ? 3000 : false;
    },
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta?.lastUpdatedUtc;

  // Ensure initial permitted template & defaults match user's RBAC permissions
  React.useEffect(() => {
    if (!payload) return;
    const activeTpl =
      payload.templates.find((tp) => tp.code === selectedTemplateCode && tp.authorized) ??
      payload.templates.find((tp) => tp.authorized);
    if (activeTpl && activeTpl.code !== selectedTemplateCode) {
      setSelectedTemplateCode(activeTpl.code);
      setSelectedColumns(activeTpl.defaultColumns);
      setGroupBy(activeTpl.defaultGroupBy ?? '');
      setSortBy(activeTpl.defaultSortBy);
      setSortDir(activeTpl.defaultSortDir);
    } else if (activeTpl && selectedColumns.length === 0) {
      setSelectedColumns(activeTpl.defaultColumns);
      setGroupBy(activeTpl.defaultGroupBy ?? '');
      setSortBy(activeTpl.defaultSortBy);
      setSortDir(activeTpl.defaultSortDir);
    }
  }, [payload, selectedTemplateCode, selectedColumns.length]);

  const handleSelectTemplate = (code: string) => {
    setSelectedTemplateCode(code);
    const tpl = payload?.templates.find((tp) => tp.code === code);
    if (tpl) {
      setSelectedColumns(tpl.defaultColumns);
      setGroupBy(tpl.defaultGroupBy ?? '');
      setSortBy(tpl.defaultSortBy);
      setSortDir(tpl.defaultSortDir);
    }
  };

  const selectedTemplateAuthorized = Boolean(
    payload?.templates.find((tp) => tp.code === selectedTemplateCode && tp.authorized),
  );

  const previewQuery = useQuery({
    queryKey: [
      'reports-preview',
      selectedTemplateCode,
      from,
      to,
      departmentId,
      searchQ,
      selectedColumns.join(','),
      groupBy,
      sortBy,
      sortDir,
      locale,
    ],
    queryFn: () =>
      reportsApi.preview({
        templateCode: selectedTemplateCode,
        locale,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(searchQ ? { q: searchQ } : {}),
        ...(selectedColumns.length > 0 ? { columns: selectedColumns } : {}),
        groupBy: groupBy || null,
        ...(sortBy ? { sortBy } : {}),
        sortDir,
        page: 1,
        pageSize: 50,
      }),
    enabled: Boolean(payload) && selectedTemplateAuthorized && selectedColumns.length > 0,
  });

  const refreshAll = async () => {
    setBannerError(null);
    await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
    await queryClient.invalidateQueries({ queryKey: ['reports-preview'] });
  };

  const handleExportSync = async (format: 'XLSX' | 'PDF') => {
    setActionBusy(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      await downloadProtectedExport(
        '/reports/export',
        {
          templateCode: selectedTemplateCode,
          format,
          locale,
          mode: 'SYNC',
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(departmentId ? { departmentId } : {}),
          ...(searchQ ? { q: searchQ } : {}),
          ...(selectedColumns.length > 0 ? { columns: selectedColumns } : {}),
          groupBy: groupBy || null,
          ...(sortBy ? { sortBy } : {}),
          sortDir,
        },
        `${selectedTemplateCode.toLowerCase()}.${format.toLowerCase()}`,
      );
      await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunBackground = async (format: 'XLSX' | 'PDF') => {
    setActionBusy(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      await reportsApi.runJob({
        templateCode: selectedTemplateCode,
        format,
        locale,
        mode: 'BACKGROUND',
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(searchQ ? { q: searchQ } : {}),
        ...(selectedColumns.length > 0 ? { columns: selectedColumns } : {}),
        groupBy: groupBy || null,
        ...(sortBy ? { sortBy } : {}),
        sortDir,
      });
      setBannerNotice(t.reports.notices.backgroundQueued);
      setActiveTab('jobs');
      await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDownloadJob = async (job: ReportJobRowDto) => {
    setBannerError(null);
    try {
      await downloadProtectedGetFile(
        `/reports/jobs/${job.id}/download`,
        job.fileName ?? `${job.jobCode}.${job.format.toLowerCase()}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleRetryJob = async (job: ReportJobRowDto) => {
    setBannerError(null);
    try {
      await reportsApi.retryJob(job.id);
      await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreateSchedule = async (body: {
    templateCode: string;
    titleLo: string;
    titleEn: string;
    frequency: ReportScheduleFrequencyDto;
    dayOfWeek?: number | null;
    dayOfMonth?: number | null;
    timeLocal: string;
    format: ReportFormatDto;
    locale: 'lo' | 'en';
    departmentId?: string | null;
    recipientUserIds: string[];
  }) => {
    setBannerError(null);
    setBannerNotice(null);
    await reportsApi.createSchedule(body);
    setBannerNotice(t.reports.notices.scheduleCreated);
    await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
  };

  const handleToggleSchedule = async (s: ReportScheduleDto) => {
    await reportsApi.updateSchedule(s.id, { isActive: !s.isActive });
    await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
  };

  const handleRunScheduleNow = async (s: ReportScheduleDto) => {
    setBannerError(null);
    await reportsApi.runScheduleNow(s.id);
    setActiveTab('jobs');
    await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
  };

  const handleDeleteSchedule = async (s: ReportScheduleDto) => {
    await reportsApi.deleteSchedule(s.id);
    await queryClient.invalidateQueries({ queryKey: ['reports-dashboard'] });
  };

  const toggleColumn = (colId: string) => {
    setSelectedColumns((prev) => {
      if (prev.includes(colId)) {
        return prev.length > 1 ? prev.filter((c) => c !== colId) : prev;
      }
      return [...prev, colId];
    });
  };

  return (
    <div className="space-y-4">
      <div className="no-print flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#0057B8]" />
        <span>{t.reports.notices.securityGuarantee}</span>
      </div>

      {bannerError ? (
        <div className="no-print rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {bannerError}
        </div>
      ) : null}
      {bannerNotice ? (
        <div className="no-print rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {bannerNotice}
        </div>
      ) : null}

      <DashboardLayout
        title={t.reports.title}
        subtitle={t.reports.subtitle}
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
            { id: 'kpis', label: t.reports.kpis.availableReports },
            { id: 'charts', label: t.reports.sections.frequentlyUsed },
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
        kpis={
          payload && prefs.isWidgetVisible('kpis') ? (
            <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <KpiCard
                id="rpt-kpi-available"
                label={t.reports.kpis.availableReports}
                value={payload.kpis.availableReportsCount}
                locale={locale}
                compact={prefs.compactDensity}
                icon={<FolderKanban className="h-4 w-4" />}
              />
              <KpiCard
                id="rpt-kpi-recent"
                label={t.reports.kpis.recentHistory}
                value={payload.kpis.recentHistoryCount}
                locale={locale}
                compact={prefs.compactDensity}
                icon={<FileCheck2 className="h-4 w-4" />}
              />
              <KpiCard
                id="rpt-kpi-pending"
                label={t.reports.kpis.pendingJobs}
                value={payload.kpis.pendingJobsCount}
                locale={locale}
                compact={prefs.compactDensity}
                icon={<Clock className="h-4 w-4" />}
              />
              <KpiCard
                id="rpt-kpi-failed"
                label={t.reports.kpis.failedExports}
                value={payload.kpis.failedExportsCount}
                locale={locale}
                compact={prefs.compactDensity}
                icon={<AlertTriangle className="h-4 w-4" />}
              />
              <KpiCard
                id="rpt-kpi-completed"
                label={t.reports.kpis.totalGenerated}
                value={payload.kpis.totalGeneratedCount}
                locale={locale}
                compact={prefs.compactDensity}
                icon={<CheckCircle2 className="h-4 w-4" />}
              />
            </div>
          ) : null
        }
        charts={
          payload && prefs.isWidgetVisible('charts') ? (
            <div className="no-print grid grid-cols-1 gap-4 lg:grid-cols-2">
              <BarChart
                title={t.reports.sections.frequentlyUsed}
                horizontal
                categories={payload.frequentlyUsedTemplates.map((f) =>
                  locale === 'lo' ? f.nameLo : f.nameEn,
                )}
                data={payload.frequentlyUsedTemplates.map((f) => ({
                  name: f.code,
                  value: f.runCount,
                  color: '#0057B8',
                }))}
              />
              <DonutChart
                title={t.reports.sections.formatBreakdown}
                data={payload.formatBreakdown.map((f) => ({
                  name: f.format,
                  value: f.count,
                  color: f.format === 'XLSX' ? '#10B981' : '#0057B8',
                }))}
              />
            </div>
          ) : null
        }
      >
        <div className="space-y-4">
          <div className="no-print flex flex-wrap gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
            <Button
              size="sm"
              variant={activeTab === 'builder' ? 'primary' : 'outline'}
              onClick={() => setActiveTab('builder')}
            >
              <BarChart3 className="mr-1.5 h-3.5 w-3.5" />
              {t.reports.tabs.builder}
            </Button>
            <Button
              size="sm"
              variant={activeTab === 'jobs' ? 'primary' : 'outline'}
              onClick={() => setActiveTab('jobs')}
            >
              {t.reports.tabs.jobsHistory} ({payload?.jobsTable.total ?? 0})
            </Button>
            <Button
              size="sm"
              variant={activeTab === 'schedules' ? 'primary' : 'outline'}
              onClick={() => setActiveTab('schedules')}
            >
              {t.reports.tabs.schedules} ({payload?.schedules.length ?? 0})
            </Button>
          </div>

          {activeTab === 'builder' && payload ? (
            <ReportBuilderPanel
              templates={payload.templates}
              departments={payload.departments}
              selectedTemplateCode={selectedTemplateCode}
              onSelectTemplate={handleSelectTemplate}
              from={from}
              to={to}
              onChangeFrom={setFrom}
              onChangeTo={setTo}
              departmentId={departmentId}
              onChangeDepartmentId={setDepartmentId}
              searchQ={searchQ}
              onChangeSearchQ={setSearchQ}
              selectedColumns={selectedColumns}
              onToggleColumn={toggleColumn}
              onSelectAllPermitted={() => {
                const tpl = payload.templates.find((tp) => tp.code === selectedTemplateCode);
                if (tpl) setSelectedColumns(tpl.permittedColumns.map((c) => c.id));
              }}
              groupBy={groupBy}
              onChangeGroupBy={setGroupBy}
              sortBy={sortBy}
              onChangeSortBy={setSortBy}
              sortDir={sortDir}
              onToggleSortDir={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              onClearFilters={() => {
                setFrom('');
                setTo('');
                setDepartmentId('');
                setSearchQ('');
              }}
              onRefreshPreview={() => void previewQuery.refetch()}
              onExportSync={(fmt) => void handleExportSync(fmt)}
              onRunBackground={(fmt) => void handleRunBackground(fmt)}
              preview={previewQuery.data?.data ?? null}
              previewLoading={previewQuery.isFetching}
              actionBusy={actionBusy}
              canExport={payload.canExport}
              locale={locale}
              t={t}
            />
          ) : null}

          {activeTab === 'jobs' && payload ? (
            <ReportJobsPanel
              jobs={payload.jobsTable.items}
              onDownload={(j) => void handleDownloadJob(j)}
              onRetry={(j) => void handleRetryJob(j)}
              canExport={payload.canExport}
              locale={locale}
              t={t}
            />
          ) : null}

          {activeTab === 'schedules' && payload ? (
            <ReportSchedulesPanel
              schedules={payload.schedules}
              templates={payload.templates}
              departments={payload.departments}
              recipientCandidates={payload.recipientCandidates}
              canSchedule={payload.canSchedule}
              onCreateSchedule={handleCreateSchedule}
              onToggleActive={handleToggleSchedule}
              onRunNow={handleRunScheduleNow}
              onDelete={handleDeleteSchedule}
              locale={locale}
              t={t}
            />
          ) : null}
        </div>
      </DashboardLayout>
    </div>
  );
}

export default function ReportsAnalyticsPage() {
  return (
    <AppShell requiredPermission="reports:analytics:view">
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <ReportsCenterInner />
      </React.Suspense>
    </AppShell>
  );
}

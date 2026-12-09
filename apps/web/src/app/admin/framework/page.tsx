'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import {
  ApprovalTimeline,
  AuditTimeline,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  DashboardLayout,
  EmptyState,
  ErrorState,
  FormDialog,
  KpiCard,
  SkeletonLoader,
  type TimelineEntry,
} from '@moffice/ui';
import { Building2, ShieldCheck, Users } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import {
  AreaChart,
  BarChart,
  CalendarHeatmapChart,
  DonutChart,
  GaugeChart,
  HeatmapChart,
  LineChart,
  StackedBarChart,
} from '@/components/dashboard/charts';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { adminApi, fetchFoundationOverview } from '@/lib/api';

export default function FrameworkShowcasePage() {
  const { locale, t, hasPermission } = useAppContext();
  const [formOpen, setFormOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [showErrorPreview, setShowErrorPreview] = React.useState(false);

  const overviewQuery = useQuery({
    queryKey: ['foundation-overview'],
    queryFn: fetchFoundationOverview,
  });

  const usersParams = React.useMemo(() => new URLSearchParams({ page: '1', pageSize: '10' }), []);
  const usersQuery = useQuery({
    queryKey: ['framework-users-telemetry'],
    queryFn: () => adminApi.usersDashboard(usersParams),
    enabled: hasPermission('admin:users:view'),
  });

  const overview = overviewQuery.data?.data;
  const usersPayload = usersQuery.data?.data;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(new Date());
  const lastMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(
    new Date(Date.now() - 30 * 86_400_000),
  );

  const orgSeriesCategories = [
    t.foundation.metrics.departments,
    t.foundation.metrics.positions,
    t.foundation.metrics.roles,
    t.foundation.metrics.permissions,
    t.foundation.metrics.users,
  ];
  const orgSeriesValues = overview
    ? [
        overview.counts.departments,
        overview.counts.positions,
        overview.counts.roles,
        overview.counts.permissions,
        overview.counts.users,
      ]
    : [];

  const totalUsers = usersPayload?.kpis.find((k) => k.key === 'total')?.value ?? 0;
  const mfaUsers = usersPayload?.kpis.find((k) => k.key === 'mfaEnabled')?.value ?? 0;
  const mfaPercent = totalUsers > 0 ? Math.round((mfaUsers / totalUsers) * 100) : 0;

  const deptCodes = (usersPayload?.charts.byDepartment ?? []).map((d) => d.key);
  const deptCounts = (usersPayload?.charts.byDepartment ?? []).map((d) => d.value);

  const phaseTimeline: TimelineEntry[] = [
    {
      id: 'p1',
      title: 'Phase 01 · Requirements & Architecture',
      actor: 'LHSE Architecture Team',
      timestampFormatted: formatVientianeTimestamp('2026-11-26T00:00:00.000Z', locale),
      status: 'APPROVED',
      statusLabel: t.components.timelines.statuses.APPROVED,
    },
    {
      id: 'p2',
      title: 'Phase 02 · Project Foundation & Database',
      actor: 'Platform Engineering',
      timestampFormatted: formatVientianeTimestamp('2026-11-26T03:00:00.000Z', locale),
      status: 'APPROVED',
      statusLabel: t.components.timelines.statuses.APPROVED,
    },
    {
      id: 'p3',
      title: 'Phase 03 · Authentication & RBAC',
      actor: 'Security Engineering',
      timestampFormatted: formatVientianeTimestamp('2026-11-26T06:00:00.000Z', locale),
      status: 'APPROVED',
      statusLabel: t.components.timelines.statuses.APPROVED,
    },
    {
      id: 'p4',
      title: 'Phase 04 · Enterprise UI & Dashboard Framework',
      actor: 'Frontend Architecture',
      timestampFormatted: formatVientianeTimestamp(new Date().toISOString(), locale),
      status: 'SUBMITTED',
      statusLabel: t.components.timelines.statuses.SUBMITTED,
    },
  ];

  const userAuditEntries: TimelineEntry[] = (usersPayload?.table.items ?? [])
    .slice(0, 4)
    .map((u) => ({
      id: u.id,
      title: `${u.username} (${u.departmentCode ?? '-'})`,
      subtitle: locale === 'lo' ? u.displayNameLo : u.displayNameEn,
      timestampFormatted: formatVientianeTimestamp(u.createdAt, locale),
      status: u.isLocked ? 'LOCKED' : u.isActive ? 'ACTIVE' : 'INACTIVE',
      statusLabel: u.isLocked
        ? t.users.statuses.LOCKED
        : u.isActive
          ? t.users.statuses.ACTIVE
          : t.users.statuses.INACTIVE,
    }));

  return (
    <AppShell requiredPermission="admin:users:view">
      <DashboardLayout
        title={t.framework.title}
        subtitle={t.framework.subtitle}
        lastUpdatedFormatted={
          overviewQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(overviewQuery.data.meta.lastUpdatedUtc, locale)
            : null
        }
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={overviewQuery.isFetching || usersQuery.isFetching}
        onRefresh={() => {
          void overviewQuery.refetch();
          void usersQuery.refetch();
        }}
        actions={
          <Button variant="primary" size="sm" onClick={() => setFormOpen(true)}>
            {t.framework.dialogTestButton}
          </Button>
        }
        kpis={
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard
              id="dept"
              label={t.foundation.metrics.departments}
              value={overview?.counts.departments ?? 0}
              locale={locale}
              icon={<Building2 className="h-4 w-4" />}
            />
            <KpiCard
              id="roles"
              label={t.foundation.metrics.roles}
              value={overview?.counts.roles ?? 0}
              locale={locale}
              icon={<ShieldCheck className="h-4 w-4" />}
            />
            <KpiCard
              id="users"
              label={t.foundation.metrics.users}
              value={overview?.counts.users ?? 0}
              locale={locale}
              icon={<Users className="h-4 w-4" />}
            />
          </div>
        }
        charts={
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <LineChart
              title={t.components.charts.line}
              subtitle={t.framework.orgMetricsLineTitle}
              categories={orgSeriesCategories}
              series={[{ name: t.app.name, data: orgSeriesValues, color: '#0057B8' }]}
            />
            <AreaChart
              title={t.components.charts.area}
              subtitle={t.framework.orgMetricsLineTitle}
              categories={orgSeriesCategories}
              series={[{ name: t.app.name, data: orgSeriesValues, color: '#0EA5E9' }]}
            />
            <BarChart
              title={t.components.charts.bar}
              categories={deptCodes}
              data={deptCodes.map((code, i) => ({
                name: code,
                value: deptCounts[i] ?? 0,
                color: '#0057B8',
              }))}
            />
            <StackedBarChart
              title={t.components.charts.stackedBar}
              subtitle={t.framework.stackedRolesTitle}
              categories={deptCodes}
              series={[
                { name: t.foundation.metrics.users, data: deptCounts, color: '#0057B8' },
                {
                  name: t.foundation.metrics.departments,
                  data: deptCounts.map((c) => (c > 0 ? 1 : 0)),
                  color: '#0EA5E9',
                },
              ]}
            />
            <DonutChart
              title={t.components.charts.donut}
              data={(usersPayload?.charts.byStatus ?? []).map((s) => ({
                name: s.key,
                value: s.value,
              }))}
            />
            <GaugeChart title={t.components.charts.gauge} metricLabel="MFA" value={mfaPercent} />
            <HeatmapChart
              title={t.components.charts.heatmap}
              xLabels={deptCodes.length ? deptCodes : ['DEPT_01']}
              yLabels={[t.foundation.metrics.users]}
              data={(deptCodes.length ? deptCounts : [0]).map((val, idx) => [idx, 0, val])}
            />
            <CalendarHeatmapChart
              title={t.components.charts.calendarHeatmap}
              range={[lastMonth, today]}
              data={[[today, usersPayload?.table.total ?? 1]]}
            />
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ApprovalTimeline
            title={t.framework.phaseProgressTitle}
            items={phaseTimeline}
            emptyLabel={t.components.timelines.empty}
          />
          <AuditTimeline
            title={t.components.timelines.auditTitle}
            items={userAuditEntries}
            emptyLabel={t.components.timelines.empty}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <FileUploader moduleCode="M15" />

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-sm sm:text-base">
                {t.framework.emptyStateDemoTitle}
              </CardTitle>
              <Button variant="outline" size="sm" onClick={() => setShowErrorPreview((p) => !p)}>
                {t.framework.toggleSimulatedError}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {showErrorPreview ? (
                <ErrorState
                  title={t.components.states.errorTitle}
                  description={t.components.states.errorDesc}
                  retryLabel={t.components.states.retryButton}
                  onRetry={() => setShowErrorPreview(false)}
                />
              ) : (
                <EmptyState
                  title={t.components.states.emptyTitle}
                  description={t.components.states.emptyDesc}
                />
              )}
              <SkeletonLoader variant="card" rows={2} />
            </CardContent>
          </Card>
        </div>
      </DashboardLayout>

      <FormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={t.framework.dialogTestButton}
        closeLabel={t.app.close}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setFormOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setFormOpen(false);
                setConfirmOpen(true);
              }}
            >
              {t.components.dialog.confirmButton}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">{t.framework.subtitle}</p>
      </FormDialog>

      <ConfirmationDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => setConfirmOpen(false)}
        title={t.components.dialog.confirmTitle}
        description={t.framework.title}
        confirmLabel={t.components.dialog.confirmButton}
        cancelLabel={t.components.dialog.cancelButton}
        variant="primary"
      />
    </AppShell>
  );
}

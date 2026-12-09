'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import type { DependencyStatus } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  Input,
  KpiCard,
} from '@moffice/ui';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { ApiClientError, operationsApi } from '@/lib/api';

function depBadge(status: DependencyStatus, okLabel: string, degLabel: string, errLabel: string) {
  if (status === 'up') return <Badge tone="success">{okLabel}</Badge>;
  if (status === 'degraded' || status === 'not_configured') {
    return <Badge tone="warning">{degLabel}</Badge>;
  }
  return <Badge tone="danger">{errLabel}</Badge>;
}

function AdminOperationsInner() {
  const queryClient = useQueryClient();
  const { locale, t, hasPermission } = useAppContext();

  const statusQuery = useQuery({
    queryKey: ['admin-operations-status'],
    queryFn: operationsApi.getStatus,
    refetchInterval: 30_000,
  });

  const data = statusQuery.data?.data;
  const lastUpdated = statusQuery.data?.meta?.lastUpdatedUtc;
  const canManageMaintenance = hasPermission('admin:roles:manage');

  const [noticeLo, setNoticeLo] = React.useState('');
  const [noticeEn, setNoticeEn] = React.useState('');
  const [estimatedEndAtUtc, setEstimatedEndAtUtc] = React.useState('');
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerOk, setBannerOk] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!data) return;
    setNoticeLo(data.maintenance.noticeLo);
    setNoticeEn(data.maintenance.noticeEn);
    setEstimatedEndAtUtc(data.maintenance.estimatedEndAtUtc ?? '');
  }, [data]);

  const maintenanceMut = useMutation({
    mutationFn: (enabled: boolean) =>
      operationsApi.setMaintenance({
        enabled,
        noticeLo: noticeLo.trim() || undefined,
        noticeEn: noticeEn.trim() || undefined,
        estimatedEndAtUtc: estimatedEndAtUtc.trim() ? estimatedEndAtUtc.trim() : null,
      }),
    onSuccess: (res) => {
      setBannerError(null);
      setBannerOk(
        res.data.enabled
          ? t.adminOperations.maintenanceActiveLabel
          : t.adminOperations.maintenanceInactiveLabel,
      );
      void queryClient.invalidateQueries({ queryKey: ['admin-operations-status'] });
      void queryClient.invalidateQueries({ queryKey: ['public-maintenance-mode'] });
    },
    onError: (err) => {
      setBannerOk(null);
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorDesc);
    },
  });

  const monitorMut = useMutation({
    mutationFn: operationsApi.runMonitorCheck,
    onSuccess: () => {
      setBannerError(null);
      setBannerOk(t.adminOperations.runHealthSweepBtn);
      void queryClient.invalidateQueries({ queryKey: ['admin-operations-status'] });
    },
    onError: (err) => {
      setBannerOk(null);
      setBannerError(err instanceof ApiClientError ? err.message : t.components.states.errorDesc);
    },
  });

  return (
    <DashboardLayout
      title={t.adminOperations.title}
      subtitle={t.adminOperations.subtitle}
      lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
      lastUpdatedLabel={t.app.lastUpdated}
      refreshLabel={t.app.refresh}
      isFetching={statusQuery.isFetching}
      isLoading={statusQuery.isLoading}
      error={
        statusQuery.isError
          ? statusQuery.error instanceof Error
            ? statusQuery.error.message
            : t.components.states.errorDesc
          : null
      }
      errorTitle={t.components.states.errorTitle}
      retryLabel={t.components.states.retryButton}
      onRefresh={() => void statusQuery.refetch()}
      kpis={
        data ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              id="ops-env"
              label={t.adminOperations.labels.deploymentEnv}
              value={data.deploymentEnv.toUpperCase()}
              locale={locale}
              drillDownHint={`${t.adminOperations.labels.runtimeRole}: ${data.runtimeRole}`}
              icon={<Server className="h-5 w-5" />}
            />
            <KpiCard
              id="ops-employees"
              label={t.adminOperations.labels.activeEmployees}
              value={data.dataHygiene.activeEmployeesCount}
              locale={locale}
              drillDownHint={`${t.adminOperations.labels.departments}: ${data.dataHygiene.departmentsCount}`}
              icon={<Activity className="h-5 w-5" />}
            />
            <KpiCard
              id="ops-demo"
              label={t.adminOperations.labels.demoEmployees}
              value={data.dataHygiene.demoEmployeesCount + data.dataHygiene.devUsersCount}
              locale={locale}
              drillDownHint={`${t.adminOperations.labels.devUsers}: ${data.dataHygiene.devUsersCount}`}
              icon={<ShieldAlert className="h-5 w-5" />}
            />
            <KpiCard
              id="ops-migration"
              label={t.adminOperations.labels.latestMigration}
              value={data.appliedMigrationsCount}
              locale={locale}
              drillDownHint={data.latestMigrationName ?? '-'}
              icon={<Database className="h-5 w-5" />}
            />
          </div>
        ) : null
      }
      filters={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {lastUpdated ? <span>{formatVientianeTimestamp(lastUpdated, locale)}</span> : null}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => monitorMut.mutate()}
            disabled={monitorMut.isPending}
          >
            <Activity className="h-4 w-4" />
            <span>{t.adminOperations.runHealthSweepBtn}</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {data ? (
          <div
            className={
              data.productionReady
                ? 'flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
            }
          >
            {data.productionReady ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            )}
            <div className="space-y-1 text-sm">
              <p className="font-semibold">
                {data.productionReady
                  ? t.adminOperations.readyBanner
                  : t.adminOperations.notReadyBanner}
              </p>
            </div>
          </div>
        ) : null}

        {bannerError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
            {bannerError}
          </div>
        ) : null}
        {bannerOk ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
            {bannerOk}
          </div>
        ) : null}

        {data ? (
          <>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                  <span className="flex items-center gap-2">
                    <Wrench className="h-4 w-4 text-[#0057B8]" />
                    <span>{t.adminOperations.maintenanceBannerTitle}</span>
                  </span>
                  <Badge tone={data.maintenance.enabled ? 'warning' : 'success'}>
                    {data.maintenance.enabled
                      ? t.adminOperations.maintenanceActiveLabel
                      : t.adminOperations.maintenanceInactiveLabel}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t.adminOperations.noticeLoLabel}
                    </label>
                    <Input
                      value={noticeLo}
                      onChange={(e) => setNoticeLo(e.target.value)}
                      disabled={!canManageMaintenance}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t.adminOperations.noticeEnLabel}
                    </label>
                    <Input
                      value={noticeEn}
                      onChange={(e) => setNoticeEn(e.target.value)}
                      disabled={!canManageMaintenance}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="w-full max-w-sm space-y-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t.adminOperations.estimatedEndLabel}
                    </label>
                    <Input
                      value={estimatedEndAtUtc}
                      onChange={(e) => setEstimatedEndAtUtc(e.target.value)}
                      placeholder="2026-12-08T18:00:00.000Z"
                      disabled={!canManageMaintenance}
                    />
                  </div>
                  {canManageMaintenance ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {data.maintenance.enabled ? (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={maintenanceMut.isPending}
                          onClick={() => maintenanceMut.mutate(false)}
                          data-testid="disable-maintenance-btn"
                        >
                          {t.adminOperations.disableMaintenanceBtn}
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={maintenanceMut.isPending}
                          onClick={() => maintenanceMut.mutate(true)}
                          data-testid="enable-maintenance-btn"
                        >
                          {t.adminOperations.enableMaintenanceBtn}
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <HardDrive className="h-4 w-4 text-[#0057B8]" />
                    <span>{t.adminOperations.queuesSection}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
                    <span>PostgreSQL</span>
                    {depBadge(
                      data.infrastructure.databaseStatus,
                      t.foundation.statusOk,
                      t.foundation.statusDegraded,
                      t.foundation.statusError,
                    )}
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
                    <span>Redis</span>
                    {depBadge(
                      data.infrastructure.redisStatus,
                      t.foundation.statusOk,
                      t.foundation.statusDegraded,
                      t.foundation.statusError,
                    )}
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
                    <span>Private Storage ({data.storageDriver})</span>
                    {depBadge(
                      data.infrastructure.storageStatus,
                      t.foundation.statusOk,
                      t.foundation.statusDegraded,
                      t.foundation.statusError,
                    )}
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
                    <span>ZKTeco K50 Gateway</span>
                    {depBadge(
                      data.infrastructure.zktecoGatewayStatus,
                      t.foundation.statusOk,
                      t.foundation.statusDegraded,
                      t.foundation.statusError,
                    )}
                  </div>
                  <div className="space-y-1.5 pt-2">
                    {data.infrastructure.queues.map((q) => (
                      <div
                        key={q.name}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-900"
                      >
                        <span className="font-mono font-semibold">{q.name}</span>
                        <span>
                          wait={q.waiting} · active={q.active} · failed={q.failed}
                        </span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-[#0057B8]" />
                    <span>{t.adminOperations.hygieneSection}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.demoMode}</p>
                    <p className="mt-1 font-mono font-semibold">{String(data.demoMode)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.swagger}</p>
                    <p className="mt-1 font-mono font-semibold">{String(data.swaggerEnabled)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.backupScheduler}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {String(data.backupSchedulerEnabled)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.positions}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {data.dataHygiene.positionsCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.deviceMappings}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {data.dataHygiene.activeDeviceMappingsCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.authorizedDevices}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {data.dataHygiene.authorizedBiometricDevicesCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{t.adminOperations.labels.openQuestions}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {data.dataHygiene.openQuestionsCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <p className="text-slate-500">{data.backups.policyCode ?? 'BKP-DAILY-0200'}</p>
                    <p className="mt-1 font-mono font-semibold">
                      {data.backups.retentionDays ?? '-'}d AES-GCM
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t.adminOperations.releaseGatesSection}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-sm">
                {data.releaseGates.map((gate) => (
                  <div
                    key={gate.key}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {locale === 'lo' ? gate.labelLo : gate.labelEn}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {locale === 'lo' ? gate.detailLo : gate.detailEn}
                      </p>
                    </div>
                    <Badge tone={gate.passed ? 'success' : 'warning'}>
                      {gate.passed ? t.adminOperations.gatePassed : t.adminOperations.gateBlocked}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
    </DashboardLayout>
  );
}

export default function AdminOperationsPage() {
  return (
    <AppShell anyRequiredPermissions={['admin:users:view', 'security:audit:audit']}>
      <AdminOperationsInner />
    </AppShell>
  );
}

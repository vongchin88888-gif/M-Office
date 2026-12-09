'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatVientianeTimestamp, MODULE_REGISTRY } from '@moffice/config';
import type { DependencyStatus } from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, cn } from '@moffice/ui';
import {
  Activity,
  Building2,
  CheckCircle2,
  Database,
  HardDrive,
  Layers,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { fetchFoundationOverview, fetchReadiness } from '@/lib/api';
import { useAppContext } from './app-context';
import { AppShell } from './app-shell';

function statusTone(status: DependencyStatus | 'ok' | 'degraded' | 'error') {
  if (status === 'up' || status === 'ok') return 'success' as const;
  if (status === 'degraded') return 'warning' as const;
  return 'danger' as const;
}

export function FoundationShell() {
  const { locale, t } = useAppContext();

  const readinessQuery = useQuery({
    queryKey: ['foundation-readiness'],
    queryFn: fetchReadiness,
  });

  const overviewQuery = useQuery({
    queryKey: ['foundation-overview'],
    queryFn: fetchFoundationOverview,
  });

  const isLoading = readinessQuery.isLoading || overviewQuery.isLoading;
  const hasError = readinessQuery.isError || overviewQuery.isError;
  const isFetching = readinessQuery.isFetching || overviewQuery.isFetching;

  const handleRefresh = () => {
    void readinessQuery.refetch();
    void overviewQuery.refetch();
  };

  const overview = overviewQuery.data?.data;
  const readiness = readinessQuery.data;
  const lastUpdatedIso = overviewQuery.data?.meta.lastUpdatedUtc ?? readiness?.timestampUtc ?? null;

  return (
    <AppShell>
      <div className="space-y-6">
        <section className="rounded-2xl bg-gradient-to-r from-[#10233F] via-[#0057B8] to-[#0EA5E9] p-6 text-white shadow-md">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium">
                <ShieldCheck className="h-3.5 w-3.5" />
                {t.app.phaseBadge}
              </span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                {t.foundation.heroTitle}
              </h1>
              <p className="max-w-2xl text-sm text-sky-100">{t.foundation.heroDescription}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {lastUpdatedIso ? (
                <div className="rounded-xl bg-white/10 px-4 py-3 text-xs backdrop-blur-sm">
                  <p className="text-sky-100">{t.app.lastUpdated}</p>
                  <p className="mt-0.5 font-semibold" data-testid="last-updated">
                    {formatVientianeTimestamp(lastUpdatedIso, locale)}
                  </p>
                </div>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefresh}
                disabled={isFetching}
                className="border-white/30 bg-white/10 text-white hover:bg-white/20"
                data-testid="refresh-button"
              >
                <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
                <span>{t.app.refresh}</span>
              </Button>
            </div>
          </div>
        </section>

        {isLoading ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-8 text-sm text-slate-600 dark:text-slate-300">
              <RefreshCw className="h-5 w-5 animate-spin text-[#0057B8]" />
              <span>{t.foundation.loading}</span>
            </CardContent>
          </Card>
        ) : null}

        {!isLoading && hasError ? (
          <Card className="border-rose-300 dark:border-rose-800">
            <CardContent className="flex flex-col gap-3 py-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-rose-700 dark:text-rose-300">
                  {t.foundation.errorTitle}
                </p>
              </div>
              <Button variant="primary" size="sm" onClick={handleRefresh}>
                {t.foundation.retry}
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {readiness ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.foundation.healthTitle}
              </h2>
              <Badge tone={statusTone(readiness.status)}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {readiness.status === 'ok'
                  ? t.foundation.statusOk
                  : readiness.status === 'degraded'
                    ? t.foundation.statusDegraded
                    : t.foundation.statusError}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Card>
                <CardContent className="flex items-start justify-between pt-5">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.foundation.checks.database}
                    </p>
                    <p className="mt-1 text-lg font-bold">
                      {readiness.checks.database.latencyMs ?? '-'} ms
                    </p>
                  </div>
                  <Badge tone={statusTone(readiness.checks.database.status)}>
                    <Database className="h-3.5 w-3.5" />
                    {readiness.checks.database.status.toUpperCase()}
                  </Badge>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="flex items-start justify-between pt-5">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.foundation.checks.redis}
                    </p>
                    <p className="mt-1 text-lg font-bold">
                      {readiness.checks.redis.latencyMs ?? '-'} ms
                    </p>
                  </div>
                  <Badge tone={statusTone(readiness.checks.redis.status)}>
                    <Activity className="h-3.5 w-3.5" />
                    {readiness.checks.redis.status.toUpperCase()}
                  </Badge>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="flex items-start justify-between pt-5">
                  <div className="min-w-0 pr-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.foundation.checks.queue}
                    </p>
                    <p className="mt-1 truncate text-xs font-medium text-slate-700 dark:text-slate-300">
                      {readiness.checks.queue.detail ?? '-'}
                    </p>
                  </div>
                  <Badge tone={statusTone(readiness.checks.queue.status)}>
                    <Server className="h-3.5 w-3.5" />
                    {readiness.checks.queue.status.toUpperCase()}
                  </Badge>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="flex items-start justify-between pt-5">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.foundation.checks.storage}
                    </p>
                    <p className="mt-1 text-sm font-semibold">{readiness.checks.storage.driver}</p>
                  </div>
                  <Badge tone={statusTone(readiness.checks.storage.status)}>
                    <HardDrive className="h-3.5 w-3.5" />
                    {readiness.checks.storage.status.toUpperCase()}
                  </Badge>
                </CardContent>
              </Card>
            </div>
          </section>
        ) : null}

        {overview ? (
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-1">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#0057B8]" />
                  <span>{t.foundation.orgSummaryTitle}</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview.organization.code}
                  </p>
                  <p className="text-sm font-semibold">
                    {locale === 'lo' ? overview.organization.nameLo : overview.organization.nameEn}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      ['departments', overview.counts.departments],
                      ['positions', overview.counts.positions],
                      ['roles', overview.counts.roles],
                      ['permissions', overview.counts.permissions],
                      ['users', overview.counts.users],
                      ['employees', overview.counts.employees],
                    ] as const
                  ).map(([metricKey, val]) => (
                    <div
                      key={metricKey}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3"
                    >
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t.foundation.metrics[metricKey]}
                      </p>
                      <p className="mt-1 text-xl font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                        {val}
                      </p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[#0057B8]" />
                  <span>{t.foundation.departmentsTitle}</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {overview.departments.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-500">
                    {t.foundation.emptyDepartments}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                          <th className="py-2 pr-4">{t.foundation.tableColumns.code}</th>
                          <th className="py-2 pr-4">{t.foundation.tableColumns.nameLo}</th>
                          <th className="py-2 pr-4">{t.foundation.tableColumns.nameEn}</th>
                          <th className="py-2">{t.foundation.tableColumns.status}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.departments.map((dept) => (
                          <tr
                            key={dept.id}
                            className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                          >
                            <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                              {dept.code}
                            </td>
                            <td className="py-2.5 pr-4">{dept.nameLo}</td>
                            <td className="py-2.5 pr-4 text-slate-600 dark:text-slate-300">
                              {dept.nameEn}
                            </td>
                            <td className="py-2.5">
                              <Badge tone={dept.isActive ? 'success' : 'neutral'}>
                                {dept.isActive ? t.foundation.statusOk : '-'}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t.foundation.modulesGridTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {MODULE_REGISTRY.map((mod) => (
                <Link
                  key={mod.code}
                  href={mod.route}
                  className="flex items-center justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 p-3.5 hover:border-[#0EA5E9] hover:bg-sky-50/40 dark:hover:bg-sky-950/20 transition-colors"
                >
                  <div className="min-w-0 pr-2">
                    <p className="text-xs font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                      {mod.code} · {mod.route}
                    </p>
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {t.modules[mod.code]}
                    </p>
                  </div>
                  <Badge tone="neutral">{mod.phase}</Badge>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

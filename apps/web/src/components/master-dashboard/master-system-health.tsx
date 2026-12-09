'use client';

import * as React from 'react';
import Link from 'next/link';
import type { Dictionary } from '@moffice/config';
import type {
  DependencyStatus,
  MasterDashboardPayload,
  MasterQuickActionDto,
  MasterSystemHealthDto,
} from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@moffice/ui';
import {
  Activity,
  ArrowRight,
  Cpu,
  Database,
  HardDrive,
  Lock,
  Server,
  ShieldCheck,
} from 'lucide-react';

function statusBadgeTone(status: DependencyStatus | 'ok' | 'degraded') {
  if (status === 'up' || status === 'ok') return 'success';
  if (status === 'degraded' || status === 'not_configured') return 'warning';
  return 'danger';
}

export function MasterSystemHealthPanel({
  health,
  t,
}: {
  health: MasterSystemHealthDto;
  t: Dictionary;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Core Infrastructure */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Server className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.masterDashboard.systemHealth.infraTitle}
            </CardTitle>
            <Badge tone={statusBadgeTone(health.infrastructureStatus)}>
              {health.infrastructureStatus.toUpperCase()}
            </Badge>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-slate-500">
                  <Database className="h-3.5 w-3.5" />
                  PostgreSQL
                </span>
                <Badge tone={statusBadgeTone(health.checks.database.status)}>
                  {health.checks.database.status.toUpperCase()}
                </Badge>
              </div>
              <div className="mt-1 font-mono font-bold">
                {health.checks.database.latencyMs !== undefined
                  ? `${health.checks.database.latencyMs} ms`
                  : '-'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-slate-500">
                  <Activity className="h-3.5 w-3.5" />
                  Redis
                </span>
                <Badge tone={statusBadgeTone(health.checks.redis.status)}>
                  {health.checks.redis.status.toUpperCase()}
                </Badge>
              </div>
              <div className="mt-1 font-mono font-bold">
                {health.checks.redis.latencyMs !== undefined
                  ? `${health.checks.redis.latencyMs} ms`
                  : '-'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">BullMQ</span>
                <Badge tone={statusBadgeTone(health.checks.queue.status)}>
                  {health.checks.queue.status.toUpperCase()}
                </Badge>
              </div>
              <div className="mt-1 truncate font-mono text-[11px] font-medium">
                {health.checks.queue.detail ?? '-'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-slate-500">
                  <HardDrive className="h-3.5 w-3.5" />
                  Storage
                </span>
                <Badge tone={statusBadgeTone(health.checks.storage.status)}>
                  {health.checks.storage.status.toUpperCase()}
                </Badge>
              </div>
              <div className="mt-1 truncate font-mono text-[11px] font-medium">
                {health.checks.storage.detail ?? '-'}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Identity & Security Telemetry */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.masterDashboard.systemHealth.securityTitle}
            </CardTitle>
            {!health.identityAndSecurity.authorized ? (
              <Badge tone="neutral">
                <Lock className="mr-1 h-3 w-3" />
                {t.masterDashboard.availability.restrictedBadge}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">{t.masterDashboard.systemHealth.activeSessions}</div>
              <div className="mt-1 font-mono text-base font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                {health.identityAndSecurity.activeSessions ?? '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">{t.masterDashboard.systemHealth.lockedUsers}</div>
              <div className="mt-1 font-mono text-base font-bold text-rose-600 dark:text-rose-400">
                {health.identityAndSecurity.lockedUsers ?? '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">{t.masterDashboard.systemHealth.mfaCoverage}</div>
              <div className="mt-1 font-mono text-base font-bold">
                {health.identityAndSecurity.mfaCoveragePercent !== null
                  ? `${health.identityAndSecurity.mfaCoveragePercent}%`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">
                {t.masterDashboard.systemHealth.highSeverityEvents}
              </div>
              <div className="mt-1 font-mono text-base font-bold text-amber-600 dark:text-amber-400">
                {health.identityAndSecurity.highSeverityEventsInRange ?? '—'}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Biometric ZKTeco Fleet Health */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Cpu className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.masterDashboard.systemHealth.devicesTitle}
            </CardTitle>
            {!health.biometricDevices.authorized ? (
              <Badge tone="neutral">
                <Lock className="mr-1 h-3 w-3" />
                {t.masterDashboard.availability.restrictedBadge}
              </Badge>
            ) : (
              <Link href="/attendance/devices">
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs">
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            )}
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">{t.masterDashboard.kpis['device-health']}</div>
              <div className="mt-1 font-mono text-base font-bold text-emerald-600 dark:text-emerald-400">
                {health.biometricDevices.authorized
                  ? `${health.biometricDevices.onlineOrStandbyDevices} / ${health.biometricDevices.totalDevices}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">Degraded / Offline</div>
              <div className="mt-1 font-mono text-base font-bold text-amber-600 dark:text-amber-400">
                {health.biometricDevices.authorized
                  ? `${health.biometricDevices.degradedDevices} / ${health.biometricDevices.offlineDevices}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">{t.masterDashboard.systemHealth.quarantineUsers}</div>
              <div className="mt-1 font-mono text-base font-bold">
                {health.biometricDevices.authorized
                  ? health.biometricDevices.quarantineUnmappedCount
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/60">
              <div className="text-slate-500">
                {t.masterDashboard.systemHealth.failedQueueEvents}
              </div>
              <div className="mt-1 font-mono text-base font-bold">
                {health.biometricDevices.authorized
                  ? health.biometricDevices.failedOrRetryCount
                  : '—'}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function MasterFormulasAndActionsPanel({
  formulas,
  quickActions,
  t,
}: {
  formulas: MasterDashboardPayload['formulas'];
  quickActions: MasterQuickActionDto[];
  t: Dictionary;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">
            {t.masterDashboard.formulas.title}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            {t.masterDashboard.formulas.attendanceRateDesc} ·{' '}
            {t.masterDashboard.formulas.taskCompletionDesc}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {formulas.map((f) => (
              <div
                key={f.key}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-900/50"
              >
                <div className="font-mono text-[10px] font-semibold text-slate-500">{f.key}</div>
                <div className="mt-1 font-mono text-base font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                  {f.resultPercent !== null ? `${f.resultPercent}%` : `${f.resultValue ?? 0}`}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {t.masterDashboard.formulas.numeratorLabel}: {f.numerator} /{' '}
                  {t.masterDashboard.formulas.denominatorLabel}: {f.denominator}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
            {t.masterDashboard.formulas.zeroSafeNote}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">
            {t.masterDashboard.quickActionsTitle}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {quickActions.map((qa) => {
            const label =
              t.masterDashboard.quickActions[
                qa.labelKey as keyof typeof t.masterDashboard.quickActions
              ] ?? qa.labelKey;
            return (
              <Link key={qa.id} href={qa.route}>
                <Button size="sm" variant="outline" className="min-h-[38px] text-xs">
                  <Badge tone="neutral" className="mr-1.5 text-[10px]">
                    {qa.moduleCode}
                  </Badge>
                  {label}
                </Button>
              </Link>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}

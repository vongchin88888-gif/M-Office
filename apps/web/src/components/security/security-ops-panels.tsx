'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  BackupJobStatusDto,
  DependencyStatus,
  Locale,
  SecurityAuditDashboardPayload,
} from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from '@moffice/ui';
import { CheckCircle2, Database, HardDrive, RefreshCw, ShieldCheck } from 'lucide-react';

function renderDepBadge(status: DependencyStatus | undefined, t: Dictionary) {
  if (status === 'up') {
    return <Badge tone="success">{t.foundation.statusOk}</Badge>;
  }
  if (status === 'degraded' || status === 'not_configured') {
    return <Badge tone="warning">{t.foundation.statusDegraded}</Badge>;
  }
  return <Badge tone="danger">{t.foundation.statusError}</Badge>;
}

function backupStatusVariant(
  status: BackupJobStatusDto,
): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'VERIFIED' || status === 'COMPLETED') return 'success';
  if (status === 'FAILED') return 'danger';
  return 'info';
}

export function SecurityOpsPanels({
  payload,
  locale,
  t,
  canManageBackups,
  isRunningBackup,
  isRunningDrill,
  isSavingPolicy,
  feedbackMessage,
  onRunBackup,
  onRunRestoreDrill,
  onSavePolicy,
}: {
  payload: SecurityAuditDashboardPayload | undefined;
  locale: Locale;
  t: Dictionary;
  canManageBackups: boolean;
  isRunningBackup: boolean;
  isRunningDrill: boolean;
  isSavingPolicy: boolean;
  feedbackMessage: string | null;
  onRunBackup: () => void;
  onRunRestoreDrill: () => void;
  onSavePolicy: (patch: { retentionDays: number; cronExpression: string }) => void;
}) {
  const health = payload?.integrationHealth;
  const backup = payload?.backupStatus;
  const auditItems = payload?.auditActivity?.recentAuditLogs ?? [];

  const [retentionDays, setRetentionDays] = React.useState<string>('30');
  const [cronExpression, setCronExpression] = React.useState<string>('0 2 * * *');

  React.useEffect(() => {
    if (backup?.policy) {
      setRetentionDays(String(backup.policy.retentionDays));
      setCronExpression(backup.policy.cronExpression);
    }
  }, [backup?.policy]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4 text-[#0057B8]" />
              <span>{t.audit.integrationHealth.title}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span>{t.audit.integrationHealth.postgres}</span>
              {renderDepBadge(health?.databaseStatus, t)}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span>{t.audit.integrationHealth.redis}</span>
              {renderDepBadge(health?.redisStatus, t)}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span>{t.audit.integrationHealth.queue}</span>
              {renderDepBadge(health?.queueStatus, t)}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span>{t.audit.integrationHealth.storage}</span>
              {renderDepBadge(health?.storageStatus, t)}
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span>{t.audit.integrationHealth.gateway}</span>
              {renderDepBadge(health?.zktecoGatewayStatus, t)}
            </div>

            {health ? (
              <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2 text-center dark:bg-slate-900">
                  <div className="text-xs text-slate-500">
                    {t.audit.integrationHealth.devicesTotal}
                  </div>
                  <div className="text-base font-semibold">{health.deviceSummary.total}</div>
                </div>
                <div className="rounded-lg bg-emerald-50 p-2 text-center dark:bg-emerald-950/30">
                  <div className="text-xs text-emerald-700 dark:text-emerald-300">
                    {t.audit.integrationHealth.devicesOnline}
                  </div>
                  <div className="text-base font-semibold text-emerald-700 dark:text-emerald-300">
                    {health.deviceSummary.online}
                  </div>
                </div>
                <div className="rounded-lg bg-amber-50 p-2 text-center dark:bg-amber-950/30">
                  <div className="text-xs text-amber-700 dark:text-amber-300">
                    {t.audit.integrationHealth.devicesDegraded}
                  </div>
                  <div className="text-base font-semibold text-amber-700 dark:text-amber-300">
                    {health.deviceSummary.degraded}
                  </div>
                </div>
                <div className="rounded-lg bg-rose-50 p-2 text-center dark:bg-rose-950/30">
                  <div className="text-xs text-rose-700 dark:text-rose-300">
                    {t.audit.integrationHealth.devicesOffline}
                  </div>
                  <div className="text-base font-semibold text-rose-700 dark:text-rose-300">
                    {health.deviceSummary.offline}
                  </div>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-[#0057B8]" />
              <span>{t.audit.auditActivity.title}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {auditItems.length === 0 ? (
              <p className="text-sm text-slate-500">{t.audit.auditActivity.empty}</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {auditItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0057B8]">
                        {item.moduleCode} · {item.action}
                      </span>
                      <span className="text-slate-500">
                        {formatVientianeTimestamp(item.occurredAtUtc, locale)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
                      <span>
                        {t.audit.auditActivity.entity}: {item.entityType}
                        {item.actorUsername ? ` (${item.actorUsername})` : ''}
                      </span>
                      {item.correlationId ? (
                        <span className="font-mono text-[11px] text-slate-400">
                          {item.correlationId.slice(0, 8)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <HardDrive className="h-4 w-4 text-[#0057B8]" />
              <span>{t.audit.backups.title}</span>
            </CardTitle>
            {backup?.policy ? (
              <Badge tone={backup.encryptionEnabled ? 'success' : 'warning'}>
                {t.audit.backups.encryption}: {backup.policy.encryptionAlg}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {feedbackMessage ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{feedbackMessage}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="text-slate-500">{t.audit.backups.policyCode}</div>
              <div className="mt-1 font-mono text-sm font-semibold">
                {backup?.policy?.policyCode ?? 'BKP-DAILY-0200'}
              </div>
              <div className="mt-1 text-slate-500">
                {locale === 'lo' ? backup?.policy?.nameLo : backup?.policy?.nameEn}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="text-slate-500">{t.audit.backups.lastBackup}</div>
              <div className="mt-1 text-sm font-medium">
                {backup?.lastSuccessfulBackupAtUtc
                  ? formatVientianeTimestamp(backup.lastSuccessfulBackupAtUtc, locale)
                  : '-'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="text-slate-500">{t.audit.backups.lastVerified}</div>
              <div className="mt-1 text-sm font-medium">
                {backup?.lastVerifiedRestoreAtUtc
                  ? formatVientianeTimestamp(backup.lastVerifiedRestoreAtUtc, locale)
                  : '-'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
              <label className="text-slate-500" htmlFor="retention-days-input">
                {t.audit.backups.retentionDays}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <Input
                  id="retention-days-input"
                  type="number"
                  min={7}
                  max={3650}
                  disabled={!canManageBackups}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                  className="h-8 text-xs"
                />
                {canManageBackups ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isSavingPolicy}
                    onClick={() =>
                      onSavePolicy({
                        retentionDays: Number(retentionDays) || 30,
                        cronExpression: cronExpression.trim() || '0 2 * * *',
                      })
                    }
                  >
                    {t.audit.backups.savePolicy}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {canManageBackups ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" disabled={isRunningBackup || isRunningDrill} onClick={onRunBackup}>
                <RefreshCw
                  className={`mr-2 h-3.5 w-3.5 ${isRunningBackup ? 'animate-spin' : ''}`}
                />
                {t.audit.backups.runBackup}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={isRunningBackup || isRunningDrill}
                onClick={onRunRestoreDrill}
              >
                <ShieldCheck className="mr-2 h-3.5 w-3.5" />
                {t.audit.backups.runRestoreDrill}
              </Button>
            </div>
          ) : null}

          {!backup?.recentJobs || backup.recentJobs.length === 0 ? (
            <p className="text-sm text-slate-500">{t.audit.backups.noJobs}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="py-2 pr-3">{t.audit.backups.policyCode}</th>
                    <th className="py-2 pr-3">{t.audit.columns.occurredAt}</th>
                    <th className="py-2 pr-3">{t.audit.columns.source}</th>
                    <th className="py-2 pr-3">{t.audit.columns.severity}</th>
                    <th className="py-2 pr-3">{t.audit.backups.checksum}</th>
                    <th className="py-2 pr-3">{t.audit.backups.tablesVerified}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {backup.recentJobs.map((job) => (
                    <tr key={job.id}>
                      <td className="py-2 pr-3 font-mono font-medium">{job.jobCode}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {formatVientianeTimestamp(job.startedAtUtc, locale)}
                      </td>
                      <td className="py-2 pr-3">{t.audit.backups.triggerTypes[job.triggerType]}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={backupStatusVariant(job.status)}>
                          {t.audit.backups.statuses[job.status]}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">
                        {job.checksumSha256 ? `${job.checksumSha256.slice(0, 16)}...` : '-'}
                      </td>
                      <td className="py-2 pr-3 font-mono">{job.restoredTablesCount ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

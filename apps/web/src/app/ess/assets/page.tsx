'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { ExternalLink, Info, Package, XCircle } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, approvalsApi, essApi } from '@/lib/api';

export default function EssAssetsPage() {
  const { t, locale } = useAppContext();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const dashQuery = useQuery({
    queryKey: ['ess-assets'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const data = dashQuery.data?.data;

  const handleCancel = async (instanceId: string) => {
    setBusyId(instanceId);
    setErrorMsg(null);
    try {
      await approvalsApi.cancel(instanceId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Package className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.assets}
            </h1>
            <p className="text-xs text-slate-500">{t.modules.M08}</p>
          </div>
          <Link href="/modules/m08">
            <Button variant="outline" className="min-h-[40px]">
              {t.modules.M08} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {dashQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

        {data ? (
          <>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                  <span className="flex items-center gap-2">
                    <Info className="h-4 w-4 text-amber-600" />
                    {t.ess.dependencies.awaitingDomainTitle}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone="warning">{data.assetsIntegration.readiness.moduleCode}</Badge>
                    <Badge tone="neutral">{data.assetsIntegration.readiness.statusCode}</Badge>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {t.ess.dependencies.m08Notice}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {data.assetsIntegration.readiness.pendingOpenQuestions.map((oq) => (
                    <Badge key={oq} tone="neutral">
                      {oq}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.nav.assets} ({data.assetsIntegration.workflowAssetRequests.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.assetsIntegration.workflowAssetRequests.length === 0 ? (
                  <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-6" />
                ) : (
                  data.assetsIntegration.workflowAssetRequests.map((wf) => (
                    <div
                      key={wf.id}
                      className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge tone="info">{wf.moduleCode}</Badge>
                          <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                            {wf.instanceCode}
                          </span>
                          <StatusBadge status={wf.status} label={t.approvals.statuses[wf.status]} />
                        </div>
                        <div className="text-sm font-semibold">
                          {locale === 'lo' ? wf.titleLo : wf.titleEn}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatVientianeTimestamp(wf.submittedAtUtc, locale)} · v
                          {wf.versionNumber}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link href={`/approvals?instanceId=${wf.id}`}>
                          <Button variant="outline" size="sm" className="min-h-[40px]">
                            {t.approvals.actions.viewTimeline}
                            <ExternalLink className="ml-1 h-3.5 w-3.5" />
                          </Button>
                        </Link>
                        {wf.canCallerCancel ? (
                          <Button
                            variant="danger"
                            size="sm"
                            className="min-h-[40px]"
                            disabled={busyId === wf.id}
                            onClick={() => void handleCancel(wf.id)}
                          >
                            <XCircle className="mr-1 h-3.5 w-3.5" />
                            {t.approvals.actions.cancel}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
    </EssWorkspaceShell>
  );
}

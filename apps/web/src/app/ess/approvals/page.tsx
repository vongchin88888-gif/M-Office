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
  Input,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { Check, CheckSquare, ExternalLink, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, approvalsApi, essApi } from '@/lib/api';

export default function EssApprovalsPage() {
  const { t, locale, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const canViewApprovals =
    hasPermission('approvals:workflow:approve') || hasPermission('approvals:workflow:view');
  const canActApprovals = hasPermission('approvals:workflow:approve');

  const approvalsQuery = useQuery({
    queryKey: ['ess-own-approvals'],
    queryFn: () => essApi.approvals(),
    enabled: canViewApprovals,
  });

  const [commentById, setCommentById] = React.useState<Record<string, string>>({});
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const handleAction = async (
    instanceId: string,
    action: 'APPROVE' | 'REJECT' | 'RETURN_FOR_CORRECTION',
  ) => {
    const comment = (commentById[instanceId] ?? '').trim();
    if ((action === 'REJECT' || action === 'RETURN_FOR_CORRECTION') && comment.length < 2) {
      setErrorMsg(t.approvals.fields.comment);
      return;
    }
    setBusyId(instanceId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await approvalsApi.act(instanceId, {
        action,
        comment: comment || undefined,
        acknowledgeNonLegalNotice: true,
      });
      setNotice(t.app.save);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-own-approvals'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['approvals-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const data = approvalsQuery.data?.data;

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <CheckSquare className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.approvals}
            </h1>
            <p className="text-xs text-slate-500">{t.approvals.nonLegalBanner}</p>
          </div>
          {canViewApprovals ? (
            <Link href="/approvals">
              <Button variant="outline" className="min-h-[40px]">
                {t.ess.actions.openFullModule} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </Link>
          ) : null}
        </div>

        {!canViewApprovals ? (
          <Card>
            <CardContent className="py-8">
              <EmptyState title={t.ess.dependencies.noApprovalPermission} />
            </CardContent>
          </Card>
        ) : (
          <>
            {errorMsg ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
                {errorMsg}
              </div>
            ) : null}
            {notice ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                {notice}
              </div>
            ) : null}

            {approvalsQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

            {data ? (
              <>
                {!data.authorized ? (
                  <Card>
                    <CardContent className="flex items-center gap-2 py-6 text-xs text-slate-500">
                      <ShieldAlert className="h-4 w-4 text-amber-600" />
                      <span>{t.ess.dependencies.noApprovalPermission}</span>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold">
                          {t.approvals.tabs.inbox} ({data.pendingInboxCount})
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {data.pendingInboxItems.length === 0 ? (
                          <EmptyState title={t.approvals.emptyInbox} className="py-6" />
                        ) : (
                          data.pendingInboxItems.map((wf) => (
                            <div
                              key={wf.id}
                              className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <Badge tone="info">{wf.moduleCode}</Badge>
                                    <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                                      {wf.instanceCode}
                                    </span>
                                    {wf.isOverdue ? (
                                      <Badge tone="danger">{t.approvals.kpis.overdue}</Badge>
                                    ) : null}
                                  </div>
                                  <div className="mt-1 text-sm font-semibold">
                                    {locale === 'lo' ? wf.titleLo : wf.titleEn}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {t.approvals.requestTypes[wf.requestType]} ·{' '}
                                    {locale === 'lo' ? wf.requesterNameLo : wf.requesterNameEn}
                                  </div>
                                </div>
                                <StatusBadge
                                  status={wf.status}
                                  label={t.approvals.statuses[wf.status]}
                                />
                              </div>

                              {wf.canCallerAct && canActApprovals ? (
                                <div className="space-y-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                                  <Input
                                    value={commentById[wf.id] ?? ''}
                                    onChange={(e) =>
                                      setCommentById((prev) => ({
                                        ...prev,
                                        [wf.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={t.approvals.fields.comment}
                                    className="min-h-[40px]"
                                  />
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      className="min-h-[40px]"
                                      disabled={busyId === wf.id}
                                      onClick={() => void handleAction(wf.id, 'APPROVE')}
                                    >
                                      <Check className="mr-1 h-3.5 w-3.5" />
                                      {t.approvals.actions.approve}
                                    </Button>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="min-h-[40px]"
                                      disabled={busyId === wf.id}
                                      onClick={() =>
                                        void handleAction(wf.id, 'RETURN_FOR_CORRECTION')
                                      }
                                    >
                                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                                      {t.approvals.actions.returnCorrection}
                                    </Button>
                                    <Button
                                      variant="danger"
                                      size="sm"
                                      className="min-h-[40px]"
                                      disabled={busyId === wf.id}
                                      onClick={() => void handleAction(wf.id, 'REJECT')}
                                    >
                                      <X className="mr-1 h-3.5 w-3.5" />
                                      {t.approvals.actions.reject}
                                    </Button>
                                  </div>
                                </div>
                              ) : null}

                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span>{formatVientianeTimestamp(wf.submittedAtUtc, locale)}</span>
                                <Link
                                  href={`/approvals?instanceId=${wf.id}`}
                                  className="font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                                >
                                  {t.approvals.actions.viewTimeline}
                                </Link>
                              </div>
                            </div>
                          ))
                        )}
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold">
                          {t.approvals.tabs.submitted} ({data.submittedCount})
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2 text-xs">
                        {data.ownSubmittedItems.length === 0 ? (
                          <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-6" />
                        ) : (
                          data.ownSubmittedItems.map((wf) => (
                            <Link
                              key={wf.id}
                              href={`/approvals?instanceId=${wf.id}`}
                              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <Badge tone="info">{wf.moduleCode}</Badge>
                                  <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                                    {wf.instanceCode}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-medium">
                                  {locale === 'lo' ? wf.titleLo : wf.titleEn}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {t.approvals.requestTypes[wf.requestType]} ·{' '}
                                  {formatVientianeTimestamp(wf.submittedAtUtc, locale)}
                                </div>
                              </div>
                              <StatusBadge
                                status={wf.status}
                                label={t.approvals.statuses[wf.status]}
                              />
                            </Link>
                          ))
                        )}
                      </CardContent>
                    </Card>
                  </div>
                )}
              </>
            ) : null}
          </>
        )}
      </div>
    </EssWorkspaceShell>
  );
}

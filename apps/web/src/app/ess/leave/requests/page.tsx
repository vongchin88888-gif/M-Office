'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LeaveRequestRowDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  Input,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { ArrowLeft, CalendarClock, ExternalLink, Pencil, Plus, XCircle } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { LeaveRequestModal } from '@/components/leave/leave-request-modal';
import { ApiClientError, leaveApi } from '@/lib/api';

export default function EssLeaveRequestsPage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingRequest, setEditingRequest] = React.useState<LeaveRequestRowDto | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<LeaveRequestRowDto | null>(null);
  const [cancelReqTarget, setCancelReqTarget] = React.useState<LeaveRequestRowDto | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const dashQuery = useQuery({
    queryKey: ['leave-ess-requests'],
    queryFn: () => leaveApi.dashboard({ scopeView: 'MY', page: 1, pageSize: 50 }),
    enabled: hasPermission('leave:request:view'),
  });

  const payload = dashQuery.data?.data;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['leave-ess-requests'] });
    await queryClient.invalidateQueries({ queryKey: ['ess-dashboard-leave'] });
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setErrorMsg(null);
    try {
      await leaveApi.cancelRequest(cancelTarget.id, {
        reason: cancelReason.trim() || 'Cancelled via ESS Portal',
      });
      setCancelTarget(null);
      setCancelReason('');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleConfirmRequestCancellation = async () => {
    if (!cancelReqTarget) return;
    setErrorMsg(null);
    try {
      await leaveApi.requestCancellation(cancelReqTarget.id, {
        reason: cancelReason.trim() || 'Requested cancellation via ESS Portal',
      });
      setCancelReqTarget(null);
      setCancelReason('');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Link href="/ess/leave">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <div>
              <h1 className="text-lg font-bold">{t.ess.nav.leave}</h1>
              <p className="text-xs text-slate-500">{t.leave.policyNoticeBanner}</p>
            </div>
          </div>

          {hasPermission('leave:request:create') ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setEditingRequest(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              <span>{t.leave.actions.newRequest}</span>
            </Button>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {dashQuery.isLoading ? (
          <SkeletonLoader variant="card" rows={4} />
        ) : dashQuery.isError ? (
          <ErrorState
            title={t.components.states.errorTitle}
            retryLabel={t.app.retry}
            onRetry={() => void refresh()}
          />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarClock className="h-4 w-4 text-[#0057B8]" />
                <span>{t.leave.tabs.overview}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {!payload || payload.requests.items.length === 0 ? (
                <EmptyState title={t.ess.dependencies.noOwnRequests} />
              ) : (
                payload.requests.items.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#0057B8] dark:text-sky-400">
                          {r.requestCode}
                        </span>
                        <Badge tone="neutral">
                          {locale === 'lo' ? r.leaveTypeNameLo : r.leaveTypeNameEn}
                        </Badge>
                        <StatusBadge status={r.status} label={t.leave.statuses[r.status]} />
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        {r.startDateLocal} → {r.endDateLocal} ({r.totalDays}d) ·{' '}
                        {locale === 'lo' ? r.reasonLo : r.reasonEn}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.workflowInstanceId ? (
                        <Link href={`/approvals?instanceId=${r.workflowInstanceId}`}>
                          <Button size="sm" variant="ghost">
                            <ExternalLink className="mr-1 h-3 w-3" />
                            M07
                          </Button>
                        </Link>
                      ) : null}
                      {(r.status === 'DRAFT' || r.status === 'RETURNED') &&
                      hasPermission('leave:request:create') ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingRequest(r);
                            setModalOpen(true);
                          }}
                        >
                          <Pencil className="mr-1 h-3 w-3" />
                          {t.app.save}
                        </Button>
                      ) : null}
                      {r.canCancel ? (
                        <Button size="sm" variant="danger" onClick={() => setCancelTarget(r)}>
                          <XCircle className="mr-1 h-3 w-3" />
                          {t.leave.actions.cancelRequest}
                        </Button>
                      ) : null}
                      {r.status === 'APPROVED' ? (
                        <Button size="sm" variant="outline" onClick={() => setCancelReqTarget(r)}>
                          {t.leave.actions.requestCancellation}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <LeaveRequestModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingRequest(null);
        }}
        leaveTypes={payload?.leaveTypes ?? []}
        balances={payload?.myBalances ?? []}
        editingRequest={editingRequest}
        onSaved={() => void refresh()}
      />

      <ConfirmationDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancel()}
        title={t.leave.actions.cancelRequest}
        description={t.leave.form.cancellationReasonPrompt}
        confirmLabel={t.leave.actions.cancelRequest}
        cancelLabel={t.app.close}
        variant="danger"
      >
        <Input
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder={t.leave.form.cancellationReasonPrompt}
          required
        />
      </ConfirmationDialog>

      <ConfirmationDialog
        open={Boolean(cancelReqTarget)}
        onClose={() => setCancelReqTarget(null)}
        onConfirm={() => void handleConfirmRequestCancellation()}
        title={t.leave.actions.requestCancellation}
        description={t.leave.form.cancellationReasonPrompt}
        confirmLabel={t.leave.actions.requestCancellation}
        cancelLabel={t.app.close}
        variant="danger"
      >
        <Input
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder={t.leave.form.cancellationReasonPrompt}
          required
        />
      </ConfirmationDialog>
    </EssWorkspaceShell>
  );
}

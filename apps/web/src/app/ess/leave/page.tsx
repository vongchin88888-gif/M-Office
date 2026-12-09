'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { ArrowRight, CalendarClock, Plus } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { LeaveRequestModal } from '@/components/leave/leave-request-modal';
import { essApi, leaveApi } from '@/lib/api';

export default function EssLeavePage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = React.useState(false);

  const dashQuery = useQuery({
    queryKey: ['ess-dashboard-leave'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const typesQuery = useQuery({
    queryKey: ['leave-types-ess'],
    queryFn: () => leaveApi.listTypes(false),
    enabled: modalOpen && hasPermission('leave:request:create'),
  });

  const payload = dashQuery.data?.data;
  const leave = payload?.leaveIntegration;
  const balances = leave?.balances ?? [];
  const recentRequests = leave?.recentRequests ?? [];

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['ess-dashboard-leave'] });
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">{t.ess.nav.leave}</h1>
            <p className="text-xs text-slate-500">{t.ess.dependencies.m04Notice}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('leave:request:create') ? (
              <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>{t.leave.actions.newRequest}</span>
              </Button>
            ) : null}
            <Link href="/ess/leave/requests">
              <Button variant="outline" size="sm">
                <span>{t.leave.tabs.overview}</span>
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {dashQuery.isLoading ? (
          <SkeletonLoader variant="card" rows={4} />
        ) : dashQuery.isError ? (
          <ErrorState
            title={t.components.states.errorTitle}
            retryLabel={t.app.retry}
            onRetry={() => void refresh()}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {balances.length === 0 ? (
                <Card className="sm:col-span-2 lg:col-span-4">
                  <CardContent className="p-4 text-xs text-slate-500">{t.app.noData}</CardContent>
                </Card>
              ) : (
                balances.map((b) => (
                  <Card key={b.id}>
                    <CardContent className="p-4">
                      <p className="text-xs font-medium text-slate-500">
                        {locale === 'lo' ? b.leaveTypeNameLo : b.leaveTypeNameEn}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold text-[#0057B8] dark:text-sky-400">
                        {b.availableDays}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                        <span>
                          {t.leave.columns.entitled}: {b.entitledDays}
                        </span>
                        <span>
                          {t.leave.columns.pending}: {b.pendingDays}
                        </span>
                        <span>
                          {t.leave.columns.used}: {b.usedDays}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  <CalendarClock className="h-4 w-4 text-[#0057B8]" />
                  <span>{t.leave.tabs.overview}</span>
                </CardTitle>
                <Badge tone="info" className="font-mono">
                  {leave?.takenLeaveDaysInPeriod ?? 0}d
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2">
                {recentRequests.length === 0 ? (
                  <EmptyState title={t.ess.dependencies.noOwnRequests} />
                ) : (
                  recentRequests.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">
                          <span className="font-mono text-[#0057B8] dark:text-sky-400">
                            {r.requestCode}
                          </span>{' '}
                          · {locale === 'lo' ? r.leaveTypeNameLo : r.leaveTypeNameEn}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {r.startDateLocal} → {r.endDateLocal} ({r.totalDays}d)
                        </p>
                      </div>
                      <StatusBadge status={r.status} label={t.leave.statuses[r.status]} />
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      <LeaveRequestModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        leaveTypes={typesQuery.data?.data ?? []}
        balances={balances}
        onSaved={() => void refresh()}
      />
    </EssWorkspaceShell>
  );
}

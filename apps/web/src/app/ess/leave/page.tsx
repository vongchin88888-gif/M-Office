'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonLoader,
} from '@moffice/ui';
import { CalendarDays, ExternalLink, Info } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, essApi } from '@/lib/api';

export default function EssLeaveBalancePage() {
  const { t, locale } = useAppContext();

  const dashQuery = useQuery({
    queryKey: ['ess-leave-balance'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const data = dashQuery.data?.data;

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {t.ess.nav.leave}
            </h1>
            <p className="text-xs text-slate-500">{t.approvals.leaveDependencyBanner}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/ess/leave/requests">
              <Button variant="primary" className="min-h-[40px]">
                <CalendarDays className="mr-1.5 h-4 w-4" />
                {t.ess.nav.leaveRequests}
              </Button>
            </Link>
            <Link href="/modules/m04">
              <Button variant="outline" className="min-h-[40px]">
                {t.modules.M04} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {dashQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}
        {dashQuery.error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {dashQuery.error instanceof ApiClientError ? dashQuery.error.message : t.app.retry}
          </div>
        ) : null}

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
                    <Badge tone="warning">{data.leaveIntegration.readiness.moduleCode}</Badge>
                    <Badge tone="neutral">{data.leaveIntegration.readiness.statusCode}</Badge>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {t.ess.dependencies.m04Notice}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {data.leaveIntegration.readiness.pendingOpenQuestions.map((oq) => (
                    <Badge key={oq} tone="neutral">
                      {oq}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.ess.dashboard.leaveBalanceCard}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                    <div className="text-xs text-slate-500">
                      {t.modules.M03} · {data.monthlyAttendance.monthLabel}
                    </div>
                    <div className="mt-1 font-mono text-2xl font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                      {data.leaveIntegration.takenLeaveDaysInPeriod}
                    </div>
                  </div>
                  {data.leaveIntegration.recentLeaveDays.length === 0 ? (
                    <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-4" />
                  ) : (
                    <div className="space-y-2">
                      {data.leaveIntegration.recentLeaveDays.map((day) => (
                        <div
                          key={day.dateLocal}
                          className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                        >
                          <span className="font-mono font-semibold">{day.dateLocal}</span>
                          <span className="truncate text-slate-500">
                            {day.notes ?? t.modules.M04}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      {t.ess.nav.leaveRequests} (
                      {data.leaveIntegration.workflowLeaveRequests.length})
                    </span>
                    <Link
                      href="/ess/leave/requests"
                      className="text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                    >
                      {t.ess.nav.leaveRequests}
                    </Link>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {data.leaveIntegration.workflowLeaveRequests.length === 0 ? (
                    <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-4" />
                  ) : (
                    data.leaveIntegration.workflowLeaveRequests.slice(0, 5).map((wf) => (
                      <Link
                        key={wf.id}
                        href={`/approvals?instanceId=${wf.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                            {wf.instanceCode}
                          </div>
                          <div className="truncate">
                            {locale === 'lo' ? wf.titleLo : wf.titleEn}
                          </div>
                        </div>
                        <Badge tone="info">{t.approvals.statuses[wf.status]}</Badge>
                      </Link>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        ) : null}
      </div>
    </EssWorkspaceShell>
  );
}

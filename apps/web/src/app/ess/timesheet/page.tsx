'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatVientianeTime, getTodayVientianeDateStr } from '@moffice/config';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { CalendarClock } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, attendanceApi } from '@/lib/api';

export default function EssTimesheetPage() {
  const { locale, t, user, hasPermission } = useAppContext();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [period, setPeriod] = React.useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [anchorDate, setAnchorDate] = React.useState(todayStr);

  // Strictly locks query to caller's own employeeId (no employee switcher exposed in ESS)
  const timesheetQuery = useQuery({
    queryKey: ['ess-timesheet', user?.employeeId, period, anchorDate],
    queryFn: () => {
      const qs = new URLSearchParams({
        period,
        anchorDate,
        ...(user?.employeeId ? { employeeId: user.employeeId } : {}),
      });
      return attendanceApi.timesheet(qs);
    },
    enabled: Boolean(user?.employeeId) && hasPermission('attendance:record:view'),
  });

  const data = timesheetQuery.data?.data;

  return (
    <EssWorkspaceShell>
      <Card>
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
            <span>{t.ess.nav.timesheet}</span>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={period}
              onChange={(e) => setPeriod(e.target.value as 'daily' | 'weekly' | 'monthly')}
              className="w-36 min-h-[40px]"
            >
              <option value="daily">{t.attendance.timesheet.periodDaily}</option>
              <option value="weekly">{t.attendance.timesheet.periodWeekly}</option>
              <option value="monthly">{t.attendance.timesheet.periodMonthly}</option>
            </Select>
            <Input
              type="date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="w-40 min-h-[40px]"
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!user?.employeeId ? (
            <EmptyState title={t.ess.messages.noEmployeeLinked} className="py-8" />
          ) : timesheetQuery.isLoading ? (
            <SkeletonLoader className="h-48 w-full" />
          ) : timesheetQuery.error || !data ? (
            <ErrorState
              title={t.app.retry}
              description={
                timesheetQuery.error instanceof ApiClientError
                  ? timesheetQuery.error.message
                  : t.app.retry
              }
              onRetry={() => void timesheetQuery.refetch()}
              retryLabel={t.app.retry}
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">{t.ess.kpis.presentMonth}</div>
                  <div className="font-mono text-base font-bold text-emerald-600">
                    {data.totals.presentDays}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">{t.ess.kpis.lateMonth}</div>
                  <div className="font-mono text-base font-bold text-amber-600">
                    {data.totals.lateDays}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">{t.ess.kpis.attendanceRate}</div>
                  <div className="font-mono text-base font-bold">
                    {data.totals.attendanceRatePercent}%
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">Worked / OT</div>
                  <div className="font-mono text-base font-bold">
                    {Math.round(data.totals.totalWorkedMinutes / 60)}h /{' '}
                    {Math.round(data.totals.totalOvertimeMinutes / 60)}h
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                {data.days.length === 0 ? (
                  <EmptyState title={t.app.noData} className="py-6" />
                ) : (
                  data.days.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 dark:border-slate-800"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold">{d.attendanceDate}</span>
                          {d.shiftCode ? <Badge tone="neutral">{d.shiftCode}</Badge> : null}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {formatVientianeTime(d.firstInUtc, locale)} –{' '}
                          {formatVientianeTime(d.lastOutUtc, locale)} · {d.workedMinutes}m
                          {d.lateMinutes > 0 ? ` · Late ${d.lateMinutes}m` : ''}
                        </div>
                      </div>
                      <StatusBadge status={d.status} label={d.status} />
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </EssWorkspaceShell>
  );
}

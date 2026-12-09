'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  formatVientianeTime,
  formatVientianeTimestamp,
  getTodayVientianeDateStr,
} from '@moffice/config';
import type {
  AttendanceDailyRowDto,
  AttendanceRawLogDto,
  AttendanceStatusDto,
} from '@moffice/types';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { CalendarClock, Clock, ShieldCheck } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { DataTable } from '@/components/dashboard/data-table';
import { attendanceApi, hrApi } from '@/lib/api';

const TONE_MAP: Record<AttendanceStatusDto, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> =
  {
    PRESENT: 'success',
    LATE: 'warning',
    LEAVE: 'info',
    ABSENT: 'danger',
    HOLIDAY: 'info',
    BUSINESS_TRIP: 'success',
    MISSING_PUNCH: 'warning',
    NOT_YET_DUE: 'neutral',
  };

function formatMinutesAsHours(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function TimesheetInner() {
  const { locale, t, user, hasPermission } = useAppContext();
  const searchParams = useSearchParams();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [employeeId, setEmployeeId] = React.useState(
    () => searchParams.get('employeeId') ?? user?.employeeId ?? '',
  );
  const [period, setPeriod] = React.useState<'daily' | 'weekly' | 'monthly'>(() => {
    const p = searchParams.get('period');
    return p === 'daily' || p === 'weekly' || p === 'monthly' ? p : 'monthly';
  });
  const [anchorDate, setAnchorDate] = React.useState(
    () => searchParams.get('anchorDate') ?? todayStr,
  );

  React.useEffect(() => {
    if (!employeeId && user?.employeeId) {
      setEmployeeId(user.employeeId);
    }
  }, [employeeId, user?.employeeId]);

  const pickerQuery = useQuery({
    queryKey: ['attendance-emp-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: hasPermission('hr:employee:view'),
  });

  const tsParams = React.useMemo(() => {
    const p = new URLSearchParams({ period, anchorDate });
    if (employeeId) p.set('employeeId', employeeId);
    return p;
  }, [employeeId, period, anchorDate]);

  const timesheetQuery = useQuery({
    queryKey: ['attendance-timesheet', tsParams.toString()],
    queryFn: () => attendanceApi.timesheet(tsParams),
    enabled: Boolean(employeeId || user?.employeeId),
  });

  const data = timesheetQuery.data?.data;

  const dailyCols: Array<ColumnDef<AttendanceDailyRowDto, unknown>> = React.useMemo(
    () => [
      {
        accessorKey: 'attendanceDate',
        header: t.attendance.columns.date,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.attendanceDate}</span>,
      },
      {
        id: 'shift',
        header: t.attendance.columns.shift,
        cell: ({ row }) => (
          <span className="text-xs">
            {row.original.shiftCode ?? '-'}
            {row.original.isOvernight ? ' (+1d)' : ''}
          </span>
        ),
      },
      {
        id: 'in',
        header: t.attendance.columns.firstIn,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {formatVientianeTime(row.original.firstInUtc, locale)}
          </span>
        ),
      },
      {
        id: 'out',
        header: t.attendance.columns.lastOut,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {formatVientianeTime(row.original.lastOutUtc, locale)}
          </span>
        ),
      },
      {
        id: 'worked',
        header: t.attendance.columns.workedMinutes,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {formatMinutesAsHours(row.original.workedMinutes)}
          </span>
        ),
      },
      {
        id: 'late',
        header: t.attendance.columns.lateMinutes,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.lateMinutes}m</span>,
      },
      {
        id: 'ot',
        header: t.attendance.columns.overtimeMinutes,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
            {row.original.overtimeMinutes}m
          </span>
        ),
      },
      {
        id: 'status',
        header: t.attendance.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status}
            toneOverride={TONE_MAP[row.original.status]}
            label={t.attendance.statuses[row.original.status]}
          />
        ),
      },
    ],
    [locale, t],
  );

  const rawCols: Array<ColumnDef<AttendanceRawLogDto, unknown>> = React.useMemo(
    () => [
      {
        id: 'localTime',
        header: t.attendance.columns.date,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium">{row.original.punchTimeLocal}</span>
        ),
      },
      {
        accessorKey: 'punchType',
        header: 'Type',
        cell: ({ row }) => <StatusBadge status={row.original.punchType} />,
      },
      {
        accessorKey: 'source',
        header: 'Source',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.source}</span>,
      },
      {
        accessorKey: 'punchTimeUtc',
        header: 'UTC',
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-slate-500">{row.original.punchTimeUtc}</span>
        ),
      },
    ],
    [t],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {t.attendance.timesheet.title}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.attendance.timesheet.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <Button
              key={p}
              size="sm"
              variant={period === p ? 'primary' : 'outline'}
              onClick={() => setPeriod(p)}
            >
              {p === 'daily'
                ? t.attendance.timesheet.periodDaily
                : p === 'weekly'
                  ? t.attendance.timesheet.periodWeekly
                  : t.attendance.timesheet.periodMonthly}
            </Button>
          ))}
        </div>
      </div>

      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.timesheet.selectEmployee}
              </label>
              <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                {(pickerQuery.data?.data ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn} (
                    {emp.departmentCode})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.timesheet.anchorDate}
              </label>
              <Input
                type="date"
                value={anchorDate}
                onChange={(e) => setAnchorDate(e.target.value)}
              />
            </div>
            {data ? (
              <div className="flex items-end pb-1 text-xs text-slate-600 dark:text-slate-300">
                <CalendarClock className="mr-2 h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                <span>
                  {data.from} → {data.to}
                </span>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {timesheetQuery.isLoading ? (
        <SkeletonLoader variant="card" />
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs text-slate-500">
                  {t.attendance.timesheet.summaryScheduled}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                {data.totals.scheduledDays} ({data.totals.attendanceRatePercent}%)
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs text-slate-500">
                  {t.attendance.timesheet.summaryWorkedHours}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {formatMinutesAsHours(data.totals.totalWorkedMinutes)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs text-slate-500">
                  {t.attendance.timesheet.summaryOvertimeHours}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                +{formatMinutesAsHours(data.totals.totalOvertimeMinutes)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs text-slate-500">
                  {t.attendance.timesheet.summaryLateMins}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold text-amber-600 dark:text-amber-400">
                {data.totals.totalLateMinutes}m
              </CardContent>
            </Card>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {locale === 'lo' ? data.employee.fullNameLo : data.employee.fullNameEn} (
              {data.employee.employeeCode})
            </p>
            <DataTable
              data={data.days}
              columns={dailyCols}
              total={data.days.length}
              page={1}
              pageSize={Math.max(1, data.days.length)}
              onPageChange={() => {}}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              <span>{t.attendance.timesheet.rawPunchesTitle}</span>
              <span className="text-xs font-normal text-slate-500">({data.rawLogs.length})</span>
            </div>
            <DataTable
              data={data.rawLogs}
              columns={rawCols}
              total={data.rawLogs.length}
              page={1}
              pageSize={Math.max(1, data.rawLogs.length)}
              onPageChange={() => {}}
            />
          </div>

          {timesheetQuery.data?.meta.lastUpdatedUtc ? (
            <p className="text-right text-[11px] text-slate-400">
              <Clock className="mr-1 inline h-3 w-3" />
              {t.app.lastUpdated}:{' '}
              {formatVientianeTimestamp(timesheetQuery.data.meta.lastUpdatedUtc, locale)}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export default function EmployeeTimesheetPage() {
  return (
    <AppShell requiredPermission="attendance:record:view">
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <TimesheetInner />
      </React.Suspense>
    </AppShell>
  );
}

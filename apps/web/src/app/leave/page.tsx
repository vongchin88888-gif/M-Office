'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  LeaveAccrualModeDto,
  LeaveBalanceDto,
  LeaveRequestRowDto,
  LeaveRequestStatusDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
} from '@moffice/ui';
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Info,
  Pencil,
  Percent,
  Plus,
  Settings2,
  Users,
  XCircle,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart, LineChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { LeaveRequestModal } from '@/components/leave/leave-request-modal';
import { ApiClientError, attendanceApi, downloadProtectedExport, hrApi, leaveApi } from '@/lib/api';

type LeaveTabKey = 'overview' | 'calendar' | 'balances' | 'entitlements' | 'policies' | 'holidays';

function LeaveManagementInner() {
  const { locale, t, hasPermission, user } = useAppContext();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'createdAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M04');
  const pageSize = 20;

  const [activeTab, setActiveTab] = React.useState<LeaveTabKey>('overview');
  const [scopeView, setScopeView] = React.useState<'ALL' | 'MY' | 'DEPARTMENT'>('ALL');
  const [statusFilter, setStatusFilter] = React.useState<LeaveRequestStatusDto | ''>('');
  const [leaveTypeFilter, setLeaveTypeFilter] = React.useState('');
  const [calendarMonth, setCalendarMonth] = React.useState(todayLocal.slice(0, 7));

  const [requestModalOpen, setRequestModalOpen] = React.useState(false);
  const [editingRequest, setEditingRequest] = React.useState<LeaveRequestRowDto | null>(null);
  const [detailRequestId, setDetailRequestId] = React.useState<string | null>(
    searchParams.get('requestId'),
  );
  const [cancelTarget, setCancelTarget] = React.useState<LeaveRequestRowDto | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [decideTarget, setDecideTarget] = React.useState<{
    req: LeaveRequestRowDto;
    decision: 'APPROVE' | 'REJECT' | 'RETURN';
  } | null>(null);
  const [decideComment, setDecideComment] = React.useState('');

  // Admin policy/balance dialogs
  const [adjustOpen, setAdjustOpen] = React.useState(false);
  const [adjustEmployeeId, setAdjustEmployeeId] = React.useState('');
  const [adjustLeaveTypeId, setAdjustLeaveTypeId] = React.useState('');
  const [adjustDelta, setAdjustDelta] = React.useState('1');
  const [adjustReason, setAdjustReason] = React.useState('');

  const [createTypeOpen, setCreateTypeOpen] = React.useState(false);
  const [newTypeCode, setNewTypeCode] = React.useState('');
  const [newTypeNameLo, setNewTypeNameLo] = React.useState('');
  const [newTypeNameEn, setNewTypeNameEn] = React.useState('');
  const [newTypeQuota, setNewTypeQuota] = React.useState('5');
  const [newTypeAccrual, setNewTypeAccrual] = React.useState<LeaveAccrualModeDto>('UPFRONT_ANNUAL');

  const [exporting, setExporting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [cancelReqTarget, setCancelReqTarget] = React.useState<LeaveRequestRowDto | null>(null);
  const [cancelReqReason, setCancelReqReason] = React.useState('');

  const [entitlementModalOpen, setEntitlementModalOpen] = React.useState(false);
  const [entEmployeeId, setEntEmployeeId] = React.useState('');
  const [entLeaveTypeId, setEntLeaveTypeId] = React.useState('');
  const [entYear, setEntYear] = React.useState(todayLocal.slice(0, 4));
  const [entDays, setEntDays] = React.useState('15');
  const [entCarry, setEntCarry] = React.useState('0');
  const [entValidFrom, setEntValidFrom] = React.useState(`${todayLocal.slice(0, 4)}-01-01`);
  const [entExpiresAt, setEntExpiresAt] = React.useState(`${todayLocal.slice(0, 4)}-12-31`);
  const [entNote, setEntNote] = React.useState('');

  const [createPolicyOpen, setCreatePolicyOpen] = React.useState(false);
  const [polCode, setPolCode] = React.useState('');
  const [polLeaveTypeId, setPolLeaveTypeId] = React.useState('');
  const [polNameLo, setPolNameLo] = React.useState('');
  const [polNameEn, setPolNameEn] = React.useState('');
  const [polQuota, setPolQuota] = React.useState('15');
  const [polMaxCarry, setPolMaxCarry] = React.useState('5');
  const [polAccrual, setPolAccrual] = React.useState<LeaveAccrualModeDto>('UPFRONT_ANNUAL');
  const [polYear, setPolYear] = React.useState(todayLocal.slice(0, 4));

  const [createCalOpen, setCreateCalOpen] = React.useState(false);
  const [calCode, setCalCode] = React.useState('');
  const [calYear, setCalYear] = React.useState(todayLocal.slice(0, 4));
  const [calNameLo, setCalNameLo] = React.useState('');
  const [calNameEn, setCalNameEn] = React.useState('');

  const canManagePolicy = hasPermission('leave:policy:manage');
  const canCreateRequest = hasPermission('leave:request:create');
  const canExport = hasPermission('leave:report:export');

  React.useEffect(() => {
    const reqParam = searchParams.get('requestId');
    if (reqParam) setDetailRequestId(reqParam);
  }, [searchParams]);

  const dashboardQuery = useQuery({
    queryKey: ['leave-dashboard', filters, scopeView, statusFilter, leaveTypeFilter],
    queryFn: () =>
      leaveApi.dashboard({
        from: filters.from,
        to: filters.to,
        departmentId: filters.departmentId,
        leaveTypeId: leaveTypeFilter || undefined,
        status: statusFilter || undefined,
        scopeView,
        search: filters.search,
        crossFilterKey: filters.crossFilterKey,
        crossFilterValue: filters.crossFilterValue,
        sortBy: filters.sortBy || 'createdAt',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize,
      }),
    enabled: hasPermission('leave:request:view'),
  });

  const employeesQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled:
      hasPermission('hr:employee:view') && (requestModalOpen || adjustOpen || entitlementModalOpen),
  });

  const entitlementsQuery = useQuery({
    queryKey: ['leave-entitlements', filters.departmentId, todayLocal.slice(0, 4)],
    queryFn: () =>
      leaveApi.listEntitlements({
        departmentId: filters.departmentId || undefined,
      }),
    enabled: activeTab === 'entitlements' && hasPermission('leave:request:view'),
  });

  const transactionsQuery = useQuery({
    queryKey: ['leave-transactions', filters.departmentId],
    queryFn: () =>
      leaveApi.listTransactions({
        departmentId: filters.departmentId || undefined,
        limit: 50,
      }),
    enabled: activeTab === 'entitlements' && hasPermission('leave:request:view'),
  });

  const holidayCalendarsQuery = useQuery({
    queryKey: ['leave-holiday-calendars', todayLocal.slice(0, 4)],
    queryFn: () => leaveApi.listHolidayCalendars(),
    enabled: activeTab === 'holidays' && hasPermission('leave:request:view'),
  });

  const holidaysQuery = useQuery({
    queryKey: ['leave-attendance-holidays', Number(todayLocal.slice(0, 4))],
    queryFn: () => attendanceApi.holidays(Number(todayLocal.slice(0, 4))),
    enabled: activeTab === 'holidays' && hasPermission('leave:request:view'),
  });

  const detailQuery = useQuery({
    queryKey: ['leave-request-detail', detailRequestId],
    queryFn: () => leaveApi.getRequest(detailRequestId!),
    enabled: Boolean(detailRequestId),
  });

  const calendarMonthRange = React.useMemo(() => {
    const [yStr = '2026', mStr = '12'] = calendarMonth.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      year,
      month,
      lastDay,
      from: `${calendarMonth}-01`,
      to: `${calendarMonth}-${String(lastDay).padStart(2, '0')}`,
    };
  }, [calendarMonth]);

  const calendarQuery = useQuery({
    queryKey: [
      'leave-calendar',
      calendarMonthRange.from,
      calendarMonthRange.to,
      filters.departmentId,
    ],
    queryFn: () =>
      leaveApi.calendar({
        from: calendarMonthRange.from,
        to: calendarMonthRange.to,
        departmentId: filters.departmentId,
      }),
    enabled: activeTab === 'calendar' && hasPermission('leave:request:view'),
  });

  const payload = dashboardQuery.data?.data;
  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['leave-dashboard'] });
    await queryClient.invalidateQueries({ queryKey: ['leave-calendar'] });
    if (detailRequestId) {
      await queryClient.invalidateQueries({ queryKey: ['leave-request-detail', detailRequestId] });
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setActionError(null);
    try {
      await downloadProtectedExport(
        '/leave/export',
        {
          format,
          locale,
          from: filters.from,
          to: filters.to,
          departmentId: filters.departmentId,
          leaveTypeId: leaveTypeFilter || undefined,
          status: statusFilter || undefined,
          scopeView,
          search: filters.search,
        },
        `lhse-leave-report-${todayLocal}.${format}`,
      );
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setExporting(false);
    }
  };

  const handleConfirmDecide = async () => {
    if (!decideTarget) return;
    setActionError(null);
    try {
      await leaveApi.decideRequest(decideTarget.req.id, {
        decision: decideTarget.decision,
        comment: decideComment.trim() || null,
      });
      setDecideTarget(null);
      setDecideComment('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setActionError(null);
    try {
      await leaveApi.cancelRequest(cancelTarget.id, {
        reason: cancelReason.trim() || 'Cancelled by requester',
      });
      setCancelTarget(null);
      setCancelReason('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await leaveApi.adjustBalance({
        employeeId: adjustEmployeeId,
        leaveTypeId: adjustLeaveTypeId,
        year: Number(todayLocal.slice(0, 4)),
        deltaDays: Number(adjustDelta),
        reason: adjustReason.trim() || 'HR Manual Balance Adjustment',
      });
      setAdjustOpen(false);
      setAdjustReason('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreateLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await leaveApi.createType({
        code: newTypeCode.trim().toUpperCase(),
        nameLo: newTypeNameLo.trim(),
        nameEn: newTypeNameEn.trim(),
        defaultAnnualQuotaDays: Number(newTypeQuota) || 0,
        accrualMode: newTypeAccrual,
        isPlaceholder: false,
      });
      setCreateTypeOpen(false);
      setNewTypeCode('');
      setNewTypeNameLo('');
      setNewTypeNameEn('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleConfirmRequestCancellation = async () => {
    if (!cancelReqTarget) return;
    setActionError(null);
    setActionNotice(null);
    try {
      await leaveApi.requestCancellation(cancelReqTarget.id, {
        reason: cancelReqReason.trim() || 'Employee requested post-approval cancellation',
      });
      setCancelReqTarget(null);
      setCancelReqReason('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await leaveApi.createPolicy({
        code: polCode.trim().toUpperCase(),
        leaveTypeId: polLeaveTypeId,
        nameLo: polNameLo.trim(),
        nameEn: polNameEn.trim(),
        annualQuotaDays: Number(polQuota) || 0,
        maxCarryoverDays: Number(polMaxCarry) || 0,
        accrualMode: polAccrual,
        effectiveFromYear: Number(polYear) || Number(todayLocal.slice(0, 4)),
        isPlaceholder: false,
        isApprovedPolicy: false,
        isActive: false,
      });
      setCreatePolicyOpen(false);
      setPolCode('');
      setPolNameLo('');
      setPolNameEn('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleApprovePolicy = async (policyId: string) => {
    setActionError(null);
    setActionNotice(null);
    try {
      await leaveApi.approvePolicy(policyId);
      setActionNotice(
        locale === 'lo' ? 'ອະນຸມັດ ແລະ ເປີດໃຊ້ງານນະໂຍບາຍແລ້ວ' : 'Leave policy approved and activated.',
      );
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreateEntitlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await leaveApi.createEntitlement({
        employeeId: entEmployeeId,
        leaveTypeId: entLeaveTypeId,
        year: Number(entYear) || Number(todayLocal.slice(0, 4)),
        entitledDays: Number(entDays) || 0,
        carriedOverDays: Number(entCarry) || 0,
        validFromLocal: entValidFrom,
        expiresAtLocal: entExpiresAt.trim() || null,
        note: entNote.trim() || null,
      });
      setEntitlementModalOpen(false);
      setEntNote('');
      await Promise.all([refreshAll(), entitlementsQuery.refetch(), transactionsQuery.refetch()]);
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleExpireSweep = async () => {
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await leaveApi.expireSweep({
        asOfDateLocal: todayLocal,
        year: Number(entYear) || Number(todayLocal.slice(0, 4)),
      });
      setActionNotice(
        `${t.leave.actions.expireSweep}: ${res.data.expiredCount} (${res.data.asOfDateLocal})`,
      );
      await Promise.all([refreshAll(), entitlementsQuery.refetch(), transactionsQuery.refetch()]);
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreateHolidayCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await leaveApi.createHolidayCalendar({
        code: calCode.trim().toUpperCase(),
        year: Number(calYear) || Number(todayLocal.slice(0, 4)),
        nameLo: calNameLo.trim(),
        nameEn: calNameEn.trim(),
        isDefault: false,
        isActive: true,
      });
      setCreateCalOpen(false);
      setCalCode('');
      setCalNameLo('');
      setCalNameEn('');
      await holidayCalendarsQuery.refetch();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const requestColumns = React.useMemo<ColumnDef<LeaveRequestRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'requestCode',
        header: t.leave.columns.requestCode,
        cell: ({ row }) => (
          <button
            type="button"
            className="font-mono text-xs font-semibold text-[#0057B8] hover:underline dark:text-sky-400"
            onClick={() => setDetailRequestId(row.original.id)}
          >
            {row.original.requestCode}
          </button>
        ),
      },
      {
        accessorKey: 'employeeNameEn',
        header: t.leave.columns.employee,
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-xs">
              {locale === 'lo' ? row.original.employeeNameLo : row.original.employeeNameEn}
            </p>
            <p className="font-mono text-[11px] text-slate-500">
              {row.original.employeeCode} · {row.original.departmentCode}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'leaveTypeCode',
        header: t.leave.columns.leaveType,
        cell: ({ row }) => (
          <div className="text-xs">
            <span className="font-medium">
              {locale === 'lo' ? row.original.leaveTypeNameLo : row.original.leaveTypeNameEn}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'startDateLocal',
        header: t.leave.columns.dates,
        cell: ({ row }) => (
          <div className="font-mono text-xs">
            <div>
              {row.original.startDateLocal} → {row.original.endDateLocal}
            </div>
            {(row.original.startPortion !== 'FULL' || row.original.endPortion !== 'FULL') && (
              <div className="text-[10px] text-slate-500">
                {row.original.startPortion} / {row.original.endPortion}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'totalDays',
        header: t.leave.columns.totalDays,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-sky-400">
            {row.original.totalDays}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: t.leave.columns.status,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={r.status} label={t.leave.statuses[r.status]} />
              {r.workflowInstanceId ? (
                <Link href={`/approvals?instanceId=${r.workflowInstanceId}`}>
                  <Button size="sm" variant="ghost">
                    <ExternalLink className="mr-1 h-3 w-3" />
                    M07
                  </Button>
                </Link>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDetailRequestId(r.id)}
                title={t.leave.actions.viewDetail}
              >
                <Eye className="h-3 w-3" />
              </Button>
              {r.canApprove ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setDecideTarget({ req: r, decision: 'APPROVE' })}
                  >
                    <CheckCircle2 className="mr-1 h-3 w-3" />
                    {t.leave.actions.approve}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setDecideTarget({ req: r, decision: 'REJECT' })}
                  >
                    <XCircle className="h-3 w-3" />
                  </Button>
                </>
              ) : null}
              {canCreateRequest &&
              (r.status === 'DRAFT' || r.status === 'RETURNED') &&
              (r.employeeId === user?.employeeId || canManagePolicy) ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingRequest(r);
                    setRequestModalOpen(true);
                  }}
                >
                  <Pencil className="h-3 w-3" />
                </Button>
              ) : null}
              {r.canCancel ? (
                <Button size="sm" variant="danger" onClick={() => setCancelTarget(r)}>
                  {t.leave.actions.cancelRequest}
                </Button>
              ) : null}
              {r.status === 'APPROVED' && (r.employeeId === user?.employeeId || canManagePolicy) ? (
                <Button size="sm" variant="outline" onClick={() => setCancelReqTarget(r)}>
                  {t.leave.actions.requestCancellation}
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [locale, t, canCreateRequest, canManagePolicy, user?.employeeId],
  );

  const balanceColumns = React.useMemo<ColumnDef<LeaveBalanceDto, unknown>[]>(
    () => [
      {
        accessorKey: 'employeeCode',
        header: t.leave.columns.employee,
        cell: ({ row }) => (
          <div>
            <p className="text-xs font-medium">
              {locale === 'lo' ? row.original.employeeNameLo : row.original.employeeNameEn}
            </p>
            <p className="font-mono text-[11px] text-slate-500">
              {row.original.employeeCode} · {row.original.departmentCode}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'leaveTypeCode',
        header: t.leave.columns.leaveType,
        cell: ({ row }) => (
          <span className="text-xs font-medium">
            {locale === 'lo' ? row.original.leaveTypeNameLo : row.original.leaveTypeNameEn}
          </span>
        ),
      },
      {
        accessorKey: 'entitledDays',
        header: t.leave.columns.entitled,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.entitledDays}</span>,
      },
      {
        accessorKey: 'carriedOverDays',
        header: t.leave.columns.carriedOver,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.carriedOverDays}</span>
        ),
      },
      {
        accessorKey: 'pendingDays',
        header: t.leave.columns.pending,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-amber-600">{row.original.pendingDays}</span>
        ),
      },
      {
        accessorKey: 'usedDays',
        header: t.leave.columns.used,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-600">{row.original.usedDays}</span>
        ),
      },
      {
        accessorKey: 'availableDays',
        header: t.leave.columns.available,
        cell: ({ row }) => (
          <Badge tone={row.original.availableDays > 0 ? 'info' : 'warning'} className="font-mono">
            {row.original.availableDays}
          </Badge>
        ),
      },
    ],
    [locale, t],
  );

  const calendarDays = React.useMemo(() => {
    const firstWeekday = new Date(
      Date.UTC(calendarMonthRange.year, calendarMonthRange.month - 1, 1),
    ).getUTCDay();
    const cells: Array<{ dateStr: string | null; day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push({ dateStr: null, day: null });
    for (let d = 1; d <= calendarMonthRange.lastDay; d++) {
      cells.push({
        day: d,
        dateStr: `${calendarMonth}-${String(d).padStart(2, '0')}`,
      });
    }
    return cells;
  }, [calendarMonth, calendarMonthRange]);

  const calendarEntries = calendarQuery.data?.data ?? payload?.calendarEntries ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0057B8] dark:text-sky-400" />
        <span>{t.leave.policyNoticeBanner}</span>
      </div>

      {actionError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          {actionError}
        </div>
      ) : null}
      {actionNotice ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
          {actionNotice}
        </div>
      ) : null}

      <DashboardLayout
        title={t.leave.title}
        subtitle={t.leave.subtitle}
        lastUpdatedFormatted={
          dashboardQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(dashboardQuery.data.meta.lastUpdatedUtc, locale)
            : undefined
        }
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={dashboardQuery.isError ? String(dashboardQuery.error) : null}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.app.retry}
        onRefresh={() => void refreshAll()}
        widgetCustomization={{
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          widgets: [
            { id: 'kpis', label: 'KPI Summary Cards' },
            { id: 'charts-type', label: t.leave.charts.byType },
            { id: 'charts-status', label: t.leave.charts.byStatus },
            { id: 'charts-dept', label: t.leave.charts.byDepartment },
            { id: 'charts-trend', label: t.leave.charts.monthlyTrend },
          ],
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            compactMode: t.components.widgets.compactMode,
            resetDefault: t.components.widgets.resetDefault,
            save: t.app.save,
            cancel: t.app.cancel,
          },
        }}
        actions={
          <>
            {canCreateRequest ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingRequest(null);
                  setRequestModalOpen(true);
                }}
                data-testid="new-leave-request-btn"
              >
                <Plus className="h-4 w-4" />
                <span>{t.leave.actions.newRequest}</span>
              </Button>
            ) : null}
            {canExport ? (
              <ExportMenu
                onExport={handleExport}
                exporting={exporting}
                labels={{
                  button: t.components.exportMenu.label,
                  exporting: t.components.exportMenu.exporting,
                  excel: t.app.exportExcel,
                  excelDesc: t.components.exportMenu.excelDesc,
                  pdf: t.app.exportPdf,
                  pdfDesc: t.components.exportMenu.pdfDesc,
                }}
              />
            ) : null}
          </>
        }
        filters={
          <div className="flex flex-wrap items-center gap-3">
            <Select
              value={scopeView}
              onChange={(e) => {
                setScopeView(e.target.value as 'ALL' | 'MY' | 'DEPARTMENT');
                updateFilters({ page: 1 });
              }}
              aria-label="Leave Scope Filter"
              className="w-auto min-w-[140px]"
            >
              <option value="ALL">{t.app.allDepartments}</option>
              <option value="MY">{locale === 'lo' ? 'ຄຳຂໍຂອງຂ້ອຍ' : 'My Requests'}</option>
              <option value="DEPARTMENT">
                {locale === 'lo' ? 'ພະແນກຂອງຂ້ອຍ' : 'My Department'}
              </option>
            </Select>
            <DepartmentFilter
              departments={payload?.departments ?? []}
              value={filters.departmentId ?? ''}
              locale={locale}
              allLabel={t.app.allDepartments}
              onChange={(departmentId) =>
                updateFilters({ departmentId: departmentId || undefined, page: 1 })
              }
            />
            <DateRangeFilter
              from={filters.from ?? ''}
              to={filters.to ?? ''}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(range) => updateFilters({ from: range.from, to: range.to, page: 1 })}
            />
            <Select
              value={leaveTypeFilter}
              onChange={(e) => {
                setLeaveTypeFilter(e.target.value);
                updateFilters({ page: 1 });
              }}
              aria-label={t.leave.columns.leaveType}
              className="w-auto min-w-[160px]"
            >
              <option value="">{t.leave.columns.leaveType}</option>
              {(payload?.leaveTypes ?? []).map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {locale === 'lo' ? lt.nameLo : lt.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as LeaveRequestStatusDto | '');
                updateFilters({ page: 1 });
              }}
              aria-label={t.leave.columns.status}
              className="w-auto min-w-[140px]"
            >
              <option value="">{t.leave.columns.status}</option>
              {(
                [
                  'DRAFT',
                  'PENDING_APPROVAL',
                  'RETURNED',
                  'APPROVED',
                  'CANCELLATION_PENDING',
                  'REJECTED',
                  'CANCELLED',
                ] as const
              ).map((st) => (
                <option key={st} value={st}>
                  {t.leave.statuses[st]}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setScopeView('ALL');
                setStatusFilter('');
                setLeaveTypeFilter('');
                resetAllFilters();
              }}
            >
              {t.app.clearFilter}
            </Button>
          </div>
        }
        activeCrossFilter={
          filters.crossFilterKey
            ? {
                label: `${filters.crossFilterKey}: ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () =>
                  updateFilters({
                    crossFilterKey: undefined,
                    crossFilterValue: undefined,
                    page: 1,
                  }),
              }
            : null
        }
        kpis={
          payload && prefs.isWidgetVisible('kpis') ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <KpiCard
                id="lv-total"
                label={t.leave.kpis.totalRequests}
                value={payload.kpis.totalRequests}
                locale={locale}
                icon={<ClipboardList className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setStatusFilter('');
                  setActiveTab('overview');
                }}
              />
              <KpiCard
                id="lv-pending"
                label={t.leave.kpis.pendingApproval}
                value={payload.kpis.pendingApprovalCount}
                locale={locale}
                icon={<CalendarClock className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setStatusFilter('PENDING_APPROVAL');
                  setActiveTab('overview');
                }}
              />
              <KpiCard
                id="lv-approved"
                label={t.leave.kpis.approvedCount}
                value={payload.kpis.approvedCount}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setStatusFilter('APPROVED');
                  setActiveTab('overview');
                }}
              />
              <KpiCard
                id="lv-days"
                label={t.leave.kpis.approvedDays}
                value={payload.kpis.approvedDaysTotal}
                locale={locale}
                icon={<Calendar className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('calendar')}
              />
              <KpiCard
                id="lv-today"
                label={t.leave.kpis.onLeaveToday}
                value={payload.kpis.onLeaveTodayCount}
                locale={locale}
                icon={<Users className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('calendar')}
              />
              <KpiCard
                id="lv-util"
                label={t.leave.kpis.utilizationRate}
                value={payload.kpis.utilizationRatePct}
                unit="percent"
                locale={locale}
                icon={<Percent className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('balances')}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {prefs.isWidgetVisible('charts-type') ? (
                <BarChart
                  title={t.leave.charts.byType}
                  categories={payload.charts.byLeaveType.map((b) =>
                    locale === 'lo' ? b.labelLo : b.labelEn,
                  )}
                  activeFilterBadge={
                    filters.crossFilterKey === 'leaveTypeCode' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.byLeaveType.map((b) => ({
                    name: locale === 'lo' ? b.labelLo : b.labelEn,
                    value: b.daysTotal,
                    color: '#0057B8',
                  }))}
                  onPointClick={(pt) => {
                    const b = payload.charts.byLeaveType[pt.dataIndex];
                    if (!b) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'leaveTypeCode' &&
                        filters.crossFilterValue === b.code
                          ? undefined
                          : 'leaveTypeCode',
                      crossFilterValue:
                        filters.crossFilterKey === 'leaveTypeCode' &&
                        filters.crossFilterValue === b.code
                          ? undefined
                          : b.code,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-status') ? (
                <DonutChart
                  title={t.leave.charts.byStatus}
                  activeFilterBadge={
                    filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.byStatus.map((b) => ({
                    name: t.leave.statuses[b.label as LeaveRequestStatusDto] ?? b.label,
                    value: b.value,
                  }))}
                  onPointClick={(pt) => {
                    const b = payload.charts.byStatus[pt.dataIndex];
                    if (!b) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'status' && filters.crossFilterValue === b.label
                          ? undefined
                          : 'status',
                      crossFilterValue:
                        filters.crossFilterKey === 'status' && filters.crossFilterValue === b.label
                          ? undefined
                          : b.label,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-dept') ? (
                <BarChart
                  title={t.leave.charts.byDepartment}
                  categories={payload.charts.byDepartment.map((d) => d.code)}
                  activeFilterBadge={
                    filters.crossFilterKey === 'departmentCode' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.byDepartment.map((d) => ({
                    name: d.code,
                    value: d.daysTotal,
                    color: '#0EA5E9',
                  }))}
                  onPointClick={(pt) => {
                    const d = payload.charts.byDepartment[pt.dataIndex];
                    if (!d) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'departmentCode' &&
                        filters.crossFilterValue === d.code
                          ? undefined
                          : 'departmentCode',
                      crossFilterValue:
                        filters.crossFilterKey === 'departmentCode' &&
                        filters.crossFilterValue === d.code
                          ? undefined
                          : d.code,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-trend') ? (
                <LineChart
                  title={t.leave.charts.monthlyTrend}
                  categories={payload.charts.monthlyTrend.map((m) => m.month)}
                  series={[
                    {
                      name: t.leave.columns.totalDays,
                      data: payload.charts.monthlyTrend.map((m) => m.daysTotal),
                    },
                  ]}
                  onPointClick={(pt) => {
                    const m = payload.charts.monthlyTrend[pt.dataIndex];
                    if (!m) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'month' && filters.crossFilterValue === m.month
                          ? undefined
                          : 'month',
                      crossFilterValue:
                        filters.crossFilterKey === 'month' && filters.crossFilterValue === m.month
                          ? undefined
                          : m.month,
                      page: 1,
                    });
                  }}
                />
              ) : null}
            </div>
          ) : null
        }
      >
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          {(
            [
              ['overview', t.leave.tabs.overview],
              ['calendar', t.leave.tabs.calendar],
              ['balances', t.leave.tabs.balances],
              ['entitlements', t.leave.tabs.entitlements],
              ['policies', t.leave.tabs.policies],
              ['holidays', t.leave.tabs.holidays],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              variant={activeTab === key ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActiveTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>

        {/* Overview & Requests Tab */}
        {activeTab === 'overview' && payload ? (
          <DataTable
            data={payload.requests.items}
            columns={requestColumns}
            page={payload.requests.page}
            pageSize={payload.requests.pageSize}
            total={payload.requests.total}
            onPageChange={(page) => updateFilters({ page })}
            searchValue={filters.search ?? ''}
            onSearchChange={(search) => updateFilters({ search, page: 1 })}
            searchPlaceholder={t.app.searchPlaceholder}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir })}
            sortableColumnIds={['requestCode', 'startDateLocal', 'totalDays', 'status']}
          />
        ) : null}

        {/* Interactive Asia/Vientiane Leave Calendar Tab */}
        {activeTab === 'calendar' ? (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <CardTitle className="text-base">{t.leave.tabs.calendar}</CardTitle>
              <div className="flex items-center gap-2">
                <Input
                  type="month"
                  value={calendarMonth}
                  onChange={(e) => setCalendarMonth(e.target.value)}
                  className="w-40"
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-slate-500 pb-2">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarDays.map((cell, idx) => {
                  if (!cell.dateStr) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="min-h-[82px] rounded-lg bg-slate-50/50 dark:bg-slate-900/30"
                      />
                    );
                  }
                  const dayItems = calendarEntries.filter(
                    (e) => e.startDateLocal <= cell.dateStr! && e.endDateLocal >= cell.dateStr!,
                  );
                  const isToday = cell.dateStr === todayLocal;
                  return (
                    <div
                      key={cell.dateStr}
                      className={`min-h-[82px] rounded-lg border p-1.5 text-left ${
                        isToday
                          ? 'border-[#0057B8] bg-sky-50/70 dark:border-sky-400 dark:bg-sky-950/30'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        {cell.day}
                      </div>
                      <div className="mt-1 space-y-1">
                        {dayItems.slice(0, 3).map((item) => (
                          <button
                            key={`${cell.dateStr}-${item.id}`}
                            type="button"
                            onClick={() => setDetailRequestId(item.id)}
                            className={`block w-full truncate rounded px-1 py-0.5 text-left text-[10px] font-medium ${
                              item.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                            }`}
                            title={`${item.requestCode} · ${locale === 'lo' ? item.employeeNameLo : item.employeeNameEn}`}
                          >
                            {locale === 'lo' ? item.employeeNameLo : item.employeeNameEn}
                          </button>
                        ))}
                        {dayItems.length > 3 ? (
                          <div className="text-[10px] text-slate-400">
                            +{dayItems.length - 3} more
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* Leave Balances Tab */}
        {activeTab === 'balances' && payload ? (
          <div className="space-y-4">
            {payload.myBalances.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {payload.myBalances.map((b) => (
                  <Card key={b.id}>
                    <CardContent className="p-4">
                      <p className="text-xs font-semibold text-slate-500">
                        {locale === 'lo' ? b.leaveTypeNameLo : b.leaveTypeNameEn}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-bold text-[#0057B8] dark:text-sky-400">
                        {nf.format(b.availableDays)}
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
                ))}
              </div>
            ) : null}

            <DataTable
              data={payload.teamBalances.items}
              columns={balanceColumns}
              page={1}
              pageSize={100}
              total={payload.teamBalances.total}
              onPageChange={() => {}}
              toolbarExtra={
                canManagePolicy ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await leaveApi.initializeBalances({
                          year: Number(todayLocal.slice(0, 4)),
                          departmentId: filters.departmentId ?? null,
                        });
                        await refreshAll();
                      }}
                    >
                      {t.leave.actions.initYearBalances}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setAdjustLeaveTypeId(payload.leaveTypes[0]?.id ?? '');
                        setAdjustOpen(true);
                      }}
                    >
                      <Settings2 className="mr-1 h-3.5 w-3.5" />
                      {t.leave.actions.adjustBalance}
                    </Button>
                  </div>
                ) : null
              }
            />
          </div>
        ) : null}

        {/* Entitlements, Expiry & Ledger Tab */}
        {activeTab === 'entitlements' ? (
          <div className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">{t.leave.tabs.entitlements}</CardTitle>
                {canManagePolicy ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => void handleExpireSweep()}>
                      {t.leave.actions.expireSweep}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setEntLeaveTypeId(payload?.leaveTypes[0]?.id ?? '');
                        setEntitlementModalOpen(true);
                      }}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" />
                      {t.leave.actions.createEntitlement}
                    </Button>
                  </div>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-2">
                {(entitlementsQuery.data?.data ?? []).length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  (entitlementsQuery.data?.data ?? []).map((ent) => (
                    <div
                      key={ent.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">
                          {ent.employeeCode} ·{' '}
                          {locale === 'lo' ? ent.employeeNameLo : ent.employeeNameEn} ·{' '}
                          {locale === 'lo' ? ent.leaveTypeNameLo : ent.leaveTypeNameEn}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {ent.year} · {ent.validFromLocal} → {ent.expiresAtLocal ?? 'No Expiry'} ·
                          Entitled: {ent.entitledDays}d · Carry: {ent.carriedOverDays}d · Expired:{' '}
                          {ent.expiredDays}d
                        </p>
                      </div>
                      <StatusBadge
                        status={ent.status === 'ACTIVE' ? 'APPROVED' : 'INACTIVE'}
                        label={ent.status}
                      />
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Balance Transaction Ledger</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {(transactionsQuery.data?.data ?? []).length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  (transactionsQuery.data?.data ?? []).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge tone="neutral" className="font-mono text-[10px]">
                            {tx.txType}
                          </Badge>
                          <span className="font-medium">{tx.reason}</span>
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                          {tx.createdAtUtc}
                        </p>
                      </div>
                      <span className="font-mono text-xs font-bold">
                        {tx.deltaDays >= 0 ? `+${tx.deltaDays}` : tx.deltaDays} (Bal:{' '}
                        {tx.balanceAfterDays})
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}

        {/* Leave Types & Policies Tab */}
        {activeTab === 'policies' && payload ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{t.leave.form.leaveTypeLabel}</CardTitle>
                {canManagePolicy ? (
                  <Button size="sm" variant="primary" onClick={() => setCreateTypeOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t.leave.actions.createType}</span>
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-2">
                {payload.leaveTypes.map((lt) => (
                  <div
                    key={lt.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <div>
                      <p className="font-semibold">{locale === 'lo' ? lt.nameLo : lt.nameEn}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {lt.code} · {lt.accrualMode} · Quota {lt.defaultAnnualQuotaDays}d
                      </p>
                    </div>
                    <Badge tone={lt.isPaid ? 'success' : 'neutral'}>
                      {lt.isPaid
                        ? locale === 'lo'
                          ? 'ໄດ້ເງິນເດືອນ'
                          : 'Paid'
                        : locale === 'lo'
                          ? 'ບໍ່ໄດ້ເງິນ'
                          : 'Unpaid'}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{t.leave.tabs.policies}</CardTitle>
                {canManagePolicy ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPolLeaveTypeId(payload.leaveTypes[0]?.id ?? '');
                      setCreatePolicyOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t.leave.actions.createPolicy}</span>
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-2">
                {payload.policies.length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  payload.policies.map((pol) => (
                    <div
                      key={pol.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">{locale === 'lo' ? pol.nameLo : pol.nameEn}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {pol.code} · {pol.departmentCode ?? 'GLOBAL'} · {pol.effectiveFromYear} ·{' '}
                          {pol.isApprovedPolicy ? 'APPROVED' : 'INACTIVE PLACEHOLDER'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="info" className="font-mono">
                          {pol.annualQuotaDays}d
                        </Badge>
                        <Badge tone={pol.isActive && pol.isApprovedPolicy ? 'success' : 'warning'}>
                          {pol.isActive && pol.isApprovedPolicy ? 'ACTIVE' : 'INACTIVE'}
                        </Badge>
                        {!pol.isApprovedPolicy && canManagePolicy ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => void handleApprovePolicy(pol.id)}
                          >
                            {t.leave.actions.approvePolicy}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}

        {/* Holiday Calendars Tab */}
        {activeTab === 'holidays' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">{t.leave.tabs.holidays}</CardTitle>
                {canManagePolicy ? (
                  <Button size="sm" variant="primary" onClick={() => setCreateCalOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t.leave.actions.createHolidayCalendar}</span>
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-2">
                {(holidayCalendarsQuery.data?.data ?? []).length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  (holidayCalendarsQuery.data?.data ?? []).map((cal) => (
                    <div
                      key={cal.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">{locale === 'lo' ? cal.nameLo : cal.nameEn}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {cal.code} · {cal.year} · {cal.timezone}
                        </p>
                      </div>
                      <Badge tone={cal.isDefault ? 'info' : 'neutral'} className="font-mono">
                        {cal.holidaysCount} holidays
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">
                  Configured Public Holidays ({todayLocal.slice(0, 4)})
                </CardTitle>
                <Link href="/attendance">
                  <Button size="sm" variant="outline">
                    M03
                  </Button>
                </Link>
              </CardHeader>
              <CardContent className="space-y-2">
                {(holidaysQuery.data?.data ?? []).length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  (holidaysQuery.data?.data ?? []).map((h) => (
                    <div
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">{locale === 'lo' ? h.nameLo : h.nameEn}</p>
                        <p className="font-mono text-[11px] text-slate-500">{h.holidayDate}</p>
                      </div>
                      <Badge tone="neutral">{h.scope}</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </DashboardLayout>

      {/* Create / Edit Leave Request Modal */}
      <LeaveRequestModal
        open={requestModalOpen}
        onClose={() => {
          setRequestModalOpen(false);
          setEditingRequest(null);
        }}
        leaveTypes={payload?.leaveTypes ?? []}
        balances={payload?.myBalances ?? []}
        employees={employeesQuery.data?.data ?? []}
        canPickEmployee={canManagePolicy}
        editingRequest={editingRequest}
        onSaved={() => void refreshAll()}
      />

      {/* Detail Modal */}
      <FormDialog
        open={Boolean(detailRequestId)}
        onClose={() => setDetailRequestId(null)}
        title={detailQuery.data?.data.requestCode ?? t.leave.actions.viewDetail}
        closeLabel={t.app.close}
        maxWidthClass="max-w-2xl"
      >
        {detailQuery.data?.data ? (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold">
                  {locale === 'lo'
                    ? detailQuery.data.data.employeeNameLo
                    : detailQuery.data.data.employeeNameEn}
                </p>
                <p className="text-slate-500">
                  {detailQuery.data.data.employeeCode} · {detailQuery.data.data.departmentCode} ·{' '}
                  {locale === 'lo'
                    ? detailQuery.data.data.leaveTypeNameLo
                    : detailQuery.data.data.leaveTypeNameEn}
                </p>
              </div>
              <StatusBadge
                status={detailQuery.data.data.status}
                label={t.leave.statuses[detailQuery.data.data.status]}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-3">
              <div>
                <span className="text-slate-400">{t.leave.form.startDateLabel}</span>
                <p className="font-mono font-semibold">
                  {detailQuery.data.data.startDateLocal} ({detailQuery.data.data.startPortion})
                </p>
              </div>
              <div>
                <span className="text-slate-400">{t.leave.form.endDateLabel}</span>
                <p className="font-mono font-semibold">
                  {detailQuery.data.data.endDateLocal} ({detailQuery.data.data.endPortion})
                </p>
              </div>
              <div>
                <span className="text-slate-400">{t.leave.columns.totalDays}</span>
                <p className="font-mono font-bold text-[#0057B8]">
                  {detailQuery.data.data.totalDays}
                </p>
              </div>
            </div>

            <div>
              <p className="font-semibold text-slate-600 dark:text-slate-300">
                {t.leave.form.reasonLoLabel}
              </p>
              <p className="mt-1 rounded-lg bg-slate-50 p-2.5 dark:bg-slate-900">
                {locale === 'lo' ? detailQuery.data.data.reasonLo : detailQuery.data.data.reasonEn}
              </p>
            </div>

            {detailQuery.data.data.attachments.length > 0 ? (
              <div>
                <p className="mb-1.5 font-semibold">{t.leave.form.attachmentsLabel}</p>
                <div className="space-y-1.5">
                  {detailQuery.data.data.attachments.map((att) => (
                    <a
                      key={att.id}
                      href={leaveApi.attachmentDownloadUrl(
                        detailQuery.data!.data.id,
                        att.fileObjectId,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50 dark:border-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <FileText className="h-3.5 w-3.5 text-[#0057B8]" />
                        {att.originalName}
                      </span>
                      <Download className="h-3.5 w-3.5 text-slate-400" />
                    </a>
                  ))}
                </div>
              </div>
            ) : null}

            {detailQuery.data.data.ledgerEntries.length > 0 ? (
              <div>
                <p className="mb-1.5 font-semibold">Balance Ledger</p>
                <div className="space-y-1">
                  {detailQuery.data.data.ledgerEntries.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-800"
                    >
                      <span>
                        <Badge tone="neutral" className="mr-2 font-mono text-[10px]">
                          {l.txType}
                        </Badge>
                        {l.reason}
                      </span>
                      <span className="font-mono font-semibold">
                        {l.deltaDays >= 0 ? `+${l.deltaDays}` : l.deltaDays} (Bal:{' '}
                        {l.balanceAfterDays})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </FormDialog>

      {/* Inline Decision Dialog */}
      <ConfirmationDialog
        open={Boolean(decideTarget)}
        onClose={() => setDecideTarget(null)}
        onConfirm={() => void handleConfirmDecide()}
        title={
          decideTarget?.decision === 'APPROVE'
            ? t.leave.actions.approve
            : decideTarget?.decision === 'REJECT'
              ? t.leave.actions.reject
              : t.leave.actions.returnRequest
        }
        description={decideTarget?.req.requestCode}
        confirmLabel={t.app.save}
        cancelLabel={t.app.cancel}
        variant={decideTarget?.decision === 'REJECT' ? 'danger' : 'primary'}
      >
        <Input
          value={decideComment}
          onChange={(e) => setDecideComment(e.target.value)}
          placeholder="Optional decision comment..."
        />
      </ConfirmationDialog>

      {/* Cancel Confirmation Dialog */}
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

      {/* Adjust Balance Modal */}
      <FormDialog
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title={t.leave.actions.adjustBalance}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleAdjustBalance} className="space-y-3">
          <Select
            value={adjustEmployeeId}
            onChange={(e) => setAdjustEmployeeId(e.target.value)}
            required
          >
            <option value="">{t.leave.columns.employee}</option>
            {(employeesQuery.data?.data ?? []).map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
              </option>
            ))}
          </Select>
          <Select
            value={adjustLeaveTypeId}
            onChange={(e) => setAdjustLeaveTypeId(e.target.value)}
            required
          >
            {(payload?.leaveTypes ?? []).map((lt) => (
              <option key={lt.id} value={lt.id}>
                {locale === 'lo' ? lt.nameLo : lt.nameEn}
              </option>
            ))}
          </Select>
          <Input
            type="number"
            step="0.5"
            value={adjustDelta}
            onChange={(e) => setAdjustDelta(e.target.value)}
            placeholder="Delta days (e.g., 2 or -1.5)"
            required
          />
          <Input
            value={adjustReason}
            onChange={(e) => setAdjustReason(e.target.value)}
            placeholder="Reason for HR balance adjustment..."
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setAdjustOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Leave Type Modal */}
      <FormDialog
        open={createTypeOpen}
        onClose={() => setCreateTypeOpen(false)}
        title={t.leave.actions.createType}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateLeaveType} className="space-y-3">
          <Input
            value={newTypeCode}
            onChange={(e) => setNewTypeCode(e.target.value)}
            placeholder="Code (e.g., STUDY_LEAVE)"
            required
          />
          <Input
            value={newTypeNameLo}
            onChange={(e) => setNewTypeNameLo(e.target.value)}
            placeholder="Lao Name"
            required
          />
          <Input
            value={newTypeNameEn}
            onChange={(e) => setNewTypeNameEn(e.target.value)}
            placeholder="English Name"
            required
          />
          <Input
            type="number"
            step="0.5"
            min="0"
            value={newTypeQuota}
            onChange={(e) => setNewTypeQuota(e.target.value)}
            placeholder="Default Annual Quota Days"
            required
          />
          <Select
            value={newTypeAccrual}
            onChange={(e) => setNewTypeAccrual(e.target.value as LeaveAccrualModeDto)}
          >
            <option value="UPFRONT_ANNUAL">UPFRONT_ANNUAL</option>
            <option value="MONTHLY_PRO_RATA">MONTHLY_PRO_RATA</option>
            <option value="UNLIMITED">UNLIMITED</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateTypeOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Post-Approval Request Cancellation Dialog */}
      <ConfirmationDialog
        open={Boolean(cancelReqTarget)}
        onClose={() => setCancelReqTarget(null)}
        onConfirm={() => void handleConfirmRequestCancellation()}
        title={t.leave.actions.requestCancellation}
        description={cancelReqTarget?.requestCode}
        confirmLabel={t.leave.actions.requestCancellation}
        cancelLabel={t.app.close}
        variant="danger"
      >
        <Input
          value={cancelReqReason}
          onChange={(e) => setCancelReqReason(e.target.value)}
          placeholder={t.leave.form.cancellationReasonPrompt}
          required
        />
      </ConfirmationDialog>

      {/* Grant Entitlement Modal */}
      <FormDialog
        open={entitlementModalOpen}
        onClose={() => setEntitlementModalOpen(false)}
        title={t.leave.actions.createEntitlement}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateEntitlement} className="space-y-3 text-xs">
          <Select value={entEmployeeId} onChange={(e) => setEntEmployeeId(e.target.value)} required>
            <option value="">{t.leave.columns.employee}</option>
            {(employeesQuery.data?.data ?? []).map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
              </option>
            ))}
          </Select>
          <Select
            value={entLeaveTypeId}
            onChange={(e) => setEntLeaveTypeId(e.target.value)}
            required
          >
            {(payload?.leaveTypes ?? []).map((lt) => (
              <option key={lt.id} value={lt.id}>
                {locale === 'lo' ? lt.nameLo : lt.nameEn}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-3 gap-2">
            <Input
              type="number"
              value={entYear}
              onChange={(e) => setEntYear(e.target.value)}
              placeholder="Year"
              required
            />
            <Input
              type="number"
              step="0.5"
              value={entDays}
              onChange={(e) => setEntDays(e.target.value)}
              placeholder="Entitled Days"
              required
            />
            <Input
              type="number"
              step="0.5"
              value={entCarry}
              onChange={(e) => setEntCarry(e.target.value)}
              placeholder="Carryover Days"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              value={entValidFrom}
              onChange={(e) => setEntValidFrom(e.target.value)}
              required
            />
            <Input
              type="date"
              value={entExpiresAt}
              onChange={(e) => setEntExpiresAt(e.target.value)}
            />
          </div>
          <Input
            value={entNote}
            onChange={(e) => setEntNote(e.target.value)}
            placeholder="Entitlement note..."
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEntitlementModalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Policy Modal */}
      <FormDialog
        open={createPolicyOpen}
        onClose={() => setCreatePolicyOpen(false)}
        title={t.leave.actions.createPolicy}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreatePolicy} className="space-y-3 text-xs">
          <Input
            value={polCode}
            onChange={(e) => setPolCode(e.target.value)}
            placeholder="Policy Code (e.g., POL-ANNUAL-2026-V2)"
            required
          />
          <Select
            value={polLeaveTypeId}
            onChange={(e) => setPolLeaveTypeId(e.target.value)}
            required
          >
            {(payload?.leaveTypes ?? []).map((lt) => (
              <option key={lt.id} value={lt.id}>
                {locale === 'lo' ? lt.nameLo : lt.nameEn}
              </option>
            ))}
          </Select>
          <Input
            value={polNameLo}
            onChange={(e) => setPolNameLo(e.target.value)}
            placeholder="Lao Policy Name"
            required
          />
          <Input
            value={polNameEn}
            onChange={(e) => setPolNameEn(e.target.value)}
            placeholder="English Policy Name"
            required
          />
          <div className="grid grid-cols-3 gap-2">
            <Input
              type="number"
              step="0.5"
              value={polQuota}
              onChange={(e) => setPolQuota(e.target.value)}
              placeholder="Quota"
              required
            />
            <Input
              type="number"
              step="0.5"
              value={polMaxCarry}
              onChange={(e) => setPolMaxCarry(e.target.value)}
              placeholder="Max Carry"
            />
            <Input
              type="number"
              value={polYear}
              onChange={(e) => setPolYear(e.target.value)}
              placeholder="Year"
              required
            />
          </div>
          <Select
            value={polAccrual}
            onChange={(e) => setPolAccrual(e.target.value as LeaveAccrualModeDto)}
          >
            <option value="UPFRONT_ANNUAL">UPFRONT_ANNUAL</option>
            <option value="MONTHLY_PRO_RATA">MONTHLY_PRO_RATA</option>
            <option value="UNLIMITED">UNLIMITED</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreatePolicyOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Holiday Calendar Modal */}
      <FormDialog
        open={createCalOpen}
        onClose={() => setCreateCalOpen(false)}
        title={t.leave.actions.createHolidayCalendar}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateHolidayCalendar} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={calCode}
              onChange={(e) => setCalCode(e.target.value)}
              placeholder="CAL-CODE"
              required
            />
            <Input
              type="number"
              value={calYear}
              onChange={(e) => setCalYear(e.target.value)}
              placeholder="Year"
              required
            />
          </div>
          <Input
            value={calNameLo}
            onChange={(e) => setCalNameLo(e.target.value)}
            placeholder="Calendar Name (Lao)"
            required
          />
          <Input
            value={calNameEn}
            onChange={(e) => setCalNameEn(e.target.value)}
            placeholder="Calendar Name (English)"
            required
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateCalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

export default function LeaveManagementPage() {
  return (
    <AppShell requiredPermission="leave:request:view">
      <React.Suspense fallback={<div className="p-6 text-xs text-slate-500">Loading...</div>}>
        <LeaveManagementInner />
      </React.Suspense>
    </AppShell>
  );
}

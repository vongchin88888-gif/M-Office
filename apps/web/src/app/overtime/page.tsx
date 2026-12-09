'use client';

import * as React from 'react';
import Link from 'next/link';
import { type ColumnDef } from '@tanstack/react-table';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  OvertimeCategoryDto,
  OvertimeRequestRowDto,
  OvertimeRequestStatusDto,
} from '@moffice/types';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import {
  Badge,
  Button,
  ConfirmationDialog,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
} from '@moffice/ui';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Pencil,
  Plus,
  ShieldCheck,
  Timer,
  XCircle,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { ApiClientError, downloadProtectedExport, hrApi, overtimeApi } from '@/lib/api';

function OvertimeManagementInner() {
  const { user, locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'overtimeDateLocal',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M03');
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [scopeView, setScopeView] = React.useState<'ALL' | 'MY' | 'DEPARTMENT'>('ALL');
  const [statusFilter, setStatusFilter] = React.useState<OvertimeRequestStatusDto | ''>('');
  const [categoryFilter, setCategoryFilter] = React.useState<OvertimeCategoryDto | ''>('');

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingRow, setEditingRow] = React.useState<OvertimeRequestRowDto | null>(null);
  const [formEmployeeId, setFormEmployeeId] = React.useState('');
  const [formDate, setFormDate] = React.useState(todayLocal);
  const [formStart, setFormStart] = React.useState('17:30');
  const [formEnd, setFormEnd] = React.useState('19:30');
  const [formCategory, setFormCategory] =
    React.useState<OvertimeCategoryDto>('WEEKDAY_AFTER_SHIFT');
  const [formReasonLo, setFormReasonLo] = React.useState('');
  const [formReasonEn, setFormReasonEn] = React.useState('');
  const [savingForm, setSavingForm] = React.useState(false);

  const [decideTarget, setDecideTarget] = React.useState<{
    row: OvertimeRequestRowDto;
    decision: 'APPROVE' | 'REJECT' | 'RETURN';
  } | null>(null);
  const [decideComment, setDecideComment] = React.useState('');

  const [verifyTarget, setVerifyTarget] = React.useState<OvertimeRequestRowDto | null>(null);
  const [verifyMinutes, setVerifyMinutes] = React.useState('');
  const [verifyPayableMinutes, setVerifyPayableMinutes] = React.useState('');

  const [cancelTarget, setCancelTarget] = React.useState<OvertimeRequestRowDto | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');

  const [exporting, setExporting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const canCreate = hasPermission('overtime:request:create');
  const canApprove = hasPermission('overtime:request:approve');
  const canExport = hasPermission('overtime:report:export');
  const canPickEmployee = hasPermission('hr:employee:view');

  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US', { maximumFractionDigits: 2 }),
    [locale],
  );

  const dashboardQuery = useQuery({
    queryKey: ['overtime-dashboard', filters, scopeView, statusFilter, categoryFilter],
    queryFn: () =>
      overtimeApi.dashboard({
        from: filters.from || undefined,
        to: filters.to || undefined,
        departmentId: filters.departmentId || undefined,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        scopeView,
        search: filters.search || undefined,
        crossFilterKey: filters.crossFilterKey || undefined,
        crossFilterValue: filters.crossFilterValue || undefined,
        sortBy: filters.sortBy || undefined,
        sortDir: filters.sortDir || undefined,
        page: filters.page,
        pageSize: 20,
      }),
    enabled: hasPermission('overtime:request:view'),
  });

  const employeesQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: canPickEmployee && modalOpen,
  });

  const payload = dashboardQuery.data?.data;

  const refreshAll = React.useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['overtime-dashboard'] });
  }, [queryClient]);

  const openCreateModal = () => {
    setEditingRow(null);
    setFormEmployeeId('');
    setFormDate(todayLocal);
    setFormStart('17:30');
    setFormEnd('19:30');
    setFormCategory('WEEKDAY_AFTER_SHIFT');
    setFormReasonLo('');
    setFormReasonEn('');
    setActionError(null);
    setModalOpen(true);
  };

  const openEditModal = (row: OvertimeRequestRowDto) => {
    setEditingRow(row);
    setFormEmployeeId(row.employeeId);
    setFormDate(row.overtimeDateLocal);
    setFormStart(row.startTimeLocal);
    setFormEnd(row.endTimeLocal);
    setFormCategory(row.category);
    setFormReasonLo(row.reasonLo);
    setFormReasonEn(row.reasonEn);
    setActionError(null);
    setModalOpen(true);
  };

  const handleSaveForm = async (submitNow: boolean) => {
    setActionError(null);
    if (formReasonLo.trim().length < 3) {
      setActionError(
        locale === 'lo' ? 'ກະລຸນາລະບຸເຫດຜົນການເຮັດ OT' : 'Please enter an overtime reason.',
      );
      return;
    }
    setSavingForm(true);
    try {
      if (editingRow) {
        await overtimeApi.updateRequest(editingRow.id, {
          overtimeDateLocal: formDate,
          startTimeLocal: formStart,
          endTimeLocal: formEnd,
          category: formCategory,
          reasonLo: formReasonLo.trim(),
          reasonEn: formReasonEn.trim() || formReasonLo.trim(),
          submitNow,
        });
      } else {
        await overtimeApi.createRequest({
          employeeId: canPickEmployee && formEmployeeId ? formEmployeeId : undefined,
          overtimeDateLocal: formDate,
          startTimeLocal: formStart,
          endTimeLocal: formEnd,
          category: formCategory,
          reasonLo: formReasonLo.trim(),
          reasonEn: formReasonEn.trim() || formReasonLo.trim(),
          submitNow,
        });
      }
      setModalOpen(false);
      setEditingRow(null);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSavingForm(false);
    }
  };

  const handleConfirmDecide = async () => {
    if (!decideTarget) return;
    setActionError(null);
    try {
      await overtimeApi.decideRequest(decideTarget.row.id, {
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

  const handleConfirmVerify = async () => {
    if (!verifyTarget) return;
    setActionError(null);
    try {
      await overtimeApi.verifyActual(verifyTarget.id, {
        actualVerifiedMinutes: verifyMinutes.trim() ? Number(verifyMinutes) : undefined,
        approvedPayableMinutes: verifyPayableMinutes.trim()
          ? Number(verifyPayableMinutes)
          : undefined,
      });
      setVerifyTarget(null);
      setVerifyMinutes('');
      setVerifyPayableMinutes('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setActionError(null);
    try {
      await overtimeApi.cancelRequest(cancelTarget.id, {
        reason: cancelReason.trim() || 'Cancelled by requester',
      });
      setCancelTarget(null);
      setCancelReason('');
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setActionError(null);
    try {
      await downloadProtectedExport(
        '/overtime/export',
        {
          format,
          locale,
          from: filters.from || undefined,
          to: filters.to || undefined,
          departmentId: filters.departmentId || undefined,
          status: statusFilter || undefined,
          category: categoryFilter || undefined,
          scopeView,
          search: filters.search || undefined,
        },
        `lhse-overtime-${todayLocal}.${format}`,
      );
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setExporting(false);
    }
  };

  const columns = React.useMemo<ColumnDef<OvertimeRequestRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'requestCode',
        header: t.overtime.columns.requestCode,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[#0057B8] dark:text-sky-400">
            {row.original.requestCode}
          </span>
        ),
      },
      {
        accessorKey: 'employeeCode',
        header: t.overtime.columns.employee,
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
        accessorKey: 'overtimeDateLocal',
        header: t.overtime.columns.date,
        cell: ({ row }) => (
          <div className="font-mono text-xs">
            <div>{row.original.overtimeDateLocal}</div>
            <div className="text-[11px] text-slate-500">
              {row.original.startTimeLocal}–{row.original.endTimeLocal}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'category',
        header: t.overtime.form.categoryLabel,
        cell: ({ row }) => (
          <Badge tone="neutral" className="text-[11px]">
            {t.overtime.categories[row.original.category]}
          </Badge>
        ),
      },
      {
        accessorKey: 'requestedMinutes',
        header: t.overtime.columns.requestedHours,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold">
            {nf.format(row.original.requestedMinutes / 60)}h
          </span>
        ),
      },
      {
        accessorKey: 'actualVerifiedMinutes',
        header: t.overtime.columns.verifiedHours,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
            {row.original.actualVerifiedMinutes !== null
              ? `${nf.format(row.original.actualVerifiedMinutes / 60)}h`
              : '-'}
          </span>
        ),
      },
      {
        accessorKey: 'approvedPayableMinutes',
        header: t.overtime.columns.payableHours,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-sky-400">
            {row.original.approvedPayableMinutes !== null
              ? `${nf.format(row.original.approvedPayableMinutes / 60)}h`
              : '-'}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: t.overtime.columns.status,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              status={row.original.status}
              label={t.overtime.statuses[row.original.status]}
              toneOverride={
                row.original.status === 'PENDING_APPROVAL' || row.original.status === 'RETURNED'
                  ? 'warning'
                  : undefined
              }
            />
            {row.original.workflowInstanceId ? (
              <Link href={`/approvals?instanceId=${row.original.workflowInstanceId}`}>
                <Button size="sm" variant="ghost">
                  <ExternalLink className="mr-1 h-3 w-3" />
                  M07
                </Button>
              </Link>
            ) : null}
          </div>
        ),
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex flex-wrap items-center gap-1">
              {r.canApprove ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setDecideTarget({ row: r, decision: 'APPROVE' })}
                  >
                    <CheckCircle2 className="mr-1 h-3 w-3" />
                    {t.overtime.actions.approve}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDecideTarget({ row: r, decision: 'RETURN' })}
                    title={t.overtime.actions.returnRequest}
                  >
                    {t.overtime.actions.returnRequest}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setDecideTarget({ row: r, decision: 'REJECT' })}
                    title={t.overtime.actions.reject}
                  >
                    <XCircle className="h-3 w-3" />
                  </Button>
                </>
              ) : null}
              {canApprove && (r.status === 'APPROVED' || r.status === 'PENDING_APPROVAL') ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setVerifyTarget(r);
                    setVerifyMinutes(
                      r.actualVerifiedMinutes !== null ? String(r.actualVerifiedMinutes) : '',
                    );
                    setVerifyPayableMinutes(
                      r.approvedPayableMinutes !== null ? String(r.approvedPayableMinutes) : '',
                    );
                  }}
                >
                  <ShieldCheck className="mr-1 h-3 w-3" />
                  {t.overtime.actions.verifyActual}
                </Button>
              ) : null}
              {canCreate &&
              (r.status === 'DRAFT' || r.status === 'RETURNED') &&
              (r.employeeId === user?.employeeId || canPickEmployee) ? (
                <Button size="sm" variant="outline" onClick={() => openEditModal(r)}>
                  <Pencil className="h-3 w-3" />
                </Button>
              ) : null}
              {r.canCancel ? (
                <Button size="sm" variant="danger" onClick={() => setCancelTarget(r)}>
                  {t.overtime.actions.cancelRequest}
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [locale, t, nf, canApprove, canCreate, canPickEmployee, user?.employeeId],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0057B8] dark:text-sky-400" />
        <span>
          {payload?.policyNotice
            ? locale === 'lo'
              ? payload.policyNotice.messageLo
              : payload.policyNotice.messageEn
            : t.overtime.policyNoticeBanner}
        </span>
      </div>

      {actionError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          {actionError}
        </div>
      ) : null}

      <DashboardLayout
        title={t.overtime.title}
        subtitle={t.overtime.subtitle}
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
            { id: 'ot-kpis', label: t.overtime.kpis.totalRequests },
            { id: 'ot-charts', label: t.overtime.charts.byStatus },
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
            {canCreate ? (
              <Button
                variant="primary"
                size="sm"
                onClick={openCreateModal}
                data-testid="new-overtime-request-btn"
              >
                <Plus className="h-4 w-4" />
                <span>{t.overtime.actions.newRequest}</span>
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
              className="w-auto min-w-[140px]"
            >
              <option value="ALL">{locale === 'lo' ? 'ທຸກຂອບເຂດສິດ' : 'All Authorized Scope'}</option>
              <option value="MY">{locale === 'lo' ? 'OT ຂອງຂ້ອຍ' : 'My Overtime'}</option>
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
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as OvertimeRequestStatusDto | '');
                updateFilters({ page: 1 });
              }}
              className="w-auto min-w-[145px]"
            >
              <option value="">{t.overtime.columns.status}</option>
              {(
                [
                  'DRAFT',
                  'PENDING_APPROVAL',
                  'RETURNED',
                  'APPROVED',
                  'REJECTED',
                  'CANCELLED',
                ] as const
              ).map((st) => (
                <option key={st} value={st}>
                  {t.overtime.statuses[st]}
                </option>
              ))}
            </Select>
            <Select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as OvertimeCategoryDto | '');
                updateFilters({ page: 1 });
              }}
              className="w-auto min-w-[165px]"
            >
              <option value="">{t.overtime.form.categoryLabel}</option>
              {(
                ['WEEKDAY_AFTER_SHIFT', 'WEEKEND_OFF_DAY', 'PUBLIC_HOLIDAY', 'UNSPECIFIED'] as const
              ).map((cat) => (
                <option key={cat} value={cat}>
                  {t.overtime.categories[cat]}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setScopeView('ALL');
                setStatusFilter('');
                setCategoryFilter('');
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
          payload && prefs.isWidgetVisible('ot-kpis') ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <KpiCard
                id="ot-total"
                label={t.overtime.kpis.totalRequests}
                value={payload.kpis.totalRequests}
                locale={locale}
                icon={<Timer className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setStatusFilter('')}
              />
              <KpiCard
                id="ot-pending"
                label={t.overtime.kpis.pendingApproval}
                value={payload.kpis.pendingApprovalCount}
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setStatusFilter('PENDING_APPROVAL')}
              />
              <KpiCard
                id="ot-approved"
                label={t.overtime.kpis.approvedCount}
                value={payload.kpis.approvedCount}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setStatusFilter('APPROVED')}
              />
              <KpiCard
                id="ot-req-hrs"
                label={t.overtime.kpis.requestedHours}
                value={payload.kpis.requestedHoursTotal}
                locale={locale}
                icon={<Timer className="h-4 w-4" />}
                compact={prefs.compactDensity}
              />
              <KpiCard
                id="ot-ver-hrs"
                label={t.overtime.kpis.verifiedHours}
                value={payload.kpis.verifiedHoursTotal}
                locale={locale}
                icon={<ShieldCheck className="h-4 w-4" />}
                compact={prefs.compactDensity}
              />
              <KpiCard
                id="ot-pay-hrs"
                label={t.overtime.kpis.payableHours}
                value={payload.kpis.approvedPayableHoursTotal}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                compact={prefs.compactDensity}
              />
            </div>
          ) : null
        }
        charts={
          payload && prefs.isWidgetVisible('ot-charts') ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <DonutChart
                title={t.overtime.charts.byStatus}
                activeFilterBadge={
                  filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                }
                data={payload.charts.byStatus.map((b) => ({
                  name: t.overtime.statuses[b.label as OvertimeRequestStatusDto] ?? b.label,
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
              <BarChart
                title={t.overtime.charts.byCategory}
                categories={payload.charts.byCategory.map((c) => t.overtime.categories[c.category])}
                activeFilterBadge={
                  filters.crossFilterKey === 'category' ? filters.crossFilterValue : null
                }
                data={payload.charts.byCategory.map((c) => ({
                  name: t.overtime.categories[c.category],
                  value: c.hours,
                  color: '#0EA5E9',
                }))}
                onPointClick={(pt) => {
                  const c = payload.charts.byCategory[pt.dataIndex];
                  if (!c) return;
                  updateFilters({
                    crossFilterKey:
                      filters.crossFilterKey === 'category' &&
                      filters.crossFilterValue === c.category
                        ? undefined
                        : 'category',
                    crossFilterValue:
                      filters.crossFilterKey === 'category' &&
                      filters.crossFilterValue === c.category
                        ? undefined
                        : c.category,
                    page: 1,
                  });
                }}
              />
              <BarChart
                title={t.overtime.charts.byDepartment}
                categories={payload.charts.byDepartment.map((d) => d.code)}
                activeFilterBadge={
                  filters.crossFilterKey === 'departmentCode' ? filters.crossFilterValue : null
                }
                data={payload.charts.byDepartment.map((d) => ({
                  name: d.code,
                  value: d.hoursTotal,
                  color: '#0057B8',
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
            </div>
          ) : null
        }
      >
        {payload ? (
          <DataTable
            data={payload.requests.items}
            columns={columns}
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
            sortableColumnIds={['requestCode', 'overtimeDateLocal', 'requestedMinutes', 'status']}
          />
        ) : null}
      </DashboardLayout>

      {/* Create / Edit OT Modal */}
      <FormDialog
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingRow(null);
        }}
        title={t.overtime.form.modalTitle}
        closeLabel={t.app.cancel}
      >
        <div className="space-y-3 text-xs">
          {canPickEmployee && !editingRow ? (
            <div>
              <label className="mb-1 block font-medium">{t.overtime.columns.employee}</label>
              <Select value={formEmployeeId} onChange={(e) => setFormEmployeeId(e.target.value)}>
                <option value="">
                  {(locale === 'lo' ? user?.displayNameLo : user?.displayNameEn) ??
                    'Self (Current Employee)'}
                </option>
                {(employeesQuery.data?.data ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">{t.overtime.form.dateLabel}</label>
              <Input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">{t.overtime.form.startTimeLabel}</label>
              <Input type="time" value={formStart} onChange={(e) => setFormStart(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">{t.overtime.form.endTimeLabel}</label>
              <Input type="time" value={formEnd} onChange={(e) => setFormEnd(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t.overtime.form.categoryLabel}</label>
            <Select
              value={formCategory}
              onChange={(e) => setFormCategory(e.target.value as OvertimeCategoryDto)}
            >
              {(
                ['WEEKDAY_AFTER_SHIFT', 'WEEKEND_OFF_DAY', 'PUBLIC_HOLIDAY', 'UNSPECIFIED'] as const
              ).map((cat) => (
                <option key={cat} value={cat}>
                  {t.overtime.categories[cat]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t.overtime.form.reasonLoLabel}</label>
            <Input
              value={formReasonLo}
              onChange={(e) => setFormReasonLo(e.target.value)}
              placeholder={t.overtime.form.reasonLoLabel}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">{t.overtime.form.reasonEnLabel}</label>
            <Input
              value={formReasonEn}
              onChange={(e) => setFormReasonEn(e.target.value)}
              placeholder={t.overtime.form.reasonEnLabel}
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingForm}
              onClick={() => void handleSaveForm(false)}
            >
              {t.overtime.actions.saveDraft}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={savingForm}
              onClick={() => void handleSaveForm(true)}
            >
              {t.overtime.actions.submitRequest}
            </Button>
          </div>
        </div>
      </FormDialog>

      {/* Approve / Return / Reject Dialog */}
      <ConfirmationDialog
        open={Boolean(decideTarget)}
        onClose={() => setDecideTarget(null)}
        onConfirm={() => void handleConfirmDecide()}
        title={
          decideTarget?.decision === 'APPROVE'
            ? t.overtime.actions.approve
            : decideTarget?.decision === 'REJECT'
              ? t.overtime.actions.reject
              : t.overtime.actions.returnRequest
        }
        description={decideTarget?.row.requestCode}
        confirmLabel={t.app.save}
        cancelLabel={t.app.cancel}
        variant={decideTarget?.decision === 'REJECT' ? 'danger' : 'primary'}
      >
        <Input
          value={decideComment}
          onChange={(e) => setDecideComment(e.target.value)}
          placeholder="Decision comment..."
        />
      </ConfirmationDialog>

      {/* Verify Actual Attendance Evidence Dialog */}
      <ConfirmationDialog
        open={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        onConfirm={() => void handleConfirmVerify()}
        title={t.overtime.actions.verifyActual}
        description={
          verifyTarget
            ? `${verifyTarget.requestCode} · ${verifyTarget.overtimeDateLocal} (${verifyTarget.startTimeLocal}–${verifyTarget.endTimeLocal})`
            : undefined
        }
        confirmLabel={t.overtime.actions.verifyActual}
        cancelLabel={t.app.cancel}
      >
        <div className="space-y-2">
          <Input
            type="number"
            min="0"
            value={verifyMinutes}
            onChange={(e) => setVerifyMinutes(e.target.value)}
            placeholder="Actual verified minutes (leave empty to derive from M03 punches)"
          />
          <Input
            type="number"
            min="0"
            value={verifyPayableMinutes}
            onChange={(e) => setVerifyPayableMinutes(e.target.value)}
            placeholder="Approved payable minutes override (optional)"
          />
        </div>
      </ConfirmationDialog>

      {/* Cancel Dialog */}
      <ConfirmationDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancel()}
        title={t.overtime.actions.cancelRequest}
        description={cancelTarget?.requestCode}
        confirmLabel={t.overtime.actions.cancelRequest}
        cancelLabel={t.app.close}
        variant="danger"
      >
        <Input
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder={t.leave.form.cancellationReasonPrompt}
        />
      </ConfirmationDialog>
    </div>
  );
}

export default function OvertimeManagementPage() {
  return (
    <AppShell requiredPermission="overtime:request:view">
      <React.Suspense fallback={<div className="p-6 text-xs text-slate-500">Loading...</div>}>
        <OvertimeManagementInner />
      </React.Suspense>
    </AppShell>
  );
}

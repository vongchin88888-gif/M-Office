'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  formatVientianeTime,
  formatVientianeTimestamp,
  getTodayVientianeDateStr,
} from '@moffice/config';
import type { AttendanceCorrectionDto, AttendanceCorrectionTypeDto } from '@moffice/types';
import { ApprovalTimeline, Button, FormDialog, Input, Select, StatusBadge } from '@moffice/ui';
import { Ban, Check, Plus, X } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { DataTable } from '@/components/dashboard/data-table';
import { ApiClientError, attendanceApi } from '@/lib/api';

function CorrectionsInner() {
  const { locale, t, user, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [statusFilter, setStatusFilter] = React.useState('');
  const [createOpen, setCreateOpen] = React.useState(false);
  const [attDate, setAttDate] = React.useState(todayStr);
  const [corType, setCorType] = React.useState<AttendanceCorrectionTypeDto>('MISSING_CHECK_OUT');
  const [inLocal, setInLocal] = React.useState('');
  const [outLocal, setOutLocal] = React.useState('17:00');
  const [nextDayOut, setNextDayOut] = React.useState(false);
  const [destination, setDestination] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const [reviewTarget, setReviewTarget] = React.useState<{
    item: AttendanceCorrectionDto;
    decision: 'approve' | 'reject';
  } | null>(null);
  const [reviewNote, setReviewNote] = React.useState('');

  const listQuery = useQuery({
    queryKey: ['attendance-corrections', statusFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (statusFilter) p.set('status', statusFilter);
      return attendanceApi.corrections(p);
    },
    enabled: hasPermission('attendance:record:view'),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await attendanceApi.createCorrection({
        attendanceDate: attDate,
        correctionType: corType,
        ...(inLocal ? { requestedCheckInLocal: inLocal } : {}),
        ...(outLocal
          ? { requestedCheckOutLocal: outLocal, requestedCheckOutNextDay: nextDayOut }
          : {}),
        ...(corType === 'BUSINESS_TRIP' && destination ? { destination } : {}),
        reason: reason.trim(),
      });
      setCreateOpen(false);
      setReason('');
      setDestination('');
      await queryClient.invalidateQueries({ queryKey: ['attendance-corrections'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (reviewTarget.decision === 'approve') {
        await attendanceApi.approveCorrection(reviewTarget.item.id, reviewNote.trim() || undefined);
      } else {
        await attendanceApi.rejectCorrection(reviewTarget.item.id, reviewNote.trim() || undefined);
      }
      setReviewTarget(null);
      setReviewNote('');
      await queryClient.invalidateQueries({ queryKey: ['attendance-corrections'] });
      await queryClient.invalidateQueries({ queryKey: ['attendance-dashboard'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = React.useCallback(
    async (id: string) => {
      setErrorMsg(null);
      try {
        await attendanceApi.cancelCorrection(id);
        await queryClient.invalidateQueries({ queryKey: ['attendance-corrections'] });
      } catch (err) {
        setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
      }
    },
    [queryClient, t],
  );

  const canApprove = hasPermission('attendance:correction:approve');
  const canReject = hasPermission('attendance:correction:reject');

  const columns: Array<ColumnDef<AttendanceCorrectionDto, unknown>> = React.useMemo(
    () => [
      {
        accessorKey: 'requestCode',
        header: t.attendance.corrections.requestCode,
        cell: ({ row }) => (
          <div>
            <p className="font-mono text-xs font-semibold">{row.original.requestCode}</p>
            <p className="font-mono text-[11px] text-slate-500">{row.original.attendanceDate}</p>
          </div>
        ),
      },
      {
        id: 'employee',
        header: t.attendance.columns.employee,
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-xs">
              {locale === 'lo' ? row.original.fullNameLo : row.original.fullNameEn}
            </p>
            <p className="font-mono text-[11px] text-slate-500">
              {row.original.employeeCode} · {row.original.departmentCode}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'correctionType',
        header: t.attendance.corrections.correctionType,
        cell: ({ row }) => (
          <div className="text-xs">
            <p className="font-medium">
              {t.attendance.corrections.types[row.original.correctionType]}
            </p>
            <p className="text-[11px] text-slate-500">
              {formatVientianeTime(row.original.requestedCheckInUtc, locale)} –{' '}
              {formatVientianeTime(row.original.requestedCheckOutUtc, locale)}
              {row.original.destination ? ` · ${row.original.destination}` : ''}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'reason',
        header: t.attendance.corrections.reason,
        cell: ({ row }) => <p className="max-w-xs truncate text-xs">{row.original.reason}</p>,
      },
      {
        accessorKey: 'status',
        header: t.attendance.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status}
            label={t.attendance.corrections.statuses[row.original.status]}
          />
        ),
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => {
          const item = row.original;
          if (item.status !== 'PENDING') return <span className="text-xs text-slate-400">-</span>;
          const isSelf = Boolean(user?.employeeId && item.employeeId === user.employeeId);
          return (
            <div className="flex flex-wrap gap-1.5">
              {canApprove && !isSelf ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setReviewTarget({ item, decision: 'approve' });
                    setReviewNote('');
                  }}
                >
                  <Check className="mr-1 h-3 w-3" />
                  {t.attendance.corrections.approve}
                </Button>
              ) : null}
              {canReject && !isSelf ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setReviewTarget({ item, decision: 'reject' });
                    setReviewNote('');
                  }}
                >
                  <X className="mr-1 h-3 w-3" />
                  {t.attendance.corrections.reject}
                </Button>
              ) : null}
              {isSelf || item.submittedByUserId === user?.id ? (
                <Button size="sm" variant="ghost" onClick={() => void handleCancel(item.id)}>
                  <Ban className="mr-1 h-3 w-3" />
                  {t.attendance.corrections.cancelRequest}
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [canApprove, canReject, handleCancel, locale, t, user],
  );

  const items = listQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {t.attendance.corrections.title}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.attendance.corrections.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All</option>
            <option value="PENDING">{t.attendance.corrections.statuses.PENDING}</option>
            <option value="APPROVED">{t.attendance.corrections.statuses.APPROVED}</option>
            <option value="REJECTED">{t.attendance.corrections.statuses.REJECTED}</option>
            <option value="CANCELLED">{t.attendance.corrections.statuses.CANCELLED}</option>
          </Select>
          {hasPermission('attendance:correction:create') && user?.employeeId ? (
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.corrections.submitButton}
            </Button>
          ) : null}
        </div>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          {errorMsg}
        </div>
      ) : null}

      <DataTable
        data={items}
        columns={columns}
        total={items.length}
        page={1}
        pageSize={Math.max(1, items.length)}
        onPageChange={() => {}}
      />

      {items.length > 0 ? (
        <ApprovalTimeline
          title={items[0]!.requestCode}
          emptyLabel={t.app.noData}
          items={[
            {
              id: items[0]!.id,
              title: t.attendance.corrections.types[items[0]!.correctionType],
              actor: locale === 'lo' ? items[0]!.fullNameLo : items[0]!.fullNameEn,
              status: items[0]!.status,
              statusLabel: t.attendance.corrections.statuses[items[0]!.status],
              subtitle: items[0]!.reviewNote ?? items[0]!.reason,
              timestampFormatted: formatVientianeTimestamp(
                items[0]!.reviewedAtUtc ?? items[0]!.createdAtUtc,
                locale,
              ),
            },
          ]}
        />
      ) : null}

      <FormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t.attendance.corrections.submitButton}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">{t.attendance.columns.date}</label>
              <Input
                type="date"
                value={attDate}
                onChange={(e) => setAttDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.corrections.correctionType}
              </label>
              <Select
                value={corType}
                onChange={(e) => setCorType(e.target.value as AttendanceCorrectionTypeDto)}
              >
                <option value="MISSING_CHECK_OUT">
                  {t.attendance.corrections.types.MISSING_CHECK_OUT}
                </option>
                <option value="MISSING_CHECK_IN">
                  {t.attendance.corrections.types.MISSING_CHECK_IN}
                </option>
                <option value="MISSING_BOTH">{t.attendance.corrections.types.MISSING_BOTH}</option>
                <option value="TIME_ADJUSTMENT">
                  {t.attendance.corrections.types.TIME_ADJUSTMENT}
                </option>
                <option value="BUSINESS_TRIP">
                  {t.attendance.corrections.types.BUSINESS_TRIP}
                </option>
              </Select>
            </div>
          </div>

          {corType !== 'BUSINESS_TRIP' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.attendance.corrections.requestedIn}
                </label>
                <Input
                  placeholder="08:00"
                  value={inLocal}
                  onChange={(e) => setInLocal(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.attendance.corrections.requestedOut}
                </label>
                <Input
                  placeholder="17:00"
                  value={outLocal}
                  onChange={(e) => setOutLocal(e.target.value)}
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs sm:col-span-2">
                <input
                  type="checkbox"
                  checked={nextDayOut}
                  onChange={(e) => setNextDayOut(e.target.checked)}
                />
                <span>{t.attendance.corrections.nextDayOut}</span>
              </label>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.corrections.destination}
              </label>
              <Input
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                required
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.attendance.corrections.reason}
            </label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={reviewTarget !== null}
        onClose={() => setReviewTarget(null)}
        title={
          reviewTarget?.decision === 'approve'
            ? t.attendance.corrections.approve
            : t.attendance.corrections.reject
        }
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleReviewSubmit(e)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.attendance.corrections.reviewNote}
            </label>
            <Input value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setReviewTarget(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {reviewTarget?.decision === 'approve'
                ? t.attendance.corrections.approve
                : t.attendance.corrections.reject}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

export default function AttendanceCorrectionsPage() {
  return (
    <AppShell requiredPermission="attendance:record:view">
      <CorrectionsInner />
    </AppShell>
  );
}

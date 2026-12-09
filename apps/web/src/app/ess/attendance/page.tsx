'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getTodayVientianeDateStr } from '@moffice/config';
import type { AttendanceCorrectionTypeDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { Clock, LogIn, LogOut, Send } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, attendanceApi, essApi } from '@/lib/api';

const CORRECTION_TYPES: AttendanceCorrectionTypeDto[] = [
  'MISSING_CHECK_IN',
  'MISSING_CHECK_OUT',
  'MISSING_BOTH',
  'TIME_ADJUSTMENT',
  'BUSINESS_TRIP',
];

export default function EssAttendancePage() {
  const { t, user, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const dashQuery = useQuery({
    queryKey: ['ess-attendance-dash'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 31 }),
  });

  const correctionsQuery = useQuery({
    queryKey: ['ess-own-corrections'],
    queryFn: () => attendanceApi.corrections(),
    enabled: hasPermission('attendance:record:view'),
  });

  const [attendanceDate, setAttendanceDate] = React.useState(todayLocal);
  const [correctionType, setCorrectionType] =
    React.useState<AttendanceCorrectionTypeDto>('MISSING_CHECK_OUT');
  const [requestedCheckInLocal, setRequestedCheckInLocal] = React.useState('08:00');
  const [requestedCheckOutLocal, setRequestedCheckOutLocal] = React.useState('17:00');
  const [reason, setReason] = React.useState('');
  const [attachmentFileId, setAttachmentFileId] = React.useState<string | null>(null);

  const [busy, setBusy] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ess-attendance-dash'] }),
      queryClient.invalidateQueries({ queryKey: ['ess-own-corrections'] }),
      queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
    ]);
  };

  const handlePunch = async (punchType: 'CHECK_IN' | 'CHECK_OUT') => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await attendanceApi.recordPunch({ punchType });
      setNotice(t.ess.messages.punchRecorded);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await attendanceApi.createCorrection({
        attendanceDate,
        correctionType,
        ...(correctionType === 'MISSING_CHECK_IN' ||
        correctionType === 'MISSING_BOTH' ||
        correctionType === 'TIME_ADJUSTMENT'
          ? { requestedCheckInLocal }
          : {}),
        ...(correctionType === 'MISSING_CHECK_OUT' ||
        correctionType === 'MISSING_BOTH' ||
        correctionType === 'TIME_ADJUSTMENT'
          ? { requestedCheckOutLocal }
          : {}),
        reason: reason.trim(),
        attachmentFileId,
      });
      setReason('');
      setAttachmentFileId(null);
      setNotice(t.approvals.actionTypes.SUBMITTED);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelCorrection = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await attendanceApi.cancelCorrection(id);
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const payload = dashQuery.data?.data;

  return (
    <EssWorkspaceShell>
      {errorMsg ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          {errorMsg}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
          {notice}
        </div>
      ) : null}

      {dashQuery.isLoading || !payload ? (
        <SkeletonLoader className="h-64 w-full" />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Today's Check-In / Check-Out & Monthly Summary */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-sm font-semibold">
                <span className="flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                  {t.ess.dashboard.todayAttendanceTitle}
                </span>
                {payload.todayAttendance.status ? (
                  <StatusBadge
                    status={payload.todayAttendance.status}
                    label={t.attendance.statuses[payload.todayAttendance.status]}
                  />
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">{t.ess.dashboard.firstCheckIn}</div>
                  <div className="mt-1 font-mono text-lg font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                    {payload.todayAttendance.firstInLocal ?? '--:--'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-slate-500">{t.ess.dashboard.lastCheckOut}</div>
                  <div className="mt-1 font-mono text-lg font-bold">
                    {payload.todayAttendance.lastOutLocal ?? '--:--'}
                  </div>
                </div>
              </div>

              {hasPermission('attendance:record:view') && user?.employeeId ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Button
                    disabled={busy}
                    className="min-h-[44px]"
                    onClick={() => void handlePunch('CHECK_IN')}
                  >
                    <LogIn className="mr-1.5 h-4 w-4" />
                    {t.ess.actions.quickCheckIn}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    className="min-h-[44px]"
                    onClick={() => void handlePunch('CHECK_OUT')}
                  >
                    <LogOut className="mr-1.5 h-4 w-4" />
                    {t.ess.actions.quickCheckOut}
                  </Button>
                </div>
              ) : null}

              <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-900/50">
                <div>
                  <div className="text-[11px] text-slate-500">{t.ess.kpis.presentMonth}</div>
                  <div className="font-mono text-sm font-bold text-emerald-600">
                    {payload.monthlyAttendance.presentDays}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t.ess.kpis.lateMonth}</div>
                  <div className="font-mono text-sm font-bold text-amber-600">
                    {payload.monthlyAttendance.lateDays}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t.ess.kpis.attendanceRate}</div>
                  <div className="font-mono text-sm font-bold">
                    {payload.monthlyAttendance.attendanceRatePct}%
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Mobile-First Attendance Correction / Business Trip Request Form */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.ess.actions.requestCorrection}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleSubmitCorrection(e)} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold">{t.attendance.columns.date}</label>
                    <Input
                      type="date"
                      required
                      value={attendanceDate}
                      onChange={(e) => setAttendanceDate(e.target.value)}
                      className="min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">
                      {t.attendance.corrections.correctionType}
                    </label>
                    <Select
                      value={correctionType}
                      onChange={(e) =>
                        setCorrectionType(e.target.value as AttendanceCorrectionTypeDto)
                      }
                      className="min-h-[44px]"
                    >
                      {CORRECTION_TYPES.map((ct) => (
                        <option key={ct} value={ct}>
                          {t.attendance.corrections.types[ct]}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                {correctionType !== 'BUSINESS_TRIP' ? (
                  <div className="grid grid-cols-2 gap-3">
                    {correctionType !== 'MISSING_CHECK_OUT' ? (
                      <div>
                        <label className="mb-1 block font-semibold">
                          {t.attendance.corrections.requestedIn}
                        </label>
                        <Input
                          type="time"
                          value={requestedCheckInLocal}
                          onChange={(e) => setRequestedCheckInLocal(e.target.value)}
                          className="min-h-[44px]"
                        />
                      </div>
                    ) : null}
                    {correctionType !== 'MISSING_CHECK_IN' ? (
                      <div>
                        <label className="mb-1 block font-semibold">
                          {t.attendance.corrections.requestedOut}
                        </label>
                        <Input
                          type="time"
                          value={requestedCheckOutLocal}
                          onChange={(e) => setRequestedCheckOutLocal(e.target.value)}
                          className="min-h-[44px]"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div>
                  <label className="mb-1 block font-semibold">
                    {t.attendance.corrections.reason} *
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <FileUploader
                  moduleCode="M03"
                  onUploaded={(file) => setAttachmentFileId(file.id)}
                />

                <Button
                  type="submit"
                  disabled={busy || !hasPermission('attendance:correction:create')}
                  className="w-full min-h-[44px]"
                >
                  <Send className="mr-1.5 h-4 w-4" />
                  {t.attendance.corrections.submitButton}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Own Corrections History */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">{t.attendance.navCorrections}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {(correctionsQuery.data?.data ?? []).length === 0 ? (
                <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-6" />
              ) : (
                (correctionsQuery.data?.data ?? []).map((cor) => (
                  <div
                    key={cor.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold">{cor.attendanceDate}</span>
                        <Badge tone="neutral">
                          {t.attendance.corrections.types[cor.correctionType]}
                        </Badge>
                        <StatusBadge
                          status={cor.status}
                          label={t.attendance.corrections.statuses[cor.status]}
                        />
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{cor.reason}</p>
                    </div>
                    {cor.status === 'PENDING' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleCancelCorrection(cor.id)}
                      >
                        {t.ess.actions.cancelRequest}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </EssWorkspaceShell>
  );
}

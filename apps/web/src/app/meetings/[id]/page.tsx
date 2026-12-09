'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import type { MeetingRecurrenceScopeDto, TaskPriorityDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  FormDialog,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  ListChecks,
  MapPin,
  Pencil,
  Plus,
  Repeat,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { MeetingBookingDialog } from '@/components/meetings/meeting-booking-dialog';
import { ApiClientError, meetingsApi, resolveStorageUrl } from '@/lib/api';

function MeetingDetailInner() {
  const params = useParams<{ id: string }>();
  const bookingId = params.id;
  const { locale, t } = useAppContext();
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: ['meeting-detail', bookingId],
    queryFn: () => meetingsApi.getDetail(bookingId),
    enabled: Boolean(bookingId),
  });

  const directoryQuery = useQuery({
    queryKey: ['meetings-directory-options'],
    queryFn: () => meetingsApi.dashboard({ page: 1, pageSize: 1 }),
  });

  const detail = detailQuery.data?.data;
  const pickerData = directoryQuery.data?.data;

  const [editOpen, setEditOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelScope, setCancelScope] = React.useState<MeetingRecurrenceScopeDto>('THIS_ONLY');
  const [cancelReason, setCancelReason] = React.useState('');

  const [rsvpNote, setRsvpNote] = React.useState('');
  const [attendanceDraft, setAttendanceDraft] = React.useState<Record<string, boolean>>({});
  const [summaryLo, setSummaryLo] = React.useState('');
  const [summaryEn, setSummaryEn] = React.useState('');
  const [decisionsText, setDecisionsText] = React.useState('');

  const [actionTitleLo, setActionTitleLo] = React.useState('');
  const [actionTitleEn, setActionTitleEn] = React.useState('');
  const [actionAssigneeId, setActionAssigneeId] = React.useState('');
  const [actionDueDate, setActionDueDate] = React.useState('');
  const [actionPriority, setActionPriority] = React.useState<TaskPriorityDto>('MEDIUM');
  const [createLinkedTask, setCreateLinkedTask] = React.useState(true);
  const [attachmentLabel, setAttachmentLabel] = React.useState('');

  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!detail) return;
    setSummaryLo(detail.minutes?.summaryLo ?? '');
    setSummaryEn(detail.minutes?.summaryEn ?? '');
    setDecisionsText((detail.minutes?.decisions ?? []).join('\n'));
    const nextAttendance: Record<string, boolean> = {};
    for (const att of detail.attendees) {
      nextAttendance[att.employeeId] = Boolean(att.attended);
    }
    setAttendanceDraft(nextAttendance);
  }, [detail]);

  const refreshDetail = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['meeting-detail', bookingId] }),
      queryClient.invalidateQueries({ queryKey: ['meetings-dashboard'] }),
    ]);
  };

  const handleCancelBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await meetingsApi.cancelBooking(detail.id, {
        scope: cancelScope,
        reason: cancelReason.trim(),
      });
      setCancelOpen(false);
      setNotice(t.meetings.messages.bookingCancelled);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleRsvp = async (rsvpStatus: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') => {
    if (!detail) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await meetingsApi.respondRsvp(detail.id, {
        rsvpStatus,
        rsvpNote: rsvpNote.trim() || null,
      });
      setNotice(t.meetings.messages.rsvpSaved);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAttendance = async () => {
    if (!detail || detail.attendees.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await meetingsApi.markAttendance(detail.id, {
        attendances: detail.attendees.map((a) => ({
          employeeId: a.employeeId,
          attended: Boolean(attendanceDraft[a.employeeId]),
        })),
      });
      setNotice(t.meetings.messages.bookingUpdated);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMinutes = async (publish: boolean) => {
    if (!detail) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const decisions = decisionsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      await meetingsApi.upsertMinutes(detail.id, {
        summaryLo: summaryLo.trim() || null,
        summaryEn: summaryEn.trim() || null,
        decisions,
        publish,
      });
      setNotice(t.meetings.messages.minutesSaved);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleAddActionItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await meetingsApi.addActionItem(detail.id, {
        titleLo: actionTitleLo.trim(),
        titleEn: actionTitleEn.trim(),
        assigneeEmployeeId: actionAssigneeId || null,
        dueDate: actionDueDate || null,
        priority: actionPriority,
        createLinkedTask,
      });
      setActionTitleLo('');
      setActionTitleEn('');
      setActionAssigneeId('');
      setActionDueDate('');
      setNotice(t.meetings.messages.actionItemCreated);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadAttachment = async (attachmentId: string) => {
    if (!detail) return;
    setErrorMsg(null);
    try {
      const res = await meetingsApi.downloadAttachment(detail.id, attachmentId);
      const url = resolveStorageUrl(res.data.url);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  if (detailQuery.isLoading) {
    return <SkeletonLoader className="h-64 w-full" />;
  }

  if (detailQuery.error || !detail) {
    return (
      <ErrorState
        title={t.app.retry}
        description={
          detailQuery.error instanceof ApiClientError ? detailQuery.error.message : t.app.retry
        }
        onRetry={() => void detailQuery.refetch()}
        retryLabel={t.app.retry}
      />
    );
  }

  const isClosed = detail.status === 'CANCELLED' || detail.status === 'REJECTED';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/meetings"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.meetings.backToDashboard}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {detail.canEdit && !isClosed ? (
            <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              {t.meetings.actions.editBooking}
            </Button>
          ) : null}
          {detail.canCancel && !isClosed ? (
            <Button size="sm" variant="danger" onClick={() => setCancelOpen(true)}>
              <XCircle className="mr-1.5 h-3.5 w-3.5" />
              {t.meetings.actions.cancelBooking}
            </Button>
          ) : null}
        </div>
      </div>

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

      {/* Meeting Overview Header Card */}
      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                  {detail.bookingCode}
                </span>
                <StatusBadge status={detail.status} label={t.meetings.statuses[detail.status]} />
                <Badge tone="neutral">{t.meetings.modes[detail.meetingMode]}</Badge>
                {detail.seriesId ? (
                  <Badge tone="info">
                    <Repeat className="mr-1 inline h-3 w-3" />
                    {detail.seriesCode}
                  </Badge>
                ) : null}
                {detail.isExceptionOverride ? (
                  <Badge tone="warning">{t.meetings.fields.exceptionBadge}</Badge>
                ) : null}
              </div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {locale === 'lo' ? detail.titleLo : detail.titleEn}
              </h1>
              <p className="text-xs text-slate-500">
                {detail.departmentCode} ·{' '}
                {locale === 'lo' ? detail.departmentNameLo : detail.departmentNameEn}
              </p>
            </div>

            {detail.videoLink ? (
              <a
                href={detail.videoLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0057B8] px-3 py-2 text-xs font-semibold text-white hover:bg-[#004494]"
              >
                <Video className="h-3.5 w-3.5" />
                <span>{t.meetings.fields.videoLink}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <CalendarClock className="mt-0.5 h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {detail.occurrenceDateLocal} · {detail.startTimeLocal}–{detail.endTimeLocal} (ICT)
                </div>
                <div className="text-[11px] text-slate-500">
                  {formatVientianeTimestamp(detail.startAtUtc, locale)}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <MapPin className="mt-0.5 h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {detail.roomCode} — {locale === 'lo' ? detail.roomNameLo : detail.roomNameEn}
                </div>
                <div className="text-[11px] text-slate-500">
                  {locale === 'lo' ? detail.roomLocationLo : detail.roomLocationEn}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <Users className="mt-0.5 h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {detail.attendeeCount} / {detail.roomCapacity}{' '}
                  {locale === 'lo' ? 'ບ່ອນນັ່ງ' : 'seats'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {locale === 'lo' ? detail.organizerNameLo : detail.organizerNameEn}
                </div>
              </div>
            </div>
          </div>

          {detail.cancellationReason ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              <span className="font-semibold">{t.meetings.fields.cancellationReason}:</span>{' '}
              {detail.cancellationReason}
            </div>
          ) : null}

          {detail.seriesOccurrences.length > 1 ? (
            <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.meetings.fields.seriesOccurrenceBadge} ({detail.seriesOccurrences.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {detail.seriesOccurrences.map((occ) => (
                  <Link
                    key={occ.bookingId}
                    href={`/meetings/${occ.bookingId}`}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                      occ.bookingId === detail.id
                        ? 'border-[#0057B8] bg-[#0057B8] text-white dark:border-[#0EA5E9] dark:bg-[#0EA5E9] dark:text-slate-950'
                        : occ.status === 'CANCELLED'
                          ? 'border-slate-200 text-slate-400 line-through dark:border-slate-800'
                          : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900'
                    }`}
                  >
                    #{occ.occurrenceIndex} · {occ.occurrenceDateLocal} {occ.startTimeLocal}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {/* Personal RSVP Bar */}
          {detail.canRespondRsvp && !isClosed ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.meetings.rsvpStatuses[detail.myRsvpStatus ?? 'PENDING']}
                </span>
                <Input
                  value={rsvpNote}
                  onChange={(e) => setRsvpNote(e.target.value)}
                  placeholder={t.meetings.fields.rsvpNote}
                  className="w-56"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  variant={detail.myRsvpStatus === 'ACCEPTED' ? 'primary' : 'outline'}
                  onClick={() => void handleRsvp('ACCEPTED')}
                >
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                  {t.meetings.actions.acceptInvite}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  variant={detail.myRsvpStatus === 'TENTATIVE' ? 'primary' : 'outline'}
                  onClick={() => void handleRsvp('TENTATIVE')}
                >
                  {t.meetings.actions.tentativeInvite}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  variant={detail.myRsvpStatus === 'DECLINED' ? 'danger' : 'outline'}
                  onClick={() => void handleRsvp('DECLINED')}
                >
                  {t.meetings.actions.declineInvite}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Left 2 Columns: Agenda, Minutes Editor, Action Items */}
        <div className="space-y-4 lg:col-span-2">
          {/* Agenda */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.meetings.fields.agendaItems} ({detail.agendaItems.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {detail.agendaItems.length > 0 ? (
                <div className="space-y-2">
                  {detail.agendaItems.map((ag) => (
                    <div
                      key={ag.sortOrder}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                    >
                      <div>
                        <span className="mr-2 font-mono font-bold text-slate-400">
                          {ag.sortOrder}.
                        </span>
                        <span className="font-semibold">
                          {locale === 'lo' ? ag.titleLo : ag.titleEn}
                        </span>
                      </div>
                      <Badge tone="neutral">{ag.durationMinutes} min</Badge>
                    </div>
                  ))}
                </div>
              ) : null}
              {detail.agendaMarkdown ? (
                <pre className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-sans text-xs text-slate-700 dark:bg-slate-900/60 dark:text-slate-300">
                  {detail.agendaMarkdown}
                </pre>
              ) : null}
              {detail.agendaItems.length === 0 && !detail.agendaMarkdown ? (
                <EmptyState title={t.components.states.emptyTitle} className="py-4" />
              ) : null}
            </CardContent>
          </Card>

          {/* Bilingual Meeting Minutes Editor */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <FileText className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                <span>{t.meetings.detailTitle}</span>
              </CardTitle>
              <Badge tone={detail.minutes?.status === 'PUBLISHED' ? 'success' : 'neutral'}>
                {t.meetings.minutesStatuses[detail.minutes?.status ?? 'DRAFT']}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-300">
                    {t.meetings.fields.minutesSummaryLo}
                  </label>
                  <textarea
                    rows={4}
                    disabled={!detail.canEdit}
                    value={summaryLo}
                    onChange={(e) => setSummaryLo(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none disabled:opacity-70 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-300">
                    {t.meetings.fields.minutesSummaryEn}
                  </label>
                  <textarea
                    rows={4}
                    disabled={!detail.canEdit}
                    value={summaryEn}
                    onChange={(e) => setSummaryEn(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none disabled:opacity-70 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-slate-300">
                  {t.meetings.fields.decisions}
                </label>
                <textarea
                  rows={3}
                  disabled={!detail.canEdit}
                  value={decisionsText}
                  onChange={(e) => setDecisionsText(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none disabled:opacity-70 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              {detail.canEdit ? (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleSaveMinutes(false)}
                  >
                    {t.meetings.actions.saveDraftMinutes}
                  </Button>
                  {detail.canPublishMinutes ? (
                    <Button size="sm" disabled={busy} onClick={() => void handleSaveMinutes(true)}>
                      {t.meetings.actions.publishMinutes}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Action Items -> Automatic Linked M06 Tasks */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <ListChecks className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
                <span>
                  {t.meetings.tabs.actionItems} ({detail.actionItems.length})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {detail.actionItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {locale === 'lo' ? item.titleLo : item.titleEn}
                    </div>
                    <div className="text-slate-500">
                      {item.assigneeNameEn
                        ? locale === 'lo'
                          ? item.assigneeNameLo
                          : item.assigneeNameEn
                        : '-'}
                      {item.dueDate ? ` · ${item.dueDate}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={item.isCompleted ? 'success' : 'warning'}>{item.priority}</Badge>
                    {item.linkedTaskCode && item.linkedTaskId ? (
                      <Link
                        href={`/tasks?taskId=${item.linkedTaskId}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#0057B8]/40 bg-[#0057B8]/10 px-2.5 py-1 font-mono text-[11px] font-bold text-[#0057B8] hover:bg-[#0057B8]/15 dark:border-[#0EA5E9]/40 dark:bg-[#0EA5E9]/15 dark:text-[#0EA5E9]"
                      >
                        <span>
                          {item.linkedTaskCode} ({item.linkedTaskProgressPct ?? 0}%)
                        </span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    ) : null}
                  </div>
                </div>
              ))}

              {detail.canCreateActionItems ? (
                <form
                  onSubmit={(e) => void handleAddActionItem(e)}
                  className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/40"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      required
                      placeholder={`${t.meetings.fields.actionItemTitleLo} *`}
                      value={actionTitleLo}
                      onChange={(e) => setActionTitleLo(e.target.value)}
                    />
                    <Input
                      required
                      placeholder={`${t.meetings.fields.actionItemTitleEn} *`}
                      value={actionTitleEn}
                      onChange={(e) => setActionTitleEn(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Select
                      value={actionAssigneeId}
                      onChange={(e) => setActionAssigneeId(e.target.value)}
                    >
                      <option value="">{t.meetings.fields.actionItemAssignee}</option>
                      {(pickerData?.employeesForPicker ?? []).map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.employeeCode} — {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                        </option>
                      ))}
                    </Select>
                    <Input
                      type="date"
                      value={actionDueDate}
                      onChange={(e) => setActionDueDate(e.target.value)}
                    />
                    <Select
                      value={actionPriority}
                      onChange={(e) => setActionPriority(e.target.value as TaskPriorityDto)}
                    >
                      <option value="LOW">{t.tasks.priorities.LOW}</option>
                      <option value="MEDIUM">{t.tasks.priorities.MEDIUM}</option>
                      <option value="HIGH">{t.tasks.priorities.HIGH}</option>
                      <option value="URGENT">{t.tasks.priorities.URGENT}</option>
                    </Select>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={createLinkedTask}
                        onChange={(e) => setCreateLinkedTask(e.target.checked)}
                        className="h-4 w-4 rounded"
                      />
                      <span>{t.meetings.fields.createLinkedTask}</span>
                    </label>
                    <Button type="submit" size="sm" disabled={busy}>
                      <Plus className="mr-1 h-3.5 w-3.5" />
                      {t.meetings.actions.addActionItem}
                    </Button>
                  </div>
                </form>
              ) : null}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Attendees Check-In & Private Storage Attachments */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.meetings.fields.attendees} ({detail.attendees.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {detail.attendees.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {att.employeeCode} — {locale === 'lo' ? att.fullNameLo : att.fullNameEn}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      <Badge tone="neutral">{t.meetings.attendeeRoles[att.role]}</Badge>
                      <Badge
                        tone={
                          att.rsvpStatus === 'ACCEPTED'
                            ? 'success'
                            : att.rsvpStatus === 'DECLINED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {t.meetings.rsvpStatuses[att.rsvpStatus]}
                      </Badge>
                    </div>
                  </div>
                  {detail.canEdit ? (
                    <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={Boolean(attendanceDraft[att.employeeId])}
                        onChange={(e) =>
                          setAttendanceDraft((prev) => ({
                            ...prev,
                            [att.employeeId]: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 rounded"
                      />
                      <span>{t.meetings.fields.attended}</span>
                    </label>
                  ) : null}
                </div>
              ))}
              {detail.canEdit && detail.attendees.length > 0 ? (
                <div className="flex justify-end pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleSaveAttendance()}
                  >
                    {t.meetings.actions.saveAttendance}
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.tasks.fields.attachments} ({detail.attachments.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {detail.attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{att.label}</div>
                    <div className="truncate text-[11px] text-slate-500">{att.originalName}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDownloadAttachment(att.id)}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              {detail.canEdit ? (
                <div className="space-y-2">
                  <Input
                    value={attachmentLabel}
                    onChange={(e) => setAttachmentLabel(e.target.value)}
                    placeholder={t.meetings.fields.attachmentLabel}
                  />
                  <FileUploader
                    moduleCode="M10"
                    onUploaded={(file) => {
                      void meetingsApi
                        .addAttachment(detail.id, {
                          fileObjectId: file.id,
                          label: attachmentLabel.trim() || file.originalName,
                        })
                        .then(() => {
                          setAttachmentLabel('');
                          return refreshDetail();
                        })
                        .catch((err) => {
                          setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
                        });
                    }}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Edit / Reschedule Dialog */}
      <MeetingBookingDialog
        open={editOpen}
        rooms={pickerData?.rooms ?? []}
        departments={pickerData?.departments ?? []}
        employees={pickerData?.employeesForPicker ?? []}
        existingMeeting={detail}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setNotice(t.meetings.messages.bookingUpdated);
          void refreshDetail();
        }}
      />

      {/* Cancel Booking Dialog */}
      <FormDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t.meetings.actions.cancelBooking}
        closeLabel={t.app.close}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCancelBooking(e)} className="space-y-4">
          {detail.seriesId ? (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.meetings.fields.editScope}
              </label>
              <Select
                value={cancelScope}
                onChange={(e) => setCancelScope(e.target.value as MeetingRecurrenceScopeDto)}
              >
                <option value="THIS_ONLY">{t.meetings.recurrenceScopes.THIS_ONLY}</option>
                <option value="THIS_AND_FOLLOWING">
                  {t.meetings.recurrenceScopes.THIS_AND_FOLLOWING}
                </option>
                <option value="ALL">{t.meetings.recurrenceScopes.ALL}</option>
              </Select>
            </div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.cancellationReason} *
            </label>
            <textarea
              required
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="danger" disabled={busy}>
              {t.meetings.actions.cancelBooking}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

export default function MeetingDetailPage() {
  return (
    <AppShell requiredPermission="meetings:room:view">
      <MeetingDetailInner />
    </AppShell>
  );
}

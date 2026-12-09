'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  DepartmentDto,
  Locale,
  ReportFormatDto,
  ReportJobRowDto,
  ReportScheduleDto,
  ReportScheduleFrequencyDto,
  ReportTemplateDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FormDialog,
  Input,
  Select,
  StatusBadge,
} from '@moffice/ui';
import { CalendarClock, Download, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';

export function ReportJobsPanel({
  jobs,
  onDownload,
  onRetry,
  canExport,
  locale,
  t,
}: {
  jobs: ReportJobRowDto[];
  onDownload: (job: ReportJobRowDto) => void;
  onRetry: (job: ReportJobRowDto) => void;
  canExport: boolean;
  locale: Locale;
  t: Dictionary;
}) {
  if (jobs.length === 0) {
    return (
      <Card>
        <CardContent className="py-10">
          <EmptyState title={t.reports.notices.noJobs} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="overflow-x-auto pt-5">
        <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
          <thead className="bg-slate-50 dark:bg-slate-900">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.jobCode}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.template}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.format}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.mode}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.rowCount}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.status}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.requestedBy}</th>
              <th className="px-3 py-2 text-left font-semibold">{t.reports.columns.createdAt}</th>
              <th className="px-3 py-2 text-right font-semibold">{t.app.actions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {jobs.map((job) => (
              <tr key={job.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                <td className="px-3 py-2 font-mono font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                  {job.jobCode}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <Badge tone="neutral">{job.moduleCode}</Badge>
                    <span className="font-medium">
                      {locale === 'lo' ? job.templateNameLo : job.templateNameEn}
                    </span>
                  </div>
                  {job.errorMessage ? (
                    <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">
                      {job.errorMessage}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2 font-mono">{job.format}</td>
                <td className="px-3 py-2">
                  <Badge tone="neutral">{job.isBackground ? 'BullMQ' : 'SYNC'}</Badge>
                </td>
                <td className="px-3 py-2 font-mono">{job.totalRows}</td>
                <td className="px-3 py-2">
                  <StatusBadge status={job.status} label={t.reports.statuses[job.status]} />
                </td>
                <td className="px-3 py-2">
                  {locale === 'lo' ? job.requestedByNameLo : job.requestedByNameEn}
                </td>
                <td className="px-3 py-2 font-mono">
                  {formatVientianeTimestamp(job.createdAtUtc, locale)}
                </td>
                <td className="px-3 py-2 text-right">
                  {job.canDownload && canExport ? (
                    <Button size="sm" variant="outline" onClick={() => onDownload(job)}>
                      <Download className="mr-1 h-3.5 w-3.5" />
                      {t.reports.controls.downloadResult}
                    </Button>
                  ) : job.status === 'FAILED' && canExport ? (
                    <Button size="sm" variant="outline" onClick={() => onRetry(job)}>
                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                      {t.reports.controls.retryJob}
                    </Button>
                  ) : (
                    <span className="text-slate-400">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function ReportSchedulesPanel({
  schedules,
  templates,
  departments,
  recipientCandidates,
  canSchedule,
  onCreateSchedule,
  onToggleActive,
  onRunNow,
  onDelete,
  locale,
  t,
}: {
  schedules: ReportScheduleDto[];
  templates: ReportTemplateDto[];
  departments: DepartmentDto[];
  recipientCandidates: Array<{
    userId: string;
    username: string;
    displayNameLo: string;
    displayNameEn: string;
    departmentCode: string | null;
  }>;
  canSchedule: boolean;
  onCreateSchedule: (body: {
    templateCode: string;
    titleLo: string;
    titleEn: string;
    frequency: ReportScheduleFrequencyDto;
    dayOfWeek?: number | null;
    dayOfMonth?: number | null;
    timeLocal: string;
    format: ReportFormatDto;
    locale: 'lo' | 'en';
    departmentId?: string | null;
    recipientUserIds: string[];
  }) => Promise<void>;
  onToggleActive: (s: ReportScheduleDto) => Promise<void>;
  onRunNow: (s: ReportScheduleDto) => Promise<void>;
  onDelete: (s: ReportScheduleDto) => Promise<void>;
  locale: Locale;
  t: Dictionary;
}) {
  const authorizedTemplates = templates.filter((tp) => tp.authorized);
  const [open, setOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  const [tplCode, setTplCode] = React.useState(authorizedTemplates[0]?.code ?? '');
  const [titleLo, setTitleLo] = React.useState('');
  const [titleEn, setTitleEn] = React.useState('');
  const [frequency, setFrequency] = React.useState<ReportScheduleFrequencyDto>('DAILY');
  const [dayOfWeek, setDayOfWeek] = React.useState(1);
  const [dayOfMonth, setDayOfMonth] = React.useState(1);
  const [timeLocal, setTimeLocal] = React.useState('08:00');
  const [format, setFormat] = React.useState<ReportFormatDto>('XLSX');
  const [repLocale, setRepLocale] = React.useState<'lo' | 'en'>(locale);
  const [deptId, setDeptId] = React.useState('');
  const [selectedRecipients, setSelectedRecipients] = React.useState<string[]>(
    recipientCandidates[0] ? [recipientCandidates[0].userId] : [],
  );

  React.useEffect(() => {
    if (!tplCode && authorizedTemplates[0]) {
      setTplCode(authorizedTemplates[0].code);
    }
  }, [authorizedTemplates, tplCode]);

  const toggleRecipient = (userId: string) => {
    setSelectedRecipients((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplCode || selectedRecipients.length === 0) return;
    setSubmitting(true);
    try {
      await onCreateSchedule({
        templateCode: tplCode,
        titleLo: titleLo.trim(),
        titleEn: titleEn.trim(),
        frequency,
        dayOfWeek: frequency === 'WEEKLY' ? dayOfWeek : null,
        dayOfMonth: frequency === 'MONTHLY' ? dayOfMonth : null,
        timeLocal,
        format,
        locale: repLocale,
        departmentId: deptId || null,
        recipientUserIds: selectedRecipients,
      });
      setOpen(false);
      setTitleLo('');
      setTitleEn('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
            {t.reports.tabs.schedules}
          </CardTitle>
          {canSchedule ? (
            <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.reports.controls.newSchedule}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {schedules.length === 0 ? (
            <EmptyState title={t.reports.notices.noSchedules} className="py-8" />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-900">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.scheduleCode}
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.template}
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.frequency}
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.format}
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.nextRun}
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      {t.reports.columns.recipients}
                    </th>
                    <th className="px-3 py-2 text-right font-semibold">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {schedules.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2 font-mono font-semibold">{s.scheduleCode}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{locale === 'lo' ? s.titleLo : s.titleEn}</div>
                        <div className="text-[11px] text-slate-500">
                          {locale === 'lo' ? s.templateNameLo : s.templateNameEn}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={s.isActive ? 'success' : 'neutral'}>
                          {t.reports.frequencies[s.frequency]} · {s.timeLocal} ICT
                        </Badge>
                      </td>
                      <td className="px-3 py-2 font-mono">{s.format}</td>
                      <td className="px-3 py-2 font-mono">
                        {s.nextRunAtUtc ? formatVientianeTimestamp(s.nextRunAtUtc, locale) : '-'}
                      </td>
                      <td className="px-3 py-2 font-mono">{s.recipientUserIds.length}</td>
                      <td className="px-3 py-2 text-right">
                        {canSchedule ? (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="outline" onClick={() => void onRunNow(s)}>
                              <Play className="mr-1 h-3 w-3" />
                              {t.reports.controls.runNow}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void onToggleActive(s)}
                            >
                              {s.isActive
                                ? t.reports.scheduleForm.pauseSchedule
                                : t.reports.scheduleForm.toggleActive}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600"
                              onClick={() => void onDelete(s)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t.reports.scheduleForm.modalTitle}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">{t.reports.columns.template}</label>
            <Select value={tplCode} onChange={(e) => setTplCode(e.target.value)} required>
              {authorizedTemplates.map((tp) => (
                <option key={tp.code} value={tp.code}>
                  {tp.moduleCode} · {locale === 'lo' ? tp.nameLo : tp.nameEn}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">
                {t.reports.scheduleForm.titleLoLabel}
              </label>
              <Input value={titleLo} onChange={(e) => setTitleLo(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.reports.scheduleForm.titleEnLabel}
              </label>
              <Input value={titleEn} onChange={(e) => setTitleEn(e.target.value)} required />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">
                {t.reports.scheduleForm.frequencyLabel}
              </label>
              <Select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as ReportScheduleFrequencyDto)}
              >
                <option value="DAILY">{t.reports.frequencies.DAILY}</option>
                <option value="WEEKLY">{t.reports.frequencies.WEEKLY}</option>
                <option value="MONTHLY">{t.reports.frequencies.MONTHLY}</option>
              </Select>
            </div>
            {frequency === 'WEEKLY' ? (
              <div>
                <label className="mb-1 block font-medium">
                  {t.reports.scheduleForm.dayOfWeekLabel}
                </label>
                <Input
                  type="number"
                  min={0}
                  max={6}
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(Number(e.target.value))}
                />
              </div>
            ) : null}
            {frequency === 'MONTHLY' ? (
              <div>
                <label className="mb-1 block font-medium">
                  {t.reports.scheduleForm.dayOfMonthLabel}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={28}
                  value={dayOfMonth}
                  onChange={(e) => setDayOfMonth(Number(e.target.value))}
                />
              </div>
            ) : null}
            <div>
              <label className="mb-1 block font-medium">
                {t.reports.scheduleForm.timeLocalLabel}
              </label>
              <Input
                value={timeLocal}
                onChange={(e) => setTimeLocal(e.target.value)}
                pattern="^([01]\d|2[0-3]):[0-5]\d$"
                required
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">{t.reports.scheduleForm.formatLabel}</label>
              <Select value={format} onChange={(e) => setFormat(e.target.value as ReportFormatDto)}>
                <option value="XLSX">XLSX</option>
                <option value="PDF">PDF</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t.reports.scheduleForm.localeLabel}</label>
              <Select
                value={repLocale}
                onChange={(e) => setRepLocale(e.target.value as 'lo' | 'en')}
              >
                <option value="lo">Lao (lo)</option>
                <option value="en">English (en)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t.app.allDepartments}</label>
              <Select value={deptId} onChange={(e) => setDeptId(e.target.value)}>
                <option value="">{t.app.allDepartments}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {t.reports.scheduleForm.recipientsLabel}
            </label>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
              {recipientCandidates.map((u) => (
                <label
                  key={u.userId}
                  className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 hover:bg-slate-50 dark:hover:bg-slate-900"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedRecipients.includes(u.userId)}
                      onChange={() => toggleRecipient(u.userId)}
                      className="accent-[#0057B8]"
                    />
                    <span className="font-mono">{u.username}</span>
                    <span>({locale === 'lo' ? u.displayNameLo : u.displayNameEn})</span>
                  </span>
                  {u.departmentCode ? <Badge tone="neutral">{u.departmentCode}</Badge> : null}
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={submitting || selectedRecipients.length === 0}
            >
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

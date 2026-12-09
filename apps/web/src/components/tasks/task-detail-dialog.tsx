'use client';

import * as React from 'react';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  FileObjectDto,
  TaskDependencyTypeDto,
  TaskDetailDto,
  TaskRowDto,
  TaskStatusConfigDto,
} from '@moffice/types';
import {
  AuditTimeline,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmationDialog,
  FormDialog,
  Input,
  Select,
  StatusBadge,
} from '@moffice/ui';
import {
  CheckSquare,
  Download,
  GitMerge,
  Link2,
  MessageSquare,
  Paperclip,
  Plus,
  Repeat,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { ApiClientError, resolveStorageUrl, tasksApi } from '@/lib/api';

const PRIORITY_TONE: Record<string, 'neutral' | 'info' | 'warning' | 'danger' | 'success'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  URGENT: 'danger',
};

export function TaskDetailDialog({
  taskDetail,
  statuses,
  allTasks,
  employees,
  onClose,
  onMoveStatus,
  onRefresh,
  onDeleted,
}: {
  taskDetail: TaskDetailDto | null;
  statuses: TaskStatusConfigDto[];
  allTasks: TaskRowDto[];
  employees: Array<{
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentCode: string;
  }>;
  onClose: () => void;
  onMoveStatus: (taskId: string, statusId: string) => Promise<void>;
  onRefresh: (taskId: string) => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const { locale, t, hasPermission } = useAppContext();

  const [tab, setTab] = React.useState<
    'overview' | 'subtasks' | 'dependencies' | 'collab' | 'activity'
  >('overview');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [progressDraft, setProgressDraft] = React.useState(0);
  const [subTitleLo, setSubTitleLo] = React.useState('');
  const [subTitleEn, setSubTitleEn] = React.useState('');
  const [depTargetId, setDepTargetId] = React.useState('');
  const [depType, setDepType] = React.useState<TaskDependencyTypeDto>('FINISH_TO_START');
  const [commentBody, setCommentBody] = React.useState('');
  const [attachLabel, setAttachLabel] = React.useState('');
  const [uploadedFile, setUploadedFile] = React.useState<FileObjectDto | null>(null);
  const [selectedAssignees, setSelectedAssignees] = React.useState<string[]>([]);
  const [leadEmployeeId, setLeadEmployeeId] = React.useState<string>('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = React.useState(false);

  React.useEffect(() => {
    if (taskDetail) {
      setProgressDraft(taskDetail.progressPct);
      setSelectedAssignees(taskDetail.assignees.map((a) => a.employeeId));
      setLeadEmployeeId(taskDetail.assignees.find((a) => a.isLead)?.employeeId ?? '');
      setErrorMsg(null);
      setUploadedFile(null);
      setAttachLabel('');
    }
  }, [taskDetail]);

  if (!taskDetail) return null;

  const runAction = async (fn: () => Promise<void>) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await fn();
      await onRefresh(taskDetail.id);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadAttachment = async (attachmentId: string) => {
    setErrorMsg(null);
    try {
      const res = await tasksApi.downloadAttachment(taskDetail.id, attachmentId);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const availablePredecessors = allTasks.filter(
    (tk) =>
      tk.id !== taskDetail.id && !taskDetail.dependencies.some((d) => d.dependsOnTaskId === tk.id),
  );

  return (
    <>
      <FormDialog
        open={Boolean(taskDetail)}
        onClose={onClose}
        closeLabel={t.app.close}
        maxWidthClass="max-w-4xl"
        title={`${taskDetail.taskCode} — ${locale === 'lo' ? taskDetail.titleLo : taskDetail.titleEn}`}
        description={`${taskDetail.departmentCode}${taskDetail.projectCode ? ` · ${taskDetail.projectCode}` : ''}`}
      >
        <div className="space-y-4">
          {errorMsg ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {errorMsg}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                status={taskDetail.statusCode}
                label={locale === 'lo' ? taskDetail.statusNameLo : taskDetail.statusNameEn}
              />
              <Badge tone={PRIORITY_TONE[taskDetail.priority] ?? 'neutral'}>
                {t.tasks.priorities[taskDetail.priority]}
              </Badge>
              {taskDetail.isOverdue ? <Badge tone="danger">{t.tasks.kpis.overdue}</Badge> : null}
              {taskDetail.recurrenceRule !== 'NONE' ? (
                <Badge tone="info">
                  <Repeat className="mr-1 inline h-3 w-3" />
                  {t.tasks.recurrenceRules[taskDetail.recurrenceRule]}
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {taskDetail.canCallerEdit ? (
                <Select
                  value={taskDetail.statusId}
                  disabled={busy}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    void runAction(async () => {
                      await onMoveStatus(taskDetail.id, nextId);
                    });
                  }}
                  className="w-44"
                  aria-label={t.tasks.actions.moveToColumn}
                >
                  {statuses
                    .filter((s) => s.isActive)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {locale === 'lo' ? s.nameLo : s.nameEn}
                      </option>
                    ))}
                </Select>
              ) : null}
              {taskDetail.canCallerDelete ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 dark:border-slate-800">
            {(
              [
                ['overview', t.tasks.fields.status],
                ['subtasks', `${t.tasks.fields.subtasks} (${taskDetail.subtasks.length})`],
                [
                  'dependencies',
                  `${t.tasks.fields.dependencies} (${taskDetail.dependencies.length})`,
                ],
                [
                  'collab',
                  `${t.tasks.fields.comments} (${taskDetail.comments.length}) / ${taskDetail.attachments.length}`,
                ],
                ['activity', `${t.tasks.fields.activities} (${taskDetail.activities.length})`],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={tab === key ? 'primary' : 'outline'}
                onClick={() => setTab(key)}
              >
                {label}
              </Button>
            ))}
          </div>

          {tab === 'overview' ? (
            <div className="space-y-4">
              {taskDetail.descriptionLo || taskDetail.descriptionEn ? (
                <p className="rounded-xl border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
                  {locale === 'lo'
                    ? (taskDetail.descriptionLo ?? taskDetail.descriptionEn)
                    : (taskDetail.descriptionEn ?? taskDetail.descriptionLo)}
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Card>
                  <CardContent className="space-y-2 pt-3 text-xs">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">
                      {t.tasks.fields.progress}: {progressDraft}%
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={progressDraft}
                        onChange={(e) => setProgressDraft(Number(e.target.value))}
                        disabled={!taskDetail.canCallerEdit || busy}
                        className="w-full accent-[#0057B8]"
                      />
                      {taskDetail.canCallerEdit ? (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await tasksApi.update(taskDetail.id, { progressPct: progressDraft });
                            })
                          }
                        >
                          {t.tasks.actions.saveProgress}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="space-y-1.5 pt-3 text-xs">
                    <div>
                      <span className="text-slate-500">{t.tasks.fields.startAt}: </span>
                      <span className="font-mono">
                        {formatVientianeTimestamp(taskDetail.startAtUtc, locale)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">{t.tasks.fields.dueAt}: </span>
                      <span className="font-mono">
                        {taskDetail.dueAtUtc
                          ? formatVientianeTimestamp(taskDetail.dueAtUtc, locale)
                          : '-'}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardContent className="space-y-3 pt-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Users className="h-3.5 w-3.5 text-[#0057B8]" />
                      {t.tasks.fields.assignees} ({taskDetail.assignees.length})
                    </div>
                    {hasPermission('tasks:item:assign') ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            await tasksApi.assign(
                              taskDetail.id,
                              selectedAssignees.map((empId) => ({
                                employeeId: empId,
                                isLead: empId === leadEmployeeId,
                              })),
                            );
                          })
                        }
                      >
                        {t.tasks.actions.assignTeam}
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {employees.map((emp) => {
                      const checked = selectedAssignees.includes(emp.id);
                      return (
                        <label
                          key={emp.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-800"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <input
                              type="checkbox"
                              disabled={!hasPermission('tasks:item:assign')}
                              checked={checked}
                              onChange={() =>
                                setSelectedAssignees((prev) =>
                                  prev.includes(emp.id)
                                    ? prev.filter((id) => id !== emp.id)
                                    : [...prev, emp.id],
                                )
                              }
                            />
                            <span className="truncate">
                              {emp.employeeCode} ·{' '}
                              {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                            </span>
                          </span>
                          {checked && hasPermission('tasks:item:assign') ? (
                            <input
                              type="radio"
                              name="task-lead-assignee"
                              title={t.tasks.fields.leadAssignee}
                              checked={leadEmployeeId === emp.id}
                              onChange={() => setLeadEmployeeId(emp.id)}
                            />
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {tab === 'subtasks' ? (
            <div className="space-y-3">
              {taskDetail.canCallerEdit ? (
                <form
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!subTitleLo.trim() || !subTitleEn.trim()) return;
                    void runAction(async () => {
                      await tasksApi.addSubtask(taskDetail.id, {
                        titleLo: subTitleLo.trim(),
                        titleEn: subTitleEn.trim(),
                      });
                      setSubTitleLo('');
                      setSubTitleEn('');
                    });
                  }}
                >
                  <Input
                    value={subTitleLo}
                    onChange={(e) => setSubTitleLo(e.target.value)}
                    placeholder={t.tasks.fields.titleLo}
                  />
                  <Input
                    value={subTitleEn}
                    onChange={(e) => setSubTitleEn(e.target.value)}
                    placeholder={t.tasks.fields.titleEn}
                  />
                  <Button type="submit" size="sm" disabled={busy}>
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    {t.tasks.actions.addSubtask}
                  </Button>
                </form>
              ) : null}

              <div className="space-y-1.5">
                {taskDetail.subtasks.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    disabled={!taskDetail.canCallerEdit || busy}
                    onClick={() =>
                      void runAction(async () => {
                        await tasksApi.toggleSubtask(taskDetail.id, sub.id, !sub.isCompleted);
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900/60"
                  >
                    <span className="flex items-center gap-2">
                      {sub.isCompleted ? (
                        <CheckSquare className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" />
                      )}
                      <span className={sub.isCompleted ? 'line-through text-slate-400' : ''}>
                        {locale === 'lo' ? sub.titleLo : sub.titleEn}
                      </span>
                    </span>
                    <StatusBadge
                      status={sub.isCompleted ? 'COMPLETED' : 'TODO'}
                      label={
                        sub.isCompleted ? t.tasks.categories.COMPLETED : t.tasks.categories.TODO
                      }
                    />
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {tab === 'dependencies' ? (
            <div className="space-y-3">
              {taskDetail.canCallerEdit ? (
                <form
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_200px_auto]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!depTargetId) return;
                    void runAction(async () => {
                      await tasksApi.addDependency(taskDetail.id, {
                        dependsOnTaskId: depTargetId,
                        dependencyType: depType,
                      });
                      setDepTargetId('');
                    });
                  }}
                >
                  <Select value={depTargetId} onChange={(e) => setDepTargetId(e.target.value)}>
                    <option value="">{t.tasks.actions.addDependency}</option>
                    {availablePredecessors.map((tk) => (
                      <option key={tk.id} value={tk.id}>
                        {tk.taskCode} — {locale === 'lo' ? tk.titleLo : tk.titleEn}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={depType}
                    onChange={(e) => setDepType(e.target.value as TaskDependencyTypeDto)}
                  >
                    {(Object.keys(t.tasks.dependencyTypes) as TaskDependencyTypeDto[]).map((dt) => (
                      <option key={dt} value={dt}>
                        {t.tasks.dependencyTypes[dt]}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" size="sm" disabled={busy || !depTargetId}>
                    <GitMerge className="mr-1 h-3.5 w-3.5" />
                    {t.app.save}
                  </Button>
                </form>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Card>
                  <CardContent className="space-y-2 pt-3 text-xs">
                    <div className="font-semibold">{t.tasks.fields.blockedBy}</div>
                    {taskDetail.dependencies.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-800"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-[#0057B8]">
                            {d.relatedTaskCode} ({d.dependencyType})
                          </div>
                          <div className="truncate">
                            {locale === 'lo' ? d.relatedTitleLo : d.relatedTitleEn}
                          </div>
                        </div>
                        {taskDetail.canCallerEdit ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await tasksApi.removeDependency(taskDetail.id, d.id);
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="space-y-2 pt-3 text-xs">
                    <div className="font-semibold">{t.tasks.fields.blocks}</div>
                    {taskDetail.dependents.map((d) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-800"
                      >
                        <div className="font-mono font-semibold">
                          {d.relatedTaskCode} ({d.relatedStatusCode})
                        </div>
                        <div className="truncate">
                          {locale === 'lo' ? d.relatedTitleLo : d.relatedTitleEn}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : null}

          {tab === 'collab' ? (
            <div className="space-y-4">
              {taskDetail.canCallerEdit ? (
                <form
                  className="flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!commentBody.trim()) return;
                    void runAction(async () => {
                      await tasksApi.addComment(taskDetail.id, commentBody.trim());
                      setCommentBody('');
                    });
                  }}
                >
                  <Input
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder={t.tasks.fields.commentBody}
                    className="flex-1"
                  />
                  <Button type="submit" size="sm" disabled={busy || !commentBody.trim()}>
                    <MessageSquare className="mr-1 h-3.5 w-3.5" />
                    {t.tasks.actions.postComment}
                  </Button>
                </form>
              ) : null}

              <div className="space-y-2">
                {taskDetail.comments.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {locale === 'lo' ? c.authorNameLo : c.authorNameEn}
                      </span>
                      <span>{formatVientianeTimestamp(c.createdAtUtc, locale)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm">{c.body}</p>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                  <Paperclip className="h-3.5 w-3.5 text-[#0057B8]" />
                  {t.tasks.fields.attachments}
                </div>
                {taskDetail.canCallerEdit ? (
                  <div className="mb-3 space-y-2 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-700">
                    <Input
                      value={attachLabel}
                      onChange={(e) => setAttachLabel(e.target.value)}
                      placeholder={t.tasks.fields.attachmentLabel}
                    />
                    <FileUploader moduleCode="M06" onUploaded={(file) => setUploadedFile(file)} />
                    {uploadedFile ? (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            await tasksApi.addAttachment(taskDetail.id, {
                              fileObjectId: uploadedFile.id,
                              label: attachLabel.trim() || uploadedFile.originalName,
                            });
                            setAttachLabel('');
                            setUploadedFile(null);
                          })
                        }
                      >
                        <Link2 className="mr-1 h-3.5 w-3.5" />
                        {t.tasks.actions.addAttachment}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  {taskDetail.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <div className="font-semibold">{att.label}</div>
                        <div className="text-[11px] text-slate-500">
                          {att.originalName} ({Math.round(att.sizeBytes / 1024)} KB)
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleDownloadAttachment(att.id)}
                      >
                        <Download className="mr-1 h-3.5 w-3.5" />
                        {t.tasks.actions.downloadAttachment}
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {tab === 'activity' ? (
            <AuditTimeline
              title={t.tasks.fields.activities}
              emptyLabel={t.app.noData}
              items={taskDetail.activities.map((a) => ({
                id: a.id,
                title: locale === 'lo' ? a.summaryLo : a.summaryEn,
                actor: a.actorNameLo
                  ? locale === 'lo'
                    ? a.actorNameLo
                    : (a.actorNameEn ?? a.actorNameLo)
                  : undefined,
                status: a.actionType,
                statusLabel: a.actionType,
                timestampFormatted: formatVientianeTimestamp(a.createdAtUtc, locale),
                metadata:
                  a.oldValue || a.newValue
                    ? `${a.oldValue ?? '-'} -> ${a.newValue ?? '-'}`
                    : undefined,
              }))}
            />
          ) : null}
        </div>
      </FormDialog>

      <ConfirmationDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title={t.app.actions}
        description={taskDetail.taskCode}
        confirmLabel={t.app.save}
        cancelLabel={t.app.cancel}
        loading={busy}
        onConfirm={() => {
          void (async () => {
            setBusy(true);
            try {
              await tasksApi.deleteTask(taskDetail.id);
              setConfirmDeleteOpen(false);
              onClose();
              await onDeleted();
            } finally {
              setBusy(false);
            }
          })();
        }}
      />
    </>
  );
}

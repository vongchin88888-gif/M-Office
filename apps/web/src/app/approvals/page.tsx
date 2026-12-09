'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  ApprovalRequestTypeDto,
  FileObjectDto,
  WorkflowApproverTypeDto,
  WorkflowDefinitionDto,
  WorkflowInstanceDto,
  WorkflowStepExecutionModeDto,
} from '@moffice/types';
import {
  ApprovalTimeline,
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
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  GitBranch,
  Inbox,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart, LineChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import {
  ApiClientError,
  approvalsApi,
  downloadProtectedExport,
  resolveStorageUrl,
} from '@/lib/api';

type ApprovalTab = 'inbox' | 'submitted' | 'overdue' | 'all' | 'workflows' | 'delegations';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  APPROVED: 'success',
  PENDING: 'warning',
  IN_REVIEW: 'info',
  RETURNED: 'warning',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  SUBMITTED: 'info',
  RESUBMITTED: 'info',
  DELEGATED: 'success',
  RETURNED_FOR_CORRECTION: 'warning',
  ESCALATED: 'danger',
  REMINDER_SENT: 'warning',
  SKIPPED: 'neutral',
};

interface EditableStepRow {
  stageOrder: number;
  stepOrder: number;
  stageKey: string;
  executionMode: WorkflowStepExecutionModeDto;
  nameLo: string;
  nameEn: string;
  approverType: WorkflowApproverTypeDto;
  approverRoleId: string;
  approverUserId: string;
  conditionField: string;
  conditionOp: 'EQ' | 'NEQ' | 'GTE' | 'IN' | '';
  conditionValue: string;
  slaHours: number;
  allowDelegation: boolean;
  requireCommentOnApprove: boolean;
}

function makeBlankStep(index: number): EditableStepRow {
  return {
    stageOrder: index + 1,
    stepOrder: index + 1,
    stageKey: `STAGE_${index + 1}`,
    executionMode: 'SEQUENTIAL',
    nameLo: `ຂັ້ນຕອນທີ ${index + 1}`,
    nameEn: `Stage ${index + 1} Review`,
    approverType: 'DEPARTMENT_HEAD',
    approverRoleId: '',
    approverUserId: '',
    conditionField: '',
    conditionOp: '',
    conditionValue: '',
    slaHours: 24,
    allowDelegation: true,
    requireCommentOnApprove: false,
  };
}

function ApprovalsDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'submittedAtUtc',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M07');
  const pageSize = 15;

  const [activeTab, setActiveTab] = React.useState<ApprovalTab>('inbox');
  const [requestTypeFilter, setRequestTypeFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [overdueOnly, setOverdueOnly] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = React.useState<string | null>(null);

  // Detail & Action Modal State
  const [selectedInstanceId, setSelectedInstanceId] = React.useState<string | null>(null);
  const [actionComment, setActionComment] = React.useState('');
  const [actionAttachments, setActionAttachments] = React.useState<FileObjectDto[]>([]);
  const [acting, setActing] = React.useState(false);
  const [cancelTargetId, setCancelTargetId] = React.useState<string | null>(null);

  // Resubmit fields inside Detail Modal
  const [resubmitTitleLo, setResubmitTitleLo] = React.useState('');
  const [resubmitTitleEn, setResubmitTitleEn] = React.useState('');
  const [resubmitSummary, setResubmitSummary] = React.useState('');
  const [resubmitComment, setResubmitComment] = React.useState('');

  // New Internal Request Modal State
  const [newReqModalOpen, setNewReqModalOpen] = React.useState(false);
  const [newReqType, setNewReqType] = React.useState<ApprovalRequestTypeDto>('INTERNAL_REQUEST');
  const [newReqDefCode, setNewReqDefCode] = React.useState('');
  const [newReqTitleLo, setNewReqTitleLo] = React.useState('');
  const [newReqTitleEn, setNewReqTitleEn] = React.useState('');
  const [newReqSummary, setNewReqSummary] = React.useState('');
  const [newReqDeptId, setNewReqDeptId] = React.useState('');
  const [newReqExecFlag, setNewReqExecFlag] = React.useState(false);
  const [newReqFiles, setNewReqFiles] = React.useState<FileObjectDto[]>([]);

  // New Workflow / Publish Version Modal State
  const [wfModalOpen, setWfModalOpen] = React.useState(false);
  const [editingWorkflow, setEditingWorkflow] = React.useState<WorkflowDefinitionDto | null>(null);
  const [wfCode, setWfCode] = React.useState('');
  const [wfRequestType, setWfRequestType] =
    React.useState<ApprovalRequestTypeDto>('INTERNAL_REQUEST');
  const [wfNameLo, setWfNameLo] = React.useState('');
  const [wfNameEn, setWfNameEn] = React.useState('');
  const [wfAllowSelf, setWfAllowSelf] = React.useState(false);
  const [wfChangeSummary, setWfChangeSummary] = React.useState('');
  const [wfSteps, setWfSteps] = React.useState<EditableStepRow[]>([makeBlankStep(0)]);

  // Delegation Modal State
  const [delModalOpen, setDelModalOpen] = React.useState(false);
  const [delDelegateUserId, setDelDelegateUserId] = React.useState('');
  const [delRequestType, setDelRequestType] = React.useState('');
  const [delDeptId, setDelDeptId] = React.useState('');
  const [delReason, setDelReason] = React.useState('');
  const [delValidFrom, setDelValidFrom] = React.useState(() =>
    new Date(Date.now() - 300_000).toISOString().slice(0, 16),
  );
  const [delValidTo, setDelValidTo] = React.useState(() =>
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16),
  );

  // Deep link support for ?instanceId=
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('instanceId');
    if (id) setSelectedInstanceId(id);
  }, []);

  const dashboardQuery = useQuery({
    queryKey: [
      'approvals-dashboard',
      filters.from,
      filters.to,
      filters.departmentId,
      filters.search,
      filters.page,
      requestTypeFilter,
      statusFilter,
      overdueOnly,
    ],
    queryFn: () =>
      approvalsApi.dashboard({
        from: filters.from,
        to: filters.to,
        departmentId: filters.departmentId,
        q: filters.search,
        page: filters.page,
        pageSize,
        requestType: requestTypeFilter,
        status: statusFilter,
        overdueOnly: overdueOnly ? 'true' : undefined,
      }),
    enabled: hasPermission('approvals:workflow:view'),
  });

  const detailQuery = useQuery({
    queryKey: ['approvals-instance-detail', selectedInstanceId],
    queryFn: () => approvalsApi.getInstance(selectedInstanceId!),
    enabled: Boolean(selectedInstanceId),
  });

  const payload = dashboardQuery.data?.data;
  const detail = detailQuery.data?.data;

  React.useEffect(() => {
    if (detail) {
      setResubmitTitleLo(detail.titleLo);
      setResubmitTitleEn(detail.titleEn);
      setResubmitSummary(detail.summaryEn ?? detail.summaryLo ?? '');
      setResubmitComment('');
    }
  }, [detail]);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['approvals-dashboard'] });
    if (selectedInstanceId) {
      await queryClient.invalidateQueries({
        queryKey: ['approvals-instance-detail', selectedInstanceId],
      });
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setBannerError(null);
    try {
      await downloadProtectedExport(
        '/approvals/export',
        {
          format,
          locale,
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
          ...(requestTypeFilter ? { requestType: requestTypeFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
        },
        `moffice-approvals.${format}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleRunSlaSweep = async () => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await approvalsApi.runSlaSweep();
      setBannerSuccess(
        `SLA Check: ${res.data.escalatedCount} escalated, ${res.data.remindedCount} reminders sent.`,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'SLA sweep failed');
    }
  };

  const handleWorkflowAction = async (action: 'APPROVE' | 'REJECT' | 'RETURN_FOR_CORRECTION') => {
    if (!detail) return;
    setActing(true);
    setBannerError(null);
    try {
      await approvalsApi.act(detail.id, {
        action,
        comment: actionComment.trim() || undefined,
        attachmentFileIds: actionAttachments.map((f) => f.id),
      });
      setActionComment('');
      setActionAttachments([]);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Approval action failed');
    } finally {
      setActing(false);
    }
  };

  const handleResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActing(true);
    setBannerError(null);
    try {
      await approvalsApi.resubmit(detail.id, {
        titleLo: resubmitTitleLo.trim(),
        titleEn: resubmitTitleEn.trim(),
        summaryLo: resubmitSummary.trim() || null,
        summaryEn: resubmitSummary.trim() || null,
        comment: resubmitComment.trim() || null,
        attachmentFileIds:
          actionAttachments.length > 0 ? actionAttachments.map((f) => f.id) : undefined,
      });
      setActionAttachments([]);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Resubmit failed');
    } finally {
      setActing(false);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTargetId) return;
    setActing(true);
    setBannerError(null);
    try {
      await approvalsApi.cancel(cancelTargetId, 'Cancelled in Digital Approval Center');
      setCancelTargetId(null);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Cancel failed');
    } finally {
      setActing(false);
    }
  };

  const handleDownloadAttachment = async (instanceId: string, fileId: string) => {
    try {
      const res = await approvalsApi.downloadAttachment(instanceId, fileId);
      const url = resolveStorageUrl(res.data.url);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Attachment download denied');
    }
  };

  const handleSubmitInternal = async (e: React.FormEvent) => {
    e.preventDefault();
    setActing(true);
    setBannerError(null);
    try {
      await approvalsApi.submitInternal({
        requestType: newReqType,
        ...(newReqDefCode ? { definitionCode: newReqDefCode } : {}),
        titleLo: newReqTitleLo.trim(),
        titleEn: newReqTitleEn.trim(),
        summaryLo: newReqSummary.trim() || null,
        summaryEn: newReqSummary.trim() || null,
        ...(newReqDeptId ? { departmentId: newReqDeptId } : {}),
        contextJson: { requiresExecutiveSignoff: newReqExecFlag },
        attachmentFileIds: newReqFiles.map((f) => f.id),
      });
      setNewReqModalOpen(false);
      setNewReqTitleLo('');
      setNewReqTitleEn('');
      setNewReqSummary('');
      setNewReqFiles([]);
      setNewReqExecFlag(false);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Submit failed');
    } finally {
      setActing(false);
    }
  };

  const openCreateWorkflow = () => {
    setEditingWorkflow(null);
    setWfCode(`WF_CUSTOM_${Date.now().toString().slice(-4)}`);
    setWfRequestType('INTERNAL_REQUEST');
    setWfNameLo('');
    setWfNameEn('');
    setWfAllowSelf(false);
    setWfChangeSummary('Initial v1');
    setWfSteps([makeBlankStep(0)]);
    setWfModalOpen(true);
  };

  const openPublishVersion = (def: WorkflowDefinitionDto) => {
    setEditingWorkflow(def);
    setWfCode(def.code);
    setWfRequestType(def.requestType);
    setWfNameLo(def.nameLo);
    setWfNameEn(def.nameEn);
    setWfAllowSelf(def.allowSelfApproval);
    setWfChangeSummary(`v${def.activeVersionNumber + 1} updated workflow stages`);
    const latest = def.versions.find((v) => v.id === def.activeVersionId) ?? def.versions[0];
    setWfSteps(
      latest && latest.steps.length > 0
        ? latest.steps.map((s) => ({
            stageOrder: s.stageOrder,
            stepOrder: s.stepOrder,
            stageKey: s.stageKey,
            executionMode: s.executionMode,
            nameLo: s.nameLo,
            nameEn: s.nameEn,
            approverType: s.approverType,
            approverRoleId: s.approverRoleId ?? '',
            approverUserId: s.approverUserId ?? '',
            conditionField: s.conditionJson?.field ?? '',
            conditionOp: (s.conditionJson?.op as EditableStepRow['conditionOp']) ?? '',
            conditionValue:
              s.conditionJson?.value !== undefined
                ? Array.isArray(s.conditionJson.value)
                  ? s.conditionJson.value.join(',')
                  : String(s.conditionJson.value)
                : '',
            slaHours: s.slaHours,
            allowDelegation: s.allowDelegation,
            requireCommentOnApprove: s.requireCommentOnApprove,
          }))
        : [makeBlankStep(0)],
    );
    setWfModalOpen(true);
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    setActing(true);
    setBannerError(null);
    try {
      const normalizedSteps = wfSteps.map((s, idx) => {
        let parsedCond: Record<string, unknown> | null = null;
        if (s.conditionField.trim() && s.conditionOp) {
          let val: unknown = s.conditionValue.trim();
          if (s.conditionOp === 'IN') {
            val = s.conditionValue
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean);
          } else if (val === 'true') {
            val = true;
          } else if (val === 'false') {
            val = false;
          } else if (val !== '' && !Number.isNaN(Number(val))) {
            val = Number(val);
          }
          parsedCond = { field: s.conditionField.trim(), op: s.conditionOp, value: val };
        }
        return {
          stageOrder: Number(s.stageOrder) || idx + 1,
          stepOrder: idx + 1,
          stageKey: s.stageKey.trim() || `STAGE_${idx + 1}`,
          executionMode: s.executionMode,
          nameLo: s.nameLo.trim(),
          nameEn: s.nameEn.trim(),
          approverType: s.approverType,
          approverRoleId: s.approverRoleId || null,
          approverUserId: s.approverUserId || null,
          conditionJson: parsedCond,
          slaHours: Number(s.slaHours) || 24,
          allowDelegation: s.allowDelegation,
          requireCommentOnApprove: s.requireCommentOnApprove,
        };
      });

      if (editingWorkflow) {
        await approvalsApi.publishVersion(editingWorkflow.id, {
          nameLo: wfNameLo.trim(),
          nameEn: wfNameEn.trim(),
          allowSelfApproval: wfAllowSelf,
          changeSummary: wfChangeSummary.trim() || 'Published new workflow version',
          steps: normalizedSteps,
        });
      } else {
        await approvalsApi.createWorkflow({
          code: wfCode.trim(),
          requestType: wfRequestType,
          moduleCode: 'M07',
          nameLo: wfNameLo.trim(),
          nameEn: wfNameEn.trim(),
          allowSelfApproval: wfAllowSelf,
          changeSummary: wfChangeSummary.trim() || 'Initial workflow version',
          steps: normalizedSteps,
        });
      }
      setWfModalOpen(false);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Save workflow failed');
    } finally {
      setActing(false);
    }
  };

  const handleSaveDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    setActing(true);
    setBannerError(null);
    try {
      await approvalsApi.createDelegation({
        delegateUserId: delDelegateUserId,
        requestType: delRequestType || null,
        departmentId: delDeptId || null,
        reason: delReason.trim(),
        validFromUtc: new Date(`${delValidFrom}:00+07:00`).toISOString(),
        validToUtc: new Date(`${delValidTo}:00+07:00`).toISOString(),
      });
      setDelModalOpen(false);
      setDelReason('');
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Create delegation failed');
    } finally {
      setActing(false);
    }
  };

  const instanceColumns = React.useMemo<ColumnDef<WorkflowInstanceDto, unknown>[]>(
    () => [
      {
        accessorKey: 'instanceCode',
        header: t.approvals.fields.instanceCode,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => setSelectedInstanceId(row.original.id)}
            className="text-left font-mono text-xs font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
          >
            {row.original.instanceCode}
          </button>
        ),
      },
      {
        accessorKey: 'requestType',
        header: t.approvals.fields.requestType,
        cell: ({ row }) => (
          <div className="text-xs">
            <Badge tone="info">
              {t.approvals.requestTypes[row.original.requestType] ?? row.original.requestType}
            </Badge>
            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
              {row.original.subjectCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'titleEn',
        header: t.approvals.fields.title,
        cell: ({ row }) => (
          <div className="max-w-xs">
            <div className="truncate font-medium">
              {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {locale === 'lo' ? row.original.requesterNameLo : row.original.requesterNameEn}
              {row.original.departmentCode ? ` · ${row.original.departmentCode}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'currentStageOrder',
        header: t.approvals.fields.stageAndVersion,
        cell: ({ row }) => (
          <div className="text-xs">
            <span className="font-semibold">
              #{row.original.currentStageOrder} · v{row.original.versionNumber}
            </span>
            {row.original.currentTasks.length > 0 ? (
              <div className="text-[11px] text-slate-500">
                {locale === 'lo'
                  ? row.original.currentTasks[0]?.stepNameLo
                  : row.original.currentTasks[0]?.stepNameEn}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'dueAtUtc',
        header: t.approvals.fields.dueAt,
        cell: ({ row }) =>
          row.original.dueAtUtc ? (
            <span
              className={
                row.original.isOverdue
                  ? 'font-mono text-xs font-semibold text-rose-600'
                  : 'font-mono text-xs text-slate-600 dark:text-slate-300'
              }
            >
              {formatVientianeTimestamp(row.original.dueAtUtc, locale)}
            </span>
          ) : (
            <span className="text-xs text-slate-400">—</span>
          ),
      },
      {
        accessorKey: 'status',
        header: t.approvals.fields.status,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge
              status={row.original.status}
              toneOverride={STATUS_TONE[row.original.status] ?? 'neutral'}
              label={t.approvals.statuses[row.original.status] ?? row.original.status}
            />
            {row.original.isOverdue ? <Badge tone="danger">SLA</Badge> : null}
          </div>
        ),
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedInstanceId(row.original.id)}
            >
              {t.approvals.actions.viewTimeline}
            </Button>
          </div>
        ),
      },
    ],
    [locale, t],
  );

  const visibleListData = React.useMemo(() => {
    if (!payload) return [];
    if (activeTab === 'inbox') return payload.myPendingInbox;
    if (activeTab === 'submitted') return payload.mySubmittedRequests;
    if (activeTab === 'overdue') return payload.overdueInstances;
    return payload.allInstances.items;
  }, [activeTab, payload]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-300/70 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200 flex flex-col gap-1">
        <div className="flex items-start gap-2 font-medium">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <span>{t.approvals.nonLegalBanner}</span>
        </div>
        <div className="pl-6 text-[11px] opacity-85">{t.approvals.leaveDependencyBanner}</div>
      </div>

      {bannerError ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {bannerError}
        </div>
      ) : null}
      {bannerSuccess ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {bannerSuccess}
        </div>
      ) : null}

      <DashboardLayout
        title={t.approvals.title}
        subtitle={t.approvals.subtitle}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        onRefresh={() => void refreshAll()}
        isLoading={dashboardQuery.isLoading}
        isFetching={dashboardQuery.isFetching}
        error={dashboardQuery.error instanceof Error ? dashboardQuery.error.message : null}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('approvals:workflow:create') ? (
              <Button size="sm" onClick={() => setNewReqModalOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.approvals.actions.newInternalRequest}
              </Button>
            ) : null}
            {hasPermission('approvals:workflow:manage') ? (
              <Button size="sm" variant="outline" onClick={() => void handleRunSlaSweep()}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                {t.approvals.actions.runSlaSweep}
              </Button>
            ) : null}
            {hasPermission('approvals:workflow:export') ? (
              <ExportMenu
                onExport={(fmt) => void handleExport(fmt)}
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
          </div>
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeFilter
              from={filters.from}
              to={filters.to}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(next) => updateFilters({ from: next.from, to: next.to, page: 1 })}
            />
            <DepartmentFilter
              value={filters.departmentId}
              onChange={(val) => updateFilters({ departmentId: val, page: 1 })}
              departments={payload?.departments ?? []}
              locale={locale}
              allLabel={t.app.allDepartments}
            />
            <Select
              value={requestTypeFilter}
              onChange={(e) => setRequestTypeFilter(e.target.value)}
              className="w-48"
            >
              <option value="">{t.approvals.fields.requestType}</option>
              {(Object.keys(t.approvals.requestTypes) as ApprovalRequestTypeDto[]).map((rt) => (
                <option key={rt} value={rt}>
                  {t.approvals.requestTypes[rt]}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-44"
            >
              <option value="">{t.approvals.fields.status}</option>
              {Object.entries(t.approvals.statuses).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
            {requestTypeFilter || statusFilter || overdueOnly || filters.departmentId ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRequestTypeFilter('');
                  setStatusFilter('');
                  setOverdueOnly(false);
                  resetAllFilters();
                }}
              >
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          payload ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                id="kpi-my-pending"
                label={t.approvals.kpis.myPending}
                value={payload.summary.myPendingCount}
                locale={locale}
                active={activeTab === 'inbox'}
                icon={<Inbox className="h-4 w-4" />}
                onDrillDown={() => setActiveTab('inbox')}
              />
              <KpiCard
                id="kpi-my-submitted"
                label={t.approvals.kpis.mySubmitted}
                value={payload.summary.mySubmittedCount}
                locale={locale}
                active={activeTab === 'submitted'}
                icon={<Send className="h-4 w-4" />}
                onDrillDown={() => setActiveTab('submitted')}
              />
              <KpiCard
                id="kpi-overdue"
                label={t.approvals.kpis.overdue}
                value={payload.summary.overdueCount}
                locale={locale}
                active={activeTab === 'overdue'}
                icon={<AlertTriangle className="h-4 w-4" />}
                onDrillDown={() => setActiveTab('overdue')}
              />
              <KpiCard
                id="kpi-avg-hours"
                label={t.approvals.kpis.avgProcessingHours}
                value={`${payload.summary.avgProcessingHours} h`}
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                onDrillDown={() => setActiveTab('all')}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {prefs.isWidgetVisible('charts-volume') ? (
                <StackedBarChart
                  title={t.approvals.charts.volumeByModule}
                  categories={payload.charts.volumeByModule.map(
                    (m) => t.approvals.requestTypes[m.requestType] ?? m.requestType,
                  )}
                  series={[
                    {
                      name: t.approvals.statuses.APPROVED,
                      data: payload.charts.volumeByModule.map((m) => m.approved),
                      color: '#10B981',
                    },
                    {
                      name: t.approvals.statuses.PENDING,
                      data: payload.charts.volumeByModule.map((m) => m.pending),
                      color: '#F59E0B',
                    },
                    {
                      name: t.approvals.statuses.REJECTED,
                      data: payload.charts.volumeByModule.map((m) => m.rejectedOrReturned),
                      color: '#EF4444',
                    },
                  ]}
                  onPointClick={({ dataIndex }) => {
                    const chosen = payload.charts.volumeByModule[dataIndex]?.requestType;
                    if (chosen) {
                      setRequestTypeFilter((prev) => (prev === chosen ? '' : chosen));
                      setActiveTab('all');
                    }
                  }}
                  activeFilterBadge={requestTypeFilter || null}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-status') ? (
                <DonutChart
                  title={t.approvals.charts.statusBreakdown}
                  data={payload.charts.statusBreakdown.map((s) => ({
                    name: t.approvals.statuses[s.status] ?? s.status,
                    value: s.value,
                  }))}
                  onPointClick={({ dataIndex }) => {
                    const chosen = payload.charts.statusBreakdown[dataIndex]?.status;
                    if (chosen) {
                      setStatusFilter((prev) => (prev === chosen ? '' : chosen));
                      setActiveTab('all');
                    }
                  }}
                  activeFilterBadge={statusFilter || null}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-bottlenecks') ? (
                <BarChart
                  title={t.approvals.charts.bottlenecks}
                  horizontal
                  categories={payload.charts.bottlenecks.map((b) =>
                    locale === 'lo' ? b.stepNameLo : b.stepNameEn,
                  )}
                  data={payload.charts.bottlenecks.map((b) => ({
                    name: locale === 'lo' ? b.stepNameLo : b.stepNameEn,
                    value: b.pendingCount,
                    color: b.overdueCount > 0 ? '#EF4444' : '#0057B8',
                  }))}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-trend') ? (
                <LineChart
                  title={t.approvals.charts.processingTrend}
                  categories={payload.charts.processingTrend.map((d) => d.date)}
                  series={[
                    {
                      name: t.approvals.actionTypes.SUBMITTED,
                      data: payload.charts.processingTrend.map((d) => d.submitted),
                      color: '#0057B8',
                    },
                    {
                      name: t.approvals.statuses.APPROVED,
                      data: payload.charts.processingTrend.map((d) => d.completed),
                      color: '#10B981',
                    },
                  ]}
                />
              ) : null}
            </div>
          ) : null
        }
      >
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
          {(
            [
              ['inbox', `${t.approvals.tabs.inbox} (${payload?.summary.myPendingCount ?? 0})`],
              [
                'submitted',
                `${t.approvals.tabs.submitted} (${payload?.summary.mySubmittedCount ?? 0})`,
              ],
              ['overdue', `${t.approvals.tabs.overdue} (${payload?.summary.overdueCount ?? 0})`],
              ['all', `${t.approvals.tabs.all} (${payload?.summary.totalInstancesCount ?? 0})`],
              ['workflows', t.approvals.tabs.workflows],
              [
                'delegations',
                `${t.approvals.tabs.delegations} (${payload?.summary.activeDelegationsCount ?? 0})`,
              ],
            ] as Array<[ApprovalTab, string]>
          ).map(([tabKey, tabLabel]) => (
            <Button
              key={tabKey}
              size="sm"
              variant={activeTab === tabKey ? 'primary' : 'outline'}
              onClick={() => setActiveTab(tabKey)}
            >
              {tabLabel}
            </Button>
          ))}
        </div>

        {(activeTab === 'inbox' ||
          activeTab === 'submitted' ||
          activeTab === 'overdue' ||
          activeTab === 'all') && (
          <DataTable
            data={visibleListData}
            columns={instanceColumns}
            page={activeTab === 'all' ? (payload?.allInstances.page ?? 1) : 1}
            pageSize={
              activeTab === 'all'
                ? (payload?.allInstances.pageSize ?? 15)
                : Math.max(visibleListData.length, 10)
            }
            total={
              activeTab === 'all' ? (payload?.allInstances.total ?? 0) : visibleListData.length
            }
            onPageChange={(nextPage) => updateFilters({ page: nextPage })}
            searchValue={filters.search}
            onSearchChange={(q) => updateFilters({ search: q, page: 1 })}
            isLoading={dashboardQuery.isLoading}
          />
        )}

        {activeTab === 'workflows' && payload && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">{t.approvals.tabs.workflows}</CardTitle>
              {hasPermission('approvals:workflow:manage') ? (
                <Button size="sm" onClick={openCreateWorkflow}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  {t.approvals.actions.newWorkflow}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {payload.definitions.map((def) => {
                const activeVer =
                  def.versions.find((v) => v.id === def.activeVersionId) ?? def.versions[0];
                return (
                  <div
                    key={def.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <GitBranch className="h-4 w-4 text-[#0057B8]" />
                          <span className="font-mono text-xs font-bold">{def.code}</span>
                          <Badge tone="info">v{def.activeVersionNumber}</Badge>
                          <Badge tone={def.allowSelfApproval ? 'warning' : 'neutral'}>
                            {def.requestType}
                          </Badge>
                        </div>
                        <p className="mt-1 text-sm font-semibold">
                          {locale === 'lo' ? def.nameLo : def.nameEn}
                        </p>
                      </div>
                      {hasPermission('approvals:workflow:manage') ? (
                        <Button size="sm" variant="outline" onClick={() => openPublishVersion(def)}>
                          {t.approvals.actions.publishNewVersion}
                        </Button>
                      ) : null}
                    </div>
                    {activeVer ? (
                      <div className="flex flex-wrap gap-2">
                        {activeVer.steps.map((s) => (
                          <div
                            key={s.id}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-1.5 text-xs"
                          >
                            <div className="font-semibold">
                              S{s.stageOrder}.{s.stepOrder} ·{' '}
                              {locale === 'lo' ? s.nameLo : s.nameEn}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {s.executionMode} · {s.approverType}
                              {s.approverRoleCode ? ` (${s.approverRoleCode})` : ''}
                              {s.conditionJson
                                ? ` · if ${s.conditionJson.field} ${s.conditionJson.op}`
                                : ''}
                              {` · SLA ${s.slaHours}h`}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        {activeTab === 'delegations' && payload && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">
                {t.approvals.tabs.delegations}
              </CardTitle>
              {hasPermission('approvals:delegation:manage') ? (
                <Button
                  size="sm"
                  onClick={() => {
                    if (!delDelegateUserId && payload.usersForSelect[0]) {
                      setDelDelegateUserId(payload.usersForSelect[0].id);
                    }
                    setDelModalOpen(true);
                  }}
                >
                  <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                  {t.approvals.actions.newDelegation}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3">
              {payload.delegations.length === 0 ? (
                <EmptyState title={t.app.noData} />
              ) : (
                payload.delegations.map((del) => (
                  <div
                    key={del.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-semibold">
                        <span>
                          {locale === 'lo' ? del.delegatorNameLo : del.delegatorNameEn} →{' '}
                          {locale === 'lo' ? del.delegateNameLo : del.delegateNameEn}
                        </span>
                        <StatusBadge
                          status={
                            del.isCurrentlyEffective
                              ? 'ACTIVE'
                              : del.revokedAtUtc
                                ? 'REVOKED'
                                : 'INACTIVE'
                          }
                          label={
                            del.isCurrentlyEffective
                              ? 'EFFECTIVE'
                              : del.revokedAtUtc
                                ? 'REVOKED'
                                : 'EXPIRED'
                          }
                        />
                        {del.requestType ? <Badge tone="info">{del.requestType}</Badge> : null}
                      </div>
                      <div className="text-slate-500">
                        {formatVientianeTimestamp(del.validFromUtc, locale)} –{' '}
                        {formatVientianeTimestamp(del.validToUtc, locale)} · {del.reason}
                      </div>
                    </div>
                    {del.isActive && hasPermission('approvals:delegation:manage') ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void approvalsApi.revokeDelegation(del.id).then(() => refreshAll())
                        }
                      >
                        {t.approvals.actions.revokeDelegation}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </DashboardLayout>

      {/* Instance Detail & Action Modal */}
      <FormDialog
        open={Boolean(selectedInstanceId)}
        onClose={() => {
          setSelectedInstanceId(null);
          setActionComment('');
          setActionAttachments([]);
        }}
        title={
          detail
            ? `${detail.instanceCode} · ${locale === 'lo' ? detail.titleLo : detail.titleEn}`
            : '...'
        }
        closeLabel={t.app.close}
      >
        {detail ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {locale === 'lo' ? detail.signatureDisclaimerLo : detail.signatureDisclaimerEn}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div>
                <span className="text-slate-500">{t.approvals.fields.requestType}:</span>{' '}
                <strong>{detail.requestType}</strong>
              </div>
              <div>
                <span className="text-slate-500">{t.approvals.fields.version}:</span>{' '}
                <strong>
                  v{detail.versionNumber} (Round {detail.submissionRound})
                </strong>
              </div>
              <div>
                <span className="text-slate-500">{t.approvals.fields.requester}:</span>{' '}
                <strong>{locale === 'lo' ? detail.requesterNameLo : detail.requesterNameEn}</strong>
              </div>
              <div>
                <span className="text-slate-500">{t.approvals.fields.status}:</span>{' '}
                <StatusBadge
                  status={detail.status}
                  toneOverride={STATUS_TONE[detail.status] ?? 'neutral'}
                  label={t.approvals.statuses[detail.status] ?? detail.status}
                />
              </div>
            </div>

            {detail.attachments.length > 0 ? (
              <div className="space-y-1">
                <p className="font-semibold">{t.approvals.fields.attachments}:</p>
                <div className="flex flex-wrap gap-2">
                  {detail.attachments.map((att) => (
                    <Button
                      key={att.id}
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownloadAttachment(detail.id, att.id)}
                    >
                      <Download className="mr-1 h-3 w-3" />
                      {att.originalName}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {detail.canCallerAct ? (
              <div className="space-y-3 rounded-xl border border-[#0057B8]/30 bg-sky-50/40 dark:bg-sky-950/20 p-3">
                <div>
                  <label className="mb-1 block font-semibold">{t.approvals.fields.comment}</label>
                  <Input
                    value={actionComment}
                    onChange={(e) => setActionComment(e.target.value)}
                    placeholder={t.approvals.fields.comment}
                  />
                </div>
                <FileUploader
                  moduleCode="M07"
                  onUploaded={(f) => setActionAttachments((prev) => [...prev, f])}
                />
                <div className="flex flex-wrap gap-2">
                  {hasPermission('approvals:workflow:approve') ? (
                    <Button
                      size="sm"
                      disabled={acting}
                      onClick={() => void handleWorkflowAction('APPROVE')}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      {t.approvals.actions.approve}
                    </Button>
                  ) : null}
                  {hasPermission('approvals:workflow:reject') ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting}
                        onClick={() => void handleWorkflowAction('RETURN_FOR_CORRECTION')}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />
                        {t.approvals.actions.returnCorrection}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting}
                        onClick={() => void handleWorkflowAction('REJECT')}
                      >
                        <XCircle className="mr-1 h-3.5 w-3.5 text-rose-600" />
                        {t.approvals.actions.reject}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}

            {detail.canCallerResubmit ? (
              <form
                onSubmit={(e) => void handleResubmit(e)}
                className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/40 p-3"
              >
                <p className="font-semibold">{t.approvals.actions.resubmit}</p>
                <Input
                  value={resubmitTitleLo}
                  onChange={(e) => setResubmitTitleLo(e.target.value)}
                  placeholder="Title (Lao)"
                />
                <Input
                  value={resubmitTitleEn}
                  onChange={(e) => setResubmitTitleEn(e.target.value)}
                  placeholder="Title (English)"
                />
                <Input
                  value={resubmitComment}
                  onChange={(e) => setResubmitComment(e.target.value)}
                  placeholder={t.approvals.fields.comment}
                />
                <FileUploader
                  moduleCode="M07"
                  onUploaded={(f) => setActionAttachments((prev) => [...prev, f])}
                />
                <Button type="submit" size="sm" disabled={acting}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" />
                  {t.approvals.actions.resubmit}
                </Button>
              </form>
            ) : null}

            {detail.canCallerCancel ? (
              <div>
                <Button size="sm" variant="outline" onClick={() => setCancelTargetId(detail.id)}>
                  <Ban className="mr-1 h-3.5 w-3.5" />
                  {t.approvals.actions.cancel}
                </Button>
              </div>
            ) : null}

            <ApprovalTimeline
              title={t.approvals.timelineTitle}
              emptyLabel={t.app.noData}
              items={detail.actions.map((a) => ({
                id: a.id,
                title: `${locale === 'lo' ? a.stepNameLo : a.stepNameEn} — ${t.approvals.actionTypes[a.actionType] ?? a.actionType}`,
                subtitle: a.comment ?? undefined,
                actor:
                  (locale === 'lo' ? a.actorNameLo : a.actorNameEn) +
                  (a.delegatedFromNameEn
                    ? ` (Delegated from ${locale === 'lo' ? a.delegatedFromNameLo : a.delegatedFromNameEn})`
                    : ''),
                timestampFormatted: formatVientianeTimestamp(a.actedAtUtc, locale),
                status: a.actionType,
                statusLabel: t.approvals.actionTypes[a.actionType] ?? a.actionType,
                metadata: `R${a.submissionRound} · S${a.stageOrder}`,
              }))}
            />
          </div>
        ) : null}
      </FormDialog>

      {/* New Internal Request Dialog */}
      <FormDialog
        open={newReqModalOpen}
        onClose={() => setNewReqModalOpen(false)}
        title={t.approvals.actions.newInternalRequest}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSubmitInternal(e)} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">{t.approvals.fields.requestType}</label>
            <Select
              value={newReqType}
              onChange={(e) => setNewReqType(e.target.value as ApprovalRequestTypeDto)}
            >
              {(Object.keys(t.approvals.requestTypes) as ApprovalRequestTypeDto[]).map((rt) => (
                <option key={rt} value={rt}>
                  {t.approvals.requestTypes[rt]}
                </option>
              ))}
            </Select>
          </div>
          {payload && payload.definitions.length > 0 ? (
            <div>
              <label className="mb-1 block font-medium">{t.approvals.fields.workflowCode}</label>
              <Select value={newReqDefCode} onChange={(e) => setNewReqDefCode(e.target.value)}>
                <option value="">Auto-select active workflow</option>
                {payload.definitions
                  .filter((d) => d.requestType === newReqType)
                  .map((d) => (
                    <option key={d.id} value={d.code}>
                      {d.code} (v{d.activeVersionNumber})
                    </option>
                  ))}
              </Select>
            </div>
          ) : null}
          <Input
            required
            value={newReqTitleLo}
            onChange={(e) => setNewReqTitleLo(e.target.value)}
            placeholder="Title (Lao)"
          />
          <Input
            required
            value={newReqTitleEn}
            onChange={(e) => setNewReqTitleEn(e.target.value)}
            placeholder="Title (English)"
          />
          <Input
            value={newReqSummary}
            onChange={(e) => setNewReqSummary(e.target.value)}
            placeholder={t.approvals.fields.comment}
          />
          <DepartmentFilter
            value={newReqDeptId}
            onChange={setNewReqDeptId}
            departments={payload?.departments ?? []}
            locale={locale}
            allLabel={t.app.allDepartments}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={newReqExecFlag}
              onChange={(e) => setNewReqExecFlag(e.target.checked)}
            />
            <span>Requires Executive Conditional Sign-off (context.requiresExecutiveSignoff)</span>
          </label>
          <FileUploader
            moduleCode="M07"
            onUploaded={(f) => setNewReqFiles((prev) => [...prev, f])}
          />
          <Button type="submit" disabled={acting}>
            {t.approvals.actions.newInternalRequest}
          </Button>
        </form>
      </FormDialog>

      {/* Workflow Definition / Version Editor Dialog */}
      <FormDialog
        open={wfModalOpen}
        onClose={() => setWfModalOpen(false)}
        title={
          editingWorkflow
            ? `${t.approvals.actions.publishNewVersion}: ${editingWorkflow.code}`
            : t.approvals.actions.newWorkflow
        }
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSaveWorkflow(e)} className="space-y-3 text-xs">
          {!editingWorkflow ? (
            <div className="grid grid-cols-2 gap-2">
              <Input
                required
                value={wfCode}
                onChange={(e) => setWfCode(e.target.value)}
                placeholder="WF_CODE"
              />
              <Select
                value={wfRequestType}
                onChange={(e) => setWfRequestType(e.target.value as ApprovalRequestTypeDto)}
              >
                {(Object.keys(t.approvals.requestTypes) as ApprovalRequestTypeDto[]).map((rt) => (
                  <option key={rt} value={rt}>
                    {t.approvals.requestTypes[rt]}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Input
              required
              value={wfNameLo}
              onChange={(e) => setWfNameLo(e.target.value)}
              placeholder="Name (Lao)"
            />
            <Input
              required
              value={wfNameEn}
              onChange={(e) => setWfNameEn(e.target.value)}
              placeholder="Name (English)"
            />
          </div>
          <Input
            required
            value={wfChangeSummary}
            onChange={(e) => setWfChangeSummary(e.target.value)}
            placeholder={t.approvals.fields.changeSummary}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={wfAllowSelf}
              onChange={(e) => setWfAllowSelf(e.target.checked)}
            />
            <span>Allow Self-Approval (Policy Override)</span>
          </label>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {wfSteps.map((step, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Step #{idx + 1}</span>
                  {wfSteps.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setWfSteps((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    type="number"
                    min={1}
                    value={step.stageOrder}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) =>
                          i === idx ? { ...s, stageOrder: Number(e.target.value) } : s,
                        ),
                      )
                    }
                    placeholder="Stage"
                  />
                  <Select
                    value={step.executionMode}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                executionMode: e.target.value as WorkflowStepExecutionModeDto,
                              }
                            : s,
                        ),
                      )
                    }
                  >
                    <option value="SEQUENTIAL">SEQUENTIAL</option>
                    <option value="PARALLEL_ALL">PARALLEL_ALL</option>
                    <option value="PARALLEL_ANY">PARALLEL_ANY</option>
                  </Select>
                  <Select
                    value={step.approverType}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) =>
                          i === idx
                            ? { ...s, approverType: e.target.value as WorkflowApproverTypeDto }
                            : s,
                        ),
                      )
                    }
                  >
                    <option value="DEPARTMENT_HEAD">DEPARTMENT_HEAD</option>
                    <option value="DIRECT_MANAGER">DIRECT_MANAGER</option>
                    <option value="ROLE">ROLE</option>
                    <option value="NAMED_USER">NAMED_USER</option>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    required
                    value={step.nameLo}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, nameLo: e.target.value } : s)),
                      )
                    }
                    placeholder="Step Name (Lao)"
                  />
                  <Input
                    required
                    value={step.nameEn}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, nameEn: e.target.value } : s)),
                      )
                    }
                    placeholder="Step Name (English)"
                  />
                </div>
                {step.approverType === 'ROLE' ? (
                  <Select
                    value={step.approverRoleId}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) =>
                          i === idx ? { ...s, approverRoleId: e.target.value } : s,
                        ),
                      )
                    }
                  >
                    <option value="">Select Role</option>
                    {payload?.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code}
                      </option>
                    ))}
                  </Select>
                ) : null}
                {step.approverType === 'NAMED_USER' ? (
                  <Select
                    value={step.approverUserId}
                    onChange={(e) =>
                      setWfSteps((prev) =>
                        prev.map((s, i) =>
                          i === idx ? { ...s, approverUserId: e.target.value } : s,
                        ),
                      )
                    }
                  >
                    <option value="">Select User</option>
                    {payload?.usersForSelect.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.username} · {locale === 'lo' ? u.displayNameLo : u.displayNameEn}
                      </option>
                    ))}
                  </Select>
                ) : null}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWfSteps((prev) => [...prev, makeBlankStep(prev.length)])}
            >
              <Plus className="mr-1 h-3 w-3" /> Add Step
            </Button>
            <Button type="submit" size="sm" disabled={acting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Delegation Dialog */}
      <FormDialog
        open={delModalOpen}
        onClose={() => setDelModalOpen(false)}
        title={t.approvals.actions.newDelegation}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSaveDelegation(e)} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">{t.approvals.fields.delegate}</label>
            <Select
              required
              value={delDelegateUserId}
              onChange={(e) => setDelDelegateUserId(e.target.value)}
            >
              <option value="">Select Delegate User</option>
              {payload?.usersForSelect.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username} · {locale === 'lo' ? u.displayNameLo : u.displayNameEn}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t.approvals.fields.requestType}</label>
            <Select value={delRequestType} onChange={(e) => setDelRequestType(e.target.value)}>
              <option value="">All Approval Types</option>
              {(Object.keys(t.approvals.requestTypes) as ApprovalRequestTypeDto[]).map((rt) => (
                <option key={rt} value={rt}>
                  {t.approvals.requestTypes[rt]}
                </option>
              ))}
            </Select>
          </div>
          <DepartmentFilter
            value={delDeptId}
            onChange={setDelDeptId}
            departments={payload?.departments ?? []}
            locale={locale}
            allLabel={t.app.allDepartments}
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="datetime-local"
              value={delValidFrom}
              onChange={(e) => setDelValidFrom(e.target.value)}
            />
            <Input
              type="datetime-local"
              value={delValidTo}
              onChange={(e) => setDelValidTo(e.target.value)}
            />
          </div>
          <Input
            required
            value={delReason}
            onChange={(e) => setDelReason(e.target.value)}
            placeholder={t.approvals.fields.reason}
          />
          <Button type="submit" disabled={acting}>
            {t.approvals.actions.newDelegation}
          </Button>
        </form>
      </FormDialog>

      <ConfirmationDialog
        open={Boolean(cancelTargetId)}
        onClose={() => setCancelTargetId(null)}
        title={t.approvals.actions.cancel}
        description={t.approvals.nonLegalBanner}
        confirmLabel={t.approvals.actions.cancel}
        cancelLabel={t.app.close}
        loading={acting}
        onConfirm={() => void handleCancelConfirm()}
      />
    </div>
  );
}

export default function ApprovalsPage() {
  return (
    <AppShell>
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <ApprovalsDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

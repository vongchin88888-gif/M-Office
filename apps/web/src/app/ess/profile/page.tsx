'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { EssProfileChangeFieldDto } from '@moffice/types';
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
import { CheckCircle2, Download, Lock, Plus, Send, Shield, XCircle } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, essApi, hrApi, resolveStorageUrl } from '@/lib/api';

const FIELD_TYPES: EssProfileChangeFieldDto[] = [
  'PERSONAL_PHONE',
  'WORK_PHONE',
  'ADDRESS_LO',
  'ADDRESS_EN',
  'DATE_OF_BIRTH',
  'NATIONAL_ID',
  'EMERGENCY_CONTACT',
  'HR_RECORD_CORRECTION',
];

export default function EssProfilePage() {
  const { locale, t } = useAppContext();
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: ['ess-profile'],
    queryFn: () => essApi.profile(),
  });

  const data = profileQuery.data?.data;

  const reviewQueueQuery = useQuery({
    queryKey: ['ess-profile-review-queue'],
    queryFn: () => essApi.listProfileRequests('REVIEW'),
    enabled: Boolean(data?.canReviewRequests),
  });

  const [showSensitive, setShowSensitive] = React.useState(false);
  const [requestOpen, setRequestOpen] = React.useState(false);
  const [fieldType, setFieldType] = React.useState<EssProfileChangeFieldDto>('PERSONAL_PHONE');
  const [proposedValueLo, setProposedValueLo] = React.useState('');
  const [proposedValueEn, setProposedValueEn] = React.useState('');
  const [contactName, setContactName] = React.useState('');
  const [contactRelLo, setContactRelLo] = React.useState('');
  const [contactRelEn, setContactRelEn] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [reason, setReason] = React.useState('');
  const [attachmentFileId, setAttachmentFileId] = React.useState<string | null>(null);

  const [reviewNotes, setReviewNotes] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const refreshProfile = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ess-profile'] }),
      queryClient.invalidateQueries({ queryKey: ['ess-profile-review-queue'] }),
      queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
    ]);
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await essApi.createProfileRequest({
        fieldType,
        proposedValueLo: fieldType === 'EMERGENCY_CONTACT' ? null : proposedValueLo.trim() || null,
        proposedValueEn: fieldType === 'EMERGENCY_CONTACT' ? null : proposedValueEn.trim() || null,
        proposedContact:
          fieldType === 'EMERGENCY_CONTACT'
            ? {
                contactName: contactName.trim(),
                relationshipLo: contactRelLo.trim(),
                relationshipEn: contactRelEn.trim(),
                phone: contactPhone.trim(),
                isEmergency: true,
                isPrimary: false,
              }
            : null,
        reason: reason.trim(),
        attachmentFileId,
      });
      setRequestOpen(false);
      setProposedValueLo('');
      setProposedValueEn('');
      setContactName('');
      setContactRelLo('');
      setContactRelEn('');
      setContactPhone('');
      setReason('');
      setAttachmentFileId(null);
      setNotice(t.ess.profile.submitRequestSuccess);
      await refreshProfile();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRequest = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await essApi.cancelProfileRequest(id);
      setNotice(t.ess.profile.cancelRequestSuccess);
      await refreshProfile();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleReviewRequest = async (
    id: string,
    decision: 'APPROVED' | 'REJECTED' | 'RETURNED',
  ) => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await essApi.reviewProfileRequest(id, {
        decision,
        reviewNote: (reviewNotes[id] ?? decision).trim(),
      });
      setNotice(t.ess.profile.reviewSuccess);
      await refreshProfile();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadHrDoc = async (docId: string) => {
    setErrorMsg(null);
    try {
      const res = await hrApi.downloadDocument(docId);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  return (
    <EssWorkspaceShell>
      {profileQuery.isLoading ? (
        <SkeletonLoader className="h-64 w-full" />
      ) : profileQuery.error || !data ? (
        <ErrorState
          title={t.app.retry}
          description={
            profileQuery.error instanceof ApiClientError
              ? profileQuery.error.message
              : t.ess.messages.noEmployeeLinked
          }
          onRetry={() => void profileQuery.refetch()}
          retryLabel={t.app.retry}
        />
      ) : (
        <div className="space-y-4">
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

          {/* Header Notice */}
          <Card className="border-[#0057B8]/30 dark:border-[#0EA5E9]/30">
            <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="info">
                    <Lock className="mr-1 h-3 w-3" />
                    {t.ess.profile.protectedFieldsBadge}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {t.ess.profile.protectedNotice}
                </p>
              </div>
              <Button
                size="sm"
                className="min-h-[44px] shrink-0"
                onClick={() => setRequestOpen(true)}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t.ess.profile.requestCorrectionBtn}
              </Button>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Read-Only Protected HR Employment Card */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.profile.employmentSection}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">{t.hr.columns.employeeCode}</div>
                  <div className="font-mono font-bold">{data.employee.employeeCode}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.form.employmentStatus}</div>
                  <StatusBadge
                    status={data.employee.employmentStatus}
                    label={t.hr.statuses[data.employee.employmentStatus]}
                  />
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.form.fullNameLo}</div>
                  <div className="font-semibold">{data.employee.fullNameLo}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.form.fullNameEn}</div>
                  <div className="font-semibold">{data.employee.fullNameEn}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.columns.department}</div>
                  <div className="font-medium">
                    {data.employee.departmentCode} —{' '}
                    {locale === 'lo'
                      ? data.employee.departmentNameLo
                      : data.employee.departmentNameEn}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.columns.position}</div>
                  <div className="font-medium">
                    {locale === 'lo'
                      ? (data.employee.positionTitleLo ?? '-')
                      : (data.employee.positionTitleEn ?? '-')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.columns.manager}</div>
                  <div className="font-medium">
                    {locale === 'lo'
                      ? (data.employee.managerNameLo ?? '-')
                      : (data.employee.managerNameEn ?? '-')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.columns.hireDate}</div>
                  <div className="font-mono">{data.employee.hireDate ?? '-'}</div>
                </div>
              </CardContent>
            </Card>

            {/* Personal Details */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.profile.personalSection}
                </CardTitle>
                <Button size="sm" variant="ghost" onClick={() => setShowSensitive((prev) => !prev)}>
                  <Shield className="mr-1 h-3.5 w-3.5" />
                  {showSensitive ? t.app.close : t.hr.piiRestrictedBadge}
                </Button>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <div>
                  <div className="text-slate-500">{t.ess.fieldTypes.PERSONAL_PHONE}</div>
                  <div className="font-mono font-semibold">
                    {data.employee.personalPhone ?? '-'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t.ess.fieldTypes.WORK_PHONE}</div>
                  <div className="font-mono font-semibold">{data.employee.workPhone ?? '-'}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t.hr.form.workEmail}</div>
                  <div className="font-mono">{data.employee.workEmail ?? '-'}</div>
                </div>
                <div>
                  <div className="text-slate-500">{t.ess.fieldTypes.DATE_OF_BIRTH}</div>
                  <div className="font-mono">
                    {showSensitive ? (data.employee.dateOfBirth ?? '-') : '****-**-**'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t.ess.fieldTypes.NATIONAL_ID}</div>
                  <div className="font-mono">
                    {showSensitive
                      ? (data.employee.nationalId ?? '-')
                      : data.employee.nationalId
                        ? `****${data.employee.nationalId.slice(-4)}`
                        : '-'}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-slate-500">{t.ess.fieldTypes.ADDRESS_EN}</div>
                  <div>
                    {locale === 'lo'
                      ? (data.employee.addressLo ?? '-')
                      : (data.employee.addressEn ?? '-')}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Contracts, Emergency Contacts, HR Docs */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.profile.contractsSection} ({data.employee.contracts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {data.employee.contracts.length === 0 ? (
                  <EmptyState title={t.app.noData} className="py-4" />
                ) : (
                  data.employee.contracts.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold">{c.contractNo}</span>
                        <StatusBadge status={c.status} label={c.status} />
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-500">
                        {c.startDate} → {c.endDate ?? '∞'} ({c.contractType})
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.profile.contactsSection} ({data.employee.contacts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {data.employee.contacts.length === 0 ? (
                  <EmptyState title={t.app.noData} className="py-4" />
                ) : (
                  data.employee.contacts.map((ct) => (
                    <div
                      key={ct.id}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="font-semibold">{ct.contactName}</div>
                      <div className="text-slate-500">
                        {locale === 'lo' ? ct.relationshipLo : ct.relationshipEn} ·{' '}
                        <span className="font-mono">{ct.phone}</span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.nav.documents} ({data.employee.documents.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {data.employee.documents.length === 0 ? (
                  <EmptyState title={t.app.noData} className="py-4" />
                ) : (
                  data.employee.documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">
                          {locale === 'lo' ? doc.titleLo : doc.titleEn}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {doc.originalName}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleDownloadHrDoc(doc.id)}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Own Profile Correction Requests */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.ess.profile.requestsHistoryTitle} ({data.changeRequests.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {data.changeRequests.length === 0 ? (
                <EmptyState title={t.ess.dependencies.noOwnRequests} className="py-6" />
              ) : (
                data.changeRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {req.requestCode}
                        </span>
                        <Badge tone="neutral">{t.ess.fieldTypes[req.fieldType]}</Badge>
                        <StatusBadge
                          status={req.status}
                          label={t.ess.requestStatuses[req.status]}
                        />
                      </div>
                      <p className="font-medium">{req.reason}</p>
                      <p className="text-[11px] text-slate-500">
                        {req.proposedValueEn ||
                          req.proposedValueLo ||
                          req.proposedContactJson?.contactName}
                        {req.reviewNote ? ` · HR: ${req.reviewNote}` : ''}
                      </p>
                    </div>
                    {req.status === 'PENDING' || req.status === 'RETURNED' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleCancelRequest(req.id)}
                      >
                        {t.ess.actions.cancelRequest}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* HR / Manager Review Queue (when authorized via ess:profile:review) */}
          {data.canReviewRequests && reviewQueueQuery.data?.data ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.ess.profile.reviewQueueTitle} ({reviewQueueQuery.data.data.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {reviewQueueQuery.data.data.map((req) => (
                  <div
                    key={req.id}
                    className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold">{req.requestCode}</span> ·{' '}
                        <span className="font-semibold">
                          {req.employeeCode} (
                          {locale === 'lo' ? req.employeeNameLo : req.employeeNameEn})
                        </span>
                      </div>
                      <StatusBadge status={req.status} label={t.ess.requestStatuses[req.status]} />
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {t.ess.fieldTypes[req.fieldType]}:{' '}
                      <span className="font-semibold">
                        {req.proposedValueEn ||
                          req.proposedValueLo ||
                          req.proposedContactJson?.contactName}
                      </span>{' '}
                      — {req.reason}
                    </p>
                    {req.status === 'PENDING' || req.status === 'RETURNED' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={reviewNotes[req.id] ?? ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder={t.ess.profile.reviewNoteLabel}
                          className="max-w-xs"
                        />
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleReviewRequest(req.id, 'APPROVED')}
                        >
                          <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                          {t.ess.profile.reviewDecisionApprove}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => void handleReviewRequest(req.id, 'REJECTED')}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          {t.ess.profile.reviewDecisionReject}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}

      {/* Mobile-First Profile Correction Request Dialog */}
      <FormDialog
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title={t.ess.profile.requestCorrectionBtn}
        closeLabel={t.app.close}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={(e) => void handleSubmitCorrection(e)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold">
              {t.ess.profile.fieldTypeLabel}
            </label>
            <Select
              value={fieldType}
              onChange={(e) => setFieldType(e.target.value as EssProfileChangeFieldDto)}
              className="min-h-[44px]"
            >
              {FIELD_TYPES.map((ft) => (
                <option key={ft} value={ft}>
                  {t.ess.fieldTypes[ft]}
                </option>
              ))}
            </Select>
          </div>

          {fieldType === 'EMERGENCY_CONTACT' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.contactNameLabel} *
                </label>
                <Input
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.contactRelationLoLabel} *
                </label>
                <Input
                  required
                  value={contactRelLo}
                  onChange={(e) => setContactRelLo(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.contactRelationEnLabel} *
                </label>
                <Input
                  required
                  value={contactRelEn}
                  onChange={(e) => setContactRelEn(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.contactPhoneLabel} *
                </label>
                <Input
                  required
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.proposedValueEnLabel} *
                </label>
                <Input
                  required
                  value={proposedValueEn}
                  onChange={(e) => setProposedValueEn(e.target.value)}
                  placeholder={fieldType === 'DATE_OF_BIRTH' ? 'YYYY-MM-DD' : ''}
                  className="min-h-[44px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {t.ess.profile.proposedValueLoLabel}
                </label>
                <Input
                  value={proposedValueLo}
                  onChange={(e) => setProposedValueLo(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold">
              {t.ess.profile.reasonLabel} *
            </label>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0057B8] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">
              {t.ess.profile.attachmentLabel}
            </label>
            <FileUploader moduleCode="M12" onUploaded={(file) => setAttachmentFileId(file.id)} />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setRequestOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" disabled={busy} className="min-h-[44px]">
              <Send className="mr-1.5 h-4 w-4" />
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </EssWorkspaceShell>
  );
}

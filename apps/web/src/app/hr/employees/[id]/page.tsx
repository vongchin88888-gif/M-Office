'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import type { ContractTypeDto, EmployeeDocTypeDto } from '@moffice/types';
import {
  AuditTimeline,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  EmptyState,
  ErrorState,
  FormDialog,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
  type TimelineEntry,
} from '@moffice/ui';
import {
  ArrowLeft,
  Download,
  FileText,
  History,
  Lock,
  Pencil,
  Phone,
  Plus,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { EmployeeForm } from '@/components/hr/employee-form';
import { ApiClientError, hrApi, hrKpiApi, leaveApi, resolveStorageUrl } from '@/lib/api';

type DetailTab = 'overview' | 'history' | 'contracts' | 'documents' | 'contacts' | 'leaveKpi';

const DOC_TYPES: EmployeeDocTypeDto[] = [
  'NATIONAL_ID',
  'CV',
  'CONTRACT',
  'CERTIFICATE',
  'PHOTO',
  'OTHER',
];

export default function EmployeeDetailPage() {
  const params = useParams<{ id: string }>();
  const employeeId = params.id;
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [tab, setTab] = React.useState<DetailTab>('overview');

  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('tab');
    if (
      q === 'overview' ||
      q === 'history' ||
      q === 'contracts' ||
      q === 'documents' ||
      q === 'contacts'
    ) {
      setTab(q);
    }
  }, []);
  const [editOpen, setEditOpen] = React.useState(false);
  const [deactivateOpen, setDeactivateOpen] = React.useState(false);
  const [deactivateReason, setDeactivateReason] = React.useState('');
  const [contractOpen, setContractOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Contract form state
  const [contractNo, setContractNo] = React.useState('');
  const [contractType, setContractType] = React.useState<ContractTypeDto>('FIXED_TERM');
  const [contractStart, setContractStart] = React.useState('');
  const [contractEnd, setContractEnd] = React.useState('');
  const [contractNotes, setContractNotes] = React.useState('');

  // Document attachment state
  const [docType, setDocType] = React.useState<EmployeeDocTypeDto>('CONTRACT');
  const [docTitleLo, setDocTitleLo] = React.useState('');
  const [docTitleEn, setDocTitleEn] = React.useState('');
  const [docConfidential, setDocConfidential] = React.useState(true);

  // Contact form state
  const [contactName, setContactName] = React.useState('');
  const [relationshipLo, setRelationshipLo] = React.useState('');
  const [relationshipEn, setRelationshipEn] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [isPrimaryContact, setIsPrimaryContact] = React.useState(false);

  const empQuery = useQuery({
    queryKey: ['hr-employee-detail', employeeId],
    queryFn: () => hrApi.getEmployee(employeeId),
    enabled: Boolean(employeeId) && hasPermission('hr:employee:view'),
  });

  const deptsQuery = useQuery({
    queryKey: ['hr-departments'],
    queryFn: () => hrApi.departments(),
    enabled: editOpen && hasPermission('hr:employee:update'),
  });
  const posQuery = useQuery({
    queryKey: ['hr-positions'],
    queryFn: () => hrApi.positions(),
    enabled: editOpen && hasPermission('hr:employee:update'),
  });
  const mgrsQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: editOpen && hasPermission('hr:employee:update'),
  });

  const emp = empQuery.data?.data;

  const leaveBalancesQuery = useQuery({
    queryKey: ['hr-employee-leave-balances', employeeId],
    queryFn: () => leaveApi.listBalances({ employeeId }),
    enabled: tab === 'leaveKpi' && Boolean(employeeId) && hasPermission('leave:request:view'),
  });

  const kpiQuery = useQuery({
    queryKey: ['hr-employee-kpis', emp?.employeeCode],
    queryFn: () => hrKpiApi.dashboard({ search: emp?.employeeCode, page: 1, pageSize: 10 }),
    enabled: tab === 'leaveKpi' && Boolean(emp?.employeeCode) && hasPermission('hr:kpi:view'),
  });

  const refreshDetail = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hr-employee-detail', employeeId] });
  };

  const handleDeactivate = async () => {
    setErrorMsg(null);
    try {
      await hrApi.deactivateEmployee(employeeId, deactivateReason.trim() || 'HR deactivation');
      setDeactivateOpen(false);
      setDeactivateReason('');
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleReactivate = async () => {
    setErrorMsg(null);
    try {
      await hrApi.reactivateEmployee(employeeId);
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAddContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await hrApi.addContract(employeeId, {
        contractNo: contractNo.trim(),
        contractType,
        startDate: contractStart,
        endDate: contractEnd || null,
        notes: contractNotes.trim() || null,
      });
      setContractOpen(false);
      setContractNo('');
      setContractStart('');
      setContractEnd('');
      setContractNotes('');
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleTerminateContract = async (contractId: string) => {
    setErrorMsg(null);
    try {
      await hrApi.updateContract(contractId, { status: 'TERMINATED' });
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAttachUploadedDoc = async (fileObjId: string, originalName: string) => {
    setErrorMsg(null);
    try {
      await hrApi.attachDocument(employeeId, {
        docType,
        titleLo: docTitleLo.trim() || originalName,
        titleEn: docTitleEn.trim() || originalName,
        fileObjectId: fileObjId,
        isConfidential: docConfidential,
      });
      setDocTitleLo('');
      setDocTitleEn('');
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleDownloadDoc = async (docId: string) => {
    setErrorMsg(null);
    try {
      const res = await hrApi.downloadDocument(docId);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await hrApi.addContact(employeeId, {
        contactName: contactName.trim(),
        relationshipLo: relationshipLo.trim(),
        relationshipEn: relationshipEn.trim(),
        phone: contactPhone.trim(),
        isEmergency: true,
        isPrimary: isPrimaryContact,
      });
      setContactOpen(false);
      setContactName('');
      setRelationshipLo('');
      setRelationshipEn('');
      setContactPhone('');
      await refreshDetail();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const historyTimelineItems: TimelineEntry[] = React.useMemo(
    () =>
      (emp?.employmentHistory ?? []).map((h) => ({
        id: h.id,
        title: `${h.eventType} (${h.effectiveDate})`,
        subtitle: [
          h.fromDepartmentCode || h.toDepartmentCode
            ? `${h.fromDepartmentCode ?? '-'} -> ${h.toDepartmentCode ?? '-'}`
            : null,
          h.note,
        ]
          .filter(Boolean)
          .join(' · '),
        actor: h.changedByUsername ?? undefined,
        timestampFormatted: formatVientianeTimestamp(h.createdAt, locale),
        status: h.toStatus === 'TERMINATED' ? 'DANGER' : 'INFO',
      })),
    [emp, locale],
  );

  return (
    <AppShell requiredPermission="hr:employee:view">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/hr">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold">
                  {emp ? (locale === 'lo' ? emp.fullNameLo : emp.fullNameEn) : t.app.loading}
                </h1>
                {emp ? (
                  <StatusBadge
                    status={emp.employmentStatus}
                    toneOverride={
                      emp.employmentStatus === 'ACTIVE'
                        ? 'success'
                        : emp.employmentStatus === 'PROBATION'
                          ? 'warning'
                          : emp.employmentStatus === 'TERMINATED' ||
                              emp.employmentStatus === 'SUSPENDED'
                            ? 'danger'
                            : 'info'
                    }
                    label={t.hr.statuses[emp.employmentStatus]}
                  />
                ) : null}
                {emp && !emp.canViewPii ? (
                  <Badge tone="warning">
                    <Lock className="h-3 w-3" />
                    <span>{t.hr.piiRestrictedBadge}</span>
                  </Badge>
                ) : null}
              </div>
              {emp ? (
                <p className="text-xs font-mono text-slate-500">
                  {emp.employeeCode} · {emp.departmentCode} ·{' '}
                  {(locale === 'lo' ? emp.positionTitleLo : emp.positionTitleEn) ?? '-'}
                </p>
              ) : null}
            </div>
          </div>

          {emp ? (
            <div className="flex flex-wrap gap-2">
              {hasPermission('hr:employee:update') ? (
                <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                  <Pencil className="h-4 w-4" />
                  <span>{t.hr.editEmployee}</span>
                </Button>
              ) : null}
              {hasPermission('hr:employee:delete') ? (
                emp.employmentStatus === 'TERMINATED' ? (
                  <Button variant="primary" size="sm" onClick={() => void handleReactivate()}>
                    <UserCheck className="h-4 w-4" />
                    <span>{t.hr.reactivateEmployee}</span>
                  </Button>
                ) : (
                  <Button variant="danger" size="sm" onClick={() => setDeactivateOpen(true)}>
                    <UserX className="h-4 w-4" />
                    <span>{t.hr.deactivateEmployee}</span>
                  </Button>
                )
              ) : null}
            </div>
          ) : null}
        </div>

        {errorMsg ? (
          <ErrorState
            title={t.components.states.errorTitle}
            description={errorMsg}
            retryLabel={t.components.states.retryButton}
            onRetry={() => void refreshDetail()}
          />
        ) : null}

        {empQuery.isLoading ? (
          <SkeletonLoader variant="card" rows={6} />
        ) : empQuery.isError ? (
          <ErrorState
            title={t.components.states.errorTitle}
            description={empQuery.error instanceof Error ? empQuery.error.message : undefined}
            retryLabel={t.components.states.retryButton}
            onRetry={() => void refreshDetail()}
          />
        ) : emp ? (
          <>
            {/* Tab Bar */}
            <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              {(
                [
                  ['overview', t.hr.detail.tabs.overview],
                  ['history', t.hr.detail.tabs.history],
                  ['contracts', t.hr.detail.tabs.contracts],
                  ['documents', t.hr.detail.tabs.documents],
                  ['contacts', t.hr.detail.tabs.contacts],
                  ['leaveKpi', locale === 'lo' ? 'ລາພັກ & KPI' : 'Leave & KPI'],
                ] as const
              ).map(([tabKey, label]) => (
                <Button
                  key={tabKey}
                  variant={tab === tabKey ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setTab(tabKey)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {tab === 'overview' ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <CardHeader>
                    <CardTitle className="text-base">{t.hr.detail.tabs.overview}</CardTitle>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs sm:text-sm">
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.fullNameLo}</p>
                      <p className="font-medium">{emp.fullNameLo}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.fullNameEn}</p>
                      <p className="font-medium">{emp.fullNameEn}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.department}</p>
                      <p className="font-medium">
                        {emp.departmentCode} ·{' '}
                        {locale === 'lo' ? emp.departmentNameLo : emp.departmentNameEn}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.manager}</p>
                      <p className="font-medium">
                        {emp.managerId ? (
                          <Link
                            href={`/hr/employees/${emp.managerId}`}
                            className="text-[#0057B8] hover:underline"
                          >
                            {emp.managerCode} ·{' '}
                            {locale === 'lo' ? emp.managerNameLo : emp.managerNameEn}
                          </Link>
                        ) : (
                          '-'
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.hireDate}</p>
                      <p className="font-mono">{emp.hireDate ?? '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.workEmail}</p>
                      <p>{emp.workEmail ?? '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.workPhone}</p>
                      <p>{emp.workPhone ?? '-'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t.hr.form.gender}</p>
                      <p>{emp.gender ? t.hr.genders[emp.gender] : '-'}</p>
                    </div>

                    {emp.canViewPii ? (
                      <>
                        <div>
                          <p className="text-xs text-slate-500">{t.hr.form.dateOfBirth}</p>
                          <p className="font-mono">{emp.dateOfBirth ?? '-'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">{t.hr.form.nationalId}</p>
                          <p className="font-mono">{emp.nationalId ?? '-'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">{t.hr.form.personalPhone}</p>
                          <p>{emp.personalPhone ?? '-'}</p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">{t.hr.form.salaryGradeNote}</p>
                          <p>{emp.salaryGradeNote ?? '-'}</p>
                        </div>
                        <div className="sm:col-span-2">
                          <p className="text-xs text-slate-500">{t.hr.form.addressLo}</p>
                          <p>{(locale === 'lo' ? emp.addressLo : emp.addressEn) ?? '-'}</p>
                        </div>
                      </>
                    ) : null}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      {t.hr.detail.directReports} ({emp.directReports.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {emp.directReports.length === 0 ? (
                      <EmptyState title={t.app.noData} className="py-6" />
                    ) : (
                      emp.directReports.map((dr) => (
                        <Link
                          key={dr.id}
                          href={`/hr/employees/${dr.id}`}
                          className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs hover:border-[#0EA5E9]"
                        >
                          <div>
                            <p className="font-semibold">
                              {dr.employeeCode} · {locale === 'lo' ? dr.fullNameLo : dr.fullNameEn}
                            </p>
                            <p className="text-slate-500">
                              {(locale === 'lo' ? dr.positionTitleLo : dr.positionTitleEn) ?? '-'}
                            </p>
                          </div>
                          <StatusBadge
                            status={dr.employmentStatus}
                            label={t.hr.statuses[dr.employmentStatus]}
                          />
                        </Link>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {tab === 'history' ? (
              <AuditTimeline
                title={t.hr.detail.tabs.history}
                items={historyTimelineItems}
                emptyLabel={t.components.timelines.empty}
              />
            ) : null}

            {tab === 'contracts' ? (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <History className="h-4 w-4 text-[#0057B8]" />
                    <span>{t.hr.detail.tabs.contracts}</span>
                  </CardTitle>
                  {hasPermission('hr:employee:update') ? (
                    <Button variant="primary" size="sm" onClick={() => setContractOpen(true)}>
                      <Plus className="h-4 w-4" />
                      <span>{t.hr.detail.addContract}</span>
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3">
                  {emp.contracts.length === 0 ? (
                    <EmptyState title={t.app.noData} />
                  ) : (
                    emp.contracts.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs"
                      >
                        <div>
                          <p className="font-mono font-semibold text-sm">{c.contractNo}</p>
                          <p className="text-slate-500">
                            {t.hr.contractTypes[c.contractType]} · {c.startDate} →{' '}
                            {c.endDate ?? '∞'}
                          </p>
                          {c.notes ? <p className="mt-1 text-slate-600">{c.notes}</p> : null}
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge
                            status={
                              c.status === 'EXPIRED' || c.status === 'TERMINATED'
                                ? 'LOCKED'
                                : c.status === 'EXPIRING_SOON'
                                  ? 'PENDING'
                                  : 'ACTIVE'
                            }
                            label={t.hr.contractStatuses[c.status]}
                          />
                          {hasPermission('hr:employee:update') && c.status !== 'TERMINATED' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleTerminateContract(c.id)}
                            >
                              {t.hr.detail.terminateContract}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            ) : null}

            {tab === 'documents' ? (
              <div className="space-y-6">
                {hasPermission('hr:employee:update') ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">{t.hr.detail.attachDocument}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <Select
                          value={docType}
                          onChange={(e) => setDocType(e.target.value as EmployeeDocTypeDto)}
                        >
                          {DOC_TYPES.map((dt) => (
                            <option key={dt} value={dt}>
                              {t.hr.docTypes[dt]}
                            </option>
                          ))}
                        </Select>
                        <Input
                          value={docTitleLo}
                          onChange={(e) => setDocTitleLo(e.target.value)}
                          placeholder={t.hr.detail.documentTitleLo}
                        />
                        <Input
                          value={docTitleEn}
                          onChange={(e) => setDocTitleEn(e.target.value)}
                          placeholder={t.hr.detail.documentTitleEn}
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={docConfidential}
                          onChange={(e) => setDocConfidential(e.target.checked)}
                          className="h-4 w-4 accent-[#0057B8]"
                        />
                        <span>{t.hr.detail.documentConfidential}</span>
                      </label>
                      <FileUploader
                        moduleCode="M02"
                        onUploaded={(fileObj) =>
                          void handleAttachUploadedDoc(fileObj.id, fileObj.originalName)
                        }
                      />
                    </CardContent>
                  </Card>
                ) : null}

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FileText className="h-4 w-4 text-[#0057B8]" />
                      <span>{t.hr.detail.tabs.documents}</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {emp.documents.length === 0 ? (
                      <EmptyState title={t.app.noData} />
                    ) : (
                      emp.documents.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold">
                              {locale === 'lo' ? doc.titleLo : doc.titleEn}
                            </p>
                            <p className="text-slate-500">
                              {t.hr.docTypes[doc.docType]} · {doc.originalName} (
                              {(doc.sizeBytes / 1024).toFixed(1)} KB)
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleDownloadDoc(doc.id)}
                            >
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                            {hasPermission('hr:employee:update') ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={async () => {
                                  await hrApi.deleteDocument(doc.id);
                                  await refreshDetail();
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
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

            {tab === 'contacts' ? (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Phone className="h-4 w-4 text-[#0057B8]" />
                    <span>{t.hr.detail.tabs.contacts}</span>
                  </CardTitle>
                  {hasPermission('hr:employee:update') && emp.canViewPii ? (
                    <Button variant="primary" size="sm" onClick={() => setContactOpen(true)}>
                      <Plus className="h-4 w-4" />
                      <span>{t.hr.detail.addContact}</span>
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-2">
                  {!emp.canViewPii ? (
                    <EmptyState title={t.hr.piiRestrictedBadge} />
                  ) : emp.contacts.length === 0 ? (
                    <EmptyState title={t.app.noData} />
                  ) : (
                    emp.contacts.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold">
                            {c.contactName} ({locale === 'lo' ? c.relationshipLo : c.relationshipEn}
                            )
                          </p>
                          <p className="font-mono text-slate-500">{c.phone}</p>
                        </div>
                        {hasPermission('hr:employee:update') ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              await hrApi.deleteContact(c.id);
                              await refreshDetail();
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        ) : null}
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            ) : null}

            {tab === 'leaveKpi' ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t.leave.tabs.balances}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {!hasPermission('leave:request:view') ? (
                      <EmptyState title={t.auth.unauthorizedTitle} />
                    ) : (leaveBalancesQuery.data?.data ?? []).length === 0 ? (
                      <EmptyState title={t.app.noData} />
                    ) : (
                      (leaveBalancesQuery.data?.data ?? []).map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                        >
                          <span className="font-medium">
                            {locale === 'lo' ? b.leaveTypeNameLo : b.leaveTypeNameEn}
                          </span>
                          <span className="font-mono font-bold text-[#0057B8] dark:text-sky-400">
                            {b.availableDays} / {b.entitledDays}d
                          </span>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle className="text-base">{t.hrKpi.title}</CardTitle>
                    {hasPermission('hr:kpi:view') ? (
                      <Link href="/hr/kpi">
                        <Button size="sm" variant="outline">
                          {t.nav.hrKpi}
                        </Button>
                      </Link>
                    ) : null}
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {!hasPermission('hr:kpi:view') ? (
                      <EmptyState title={t.auth.unauthorizedTitle} />
                    ) : (kpiQuery.data?.data.evaluations.items ?? []).filter(
                        (ev) => ev.employeeId === emp.id,
                      ).length === 0 ? (
                      <EmptyState title={t.app.noData} />
                    ) : (
                      (kpiQuery.data?.data.evaluations.items ?? [])
                        .filter((ev) => ev.employeeId === emp.id)
                        .map((ev) => (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                          >
                            <div>
                              <p className="font-mono font-semibold">{ev.evaluationCode}</p>
                              <p className="text-[11px] text-slate-500">{ev.cycleCode}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-[#0057B8]">
                                {ev.finalTotalScore ?? ev.selfTotalScore ?? '-'}
                              </span>
                              <StatusBadge status={ev.status} label={t.hrKpi.statuses[ev.status]} />
                            </div>
                          </div>
                        ))
                    )}
                  </CardContent>
                </Card>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {/* Edit Employee Dialog */}
      <FormDialog
        open={editOpen && Boolean(emp)}
        onClose={() => setEditOpen(false)}
        title={t.hr.editEmployee}
        closeLabel={t.app.cancel}
        maxWidthClass="max-w-3xl"
      >
        {emp ? (
          <EmployeeForm
            mode="edit"
            initialEmployee={emp}
            departments={deptsQuery.data?.data ?? []}
            positions={posQuery.data?.data ?? []}
            managers={mgrsQuery.data?.data ?? []}
            onSuccess={() => {
              setEditOpen(false);
              void refreshDetail();
            }}
            onCancel={() => setEditOpen(false)}
          />
        ) : null}
      </FormDialog>

      {/* Deactivate Confirmation */}
      <ConfirmationDialog
        open={deactivateOpen}
        onClose={() => setDeactivateOpen(false)}
        onConfirm={handleDeactivate}
        title={t.hr.deactivateEmployee}
        description={t.hr.deactivateReasonPrompt}
        confirmLabel={t.hr.deactivateEmployee}
        cancelLabel={t.app.cancel}
        variant="danger"
      >
        <Input
          value={deactivateReason}
          onChange={(e) => setDeactivateReason(e.target.value)}
          placeholder={t.hr.deactivateReasonPrompt}
        />
      </ConfirmationDialog>

      {/* Add Contract Dialog */}
      <FormDialog
        open={contractOpen}
        onClose={() => setContractOpen(false)}
        title={t.hr.detail.addContract}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleAddContract} className="space-y-3">
          <Input
            value={contractNo}
            onChange={(e) => setContractNo(e.target.value)}
            placeholder={t.hr.form.contractNo}
            required
          />
          <Select
            value={contractType}
            onChange={(e) => setContractType(e.target.value as ContractTypeDto)}
          >
            <option value="PERMANENT">{t.hr.contractTypes.PERMANENT}</option>
            <option value="FIXED_TERM">{t.hr.contractTypes.FIXED_TERM}</option>
            <option value="PROBATION">{t.hr.contractTypes.PROBATION}</option>
            <option value="CONSULTANT">{t.hr.contractTypes.CONSULTANT}</option>
          </Select>
          <Input
            type="date"
            value={contractStart}
            onChange={(e) => setContractStart(e.target.value)}
            required
          />
          <Input type="date" value={contractEnd} onChange={(e) => setContractEnd(e.target.value)} />
          <Input
            value={contractNotes}
            onChange={(e) => setContractNotes(e.target.value)}
            placeholder={t.hr.form.contractNotes}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setContractOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Add Contact Dialog */}
      <FormDialog
        open={contactOpen}
        onClose={() => setContactOpen(false)}
        title={t.hr.detail.addContact}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleAddContact} className="space-y-3">
          <Input
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder={t.hr.detail.contactName}
            required
          />
          <Input
            value={relationshipLo}
            onChange={(e) => setRelationshipLo(e.target.value)}
            placeholder={t.hr.detail.relationshipLo}
            required
          />
          <Input
            value={relationshipEn}
            onChange={(e) => setRelationshipEn(e.target.value)}
            placeholder={t.hr.detail.relationshipEn}
            required
          />
          <Input
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            placeholder={t.hr.detail.contactPhone}
            required
          />
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={isPrimaryContact}
              onChange={(e) => setIsPrimaryContact(e.target.checked)}
              className="h-4 w-4 accent-[#0057B8]"
            />
            <span>{t.hr.detail.isPrimary}</span>
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setContactOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </AppShell>
  );
}

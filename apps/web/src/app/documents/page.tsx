'use client';

import Image from 'next/image';
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  DocumentConfidentialityDto,
  DocumentDirectionDto,
  DocumentQrTokenIssueDto,
  DocumentQrVerifyResultDto,
  DocumentRowDto,
  DocumentRoutingDirectiveDto,
  FileObjectDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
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
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FolderArchive,
  Lock,
  Plus,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import {
  ApiClientError,
  documentsApi,
  downloadProtectedExport,
  resolveStorageUrl,
} from '@/lib/api';

type DetailSubTab = 'versions' | 'routing' | 'audit' | 'preview';

const DOC_STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  REVIEWING: 'warning',
  APPROVED: 'success',
  DISPATCHED: 'success',
  RETURNED: 'warning',
  REJECTED: 'danger',
  ARCHIVED: 'neutral',
  CLEAN: 'success',
  PENDING: 'warning',
  INFECTED: 'danger',
  REJECTED_SCAN: 'danger',
  SECRET: 'danger',
  CONFIDENTIAL: 'warning',
  DEPARTMENT_RESTRICTED: 'info',
  INTERNAL: 'neutral',
  PUBLIC: 'success',
};

function DocumentsDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'createdAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M05');
  const pageSize = 15;

  const [directionFilter, setDirectionFilter] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('');
  const [confFilter, setConfFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [overdueOnly, setOverdueOnly] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = React.useState<string | null>(null);

  // Selected Document Detail Modal
  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(null);
  const [detailTab, setDetailTab] = React.useState<DetailSubTab>('versions');
  const [previewBlobUrl, setPreviewBlobUrl] = React.useState<string | null>(null);
  const [issuedQr, setIssuedQr] = React.useState<DocumentQrTokenIssueDto | null>(null);
  const [acting, setActing] = React.useState(false);

  // Register New Document Modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newDir, setNewDir] = React.useState<DocumentDirectionDto>('INCOMING');
  const [newCatId, setNewCatId] = React.useState('');
  const [newConf, setNewConf] = React.useState<DocumentConfidentialityDto>('INTERNAL');
  const [newDeptId, setNewDeptId] = React.useState('');
  const [newTitleLo, setNewTitleLo] = React.useState('');
  const [newTitleEn, setNewTitleEn] = React.useState('');
  const [newSummary, setNewSummary] = React.useState('');
  const [newExternalParty, setNewExternalParty] = React.useState('');
  const [newExternalRef, setNewExternalRef] = React.useState('');
  const [newDocDate, setNewDocDate] = React.useState(todayStr);
  const [newKeywords, setNewKeywords] = React.useState('');
  const [newPrimaryFile, setNewPrimaryFile] = React.useState<FileObjectDto | null>(null);
  const [newSubmitApproval, setNewSubmitApproval] = React.useState(false);

  // Upload Version Modal
  const [versionOpen, setVersionOpen] = React.useState(false);
  const [versionFile, setVersionFile] = React.useState<FileObjectDto | null>(null);
  const [versionNote, setVersionNote] = React.useState('');

  // Route Modal
  const [routeOpen, setRouteOpen] = React.useState(false);
  const [routeDeptId, setRouteDeptId] = React.useState('');
  const [routeEmpId, setRouteEmpId] = React.useState('');
  const [routeDirective, setRouteDirective] =
    React.useState<DocumentRoutingDirectiveDto>('FOR_ACTION');
  const [routeNote, setRouteNote] = React.useState('');

  // Archive Modal
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [archiveCode, setArchiveCode] = React.useState('');
  const [archiveLocation, setArchiveLocation] = React.useState('');
  const [archiveYears, setArchiveYears] = React.useState('5');

  // Verify QR Modal
  const [verifyOpen, setVerifyOpen] = React.useState(false);
  const [verifyTokenInput, setVerifyTokenInput] = React.useState('');
  const [verifyResult, setVerifyResult] = React.useState<DocumentQrVerifyResultDto | null>(null);

  // Registry Config Modal
  const [registryOpen, setRegistryOpen] = React.useState(false);
  const [regCode, setRegCode] = React.useState('REG_OUT_CUSTOM');
  const [regDirection, setRegDirection] = React.useState<DocumentDirectionDto>('OUTGOING');
  const [regPattern, setRegPattern] = React.useState('LHSE/{DEPT}/{YYYY}-{SEQ}');
  const [regNameLo, setRegNameLo] = React.useState('ປຶ້ມທະບຽນພິເສດ');
  const [regNameEn, setRegNameEn] = React.useState('Custom Numbering Book');

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const docId = params.get('documentId');
    const vToken = params.get('verifyToken');
    if (docId) setSelectedDocId(docId);
    if (vToken) {
      setVerifyTokenInput(vToken);
      setVerifyOpen(true);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const dashboardQuery = useQuery({
    queryKey: [
      'documents-dashboard',
      filters.from,
      filters.to,
      filters.departmentId,
      filters.search,
      filters.page,
      filters.sortBy,
      filters.sortDir,
      directionFilter,
      categoryFilter,
      confFilter,
      statusFilter,
      overdueOnly,
    ],
    queryFn: () =>
      documentsApi.dashboard({
        from: filters.from,
        to: filters.to,
        departmentId: filters.departmentId,
        q: filters.search,
        page: filters.page,
        pageSize,
        sortBy: filters.sortBy,
        sortDir: filters.sortDir,
        direction: directionFilter,
        categoryId: categoryFilter,
        confidentiality: confFilter,
        status: statusFilter,
        overdueOnly: overdueOnly ? 'true' : undefined,
      }),
    enabled: hasPermission('documents:record:view'),
  });

  const detailQuery = useQuery({
    queryKey: ['document-detail', selectedDocId],
    queryFn: () => documentsApi.getDetail(selectedDocId!),
    enabled: Boolean(selectedDocId),
  });

  const payload = dashboardQuery.data?.data;
  const detail = detailQuery.data?.data;

  React.useEffect(() => {
    if (payload && !newCatId && payload.categories[0]) {
      setNewCatId(payload.categories[0].id);
    }
    if (payload && !newDeptId && payload.departments[0]) {
      setNewDeptId(payload.departments[0].id);
    }
  }, [payload, newCatId, newDeptId]);

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['documents-dashboard'] });
    if (selectedDocId) {
      await queryClient.invalidateQueries({ queryKey: ['document-detail', selectedDocId] });
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setBannerError(null);
    try {
      await downloadProtectedExport(
        '/documents/export',
        {
          format,
          locale,
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
          ...(directionFilter ? { direction: directionFilter } : {}),
          ...(categoryFilter ? { categoryId: categoryFilter } : {}),
          ...(confFilter ? { confidentiality: confFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(filters.search ? { q: filters.search } : {}),
        },
        `moffice-documents.${format}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setActing(true);
    setBannerError(null);
    try {
      const res = await documentsApi.create({
        direction: newDir,
        categoryId: newCatId,
        confidentiality: newConf,
        ...(newDeptId ? { ownerDepartmentId: newDeptId } : {}),
        titleLo: newTitleLo.trim(),
        titleEn: newTitleEn.trim(),
        summaryLo: newSummary.trim() || null,
        summaryEn: newSummary.trim() || null,
        externalParty: newExternalParty.trim() || null,
        externalRefNumber: newExternalRef.trim() || null,
        documentDate: newDocDate,
        metadataKeywords: newKeywords.trim() || null,
        ...(newPrimaryFile ? { primaryFileObjectId: newPrimaryFile.id } : {}),
        submitForApproval: newSubmitApproval,
      });
      setCreateOpen(false);
      setNewTitleLo('');
      setNewTitleEn('');
      setNewSummary('');
      setNewExternalParty('');
      setNewExternalRef('');
      setNewKeywords('');
      setNewPrimaryFile(null);
      setBannerSuccess(`${res.data.registryNumber} registered.`);
      setSelectedDocId(res.data.id);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Create document failed');
    } finally {
      setActing(false);
    }
  };

  const handleLoadPdfPreview = async () => {
    if (!detail) return;
    setBannerError(null);
    try {
      const blob = await documentsApi.fetchPreviewBlob(detail.id);
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      const url = URL.createObjectURL(blob);
      setPreviewBlobUrl(url);
      setDetailTab('preview');
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'PDF preview unavailable');
    }
  };

  const handleDownloadSigned = async () => {
    if (!detail) return;
    setBannerError(null);
    try {
      const res = await documentsApi.downloadSigned(detail.id);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'Download denied');
    }
  };

  const handleIssueQr = async () => {
    if (!detail) return;
    setBannerError(null);
    try {
      const res = await documentsApi.issueQrToken(detail.id, 72);
      setIssuedQr(res.data);
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'QR token generation failed');
    }
  };

  const handleVerifyQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setVerifyResult(null);
    try {
      const res = await documentsApi.verifyQrToken(verifyTokenInput.trim());
      setVerifyResult(res.data);
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : 'QR verification failed');
    }
  };

  const columns = React.useMemo<ColumnDef<DocumentRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'registryNumber',
        header: t.documents.fields.registryNumber,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => {
              setIssuedQr(null);
              setPreviewBlobUrl(null);
              setDetailTab('versions');
              setSelectedDocId(row.original.id);
            }}
            className="text-left font-mono text-xs font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
          >
            {row.original.registryNumber}
          </button>
        ),
      },
      {
        accessorKey: 'direction',
        header: t.documents.fields.direction,
        cell: ({ row }) => (
          <Badge tone="info">
            {t.documents.directions[row.original.direction] ?? row.original.direction}
          </Badge>
        ),
      },
      {
        accessorKey: 'titleEn',
        header: t.documents.fields.title,
        cell: ({ row }) => (
          <div className="max-w-xs">
            <div className="truncate font-medium">
              {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {locale === 'lo' ? row.original.categoryNameLo : row.original.categoryNameEn} ·{' '}
              {row.original.ownerDepartmentCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'confidentiality',
        header: t.documents.fields.confidentiality,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.confidentiality}
            toneOverride={DOC_STATUS_TONE[row.original.confidentiality] ?? 'neutral'}
            label={
              t.documents.confidentiality[row.original.confidentiality] ??
              row.original.confidentiality
            }
          />
        ),
      },
      {
        accessorKey: 'documentDate',
        header: t.documents.fields.documentDate,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.documentDate}</span>,
      },
      {
        accessorKey: 'status',
        header: t.app.actions,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge
              status={row.original.status}
              toneOverride={DOC_STATUS_TONE[row.original.status] ?? 'neutral'}
              label={t.documents.statuses[row.original.status] ?? row.original.status}
            />
            {row.original.isOverdue ? <Badge tone="danger">OVERDUE</Badge> : null}
          </div>
        ),
      },
    ],
    [locale, t],
  );

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200 flex items-center gap-2">
        <Lock className="h-4 w-4 shrink-0 text-[#0057B8]" />
        <span>{t.documents.securityNotice}</span>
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
        title={t.documents.title}
        subtitle={t.documents.subtitle}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        onRefresh={() => void refreshAll()}
        isLoading={dashboardQuery.isLoading}
        isFetching={dashboardQuery.isFetching}
        error={dashboardQuery.error instanceof Error ? dashboardQuery.error.message : null}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.documents.kpis.total },
            { id: 'charts-volume', label: t.documents.charts.volumeByMonth },
            { id: 'charts-category', label: t.documents.charts.byCategory },
            { id: 'charts-department', label: t.documents.charts.byDepartment },
            { id: 'charts-processing', label: t.documents.charts.processingTime },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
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
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('documents:record:create') ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.documents.actions.registerNew}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => setVerifyOpen(true)}>
              <QrCode className="mr-1.5 h-3.5 w-3.5" />
              {t.documents.actions.verifyQr}
            </Button>
            {hasPermission('documents:record:manage') ? (
              <Button size="sm" variant="outline" onClick={() => setRegistryOpen(true)}>
                <FolderArchive className="mr-1.5 h-3.5 w-3.5" />
                {t.documents.actions.configureRegistries}
              </Button>
            ) : null}
            {hasPermission('documents:record:export') ? (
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
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value)}
              className="w-40"
            >
              <option value="">{t.documents.fields.direction}</option>
              {(Object.keys(t.documents.directions) as DocumentDirectionDto[]).map((d) => (
                <option key={d} value={d}>
                  {t.documents.directions[d]}
                </option>
              ))}
            </Select>
            <Select
              value={confFilter}
              onChange={(e) => setConfFilter(e.target.value)}
              className="w-44"
            >
              <option value="">{t.documents.fields.confidentiality}</option>
              {(Object.keys(t.documents.confidentiality) as DocumentConfidentialityDto[]).map(
                (c) => (
                  <option key={c} value={c}>
                    {t.documents.confidentiality[c]}
                  </option>
                ),
              )}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-40"
            >
              <option value="">{t.approvals.fields.status}</option>
              {Object.entries(t.documents.statuses).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            {directionFilter ||
            categoryFilter ||
            confFilter ||
            statusFilter ||
            overdueOnly ||
            filters.departmentId ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDirectionFilter('');
                  setCategoryFilter('');
                  setConfFilter('');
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
          payload && prefs.isWidgetVisible('kpis') ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <KpiCard
                id="kpi-doc-total"
                label={t.documents.kpis.total}
                value={payload.summary.totalDocumentsCount}
                locale={locale}
                icon={<FileText className="h-4 w-4" />}
                onDrillDown={() => setStatusFilter('')}
              />
              <KpiCard
                id="kpi-doc-io"
                label={`${t.documents.kpis.incoming} / ${t.documents.kpis.outgoing}`}
                value={`${payload.summary.incomingCount} / ${payload.summary.outgoingCount}`}
                locale={locale}
                icon={<Share2 className="h-4 w-4" />}
                onDrillDown={() =>
                  setDirectionFilter((prev) => (prev === 'INCOMING' ? 'OUTGOING' : 'INCOMING'))
                }
              />
              <KpiCard
                id="kpi-doc-pending"
                label={t.documents.kpis.pendingReview}
                value={payload.summary.pendingReviewCount}
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                onDrillDown={() => setStatusFilter('REVIEWING')}
              />
              <KpiCard
                id="kpi-doc-approved"
                label={t.documents.kpis.approved}
                value={payload.summary.approvedCount}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                onDrillDown={() => setStatusFilter('APPROVED')}
              />
              <KpiCard
                id="kpi-doc-overdue"
                label={t.documents.kpis.overdue}
                value={payload.summary.overdueCount}
                locale={locale}
                icon={<AlertTriangle className="h-4 w-4" />}
                onDrillDown={() => setOverdueOnly((prev) => !prev)}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {prefs.isWidgetVisible('charts-volume') ? (
                <StackedBarChart
                  title={t.documents.charts.volumeByMonth}
                  categories={payload.charts.volumeByMonth.map((m) => m.month)}
                  series={[
                    {
                      name: t.documents.directions.INCOMING,
                      data: payload.charts.volumeByMonth.map((m) => m.incoming),
                      color: '#0057B8',
                    },
                    {
                      name: t.documents.directions.OUTGOING,
                      data: payload.charts.volumeByMonth.map((m) => m.outgoing),
                      color: '#0EA5E9',
                    },
                    {
                      name: t.documents.directions.INTERNAL_MEMO,
                      data: payload.charts.volumeByMonth.map((m) => m.internalMemo),
                      color: '#10B981',
                    },
                  ]}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-category') ? (
                <DonutChart
                  title={t.documents.charts.byCategory}
                  data={payload.charts.byCategory.map((c) => ({
                    name: locale === 'lo' ? c.nameLo : c.nameEn,
                    value: c.value,
                  }))}
                  onPointClick={({ dataIndex }) => {
                    const cat = payload.categories[dataIndex];
                    if (cat) setCategoryFilter((prev) => (prev === cat.id ? '' : cat.id));
                  }}
                  activeFilterBadge={categoryFilter || null}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-department') ? (
                <BarChart
                  title={t.documents.charts.byDepartment}
                  categories={payload.charts.byDepartment.map((d) => d.code)}
                  data={payload.charts.byDepartment.map((d) => ({
                    name: d.code,
                    value: d.value,
                    color: d.overdue > 0 ? '#F59E0B' : '#0057B8',
                  }))}
                  onPointClick={({ dataIndex }) => {
                    const dept = payload.charts.byDepartment[dataIndex];
                    if (dept) {
                      updateFilters({
                        departmentId:
                          filters.departmentId === dept.departmentId ? '' : dept.departmentId,
                        page: 1,
                      });
                    }
                  }}
                  activeFilterBadge={filters.departmentId || null}
                />
              ) : null}
              {prefs.isWidgetVisible('charts-processing') ? (
                <BarChart
                  title={t.documents.charts.processingTime}
                  horizontal
                  categories={payload.charts.processingTimeByCategory.map((c) =>
                    locale === 'lo' ? c.nameLo : c.nameEn,
                  )}
                  data={payload.charts.processingTimeByCategory.map((c) => ({
                    name: locale === 'lo' ? c.nameLo : c.nameEn,
                    value: c.avgHours,
                    color: '#0EA5E9',
                  }))}
                />
              ) : null}
            </div>
          ) : null
        }
      >
        <DataTable
          data={payload?.table.items ?? []}
          columns={columns}
          page={payload?.table.page ?? 1}
          pageSize={pageSize}
          total={payload?.table.total ?? 0}
          onPageChange={(nextPage) => updateFilters({ page: nextPage })}
          searchValue={filters.search}
          onSearchChange={(q) => updateFilters({ search: q, page: 1 })}
          sortableColumnIds={['registryNumber', 'documentDate', 'status']}
          sortBy={filters.sortBy}
          sortDir={filters.sortDir}
          onSortChange={(col, dir) => updateFilters({ sortBy: col, sortDir: dir, page: 1 })}
          isLoading={dashboardQuery.isLoading}
        />
      </DashboardLayout>

      {/* Register New Document Modal */}
      <FormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t.documents.actions.registerNew}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleCreateDocument(e)} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <Select
              value={newDir}
              onChange={(e) => setNewDir(e.target.value as DocumentDirectionDto)}
            >
              {(Object.keys(t.documents.directions) as DocumentDirectionDto[]).map((d) => (
                <option key={d} value={d}>
                  {t.documents.directions[d]}
                </option>
              ))}
            </Select>
            <Select
              value={newConf}
              onChange={(e) => setNewConf(e.target.value as DocumentConfidentialityDto)}
            >
              {(Object.keys(t.documents.confidentiality) as DocumentConfidentialityDto[]).map(
                (c) => (
                  <option key={c} value={c}>
                    {t.documents.confidentiality[c]}
                  </option>
                ),
              )}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select value={newCatId} onChange={(e) => setNewCatId(e.target.value)}>
              {payload?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {locale === 'lo' ? c.nameLo : c.nameEn}
                </option>
              ))}
            </Select>
            <DepartmentFilter
              value={newDeptId}
              onChange={setNewDeptId}
              departments={payload?.departments ?? []}
              locale={locale}
              allLabel={t.documents.fields.department}
            />
          </div>
          <Input
            required
            value={newTitleLo}
            onChange={(e) => setNewTitleLo(e.target.value)}
            placeholder="Title (Lao)"
          />
          <Input
            required
            value={newTitleEn}
            onChange={(e) => setNewTitleEn(e.target.value)}
            placeholder="Title (English)"
          />
          <Input
            value={newSummary}
            onChange={(e) => setNewSummary(e.target.value)}
            placeholder={t.approvals.fields.comment}
          />
          <div className="grid grid-cols-3 gap-2">
            <Input type="date" value={newDocDate} onChange={(e) => setNewDocDate(e.target.value)} />
            <Input
              value={newExternalParty}
              onChange={(e) => setNewExternalParty(e.target.value)}
              placeholder={t.documents.fields.externalParty}
            />
            <Input
              value={newExternalRef}
              onChange={(e) => setNewExternalRef(e.target.value)}
              placeholder={t.documents.fields.externalRef}
            />
          </div>
          <Input
            value={newKeywords}
            onChange={(e) => setNewKeywords(e.target.value)}
            placeholder={t.documents.fields.keywords}
          />
          <FileUploader moduleCode="M05" onUploaded={(f) => setNewPrimaryFile(f)} />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={newSubmitApproval}
              onChange={(e) => setNewSubmitApproval(e.target.checked)}
            />
            <span>{t.documents.actions.submitApproval}</span>
          </label>
          <Button type="submit" disabled={acting}>
            {t.documents.actions.registerNew}
          </Button>
        </form>
      </FormDialog>

      {/* Document Detail Modal */}
      <FormDialog
        open={Boolean(selectedDocId)}
        onClose={() => {
          setSelectedDocId(null);
          setIssuedQr(null);
          if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
          setPreviewBlobUrl(null);
        }}
        title={
          detail
            ? `${detail.registryNumber} · ${locale === 'lo' ? detail.titleLo : detail.titleEn}`
            : '...'
        }
        closeLabel={t.app.close}
      >
        {detail ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <div>
                <span className="text-slate-500">{t.documents.fields.direction}:</span>{' '}
                <strong>{t.documents.directions[detail.direction]}</strong>
              </div>
              <div>
                <span className="text-slate-500">{t.documents.fields.confidentiality}:</span>{' '}
                <StatusBadge
                  status={detail.confidentiality}
                  toneOverride={DOC_STATUS_TONE[detail.confidentiality] ?? 'neutral'}
                  label={t.documents.confidentiality[detail.confidentiality]}
                />
              </div>
              <div>
                <span className="text-slate-500">{t.documents.fields.department}:</span>{' '}
                <strong>{detail.ownerDepartmentCode}</strong>
              </div>
              <div>
                <span className="text-slate-500">{t.documents.fields.malwareScan}:</span>{' '}
                <StatusBadge
                  status={detail.malwareScanStatus}
                  toneOverride={DOC_STATUS_TONE[detail.malwareScanStatus] ?? 'neutral'}
                  label={detail.malwareScanStatus}
                />
              </div>
            </div>

            {/* Workflow Action Buttons */}
            <div className="flex flex-wrap gap-2">
              {detail.canCallerSubmit ? (
                <Button
                  size="sm"
                  disabled={acting}
                  onClick={() => void documentsApi.submit(detail.id).then(() => refreshAll())}
                >
                  <Send className="mr-1 h-3.5 w-3.5" />
                  {detail.status === 'RETURNED'
                    ? t.documents.actions.resubmit
                    : t.documents.actions.submitApproval}
                </Button>
              ) : null}
              {detail.canCallerEdit ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setVersionOpen(true)}>
                    <Upload className="mr-1 h-3.5 w-3.5" />
                    {t.documents.actions.uploadVersion}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setRouteOpen(true)}>
                    <Share2 className="mr-1 h-3.5 w-3.5" />
                    {t.documents.actions.routeDocument}
                  </Button>
                </>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void documentsApi
                    .acknowledge(detail.id, 'Acknowledged in M05')
                    .then(() => refreshAll())
                }
              >
                <FileCheck2 className="mr-1 h-3.5 w-3.5" />
                {t.documents.actions.markReadAck}
              </Button>
              {detail.canCallerDispatch ? (
                <Button
                  size="sm"
                  onClick={() => void documentsApi.dispatch(detail.id).then(() => refreshAll())}
                >
                  {t.documents.actions.dispatchDocument}
                </Button>
              ) : null}
              {detail.canCallerArchive ? (
                <Button size="sm" variant="outline" onClick={() => setArchiveOpen(true)}>
                  <Archive className="mr-1 h-3.5 w-3.5" />
                  {t.documents.actions.archiveDocument}
                </Button>
              ) : null}
              {detail.canCallerDownload && detail.primaryMimeType === 'application/pdf' ? (
                <Button size="sm" variant="outline" onClick={() => void handleLoadPdfPreview()}>
                  <Eye className="mr-1 h-3.5 w-3.5" />
                  {t.documents.actions.previewPdf}
                </Button>
              ) : null}
              {detail.canCallerDownload ? (
                <Button size="sm" variant="outline" onClick={() => void handleDownloadSigned()}>
                  <Download className="mr-1 h-3.5 w-3.5" />
                  {t.documents.actions.downloadPrivate}
                </Button>
              ) : null}
              {detail.canCallerGenerateQr ? (
                <Button size="sm" variant="outline" onClick={() => void handleIssueQr()}>
                  <QrCode className="mr-1 h-3.5 w-3.5" />
                  {t.documents.actions.generateQr}
                </Button>
              ) : null}
            </div>

            {issuedQr ? (
              <Card>
                <CardContent className="pt-3 flex flex-wrap items-center gap-4">
                  <Image
                    src={issuedQr.qrSvgDataUrl}
                    alt={issuedQr.registryNumber}
                    width={96}
                    height={96}
                    unoptimized
                    className="h-24 w-24 rounded border bg-white p-1"
                  />
                  <div className="space-y-1">
                    <div className="font-mono font-semibold">{issuedQr.token}</div>
                    <div className="text-[11px] text-amber-700 dark:text-amber-300">
                      {t.documents.confidentialQrBlocked}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            <div className="flex flex-wrap gap-1.5 border-b pb-2">
              {(['versions', 'routing', 'audit', 'preview'] as DetailSubTab[]).map((tab) => (
                <Button
                  key={tab}
                  size="sm"
                  variant={detailTab === tab ? 'primary' : 'outline'}
                  onClick={() => setDetailTab(tab)}
                >
                  {tab.toUpperCase()}
                </Button>
              ))}
            </div>

            {detailTab === 'versions' && (
              <div className="space-y-2">
                {detail.versions.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between rounded-lg border p-2.5"
                  >
                    <div>
                      <div className="font-semibold">
                        v{v.versionNo} · {v.fileName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {v.changeNote} · SHA-256: {v.sha256?.slice(0, 12) ?? '-'} ·{' '}
                        {v.malwareScannerEngine}
                      </div>
                    </div>
                    <StatusBadge
                      status={v.malwareScanStatus}
                      toneOverride={DOC_STATUS_TONE[v.malwareScanStatus] ?? 'neutral'}
                      label={v.malwareScanStatus}
                    />
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'routing' && (
              <div className="space-y-2">
                {detail.recipients.map((rec) => (
                  <div key={rec.id} className="rounded-lg border p-2.5 flex justify-between">
                    <div>
                      <span className="font-semibold">
                        {rec.recipientNameEn ?? rec.recipientDepartmentCode ?? '-'}
                      </span>
                      {rec.acknowledgmentNote ? (
                        <div className="text-[11px] text-slate-500">{rec.acknowledgmentNote}</div>
                      ) : null}
                    </div>
                    <Badge tone={rec.isAcknowledged ? 'success' : 'warning'}>
                      {rec.isAcknowledged ? 'ACKNOWLEDGED' : rec.isRead ? 'READ' : 'PENDING'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'audit' && (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {detail.accessLogs.map((log) => (
                  <div key={log.id} className="rounded border px-2.5 py-1.5 flex justify-between">
                    <span>
                      <strong>{log.accessType}</strong> ·{' '}
                      {locale === 'lo' ? log.userNameLo : log.userNameEn} ({log.reason ?? 'ok'})
                    </span>
                    <span className="font-mono text-[11px]">
                      {formatVientianeTimestamp(log.accessedAtUtc, locale)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {detailTab === 'preview' && (
              <div>
                {previewBlobUrl ? (
                  <iframe
                    src={previewBlobUrl}
                    title={detail.registryNumber}
                    className="h-96 w-full rounded-xl border"
                  />
                ) : (
                  <Button size="sm" onClick={() => void handleLoadPdfPreview()}>
                    <Eye className="mr-1 h-3.5 w-3.5" />
                    {t.documents.actions.previewPdf}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : null}
      </FormDialog>

      {/* Upload New Version Modal */}
      <FormDialog
        open={versionOpen}
        onClose={() => setVersionOpen(false)}
        title={t.documents.actions.uploadVersion}
        closeLabel={t.app.close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!detail || !versionFile) return;
            void documentsApi
              .addVersion(detail.id, { fileObjectId: versionFile.id, changeNote: versionNote })
              .then(() => {
                setVersionOpen(false);
                setVersionFile(null);
                setVersionNote('');
                return refreshAll();
              })
              .catch((err) =>
                setBannerError(err instanceof ApiClientError ? err.message : 'Failed'),
              );
          }}
          className="space-y-3 text-xs"
        >
          <Input
            required
            value={versionNote}
            onChange={(e) => setVersionNote(e.target.value)}
            placeholder={t.approvals.fields.changeSummary}
          />
          <FileUploader moduleCode="M05" onUploaded={(f) => setVersionFile(f)} />
          <Button type="submit" disabled={!versionFile}>
            {t.documents.actions.uploadVersion}
          </Button>
        </form>
      </FormDialog>

      {/* Route Document Modal */}
      <FormDialog
        open={routeOpen}
        onClose={() => setRouteOpen(false)}
        title={t.documents.actions.routeDocument}
        closeLabel={t.app.close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!detail) return;
            void documentsApi
              .route(detail.id, {
                toDepartmentIds: routeDeptId ? [routeDeptId] : [],
                toEmployeeIds: routeEmpId ? [routeEmpId] : [],
                directive: routeDirective,
                note: routeNote || null,
              })
              .then(() => {
                setRouteOpen(false);
                setRouteNote('');
                return refreshAll();
              })
              .catch((err) =>
                setBannerError(err instanceof ApiClientError ? err.message : 'Route failed'),
              );
          }}
          className="space-y-3 text-xs"
        >
          <DepartmentFilter
            value={routeDeptId}
            onChange={setRouteDeptId}
            departments={payload?.departments ?? []}
            locale={locale}
            allLabel="Target Department (Optional)"
          />
          <Select value={routeEmpId} onChange={(e) => setRouteEmpId(e.target.value)}>
            <option value="">Target Staff Member (Optional)</option>
            {payload?.employeesForRouting.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn} (
                {emp.departmentCode})
              </option>
            ))}
          </Select>
          <Select
            value={routeDirective}
            onChange={(e) => setRouteDirective(e.target.value as DocumentRoutingDirectiveDto)}
          >
            {(Object.keys(t.documents.directives) as DocumentRoutingDirectiveDto[]).map((d) => (
              <option key={d} value={d}>
                {t.documents.directives[d]}
              </option>
            ))}
          </Select>
          <Input
            value={routeNote}
            onChange={(e) => setRouteNote(e.target.value)}
            placeholder={t.approvals.fields.comment}
          />
          <Button type="submit">{t.documents.actions.routeDocument}</Button>
        </form>
      </FormDialog>

      {/* Archive Document Modal */}
      <FormDialog
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        title={t.documents.actions.archiveDocument}
        closeLabel={t.app.close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!detail) return;
            void documentsApi
              .archive(detail.id, {
                archiveCode: archiveCode || null,
                physicalLocation: archiveLocation || null,
                retentionYears: Number(archiveYears) || 5,
              })
              .then(() => {
                setArchiveOpen(false);
                return refreshAll();
              })
              .catch((err) =>
                setBannerError(err instanceof ApiClientError ? err.message : 'Archive failed'),
              );
          }}
          className="space-y-3 text-xs"
        >
          <Input
            value={archiveCode}
            onChange={(e) => setArchiveCode(e.target.value)}
            placeholder={t.documents.fields.archiveCode}
          />
          <Input
            value={archiveLocation}
            onChange={(e) => setArchiveLocation(e.target.value)}
            placeholder={t.documents.fields.physicalLocation}
          />
          <Input
            type="number"
            min={1}
            value={archiveYears}
            onChange={(e) => setArchiveYears(e.target.value)}
            placeholder="Retention Years"
          />
          <Button type="submit">{t.documents.actions.archiveDocument}</Button>
        </form>
      </FormDialog>

      {/* Verify QR Modal */}
      <FormDialog
        open={verifyOpen}
        onClose={() => {
          setVerifyOpen(false);
          setVerifyResult(null);
        }}
        title={t.documents.actions.verifyQr}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleVerifyQr(e)} className="space-y-3 text-xs">
          <Input
            required
            value={verifyTokenInput}
            onChange={(e) => setVerifyTokenInput(e.target.value)}
            placeholder="MDOQ..."
          />
          <Button type="submit">
            <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
            {t.documents.actions.verifyQr}
          </Button>
          {verifyResult ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-xs font-semibold text-emerald-700">
                  VERIFIED · {verifyResult.registryNumber}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1">
                <div>{locale === 'lo' ? verifyResult.titleLo : verifyResult.titleEn}</div>
                <div className="text-slate-500">
                  {verifyResult.status} · {verifyResult.confidentiality} · Verify count:{' '}
                  {verifyResult.verifyCount}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </form>
      </FormDialog>

      {/* Configure Registry Modal */}
      <FormDialog
        open={registryOpen}
        onClose={() => setRegistryOpen(false)}
        title={t.documents.actions.configureRegistries}
        closeLabel={t.app.close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void documentsApi
              .upsertRegistry({
                code: regCode,
                direction: regDirection,
                nameLo: regNameLo,
                nameEn: regNameEn,
                prefixPattern: regPattern,
                fiscalYear: new Date().getUTCFullYear(),
                padLength: 4,
              })
              .then(() => {
                setRegistryOpen(false);
                return refreshAll();
              })
              .catch((err) =>
                setBannerError(
                  err instanceof ApiClientError ? err.message : 'Save registry failed',
                ),
              );
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={regCode}
              onChange={(e) => setRegCode(e.target.value)}
              placeholder="REG_CODE"
            />
            <Select
              value={regDirection}
              onChange={(e) => setRegDirection(e.target.value as DocumentDirectionDto)}
            >
              {(Object.keys(t.documents.directions) as DocumentDirectionDto[]).map((d) => (
                <option key={d} value={d}>
                  {t.documents.directions[d]}
                </option>
              ))}
            </Select>
          </div>
          <Input
            value={regPattern}
            onChange={(e) => setRegPattern(e.target.value)}
            placeholder="OUT-{YYYY}-{SEQ}"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={regNameLo}
              onChange={(e) => setRegNameLo(e.target.value)}
              placeholder="Name Lo"
            />
            <Input
              value={regNameEn}
              onChange={(e) => setRegNameEn(e.target.value)}
              placeholder="Name En"
            />
          </div>
          <Button type="submit">{t.app.save}</Button>
        </form>
      </FormDialog>
    </div>
  );
}

export default function DocumentsPage() {
  return (
    <AppShell>
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <DocumentsDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

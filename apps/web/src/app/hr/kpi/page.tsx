'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  EmployeeKpiReviewStatusDto,
  KpiEvaluationRowDto,
  KpiMetricCategoryDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
} from '@moffice/ui';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  Info,
  Layers,
  Percent,
  Plus,
  TrendingUp,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { ApiClientError, downloadProtectedExport, hrApi, hrKpiApi } from '@/lib/api';

type KpiTabKey = 'overview' | 'cycles' | 'departmentKpis' | 'history';

function HrKpiInner() {
  const { user, locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'createdAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M02');
  const pageSize = 20;

  const [activeTab, setActiveTab] = React.useState<KpiTabKey>('overview');
  const [cycleFilter, setCycleFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<EmployeeKpiReviewStatusDto | ''>('');
  const [scopeView, setScopeView] = React.useState<'ALL' | 'MY' | 'DEPARTMENT'>('ALL');
  const [exporting, setExporting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Create Cycle Modal
  const [cycleOpen, setCycleOpen] = React.useState(false);
  const [cycleCode, setCycleCode] = React.useState('');
  const [cycleYear, setCycleYear] = React.useState(todayLocal.slice(0, 4));
  const [cycleNameLo, setCycleNameLo] = React.useState('');
  const [cycleNameEn, setCycleNameEn] = React.useState('');
  const [cycleStart, setCycleStart] = React.useState(`${todayLocal.slice(0, 4)}-01-01`);
  const [cycleEnd, setCycleEnd] = React.useState(`${todayLocal.slice(0, 4)}-12-31`);

  // Add Template Modal
  const [tplCycleId, setTplCycleId] = React.useState<string | null>(null);
  const [tplCode, setTplCode] = React.useState('');
  const [tplTitleLo, setTplTitleLo] = React.useState('');
  const [tplTitleEn, setTplTitleEn] = React.useState('');
  const [tplCategory, setTplCategory] = React.useState<KpiMetricCategoryDto>('OPERATIONAL');
  const [tplWeight, setTplWeight] = React.useState('20');
  const [tplTarget, setTplTarget] = React.useState('95');

  // Create Evaluation Modal
  const [evalModalOpen, setEvalModalOpen] = React.useState(false);
  const [evalCycleId, setEvalCycleId] = React.useState('');
  const [evalEmployeeId, setEvalEmployeeId] = React.useState('');

  // Scoring / Detail Modal
  const [activeEvalId, setActiveEvalId] = React.useState<string | null>(searchParams.get('evalId'));
  const [scoreMode, setScoreMode] = React.useState<'view' | 'self' | 'manager'>('view');
  const [itemScores, setItemScores] = React.useState<
    Record<string, { actual: string; score: string; notes: string }>
  >({});
  const [commentText, setCommentText] = React.useState('');
  const [savingScore, setSavingScore] = React.useState(false);

  const canManage = hasPermission('hr:kpi:manage');
  const canCreate = hasPermission('hr:kpi:create');
  const canExport = hasPermission('hr:kpi:export');

  const dashQuery = useQuery({
    queryKey: ['hr-kpi-dashboard', filters, cycleFilter, statusFilter, scopeView],
    queryFn: () =>
      hrKpiApi.dashboard({
        cycleId: cycleFilter || undefined,
        departmentId: filters.departmentId,
        status: statusFilter || undefined,
        scopeView,
        search: filters.search,
        crossFilterKey: filters.crossFilterKey,
        crossFilterValue: filters.crossFilterValue,
        sortBy: filters.sortBy || 'createdAt',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize,
      }),
    enabled: hasPermission('hr:kpi:view'),
  });

  const employeesQuery = useQuery({
    queryKey: ['hr-employees-picker'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: (evalModalOpen || activeTab === 'history') && hasPermission('hr:employee:view'),
  });

  const [historyEmployeeId, setHistoryEmployeeId] = React.useState('');
  const effectiveHistoryEmpId = historyEmployeeId || user?.employeeId || '';

  const historyQuery = useQuery({
    queryKey: ['hr-kpi-history', effectiveHistoryEmpId],
    queryFn: () => hrKpiApi.history(effectiveHistoryEmpId),
    enabled:
      activeTab === 'history' && Boolean(effectiveHistoryEmpId) && hasPermission('hr:kpi:view'),
  });

  const detailQuery = useQuery({
    queryKey: ['hr-kpi-detail', activeEvalId],
    queryFn: () => hrKpiApi.getEvaluation(activeEvalId!),
    enabled: Boolean(activeEvalId),
  });

  React.useEffect(() => {
    const det = detailQuery.data?.data;
    if (!det) return;
    const nextMap: Record<string, { actual: string; score: string; notes: string }> = {};
    for (const it of det.items) {
      if (scoreMode === 'manager') {
        nextMap[it.id] = {
          actual: String(it.managerActualValue ?? it.selfActualValue ?? it.targetValue),
          score: String(it.managerScore ?? it.selfScore ?? 85),
          notes: it.notes ?? '',
        };
      } else {
        nextMap[it.id] = {
          actual: String(it.selfActualValue ?? it.targetValue),
          score: String(it.selfScore ?? 85),
          notes: it.notes ?? '',
        };
      }
    }
    setItemScores(nextMap);
    setCommentText(
      scoreMode === 'manager' ? (det.managerComment ?? '') : (det.employeeComment ?? ''),
    );
  }, [detailQuery.data?.data, scoreMode]);

  const payload = dashQuery.data?.data;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hr-kpi-dashboard'] });
    if (activeEvalId) {
      await queryClient.invalidateQueries({ queryKey: ['hr-kpi-detail', activeEvalId] });
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setErrorMsg(null);
    try {
      await downloadProtectedExport(
        '/hr/kpi/export',
        {
          format,
          locale,
          cycleId: cycleFilter || undefined,
          departmentId: filters.departmentId,
          status: statusFilter || undefined,
          scopeView,
          search: filters.search,
        },
        `lhse-kpi-report-${todayLocal}.${format}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setExporting(false);
    }
  };

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await hrKpiApi.createCycle({
        cycleCode: cycleCode.trim().toUpperCase(),
        year: Number(cycleYear),
        nameLo: cycleNameLo.trim(),
        nameEn: cycleNameEn.trim(),
        startDateLocal: cycleStart,
        endDateLocal: cycleEnd,
        status: 'OPEN',
      });
      setCycleOpen(false);
      setCycleCode('');
      setCycleNameLo('');
      setCycleNameEn('');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplCycleId) return;
    setErrorMsg(null);
    try {
      await hrKpiApi.addTemplate({
        cycleId: tplCycleId,
        code: tplCode.trim().toUpperCase(),
        titleLo: tplTitleLo.trim(),
        titleEn: tplTitleEn.trim(),
        category: tplCategory,
        weightPct: Number(tplWeight),
        targetValue: Number(tplTarget),
        unitLabel: '%',
      });
      setTplCycleId(null);
      setTplCode('');
      setTplTitleLo('');
      setTplTitleEn('');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleCreateEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const created = await hrKpiApi.createEvaluation({
        cycleId: evalCycleId,
        employeeId: evalEmployeeId,
      });
      setEvalModalOpen(false);
      await refresh();
      setActiveEvalId(created.data.id);
      setScoreMode('self');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleSaveScores = async (submitWorkflow: boolean) => {
    const det = detailQuery.data?.data;
    if (!det) return;
    setErrorMsg(null);
    setSavingScore(true);
    try {
      if (scoreMode === 'self') {
        await hrKpiApi.submitSelfAssessment(det.id, {
          employeeComment: commentText.trim() || null,
          submitForReview: submitWorkflow,
          items: det.items.map((it) => ({
            id: it.id,
            selfActualValue: Number(itemScores[it.id]?.actual ?? it.targetValue),
            selfScore: Number(itemScores[it.id]?.score ?? 0),
            notes: itemScores[it.id]?.notes || null,
          })),
        });
      } else if (scoreMode === 'manager') {
        await hrKpiApi.submitManagerReview(det.id, {
          managerComment: commentText.trim() || null,
          submitForApproval: submitWorkflow,
          items: det.items.map((it) => ({
            id: it.id,
            managerActualValue: Number(itemScores[it.id]?.actual ?? it.targetValue),
            managerScore: Number(itemScores[it.id]?.score ?? 0),
            notes: itemScores[it.id]?.notes || null,
          })),
        });
      }
      setActiveEvalId(null);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSavingScore(false);
    }
  };

  const evalColumns = React.useMemo<ColumnDef<KpiEvaluationRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'evaluationCode',
        header: t.hrKpi.columns.evalCode,
        cell: ({ row }) => (
          <button
            type="button"
            className="font-mono text-xs font-semibold text-[#0057B8] hover:underline dark:text-sky-400"
            onClick={() => {
              setScoreMode('view');
              setActiveEvalId(row.original.id);
            }}
          >
            {row.original.evaluationCode}
          </button>
        ),
      },
      {
        accessorKey: 'cycleCode',
        header: t.hrKpi.columns.cycle,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.cycleCode}</span>,
      },
      {
        accessorKey: 'employeeCode',
        header: t.hrKpi.columns.employee,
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
        accessorKey: 'selfTotalScore',
        header: t.hrKpi.columns.selfScore,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {row.original.selfTotalScore !== null ? row.original.selfTotalScore : '-'}
          </span>
        ),
      },
      {
        accessorKey: 'finalTotalScore',
        header: t.hrKpi.columns.finalScore,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-sky-400">
            {row.original.finalTotalScore !== null ? row.original.finalTotalScore : '-'}
          </span>
        ),
      },
      {
        accessorKey: 'ratingBand',
        header: t.hrKpi.columns.ratingBand,
        cell: ({ row }) =>
          row.original.ratingBand ? (
            <Badge tone="info" className="font-mono text-[10px]">
              {row.original.ratingBand}
            </Badge>
          ) : (
            <span className="text-slate-400">-</span>
          ),
      },
      {
        accessorKey: 'status',
        header: t.hrKpi.columns.status,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              status={row.original.status}
              label={t.hrKpi.statuses[row.original.status]}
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
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setScoreMode('view');
                setActiveEvalId(row.original.id);
              }}
            >
              <Eye className="h-3 w-3" />
            </Button>
            {row.original.canSelfSubmit ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setScoreMode('self');
                  setActiveEvalId(row.original.id);
                }}
              >
                {t.hrKpi.actions.selfAssess}
              </Button>
            ) : null}
            {row.original.canManagerReview ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setScoreMode('manager');
                  setActiveEvalId(row.original.id);
                }}
              >
                {t.hrKpi.actions.managerReview}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [locale, t],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0057B8] dark:text-sky-400" />
        <span>
          {payload?.advisoryNotice
            ? locale === 'lo'
              ? payload.advisoryNotice.messageLo
              : payload.advisoryNotice.messageEn
            : t.hrKpi.advisoryNotice}
        </span>
      </div>
      {errorMsg ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          {errorMsg}
        </div>
      ) : null}

      <DashboardLayout
        title={t.hrKpi.title}
        subtitle={t.hrKpi.subtitle}
        lastUpdatedFormatted={
          dashQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(dashQuery.data.meta.lastUpdatedUtc, locale)
            : undefined
        }
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashQuery.isFetching}
        isLoading={dashQuery.isLoading}
        error={dashQuery.isError ? String(dashQuery.error) : null}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.app.retry}
        onRefresh={() => void refresh()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.hrKpi.kpis.totalEvaluations },
            { id: 'charts', label: t.hrKpi.charts.byStatus },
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
          <>
            {canCreate && (payload?.cycles.length ?? 0) > 0 ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEvalCycleId(payload?.cycles[0]?.id ?? '');
                  setEvalModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                <span>{t.hrKpi.actions.assignEvaluation}</span>
              </Button>
            ) : null}
            {canManage ? (
              <Button variant="outline" size="sm" onClick={() => setCycleOpen(true)}>
                <Layers className="h-4 w-4" />
                <span>{t.hrKpi.actions.createCycle}</span>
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
              <option value="ALL">{t.app.allDepartments}</option>
              <option value="MY">{locale === 'lo' ? 'KPI ຂອງຂ້ອຍ' : 'My KPI'}</option>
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
            <Select
              value={cycleFilter}
              onChange={(e) => {
                setCycleFilter(e.target.value);
                updateFilters({ page: 1 });
              }}
              className="w-auto min-w-[170px]"
            >
              <option value="">{t.hrKpi.columns.cycle}</option>
              {(payload?.cycles ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.cycleCode} · {locale === 'lo' ? c.nameLo : c.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as EmployeeKpiReviewStatusDto | '');
                updateFilters({ page: 1 });
              }}
              className="w-auto min-w-[150px]"
            >
              <option value="">{t.hrKpi.columns.status}</option>
              {(
                [
                  'DRAFT',
                  'SELF_SUBMITTED',
                  'MANAGER_REVIEWED',
                  'PENDING_APPROVAL',
                  'COMPLETED',
                  'CANCELLED',
                ] as const
              ).map((st) => (
                <option key={st} value={st}>
                  {t.hrKpi.statuses[st]}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCycleFilter('');
                setStatusFilter('');
                setScopeView('ALL');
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
          payload ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              <KpiCard
                id="kpi-cycles"
                label={t.hrKpi.kpis.activeCycles}
                value={payload.kpis.activeCyclesCount}
                locale={locale}
                icon={<Layers className="h-4 w-4" />}
                onDrillDown={() => setActiveTab('cycles')}
              />
              <KpiCard
                id="kpi-total"
                label={t.hrKpi.kpis.totalEvaluations}
                value={payload.kpis.totalEvaluations}
                locale={locale}
                icon={<ClipboardCheck className="h-4 w-4" />}
                onDrillDown={() => {
                  setStatusFilter('');
                  setActiveTab('overview');
                }}
              />
              <KpiCard
                id="kpi-completed"
                label={t.hrKpi.kpis.completedEvaluations}
                value={payload.kpis.completedEvaluations}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                onDrillDown={() => {
                  setStatusFilter('COMPLETED');
                  setActiveTab('overview');
                }}
              />
              <KpiCard
                id="kpi-rate"
                label={t.hrKpi.kpis.completionRate}
                value={payload.kpis.completionRatePct}
                unit="percent"
                locale={locale}
                icon={<Percent className="h-4 w-4" />}
              />
              <KpiCard
                id="kpi-avg"
                label={t.hrKpi.kpis.averageScore}
                value={payload.kpis.averageFinalScore}
                locale={locale}
                icon={<Award className="h-4 w-4" />}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <DonutChart
                title={t.hrKpi.charts.byStatus}
                activeFilterBadge={
                  filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                }
                data={payload.charts.byStatus.map((b) => ({
                  name: t.hrKpi.statuses[b.label as EmployeeKpiReviewStatusDto] ?? b.label,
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
                title={t.hrKpi.charts.byRatingBand}
                categories={payload.charts.byRatingBand.map((b) => b.band)}
                activeFilterBadge={
                  filters.crossFilterKey === 'ratingBand' ? filters.crossFilterValue : null
                }
                data={payload.charts.byRatingBand.map((b) => ({
                  name: b.band,
                  value: b.count,
                  color: '#0EA5E9',
                }))}
                onPointClick={(pt) => {
                  const b = payload.charts.byRatingBand[pt.dataIndex];
                  if (!b) return;
                  updateFilters({
                    crossFilterKey:
                      filters.crossFilterKey === 'ratingBand' && filters.crossFilterValue === b.band
                        ? undefined
                        : 'ratingBand',
                    crossFilterValue:
                      filters.crossFilterKey === 'ratingBand' && filters.crossFilterValue === b.band
                        ? undefined
                        : b.band,
                    page: 1,
                  });
                }}
              />
              <BarChart
                title={t.hrKpi.charts.byDepartmentScore}
                categories={payload.charts.byDepartmentScore.map((d) => d.code)}
                activeFilterBadge={
                  filters.crossFilterKey === 'departmentCode' ? filters.crossFilterValue : null
                }
                data={payload.charts.byDepartmentScore.map((d) => ({
                  name: d.code,
                  value: d.averageScore,
                  color: '#0057B8',
                }))}
                onPointClick={(pt) => {
                  const d = payload.charts.byDepartmentScore[pt.dataIndex];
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
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <Button
            size="sm"
            variant={activeTab === 'overview' ? 'primary' : 'outline'}
            onClick={() => setActiveTab('overview')}
          >
            {t.hrKpi.tabs.overview}
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'cycles' ? 'primary' : 'outline'}
            onClick={() => setActiveTab('cycles')}
          >
            {t.hrKpi.tabs.cycles}
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'departmentKpis' ? 'primary' : 'outline'}
            onClick={() => setActiveTab('departmentKpis')}
          >
            {t.hrKpi.tabs.departmentKpis}
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'history' ? 'primary' : 'outline'}
            onClick={() => setActiveTab('history')}
          >
            {t.hrKpi.tabs.history}
          </Button>
        </div>

        {activeTab === 'overview' && payload ? (
          <DataTable
            data={payload.evaluations.items}
            columns={evalColumns}
            page={payload.evaluations.page}
            pageSize={payload.evaluations.pageSize}
            total={payload.evaluations.total}
            onPageChange={(page) => updateFilters({ page })}
            searchValue={filters.search ?? ''}
            onSearchChange={(search) => updateFilters({ search, page: 1 })}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir })}
            sortableColumnIds={['evaluationCode', 'finalTotalScore', 'status']}
          />
        ) : null}

        {activeTab === 'cycles' && payload ? (
          <div className="space-y-4">
            {payload.cycles.length === 0 ? (
              <EmptyState title={t.app.noData} />
            ) : (
              payload.cycles.map((c) => {
                const totalWeight = c.templates.reduce((acc, tp) => acc + tp.weightPct, 0);
                return (
                  <Card key={c.id}>
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle className="flex items-center gap-2 text-base">
                          <span className="font-mono text-[#0057B8] dark:text-sky-400">
                            {c.cycleCode}
                          </span>
                          <span>·</span>
                          <span>{locale === 'lo' ? c.nameLo : c.nameEn}</span>
                          <StatusBadge status={c.status} label={t.hrKpi.cycleStatuses[c.status]} />
                        </CardTitle>
                        <p className="mt-1 font-mono text-xs text-slate-500">
                          {c.startDateLocal} → {c.endDateLocal} · Weight Total: {totalWeight}% ·
                          Evaluations: {c.evaluationsCount}
                        </p>
                      </div>
                      {canManage ? (
                        <Button size="sm" variant="outline" onClick={() => setTplCycleId(c.id)}>
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          {t.hrKpi.actions.addTemplate}
                        </Button>
                      ) : null}
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {c.templates.map((tp) => (
                        <div
                          key={tp.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                        >
                          <div>
                            <p className="font-semibold">
                              {locale === 'lo' ? tp.titleLo : tp.titleEn}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {tp.code} · {tp.category} · Target {tp.targetValue}
                              {tp.unitLabel}
                            </p>
                          </div>
                          <Badge tone="info" className="font-mono">
                            {tp.weightPct}%
                          </Badge>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        ) : null}

        {activeTab === 'departmentKpis' && payload ? (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t.hrKpi.tabs.departmentKpis}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {payload.charts.byDepartmentScore.length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  payload.charts.byDepartmentScore.map((dept) => (
                    <div
                      key={dept.departmentId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                    >
                      <div>
                        <p className="font-semibold">
                          {dept.code} · {locale === 'lo' ? dept.labelLo : dept.labelEn}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Evaluations: {dept.evaluationsCount}
                        </p>
                      </div>
                      <Badge tone="info" className="font-mono">
                        Avg Score: {dept.averageScore}
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}

        {activeTab === 'history' ? (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <CardTitle className="text-base">{t.hrKpi.tabs.history}</CardTitle>
              {hasPermission('hr:employee:view') ? (
                <Select
                  value={effectiveHistoryEmpId}
                  onChange={(e) => setHistoryEmployeeId(e.target.value)}
                  className="w-auto min-w-[240px]"
                >
                  {(employeesQuery.data?.data ?? []).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                    </option>
                  ))}
                </Select>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-2">
              {(historyQuery.data?.data ?? []).length === 0 ? (
                <EmptyState title={t.app.noData} />
              ) : (
                (historyQuery.data?.data ?? []).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <div>
                      <p className="font-mono font-semibold text-[#0057B8] dark:text-sky-400">
                        {ev.evaluationCode} · {ev.cycleCode}
                      </p>
                      <p className="text-slate-600 dark:text-slate-300">
                        {locale === 'lo' ? ev.employeeNameLo : ev.employeeNameEn} ·{' '}
                        {t.hrKpi.columns.selfScore}: {ev.selfTotalScore ?? '-'} ·{' '}
                        {t.hrKpi.columns.finalScore}: {ev.finalTotalScore ?? '-'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {ev.ratingBand ? (
                        <Badge tone="info" className="font-mono">
                          {ev.ratingBand}
                        </Badge>
                      ) : null}
                      <StatusBadge status={ev.status} label={t.hrKpi.statuses[ev.status]} />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setScoreMode('view');
                          setActiveEvalId(ev.id);
                        }}
                      >
                        <Eye className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}
      </DashboardLayout>

      {/* Create Cycle Dialog */}
      <FormDialog
        open={cycleOpen}
        onClose={() => setCycleOpen(false)}
        title={t.hrKpi.actions.createCycle}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateCycle} className="space-y-3">
          <Input
            value={cycleCode}
            onChange={(e) => setCycleCode(e.target.value)}
            placeholder="Cycle Code (e.g., KPI-2026-Q4)"
            required
          />
          <Input
            type="number"
            value={cycleYear}
            onChange={(e) => setCycleYear(e.target.value)}
            placeholder="Year"
            required
          />
          <Input
            value={cycleNameLo}
            onChange={(e) => setCycleNameLo(e.target.value)}
            placeholder="Cycle Name (Lao)"
            required
          />
          <Input
            value={cycleNameEn}
            onChange={(e) => setCycleNameEn(e.target.value)}
            placeholder="Cycle Name (English)"
            required
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              value={cycleStart}
              onChange={(e) => setCycleStart(e.target.value)}
              required
            />
            <Input
              type="date"
              value={cycleEnd}
              onChange={(e) => setCycleEnd(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCycleOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Add Metric Template Dialog */}
      <FormDialog
        open={Boolean(tplCycleId)}
        onClose={() => setTplCycleId(null)}
        title={t.hrKpi.actions.addTemplate}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleAddTemplate} className="space-y-3">
          <Input
            value={tplCode}
            onChange={(e) => setTplCode(e.target.value)}
            placeholder="Code (e.g., KPI-SLA)"
            required
          />
          <Input
            value={tplTitleLo}
            onChange={(e) => setTplTitleLo(e.target.value)}
            placeholder="Metric Title (Lao)"
            required
          />
          <Input
            value={tplTitleEn}
            onChange={(e) => setTplTitleEn(e.target.value)}
            placeholder="Metric Title (English)"
            required
          />
          <Select
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value as KpiMetricCategoryDto)}
          >
            <option value="OPERATIONAL">OPERATIONAL</option>
            <option value="STRATEGIC">STRATEGIC</option>
            <option value="COMPLIANCE">COMPLIANCE</option>
            <option value="ATTENDANCE_QUALITY">ATTENDANCE_QUALITY</option>
            <option value="DEVELOPMENT">DEVELOPMENT</option>
          </Select>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="number"
              min="1"
              max="100"
              value={tplWeight}
              onChange={(e) => setTplWeight(e.target.value)}
              placeholder="Weight %"
              required
            />
            <Input
              type="number"
              min="0"
              value={tplTarget}
              onChange={(e) => setTplTarget(e.target.value)}
              placeholder="Target Value"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setTplCycleId(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Create Evaluation Dialog */}
      <FormDialog
        open={evalModalOpen}
        onClose={() => setEvalModalOpen(false)}
        title={t.hrKpi.actions.assignEvaluation}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateEvaluation} className="space-y-3">
          <Select value={evalCycleId} onChange={(e) => setEvalCycleId(e.target.value)} required>
            {(payload?.cycles ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.cycleCode} · {locale === 'lo' ? c.nameLo : c.nameEn}
              </option>
            ))}
          </Select>
          <Select
            value={evalEmployeeId}
            onChange={(e) => setEvalEmployeeId(e.target.value)}
            required
          >
            <option value="">{t.hrKpi.columns.employee}</option>
            {(employeesQuery.data?.data ?? []).map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
              </option>
            ))}
          </Select>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEvalModalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Evaluation Detail / Self & Manager Scoring Dialog */}
      <FormDialog
        open={Boolean(activeEvalId)}
        onClose={() => setActiveEvalId(null)}
        title={
          detailQuery.data?.data
            ? `${detailQuery.data.data.evaluationCode} · ${
                locale === 'lo'
                  ? detailQuery.data.data.employeeNameLo
                  : detailQuery.data.data.employeeNameEn
              }`
            : t.hrKpi.actions.viewDetail
        }
        closeLabel={t.app.close}
        maxWidthClass="max-w-3xl"
        footer={
          scoreMode !== 'view' && detailQuery.data?.data ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setActiveEvalId(null)}>
                {t.app.cancel}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleSaveScores(false)}
                disabled={savingScore}
              >
                {t.app.save}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleSaveScores(true)}
                disabled={savingScore}
              >
                <TrendingUp className="mr-1 h-3.5 w-3.5" />
                {scoreMode === 'manager'
                  ? t.hrKpi.actions.submitWorkflow
                  : t.hrKpi.actions.selfAssess}
              </Button>
            </>
          ) : undefined
        }
      >
        {detailQuery.data?.data ? (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={detailQuery.data.data.status}
                  label={t.hrKpi.statuses[detailQuery.data.data.status]}
                />
                {detailQuery.data.data.ratingBand ? (
                  <Badge tone="info" className="font-mono">
                    {detailQuery.data.data.ratingBand}
                  </Badge>
                ) : null}
              </div>
              <div className="font-mono text-slate-600 dark:text-slate-300">
                Self: {detailQuery.data.data.selfTotalScore ?? '-'} · Final:{' '}
                {detailQuery.data.data.finalTotalScore ?? '-'}
              </div>
            </div>

            <div className="space-y-2.5">
              {detailQuery.data.data.items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{locale === 'lo' ? item.titleLo : item.titleEn}</p>
                    <Badge tone="neutral" className="font-mono">
                      Weight {item.weightPct}% · Target {item.targetValue}
                      {item.unitLabel}
                    </Badge>
                  </div>

                  {scoreMode === 'view' ? (
                    <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 sm:grid-cols-4">
                      <div>Self Actual: {item.selfActualValue ?? '-'}</div>
                      <div>Self Score: {item.selfScore ?? '-'}</div>
                      <div>Mgr Actual: {item.managerActualValue ?? '-'}</div>
                      <div>Mgr Score: {item.managerScore ?? '-'}</div>
                    </div>
                  ) : (
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <Input
                        type="number"
                        step="0.01"
                        value={itemScores[item.id]?.actual ?? ''}
                        onChange={(e) =>
                          setItemScores((prev) => ({
                            ...prev,
                            [item.id]: {
                              actual: e.target.value,
                              score: prev[item.id]?.score ?? '85',
                              notes: prev[item.id]?.notes ?? '',
                            },
                          }))
                        }
                        placeholder="Actual value"
                      />
                      <Input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        value={itemScores[item.id]?.score ?? ''}
                        onChange={(e) =>
                          setItemScores((prev) => ({
                            ...prev,
                            [item.id]: {
                              actual: prev[item.id]?.actual ?? '',
                              score: e.target.value,
                              notes: prev[item.id]?.notes ?? '',
                            },
                          }))
                        }
                        placeholder="Score (0-100)"
                      />
                      <Input
                        value={itemScores[item.id]?.notes ?? ''}
                        onChange={(e) =>
                          setItemScores((prev) => ({
                            ...prev,
                            [item.id]: {
                              actual: prev[item.id]?.actual ?? '',
                              score: prev[item.id]?.score ?? '85',
                              notes: e.target.value,
                            },
                          }))
                        }
                        placeholder="Notes"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {scoreMode !== 'view' ? (
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
                  {scoreMode === 'manager' ? 'Manager Comment' : 'Employee Self Reflection'}
                </label>
                <Input
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Summary comments..."
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </FormDialog>
    </div>
  );
}

export default function HrKpiPage() {
  return (
    <AppShell requiredPermission="hr:kpi:view">
      <React.Suspense fallback={<div className="p-6 text-xs text-slate-500">Loading...</div>}>
        <HrKpiInner />
      </React.Suspense>
    </AppShell>
  );
}

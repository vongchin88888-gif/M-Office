'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import type {
  DepartmentDto,
  Locale,
  ReportPreviewPayload,
  ReportTemplateDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DepartmentFilter,
  EmptyState,
  Input,
  Select,
  StatusBadge,
  cn,
} from '@moffice/ui';
import {
  AlertCircle,
  CheckSquare,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  RefreshCw,
  Search,
  Square,
  Timer,
} from 'lucide-react';

export function ReportBuilderPanel({
  templates,
  departments,
  selectedTemplateCode,
  onSelectTemplate,
  from,
  to,
  onChangeFrom,
  onChangeTo,
  departmentId,
  onChangeDepartmentId,
  searchQ,
  onChangeSearchQ,
  selectedColumns,
  onToggleColumn,
  onSelectAllPermitted,
  groupBy,
  onChangeGroupBy,
  sortBy,
  onChangeSortBy,
  sortDir,
  onToggleSortDir,
  onClearFilters,
  onRefreshPreview,
  onExportSync,
  onRunBackground,
  preview,
  previewLoading,
  actionBusy,
  canExport,
  locale,
  t,
}: {
  templates: ReportTemplateDto[];
  departments: DepartmentDto[];
  selectedTemplateCode: string;
  onSelectTemplate: (code: string) => void;
  from: string;
  to: string;
  onChangeFrom: (v: string) => void;
  onChangeTo: (v: string) => void;
  departmentId: string;
  onChangeDepartmentId: (v: string) => void;
  searchQ: string;
  onChangeSearchQ: (v: string) => void;
  selectedColumns: string[];
  onToggleColumn: (id: string) => void;
  onSelectAllPermitted: () => void;
  groupBy: string;
  onChangeGroupBy: (v: string) => void;
  sortBy: string;
  onChangeSortBy: (v: string) => void;
  sortDir: 'asc' | 'desc';
  onToggleSortDir: () => void;
  onClearFilters: () => void;
  onRefreshPreview: () => void;
  onExportSync: (format: 'XLSX' | 'PDF') => void;
  onRunBackground: (format: 'XLSX' | 'PDF') => void;
  preview: ReportPreviewPayload | null;
  previewLoading: boolean;
  actionBusy: boolean;
  canExport: boolean;
  locale: Locale;
  t: Dictionary;
}) {
  const [tplSearch, setTplSearch] = React.useState('');
  const selectedTemplate = React.useMemo(
    () => templates.find((item) => item.code === selectedTemplateCode) ?? null,
    [templates, selectedTemplateCode],
  );

  const visibleTemplates = React.useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (tpl) =>
        tpl.code.toLowerCase().includes(q) ||
        tpl.nameLo.toLowerCase().includes(q) ||
        tpl.nameEn.toLowerCase().includes(q) ||
        tpl.moduleCode.toLowerCase().includes(q),
    );
  }, [templates, tplSearch]);

  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  const pendingModuleNotice = React.useMemo(() => {
    if (!selectedTemplate || selectedTemplate.isImplemented) return null;
    if (selectedTemplate.moduleCode === 'M04') return t.reports.notices.m04PendingNotice;
    if (selectedTemplate.moduleCode === 'M08') return t.reports.notices.m08PendingNotice;
    if (selectedTemplate.moduleCode === 'M09') return t.reports.notices.m09PendingNotice;
    return null;
  }, [selectedTemplate, t]);

  return (
    <div className="space-y-4">
      {/* 12 Report Template Catalog */}
      <Card className="no-print">
        <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-sm font-semibold">
            {t.reports.sections.templateCatalog}
          </CardTitle>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <Input
              value={tplSearch}
              onChange={(e) => setTplSearch(e.target.value)}
              placeholder={t.reports.controls.templateSearch}
              className="h-8 pl-8 text-xs"
            />
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visibleTemplates.map((tpl) => {
            const isSelected = tpl.code === selectedTemplateCode;
            return (
              <button
                key={tpl.code}
                type="button"
                disabled={!tpl.authorized}
                onClick={() => onSelectTemplate(tpl.code)}
                className={cn(
                  'flex flex-col justify-between rounded-xl border p-3 text-left transition-all',
                  !tpl.authorized
                    ? 'cursor-not-allowed border-slate-200 bg-slate-50/70 opacity-60 dark:border-slate-800 dark:bg-slate-900/40'
                    : isSelected
                      ? 'cursor-pointer border-[#0057B8] bg-sky-50/70 ring-2 ring-[#0EA5E9] dark:bg-sky-950/40'
                      : 'cursor-pointer border-slate-200 hover:border-[#0EA5E9] dark:border-slate-800 dark:hover:bg-slate-900/60',
                )}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <Badge tone="info" className="font-mono text-[10px]">
                      {tpl.moduleCode}
                    </Badge>
                    {!tpl.authorized ? (
                      <Badge tone="neutral" className="text-[10px]">
                        <Lock className="mr-0.5 h-2.5 w-2.5" />
                        {t.reports.statuses.RESTRICTED}
                      </Badge>
                    ) : !tpl.isImplemented ? (
                      <Badge tone="warning" className="text-[10px]">
                        {tpl.pendingOpenQuestions.join(', ') ||
                          t.reports.statuses.AWAITING_DOMAIN_PHASE}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {locale === 'lo' ? tpl.nameLo : tpl.nameEn}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                    {locale === 'lo' ? tpl.descriptionLo : tpl.descriptionEn}
                  </p>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                  <span className="font-mono">{tpl.code}</span>
                  <span>{tpl.runCount > 0 ? `${nf.format(tpl.runCount)} runs` : ''}</span>
                </div>
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Filters, Configurable Permitted Columns, Grouping, Sorting & Actions */}
      {selectedTemplate && selectedTemplate.authorized ? (
        <Card className="no-print">
          <CardContent className="space-y-4 pt-5">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium">{t.app.dateFrom}</label>
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => onChangeFrom(e.target.value)}
                  className="h-9 w-40 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">{t.app.dateTo}</label>
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => onChangeTo(e.target.value)}
                  className="h-9 w-40 text-xs"
                />
              </div>
              <div className="w-full sm:w-56">
                <label className="mb-1 block text-xs font-medium">
                  {t.reports.controls.filterScopePrefix}
                </label>
                <DepartmentFilter
                  value={departmentId}
                  onChange={onChangeDepartmentId}
                  departments={departments}
                  locale={locale}
                  allLabel={t.app.allDepartments}
                  ariaLabel={t.app.allDepartments}
                />
              </div>
              <div className="w-full sm:w-52">
                <label className="mb-1 block text-xs font-medium">{t.app.searchPlaceholder}</label>
                <Input
                  value={searchQ}
                  onChange={(e) => onChangeSearchQ(e.target.value)}
                  placeholder={t.app.searchPlaceholder}
                  className="h-9 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.reports.controls.groupBy}
                </label>
                <Select
                  value={groupBy}
                  onChange={(e) => onChangeGroupBy(e.target.value)}
                  className="h-9 text-xs"
                >
                  <option value="">{t.reports.controls.noGrouping}</option>
                  {selectedTemplate.permittedColumns.map((col) => (
                    <option key={col.id} value={col.id}>
                      {locale === 'lo' ? col.labelLo : col.labelEn}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.reports.controls.sortBy}
                </label>
                <div className="flex items-center gap-1">
                  <Select
                    value={sortBy}
                    onChange={(e) => onChangeSortBy(e.target.value)}
                    className="h-9 text-xs"
                  >
                    {selectedTemplate.permittedColumns.map((col) => (
                      <option key={col.id} value={col.id}>
                        {locale === 'lo' ? col.labelLo : col.labelEn}
                      </option>
                    ))}
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 text-xs"
                    onClick={onToggleSortDir}
                  >
                    {sortDir === 'asc'
                      ? t.reports.controls.sortDirAsc
                      : t.reports.controls.sortDirDesc}
                  </Button>
                </div>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={onClearFilters}>
                {t.app.clearFilter}
              </Button>
            </div>

            {/* Permitted Columns Picker */}
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.reports.sections.columnsConfig}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={onSelectAllPermitted}
                >
                  {t.reports.controls.selectAllCols}
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedTemplate.permittedColumns.map((col) => {
                  const checked = selectedColumns.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => onToggleColumn(col.id)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition-colors',
                        checked
                          ? 'border-[#0057B8] bg-sky-50 text-[#0057B8] dark:bg-sky-950/60 dark:text-[#0EA5E9]'
                          : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900',
                      )}
                    >
                      {checked ? (
                        <CheckSquare className="h-3.5 w-3.5" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                      <span>{locale === 'lo' ? col.labelLo : col.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Export, Background & Print Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">{t.reports.notices.formulaProtection}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={previewLoading}
                  onClick={onRefreshPreview}
                >
                  <RefreshCw
                    className={cn('mr-1.5 h-3.5 w-3.5', previewLoading && 'animate-spin')}
                  />
                  {t.reports.controls.runPreview}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="mr-1.5 h-3.5 w-3.5" />
                  {t.reports.controls.printReport}
                </Button>
                {canExport ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={actionBusy}
                      onClick={() => onExportSync('XLSX')}
                    >
                      <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
                      {t.reports.controls.exportXlsxNow}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={actionBusy}
                      onClick={() => onExportSync('PDF')}
                    >
                      <FileText className="mr-1.5 h-3.5 w-3.5" />
                      {t.reports.controls.exportPdfNow}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy}
                      onClick={() => onRunBackground('XLSX')}
                    >
                      <Timer className="mr-1.5 h-3.5 w-3.5" />
                      {t.reports.controls.runBackgroundXlsx}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy}
                      onClick={() => onRunBackground('PDF')}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      {t.reports.controls.runBackgroundPdf}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Honest Awaiting Domain Notice */}
      {pendingModuleNotice ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{pendingModuleNotice}</span>
        </div>
      ) : null}

      {/* Interactive Report Preview & Printable Sheet */}
      {preview ? (
        <Card className="print-sheet">
          <CardHeader className="border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="space-y-1">
              <div className="text-xs font-bold tracking-wide text-[#0057B8] dark:text-[#0EA5E9]">
                {locale === 'lo'
                  ? 'M-Office · ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE)'
                  : 'M-Office · Lao State Enterprise Holding (LHSE)'}
              </div>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base font-bold">
                <span>{locale === 'lo' ? preview.template.nameLo : preview.template.nameEn}</span>
                <Badge tone="info" className="no-print">
                  {preview.appliedScope}
                </Badge>
              </CardTitle>
              <p className="text-xs text-slate-500">
                {t.reports.controls.filterScopePrefix}: {preview.appliedScope}
                {preview.filters.departmentCode ? ` · Dept: ${preview.filters.departmentCode}` : ''}
                {preview.filters.from || preview.filters.to
                  ? ` · ${preview.filters.from ?? '*'} → ${preview.filters.to ?? '*'}`
                  : ''}
                {preview.filters.groupBy ? ` · Group: ${preview.filters.groupBy}` : ''}
              </p>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-4">
            {/* Verified Database Totals Strip */}
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-900/60">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                {t.reports.sections.totalsSummary}:{' '}
                <span className="font-mono text-sm font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                  {nf.format(preview.totals.rowCount)}
                </span>
              </div>
              {Object.entries(preview.totals.numericSums).map(([colId, sumVal]) => {
                const colMeta = preview.columns.find((c) => c.id === colId);
                return (
                  <Badge key={colId} tone="neutral" className="font-mono">
                    {locale === 'lo' ? (colMeta?.labelLo ?? colId) : (colMeta?.labelEn ?? colId)}:{' '}
                    {nf.format(sumVal)}
                  </Badge>
                );
              })}
            </div>

            {/* Grouped Breakdown Table if active */}
            {preview.groupedSummary.length > 0 ? (
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.reports.sections.groupedBreakdown} ({preview.filters.groupBy})
                </p>
                <div className="flex flex-wrap gap-2">
                  {preview.groupedSummary.map((grp) => (
                    <div
                      key={grp.groupKey}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <span className="font-semibold">{grp.groupKey}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                        {nf.format(grp.count)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Live Preview Data Table */}
            {preview.rows.length === 0 ? (
              <EmptyState title={t.reports.notices.noPreviewRows} className="py-8" />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
                  <thead className="bg-[#10233F] text-white">
                    <tr>
                      {preview.columns.map((col) => (
                        <th
                          key={col.id}
                          className="px-3 py-2 text-left font-semibold whitespace-nowrap"
                        >
                          {locale === 'lo' ? col.labelLo : col.labelEn}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {preview.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                        {preview.columns.map((col) => {
                          const raw = row[col.id];
                          const rendered =
                            raw === null || raw === undefined || raw === ''
                              ? '-'
                              : col.type === 'number' && typeof raw === 'number'
                                ? nf.format(raw)
                                : String(raw);
                          return (
                            <td key={col.id} className="px-3 py-2 whitespace-nowrap">
                              {col.type === 'status' && rendered !== '-' ? (
                                <StatusBadge status={rendered} label={rendered} />
                              ) : (
                                <span
                                  className={col.type === 'number' ? 'font-mono font-semibold' : ''}
                                >
                                  {rendered}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

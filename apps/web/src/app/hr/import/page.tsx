'use client';

import * as React from 'react';
import Link from 'next/link';
import type { HrImportCommitResultDto, HrImportPreviewResponseDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  KpiCard,
  StatusBadge,
} from '@moffice/ui';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { ApiClientError, hrApi } from '@/lib/api';

export default function HrExcelImportWizardPage() {
  const { locale, t } = useAppContext();

  const [preview, setPreview] = React.useState<HrImportPreviewResponseDto | null>(null);
  const [commitResult, setCommitResult] = React.useState<HrImportCommitResultDto | null>(null);
  const [loadingPreview, setLoadingPreview] = React.useState(false);
  const [committing, setCommitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleUploadedExcel = async (fileObjectId: string) => {
    setErrorMsg(null);
    setCommitResult(null);
    setLoadingPreview(true);
    try {
      const res = await hrApi.previewImport(fileObjectId);
      setPreview(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCommitValidRows = async () => {
    if (!preview) return;
    const validRows = preview.rows.filter((r) => r.status === 'VALID').map((r) => r.data);
    if (validRows.length === 0) return;

    setCommitting(true);
    setErrorMsg(null);
    try {
      const res = await hrApi.commitImport(validRows);
      setCommitResult(res.data);
      setPreview(null);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <AppShell requiredPermission="hr:import:manage">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/hr">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <div>
              <h1 className="text-xl font-bold">{t.hr.importWizard.title}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.hr.importWizard.subtitle}
              </p>
            </div>
          </div>

          <Button variant="outline" size="sm" onClick={() => void hrApi.downloadImportTemplate()}>
            <Download className="h-4 w-4 text-[#0057B8]" />
            <span>{t.hr.importWizard.downloadTemplate}</span>
          </Button>
        </div>

        {errorMsg ? (
          <ErrorState title={t.components.states.errorTitle} description={errorMsg} />
        ) : null}

        {commitResult ? (
          <Card className="border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                <div>
                  <p className="font-semibold text-emerald-800 dark:text-emerald-200">
                    {t.hr.importWizard.commitSuccess} ({commitResult.importedCount})
                  </p>
                  <p className="text-xs font-mono text-emerald-700 dark:text-emerald-300">
                    {commitResult.employeeCodes.join(', ')}
                  </p>
                </div>
              </div>
              <Link href="/hr">
                <Button variant="primary" size="sm">
                  {t.hr.navDirectory}
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <FileSpreadsheet className="h-4 w-4 text-[#0057B8]" />
              <span>{t.hr.importWizard.uploadStepTitle}</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <FileUploader
              moduleCode="M02"
              onUploaded={(fileObj) => void handleUploadedExcel(fileObj.id)}
            />
            {loadingPreview ? <p className="mt-3 text-xs text-[#0057B8]">{t.app.loading}</p> : null}
          </CardContent>
        </Card>

        {preview ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <KpiCard
                id="total"
                label={t.hr.importWizard.totalRows}
                value={preview.totalRows}
                locale={locale}
              />
              <KpiCard
                id="valid"
                label={t.hr.importWizard.validRows}
                value={preview.validCount}
                locale={locale}
              />
              <KpiCard
                id="dup"
                label={t.hr.importWizard.duplicateRows}
                value={preview.duplicateCount}
                locale={locale}
              />
              <KpiCard
                id="err"
                label={t.hr.importWizard.errorRows}
                value={preview.errorCount}
                locale={locale}
              />
            </div>

            <Card>
              <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2">
                <CardTitle className="text-base">{t.hr.importWizard.previewSummaryTitle}</CardTitle>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={preview.validCount === 0 || committing}
                  onClick={() => void handleCommitValidRows()}
                >
                  {committing ? t.components.dialog.processing : t.hr.importWizard.commitButton}
                </Button>
              </CardHeader>
              <CardContent>
                {preview.rows.length === 0 ? (
                  <EmptyState title={t.app.noData} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3">#</th>
                          <th className="py-2 pr-3">{t.hr.columns.employeeCode}</th>
                          <th className="py-2 pr-3">{t.hr.columns.fullName}</th>
                          <th className="py-2 pr-3">{t.hr.columns.department}</th>
                          <th className="py-2 pr-3">{t.hr.columns.status}</th>
                          <th className="py-2">{t.app.actions}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr
                            key={row.rowNumber}
                            className="border-b border-slate-100 dark:border-slate-800/60"
                          >
                            <td className="py-2.5 pr-3 font-mono">{row.rowNumber}</td>
                            <td className="py-2.5 pr-3 font-mono font-semibold">
                              {row.data.employeeCode || '-'}
                            </td>
                            <td className="py-2.5 pr-3">
                              {locale === 'lo' ? row.data.fullNameLo : row.data.fullNameEn}
                            </td>
                            <td className="py-2.5 pr-3">{row.data.departmentCode}</td>
                            <td className="py-2.5 pr-3">
                              <StatusBadge
                                status={
                                  row.status === 'VALID'
                                    ? 'ACTIVE'
                                    : row.status === 'VALIDATION_ERROR'
                                      ? 'LOCKED'
                                      : 'PENDING'
                                }
                                label={t.hr.importWizard.statuses[row.status]}
                              />
                            </td>
                            <td className="py-2.5">
                              {row.errors.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {row.errors.map((err, i) => (
                                    <Badge key={i} tone="danger">
                                      {err}
                                    </Badge>
                                  ))}
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

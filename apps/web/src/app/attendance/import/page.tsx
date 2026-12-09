'use client';

import * as React from 'react';
import Link from 'next/link';
import type {
  AttendanceImportCommitResultDto,
  AttendanceImportPreviewResponseDto,
} from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@moffice/ui';
import { ArrowLeft, CheckCircle2, Download, UploadCloud } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { ApiClientError, attendanceApi } from '@/lib/api';

function AttendanceImportInner() {
  const { t } = useAppContext();
  const [preview, setPreview] = React.useState<AttendanceImportPreviewResponseDto | null>(null);
  const [commitResult, setCommitResult] = React.useState<AttendanceImportCommitResultDto | null>(
    null,
  );
  const [busy, setBusy] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleUploaded = async (fileObjectId: string) => {
    setBusy(true);
    setErrorMsg(null);
    setCommitResult(null);
    try {
      const res = await attendanceApi.previewImport(fileObjectId);
      setPreview(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    const validRows = preview.rows.filter((r) => r.status === 'VALID').map((r) => r.data);
    if (validRows.length === 0) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await attendanceApi.commitImport(validRows);
      setCommitResult(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {t.attendance.importWizard.title}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t.attendance.importWizard.subtitle}
          </p>
        </div>
        <Link href="/attendance">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            {t.attendance.navDashboard}
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">
            {t.attendance.importWizard.uploadTitle}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void attendanceApi.downloadImportTemplate('xlsx')}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.importWizard.downloadXlsx}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void attendanceApi.downloadImportTemplate('csv')}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.importWizard.downloadCsv}
            </Button>
          </div>
          <FileUploader moduleCode="M03" onUploaded={(file) => void handleUploaded(file.id)} />
        </CardContent>
      </Card>

      {errorMsg ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          {errorMsg}
        </div>
      ) : null}

      {preview ? (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-sm font-semibold">
                {t.attendance.importWizard.previewTitle}
              </CardTitle>
              <p className="text-xs text-slate-500">{preview.fileName}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="neutral">
                {t.hr.importWizard.totalRows}: {preview.totalRows}
              </Badge>
              <Badge tone="success">
                {t.hr.importWizard.validRows}: {preview.validCount}
              </Badge>
              <Badge tone="warning">
                {t.hr.importWizard.duplicateRows}: {preview.duplicateCount}
              </Badge>
              <Badge tone="danger">
                {t.hr.importWizard.errorRows}: {preview.errorCount}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">{t.attendance.columns.employee}</th>
                    <th className="py-2 pr-3">Date / Time (ICT)</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">{t.attendance.columns.status}</th>
                    <th className="py-2">Errors</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr
                      key={r.rowNumber}
                      className="border-b border-slate-100 dark:border-slate-800/60"
                    >
                      <td className="py-2 pr-3 font-mono">{r.rowNumber}</td>
                      <td className="py-2 pr-3 font-mono">{r.data.employeeCode}</td>
                      <td className="py-2 pr-3 font-mono">
                        {r.data.punchDate} {r.data.punchTime}
                      </td>
                      <td className="py-2 pr-3">{r.data.punchType}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge
                          status={r.status}
                          toneOverride={
                            r.status === 'VALID'
                              ? 'success'
                              : r.status === 'VALIDATION_ERROR'
                                ? 'danger'
                                : 'warning'
                          }
                        />
                      </td>
                      <td className="py-2 text-rose-600 dark:text-rose-400">
                        {r.errors.join('; ') || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {preview.canCommit && !commitResult ? (
              <Button disabled={busy} onClick={() => void handleCommit()}>
                <UploadCloud className="mr-1.5 h-4 w-4" />
                {t.attendance.importWizard.commitButton} ({preview.validCount})
              </Button>
            ) : null}

            {commitResult ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {t.attendance.importWizard.commitSuccess} ({commitResult.insertedRawCount} raw /{' '}
                    {commitResult.processedDailyCount} daily)
                  </span>
                </div>
                <Link href="/attendance">
                  <Button size="sm" variant="outline">
                    {t.attendance.navDashboard}
                  </Button>
                </Link>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function AttendanceImportPage() {
  return (
    <AppShell requiredPermission="attendance:import:manage">
      <AttendanceImportInner />
    </AppShell>
  );
}

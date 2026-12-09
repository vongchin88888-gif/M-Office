'use client';

import * as React from 'react';
import type { FileObjectDto, ModuleCode } from '@moffice/types';
import { storagePresignUploadSchema } from '@moffice/validation';
import { Button, Card, CardContent, CardHeader, CardTitle, StatusBadge, cn } from '@moffice/ui';
import { Download, FileCheck2, UploadCloud } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, resolveStorageUrl, storageApi } from '@/lib/api';

export function FileUploader({
  moduleCode,
  onUploaded,
}: {
  moduleCode: ModuleCode;
  onUploaded?: (file: FileObjectDto) => void;
}) {
  const { t } = useAppContext();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = React.useState<FileObjectDto[]>([]);

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setErrorMsg(null);

    const normalizedMime =
      file.name.toLowerCase().endsWith('.csv') &&
      (!file.type || file.type === 'application/vnd.ms-excel' || file.type === 'text/plain')
        ? 'text/csv'
        : file.type;

    const parsed = storagePresignUploadSchema.safeParse({
      fileName: file.name,
      mimeType: normalizedMime,
      sizeBytes: file.size,
      moduleCode,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }

    setUploading(true);
    try {
      const presign = await storageApi.presignUpload(parsed.data);
      const putResult = await storageApi.uploadToPresignedUrl(presign.data.url, file);
      const confirmed = await storageApi.confirmUpload(presign.data.fileObjectId, putResult.sha256);
      setUploadedFiles((prev) => [confirmed.data, ...prev]);
      onUploaded?.(confirmed.data);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : t.components.states.errorTitle,
      );
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDownload = async (fileId: string) => {
    try {
      const res = await storageApi.presignDownload(fileId);
      const href = resolveStorageUrl(res.data.url);
      window.open(href, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
          <UploadCloud className="h-4 w-4 text-[#0057B8]" />
          <span>{t.components.uploader.title}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={cn(
            'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0EA5E9]',
            dragging
              ? 'border-[#0057B8] bg-sky-50 dark:bg-sky-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-[#0EA5E9]',
          )}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.xlsx,.docx,.csv"
            className="hidden"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          <UploadCloud className="h-8 w-8 text-[#0057B8] dark:text-[#0EA5E9]" />
          <p className="mt-2 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100">
            {uploading ? t.components.uploader.uploading : t.components.uploader.dropPrompt}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {t.components.uploader.allowedHint}
          </p>
          <Button variant="outline" size="sm" className="mt-3" disabled={uploading}>
            {t.components.uploader.selectButton}
          </Button>
        </div>

        {errorMsg ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}

        {uploadedFiles.length > 0 ? (
          <div className="space-y-2">
            {uploadedFiles.map((f) => (
              <div
                key={f.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{f.originalName}</p>
                    <p className="truncate font-mono text-[11px] text-slate-500">
                      {(f.sizeBytes / 1024).toFixed(1)} KB
                      {f.sha256 ? ` · SHA-256 ${f.sha256.slice(0, 12)}…` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge
                    status={f.status}
                    label={
                      f.status === 'ACTIVE'
                        ? t.components.uploader.statusActive
                        : t.components.uploader.statusPending
                    }
                  />
                  <Button variant="outline" size="sm" onClick={() => void handleDownload(f.id)}>
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.components.uploader.downloadPrivate}</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

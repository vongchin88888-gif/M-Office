'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { Check, Download, ExternalLink, FileText } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, documentsApi, essApi, hrApi, resolveStorageUrl } from '@/lib/api';

export default function EssDocumentsPage() {
  const { t, locale, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const dashQuery = useQuery({
    queryKey: ['ess-documents-dash'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const profileQuery = useQuery({
    queryKey: ['ess-profile-docs'],
    queryFn: () => essApi.profile(),
  });

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const handleAcknowledge = async (docId: string) => {
    setBusyId(docId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await documentsApi.acknowledge(docId);
      setNotice(t.app.save);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-documents-dash'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['documents-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadM05Doc = async (docId: string) => {
    setBusyId(docId);
    setErrorMsg(null);
    try {
      const res = await documentsApi.downloadSigned(docId);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadHrDoc = async (docId: string) => {
    setBusyId(docId);
    setErrorMsg(null);
    try {
      const res = await hrApi.downloadDocument(docId);
      window.open(resolveStorageUrl(res.data.url), '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const docsSummary = dashQuery.data?.data?.documentsSummary;
  const hrDocs = profileQuery.data?.data?.employee?.documents ?? [];

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <FileText className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.documents}
            </h1>
            <p className="text-xs text-slate-500">{t.documents.securityNotice}</p>
          </div>
          {hasPermission('documents:registry:view') ? (
            <Link href="/documents">
              <Button variant="outline" className="min-h-[40px]">
                {t.ess.actions.openFullModule} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </Link>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            {notice}
          </div>
        ) : null}

        {dashQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

        {docsSummary ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                <span>
                  {t.modules.M05} ({docsSummary.totalMyDocs})
                </span>
                <Badge tone={docsSummary.unreadRoutedCount > 0 ? 'warning' : 'success'}>
                  {t.shell.unreadCountLabel}: {docsSummary.unreadRoutedCount}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {docsSummary.items.length === 0 ? (
                <EmptyState title={t.app.noData} className="py-6" />
              ) : (
                docsSummary.items.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {doc.registryNumber}
                        </span>
                        <Badge tone="neutral">{t.documents.directions[doc.direction]}</Badge>
                        <Badge tone="info">
                          {t.documents.confidentiality[doc.confidentiality]}
                        </Badge>
                        <StatusBadge status={doc.status} label={t.documents.statuses[doc.status]} />
                      </div>
                      <Link
                        href={`/documents/${doc.id}`}
                        className="block truncate text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
                      >
                        {locale === 'lo' ? doc.titleLo : doc.titleEn}
                      </Link>
                      <div className="text-[11px] text-slate-500">
                        {doc.ownerDepartmentCode} · {doc.documentDate} · v{doc.currentVersionNo}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {doc.primaryMimeType ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === doc.id}
                          onClick={() => void handleDownloadM05Doc(doc.id)}
                        >
                          <Download className="mr-1 h-3.5 w-3.5" />
                          {t.documents.actions.downloadPrivate}
                        </Button>
                      ) : null}
                      {doc.status !== 'DRAFT' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === doc.id}
                          onClick={() => void handleAcknowledge(doc.id)}
                        >
                          <Check className="mr-1 h-3.5 w-3.5" />
                          {t.documents.actions.markReadAck}
                        </Button>
                      ) : null}
                      <Link href={`/documents/${doc.id}`}>
                        <Button variant="ghost" size="sm" className="min-h-[40px]">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              {t.modules.M02} ({hrDocs.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {profileQuery.isLoading ? (
              <SkeletonLoader className="h-24 w-full" />
            ) : hrDocs.length === 0 ? (
              <EmptyState title={t.app.noData} className="py-6" />
            ) : (
              hrDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">
                      {locale === 'lo' ? doc.titleLo : doc.titleEn}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {t.hr.docTypes[doc.docType]} ·{' '}
                      {formatVientianeTimestamp(doc.createdAt, locale)}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-[40px]"
                    disabled={busyId === doc.id}
                    onClick={() => void handleDownloadHrDoc(doc.id)}
                  >
                    <Download className="mr-1 h-3.5 w-3.5" />
                    {t.documents.actions.downloadPrivate}
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </EssWorkspaceShell>
  );
}

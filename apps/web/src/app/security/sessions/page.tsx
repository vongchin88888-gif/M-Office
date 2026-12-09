'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import { Badge, Button, Card, CardContent, Input, Select } from '@moffice/ui';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { ApiClientError, securityApi } from '@/lib/api';

export default function SessionsManagementPage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const params = React.useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '15' });
    if (search.trim()) p.set('search', search.trim());
    if (statusFilter) {
      p.set('crossFilterKey', 'status');
      p.set('crossFilterValue', statusFilter);
    }
    return p;
  }, [page, search, statusFilter]);

  const sessionsQuery = useQuery({
    queryKey: ['security-sessions', params.toString()],
    queryFn: () => securityApi.sessions(params),
    enabled: hasPermission('security:sessions:view'),
  });

  const data = sessionsQuery.data?.data;

  const handleRevoke = async (sessionId: string) => {
    setErrorMsg(null);
    try {
      await securityApi.revokeSession(sessionId);
      await queryClient.invalidateQueries({ queryKey: ['security-sessions'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  return (
    <AppShell requiredPermission="security:sessions:view">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{t.sessions.title}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.sessions.subtitle}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void sessionsQuery.refetch()}>
            <RefreshCw className="h-4 w-4" />
            <span>{t.app.refresh}</span>
          </Button>
        </div>

        {errorMsg ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}

        <Card>
          <CardContent className="grid grid-cols-1 gap-3 pt-5 sm:grid-cols-2">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t.app.searchPlaceholder}
            />
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t.sessions.columns.status}</option>
              <option value="ACTIVE">{t.sessions.activeBadge}</option>
              <option value="REVOKED">{t.sessions.revokedBadge}</option>
            </Select>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-2 pr-4">{t.sessions.columns.user}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.department}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.ip}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.lastActive}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.status}</th>
                    <th className="py-2">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.items ?? []).map((s) => (
                    <tr
                      key={s.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                    >
                      <td className="py-2.5 pr-4">
                        <p className="font-medium">
                          {locale === 'lo' ? s.displayNameLo : s.displayNameEn}
                        </p>
                        <p className="font-mono text-xs text-slate-500">{s.username}</p>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">{s.departmentCode ?? '-'}</td>
                      <td className="py-2.5 pr-4 font-mono text-xs">{s.ipAddress ?? '-'}</td>
                      <td className="py-2.5 pr-4 text-xs">
                        {formatVientianeTimestamp(s.lastActiveAt, locale)}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge tone={s.revokedAt ? 'danger' : s.isCurrent ? 'info' : 'success'}>
                          {s.revokedAt
                            ? t.sessions.revokedBadge
                            : s.isCurrent
                              ? t.sessions.currentBadge
                              : t.sessions.activeBadge}
                        </Badge>
                      </td>
                      <td className="py-2.5">
                        {!s.revokedAt && hasPermission('security:sessions:manage') ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleRevoke(s.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            <span>{t.sessions.revokeSession}</span>
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

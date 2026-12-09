'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import type { ModuleCode } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Select,
  SkeletonLoader,
} from '@moffice/ui';
import { Bell, Check, CheckCheck, Megaphone } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, platformUiApi } from '@/lib/api';

const FILTER_MODULES: Array<ModuleCode | 'ALL'> = [
  'ALL',
  'M02',
  'M03',
  'M05',
  'M06',
  'M07',
  'M10',
  'M12',
  'M14',
];

export default function EssNotificationsPage() {
  const { t, locale } = useAppContext();
  const queryClient = useQueryClient();

  const [moduleFilter, setModuleFilter] = React.useState<ModuleCode | 'ALL'>('ALL');
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const notifQuery = useQuery({
    queryKey: ['ess-notifications-inbox'],
    queryFn: () => platformUiApi.notifications(50),
  });

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    setErrorMsg(null);
    try {
      await platformUiApi.markNotificationRead(id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-notifications-inbox'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId('ALL');
    setErrorMsg(null);
    try {
      await platformUiApi.markAllNotificationsRead();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-notifications-inbox'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const payload = notifQuery.data?.data;
  const filteredItems = React.useMemo(() => {
    const items = payload?.items ?? [];
    return items.filter((n) => {
      if (moduleFilter !== 'ALL' && n.moduleCode !== moduleFilter) return false;
      if (unreadOnly && n.isRead) return false;
      return true;
    });
  }, [payload, moduleFilter, unreadOnly]);

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Bell className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.notifications}
            </h1>
            <p className="text-xs text-slate-500">
              {t.shell.unreadCountLabel}: {payload?.unreadCount ?? 0}
            </p>
          </div>
          <Button
            variant="outline"
            className="min-h-[40px]"
            disabled={busyId === 'ALL' || (payload?.unreadCount ?? 0) === 0}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck className="mr-1.5 h-4 w-4" />
            {t.ess.actions.markAllRead}
          </Button>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <Megaphone className="h-4 w-4 shrink-0" />
            <span>{t.ess.dependencies.m11Notice}</span>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value as ModuleCode | 'ALL')}
            className="min-h-[40px] sm:w-56"
          >
            {FILTER_MODULES.map((m) => (
              <option key={m} value={m}>
                {m === 'ALL' ? t.ess.dashboard.allModules : `${m} · ${t.modules[m]}`}
              </option>
            ))}
          </Select>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="h-4 w-4"
            />
            <span>{t.shell.unreadCountLabel}</span>
          </label>
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {notifQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

        {payload ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.shell.notificationsTitle} ({filteredItems.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {filteredItems.length === 0 ? (
                <EmptyState title={t.shell.noNotifications} className="py-6" />
              ) : (
                filteredItems.map((n) => (
                  <div
                    key={n.id}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <Badge tone={n.isRead ? 'neutral' : 'info'}>{n.moduleCode}</Badge>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {locale === 'lo' ? n.titleLo : n.titleEn}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {locale === 'lo' ? n.messageLo : n.messageEn}
                      </p>
                      <div className="font-mono text-[11px] text-slate-400">
                        {formatVientianeTimestamp(n.createdAt, locale)}
                      </div>
                    </div>
                    {!n.isRead ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[40px] shrink-0"
                        disabled={busyId === n.id}
                        onClick={() => void handleMarkRead(n.id)}
                      >
                        <Check className="mr-1 h-3.5 w-3.5" />
                        {t.ess.actions.markRead}
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </EssWorkspaceShell>
  );
}

'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { Briefcase, ExternalLink, MapPin } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, essApi, meetingsApi } from '@/lib/api';

export default function EssMeetingsPage() {
  const { t, locale } = useAppContext();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const dashQuery = useQuery({
    queryKey: ['ess-meetings'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const handleRsvp = async (
    meetingId: string,
    rsvpStatus: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE',
  ) => {
    setBusyId(meetingId);
    setErrorMsg(null);
    setNotice(null);
    try {
      await meetingsApi.respondRsvp(meetingId, { rsvpStatus });
      setNotice(t.meetings.messages.rsvpSaved);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-meetings'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['meetings-dashboard'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  const meetings = dashQuery.data?.data?.upcomingMeetings ?? [];

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Briefcase className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.meetings}
            </h1>
            <p className="text-xs text-slate-500">{t.app.timezoneLabel}</p>
          </div>
          <Link href="/meetings">
            <Button variant="outline" className="min-h-[40px]">
              {t.ess.actions.openFullModule} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </Link>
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

        {dashQuery.data ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.ess.dashboard.upcomingMeetingsCard} ({meetings.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {meetings.length === 0 ? (
                <EmptyState title={t.meetings.messages.noUpcomingMeetings} className="py-6" />
              ) : (
                meetings.map((m) => (
                  <div
                    key={m.id}
                    className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                            {m.bookingCode}
                          </span>
                          <Badge tone="neutral">{m.departmentCode}</Badge>
                          <StatusBadge status={m.status} label={t.meetings.statuses[m.status]} />
                          {m.myRsvpStatus ? (
                            <Badge tone={m.myRsvpStatus === 'ACCEPTED' ? 'success' : 'info'}>
                              {m.myRsvpStatus}
                            </Badge>
                          ) : null}
                        </div>
                        <Link
                          href={`/meetings/${m.id}`}
                          className="block text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
                        >
                          {locale === 'lo' ? m.titleLo : m.titleEn}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                          <span>
                            {m.occurrenceDateLocal} {m.startTimeLocal}–{m.endTimeLocal}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {m.roomCode} ({locale === 'lo' ? m.roomNameLo : m.roomNameEn})
                          </span>
                        </div>
                      </div>

                      <Link href={`/meetings/${m.id}`}>
                        <Button variant="outline" size="sm" className="min-h-[40px]">
                          {t.meetings.actions.viewDetail}
                        </Button>
                      </Link>
                    </div>

                    {m.status !== 'CANCELLED' && m.status !== 'COMPLETED' ? (
                      <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-2 sm:flex sm:flex-wrap dark:border-slate-800">
                        <Button
                          variant={m.myRsvpStatus === 'ACCEPTED' ? 'primary' : 'outline'}
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === m.id}
                          onClick={() => void handleRsvp(m.id, 'ACCEPTED')}
                        >
                          {t.meetings.actions.acceptInvite}
                        </Button>
                        <Button
                          variant={m.myRsvpStatus === 'TENTATIVE' ? 'primary' : 'outline'}
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === m.id}
                          onClick={() => void handleRsvp(m.id, 'TENTATIVE')}
                        >
                          {t.meetings.actions.tentativeInvite}
                        </Button>
                        <Button
                          variant={m.myRsvpStatus === 'DECLINED' ? 'danger' : 'ghost'}
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === m.id}
                          onClick={() => void handleRsvp(m.id, 'DECLINED')}
                        >
                          {t.meetings.actions.declineInvite}
                        </Button>
                      </div>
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

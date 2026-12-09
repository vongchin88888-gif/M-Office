'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Locale } from '@moffice/types';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Select,
  SkeletonLoader,
} from '@moffice/ui';
import { Globe, Moon, Save, Settings, ShieldCheck, Sun } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, essApi } from '@/lib/api';

const ESS_TAB_ROUTES = [
  '/ess',
  '/ess/profile',
  '/ess/attendance',
  '/ess/timesheet',
  '/ess/leave',
  '/ess/tasks',
  '/ess/documents',
  '/ess/meetings',
  '/ess/notifications',
] as const;

export default function EssPreferencesPage() {
  const { t, locale, setLocale, darkMode, setDarkMode } = useAppContext();
  const queryClient = useQueryClient();

  const prefQuery = useQuery({
    queryKey: ['ess-user-preferences'],
    queryFn: () => essApi.getPreferences(),
  });

  const [preferredLocale, setPreferredLocale] = React.useState<Locale>(locale);
  const [preferredTheme, setPreferredTheme] = React.useState<'light' | 'dark'>(
    darkMode ? 'dark' : 'light',
  );
  const [defaultEssTab, setDefaultEssTab] = React.useState<string>('/ess');
  const [emailNotifications, setEmailNotifications] = React.useState(true);
  const [inAppNotifications, setInAppNotifications] = React.useState(true);

  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    const p = prefQuery.data?.data;
    if (!p) return;
    setPreferredLocale(p.preferredLocale);
    setPreferredTheme(p.preferredTheme);
    setDefaultEssTab(p.defaultEssTab ?? '/ess');
    setEmailNotifications(p.emailNotifications);
    setInAppNotifications(p.inAppNotifications);
  }, [prefQuery.data]);

  const tabLabel = (route: string) => {
    switch (route) {
      case '/ess/profile':
        return t.ess.nav.profile;
      case '/ess/attendance':
        return t.ess.nav.attendance;
      case '/ess/timesheet':
        return t.ess.nav.timesheet;
      case '/ess/leave':
        return t.ess.nav.leave;
      case '/ess/tasks':
        return t.ess.nav.tasks;
      case '/ess/documents':
        return t.ess.nav.documents;
      case '/ess/meetings':
        return t.ess.nav.meetings;
      case '/ess/notifications':
        return t.ess.nav.notifications;
      default:
        return t.ess.nav.dashboard;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await essApi.updatePreferences({
        preferredLocale,
        preferredTheme,
        defaultEssTab,
        emailNotifications,
        inAppNotifications,
      });
      setLocale(res.data.preferredLocale);
      setDarkMode(res.data.preferredTheme === 'dark');
      setNotice(t.ess.preferences.savedSuccess);
      await queryClient.invalidateQueries({ queryKey: ['ess-user-preferences'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Settings className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.preferences.title}
            </h1>
            <p className="text-xs text-slate-500">{t.ess.preferences.subtitle}</p>
          </div>
          <Link href="/ess/security">
            <Button variant="outline" className="min-h-[40px]">
              <ShieldCheck className="mr-1.5 h-4 w-4 text-[#0057B8]" />
              {t.ess.actions.openSecuritySettings}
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

        {prefQuery.isLoading ? <SkeletonLoader className="h-52 w-full" /> : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t.ess.preferences.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.ess.preferences.preferredLocale}
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setPreferredLocale('lo')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                      preferredLocale === 'lo'
                        ? 'border-[#0057B8] bg-[#0057B8]/10 text-[#0057B8] dark:border-[#0EA5E9] dark:text-[#0EA5E9]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <Globe className="h-4 w-4" />
                    <span>{t.ess.preferences.laoOption}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreferredLocale('en')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                      preferredLocale === 'en'
                        ? 'border-[#0057B8] bg-[#0057B8]/10 text-[#0057B8] dark:border-[#0EA5E9] dark:text-[#0EA5E9]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <Globe className="h-4 w-4" />
                    <span>{t.ess.preferences.englishOption}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.ess.preferences.preferredTheme}
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setPreferredTheme('light')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                      preferredTheme === 'light'
                        ? 'border-[#0057B8] bg-[#0057B8]/10 text-[#0057B8] dark:border-[#0EA5E9] dark:text-[#0EA5E9]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <Sun className="h-4 w-4" />
                    <span>{t.app.themeLight}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreferredTheme('dark')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                      preferredTheme === 'dark'
                        ? 'border-[#0057B8] bg-[#0057B8]/10 text-[#0057B8] dark:border-[#0EA5E9] dark:text-[#0EA5E9]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <Moon className="h-4 w-4" />
                    <span>{t.app.themeDark}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t.ess.preferences.defaultLandingTab}
                </label>
                <Select
                  value={defaultEssTab}
                  onChange={(e) => setDefaultEssTab(e.target.value)}
                  className="min-h-[44px]"
                >
                  {ESS_TAB_ROUTES.map((route) => (
                    <option key={route} value={route}>
                      {tabLabel(route)} ({route})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-2">
                <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={inAppNotifications}
                    onChange={(e) => setInAppNotifications(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>{t.ess.preferences.inAppNotifications}</span>
                </label>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={emailNotifications}
                    onChange={(e) => setEmailNotifications(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>{t.ess.preferences.emailNotifications}</span>
                </label>
              </div>

              <Button
                type="submit"
                variant="primary"
                className="min-h-[44px] w-full sm:w-auto"
                disabled={saving}
              >
                <Save className="mr-1.5 h-4 w-4" />
                {t.ess.actions.savePreferences}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </EssWorkspaceShell>
  );
}

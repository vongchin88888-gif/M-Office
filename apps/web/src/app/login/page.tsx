'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from '@moffice/ui';
import { Eye, EyeOff, KeyRound, Languages, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, authApi } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const { locale, toggleLocale, darkMode, toggleDarkMode, t, setAuthenticatedUser } =
    useAppContext();

  const [identifier, setIdentifier] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [mfaChallengeToken, setMfaChallengeToken] = React.useState<string | null>(null);
  const [mfaCode, setMfaCode] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await authApi.login({ identifier: identifier.trim(), password });
      if (res.data.mfaRequired && res.data.mfaChallengeToken) {
        setMfaChallengeToken(res.data.mfaChallengeToken);
        return;
      }
      if (res.data.user) {
        setAuthenticatedUser(res.data.user);
        const canUsers = res.data.user.permissions.some((p) => p.code === 'admin:users:view');
        const canAudit = res.data.user.permissions.some((p) => p.code === 'security:audit:audit');
        router.push(canUsers ? '/admin/users' : canAudit ? '/security' : '/ess/security');
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeToken) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await authApi.verifyMfa({
        challengeToken: mfaChallengeToken,
        code: mfaCode.trim(),
      });
      if (res.data.user) {
        setAuthenticatedUser(res.data.user);
        router.push('/ess/security');
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-gradient-to-br from-[#10233F] via-[#0057B8] to-[#0EA5E9] p-4 sm:p-6">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5 text-white">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 font-bold backdrop-blur">
            M
          </div>
          <div>
            <p className="text-base font-bold leading-tight">{t.app.name}</p>
            <p className="text-xs text-sky-100">{t.app.organizationPlaceholder}</p>
          </div>
        </Link>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={toggleLocale}
            className="border-white/30 bg-white/10 text-white hover:bg-white/20"
            data-testid="locale-toggle"
          >
            <Languages className="h-4 w-4" />
            <span>{locale === 'lo' ? 'LO / EN' : 'EN / LO'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={toggleDarkMode}
            className="border-white/30 bg-white/10 text-white hover:bg-white/20"
            data-testid="theme-toggle"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      <main className="mx-auto my-8 w-full max-w-md">
        <Card className="border-0 shadow-2xl">
          <CardHeader className="space-y-1 text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0057B8]/10 text-[#0057B8] dark:bg-sky-900/40 dark:text-[#0EA5E9]">
              {mfaChallengeToken ? <KeyRound className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
            </div>
            <CardTitle className="text-xl">
              {mfaChallengeToken ? t.auth.mfaTitle : t.auth.loginTitle}
            </CardTitle>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mfaChallengeToken ? t.auth.mfaPrompt : t.auth.loginSubtitle}
            </p>
          </CardHeader>

          <CardContent className="space-y-4">
            {errorMsg ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            ) : null}

            {!mfaChallengeToken ? (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.auth.identifierLabel}
                  </label>
                  <Input
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={t.auth.identifierPlaceholder}
                    autoComplete="username"
                    required
                    data-testid="login-identifier"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.auth.passwordLabel}
                  </label>
                  <div className="relative">
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                      className="pr-10"
                      data-testid="login-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={t.auth.passwordLabel}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={submitting}
                  data-testid="login-submit"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{submitting ? t.app.loading : t.auth.submitLogin}</span>
                </Button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                  <Link
                    href="/reset-password"
                    className="font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                  >
                    {t.auth.forgotPassword}
                  </Link>
                  <Link
                    href="/activate"
                    className="font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                  >
                    {t.auth.activateAccount}
                  </Link>
                </div>
              </form>
            ) : (
              <form onSubmit={handleMfaSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.auth.mfaCodeLabel}
                  </label>
                  <Input
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456"
                    required
                    data-testid="mfa-code-input"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={submitting}
                  data-testid="mfa-verify-submit"
                >
                  {submitting ? t.app.loading : t.auth.verifyMfa}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setMfaChallengeToken(null);
                    setMfaCode('');
                  }}
                >
                  {t.auth.backToLogin}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </main>

      <p className="text-center text-xs text-sky-100/90">{t.app.timezoneLabel}</p>
    </div>
  );
}

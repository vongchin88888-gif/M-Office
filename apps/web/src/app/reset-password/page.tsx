'use client';

import * as React from 'react';
import Link from 'next/link';
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from '@moffice/ui';
import { CheckCircle2, Languages } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, authApi } from '@/lib/api';

export default function ResetPasswordPage() {
  const { locale, toggleLocale, t } = useAppContext();
  const [identifier, setIdentifier] = React.useState('');
  const [token, setToken] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [requested, setRequested] = React.useState(false);
  const [confirmed, setConfirmed] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await authApi.requestReset({ identifier: identifier.trim() });
      setRequested(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await authApi.confirmReset({ token: token.trim(), newPassword });
      setConfirmed(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F1F5F9] dark:bg-[#0B1324] p-4">
      <div className="w-full max-w-md space-y-4">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={toggleLocale}>
            <Languages className="h-4 w-4 text-[#0057B8]" />
            <span>{locale === 'lo' ? 'LO / EN' : 'EN / LO'}</span>
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{t.auth.resetRequestTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {errorMsg ? (
              <p className="rounded-lg bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-700 dark:text-rose-300">
                {errorMsg}
              </p>
            ) : null}

            {requested ? (
              <p className="rounded-lg bg-sky-50 dark:bg-sky-950/50 p-3 text-xs text-[#0057B8] dark:text-sky-300">
                {t.auth.resetGenericMessage}
              </p>
            ) : (
              <form onSubmit={handleRequest} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">{t.auth.identifierLabel}</label>
                  <Input
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" variant="outline" className="w-full">
                  {t.auth.requestResetButton}
                </Button>
              </form>
            )}

            <hr className="border-slate-200 dark:border-slate-800" />

            {confirmed ? (
              <div className="space-y-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-800 dark:text-emerald-200">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{t.auth.resetSuccess}</span>
                </div>
                <Link href="/login">
                  <Button variant="primary" size="sm">
                    {t.auth.backToLogin}
                  </Button>
                </Link>
              </div>
            ) : (
              <form onSubmit={handleConfirm} className="space-y-3">
                <p className="text-sm font-semibold">{t.auth.resetConfirmTitle}</p>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">{t.auth.tokenLabel}</label>
                  <Input value={token} onChange={(e) => setToken(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">{t.auth.newPasswordLabel}</label>
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" variant="primary" className="w-full">
                  {t.auth.confirmPasswordButton}
                </Button>
              </form>
            )}

            <Link
              href="/login"
              className="block text-center text-xs text-[#0057B8] hover:underline"
            >
              {t.auth.backToLogin}
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

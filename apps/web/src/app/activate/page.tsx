'use client';

import * as React from 'react';
import Link from 'next/link';
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from '@moffice/ui';
import { CheckCircle2, Languages } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, authApi } from '@/lib/api';

export default function ActivateAccountPage() {
  const { locale, toggleLocale, t } = useAppContext();
  const [token, setToken] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [done, setDone] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await authApi.activate({ token: token.trim(), newPassword });
      setDone(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    } finally {
      setSubmitting(false);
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
            <CardTitle>{t.auth.activateTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {done ? (
              <div className="space-y-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-800 dark:text-emerald-200">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{t.auth.activationSuccess}</span>
                </div>
                <Link href="/login">
                  <Button variant="primary" size="sm">
                    {t.auth.backToLogin}
                  </Button>
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {errorMsg ? (
                  <p className="rounded-lg bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {errorMsg}
                  </p>
                ) : null}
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
                <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
                  {t.auth.confirmPasswordButton}
                </Button>
                <Link
                  href="/login"
                  className="block text-center text-xs text-[#0057B8] hover:underline"
                >
                  {t.auth.backToLogin}
                </Link>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

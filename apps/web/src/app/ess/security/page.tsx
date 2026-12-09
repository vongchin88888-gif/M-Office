'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from '@moffice/ui';
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { ApiClientError, authApi } from '@/lib/api';

export default function EssSecurityPage() {
  const { locale, t, user, refreshSessionUser } = useAppContext();
  const queryClient = useQueryClient();

  const [setupData, setSetupData] = React.useState<{
    qrCodeDataUrl: string;
    secretMasked: string;
    setupToken: string;
  } | null>(null);
  const [totpCode, setTotpCode] = React.useState('');
  const [backupCodes, setBackupCodes] = React.useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = React.useState('');
  const [disableCode, setDisableCode] = React.useState('');

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['my-sessions'],
    queryFn: () => authApi.mySessions(),
    enabled: Boolean(user),
  });

  const handleStartMfa = async () => {
    setErrorMsg(null);
    try {
      const res = await authApi.setupMfa();
      setSetupData(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const handleConfirmMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupData) return;
    setErrorMsg(null);
    try {
      const res = await authApi.confirmMfa({
        setupToken: setupData.setupToken,
        code: totpCode.trim(),
      });
      setBackupCodes(res.data.backupCodes);
      setSetupData(null);
      setTotpCode('');
      await refreshSessionUser();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await authApi.disableMfa({ password: disablePassword, code: disableCode.trim() });
      setDisablePassword('');
      setDisableCode('');
      await refreshSessionUser();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback(t.auth.resetSuccess);
      await queryClient.invalidateQueries({ queryKey: ['my-sessions'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const handleRevokeSession = async (id: string) => {
    await authApi.revokeMySession(id);
    await queryClient.invalidateQueries({ queryKey: ['my-sessions'] });
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{t.nav.mySecurity}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.auth.mfaSetupDesc}</p>
          </div>
          {user ? (
            <Badge tone={user.mfaEnabled ? 'success' : 'warning'}>
              <ShieldCheck className="h-3.5 w-3.5" />
              {user.mfaEnabled ? t.auth.mfaEnabledBadge : t.auth.mfaDisabledBadge}
            </Badge>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}
        {feedback ? (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/50 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {feedback}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#0057B8]" />
                <span>{t.auth.mfaSetupTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {backupCodes ? (
                <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-4">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                    {t.auth.mfaBackupCodesTitle}
                  </p>
                  <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                    {backupCodes.map((code) => (
                      <div key={code} className="rounded bg-white dark:bg-slate-900 px-2 py-1">
                        {code}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {!user?.mfaEnabled ? (
                !setupData ? (
                  <Button variant="primary" onClick={handleStartMfa}>
                    {t.auth.mfaStartSetup}
                  </Button>
                ) : (
                  <form onSubmit={handleConfirmMfa} className="space-y-3">
                    <img
                      src={setupData.qrCodeDataUrl}
                      alt="MFA QR"
                      className="h-40 w-40 rounded-xl border border-slate-200 bg-white p-2"
                    />
                    <p className="font-mono text-xs text-slate-500">{setupData.secretMasked}</p>
                    <Input
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      required
                    />
                    <Button type="submit" variant="primary">
                      {t.auth.mfaEnable}
                    </Button>
                  </form>
                )
              ) : (
                <form onSubmit={handleDisableMfa} className="space-y-3">
                  <Input
                    type="password"
                    placeholder={t.auth.currentPasswordLabel}
                    value={disablePassword}
                    onChange={(e) => setDisablePassword(e.target.value)}
                    required
                  />
                  <Input
                    placeholder={t.auth.mfaCodeLabel}
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    required
                  />
                  <Button type="submit" variant="danger">
                    {t.auth.mfaDisable}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t.auth.changePasswordTitle}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleChangePassword} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.auth.currentPasswordLabel}</label>
                  <Input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.auth.newPasswordLabel}</label>
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" variant="primary">
                  {t.app.save}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{t.sessions.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-2 pr-4">{t.sessions.columns.ip}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.device}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.lastActive}</th>
                    <th className="py-2 pr-4">{t.sessions.columns.status}</th>
                    <th className="py-2">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {(sessionsQuery.data?.data ?? []).map((s) => (
                    <tr
                      key={s.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                    >
                      <td className="py-2.5 pr-4 font-mono text-xs">{s.ipAddress ?? '-'}</td>
                      <td className="py-2.5 pr-4 max-w-xs truncate">{s.userAgent ?? '-'}</td>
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
                        {!s.revokedAt ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleRevokeSession(s.id)}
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
    </EssWorkspaceShell>
  );
}

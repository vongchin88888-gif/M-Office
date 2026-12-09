'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DATA_SCOPES, MODULE_REGISTRY, PERMISSION_ACTIONS } from '@moffice/config';
import type { DataScope } from '@moffice/types';
import { Badge, Button, Card, CardContent, Select } from '@moffice/ui';
import { CheckCircle2, Save } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { adminApi, ApiClientError } from '@/lib/api';

export default function PermissionMatrixPage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [selectedRoleId, setSelectedRoleId] = React.useState('');
  const [moduleFilter, setModuleFilter] = React.useState('');
  const [actionFilter, setActionFilter] = React.useState('');
  const [grantsMap, setGrantsMap] = React.useState<Map<string, DataScope>>(new Map());
  const [savedBanner, setSavedBanner] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => adminApi.roles(),
    enabled: hasPermission('admin:roles:view'),
  });

  const permissionsQuery = useQuery({
    queryKey: ['admin-permissions'],
    queryFn: () => adminApi.permissions(),
    enabled: hasPermission('admin:roles:view'),
  });

  const roles = rolesQuery.data?.data ?? [];
  const permissions = permissionsQuery.data?.data ?? [];

  React.useEffect(() => {
    if (!roles.length) return;
    if (!selectedRoleId) {
      const searchParams = new URLSearchParams(window.location.search);
      const fromUrl = searchParams.get('roleId');
      const found = fromUrl ? roles.find((r) => r.id === fromUrl) : undefined;
      setSelectedRoleId(found?.id ?? roles[0]!.id);
    }
  }, [roles, selectedRoleId]);

  const activeRole = React.useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId],
  );

  React.useEffect(() => {
    if (!activeRole) return;
    const next = new Map<string, DataScope>();
    for (const rp of activeRole.permissions) {
      next.set(rp.permissionId, rp.dataScope);
    }
    setGrantsMap(next);
  }, [activeRole]);

  const filteredPermissions = React.useMemo(
    () =>
      permissions.filter(
        (p) =>
          (!moduleFilter || p.moduleCode === moduleFilter) &&
          (!actionFilter || p.action === actionFilter),
      ),
    [permissions, moduleFilter, actionFilter],
  );

  const handleToggle = (permId: string, enabled: boolean) => {
    setSavedBanner(false);
    setGrantsMap((prev) => {
      const next = new Map(prev);
      if (enabled) next.set(permId, activeRole?.defaultScope ?? 'OWN');
      else next.delete(permId);
      return next;
    });
  };

  const handleScopeChange = (permId: string, scope: DataScope) => {
    setSavedBanner(false);
    setGrantsMap((prev) => {
      const next = new Map(prev);
      next.set(permId, scope);
      return next;
    });
  };

  const handleSave = async () => {
    if (!activeRole) return;
    setErrorMsg(null);
    setSavedBanner(false);
    try {
      const grants = Array.from(grantsMap.entries()).map(([permissionId, dataScope]) => ({
        permissionId,
        dataScope,
      }));
      await adminApi.updateRolePermissions(activeRole.id, grants);
      setSavedBanner(true);
      await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  const canManage = hasPermission('admin:roles:manage');

  return (
    <AppShell requiredPermission="admin:roles:view">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{t.permissions.title}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.permissions.subtitle}</p>
          </div>
          {canManage && activeRole ? (
            <Button variant="primary" onClick={handleSave}>
              <Save className="h-4 w-4" />
              <span>{t.permissions.saveMatrix}</span>
            </Button>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}
        {savedBanner ? (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            <span>{t.permissions.savedSuccess}</span>
          </div>
        ) : null}

        <Card>
          <CardContent className="grid grid-cols-1 gap-3 pt-5 sm:grid-cols-3">
            <Select value={selectedRoleId} onChange={(e) => setSelectedRoleId(e.target.value)}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} · {locale === 'lo' ? r.nameLo : r.nameEn}
                </option>
              ))}
            </Select>

            <Select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
              <option value="">{t.permissions.allModules}</option>
              {MODULE_REGISTRY.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.code} · {t.modules[m.code]}
                </option>
              ))}
            </Select>

            <Select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
              <option value="">{t.permissions.allActions}</option>
              {PERMISSION_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {t.actionsLabels[a]}
                </option>
              ))}
            </Select>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-2 pr-4">{t.permissions.enabled}</th>
                    <th className="py-2 pr-4">Module</th>
                    <th className="py-2 pr-4">Action</th>
                    <th className="py-2 pr-4">Permission</th>
                    <th className="py-2">{t.permissions.scopeColumn}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPermissions.map((perm) => {
                    const grantedScope = grantsMap.get(perm.id);
                    const checked = Boolean(grantedScope);
                    return (
                      <tr
                        key={perm.id}
                        className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                      >
                        <td className="py-2.5 pr-4">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!canManage}
                            onChange={(e) => handleToggle(perm.id, e.target.checked)}
                            className="h-4 w-4 accent-[#0057B8]"
                          />
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge tone="neutral">{perm.moduleCode}</Badge>
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge tone="info">{t.actionsLabels[perm.action]}</Badge>
                        </td>
                        <td className="py-2.5 pr-4">
                          <p className="font-mono text-xs">{perm.code}</p>
                          <p className="text-xs text-slate-500">
                            {locale === 'lo' ? perm.descriptionLo : perm.descriptionEn}
                          </p>
                        </td>
                        <td className="py-2.5">
                          <Select
                            value={grantedScope ?? 'OWN'}
                            disabled={!checked || !canManage}
                            onChange={(e) =>
                              handleScopeChange(perm.id, e.target.value as DataScope)
                            }
                            className="max-w-xs"
                          >
                            {DATA_SCOPES.map((sc) => (
                              <option key={sc} value={sc}>
                                {t.scopes[sc]}
                              </option>
                            ))}
                          </Select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

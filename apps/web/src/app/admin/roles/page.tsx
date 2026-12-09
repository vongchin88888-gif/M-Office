'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DATA_SCOPES } from '@moffice/config';
import type { DataScope, RoleDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from '@moffice/ui';
import { Grid3x3, Pencil, Plus, ShieldCheck } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { adminApi, ApiClientError } from '@/lib/api';

export default function RolesEditorPage() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [editing, setEditing] = React.useState<RoleDto | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [code, setCode] = React.useState('');
  const [nameLo, setNameLo] = React.useState('');
  const [nameEn, setNameEn] = React.useState('');
  const [defaultScope, setDefaultScope] = React.useState<DataScope>('OWN');
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => adminApi.roles(),
    enabled: hasPermission('admin:roles:view'),
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (editing) {
        await adminApi.updateRole(editing.id, { nameLo, nameEn, defaultScope });
      } else {
        await adminApi.createRole({ code: code.toUpperCase(), nameLo, nameEn, defaultScope });
      }
      setEditing(null);
      setCreating(false);
      setCode('');
      setNameLo('');
      setNameEn('');
      await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.foundation.errorTitle);
    }
  };

  return (
    <AppShell requiredPermission="admin:roles:view">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{t.roles.title}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.roles.subtitle}</p>
          </div>
          {hasPermission('admin:roles:manage') ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setEditing(null);
                setCreating(true);
                setCode('');
                setNameLo('');
                setNameEn('');
                setDefaultScope('OWN');
              }}
            >
              <Plus className="h-4 w-4" />
              <span>{t.roles.createRole}</span>
            </Button>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 p-3 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(rolesQuery.data?.data ?? []).map((role) => (
            <Card key={role.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-[#0057B8]" />
                    <span>{locale === 'lo' ? role.nameLo : role.nameEn}</span>
                  </CardTitle>
                  <p className="mt-1 font-mono text-xs text-slate-500">{role.code}</p>
                </div>
                <Badge tone={role.isSystem ? 'info' : 'neutral'}>
                  {role.isSystem ? t.roles.systemBadge : t.roles.customBadge}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge tone="neutral">{t.scopes[role.defaultScope]}</Badge>
                  <Badge tone="success">
                    {role.userCount} {t.roles.usersCount}
                  </Badge>
                  <Badge tone="info">
                    {role.permissions.length} {t.roles.permissionsCount}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {hasPermission('admin:roles:manage') ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCreating(false);
                        setEditing(role);
                        setCode(role.code);
                        setNameLo(role.nameLo);
                        setNameEn(role.nameEn);
                        setDefaultScope(role.defaultScope);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>{t.roles.editRole}</span>
                    </Button>
                  ) : null}
                  <Link href={`/admin/permissions?roleId=${role.id}`}>
                    <Button variant="secondary" size="sm">
                      <Grid3x3 className="h-3.5 w-3.5" />
                      <span>{t.roles.openMatrix}</span>
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {creating || editing ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <Card className="w-full max-w-md">
              <CardHeader>
                <CardTitle>{editing ? t.roles.editRole : t.roles.createRole}</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSave} className="space-y-3">
                  {!editing ? (
                    <Input
                      placeholder={t.roles.code}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      required
                    />
                  ) : null}
                  <Input
                    placeholder={t.roles.nameLo}
                    value={nameLo}
                    onChange={(e) => setNameLo(e.target.value)}
                    required
                  />
                  <Input
                    placeholder={t.roles.nameEn}
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    required
                  />
                  <Select
                    value={defaultScope}
                    onChange={(e) => setDefaultScope(e.target.value as DataScope)}
                  >
                    {DATA_SCOPES.map((s) => (
                      <option key={s} value={s}>
                        {t.scopes[s]}
                      </option>
                    ))}
                  </Select>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setEditing(null);
                        setCreating(false);
                      }}
                    >
                      {t.app.cancel}
                    </Button>
                    <Button type="submit" variant="primary">
                      {t.app.save}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type { UserRowDto } from '@moffice/types';
import {
  Badge,
  Button,
  ConfirmationDialog,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  Select,
  StatusBadge,
} from '@moffice/ui';
import {
  KeyRound,
  Lock,
  Plus,
  Shield,
  ShieldCheck,
  Unlock,
  UserCheck,
  Users,
  UserX,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { adminApi, ApiClientError, downloadProtectedExport } from '@/lib/api';

function getVientianeDateOffset(daysOffset: number): string {
  const date = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Vientiane' }).format(date);
}

function UsersDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'createdAt',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M15');

  const [exporting, setExporting] = React.useState(false);
  const [showCreateModal, setShowCreateModal] = React.useState(false);
  const [assignModalUser, setAssignModalUser] = React.useState<UserRowDto | null>(null);
  const [lockTargetUser, setLockTargetUser] = React.useState<UserRowDto | null>(null);
  const [lockReason, setLockReason] = React.useState('');
  const [lockSubmitting, setLockSubmitting] = React.useState(false);
  const [issuedTokenModal, setIssuedTokenModal] = React.useState<{
    username: string;
    token: string;
    expiresAtUtc: string;
  } | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // Create User Form State
  const [newUsername, setNewUsername] = React.useState('');
  const [newEmail, setNewEmail] = React.useState('');
  const [newNameLo, setNewNameLo] = React.useState('');
  const [newNameEn, setNewNameEn] = React.useState('');
  const [newDeptId, setNewDeptId] = React.useState('');
  const [newRoleId, setNewRoleId] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');

  // Assign Role Form State
  const [assignRoleId, setAssignRoleId] = React.useState('');
  const [assignDeptScopeId, setAssignDeptScopeId] = React.useState('');

  const queryParams = React.useMemo(() => {
    const p = new URLSearchParams({
      page: String(filters.page),
      pageSize: '10',
      sortBy: filters.sortBy,
      sortDir: filters.sortDir,
    });
    if (filters.departmentId) p.set('departmentId', filters.departmentId);
    if (filters.from) p.set('from', filters.from);
    if (filters.to) p.set('to', filters.to);
    if (filters.search.trim()) p.set('search', filters.search.trim());
    if (filters.crossFilterKey && filters.crossFilterValue) {
      p.set('crossFilterKey', filters.crossFilterKey);
      p.set('crossFilterValue', filters.crossFilterValue);
    }
    return p;
  }, [filters]);

  const dashboardQuery = useQuery({
    queryKey: ['admin-users-dashboard', queryParams.toString()],
    queryFn: () => adminApi.usersDashboard(queryParams),
    enabled: hasPermission('admin:users:view'),
  });

  const rolesQuery = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => adminApi.roles(),
    enabled: hasPermission('admin:roles:view') || hasPermission('admin:users:assign'),
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta.lastUpdatedUtc;
  const rolesList = rolesQuery.data?.data ?? [];

  React.useEffect(() => {
    if (payload?.departments.length && !newDeptId) {
      setNewDeptId(payload.departments[0]!.id);
    }
  }, [payload, newDeptId]);

  React.useEffect(() => {
    if (rolesList.length && !newRoleId) {
      const emp = rolesList.find((r) => r.code === 'EMPLOYEE') ?? rolesList[0]!;
      setNewRoleId(emp.id);
    }
  }, [rolesList, newRoleId]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await adminApi.createUser({
        username: newUsername.trim(),
        email: newEmail.trim(),
        displayNameLo: newNameLo.trim(),
        displayNameEn: newNameEn.trim(),
        departmentId: newDeptId,
        ...(newPassword ? { initialPassword: newPassword } : {}),
        roleAssignments: [{ roleId: newRoleId, departmentScopeId: newDeptId }],
      });
      setShowCreateModal(false);
      setNewUsername('');
      setNewEmail('');
      setNewNameLo('');
      setNewNameEn('');
      setNewPassword('');
      await queryClient.invalidateQueries({ queryKey: ['admin-users-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleAssignRoles = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalUser) return;
    setActionError(null);
    try {
      await adminApi.assignRoles(assignModalUser.id, [
        { roleId: assignRoleId, departmentScopeId: assignDeptScopeId || null },
      ]);
      setAssignModalUser(null);
      await queryClient.invalidateQueries({ queryKey: ['admin-users-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleUnlockDirect = async (row: UserRowDto) => {
    setActionError(null);
    try {
      await adminApi.unlockUser(row.id);
      await queryClient.invalidateQueries({ queryKey: ['admin-users-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    }
  };

  const handleConfirmLock = async () => {
    if (!lockTargetUser) return;
    setLockSubmitting(true);
    setActionError(null);
    try {
      await adminApi.lockUser(lockTargetUser.id, lockReason.trim() || 'Security review lock');
      setLockTargetUser(null);
      setLockReason('');
      await queryClient.invalidateQueries({ queryKey: ['admin-users-dashboard'] });
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setLockSubmitting(false);
    }
  };

  const handleIssueToken = React.useCallback(
    async (row: UserRowDto, type: 'activation-token' | 'reset-token') => {
      setActionError(null);
      try {
        const res = await adminApi.issueToken(row.id, type);
        setIssuedTokenModal({
          username: row.username,
          token: res.data.token,
          expiresAtUtc: res.data.expiresAtUtc,
        });
      } catch (err) {
        setActionError(
          err instanceof ApiClientError ? err.message : t.components.states.errorTitle,
        );
      }
    },
    [t],
  );

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/admin/users/export',
        {
          format,
          locale,
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
          ...(filters.from ? { from: filters.from } : {}),
          ...(filters.to ? { to: filters.to } : {}),
          ...(filters.search ? { search: filters.search } : {}),
          ...(filters.crossFilterKey && filters.crossFilterValue
            ? {
                crossFilterKey: filters.crossFilterKey,
                crossFilterValue: filters.crossFilterValue,
              }
            : {}),
        },
        `moffice-users.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const columns = React.useMemo<Array<ColumnDef<UserRowDto, unknown>>>(
    () => [
      {
        id: 'username',
        accessorKey: 'username',
        header: t.users.columns.username,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.username}</span>,
      },
      {
        id: 'displayName',
        header: t.users.columns.displayName,
        cell: ({ row }) => (
          <div>
            <p className="font-medium">
              {locale === 'lo' ? row.original.displayNameLo : row.original.displayNameEn}
            </p>
            <p className="text-xs text-slate-500">{row.original.email}</p>
          </div>
        ),
      },
      {
        id: 'department',
        header: t.users.columns.department,
        cell: ({ row }) => <span className="text-xs">{row.original.departmentCode ?? '-'}</span>,
      },
      {
        id: 'roles',
        header: t.users.columns.roles,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.roles.map((r) => (
              <Badge key={r.roleId} tone="info">
                {r.roleCode}
              </Badge>
            ))}
          </div>
        ),
      },
      {
        id: 'mfa',
        header: t.users.columns.mfa,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.mfaEnabled ? 'ACTIVE' : 'INACTIVE'}
            label={row.original.mfaEnabled ? 'MFA ON' : 'OFF'}
          />
        ),
      },
      {
        id: 'status',
        header: t.users.columns.status,
        cell: ({ row }) => {
          const st = row.original.isLocked
            ? 'LOCKED'
            : row.original.isActive
              ? 'ACTIVE'
              : 'INACTIVE';
          return <StatusBadge status={st} label={t.users.statuses[st]} />;
        },
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {hasPermission('admin:users:assign') ? (
              <Button
                variant="outline"
                size="sm"
                title={t.users.actions.assignRoles}
                aria-label={`${t.users.actions.assignRoles} ${row.original.username}`}
                onClick={() => {
                  setAssignModalUser(row.original);
                  setAssignRoleId(row.original.roles[0]?.roleId ?? rolesList[0]?.id ?? '');
                  setAssignDeptScopeId(row.original.roles[0]?.departmentScopeId ?? '');
                }}
              >
                <Shield className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            {hasPermission('admin:users:manage') ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (row.original.isLocked) {
                      void handleUnlockDirect(row.original);
                    } else {
                      setLockTargetUser(row.original);
                      setLockReason('');
                    }
                  }}
                  title={row.original.isLocked ? t.users.actions.unlock : t.users.actions.lock}
                  aria-label={`${row.original.isLocked ? t.users.actions.unlock : t.users.actions.lock} ${row.original.username}`}
                >
                  {row.original.isLocked ? (
                    <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-rose-600" />
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleIssueToken(row.original, 'reset-token')}
                  title={t.users.actions.resetToken}
                  aria-label={`${t.users.actions.resetToken} ${row.original.username}`}
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#0057B8]" />
                </Button>
              </>
            ) : null}
          </div>
        ),
      },
    ],
    [locale, t, hasPermission, rolesList, handleIssueToken],
  );

  const kpiMeta: Record<string, { label: string; icon: React.ReactNode }> = {
    total: { label: t.users.kpis.total, icon: <Users className="h-4 w-4" /> },
    active: { label: t.users.kpis.active, icon: <UserCheck className="h-4 w-4" /> },
    locked: { label: t.users.kpis.locked, icon: <UserX className="h-4 w-4" /> },
    mfaEnabled: { label: t.users.kpis.mfaEnabled, icon: <ShieldCheck className="h-4 w-4" /> },
  };

  const today = getVientianeDateOffset(0);
  const datePresets = [
    { label: t.components.datePresets.last7d, from: getVientianeDateOffset(-7), to: today },
    { label: t.components.datePresets.last30d, from: getVientianeDateOffset(-30), to: today },
    { label: t.components.datePresets.thisMonth, from: `${today.slice(0, 7)}-01`, to: today },
  ];

  const errorMessage = dashboardQuery.isError
    ? dashboardQuery.error instanceof Error
      ? dashboardQuery.error.message
      : t.components.states.errorDesc
    : actionError;

  return (
    <AppShell requiredPermission="admin:users:view">
      <DashboardLayout
        title={t.users.title}
        subtitle={t.users.subtitle}
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={errorMessage}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.components.states.retryButton}
        onRefresh={() => void dashboardQuery.refetch()}
        widgetCustomization={{
          widgets: [
            { id: 'kpis', label: t.users.kpis.total },
            { id: 'chart-by-department', label: t.users.charts.byDepartment },
            { id: 'chart-by-status', label: t.users.charts.byStatus },
            { id: 'users-table', label: t.users.title },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            compactMode: t.components.widgets.compactMode,
            resetDefault: t.components.widgets.resetDefault,
            save: t.app.save,
            cancel: t.app.cancel,
          },
        }}
        actions={
          <>
            {hasPermission('admin:users:export') ? (
              <ExportMenu
                onExport={handleExport}
                exporting={exporting}
                labels={{
                  button: t.components.exportMenu.label,
                  exporting: t.components.exportMenu.exporting,
                  excel: t.app.exportExcel,
                  excelDesc: t.components.exportMenu.excelDesc,
                  pdf: t.app.exportPdf,
                  pdfDesc: t.components.exportMenu.pdfDesc,
                }}
              />
            ) : null}
            {hasPermission('admin:users:create') ? (
              <Button variant="primary" size="sm" onClick={() => setShowCreateModal(true)}>
                <Plus className="h-4 w-4" />
                <span>{t.users.createUser}</span>
              </Button>
            ) : null}
          </>
        }
        filters={
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="w-full lg:w-64">
              <DepartmentFilter
                value={filters.departmentId}
                onChange={(departmentId) => updateFilters({ departmentId, page: 1 })}
                departments={payload?.departments ?? []}
                locale={locale}
                allLabel={t.app.allDepartments}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DateRangeFilter
                from={filters.from}
                to={filters.to}
                onChange={({ from, to }) => updateFilters({ from, to, page: 1 })}
                fromLabel={t.app.dateFrom}
                toLabel={t.app.dateTo}
                presets={datePresets}
              />
              {filters.departmentId ||
              filters.from ||
              filters.to ||
              filters.search ||
              filters.crossFilterKey ? (
                <Button variant="ghost" size="sm" onClick={resetAllFilters}>
                  {t.components.filtersReset}
                </Button>
              ) : null}
            </div>
          </div>
        }
        activeCrossFilter={
          filters.crossFilterKey
            ? {
                label: `${t.components.crossFilterActive}: ${filters.crossFilterKey} = ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () => updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 }),
              }
            : null
        }
        kpis={
          prefs.isWidgetVisible('kpis') ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(payload?.kpis ?? []).map((kpi) => {
                const isActive =
                  Boolean(kpi.drillDownFilterKey) &&
                  filters.crossFilterKey === kpi.drillDownFilterKey &&
                  filters.crossFilterValue === kpi.drillDownFilterValue;
                const info = kpiMeta[kpi.key];
                return (
                  <KpiCard
                    key={kpi.key}
                    id={kpi.key}
                    label={info?.label ?? kpi.key}
                    value={kpi.value}
                    unit={kpi.unit}
                    locale={locale}
                    icon={info?.icon}
                    active={isActive}
                    compact={prefs.compactDensity}
                    onDrillDown={
                      kpi.drillDownFilterKey && kpi.drillDownFilterValue
                        ? () =>
                            updateFilters({
                              crossFilterKey: kpi.drillDownFilterKey!,
                              crossFilterValue: kpi.drillDownFilterValue!,
                              page: 1,
                            })
                        : undefined
                    }
                  />
                );
              })}
            </div>
          ) : null
        }
        charts={
          prefs.isWidgetVisible('chart-by-department') ||
          prefs.isWidgetVisible('chart-by-status') ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {prefs.isWidgetVisible('chart-by-department') ? (
                <BarChart
                  title={t.users.charts.byDepartment}
                  height={260}
                  categories={(payload?.charts.byDepartment ?? []).map((d) => d.key)}
                  data={(payload?.charts.byDepartment ?? []).map((d) => ({
                    name: d.key,
                    value: d.value,
                    color: '#0057B8',
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'departmentCode' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'departmentCode',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              ) : null}

              {prefs.isWidgetVisible('chart-by-status') ? (
                <DonutChart
                  title={t.users.charts.byStatus}
                  height={260}
                  data={(payload?.charts.byStatus ?? []).map((s) => ({
                    name: s.key,
                    value: s.value,
                  }))}
                  activeFilterBadge={
                    filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                  }
                  onPointClick={(p) =>
                    updateFilters({
                      crossFilterKey: 'status',
                      crossFilterValue: p.name,
                      page: 1,
                    })
                  }
                />
              ) : null}
            </div>
          ) : null
        }
      >
        {prefs.isWidgetVisible('users-table') ? (
          <DataTable
            data={payload?.table.items ?? []}
            columns={columns}
            page={filters.page}
            pageSize={10}
            total={payload?.table.total ?? 0}
            onPageChange={(page) => updateFilters({ page })}
            searchValue={filters.search}
            onSearchChange={(search) => updateFilters({ search, page: 1 })}
            searchPlaceholder={t.app.searchPlaceholder}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            sortableColumnIds={['username', 'displayName']}
            onSortChange={(sortBy, sortDir) => updateFilters({ sortBy, sortDir, page: 1 })}
          />
        ) : null}
      </DashboardLayout>

      {/* Create User Modal */}
      <FormDialog
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title={t.users.createUser}
        closeLabel={t.app.cancel}
      >
        <form onSubmit={handleCreateUser} className="space-y-3">
          <Input
            placeholder={t.users.form.username}
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            required
          />
          <Input
            type="email"
            placeholder={t.users.form.email}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <Input
            placeholder={t.users.form.nameLo}
            value={newNameLo}
            onChange={(e) => setNewNameLo(e.target.value)}
            required
          />
          <Input
            placeholder={t.users.form.nameEn}
            value={newNameEn}
            onChange={(e) => setNewNameEn(e.target.value)}
            required
          />
          <Select value={newDeptId} onChange={(e) => setNewDeptId(e.target.value)}>
            {(payload?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </Select>
          <Select value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)}>
            {rolesList.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} · {locale === 'lo' ? r.nameLo : r.nameEn}
              </option>
            ))}
          </Select>
          <Input
            type="password"
            placeholder={t.users.form.initialPassword}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setShowCreateModal(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Assign Role Modal */}
      <FormDialog
        open={Boolean(assignModalUser)}
        onClose={() => setAssignModalUser(null)}
        title={assignModalUser ? `${t.users.actions.assignRoles}: ${assignModalUser.username}` : ''}
        closeLabel={t.app.cancel}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAssignRoles} className="space-y-3">
          <Select value={assignRoleId} onChange={(e) => setAssignRoleId(e.target.value)}>
            {rolesList.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} · {locale === 'lo' ? r.nameLo : r.nameEn}
              </option>
            ))}
          </Select>
          <Select value={assignDeptScopeId} onChange={(e) => setAssignDeptScopeId(e.target.value)}>
            <option value="">{t.app.allDepartments}</option>
            {(payload?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </Select>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setAssignModalUser(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* Lock User ConfirmationDialog */}
      <ConfirmationDialog
        open={Boolean(lockTargetUser)}
        onClose={() => setLockTargetUser(null)}
        onConfirm={handleConfirmLock}
        title={
          lockTargetUser
            ? `${t.users.actions.lock}: ${lockTargetUser.username}`
            : t.users.actions.lock
        }
        description={t.users.actions.lockReasonPrompt}
        confirmLabel={t.users.actions.lock}
        cancelLabel={t.app.cancel}
        processingLabel={t.components.dialog.processing}
        variant="danger"
        loading={lockSubmitting}
      >
        <Input
          value={lockReason}
          onChange={(e) => setLockReason(e.target.value)}
          placeholder={t.users.actions.lockReasonPrompt}
          aria-label={t.users.actions.lockReasonPrompt}
        />
      </ConfirmationDialog>

      {/* Issued Token Dialog */}
      <FormDialog
        open={Boolean(issuedTokenModal)}
        onClose={() => setIssuedTokenModal(null)}
        title={t.users.actions.tokenGeneratedTitle}
        closeLabel={t.app.close}
        maxWidthClass="max-w-md"
        footer={
          <Button variant="primary" onClick={() => setIssuedTokenModal(null)}>
            {t.app.close}
          </Button>
        }
      >
        {issuedTokenModal ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">{issuedTokenModal.username}</p>
            <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-3 font-mono text-xs break-all">
              {issuedTokenModal.token}
            </div>
          </div>
        ) : null}
      </FormDialog>
    </AppShell>
  );
}

export default function UsersDashboardPage() {
  return (
    <React.Suspense fallback={null}>
      <UsersDashboardInner />
    </React.Suspense>
  );
}

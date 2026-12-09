'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp } from '@moffice/config';
import type {
  AttendanceQuarantineEventDto,
  BiometricDeviceDto,
  DeviceCredentialBundleDto,
  DeviceFailedEventDto,
  DevicePrecheckReportDto,
  DeviceSyncJobDto,
  DeviceUserMappingDto,
  GatewayQueueItemDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmationDialog,
  DashboardLayout,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  FormDialog,
  Input,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  HardDrive,
  KeyRound,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Users,
  WifiOff,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { DonutChart, StackedBarChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { ApiClientError, attendanceDevicesApi, downloadProtectedExport, hrApi } from '@/lib/api';

type DeviceTab =
  'fleet' | 'mappings' | 'quarantine' | 'syncHistory' | 'usbImport' | 'queueAndFailed';

const HEALTH_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  ONLINE: 'success',
  STANDBY: 'info',
  DEGRADED: 'warning',
  OFFLINE: 'danger',
  UNCONFIGURED: 'neutral',
  PENDING_PHYSICAL_TEST: 'warning',
  PRECHECK_PASSED: 'info',
  PHYSICAL_VERIFIED: 'success',
  FAILED: 'danger',
  SUCCESS: 'success',
  PARTIAL: 'warning',
  BLOCKED: 'danger',
  RUNNING: 'info',
  UNMAPPED: 'warning',
  RESOLVED: 'success',
  IGNORED: 'neutral',
  PENDING_RETRY: 'warning',
  DISMISSED: 'neutral',
};

function DeviceDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'deviceCode',
    sortDir: 'asc',
  });
  const prefs = useWidgetPreferences('M03');

  const [activeTab, setActiveTab] = React.useState<DeviceTab>('fleet');
  const [exporting, setExporting] = React.useState(false);
  const [feedbackMsg, setFeedbackMsg] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Device Create / Edit modal state
  const [deviceModalOpen, setDeviceModalOpen] = React.useState(false);
  const [editingDevice, setEditingDevice] = React.useState<BiometricDeviceDto | null>(null);
  const [devCode, setDevCode] = React.useState('');
  const [devNameLo, setDevNameLo] = React.useState('');
  const [devNameEn, setDevNameEn] = React.useState('');
  const [devSerial, setDevSerial] = React.useState('');
  const [devConnMode, setDevConnMode] = React.useState<'MOCK' | 'USB_IMPORT' | 'TCP_IP'>('MOCK');
  const [devLocation, setDevLocation] = React.useState('');
  const [devDeptId, setDevDeptId] = React.useState('');
  const [devHost, setDevHost] = React.useState('');
  const [devPort, setDevPort] = React.useState('4370');
  const [devCommKey, setDevCommKey] = React.useState('');
  const [devPollSec, setDevPollSec] = React.useState('60');
  const [devReconcileSec, setDevReconcileSec] = React.useState('900');
  const [devDriftSec, setDevDriftSec] = React.useState('60');
  const [devFirmware, setDevFirmware] = React.useState('');
  const [devSdk, setDevSdk] = React.useState('zkemkeeper-6.x');
  const [devTlsRequired, setDevTlsRequired] = React.useState(true);

  // Credential display modal
  const [credentialBundle, setCredentialBundle] = React.useState<DeviceCredentialBundleDto | null>(
    null,
  );
  // Precheck report modal
  const [precheckReport, setPrecheckReport] = React.useState<DevicePrecheckReportDto | null>(null);
  // Physical auth modal
  const [authDevice, setAuthDevice] = React.useState<BiometricDeviceDto | null>(null);
  const [authFirmware, setAuthFirmware] = React.useState('');
  const [authSdk, setAuthSdk] = React.useState('zkemkeeper-6.x');
  const [authReadOnlyOk, setAuthReadOnlyOk] = React.useState(false);
  const [authExplicitOk, setAuthExplicitOk] = React.useState(false);
  const [authPhysicalVerified, setAuthPhysicalVerified] = React.useState(false);
  const [authNote, setAuthNote] = React.useState('');

  // Mapping state
  const [mapDeviceId, setMapDeviceId] = React.useState('');
  const [mapDeviceUserId, setMapDeviceUserId] = React.useState('');
  const [mapEmployeeId, setMapEmployeeId] = React.useState('');
  const [mapDeleteTarget, setMapDeleteTarget] = React.useState<DeviceUserMappingDto | null>(null);

  // Quarantine per-row employee selection
  const [quarantineEmployeeMap, setQuarantineEmployeeMap] = React.useState<Record<string, string>>(
    {},
  );

  // USB Import state
  const [usbDeviceId, setUsbDeviceId] = React.useState('');
  const [usbFileName, setUsbFileName] = React.useState('attlog.dat');
  const [usbFormat, setUsbFormat] = React.useState<'DAT' | 'CSV' | 'JSON'>('DAT');
  const [usbContent, setUsbContent] = React.useState('');
  const [usbResultText, setUsbResultText] = React.useState<string | null>(null);

  const queryParams = React.useMemo(() => {
    const p = new URLSearchParams();
    if (filters.departmentId) p.set('departmentId', filters.departmentId);
    if (filters.crossFilterKey && filters.crossFilterValue) {
      p.set('crossFilterKey', filters.crossFilterKey);
      p.set('crossFilterValue', filters.crossFilterValue);
    }
    return p;
  }, [filters.departmentId, filters.crossFilterKey, filters.crossFilterValue]);

  const dashboardQuery = useQuery({
    queryKey: ['attendance-devices-dashboard', queryParams.toString()],
    queryFn: () => attendanceDevicesApi.dashboard(queryParams),
    enabled: hasPermission('attendance:device:view'),
  });

  const employeesQuery = useQuery({
    queryKey: ['hr-employees-for-device-map'],
    queryFn: () => hrApi.dashboard(new URLSearchParams({ page: '1', pageSize: '100' })),
    enabled:
      hasPermission('attendance:device:mapping') || hasPermission('attendance:device:manage'),
  });

  const payload = dashboardQuery.data?.data;
  const lastUpdated = dashboardQuery.data?.meta.lastUpdatedUtc;
  const canManage = hasPermission('attendance:device:manage');
  const canMap = hasPermission('attendance:device:mapping') || canManage;
  const employeeOptions = employeesQuery.data?.data.table.items ?? [];

  React.useEffect(() => {
    if (payload?.devices[0] && !usbDeviceId) {
      setUsbDeviceId(payload.devices[0].id);
    }
    if (payload?.devices[0] && !mapDeviceId) {
      setMapDeviceId(payload.devices[0].id);
    }
  }, [payload?.devices, usbDeviceId, mapDeviceId]);

  const clearAlerts = () => {
    setFeedbackMsg(null);
    setActionError(null);
  };

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['attendance-devices-dashboard'] });
  };

  const openCreateModal = () => {
    clearAlerts();
    setEditingDevice(null);
    setDevCode('');
    setDevNameLo('');
    setDevNameEn('');
    setDevSerial('');
    setDevConnMode('MOCK');
    setDevLocation('');
    setDevDeptId('');
    setDevHost('');
    setDevPort('4370');
    setDevCommKey('');
    setDevPollSec('60');
    setDevReconcileSec('900');
    setDevDriftSec('60');
    setDevFirmware('');
    setDevSdk('zkemkeeper-6.x');
    setDevTlsRequired(true);
    setDeviceModalOpen(true);
  };

  const openEditModal = (d: BiometricDeviceDto) => {
    clearAlerts();
    setEditingDevice(d);
    setDevCode(d.deviceCode);
    setDevNameLo(d.nameLo);
    setDevNameEn(d.nameEn);
    setDevSerial(d.serialNumber ?? '');
    setDevConnMode(d.connectionMode);
    setDevLocation(d.locationLabel ?? '');
    setDevDeptId(d.departmentId ?? '');
    setDevHost('');
    setDevPort(d.endpointPort ? String(d.endpointPort) : '4370');
    setDevCommKey('');
    setDevPollSec(String(d.pollingIntervalSec));
    setDevReconcileSec(String(d.reconciliationIntervalSec));
    setDevDriftSec(String(d.clockDriftThresholdSec));
    setDevFirmware(d.firmwareVersion ?? '');
    setDevSdk(d.sdkVersion ?? 'zkemkeeper-6.x');
    setDevTlsRequired(d.tlsRequired);
    setDeviceModalOpen(true);
  };

  const handleSaveDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusyId('save-device');
    try {
      const baseBody: Record<string, unknown> = {
        nameLo: devNameLo,
        nameEn: devNameEn,
        serialNumber: devSerial || null,
        connectionMode: devConnMode,
        locationLabel: devLocation || null,
        departmentId: devDeptId || null,
        pollingIntervalSec: Number(devPollSec),
        reconciliationIntervalSec: Number(devReconcileSec),
        clockDriftThresholdSec: Number(devDriftSec),
        firmwareVersion: devFirmware || null,
        sdkVersion: devSdk || null,
        tlsRequired: devTlsRequired,
      };
      if (devHost.trim()) baseBody.endpointHost = devHost.trim();
      if (devPort.trim()) baseBody.endpointPort = Number(devPort);
      if (devCommKey.trim()) baseBody.commKey = devCommKey.trim();

      if (editingDevice) {
        await attendanceDevicesApi.updateDevice(editingDevice.id, baseBody);
        setFeedbackMsg(`${editingDevice.deviceCode}: ${t.app.save}`);
      } else {
        const res = await attendanceDevicesApi.createDevice({
          deviceCode: devCode.trim().toUpperCase(),
          ...baseBody,
        });
        setCredentialBundle(res.data.credentials);
        setFeedbackMsg(`${res.data.device.deviceCode}: ${t.app.save}`);
      }
      setDeviceModalOpen(false);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleRotateCredentials = async (d: BiometricDeviceDto) => {
    clearAlerts();
    setBusyId(d.id);
    try {
      const res = await attendanceDevicesApi.rotateCredentials(d.id);
      setCredentialBundle(res.data);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handlePrecheck = async (d: BiometricDeviceDto) => {
    clearAlerts();
    setBusyId(d.id);
    try {
      const res = await attendanceDevicesApi.runPrecheck(d.id);
      setPrecheckReport(res.data);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleAuthorizeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authDevice) return;
    clearAlerts();
    setBusyId(authDevice.id);
    try {
      await attendanceDevicesApi.authorizePhysical(authDevice.id, {
        firmwareVersion: authFirmware,
        sdkVersion: authSdk,
        readOnlyCommandsConfirmed: authReadOnlyOk,
        explicitAuthorizationGranted: authExplicitOk,
        authorizationNote: authNote,
        markPhysicalVerified: authPhysicalVerified,
      });
      setFeedbackMsg(`${authDevice.deviceCode}: ${t.attendance.devices.actions.authorizePhysical}`);
      setAuthDevice(null);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleTriggerSync = async (
    d: BiometricDeviceDto,
    triggerType: 'MANUAL_ADMIN' | 'RECONCILIATION',
  ) => {
    clearAlerts();
    setBusyId(d.id);
    try {
      const res = await attendanceDevicesApi.triggerSync(d.id, { triggerType });
      if (res.data.blocked) {
        setActionError(res.data.blockedReason ?? t.attendance.devices.statuses.BLOCKED);
      } else {
        setFeedbackMsg(`${d.deviceCode}: ${t.attendance.devices.statuses.SUCCESS}`);
      }
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleUsbFileSelect = async (file: File | null) => {
    if (!file) return;
    setUsbFileName(file.name);
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) setUsbFormat('JSON');
    else if (lower.endsWith('.csv')) setUsbFormat('CSV');
    else setUsbFormat('DAT');
    const text = await file.text();
    setUsbContent(text);
  };

  const handleUsbSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usbDeviceId || !usbContent.trim()) return;
    clearAlerts();
    setUsbResultText(null);
    setBusyId('usb-import');
    try {
      const res = await attendanceDevicesApi.usbImport(usbDeviceId, {
        fileName: usbFileName,
        fileFormat: usbFormat,
        content: usbContent,
        runDailyReconcile: true,
      });
      const ingest = res.data.ingestResult;
      const summaryLine = ingest
        ? `${t.attendance.devices.fields.fetched}: ${res.data.parsedCount}, ${t.attendance.devices.fields.inserted}: ${ingest.insertedCount}, ${t.attendance.devices.fields.duplicates}: ${ingest.duplicateCount}, ${t.attendance.devices.fields.quarantined}: ${ingest.quarantinedCount}, ${t.attendance.devices.fields.failed}: ${ingest.failedCount}`
        : `${t.attendance.devices.fields.fetched}: ${res.data.parsedCount} (Queued)`;
      setUsbResultText(summaryLine);
      setFeedbackMsg(t.attendance.devices.usb.resultSummary);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapDeviceId || !mapDeviceUserId.trim() || !mapEmployeeId) return;
    clearAlerts();
    setBusyId('create-mapping');
    try {
      await attendanceDevicesApi.upsertMapping({
        deviceId: mapDeviceId,
        deviceUserId: mapDeviceUserId.trim(),
        employeeId: mapEmployeeId,
        isActive: true,
      });
      setMapDeviceUserId('');
      setFeedbackMsg(t.app.save);
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveQuarantine = async (q: AttendanceQuarantineEventDto) => {
    const selectedEmpId = quarantineEmployeeMap[q.id];
    if (!selectedEmpId) return;
    clearAlerts();
    setBusyId(q.id);
    try {
      const res = await attendanceDevicesApi.resolveQuarantine(q.id, {
        employeeId: selectedEmpId,
        createMapping: true,
        resolveAllForUser: true,
        runDailyReconcile: true,
      });
      setFeedbackMsg(
        `${q.deviceUserId}: ${res.data.resolvedCount} ${t.attendance.devices.statuses.RESOLVED} (+${res.data.promotedRawCount})`,
      );
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleFlushQueue = async () => {
    clearAlerts();
    setBusyId('flush-queue');
    try {
      const res = await attendanceDevicesApi.flushQueue();
      setFeedbackMsg(
        `${t.attendance.devices.actions.flushQueue}: ${String(res.data.flushedCount ?? 0)}`,
      );
      await refreshAll();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/attendance/devices/export',
        {
          format,
          locale,
          ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
        },
        `moffice-devices.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const deviceColumns: Array<ColumnDef<BiometricDeviceDto, unknown>> = React.useMemo(
    () => [
      {
        accessorKey: 'deviceCode',
        header: t.attendance.devices.fields.deviceCode,
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
              {row.original.deviceCode}
            </div>
            <div className="text-[11px] text-slate-500">
              {locale === 'lo' ? row.original.nameLo : row.original.nameEn}
            </div>
            <div className="text-[10px] font-mono text-slate-400">
              {row.original.manufacturer} · {row.original.model}
              {row.original.endpointHostMasked ? ` · ${row.original.endpointHostMasked}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'connectionMode',
        header: t.attendance.devices.fields.connectionMode,
        cell: ({ row }) => (
          <div className="space-y-1 text-xs">
            <Badge tone="info">{row.original.connectionMode}</Badge>
            <div className="text-[11px] text-slate-500">
              {row.original.pollingIntervalSec}s · Drift {row.original.lastClockDriftSec}s
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'healthStatus',
        header: t.attendance.devices.fields.healthStatus,
        cell: ({ row }) => (
          <div className="space-y-1">
            <StatusBadge
              status={row.original.healthStatus}
              toneOverride={HEALTH_TONE[row.original.healthStatus]}
              label={t.attendance.devices.statuses[row.original.healthStatus]}
            />
            <div>
              <StatusBadge
                status={row.original.hardwareCompatibilityStatus}
                toneOverride={HEALTH_TONE[row.original.hardwareCompatibilityStatus]}
                label={t.attendance.devices.statuses[row.original.hardwareCompatibilityStatus]}
              />
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'totalImportedLogs',
        header: t.attendance.devices.fields.importedCount,
        cell: ({ row }) => (
          <div className="text-xs font-mono">
            <div>{row.original.totalImportedLogs}</div>
            <div className="text-[11px] text-amber-600 dark:text-amber-400">
              {t.attendance.devices.fields.quarantined}: {row.original.unmappedCount} ·{' '}
              {t.attendance.devices.fields.failed}: {row.original.failedCount}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'lastSuccessfulSyncAtUtc',
        header: t.attendance.devices.fields.lastSync,
        cell: ({ row }) => (
          <div className="text-xs">
            <div>
              {row.original.lastSuccessfulSyncAtUtc
                ? formatVientianeTimestamp(row.original.lastSuccessfulSyncAtUtc, locale)
                : '-'}
            </div>
            {row.original.lastErrorMessage ? (
              <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-rose-600 dark:text-rose-400">
                {row.original.lastErrorMessage}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        id: 'actions',
        header: t.app.actions,
        cell: ({ row }) =>
          canManage ? (
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === row.original.id}
                onClick={() => void handleTriggerSync(row.original, 'MANUAL_ADMIN')}
              >
                <RefreshCw className="mr-1 h-3 w-3" />
                {t.attendance.devices.actions.manualSync}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === row.original.id}
                onClick={() => void handlePrecheck(row.original)}
              >
                <ShieldCheck className="mr-1 h-3 w-3" />
                {t.attendance.devices.actions.runPrecheck}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAuthDevice(row.original);
                  setAuthFirmware(row.original.firmwareVersion ?? 'Ver 6.60');
                  setAuthSdk(row.original.sdkVersion ?? 'zkemkeeper-6.x');
                  setAuthReadOnlyOk(row.original.readOnlyCommandsVerified);
                  setAuthExplicitOk(row.original.isRealHardwareAuthorized);
                  setAuthPhysicalVerified(
                    row.original.hardwareCompatibilityStatus === 'PHYSICAL_VERIFIED',
                  );
                  setAuthNote(row.original.authorizationNote ?? '');
                }}
              >
                <ShieldAlert className="mr-1 h-3 w-3" />
                {t.attendance.devices.actions.authorizePhysical}
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEditModal(row.original)}>
                <Settings className="mr-1 h-3 w-3" />
                {t.attendance.devices.actions.editDevice}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === row.original.id}
                onClick={() => void handleRotateCredentials(row.original)}
              >
                <KeyRound className="mr-1 h-3 w-3" />
                {t.attendance.devices.actions.rotateCredentials}
              </Button>
            </div>
          ) : (
            <span className="text-xs text-slate-400">-</span>
          ),
      },
    ],
    [locale, t, canManage, busyId],
  );

  const kpiIcon = (key: string) => {
    switch (key) {
      case 'onlineDevices':
        return <Radio className="h-4 w-4" />;
      case 'importedLogs':
        return <Activity className="h-4 w-4" />;
      case 'pendingQueueAndFailed':
        return <WifiOff className="h-4 w-4" />;
      case 'unmappedUsers':
        return <Users className="h-4 w-4" />;
      case 'clockDriftAlerts':
        return <Clock className="h-4 w-4" />;
      default:
        return <HardDrive className="h-4 w-4" />;
    }
  };

  const kpiTitle = (labelKey: string) => {
    const shortKey = labelKey.split('.').pop() as keyof typeof t.attendance.devices.kpis;
    return t.attendance.devices.kpis[shortKey] ?? labelKey;
  };

  const statusChartData = (payload?.charts.byHealthStatus ?? []).map((item) => ({
    name: `${item.status} · ${t.attendance.devices.statuses[item.status]}`,
    value: item.value,
    rawStatus: item.status,
  }));

  const trendCategories = (payload?.charts.syncTrend ?? []).map((d) => d.date);
  const trendSeries = [
    {
      name: t.attendance.devices.fields.inserted,
      data: (payload?.charts.syncTrend ?? []).map((d) => d.inserted),
      color: '#10B981',
    },
    {
      name: t.attendance.devices.fields.duplicates,
      data: (payload?.charts.syncTrend ?? []).map((d) => d.duplicate),
      color: '#0EA5E9',
    },
    {
      name: t.attendance.devices.fields.quarantined,
      data: (payload?.charts.syncTrend ?? []).map((d) => d.quarantined),
      color: '#F59E0B',
    },
    {
      name: t.attendance.devices.fields.failed,
      data: (payload?.charts.syncTrend ?? []).map((d) => d.failed),
      color: '#EF4444',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200 flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>{t.attendance.devices.hardwarePendingBanner}</span>
      </div>

      <DashboardLayout
        title={t.attendance.devices.title}
        subtitle={t.attendance.devices.subtitle}
        lastUpdatedFormatted={lastUpdated ? formatVientianeTimestamp(lastUpdated, locale) : null}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={dashboardQuery.isError ? t.components.states.errorDesc : null}
        errorTitle={t.components.states.errorTitle}
        retryLabel={t.app.retry}
        onRefresh={() => void refreshAll()}
        activeCrossFilter={
          filters.crossFilterKey && filters.crossFilterValue
            ? {
                label: `${t.components.crossFilterActive}: ${filters.crossFilterKey} = ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () => updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 }),
              }
            : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManage ? (
              <Button size="sm" variant="primary" onClick={openCreateModal}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.attendance.devices.actions.addDevice}
              </Button>
            ) : null}
            {canManage ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === 'flush-queue'}
                onClick={() => void handleFlushQueue()}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                {t.attendance.devices.actions.flushQueue}
              </Button>
            ) : null}
            <ExportMenu
              onExport={(fmt) => void handleExport(fmt)}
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
          </div>
        }
        filters={
          <div className="flex flex-wrap items-center gap-3">
            <DepartmentFilter
              departments={payload?.departments ?? []}
              value={filters.departmentId}
              locale={locale}
              allLabel={t.app.allDepartments}
              ariaLabel={t.attendance.columns.department}
              onChange={(departmentId) => updateFilters({ departmentId, page: 1 })}
            />
            {filters.departmentId || filters.crossFilterValue ? (
              <Button variant="ghost" size="sm" onClick={resetAllFilters}>
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          prefs.isWidgetVisible('kpis') ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {(payload?.kpis ?? []).map((kpi) => (
                <KpiCard
                  key={kpi.key}
                  id={kpi.key}
                  label={kpiTitle(kpi.labelKey)}
                  value={kpi.value}
                  unit={kpi.unit}
                  locale={locale}
                  compact={prefs.compactDensity}
                  icon={kpiIcon(kpi.key)}
                  active={
                    Boolean(kpi.drillDownFilterValue) &&
                    filters.crossFilterValue === kpi.drillDownFilterValue
                  }
                  drillDownHint={kpi.drillDownFilterKey ? t.components.charts.clickHint : undefined}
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
              ))}
            </div>
          ) : null
        }
        charts={
          prefs.isWidgetVisible('charts') ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <DonutChart
                title={t.attendance.devices.charts.healthDistribution}
                data={statusChartData}
                activeFilterBadge={
                  filters.crossFilterKey === 'healthStatus' ? filters.crossFilterValue : null
                }
                onPointClick={(p) => {
                  const item = statusChartData[p.dataIndex];
                  if (item) {
                    updateFilters({
                      crossFilterKey: 'healthStatus',
                      crossFilterValue: item.rawStatus,
                      page: 1,
                    });
                  }
                }}
              />
              <StackedBarChart
                title={t.attendance.devices.charts.syncOutcomeTrend}
                categories={trendCategories}
                series={trendSeries}
              />
            </div>
          ) : null
        }
      >
        {feedbackMsg ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        ) : null}
        {actionError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            {actionError}
          </div>
        ) : null}

        {/* Workspace sub-navigation tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          {(
            [
              ['fleet', t.attendance.devices.tabs.fleet],
              ['mappings', t.attendance.devices.tabs.mappings],
              [
                'quarantine',
                `${t.attendance.devices.tabs.quarantine} (${payload?.summary.quarantinedEventsCount ?? 0})`,
              ],
              ['syncHistory', t.attendance.devices.tabs.syncHistory],
              ['usbImport', t.attendance.devices.tabs.usbImport],
              [
                'queueAndFailed',
                `${t.attendance.devices.tabs.queueAndFailed} (${(payload?.summary.gatewayPendingQueueCount ?? 0) + (payload?.summary.failedRecordsCount ?? 0)})`,
              ],
            ] as Array<[DeviceTab, string]>
          ).map(([tabKey, label]) => (
            <Button
              key={tabKey}
              size="sm"
              variant={activeTab === tabKey ? 'primary' : 'outline'}
              onClick={() => setActiveTab(tabKey)}
            >
              {label}
            </Button>
          ))}
        </div>

        {activeTab === 'fleet' ? (
          payload?.devices && payload.devices.length > 0 ? (
            <DataTable
              data={payload.devices}
              columns={deviceColumns}
              total={payload.devices.length}
              page={1}
              pageSize={50}
              searchValue=""
              onSearchChange={() => undefined}
              onPageChange={() => undefined}
            />
          ) : (
            <EmptyState
              title={t.attendance.devices.queue.noDevices}
              description={t.attendance.devices.subtitle}
            />
          )
        ) : null}

        {activeTab === 'mappings' ? (
          <div className="space-y-4">
            {canMap ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm font-semibold">
                    {t.attendance.devices.actions.addMapping}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={(e) => void handleCreateMapping(e)}
                    className="grid gap-3 md:grid-cols-4 items-end"
                  >
                    <div>
                      <label className="mb-1 block text-xs font-medium">
                        {t.attendance.devices.fields.deviceCode}
                      </label>
                      <select
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        value={mapDeviceId}
                        onChange={(e) => setMapDeviceId(e.target.value)}
                      >
                        {(payload?.devices ?? []).map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.deviceCode}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">
                        {t.attendance.devices.fields.deviceUserId}
                      </label>
                      <Input
                        value={mapDeviceUserId}
                        onChange={(e) => setMapDeviceUserId(e.target.value)}
                        placeholder="e.g. 1005"
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">
                        {t.attendance.devices.fields.employee}
                      </label>
                      <select
                        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        value={mapEmployeeId}
                        onChange={(e) => setMapEmployeeId(e.target.value)}
                        required
                      >
                        <option value="">-- {t.attendance.devices.fields.employee} --</option>
                        {employeeOptions.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      variant="primary"
                      disabled={busyId === 'create-mapping'}
                    >
                      <Link2 className="mr-1.5 h-3.5 w-3.5" />
                      {t.attendance.devices.actions.addMapping}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : null}

            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3">{t.attendance.devices.fields.deviceCode}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.deviceUserId}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.employee}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.department}</th>
                    <th className="px-4 py-3">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(payload?.mappings ?? []).map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-2.5 font-mono">{m.deviceCode}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold">{m.deviceUserId}</td>
                      <td className="px-4 py-2.5">
                        {m.employeeCode} · {locale === 'lo' ? m.fullNameLo : m.fullNameEn}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{m.departmentCode}</td>
                      <td className="px-4 py-2.5">
                        {canMap ? (
                          <Button size="sm" variant="outline" onClick={() => setMapDeleteTarget(m)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {activeTab === 'quarantine' ? (
          (payload?.quarantineEvents ?? []).length === 0 ? (
            <EmptyState
              title={t.attendance.devices.queue.noQuarantineItems}
              description={t.attendance.devices.subtitle}
            />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3">{t.attendance.devices.fields.deviceCode}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.deviceUserId}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.punchTime}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.verifyMode}</th>
                    <th className="px-4 py-3">{t.attendance.columns.status}</th>
                    <th className="px-4 py-3">{t.attendance.devices.fields.employee}</th>
                    <th className="px-4 py-3">{t.app.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(payload?.quarantineEvents ?? []).map((q) => (
                    <tr key={q.id}>
                      <td className="px-4 py-2.5 font-mono">{q.deviceCode}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                          {q.deviceUserId}
                        </span>
                        {q.deviceUserNameRaw ? (
                          <div className="text-[11px] text-slate-400">{q.deviceUserNameRaw}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{q.punchTimeLocal}</td>
                      <td className="px-4 py-2.5">
                        {q.verifyMode} · {q.inOutState}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge
                          status={q.status}
                          toneOverride={HEALTH_TONE[q.status]}
                          label={t.attendance.devices.statuses[q.status]}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        {q.status === 'UNMAPPED' && canMap ? (
                          <select
                            className="h-8 w-52 rounded-lg border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                            value={quarantineEmployeeMap[q.id] ?? ''}
                            onChange={(e) =>
                              setQuarantineEmployeeMap((prev) => ({
                                ...prev,
                                [q.id]: e.target.value,
                              }))
                            }
                          >
                            <option value="">-- {t.attendance.devices.fields.employee} --</option>
                            {employeeOptions.map((emp) => (
                              <option key={emp.id} value={emp.id}>
                                {emp.employeeCode} ·{' '}
                                {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                              </option>
                            ))}
                          </select>
                        ) : q.resolvedEmployeeCode ? (
                          <span>
                            {q.resolvedEmployeeCode} ·{' '}
                            {locale === 'lo' ? q.resolvedEmployeeNameLo : q.resolvedEmployeeNameEn}
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {q.status === 'UNMAPPED' && canMap ? (
                          <div className="flex flex-wrap gap-1.5">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={!quarantineEmployeeMap[q.id] || busyId === q.id}
                              onClick={() => void handleResolveQuarantine(q)}
                            >
                              {t.attendance.devices.actions.mapAndResolve}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === q.id}
                              onClick={() => {
                                clearAlerts();
                                setBusyId(q.id);
                                void attendanceDevicesApi
                                  .ignoreQuarantine(q.id)
                                  .then(() => refreshAll())
                                  .finally(() => setBusyId(null));
                              }}
                            >
                              {t.attendance.devices.actions.ignoreQuarantine}
                            </Button>
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {activeTab === 'syncHistory' ? (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3">{t.attendance.devices.fields.lastSync}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.deviceCode}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.triggerType}</th>
                  <th className="px-4 py-3">{t.attendance.columns.status}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.fetched}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.inserted}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.duplicates}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.quarantined}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.clockDrift}</th>
                  <th className="px-4 py-3">{t.attendance.devices.fields.lastError}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(payload?.syncJobs ?? []).map((job: DeviceSyncJobDto) => (
                  <tr key={job.id}>
                    <td className="px-4 py-2.5 font-mono">
                      {formatVientianeTimestamp(job.startedAtUtc, locale)}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{job.deviceCode}</td>
                    <td className="px-4 py-2.5">
                      {job.triggerType} ({job.adapterType})
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        status={job.status}
                        toneOverride={HEALTH_TONE[job.status]}
                        label={t.attendance.devices.statuses[job.status]}
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono">{job.fetchedCount}</td>
                    <td className="px-4 py-2.5 font-mono text-emerald-600">{job.insertedCount}</td>
                    <td className="px-4 py-2.5 font-mono text-sky-600">{job.duplicateCount}</td>
                    <td className="px-4 py-2.5 font-mono text-amber-600">{job.quarantinedCount}</td>
                    <td className="px-4 py-2.5 font-mono">{job.clockDriftSec}s</td>
                    <td className="px-4 py-2.5 max-w-[220px] truncate text-rose-600">
                      {job.errorMessage ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {activeTab === 'usbImport' ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <UploadCloud className="h-4 w-4 text-[#0057B8]" />
                <span>{t.attendance.devices.usb.title}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t.attendance.devices.usb.subtitle}
              </p>
              <form onSubmit={(e) => void handleUsbSubmit(e)} className="space-y-4">
                <div className="grid gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {t.attendance.devices.fields.deviceCode}
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      value={usbDeviceId}
                      onChange={(e) => setUsbDeviceId(e.target.value)}
                      required
                    >
                      {(payload?.devices ?? []).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.deviceCode}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {t.attendance.devices.usb.formatLabel}
                    </label>
                    <select
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      value={usbFormat}
                      onChange={(e) => setUsbFormat(e.target.value as 'DAT' | 'CSV' | 'JSON')}
                    >
                      <option value="DAT">ZKTeco attlog.dat (Tab-delimited)</option>
                      <option value="CSV">CSV (deviceUserId,punchTime,...)</option>
                      <option value="JSON">JSON Array</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      {t.attendance.devices.usb.selectFile}
                    </label>
                    <Input
                      type="file"
                      accept=".dat,.txt,.csv,.json"
                      onChange={(e) => void handleUsbFileSelect(e.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>

                <div>
                  <textarea
                    rows={6}
                    value={usbContent}
                    onChange={(e) => setUsbContent(e.target.value)}
                    placeholder="1005&#9;2026-11-26 07:55:00&#9;1&#9;0&#9;1"
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    required
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setUsbFileName('sample_attlog.dat');
                      setUsbFormat('DAT');
                      setUsbContent(
                        [
                          'PIN-TEST-1\t2026-11-26 07:55:00\t1\t0\t1',
                          'PIN-TEST-1\t2026-11-26 17:05:00\t1\t1\t1',
                        ].join('\n'),
                      );
                    }}
                  >
                    {t.attendance.devices.usb.sampleDatButton}
                  </Button>
                  {canMap ? (
                    <Button
                      type="submit"
                      size="sm"
                      variant="primary"
                      disabled={busyId === 'usb-import'}
                    >
                      {t.attendance.devices.usb.submitButton}
                    </Button>
                  ) : null}
                </div>
              </form>

              {usbResultText ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                  {usbResultText}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {activeTab === 'queueAndFailed' ? (
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-sm font-semibold">
                  <span>{t.attendance.devices.queue.pendingCount}</span>
                  <StatusBadge
                    status={payload?.gatewayQueue.reachable ? 'ONLINE' : 'OFFLINE'}
                    toneOverride={payload?.gatewayQueue.reachable ? 'success' : 'danger'}
                    label={
                      payload?.gatewayQueue.reachable
                        ? t.attendance.devices.queue.gatewayReachable
                        : t.attendance.devices.queue.gatewayOffline
                    }
                  />
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-3 text-xs text-slate-500">
                  {t.attendance.devices.queue.pendingCount}:{' '}
                  {payload?.gatewayQueue.pendingCount ?? 0} ·{' '}
                  {t.attendance.devices.queue.deadLetterCount}:{' '}
                  {payload?.gatewayQueue.deadLetterCount ?? 0}
                </p>
                {(payload?.gatewayQueue.items ?? []).length === 0 ? (
                  <EmptyState
                    title={t.attendance.devices.queue.noQueueItems}
                    description={t.attendance.devices.subtitle}
                  />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="min-w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900">
                        <tr>
                          <th className="px-3 py-2">{t.attendance.devices.fields.deviceCode}</th>
                          <th className="px-3 py-2">Batch</th>
                          <th className="px-3 py-2">{t.attendance.columns.status}</th>
                          <th className="px-3 py-2">{t.attendance.devices.fields.attempts}</th>
                          <th className="px-3 py-2">{t.attendance.devices.fields.lastError}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(payload?.gatewayQueue.items ?? []).map((item: GatewayQueueItemDto) => (
                          <tr key={item.queueId}>
                            <td className="px-3 py-2 font-mono">{item.deviceCode}</td>
                            <td className="px-3 py-2 font-mono">{item.batchId}</td>
                            <td className="px-3 py-2">{item.status}</td>
                            <td className="px-3 py-2 font-mono">{item.attemptCount}</td>
                            <td className="px-3 py-2 text-rose-600">{item.lastError ?? '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-semibold">
                  {t.attendance.devices.fields.failed}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {(payload?.failedEvents ?? []).length === 0 ? (
                  <EmptyState
                    title={t.attendance.devices.queue.noFailedItems}
                    description={t.attendance.devices.subtitle}
                  />
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="min-w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-900">
                        <tr>
                          <th className="px-3 py-2">{t.attendance.devices.fields.deviceCode}</th>
                          <th className="px-3 py-2">{t.attendance.devices.fields.deviceUserId}</th>
                          <th className="px-3 py-2">{t.attendance.devices.fields.errorCode}</th>
                          <th className="px-3 py-2">{t.attendance.devices.fields.lastError}</th>
                          <th className="px-3 py-2">{t.attendance.columns.status}</th>
                          <th className="px-3 py-2">{t.app.actions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(payload?.failedEvents ?? []).map((f: DeviceFailedEventDto) => (
                          <tr key={f.id}>
                            <td className="px-3 py-2 font-mono">{f.deviceCode}</td>
                            <td className="px-3 py-2 font-mono">{f.deviceUserId ?? '-'}</td>
                            <td className="px-3 py-2 font-mono">{f.errorCode}</td>
                            <td className="px-3 py-2 max-w-[240px] truncate">{f.errorMessage}</td>
                            <td className="px-3 py-2">
                              <StatusBadge
                                status={f.status}
                                toneOverride={HEALTH_TONE[f.status]}
                                label={t.attendance.devices.statuses[f.status]}
                              />
                            </td>
                            <td className="px-3 py-2">
                              {canManage &&
                              (f.status === 'PENDING_RETRY' || f.status === 'FAILED') ? (
                                <div className="flex gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busyId === f.id}
                                    onClick={() => {
                                      clearAlerts();
                                      setBusyId(f.id);
                                      void attendanceDevicesApi
                                        .retryFailed(f.id)
                                        .then(() => refreshAll())
                                        .catch((err) =>
                                          setActionError(
                                            err instanceof ApiClientError
                                              ? err.message
                                              : t.components.states.errorTitle,
                                          ),
                                        )
                                        .finally(() => setBusyId(null));
                                    }}
                                  >
                                    {t.attendance.devices.actions.retryFailed}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busyId === f.id}
                                    onClick={() => {
                                      clearAlerts();
                                      setBusyId(f.id);
                                      void attendanceDevicesApi
                                        .dismissFailed(f.id)
                                        .then(() => refreshAll())
                                        .finally(() => setBusyId(null));
                                    }}
                                  >
                                    {t.attendance.devices.actions.dismissFailed}
                                  </Button>
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}
      </DashboardLayout>

      {/* Register / Edit Device Dialog */}
      <FormDialog
        open={deviceModalOpen}
        onClose={() => setDeviceModalOpen(false)}
        title={
          editingDevice
            ? `${t.attendance.devices.actions.editDevice}: ${editingDevice.deviceCode}`
            : t.attendance.devices.actions.addDevice
        }
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSaveDevice(e)} className="space-y-3 text-xs">
          {!editingDevice ? (
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.deviceCode}
              </label>
              <Input
                value={devCode}
                onChange={(e) => setDevCode(e.target.value)}
                placeholder="LHSE-FSCAN.009"
                required
              />
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">{t.attendance.devices.fields.nameLo}</label>
              <Input value={devNameLo} onChange={(e) => setDevNameLo(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block font-medium">{t.attendance.devices.fields.nameEn}</label>
              <Input value={devNameEn} onChange={(e) => setDevNameEn(e.target.value)} required />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.connectionMode}
              </label>
              <select
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                value={devConnMode}
                onChange={(e) => setDevConnMode(e.target.value as 'MOCK' | 'USB_IMPORT' | 'TCP_IP')}
              >
                <option value="MOCK">MOCK</option>
                <option value="USB_IMPORT">USB_IMPORT</option>
                <option value="TCP_IP">TCP_IP</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.serialNumber}
              </label>
              <Input value={devSerial} onChange={(e) => setDevSerial(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.department}
              </label>
              <select
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
                value={devDeptId}
                onChange={(e) => setDevDeptId(e.target.value)}
              >
                <option value="">-- {t.app.allDepartments} --</option>
                {(payload?.departments ?? []).map((dep) => (
                  <option key={dep.id} value={dep.id}>
                    {dep.code} · {locale === 'lo' ? dep.nameLo : dep.nameEn}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.endpointHost}
              </label>
              <Input
                value={devHost}
                onChange={(e) => setDevHost(e.target.value)}
                placeholder="192.168.x.x"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.endpointPort}
              </label>
              <Input type="number" value={devPort} onChange={(e) => setDevPort(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.commKey}
              </label>
              <Input
                type="password"
                value={devCommKey}
                onChange={(e) => setDevCommKey(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.pollingIntervalSec}
              </label>
              <Input
                type="number"
                min={10}
                value={devPollSec}
                onChange={(e) => setDevPollSec(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.reconciliationIntervalSec}
              </label>
              <Input
                type="number"
                min={60}
                value={devReconcileSec}
                onChange={(e) => setDevReconcileSec(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.clockDriftThresholdSec}
              </label>
              <Input
                type="number"
                min={5}
                value={devDriftSec}
                onChange={(e) => setDevDriftSec(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.firmwareVersion}
              </label>
              <Input value={devFirmware} onChange={(e) => setDevFirmware(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.sdkVersion}
              </label>
              <Input value={devSdk} onChange={(e) => setDevSdk(e.target.value)} />
            </div>
          </div>
          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={devTlsRequired}
              onChange={(e) => setDevTlsRequired(e.target.checked)}
            />
            <span>{t.attendance.devices.fields.tlsRequired}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeviceModalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={busyId === 'save-device'}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      {/* One-time Credential Display Dialog */}
      <FormDialog
        open={Boolean(credentialBundle)}
        onClose={() => setCredentialBundle(null)}
        title={t.attendance.devices.security.credentialCreatedTitle}
        closeLabel={t.app.close}
      >
        {credentialBundle ? (
          <div className="space-y-3 text-xs">
            <p className="rounded-lg bg-amber-50 p-2.5 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              {t.attendance.devices.security.credentialOnceWarning}
            </p>
            <div>
              <div className="font-medium">{t.attendance.devices.security.apiKeyLabel}</div>
              <div className="mt-1 flex items-center gap-2 rounded bg-slate-100 p-2 font-mono dark:bg-slate-900">
                <span className="truncate">{credentialBundle.apiKey}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void navigator.clipboard?.writeText(credentialBundle.apiKey)}
                >
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
            </div>
            <div>
              <div className="font-medium">{t.attendance.devices.security.hmacSecretLabel}</div>
              <div className="mt-1 flex items-center gap-2 rounded bg-slate-100 p-2 font-mono dark:bg-slate-900">
                <span className="truncate">{credentialBundle.hmacSecret}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void navigator.clipboard?.writeText(credentialBundle.hmacSecret)}
                >
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </FormDialog>

      {/* Precheck Report Dialog */}
      <FormDialog
        open={Boolean(precheckReport)}
        onClose={() => setPrecheckReport(null)}
        title={t.attendance.devices.security.precheckTitle}
        closeLabel={t.app.close}
      >
        {precheckReport ? (
          <div className="space-y-2.5 text-xs">
            <div className="font-mono font-semibold">{precheckReport.deviceCode}</div>
            <div>
              {t.attendance.devices.fields.firmwareVersion}:{' '}
              {precheckReport.firmwareCompatible ? 'OK' : 'PENDING'}
            </div>
            <div>
              {t.attendance.devices.fields.sdkVersion}:{' '}
              {precheckReport.sdkCompatible ? 'OK' : 'PENDING'}
            </div>
            <div>
              Network Authorized (Private VLAN): {precheckReport.networkAuthorized ? 'OK' : 'NO'}
            </div>
            <div>
              {t.attendance.devices.security.readOnlyAllowedLabel}:{' '}
              <span className="font-mono">{precheckReport.allowedCommands.join(', ')}</span>
            </div>
            {precheckReport.blockedReason ? (
              <div className="rounded-lg bg-rose-50 p-2.5 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {precheckReport.blockedReason}
              </div>
            ) : null}
          </div>
        ) : null}
      </FormDialog>

      {/* Authorize Physical Device Dialog */}
      <FormDialog
        open={Boolean(authDevice)}
        onClose={() => setAuthDevice(null)}
        title={t.attendance.devices.actions.authorizePhysical}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleAuthorizeSubmit(e)} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.firmwareVersion}
              </label>
              <Input
                value={authFirmware}
                onChange={(e) => setAuthFirmware(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {t.attendance.devices.fields.sdkVersion}
              </label>
              <Input value={authSdk} onChange={(e) => setAuthSdk(e.target.value)} required />
            </div>
          </div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={authReadOnlyOk}
              onChange={(e) => setAuthReadOnlyOk(e.target.checked)}
              required
            />
            <span>{t.attendance.devices.security.readOnlyCheckbox}</span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={authExplicitOk}
              onChange={(e) => setAuthExplicitOk(e.target.checked)}
              required
            />
            <span>{t.attendance.devices.security.explicitAuthCheckbox}</span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={authPhysicalVerified}
              onChange={(e) => setAuthPhysicalVerified(e.target.checked)}
            />
            <span>{t.attendance.devices.security.markPhysicalCheckbox}</span>
          </label>
          <div>
            <label className="mb-1 block font-medium">
              {t.attendance.devices.security.authNoteLabel}
            </label>
            <Input value={authNote} onChange={(e) => setAuthNote(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setAuthDevice(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      <ConfirmationDialog
        open={Boolean(mapDeleteTarget)}
        onClose={() => setMapDeleteTarget(null)}
        title={t.app.actions}
        description={
          mapDeleteTarget
            ? `${mapDeleteTarget.deviceCode} :: ${mapDeleteTarget.deviceUserId} -> ${mapDeleteTarget.employeeCode}`
            : ''
        }
        confirmLabel={t.app.save}
        cancelLabel={t.app.cancel}
        onConfirm={() => {
          if (!mapDeleteTarget) return;
          void attendanceDevicesApi.deleteMapping(mapDeleteTarget.id).then(() => {
            setMapDeleteTarget(null);
            return refreshAll();
          });
        }}
      />
    </div>
  );
}

export default function AttendanceDevicesPage() {
  return (
    <AppShell requiredPermission="attendance:device:view">
      <React.Suspense fallback={<SkeletonLoader variant="card" />}>
        <DeviceDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

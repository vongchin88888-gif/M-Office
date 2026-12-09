'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  DriverDto,
  VehicleBookingRowDto,
  VehicleBookingStatusDto,
  VehicleDto,
  VehicleMaintenanceLogDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  Input,
  KpiCard,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  AlertTriangle,
  BellRing,
  Calendar,
  Car,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Fuel,
  Gauge,
  Pencil,
  Plus,
  Route,
  Search,
  ShieldCheck,
  UserPlus,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, DonutChart, LineChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { VehicleCalendarView } from '@/components/vehicles/vehicle-calendar-view';
import {
  AssignVehicleDriverDialog,
  BookingApprovalModal,
  CancelBookingDialog,
  DispatchVehicleDialog,
  DriverFormDialog,
  FuelLogDialog,
  MaintenanceLogDialog,
  ReturnVehicleDialog,
  VehicleBookingDialog,
  VehicleFormDialog,
} from '@/components/vehicles/vehicle-dialogs';
import { ApiClientError, downloadProtectedExport, vehiclesApi } from '@/lib/api';

type VehicleTabKey = 'calendar' | 'bookings' | 'fleet' | 'tripsFuel' | 'maintenance';

function VehiclesDashboardInner() {
  const { locale, t, hasPermission, user } = useAppContext();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'departureAtUtc',
    sortDir: 'desc',
  });
  const prefs = useWidgetPreferences('M09');
  const pageSize = 20;

  const [activeTab, setActiveTab] = React.useState<VehicleTabKey>('calendar');
  const [vehicleFilter, setVehicleFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<VehicleBookingStatusDto | ''>('');
  const [scopeView, setScopeView] = React.useState<'ALL' | 'MY' | 'DEPARTMENT'>('ALL');
  const [selectedDateLocal, setSelectedDateLocal] = React.useState(todayLocal);

  React.useEffect(() => {
    const tabParam = searchParams.get('tab') as VehicleTabKey | null;
    const bookingIdParam = searchParams.get('bookingId');
    if (
      tabParam &&
      (['calendar', 'bookings', 'fleet', 'tripsFuel', 'maintenance'] as VehicleTabKey[]).includes(
        tabParam,
      )
    ) {
      setActiveTab(tabParam);
    } else if (bookingIdParam) {
      setActiveTab('bookings');
    }
  }, [searchParams]);

  const [bookingDialogOpen, setBookingDialogOpen] = React.useState(false);
  const [editingBooking, setEditingBooking] = React.useState<VehicleBookingRowDto | null>(null);
  const [quickDefaults, setQuickDefaults] = React.useState<{
    vehicleId?: string;
    dateLocal?: string;
  }>({});
  const [vehicleDialogOpen, setVehicleDialogOpen] = React.useState(false);
  const [editingVehicle, setEditingVehicle] = React.useState<VehicleDto | null>(null);
  const [driverDialogOpen, setDriverDialogOpen] = React.useState(false);
  const [editingDriver, setEditingDriver] = React.useState<DriverDto | null>(null);
  const [approvalTarget, setApprovalTarget] = React.useState<VehicleBookingRowDto | null>(null);
  const [assignTarget, setAssignTarget] = React.useState<VehicleBookingRowDto | null>(null);
  const [dispatchTarget, setDispatchTarget] = React.useState<VehicleBookingRowDto | null>(null);
  const [returnTarget, setReturnTarget] = React.useState<VehicleBookingRowDto | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<VehicleBookingRowDto | null>(null);
  const [fuelDialogOpen, setFuelDialogOpen] = React.useState(false);
  const [maintenanceDialogOpen, setMaintenanceDialogOpen] = React.useState(false);
  const [completingMaint, setCompletingMaint] = React.useState<VehicleMaintenanceLogDto | null>(
    null,
  );
  const [exporting, setExporting] = React.useState(false);
  const [sweeping, setSweeping] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = React.useState<string | null>(null);

  const effectiveDepartmentId =
    filters.crossFilterKey === 'departmentId' && filters.crossFilterValue
      ? filters.crossFilterValue
      : filters.departmentId;
  const effectiveVehicleId =
    filters.crossFilterKey === 'vehicleId' && filters.crossFilterValue
      ? filters.crossFilterValue
      : vehicleFilter;
  const effectiveStatus =
    filters.crossFilterKey === 'status' && filters.crossFilterValue
      ? (filters.crossFilterValue as VehicleBookingStatusDto)
      : statusFilter;

  const dashboardQuery = useQuery({
    queryKey: [
      'vehicles-dashboard',
      filters.from,
      filters.to,
      effectiveDepartmentId,
      effectiveVehicleId,
      effectiveStatus,
      scopeView,
      filters.search,
      filters.sortBy,
      filters.sortDir,
      filters.page,
    ],
    queryFn: () =>
      vehiclesApi.dashboard({
        from: filters.from || undefined,
        to: filters.to || undefined,
        departmentId: effectiveDepartmentId || undefined,
        vehicleId: effectiveVehicleId || undefined,
        status: effectiveStatus || undefined,
        scopeView,
        search: filters.search || undefined,
        sortBy: filters.sortBy || 'departureAtUtc',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize,
      }),
  });

  const payload = dashboardQuery.data?.data;

  const invalidateVehicles = async () => {
    await queryClient.invalidateQueries({ queryKey: ['vehicles-dashboard'] });
  };

  const handleSweepReminders = async () => {
    setSweeping(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const res = await vehiclesApi.sweepReminders();
      setBannerNotice(
        `${t.vehicles.messages.reminderSwept} (${res.data.notificationsCreated}/${res.data.remindersCount})`,
      );
      await invalidateVehicles();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSweeping(false);
    }
  };

  const handleResubmit = async (booking: VehicleBookingRowDto) => {
    setBannerError(null);
    setBannerNotice(null);
    try {
      await vehiclesApi.resubmitBooking(booking.id);
      setBannerNotice(t.vehicles.messages.savedSuccess);
      await invalidateVehicles();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleToggleDriverAvailability = async (driverId: string, nextAvailable: boolean) => {
    setBannerError(null);
    try {
      await vehiclesApi.updateDriver(driverId, { isAvailable: nextAvailable });
      setBannerNotice(t.vehicles.messages.savedSuccess);
      await invalidateVehicles();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    setBannerError(null);
    try {
      await downloadProtectedExport(
        '/vehicles/export',
        {
          format,
          locale,
          from: filters.from || undefined,
          to: filters.to || undefined,
          departmentId: effectiveDepartmentId || undefined,
          vehicleId: effectiveVehicleId || undefined,
          status: effectiveStatus || undefined,
          scopeView,
          search: filters.search || undefined,
        },
        `moffice-m09-vehicles.${format}`,
      );
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setExporting(false);
    }
  };

  const handleResetAllFilters = () => {
    setVehicleFilter('');
    setStatusFilter('');
    setScopeView('ALL');
    resetAllFilters();
  };

  const canManageFleet = hasPermission('vehicles:fleet:manage');
  const canAssignDispatch = hasPermission('vehicles:fleet:assign') || canManageFleet;

  const bookingColumns = React.useMemo<ColumnDef<VehicleBookingRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'requestCode',
        header: t.approvals.fields.instanceCode,
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-[#0EA5E9]">
              {row.original.requestCode}
            </span>
            <div className="text-[11px] text-slate-500">
              {row.original.departmentCode} ·{' '}
              {locale === 'lo' ? row.original.requesterNameLo : row.original.requesterNameEn}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'destinationEn',
        header: t.vehicles.fields.destinationEn,
        cell: ({ row }) => (
          <div className="max-w-xs space-y-0.5">
            <div className="truncate font-semibold">
              {locale === 'lo' ? row.original.destinationLo : row.original.destinationEn}
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {locale === 'lo' ? row.original.purposeLo : row.original.purposeEn} (
              {row.original.passengerCount})
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'departureAtUtc',
        header: t.vehicles.fields.departureAt,
        cell: ({ row }) => (
          <div className="whitespace-nowrap font-mono text-[11px]">
            <div>{formatVientianeTimestamp(row.original.departureAtUtc, locale)}</div>
            <div className="text-slate-500">
              → {formatVientianeTimestamp(row.original.returnAtUtc, locale)}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'plateNumber',
        header: t.vehicles.fields.plateNumber,
        cell: ({ row }) => (
          <div className="text-xs">
            {row.original.vehicleId && row.original.plateNumber ? (
              <Link
                href={`/vehicles/${row.original.vehicleId}`}
                className="font-mono font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
              >
                {row.original.plateNumber}
              </Link>
            ) : (
              <span className="text-slate-400">{t.vehicles.messages.noVehicleAssigned}</span>
            )}
            <div className="text-[11px] text-slate-500">
              {row.original.driverNameLo
                ? locale === 'lo'
                  ? row.original.driverNameLo
                  : row.original.driverNameEn
                : t.vehicles.messages.noDriverAssigned}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: t.app.actions,
        cell: ({ row }) => {
          const b = row.original;
          const isOwner = b.requesterUserId === user?.id;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={b.status} label={t.vehicles.statuses[b.status]} />
              {b.tripLog ? (
                <Badge tone="neutral" className="font-mono text-[10px]">
                  {b.tripLog.startOdometerKm}
                  {b.tripLog.endOdometerKm !== null ? `→${b.tripLog.endOdometerKm}` : ''} km
                </Badge>
              ) : null}
              {b.workflowInstanceId ? (
                <Link href={`/approvals?instanceId=${b.workflowInstanceId}`}>
                  <Button size="sm" variant="ghost">
                    <ExternalLink className="mr-1 h-3 w-3" />
                    M07
                  </Button>
                </Link>
              ) : null}
              {b.workflowInstanceId &&
              b.status === 'PENDING_APPROVAL' &&
              hasPermission('approvals:workflow:approve') ? (
                <Button size="sm" variant="primary" onClick={() => setApprovalTarget(b)}>
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  {t.vehicles.actions.reviewApproval}
                </Button>
              ) : null}
              {canAssignDispatch && (b.status === 'PENDING_APPROVAL' || b.status === 'APPROVED') ? (
                <Button size="sm" variant="outline" onClick={() => setAssignTarget(b)}>
                  {t.vehicles.actions.assignVehicleDriver}
                </Button>
              ) : null}
              {canAssignDispatch && b.status === 'APPROVED' ? (
                <Button size="sm" variant="primary" onClick={() => setDispatchTarget(b)}>
                  {t.vehicles.actions.dispatchVehicle}
                </Button>
              ) : null}
              {canAssignDispatch && b.status === 'DISPATCHED' ? (
                <Button size="sm" variant="primary" onClick={() => setReturnTarget(b)}>
                  {t.vehicles.actions.returnVehicle}
                </Button>
              ) : null}
              {(isOwner || canManageFleet) &&
              hasPermission('vehicles:booking:update') &&
              (b.status === 'DRAFT' || b.status === 'RETURNED') ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingBooking(b);
                      setBookingDialogOpen(true);
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void handleResubmit(b)}>
                    {t.vehicles.actions.submitBooking}
                  </Button>
                </>
              ) : null}
              {(isOwner || canManageFleet) &&
              hasPermission('vehicles:booking:cancel') &&
              ['DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED'].includes(b.status) ? (
                <Button size="sm" variant="danger" onClick={() => setCancelTarget(b)}>
                  <XCircle className="h-3 w-3" />
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [locale, t, user?.id, canAssignDispatch, canManageFleet, hasPermission],
  );

  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  return (
    <AppShell>
      <DashboardLayout
        title={t.vehicles.title}
        subtitle={t.vehicles.subtitle}
        lastUpdatedFormatted={
          dashboardQuery.data?.meta?.lastUpdatedUtc
            ? formatVientianeTimestamp(dashboardQuery.data.meta.lastUpdatedUtc, locale)
            : null
        }
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={
          dashboardQuery.isError
            ? dashboardQuery.error instanceof ApiClientError
              ? dashboardQuery.error.message
              : t.app.retry
            : null
        }
        errorTitle={t.app.retry}
        retryLabel={t.app.retry}
        onRefresh={() => void dashboardQuery.refetch()}
        widgetCustomization={{
          widgets: [
            { id: 'charts-util', label: t.vehicles.charts.utilizationByVehicle },
            { id: 'charts-fuel', label: t.vehicles.charts.monthlyFuelTrend },
            { id: 'charts-maint', label: t.vehicles.charts.maintenanceByVehicle },
            { id: 'charts-status', label: t.vehicles.charts.byBookingStatus },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            save: t.app.save,
            cancel: t.app.cancel,
            resetDefault: t.components.widgets.resetDefault,
            compactMode: t.components.widgets.compactMode,
          },
        }}
        activeCrossFilter={
          filters.crossFilterKey
            ? {
                label: `${filters.crossFilterKey}: ${filters.crossFilterValue}`,
                clearLabel: t.app.clearFilter,
                onClear: () => updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 }),
              }
            : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('vehicles:booking:create') ? (
              <Button
                variant="primary"
                onClick={() => {
                  setEditingBooking(null);
                  setQuickDefaults({ dateLocal: selectedDateLocal });
                  setBookingDialogOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.newBooking}
              </Button>
            ) : null}
            {canManageFleet ? (
              <Button
                variant="outline"
                onClick={() => {
                  setEditingVehicle(null);
                  setVehicleDialogOpen(true);
                }}
              >
                <Car className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.registerVehicle}
              </Button>
            ) : null}
            {canManageFleet ? (
              <Button
                variant="outline"
                onClick={() => {
                  setEditingDriver(null);
                  setDriverDialogOpen(true);
                }}
              >
                <UserPlus className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.registerDriver}
              </Button>
            ) : null}
            {canAssignDispatch ? (
              <Button variant="outline" onClick={() => setFuelDialogOpen(true)}>
                <Fuel className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.logFuel}
              </Button>
            ) : null}
            {hasPermission('vehicles:report:export') ? (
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
            ) : null}
          </div>
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={filters.search}
                onChange={(e) => updateFilters({ search: e.target.value, page: 1 })}
                placeholder={t.components.table.searchPlaceholder}
                className="pl-9"
              />
            </div>
            <DateRangeFilter
              from={filters.from}
              to={filters.to}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(next) => updateFilters({ from: next.from, to: next.to, page: 1 })}
            />
            <DepartmentFilter
              value={effectiveDepartmentId}
              onChange={(val) =>
                updateFilters({
                  departmentId: val,
                  crossFilterKey: '',
                  crossFilterValue: '',
                  page: 1,
                })
              }
              departments={payload?.departments ?? []}
              locale={locale}
              allLabel={t.app.allDepartments}
            />
            <Select
              value={effectiveVehicleId}
              onChange={(e) => {
                setVehicleFilter(e.target.value);
                updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 });
              }}
              className="w-48"
            >
              <option value="">{t.vehicles.kpis.totalVehicles}</option>
              {(payload?.vehicles ?? []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} · {v.model}
                </option>
              ))}
            </Select>
            <Select
              value={effectiveStatus}
              onChange={(e) => {
                setStatusFilter(e.target.value as VehicleBookingStatusDto | '');
                updateFilters({ crossFilterKey: '', crossFilterValue: '', page: 1 });
              }}
              className="w-44"
            >
              <option value="">{t.vehicles.fields.allStatuses}</option>
              {(
                [
                  'PENDING_APPROVAL',
                  'RETURNED',
                  'APPROVED',
                  'DISPATCHED',
                  'COMPLETED',
                  'REJECTED',
                  'CANCELLED',
                ] as VehicleBookingStatusDto[]
              ).map((st) => (
                <option key={st} value={st}>
                  {t.vehicles.statuses[st]}
                </option>
              ))}
            </Select>
            <Select
              value={scopeView}
              onChange={(e) => setScopeView(e.target.value as 'ALL' | 'MY' | 'DEPARTMENT')}
              className="w-36"
            >
              <option value="ALL">{t.vehicles.fields.scopeAll}</option>
              <option value="MY">{t.vehicles.fields.scopeMy}</option>
              <option value="DEPARTMENT">{t.vehicles.fields.scopeDept}</option>
            </Select>
            {vehicleFilter ||
            statusFilter ||
            filters.search ||
            filters.departmentId ||
            filters.from ||
            filters.to ||
            filters.crossFilterKey ? (
              <Button size="sm" variant="ghost" onClick={handleResetAllFilters}>
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          payload ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <KpiCard
                id="total-vehicles"
                label={t.vehicles.kpis.totalVehicles}
                value={payload.kpis.totalVehicles}
                locale={locale}
                icon={<Car className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('fleet')}
              />
              <KpiCard
                id="available-vehicles"
                label={t.vehicles.kpis.availableVehicles}
                value={payload.kpis.availableVehicles}
                locale={locale}
                icon={<CheckCircle2 className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('calendar')}
              />
              <KpiCard
                id="in-use-vehicles"
                label={t.vehicles.kpis.inUseVehicles}
                value={payload.kpis.inUseVehicles}
                locale={locale}
                icon={<Route className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setStatusFilter('DISPATCHED');
                  setActiveTab('bookings');
                }}
              />
              <KpiCard
                id="maintenance-vehicles"
                label={t.vehicles.kpis.maintenanceVehicles}
                value={payload.kpis.underMaintenanceVehicles}
                locale={locale}
                icon={<Wrench className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('maintenance')}
              />
              <KpiCard
                id="pending-bookings"
                label={t.vehicles.kpis.pendingBookings}
                value={payload.kpis.pendingBookingsCount}
                locale={locale}
                icon={<ClipboardList className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setStatusFilter('PENDING_APPROVAL');
                  setActiveTab('bookings');
                }}
              />
              <KpiCard
                id="utilization-rate"
                label={t.vehicles.kpis.utilizationRate}
                value={payload.kpis.utilizationRatePct}
                unit="percent"
                locale={locale}
                icon={<Gauge className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('tripsFuel')}
              />
              <KpiCard
                id="monthly-fuel"
                label={t.vehicles.kpis.monthlyFuel}
                value={payload.kpis.monthlyFuelLiters}
                locale={locale}
                icon={<Fuel className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('tripsFuel')}
              />
              <KpiCard
                id="maintenance-expenses"
                label={t.vehicles.kpis.maintenanceExpenses}
                value={nf.format(payload.kpis.maintenanceExpenses)}
                locale={locale}
                icon={<Wrench className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('maintenance')}
              />
              <KpiCard
                id="upcoming-maintenance"
                label={t.vehicles.kpis.upcomingMaintenance}
                value={payload.kpis.upcomingMaintenanceCount + payload.kpis.expiringAlertsCount}
                locale={locale}
                icon={<BellRing className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('maintenance')}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {prefs.isWidgetVisible('charts-util') ? (
                <BarChart
                  title={t.vehicles.charts.utilizationByVehicle}
                  categories={payload.charts.utilizationByVehicle.map((u) => u.plateNumber)}
                  activeFilterBadge={
                    filters.crossFilterKey === 'vehicleId' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.utilizationByVehicle.map((u) => ({
                    name: u.plateNumber,
                    value: u.utilizationRatePct,
                    color: '#0057B8',
                  }))}
                  onPointClick={(pt) => {
                    const row = payload.charts.utilizationByVehicle[pt.dataIndex];
                    if (!row) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'vehicleId' &&
                        filters.crossFilterValue === row.vehicleId
                          ? ''
                          : 'vehicleId',
                      crossFilterValue:
                        filters.crossFilterKey === 'vehicleId' &&
                        filters.crossFilterValue === row.vehicleId
                          ? ''
                          : row.vehicleId,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-fuel') ? (
                <LineChart
                  title={t.vehicles.charts.monthlyFuelTrend}
                  categories={payload.charts.monthlyFuelTrend.map((m) => m.month)}
                  series={[
                    {
                      name: t.vehicles.fields.liters,
                      data: payload.charts.monthlyFuelTrend.map((m) => m.liters),
                      color: '#0EA5E9',
                    },
                  ]}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-maint') ? (
                <BarChart
                  title={t.vehicles.charts.maintenanceByVehicle}
                  categories={payload.charts.maintenanceExpensesByVehicle.map((m) => m.plateNumber)}
                  data={payload.charts.maintenanceExpensesByVehicle.map((m) => ({
                    name: m.plateNumber,
                    value: m.cost,
                    color: '#F59E0B',
                  }))}
                  onPointClick={(pt) => {
                    const row = payload.charts.maintenanceExpensesByVehicle[pt.dataIndex];
                    if (!row) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'vehicleId' &&
                        filters.crossFilterValue === row.vehicleId
                          ? ''
                          : 'vehicleId',
                      crossFilterValue:
                        filters.crossFilterKey === 'vehicleId' &&
                        filters.crossFilterValue === row.vehicleId
                          ? ''
                          : row.vehicleId,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-status') ? (
                <DonutChart
                  title={t.vehicles.charts.byBookingStatus}
                  activeFilterBadge={
                    filters.crossFilterKey === 'status' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.byBookingStatus.map((b) => ({
                    name:
                      t.vehicles.statuses[b.key as VehicleBookingStatusDto] ??
                      (locale === 'lo' ? b.labelLo : b.labelEn),
                    value: b.value,
                  }))}
                  onPointClick={(pt) => {
                    const bucket = payload.charts.byBookingStatus[pt.dataIndex];
                    if (!bucket) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'status' &&
                        filters.crossFilterValue === bucket.key
                          ? ''
                          : 'status',
                      crossFilterValue:
                        filters.crossFilterKey === 'status' &&
                        filters.crossFilterValue === bucket.key
                          ? ''
                          : bucket.key,
                      page: 1,
                    });
                  }}
                />
              ) : null}
            </div>
          ) : null
        }
      >
        <div className="space-y-4">
          {bannerError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
              {bannerError}
            </div>
          ) : null}
          {bannerNotice ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              {bannerNotice}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0057B8] dark:text-[#0EA5E9]" />
              {locale === 'lo'
                ? (payload?.privacyNotice.messageLo ?? t.vehicles.privacyNoticeLabel)
                : (payload?.privacyNotice.messageEn ?? t.vehicles.privacyNoticeLabel)}
            </span>
          </div>

          <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
            {(
              [
                { key: 'calendar', label: t.vehicles.tabs.calendar, icon: Calendar },
                { key: 'bookings', label: t.vehicles.tabs.bookings, icon: ClipboardList },
                { key: 'fleet', label: t.vehicles.tabs.fleet, icon: Car },
                { key: 'tripsFuel', label: t.vehicles.tabs.tripsFuel, icon: Fuel },
                { key: 'maintenance', label: t.vehicles.tabs.maintenance, icon: Wrench },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <Button
                  key={tab.key}
                  type="button"
                  size="sm"
                  variant={activeTab === tab.key ? 'primary' : 'outline'}
                  onClick={() => setActiveTab(tab.key)}
                >
                  <Icon className="mr-1.5 h-3.5 w-3.5" />
                  {tab.label}
                </Button>
              );
            })}
          </div>

          {dashboardQuery.isLoading ? <SkeletonLoader className="h-64 w-full" /> : null}

          {payload && activeTab === 'calendar' ? (
            <VehicleCalendarView
              vehicles={payload.vehicles}
              bookings={payload.bookings.items}
              availabilitySlots={payload.calendarSlots}
              selectedDateLocal={selectedDateLocal}
              onSelectDateLocal={setSelectedDateLocal}
              onSelectBooking={(b) => {
                setActiveTab('bookings');
                updateFilters({ search: b.requestCode, page: 1 });
              }}
              onQuickBook={(vid, dt) => {
                setEditingBooking(null);
                setQuickDefaults({ vehicleId: vid, dateLocal: dt });
                setBookingDialogOpen(true);
              }}
            />
          ) : null}

          {payload && activeTab === 'bookings' ? (
            <DataTable
              data={payload.bookings.items}
              columns={bookingColumns}
              page={payload.bookings.page}
              pageSize={payload.bookings.pageSize}
              total={payload.bookings.total}
              onPageChange={(nextPage) => updateFilters({ page: nextPage })}
              sortBy={filters.sortBy}
              sortDir={filters.sortDir}
              sortableColumnIds={['departureAtUtc', 'requestCode', 'status']}
              onSortChange={(col, dir) => updateFilters({ sortBy: col, sortDir: dir, page: 1 })}
              isLoading={dashboardQuery.isFetching}
            />
          ) : null}

          {payload && activeTab === 'fleet' ? (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.vehicles.tabs.fleet} ({payload.vehicles.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {payload.vehicles.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.emptyFleet} className="py-8" />
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {payload.vehicles.map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-sm font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                                {v.plateNumber}
                              </span>
                              <StatusBadge
                                status={v.status}
                                label={t.vehicles.statuses[v.status]}
                              />
                            </div>
                            <div className="text-sm font-semibold">
                              {v.make} {v.model} ({v.year ?? '—'})
                            </div>
                            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                              <span className="font-mono">{v.vehicleCode}</span>
                              <span>·</span>
                              <span>{t.vehicles.types[v.vehicleType]}</span>
                              <span>·</span>
                              <span>{t.vehicles.types[v.fuelType]}</span>
                              <span>·</span>
                              <span>
                                {v.capacitySeats} {t.vehicles.fields.capacitySeats}
                              </span>
                            </div>
                            <div className="font-mono text-xs text-slate-600 dark:text-slate-300">
                              {t.vehicles.fields.odometerKm}: {nf.format(v.odometerKm)} km
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {t.vehicles.fields.registrationExpiry}:{' '}
                              {v.registrationExpiryDate ?? '—'} ·{' '}
                              {t.vehicles.fields.insuranceExpiry}: {v.insuranceExpiryDate ?? '—'}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2 pt-2">
                            <Link href={`/vehicles/${v.id}`}>
                              <Button size="sm" variant="outline">
                                {t.vehicles.actions.viewDetail}
                              </Button>
                            </Link>
                            {canManageFleet ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setEditingVehicle(v);
                                  setVehicleDialogOpen(true);
                                }}
                              >
                                <Pencil className="mr-1 h-3 w-3" />
                                {t.vehicles.actions.editVehicle}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.vehicles.fields.driverCode} ({payload.drivers.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {payload.drivers.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.noDriverAssigned} className="py-6" />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
                        <thead>
                          <tr className="text-left text-slate-500">
                            <th className="py-2 pr-3">{t.vehicles.fields.driverCode}</th>
                            <th className="py-2 pr-3">{t.vehicles.fields.employee}</th>
                            <th className="py-2 pr-3">{t.vehicles.fields.licenseNumber}</th>
                            <th className="py-2 pr-3">{t.vehicles.fields.licenseExpiry}</th>
                            <th className="py-2 pr-3">{t.app.actions}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {payload.drivers.map((d) => (
                            <tr key={d.id}>
                              <td className="py-2 pr-3 font-mono font-semibold">{d.driverCode}</td>
                              <td className="py-2 pr-3">
                                {locale === 'lo' ? d.fullNameLo : d.fullNameEn} ({d.departmentCode})
                              </td>
                              <td className="py-2 pr-3 font-mono">
                                {d.licenseNumber} ({d.licenseCategory})
                              </td>
                              <td className="py-2 pr-3 font-mono">{d.licenseExpiryDate}</td>
                              <td className="py-2 pr-3">
                                <div className="flex items-center gap-2">
                                  <Badge tone={d.isAvailable ? 'success' : 'warning'}>
                                    {d.isAvailable
                                      ? t.vehicles.statuses.AVAILABLE
                                      : t.vehicles.fields.driverUnavailable}
                                  </Badge>
                                  {canManageFleet ? (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleToggleDriverAvailability(d.id, !d.isAvailable)
                                        }
                                      >
                                        {t.vehicles.actions.toggleAvailability}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => {
                                          setEditingDriver(d);
                                          setDriverDialogOpen(true);
                                        }}
                                      >
                                        <Pencil className="mr-1 h-3 w-3" />
                                        {t.vehicles.actions.editDriver}
                                      </Button>
                                    </>
                                  ) : null}
                                </div>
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

          {payload && activeTab === 'tripsFuel' ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.vehicles.fields.distanceKm} ({payload.tripLogs.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {payload.tripLogs.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.emptyTrips} className="py-8" />
                  ) : (
                    <div className="space-y-2">
                      {payload.tripLogs.slice(0, 25).map((tr) => (
                        <div
                          key={tr.id}
                          className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                        >
                          <div>
                            <div className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                              {tr.tripCode} · {tr.plateNumber}
                            </div>
                            <div className="font-medium">
                              {locale === 'lo' ? tr.destinationLo : tr.destinationEn}
                            </div>
                          </div>
                          <div className="text-right font-mono">
                            <div>
                              {nf.format(tr.startOdometerKm)} →{' '}
                              {tr.endOdometerKm !== null ? nf.format(tr.endOdometerKm) : '…'} km
                            </div>
                            <Badge tone="info">{nf.format(tr.distanceKm)} km</Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.vehicles.actions.logFuel} ({payload.fuelLogs.length})
                  </CardTitle>
                  {canAssignDispatch ? (
                    <Button size="sm" variant="outline" onClick={() => setFuelDialogOpen(true)}>
                      <Plus className="mr-1 h-3 w-3" />
                      {t.vehicles.actions.logFuel}
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {payload.fuelLogs.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.emptyFuel} className="py-8" />
                  ) : (
                    <div className="space-y-2">
                      {payload.fuelLogs.slice(0, 25).map((fl) => (
                        <div
                          key={fl.id}
                          className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                        >
                          <div>
                            <div className="font-mono font-bold">
                              {fl.fuelCode} · {fl.plateNumber}
                            </div>
                            <div className="text-slate-500">
                              {fl.fueledDateLocal} · {fl.stationName ?? '-'} (
                              {nf.format(fl.odometerKm)} km)
                            </div>
                          </div>
                          <div className="text-right font-mono">
                            <div>{fl.liters} L</div>
                            <div className="text-slate-500">{nf.format(fl.totalCost)} LAK</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          ) : null}

          {payload && activeTab === 'maintenance' ? (
            <div className="space-y-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    {t.vehicles.kpis.upcomingMaintenance} ({payload.reminders.length})
                  </CardTitle>
                  {canAssignDispatch ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={sweeping}
                      onClick={() => void handleSweepReminders()}
                    >
                      <BellRing className="mr-1.5 h-3.5 w-3.5" />
                      {t.vehicles.actions.runReminderSweep}
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {payload.reminders.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.emptyReminders} className="py-6" />
                  ) : (
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {payload.reminders.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs dark:border-amber-900/50 dark:bg-amber-950/20"
                        >
                          <div>
                            <div className="font-mono font-bold">{r.code}</div>
                            <div>{locale === 'lo' ? r.labelLo : r.labelEn}</div>
                          </div>
                          <Badge tone={r.severity === 'CRITICAL' ? 'danger' : 'warning'}>
                            {r.dueDateLocal ?? `${r.odometerKm ?? 0}/${r.nextServiceKm ?? 0} km`}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-semibold">
                    {t.vehicles.tabs.maintenance} ({payload.maintenanceLogs.length})
                  </CardTitle>
                  {canManageFleet ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setCompletingMaint(null);
                        setMaintenanceDialogOpen(true);
                      }}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      {t.vehicles.actions.logMaintenance}
                    </Button>
                  ) : null}
                </CardHeader>
                <CardContent>
                  {payload.maintenanceLogs.length === 0 ? (
                    <EmptyState title={t.vehicles.messages.emptyMaintenance} className="py-8" />
                  ) : (
                    <div className="space-y-2">
                      {payload.maintenanceLogs.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold">{m.maintenanceCode}</span>
                              <span className="font-mono">{m.plateNumber}</span>
                              <StatusBadge
                                status={m.status}
                                label={t.vehicles.statuses[m.status]}
                              />
                            </div>
                            <div className="font-medium">
                              {t.vehicles.types[m.maintenanceType]} —{' '}
                              {locale === 'lo' ? m.descriptionLo : m.descriptionEn}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {m.scheduledDateLocal} · {nf.format(m.odometerKm)} km ·{' '}
                              {nf.format(m.costAmount)} LAK
                            </div>
                          </div>
                          {canManageFleet &&
                          m.status !== 'COMPLETED' &&
                          m.status !== 'CANCELLED' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCompletingMaint(m);
                                setMaintenanceDialogOpen(true);
                              }}
                            >
                              {t.vehicles.actions.completeMaintenance}
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </div>
      </DashboardLayout>

      <VehicleBookingDialog
        open={bookingDialogOpen}
        vehicles={payload?.vehicles ?? []}
        drivers={payload?.drivers ?? []}
        availabilitySlots={payload?.calendarSlots}
        existingBooking={editingBooking}
        initialVehicleId={quickDefaults.vehicleId}
        initialDateLocal={quickDefaults.dateLocal}
        onClose={() => {
          setBookingDialogOpen(false);
          setEditingBooking(null);
        }}
        onSaved={() => void invalidateVehicles()}
      />

      <VehicleFormDialog
        open={vehicleDialogOpen}
        departments={payload?.departments ?? []}
        existingVehicle={editingVehicle}
        onClose={() => {
          setVehicleDialogOpen(false);
          setEditingVehicle(null);
        }}
        onSaved={() => void invalidateVehicles()}
      />

      <DriverFormDialog
        open={driverDialogOpen}
        existingDriver={editingDriver}
        onClose={() => {
          setDriverDialogOpen(false);
          setEditingDriver(null);
        }}
        onSaved={() => void invalidateVehicles()}
      />

      <BookingApprovalModal
        booking={approvalTarget}
        onClose={() => setApprovalTarget(null)}
        onActed={() => void invalidateVehicles()}
      />

      <AssignVehicleDriverDialog
        booking={assignTarget}
        vehicles={payload?.vehicles ?? []}
        drivers={payload?.drivers ?? []}
        onClose={() => setAssignTarget(null)}
        onSaved={() => void invalidateVehicles()}
      />

      <DispatchVehicleDialog
        booking={dispatchTarget}
        vehicles={payload?.vehicles ?? []}
        drivers={payload?.drivers ?? []}
        onClose={() => setDispatchTarget(null)}
        onSaved={() => void invalidateVehicles()}
      />

      <ReturnVehicleDialog
        booking={returnTarget}
        onClose={() => setReturnTarget(null)}
        onSaved={() => void invalidateVehicles()}
      />

      <CancelBookingDialog
        booking={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onSaved={() => void invalidateVehicles()}
      />

      <FuelLogDialog
        open={fuelDialogOpen}
        vehicles={payload?.vehicles ?? []}
        onClose={() => setFuelDialogOpen(false)}
        onSaved={() => void invalidateVehicles()}
      />

      <MaintenanceLogDialog
        open={maintenanceDialogOpen}
        vehicles={payload?.vehicles ?? []}
        existingLog={completingMaint}
        onClose={() => {
          setMaintenanceDialogOpen(false);
          setCompletingMaint(null);
        }}
        onSaved={() => void invalidateVehicles()}
      />
    </AppShell>
  );
}

export default function VehiclesPage() {
  return (
    <React.Suspense fallback={<SkeletonLoader className="h-96 w-full" />}>
      <VehiclesDashboardInner />
    </React.Suspense>
  );
}

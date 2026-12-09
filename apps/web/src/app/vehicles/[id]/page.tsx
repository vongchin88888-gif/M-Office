'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp } from '@moffice/config';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  AlertTriangle,
  ArrowLeft,
  Car,
  Fuel,
  Gauge,
  Route,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { FuelLogDialog, MaintenanceLogDialog } from '@/components/vehicles/vehicle-dialogs';
import { ApiClientError, vehiclesApi } from '@/lib/api';

function VehicleDetailInner() {
  const params = useParams<{ id: string }>();
  const vehicleId = params.id;
  const { locale, t, hasPermission } = useAppContext();
  const queryClient = useQueryClient();

  const [fuelOpen, setFuelOpen] = React.useState(false);
  const [maintOpen, setMaintOpen] = React.useState(false);

  const detailQuery = useQuery({
    queryKey: ['vehicle-detail', vehicleId],
    queryFn: () => vehiclesApi.getDetail(vehicleId),
    enabled: Boolean(vehicleId),
  });

  const payload = detailQuery.data?.data;
  const nf = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['vehicle-detail', vehicleId] }),
      queryClient.invalidateQueries({ queryKey: ['vehicles-dashboard'] }),
    ]);
  };

  if (detailQuery.isLoading) {
    return (
      <AppShell>
        <SkeletonLoader className="h-96 w-full" />
      </AppShell>
    );
  }

  if (detailQuery.isError || !payload) {
    return (
      <AppShell>
        <ErrorState
          title={t.app.retry}
          description={
            detailQuery.error instanceof ApiClientError ? detailQuery.error.message : t.app.retry
          }
          retryLabel={t.app.retry}
          onRetry={() => void detailQuery.refetch()}
        />
      </AppShell>
    );
  }

  const {
    vehicle,
    summary,
    requests,
    tripLogs,
    fuelLogs,
    maintenanceLogs,
    reminders,
    privacyNotice,
  } = payload;
  const canManage = hasPermission('vehicles:fleet:manage');
  const canAssign = hasPermission('vehicles:fleet:assign') || canManage;

  return (
    <AppShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <Link
              href="/vehicles"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t.vehicles.backToDashboard}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <Car className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              <h1 className="font-mono text-xl font-bold">{vehicle.plateNumber}</h1>
              <StatusBadge status={vehicle.status} label={t.vehicles.statuses[vehicle.status]} />
            </div>
            <p className="text-xs text-slate-500">
              {vehicle.vehicleCode} · {vehicle.make} {vehicle.model} ({vehicle.year ?? '—'}) ·{' '}
              {t.vehicles.types[vehicle.vehicleType]} · {t.vehicles.types[vehicle.fuelType]} ·{' '}
              {vehicle.capacitySeats} {t.vehicles.fields.capacitySeats}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canAssign ? (
              <Button size="sm" variant="outline" onClick={() => setFuelOpen(true)}>
                <Fuel className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.logFuel}
              </Button>
            ) : null}
            {canManage ? (
              <Button size="sm" variant="primary" onClick={() => setMaintOpen(true)}>
                <Wrench className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.logMaintenance}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#0057B8]" />
          <span>{locale === 'lo' ? privacyNotice.messageLo : privacyNotice.messageEn}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">{t.vehicles.fields.odometerKm}</div>
              <div className="mt-1 flex items-center gap-1 font-mono text-lg font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                <Gauge className="h-4 w-4" />
                {nf.format(vehicle.odometerKm)} km
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">{t.vehicles.fields.distanceKm}</div>
              <div className="mt-1 flex items-center gap-1 font-mono text-lg font-bold">
                <Route className="h-4 w-4 text-emerald-600" />
                {nf.format(summary.totalDistanceKm)} km
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">
                {t.vehicles.kpis.completedTripsLabel}
              </div>
              <div className="mt-1 font-mono text-lg font-bold">
                {summary.completedTripsCount} / {summary.totalBookingsCount}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">{t.vehicles.fields.liters}</div>
              <div className="mt-1 font-mono text-lg font-bold">{summary.totalFuelLiters} L</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">{t.vehicles.fields.totalCost}</div>
              <div className="mt-1 font-mono text-base font-bold">
                {nf.format(summary.totalFuelCost)} LAK
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="text-[11px] text-slate-500">
                {t.vehicles.kpis.maintenanceExpenses}
              </div>
              <div className="mt-1 font-mono text-base font-bold">
                {nf.format(summary.totalMaintenanceCost)} LAK
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.vehicles.fields.registrationExpiry} &amp; {t.vehicles.kpis.upcomingMaintenance}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>{t.vehicles.fields.registrationExpiry}:</div>
                <div className="font-mono font-semibold">
                  {vehicle.registrationExpiryDate ?? '—'}
                </div>
                <div>{t.vehicles.fields.insuranceExpiry}:</div>
                <div className="font-mono font-semibold">{vehicle.insuranceExpiryDate ?? '—'}</div>
                <div>{t.vehicles.fields.inspectionExpiry}:</div>
                <div className="font-mono font-semibold">{vehicle.inspectionExpiryDate ?? '—'}</div>
                <div>{t.vehicles.fields.nextMaintenanceDate}:</div>
                <div className="font-mono font-semibold">{vehicle.nextMaintenanceDate ?? '—'}</div>
                <div>{t.vehicles.fields.nextMaintenanceKm}:</div>
                <div className="font-mono font-semibold">
                  {vehicle.nextMaintenanceKm !== null
                    ? `${nf.format(vehicle.nextMaintenanceKm)} km`
                    : '—'}
                </div>
              </div>
              {reminders.length > 0 ? (
                <div className="space-y-1.5 pt-2">
                  {reminders.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 dark:border-amber-900/50 dark:bg-amber-950/20"
                    >
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        {locale === 'lo' ? r.labelLo : r.labelEn}
                      </span>
                      <Badge tone={r.severity === 'CRITICAL' ? 'danger' : 'warning'}>
                        {r.dueDateLocal ?? `${r.nextServiceKm ?? 0} km`}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.vehicles.tabs.bookings} ({requests.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {requests.length === 0 ? (
                <EmptyState title={t.vehicles.messages.emptyBookings} className="py-6" />
              ) : (
                <div className="space-y-2 text-xs">
                  {requests.slice(0, 12).map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                            {b.requestCode}
                          </span>
                          <StatusBadge status={b.status} label={t.vehicles.statuses[b.status]} />
                        </div>
                        <div className="font-medium">
                          {locale === 'lo' ? b.destinationLo : b.destinationEn}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {formatVientianeTimestamp(b.departureAtUtc, locale)}
                        </div>
                      </div>
                      <div className="text-right text-[11px] text-slate-500">
                        {locale === 'lo' ? b.requesterNameLo : b.requesterNameEn}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.vehicles.fields.distanceKm} ({tripLogs.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {tripLogs.length === 0 ? (
                <EmptyState title={t.vehicles.messages.emptyTrips} className="py-6" />
              ) : (
                <div className="space-y-2 text-xs">
                  {tripLogs.map((tr) => (
                    <div
                      key={tr.id}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between font-mono font-bold">
                        <span>{tr.tripCode}</span>
                        <Badge tone="info">{tr.distanceKm} km</Badge>
                      </div>
                      <div>{locale === 'lo' ? tr.destinationLo : tr.destinationEn}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {tr.startOdometerKm} → {tr.endOdometerKm ?? '…'} km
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
                {t.vehicles.actions.logFuel} ({fuelLogs.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {fuelLogs.length === 0 ? (
                <EmptyState title={t.vehicles.messages.emptyFuel} className="py-6" />
              ) : (
                <div className="space-y-2 text-xs">
                  {fuelLogs.map((fl) => (
                    <div
                      key={fl.id}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between font-mono font-bold">
                        <span>{fl.fuelCode}</span>
                        <span>{fl.liters} L</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {fl.fueledDateLocal} · {nf.format(fl.totalCost)} LAK · {fl.odometerKm} km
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
                {t.vehicles.tabs.maintenance} ({maintenanceLogs.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {maintenanceLogs.length === 0 ? (
                <EmptyState title={t.vehicles.messages.emptyMaintenance} className="py-6" />
              ) : (
                <div className="space-y-2 text-xs">
                  {maintenanceLogs.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold">{m.maintenanceCode}</span>
                        <StatusBadge status={m.status} label={t.vehicles.statuses[m.status]} />
                      </div>
                      <div>{locale === 'lo' ? m.descriptionLo : m.descriptionEn}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {m.scheduledDateLocal} · {nf.format(m.costAmount)} LAK
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <FuelLogDialog
        open={fuelOpen}
        vehicles={[vehicle]}
        defaultVehicleId={vehicle.id}
        onClose={() => setFuelOpen(false)}
        onSaved={() => void invalidate()}
      />

      <MaintenanceLogDialog
        open={maintOpen}
        vehicles={[vehicle]}
        defaultVehicleId={vehicle.id}
        onClose={() => setMaintOpen(false)}
        onSaved={() => void invalidate()}
      />
    </AppShell>
  );
}

export default function VehicleDetailPage() {
  return (
    <React.Suspense fallback={<SkeletonLoader className="h-96 w-full" />}>
      <VehicleDetailInner />
    </React.Suspense>
  );
}

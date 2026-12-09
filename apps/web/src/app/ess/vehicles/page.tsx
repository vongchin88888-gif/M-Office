'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { Car, ExternalLink, Plus, ShieldCheck, XCircle } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { EssWorkspaceShell } from '@/components/ess/ess-shell';
import { VehicleBookingDialog } from '@/components/vehicles/vehicle-dialogs';
import { ApiClientError, essApi, vehiclesApi } from '@/lib/api';

function shiftDateLocal(dateStr: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

export default function EssVehiclesPage() {
  const { t, locale, hasPermission } = useAppContext();
  const queryClient = useQueryClient();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [bookingDialogOpen, setBookingDialogOpen] = React.useState(false);

  const dashQuery = useQuery({
    queryKey: ['ess-vehicles'],
    queryFn: () => essApi.dashboard({ page: 1, pageSize: 20 }),
  });

  const availabilityQuery = useQuery({
    queryKey: ['ess-vehicles-availability', todayLocal],
    queryFn: () =>
      vehiclesApi.availability({
        from: todayLocal,
        to: shiftDateLocal(todayLocal, 14),
      }),
    enabled: hasPermission('vehicles:booking:create'),
  });

  const data = dashQuery.data?.data;
  const activeBookings = data?.vehiclesIntegration.activeBookings ?? [];

  const handleCancelBooking = async (bookingId: string) => {
    setBusyId(bookingId);
    setErrorMsg(null);
    try {
      await vehiclesApi.cancelBooking(bookingId, {
        reason: locale === 'lo' ? 'ຜູ້ໃຊ້ຍົກເລີກຜ່ານ ESS' : 'Cancelled by requester via ESS',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ess-vehicles'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['ess-vehicles-availability'] }),
      ]);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <EssWorkspaceShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Car className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
              {t.ess.nav.vehicles}
            </h1>
            <p className="text-xs text-slate-500">{t.modules.M09}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('vehicles:booking:create') ? (
              <Button
                variant="primary"
                className="min-h-[40px]"
                onClick={() => setBookingDialogOpen(true)}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.vehicles.actions.newBooking}
              </Button>
            ) : null}
            {hasPermission('vehicles:fleet:view') ? (
              <Link href="/vehicles">
                <Button variant="outline" className="min-h-[40px]">
                  {t.modules.M09} <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                </Button>
              </Link>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#0057B8]" />
          <span>{t.vehicles.privacyNoticeLabel}</span>
        </div>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {dashQuery.isLoading ? <SkeletonLoader className="h-44 w-full" /> : null}

        {data ? (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-semibold">
                {t.ess.nav.vehicles} ({activeBookings.length})
              </CardTitle>
              <div className="flex items-center gap-1.5">
                <Badge tone="success">{data.vehiclesIntegration.readiness.moduleCode}</Badge>
                <Badge tone="neutral">{data.vehiclesIntegration.readiness.statusCode}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {activeBookings.length === 0 ? (
                <EmptyState title={t.vehicles.messages.emptyBookings} className="py-8" />
              ) : (
                activeBookings.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <Badge tone="info">M09</Badge>
                        <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {b.requestCode}
                        </span>
                        <StatusBadge status={b.status} label={t.vehicles.statuses[b.status]} />
                        {b.plateNumber ? (
                          <Badge tone="neutral" className="font-mono">
                            {b.plateNumber}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-sm font-semibold">
                        {locale === 'lo' ? b.destinationLo : b.destinationEn} —{' '}
                        {locale === 'lo' ? b.purposeLo : b.purposeEn}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatVientianeTimestamp(b.departureAtUtc, locale)} →{' '}
                        {formatVientianeTimestamp(b.returnAtUtc, locale)}
                        {b.tripLog ? ` · ${b.tripLog.distanceKm} km` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {b.workflowInstanceId ? (
                        <Link href={`/approvals?instanceId=${b.workflowInstanceId}`}>
                          <Button variant="outline" size="sm" className="min-h-[40px]">
                            {t.approvals.actions.viewTimeline}
                            <ExternalLink className="ml-1 h-3.5 w-3.5" />
                          </Button>
                        </Link>
                      ) : null}
                      {hasPermission('vehicles:booking:cancel') &&
                      ['DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED'].includes(b.status) ? (
                        <Button
                          variant="danger"
                          size="sm"
                          className="min-h-[40px]"
                          disabled={busyId === b.id}
                          onClick={() => void handleCancelBooking(b.id)}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          {t.vehicles.actions.cancelBooking}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>

      <VehicleBookingDialog
        open={bookingDialogOpen}
        vehicles={availabilityQuery.data?.data?.vehicles ?? []}
        drivers={availabilityQuery.data?.data?.drivers ?? []}
        availabilitySlots={availabilityQuery.data?.data?.slots}
        initialDateLocal={todayLocal}
        onClose={() => setBookingDialogOpen(false)}
        onSaved={() => {
          void queryClient.invalidateQueries({ queryKey: ['ess-vehicles'] });
          void queryClient.invalidateQueries({ queryKey: ['ess-dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['ess-vehicles-availability'] });
        }}
      />
    </EssWorkspaceShell>
  );
}

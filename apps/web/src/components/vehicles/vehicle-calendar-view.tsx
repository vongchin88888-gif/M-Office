'use client';

import * as React from 'react';
import { getTodayVientianeDateStr } from '@moffice/config';
import type { VehicleAvailabilitySlotDto, VehicleBookingRowDto, VehicleDto } from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, cn } from '@moffice/ui';
import { CalendarDays, Car, ChevronLeft, ChevronRight, Clock, Plus } from 'lucide-react';
import { useAppContext } from '@/components/app-context';

function shiftDateLocal(dateStr: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

function formatIctTime(isoUtc: string): string {
  const dt = new Date(isoUtc);
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Vientiane',
  }).format(dt);
}

export function VehicleCalendarView({
  vehicles,
  bookings,
  availabilitySlots,
  selectedDateLocal,
  onSelectDateLocal,
  onSelectBooking,
  onQuickBook,
}: {
  vehicles: VehicleDto[];
  bookings: VehicleBookingRowDto[];
  availabilitySlots: VehicleAvailabilitySlotDto[];
  selectedDateLocal: string;
  onSelectDateLocal: (dateStr: string) => void;
  onSelectBooking?: (booking: VehicleBookingRowDto) => void;
  onQuickBook: (vehicleId: string | undefined, dateLocal: string) => void;
}) {
  const { locale, t, hasPermission } = useAppContext();
  const [mode, setMode] = React.useState<'month' | 'fleetTimeline'>('month');
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);
  const canCreate = hasPermission('vehicles:booking:create');

  const [cursor, setCursor] = React.useState(() => {
    const [y = 2026, m = 1] = (selectedDateLocal || todayLocal).split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  const monthLabel = React.useMemo(() => {
    const dt = new Date(Date.UTC(cursor.year, cursor.month, 1));
    return new Intl.DateTimeFormat(locale === 'lo' ? 'lo-LA' : 'en-US', {
      year: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(dt);
  }, [cursor, locale]);

  const monthCells = React.useMemo(() => {
    const firstDay = new Date(Date.UTC(cursor.year, cursor.month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(cursor.year, cursor.month + 1, 0)).getUTCDate();
    const grid: Array<{ day: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < firstDay; i += 1) grid.push({ day: null, dateStr: null });
    for (let d = 1; d <= daysInMonth; d += 1) {
      const mStr = String(cursor.month + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      grid.push({ day: d, dateStr: `${cursor.year}-${mStr}-${dStr}` });
    }
    while (grid.length % 7 !== 0) grid.push({ day: null, dateStr: null });
    return grid;
  }, [cursor]);

  const slotsByDate = React.useMemo(() => {
    const map = new Map<string, VehicleAvailabilitySlotDto[]>();
    for (const slot of availabilitySlots) {
      let cur = slot.departureDateLocal;
      let guard = 0;
      while (cur <= slot.returnDateLocal && guard < 31) {
        const list = map.get(cur) ?? [];
        list.push(slot);
        map.set(cur, list);
        cur = shiftDateLocal(cur, 1);
        guard += 1;
      }
    }
    return map;
  }, [availabilitySlots]);

  const bookingsById = React.useMemo(() => {
    const map = new Map<string, VehicleBookingRowDto>();
    for (const b of bookings) map.set(b.id, b);
    return map;
  }, [bookings]);

  const weekDates = React.useMemo(
    () => Array.from({ length: 7 }, (_, i) => shiftDateLocal(selectedDateLocal, i)),
    [selectedDateLocal],
  );

  const selectedDaySlots = slotsByDate.get(selectedDateLocal) ?? [];

  const moveMonth = (delta: number) => {
    const dt = new Date(Date.UTC(cursor.year, cursor.month + delta, 1));
    setCursor({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() });
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-[#0057B8] dark:text-[#0EA5E9]" />
            <CardTitle className="text-base font-bold">
              {mode === 'month' ? monthLabel : `${weekDates[0]} → ${weekDates[6]}`}
            </CardTitle>
            <Badge tone="info" className="font-mono text-[10px]">
              ICT (UTC+7)
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 p-0.5 dark:border-slate-700">
              <Button
                type="button"
                size="sm"
                variant={mode === 'month' ? 'primary' : 'ghost'}
                onClick={() => setMode('month')}
              >
                {locale === 'lo' ? 'ປະຕິທິນເດືອນ' : 'Month'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'fleetTimeline' ? 'primary' : 'ghost'}
                onClick={() => setMode('fleetTimeline')}
              >
                {locale === 'lo' ? 'ຕາຕະລາງຄວາມພ້ອມລົດ (7 ມື້)' : 'Fleet Availability (7d)'}
              </Button>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  mode === 'month'
                    ? moveMonth(-1)
                    : onSelectDateLocal(shiftDateLocal(selectedDateLocal, -7))
                }
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  onSelectDateLocal(todayLocal);
                  const [y = 2026, m = 1] = todayLocal.split('-').map(Number);
                  setCursor({ year: y, month: m - 1 });
                }}
              >
                {locale === 'lo' ? 'ມື້ນີ້' : 'Today'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  mode === 'month'
                    ? moveMonth(1)
                    : onSelectDateLocal(shiftDateLocal(selectedDateLocal, 7))
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {mode === 'month' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {(locale === 'lo'
                  ? ['ອາ', 'ຈ', 'ອ', 'ພ', 'ພຫ', 'ສ', 'ສ']
                  : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                ).map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {monthCells.map((cell, idx) => {
                  if (!cell.dateStr) {
                    return (
                      <div
                        key={`blank-${idx}`}
                        className="min-h-[82px] rounded-xl bg-slate-50/60 dark:bg-slate-900/30"
                      />
                    );
                  }
                  const dateStr = cell.dateStr;
                  const daySlots = slotsByDate.get(dateStr) ?? [];
                  const isSelected = dateStr === selectedDateLocal;
                  const isToday = dateStr === todayLocal;

                  return (
                    <div
                      key={dateStr}
                      onClick={() => onSelectDateLocal(dateStr)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') onSelectDateLocal(dateStr);
                      }}
                      className={cn(
                        'min-h-[82px] cursor-pointer rounded-xl border p-1.5 text-left transition-all',
                        isSelected
                          ? 'border-[#0057B8] bg-sky-50/70 ring-1 ring-[#0EA5E9] dark:border-[#0EA5E9] dark:bg-sky-950/30'
                          : 'border-slate-200 hover:border-sky-300 dark:border-slate-800',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold',
                            isToday
                              ? 'bg-[#0057B8] text-white'
                              : 'text-slate-700 dark:text-slate-200',
                          )}
                        >
                          {cell.day}
                        </span>
                        {daySlots.length > 0 ? (
                          <Badge tone="info" className="px-1.5 py-0 text-[10px]">
                            {daySlots.length}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-1 space-y-1">
                        {daySlots.slice(0, 2).map((s) => (
                          <div
                            key={`${dateStr}-${s.requestId}`}
                            className="truncate rounded bg-sky-100 px-1 py-0.5 text-[10px] font-medium text-[#0057B8] dark:bg-sky-900/60 dark:text-sky-200"
                          >
                            {s.plateNumber ?? s.requestCode} · {formatIctTime(s.departureAtUtc)}
                          </div>
                        ))}
                        {daySlots.length > 2 ? (
                          <div className="text-[10px] text-slate-500">+{daySlots.length - 2}</div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th className="py-2 pr-3 text-left font-semibold text-slate-600 dark:text-slate-300">
                      {t.vehicles.fields.plateNumber}
                    </th>
                    {weekDates.map((d) => (
                      <th
                        key={d}
                        className={cn(
                          'min-w-[125px] px-2 py-2 text-center font-mono font-semibold',
                          d === selectedDateLocal
                            ? 'text-[#0057B8] dark:text-[#0EA5E9]'
                            : 'text-slate-600 dark:text-slate-300',
                        )}
                      >
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {vehicles
                    .filter((v) => v.status !== 'INACTIVE')
                    .map((v) => (
                      <tr key={v.id}>
                        <td className="py-2.5 pr-3 align-top">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <Car className="h-3.5 w-3.5 text-[#0057B8]" />
                            <span className="font-mono">{v.plateNumber}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {v.make} {v.model} ({v.capacitySeats})
                          </div>
                          <Badge
                            tone={
                              v.status === 'AVAILABLE'
                                ? 'success'
                                : v.status === 'IN_USE'
                                  ? 'info'
                                  : 'warning'
                            }
                            className="mt-1 text-[10px]"
                          >
                            {t.vehicles.statuses[v.status]}
                          </Badge>
                        </td>
                        {weekDates.map((d) => {
                          const cellSlots = (slotsByDate.get(d) ?? []).filter(
                            (s) => s.vehicleId === v.id,
                          );
                          return (
                            <td key={d} className="p-1.5 align-top">
                              {cellSlots.length > 0 ? (
                                <div className="space-y-1">
                                  {cellSlots.map((slot) => (
                                    <button
                                      key={slot.requestId}
                                      type="button"
                                      onClick={() => {
                                        const found = bookingsById.get(slot.requestId);
                                        if (found && onSelectBooking) onSelectBooking(found);
                                      }}
                                      className={cn(
                                        'w-full rounded-lg border p-1.5 text-left text-[10px] transition',
                                        slot.status === 'DISPATCHED'
                                          ? 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200'
                                          : slot.status === 'APPROVED'
                                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                                            : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
                                      )}
                                    >
                                      <div className="font-mono font-bold">{slot.requestCode}</div>
                                      <div className="truncate">
                                        {locale === 'lo' ? slot.destinationLo : slot.destinationEn}
                                      </div>
                                      <div className="text-[9px] opacity-80">
                                        {formatIctTime(slot.departureAtUtc)} –{' '}
                                        {formatIctTime(slot.returnAtUtc)}
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              ) : canCreate && v.status !== 'MAINTENANCE' ? (
                                <button
                                  type="button"
                                  onClick={() => onQuickBook(v.id, d)}
                                  className="flex h-12 w-full items-center justify-center rounded-lg border border-dashed border-slate-200 text-[11px] text-emerald-700 hover:border-emerald-400 hover:bg-emerald-50/50 dark:border-slate-700 dark:text-emerald-400"
                                >
                                  <Plus className="mr-1 h-3 w-3" />
                                  {locale === 'lo' ? 'ວ່າງ' : 'Free'}
                                </button>
                              ) : (
                                <div className="flex h-12 items-center justify-center text-[10px] text-slate-400">
                                  {v.status === 'MAINTENANCE'
                                    ? t.vehicles.statuses.MAINTENANCE
                                    : '—'}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Clock className="h-4 w-4 text-[#0057B8]" />
            <span>
              {selectedDateLocal} ({selectedDaySlots.length})
            </span>
          </CardTitle>
          {canCreate ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => onQuickBook(undefined, selectedDateLocal)}
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              {t.vehicles.actions.newBooking}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {selectedDaySlots.length === 0 ? (
            <p className="text-xs text-slate-500">{t.vehicles.messages.emptyBookings}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {selectedDaySlots.map((slot) => (
                <div
                  key={slot.requestId}
                  onClick={() => {
                    const found = bookingsById.get(slot.requestId);
                    if (found && onSelectBooking) onSelectBooking(found);
                  }}
                  role={onSelectBooking ? 'button' : undefined}
                  tabIndex={onSelectBooking ? 0 : undefined}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && onSelectBooking) {
                      const found = bookingsById.get(slot.requestId);
                      if (found) onSelectBooking(found);
                    }
                  }}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5 text-xs dark:border-slate-800',
                    onSelectBooking &&
                      bookingsById.has(slot.requestId) &&
                      'cursor-pointer hover:border-[#0057B8]',
                  )}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                        {slot.requestCode}
                      </span>
                      <Badge tone="neutral">
                        {slot.plateNumber ?? t.vehicles.messages.noVehicleAssigned}
                      </Badge>
                      <Badge
                        tone={
                          slot.status === 'APPROVED' || slot.status === 'DISPATCHED'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {t.vehicles.statuses[slot.status]}
                      </Badge>
                    </div>
                    <p className="truncate font-medium">
                      {locale === 'lo' ? slot.destinationLo : slot.destinationEn} —{' '}
                      {locale === 'lo' ? slot.purposeLo : slot.purposeEn}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {slot.departureDateLocal} {formatIctTime(slot.departureAtUtc)} →{' '}
                      {slot.returnDateLocal} {formatIctTime(slot.returnAtUtc)} (
                      {slot.departmentCode})
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

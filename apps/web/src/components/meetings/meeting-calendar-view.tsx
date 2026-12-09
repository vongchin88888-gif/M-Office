'use client';

import * as React from 'react';
import { getTodayVientianeDateStr } from '@moffice/config';
import type { MeetingRoomDto, RoomAvailabilitySlotDto, RoomBookingRowDto } from '@moffice/types';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, cn } from '@moffice/ui';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Plus, Repeat, Users } from 'lucide-react';
import { useAppContext } from '@/components/app-context';

function shiftDateLocal(dateStr: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

export function MeetingCalendarView({
  rooms,
  bookings,
  availabilitySlots,
  selectedDateLocal,
  onSelectDateLocal,
  onOpenMeeting,
  onQuickBookRoomDate,
}: {
  rooms: MeetingRoomDto[];
  bookings: RoomBookingRowDto[];
  availabilitySlots?: RoomAvailabilitySlotDto[];
  selectedDateLocal: string;
  onSelectDateLocal: (dateStr: string) => void;
  onOpenMeeting: (meetingId: string) => void;
  onQuickBookRoomDate: (roomId: string, dateLocal: string, startTime?: string) => void;
}) {
  const { locale, t } = useAppContext();
  const [mode, setMode] = React.useState<'month' | 'roomGrid'>('month');

  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);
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

  const bookingsByDate = React.useMemo(() => {
    const map = new Map<string, RoomBookingRowDto[]>();
    for (const b of bookings) {
      const list = map.get(b.occurrenceDateLocal) ?? [];
      list.push(b);
      map.set(b.occurrenceDateLocal, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.startTimeLocal.localeCompare(b.startTimeLocal));
    }
    return map;
  }, [bookings]);

  const weekdayLabels =
    locale === 'lo'
      ? ['ອາທິດ', 'ຈັນ', 'ອັງຄານ', 'ພຸດ', 'ພະຫັດ', 'ສຸກ', 'ເສົາ']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const hoursSlots = ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00'];

  const activeSlotsForSelectedDay = React.useMemo(() => {
    if (availabilitySlots && availabilitySlots.length > 0) {
      return availabilitySlots.filter(
        (s) => s.occurrenceDateLocal === selectedDateLocal && s.status !== 'CANCELLED',
      );
    }
    return bookings
      .filter(
        (b) =>
          b.occurrenceDateLocal === selectedDateLocal &&
          b.status !== 'CANCELLED' &&
          b.status !== 'REJECTED',
      )
      .map((b) => ({
        bookingId: b.id,
        meetingId: b.meetingId,
        bookingCode: b.bookingCode,
        roomId: b.roomId,
        roomCode: b.roomCode,
        occurrenceDateLocal: b.occurrenceDateLocal,
        startAtUtc: b.startAtUtc,
        endAtUtc: b.endAtUtc,
        startTimeLocal: b.startTimeLocal,
        endTimeLocal: b.endTimeLocal,
        status: b.status,
        titleLo: b.titleLo,
        titleEn: b.titleEn,
        departmentCode: b.departmentCode,
        isRedacted: false,
      }));
  }, [availabilitySlots, bookings, selectedDateLocal]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-[#0057B8]" />
          <CardTitle className="text-sm font-semibold">
            {t.meetings.tabs.calendar} — {mode === 'month' ? monthLabel : selectedDateLocal}
          </CardTitle>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100/70 dark:bg-slate-800/70">
            <button
              type="button"
              onClick={() => setMode('month')}
              className={cn(
                'rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors',
                mode === 'month' ? 'bg-[#0057B8] text-white' : 'text-slate-600 dark:text-slate-300',
              )}
            >
              {t.meetings.calendarModes.month}
            </button>
            <button
              type="button"
              onClick={() => setMode('roomGrid')}
              className={cn(
                'rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors',
                mode === 'roomGrid'
                  ? 'bg-[#0057B8] text-white'
                  : 'text-slate-600 dark:text-slate-300',
              )}
            >
              {t.meetings.calendarModes.roomSchedule}
            </button>
          </div>

          {mode === 'month' ? (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setCursor((prev) =>
                    prev.month === 0
                      ? { year: prev.year - 1, month: 11 }
                      : { year: prev.year, month: prev.month - 1 },
                  )
                }
                aria-label={t.app.previous}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setCursor((prev) =>
                    prev.month === 11
                      ? { year: prev.year + 1, month: 0 }
                      : { year: prev.year, month: prev.month + 1 },
                  )
                }
                aria-label={t.app.next}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => onSelectDateLocal(shiftDateLocal(selectedDateLocal, -1))}
                aria-label={t.app.previous}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <input
                type="date"
                value={selectedDateLocal}
                onChange={(e) => {
                  if (e.target.value) onSelectDateLocal(e.target.value);
                }}
                aria-label={t.meetings.fields.dateLocal}
                className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => onSelectDateLocal(shiftDateLocal(selectedDateLocal, 1))}
                aria-label={t.app.next}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {mode === 'month' ? (
          <>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500 mb-1.5">
              {weekdayLabels.map((lbl) => (
                <div key={lbl} className="py-1">
                  {lbl}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((cell, idx) => {
                if (!cell.dateStr) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="min-h-24 rounded-lg bg-slate-50/50 dark:bg-slate-900/30"
                    />
                  );
                }
                const dayBookings = bookingsByDate.get(cell.dateStr) ?? [];
                const isSelected = cell.dateStr === selectedDateLocal;
                const isToday = cell.dateStr === todayLocal;

                return (
                  <div
                    key={cell.dateStr}
                    onClick={() => onSelectDateLocal(cell.dateStr!)}
                    className={cn(
                      'min-h-24 rounded-xl border p-1.5 transition-colors cursor-pointer',
                      isSelected
                        ? 'border-[#0057B8] bg-sky-50/60 dark:bg-sky-950/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700',
                    )}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={cn(
                          'text-[11px] font-semibold px-1.5 py-0.5 rounded-full',
                          isToday
                            ? 'bg-[#0057B8] text-white'
                            : 'text-slate-600 dark:text-slate-300',
                        )}
                      >
                        {cell.day}
                      </span>
                      {rooms[0] ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickBookRoomDate(rooms[0]!.id, cell.dateStr!);
                          }}
                          title={t.meetings.actions.newBooking}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 hover:text-[#0057B8] cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>

                    <div className="space-y-1">
                      {dayBookings.slice(0, 3).map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMeeting(b.meetingId);
                          }}
                          className={cn(
                            'w-full text-left rounded px-1.5 py-0.5 text-[10px] truncate block cursor-pointer border',
                            b.status === 'CANCELLED' || b.status === 'REJECTED'
                              ? 'bg-slate-100 text-slate-500 border-slate-200 line-through dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                              : b.status === 'PENDING_APPROVAL'
                                ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                : 'bg-sky-50 text-[#0057B8] border-sky-200 hover:bg-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
                          )}
                        >
                          <span className="font-semibold">{b.startTimeLocal}</span>{' '}
                          {locale === 'lo' ? b.titleLo : b.titleEn}
                        </button>
                      ))}
                      {dayBookings.length > 3 ? (
                        <p className="text-[10px] text-slate-400 px-1">+{dayBookings.length - 3}</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 pr-3 text-left font-semibold text-slate-600 dark:text-slate-300 w-48">
                    {t.meetings.fields.room}
                  </th>
                  {hoursSlots.map((slot) => (
                    <th
                      key={slot}
                      className="py-2 px-1 text-center font-medium text-slate-500 border-l border-slate-100 dark:border-slate-800"
                    >
                      {slot}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rooms
                  .filter((r) => r.isActive)
                  .map((room) => {
                    const roomDaySlots = activeSlotsForSelectedDay.filter(
                      (s) => s.roomId === room.id,
                    );
                    return (
                      <tr key={room.id}>
                        <td className="py-2.5 pr-3 align-top">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {room.roomCode}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate max-w-44">
                            {locale === 'lo' ? room.nameLo : room.nameEn}
                          </p>
                          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                            <Users className="h-3 w-3" /> {room.capacity}
                          </span>
                        </td>
                        {hoursSlots.map((slotStart) => {
                          const slotHour = Number(slotStart.slice(0, 2));
                          const slotEnd = `${String(slotHour + 1).padStart(2, '0')}:00`;
                          const hits = roomDaySlots.filter(
                            (s) => s.startTimeLocal < slotEnd && s.endTimeLocal > slotStart,
                          );

                          return (
                            <td
                              key={slotStart}
                              className="p-1 align-top border-l border-slate-100 dark:border-slate-800 min-w-20"
                            >
                              {hits.length > 0 ? (
                                <div className="space-y-1">
                                  {hits.map((h) => (
                                    <button
                                      key={h.bookingId}
                                      type="button"
                                      disabled={!h.meetingId}
                                      onClick={() => {
                                        if (h.meetingId) onOpenMeeting(h.meetingId);
                                      }}
                                      className={cn(
                                        'w-full rounded-lg px-1.5 py-1 text-left text-[10px] border block',
                                        h.status === 'PENDING_APPROVAL'
                                          ? 'bg-amber-100/80 border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700 dark:text-amber-200'
                                          : 'bg-[#0057B8]/15 border-[#0057B8]/30 text-[#0057B8] dark:bg-sky-900/40 dark:border-sky-700 dark:text-sky-200',
                                        h.meetingId ? 'cursor-pointer hover:opacity-90' : '',
                                      )}
                                    >
                                      <p className="font-semibold truncate">
                                        {h.startTimeLocal}–{h.endTimeLocal}
                                      </p>
                                      <p className="truncate">
                                        {locale === 'lo' ? h.titleLo : h.titleEn}
                                      </p>
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onQuickBookRoomDate(room.id, selectedDateLocal, slotStart)
                                  }
                                  title={`${t.meetings.actions.newBooking} (${slotStart})`}
                                  className="w-full h-11 rounded-lg border border-dashed border-slate-200 dark:border-slate-700/70 text-[10px] text-slate-400 hover:border-[#0057B8] hover:text-[#0057B8] hover:bg-sky-50/40 dark:hover:bg-sky-950/20 flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
              </tbody>
            </table>

            {/* Selected day full list preview */}
            {bookingsByDate.get(selectedDateLocal)?.length ? (
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {selectedDateLocal} (ICT)
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {bookingsByDate.get(selectedDateLocal)!.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onOpenMeeting(b.meetingId)}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">
                          {b.bookingCode} · {locale === 'lo' ? b.titleLo : b.titleEn}
                        </p>
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Clock className="h-3 w-3" /> {b.startTimeLocal}–{b.endTimeLocal} ·{' '}
                          {b.roomCode}
                          {b.seriesId ? <Repeat className="h-3 w-3 text-[#0EA5E9]" /> : null}
                        </p>
                      </div>
                      <Badge tone={b.status === 'CONFIRMED' ? 'info' : 'neutral'}>
                        {t.meetings.statuses[b.status]}
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

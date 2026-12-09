import type { MeetingModeDto, MeetingRecurrenceRuleDto } from '@moffice/types';

export const VIENTIANE_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MAX_SERIES_OCCURRENCES = 52;

export function parseVientianeDateTimeToUtc(dateStr: string, timeStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const [hh = 0, mm = 0] = timeStr.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 7, mm, 0, 0));
}

export function toVientianeDateString(date: Date): string {
  const shifted = new Date(date.getTime() + VIENTIANE_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toVientianeTimeString(date: Date): string {
  const shifted = new Date(date.getTime() + VIENTIANE_OFFSET_MS);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function vientianeDateStartToUtc(dateStr: string): Date {
  return parseVientianeDateTimeToUtc(dateStr, '00:00');
}

export function vientianeDateEndToUtc(dateStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 23 - 7, 59, 59, 999));
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

export function getVientianeWeekBucket(date: Date): string {
  const dateStr = toVientianeDateString(date);
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return addDaysToDateStr(dateStr, diffToMonday);
}

export function getVientianeMonthBucket(date: Date): string {
  return toVientianeDateString(date).slice(0, 7);
}

export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && aEnd.getTime() > bStart.getTime();
}

export interface ExpandedMeetingOccurrence {
  occurrenceIndex: number;
  occurrenceDateLocal: string;
  startAtUtc: Date;
  endAtUtc: Date;
}

export function expandMeetingOccurrences(params: {
  dateLocal: string;
  startTimeLocal: string;
  endTimeLocal: string;
  recurrenceRule: MeetingRecurrenceRuleDto;
  recurrenceInterval?: number;
  recurrenceCount?: number;
  recurrenceEndDate?: string | null;
}): ExpandedMeetingOccurrence[] {
  if (params.endTimeLocal <= params.startTimeLocal) {
    throw new Error('End time must be strictly after start time');
  }

  const makeSlot = (index: number, dateStr: string): ExpandedMeetingOccurrence => ({
    occurrenceIndex: index,
    occurrenceDateLocal: dateStr,
    startAtUtc: parseVientianeDateTimeToUtc(dateStr, params.startTimeLocal),
    endAtUtc: parseVientianeDateTimeToUtc(dateStr, params.endTimeLocal),
  });

  if (params.recurrenceRule === 'NONE') {
    return [makeSlot(1, params.dateLocal)];
  }

  const interval = Math.max(1, params.recurrenceInterval ?? 1);
  const hasEnd = Boolean(params.recurrenceEndDate);
  const targetMax = Math.min(
    MAX_SERIES_OCCURRENCES,
    params.recurrenceCount ?? (hasEnd ? MAX_SERIES_OCCURRENCES : 12),
  );

  const [baseY = 2026, baseM = 1, baseD = 1] = params.dateLocal.split('-').map(Number);
  const occurrences: ExpandedMeetingOccurrence[] = [];

  for (let i = 0; i < targetMax; i += 1) {
    let occDateStr: string;
    if (params.recurrenceRule === 'DAILY') {
      occDateStr = addDaysToDateStr(params.dateLocal, i * interval);
    } else if (params.recurrenceRule === 'WEEKLY') {
      occDateStr = addDaysToDateStr(params.dateLocal, i * interval * 7);
    } else {
      // MONTHLY preserving wall-clock day clamped to last day of target month
      const zeroMonth = baseM - 1 + i * interval;
      const targetY = baseY + Math.floor(zeroMonth / 12);
      const targetMZero = ((zeroMonth % 12) + 12) % 12;
      const maxDay = new Date(Date.UTC(targetY, targetMZero + 1, 0)).getUTCDate();
      const clampedD = Math.min(baseD, maxDay);
      occDateStr = `${targetY}-${String(targetMZero + 1).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`;
    }

    if (params.recurrenceEndDate && occDateStr > params.recurrenceEndDate) {
      break;
    }

    occurrences.push(makeSlot(i + 1, occDateStr));
  }

  return occurrences;
}

export function validateRoomCapacity(params: {
  meetingMode: MeetingModeDto;
  roomCapacity: number;
  expectedAttendees?: number;
  invitedCount: number;
}): { valid: boolean; effectiveAttendees: number } {
  const effectiveAttendees = Math.max(params.expectedAttendees ?? 1, params.invitedCount, 1);
  if (params.meetingMode === 'VIRTUAL') {
    return { valid: true, effectiveAttendees };
  }
  return {
    valid: effectiveAttendees <= params.roomCapacity,
    effectiveAttendees,
  };
}

export function countVientianeBusinessDays(fromDateLocal: string, toDateLocal: string): number {
  const [fy = 2026, fm = 1, fd = 1] = fromDateLocal.split('-').map(Number);
  const [ty = 2026, tm = 1, td = 1] = toDateLocal.split('-').map(Number);
  let cur = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  if (end < cur) return 1;

  let count = 0;
  let guard = 0;
  while (cur <= end && guard < 3660) {
    const day = new Date(cur).getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
    cur += 86_400_000;
    guard += 1;
  }
  return Math.max(1, count);
}

export function computeRoomUtilizationRate(params: {
  bookings: ReadonlyArray<{ startAtUtc: Date; endAtUtc: Date }>;
  activeRoomCount: number;
  fromDateLocal: string;
  toDateLocal: string;
  dailyWorkingHours?: number;
}): number {
  if (params.activeRoomCount <= 0) return 0;

  const windowStartMs = vientianeDateStartToUtc(params.fromDateLocal).getTime();
  const windowEndMs = vientianeDateEndToUtc(params.toDateLocal).getTime();
  if (windowEndMs <= windowStartMs) return 0;

  let bookedMs = 0;
  for (const b of params.bookings) {
    const startMs = Math.max(b.startAtUtc.getTime(), windowStartMs);
    const endMs = Math.min(b.endAtUtc.getTime(), windowEndMs);
    if (endMs > startMs) {
      bookedMs += endMs - startMs;
    }
  }

  const businessDays = countVientianeBusinessDays(params.fromDateLocal, params.toDateLocal);
  const capacityHours = params.activeRoomCount * businessDays * (params.dailyWorkingHours ?? 9);
  if (capacityHours <= 0) return 0;

  const bookedHours = bookedMs / 3_600_000;
  const pct = (bookedHours / capacityHours) * 100;
  return Number(Math.min(100, Math.max(0, pct)).toFixed(1));
}

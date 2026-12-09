import type { AttendanceInOutState, AttendanceStatus, HolidayScope } from '@moffice/database';
import type { ApprovedLeaveDayRecord } from './interfaces/approved-leave.port';

export const VIENTIANE_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface ScheduleRuleInput {
  id: string;
  workingDays: number[];
  evaluationCutoffLocal: string;
  duplicateDebounceSeconds: number;
  overtimeMinMinutes: number;
  overtimeMaxDailyMinutes: number;
}

export interface ShiftRuleInput {
  id: string;
  startTimeLocal: string;
  endTimeLocal: string;
  isOvernight: boolean;
  breakStartLocal: string | null;
  breakEndLocal: string | null;
  breakMinutes: number;
  graceLateMinutes: number;
  graceEarlyLeaveMinutes: number;
  missingCheckoutCutoffMinutes: number;
  standardWorkMinutes: number;
  overtimeEnabled: boolean;
}

export interface RawPunchInput {
  id?: string;
  punchTimeUtc: Date;
  punchType: AttendanceInOutState;
}

export interface HolidayRuleInput {
  holidayDate: Date;
  scope: HolidayScope;
  departmentId: string | null;
  isPaid: boolean;
  isRecurring: boolean;
  isActive: boolean;
}

export interface ApprovedCorrectionInput {
  correctionType:
    'MISSING_CHECK_IN' | 'MISSING_CHECK_OUT' | 'MISSING_BOTH' | 'TIME_ADJUSTMENT' | 'BUSINESS_TRIP';
  requestedCheckInUtc: Date | null;
  requestedCheckOutUtc: Date | null;
}

export interface DailyCalculationResult {
  scheduledStartUtc: Date | null;
  scheduledEndUtc: Date | null;
  evaluationCutoffUtc: Date | null;
  firstInUtc: Date | null;
  lastOutUtc: Date | null;
  breakMinutes: number;
  workedMinutes: number;
  regularMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  rawPunchCount: number;
  dedupedPunchCount: number;
  status: AttendanceStatus;
  isScheduled: boolean;
  hasApprovedLeave: boolean;
  isHoliday: boolean;
  isBusinessTrip: boolean;
  isCorrected: boolean;
  notes: string | null;
  skipPersistIfEmpty?: boolean;
}

export function toVientianeDateStr(dateUtc: Date): string {
  return new Date(dateUtc.getTime() + VIENTIANE_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDaysIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getIsoWeekday(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map((n) => Number(n));
  const day = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return day === 0 ? 7 : day;
}

export function vientianeLocalToUtc(dateStr: string, timeLocal: string, addDays = 0): Date {
  const targetDate = addDays === 0 ? dateStr : addDaysIsoDate(dateStr, addDays);
  const [y, m, d] = targetDate.split('-').map((n) => Number(n));
  const [hh, mm, ss] = timeLocal.split(':').map((n) => Number(n));
  const utcMs = Date.UTC(y!, m! - 1, d!, hh ?? 0, mm ?? 0, ss ?? 0) - VIENTIANE_OFFSET_MS;
  return new Date(utcMs);
}

export function parseDateOnlyUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y!, m! - 1, d!));
}

export function formatDateOnlyIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function enumerateDateRange(fromDateStr: string, toDateStr: string): string[] {
  const dates: string[] = [];
  let cursor = fromDateStr;
  let guard = 0;
  while (cursor <= toDateStr && guard < 100) {
    dates.push(cursor);
    cursor = addDaysIsoDate(cursor, 1);
    guard += 1;
  }
  return dates;
}

function parseMinutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n));
  return (h ?? 0) * 60 + (m ?? 0);
}

export function computeShiftBoundaries(
  workDateStr: string,
  schedule: ScheduleRuleInput,
  shift: ShiftRuleInput,
) {
  const startMins = parseMinutesOfDay(shift.startTimeLocal);
  const endMins = parseMinutesOfDay(shift.endTimeLocal);
  const isOvernight = shift.isOvernight || endMins <= startMins;

  const scheduledStartUtc = vientianeLocalToUtc(workDateStr, shift.startTimeLocal, 0);
  const scheduledEndUtc = vientianeLocalToUtc(workDateStr, shift.endTimeLocal, isOvernight ? 1 : 0);

  const cutoffMins = parseMinutesOfDay(schedule.evaluationCutoffLocal);
  const cutoffAddDays = isOvernight && cutoffMins < startMins ? 1 : 0;
  const evaluationCutoffUtc = vientianeLocalToUtc(
    workDateStr,
    schedule.evaluationCutoffLocal,
    cutoffAddDays,
  );

  let breakStartUtc: Date | null = null;
  let breakEndUtc: Date | null = null;
  if (shift.breakStartLocal && shift.breakEndLocal) {
    const bStartMins = parseMinutesOfDay(shift.breakStartLocal);
    const bEndMins = parseMinutesOfDay(shift.breakEndLocal);
    const bStartDay = isOvernight && bStartMins < startMins ? 1 : 0;
    const bEndDay = bEndMins <= bStartMins ? bStartDay + 1 : bStartDay;
    breakStartUtc = vientianeLocalToUtc(workDateStr, shift.breakStartLocal, bStartDay);
    breakEndUtc = vientianeLocalToUtc(workDateStr, shift.breakEndLocal, bEndDay);
  }

  const missingCheckoutCutoffUtc = new Date(
    scheduledEndUtc.getTime() + shift.missingCheckoutCutoffMinutes * 60_000,
  );

  return {
    isOvernight,
    scheduledStartUtc,
    scheduledEndUtc,
    evaluationCutoffUtc,
    missingCheckoutCutoffUtc,
    breakStartUtc,
    breakEndUtc,
  };
}

/**
 * Filter raw punches belonging to workDate for a given employee & schedule/shift,
 * ensuring overnight shift morning check-outs on D+1 belong to day D, not day D+1.
 */
export function selectWindowPunchesForDate(params: {
  workDateStr: string;
  allEmployeePunches: RawPunchInput[];
  schedule: ScheduleRuleInput;
  shift: ShiftRuleInput;
  prevDayWasOvernight: boolean;
  prevShift?: ShiftRuleInput;
}): RawPunchInput[] {
  const { workDateStr, allEmployeePunches, schedule, shift, prevDayWasOvernight, prevShift } =
    params;
  const bounds = computeShiftBoundaries(workDateStr, schedule, shift);

  if (bounds.isOvernight) {
    const minMs = bounds.scheduledStartUtc.getTime() - 4 * 3600_000;
    const maxMs = bounds.scheduledEndUtc.getTime() + 6 * 3600_000;
    return allEmployeePunches
      .filter((p) => {
        const ms = p.punchTimeUtc.getTime();
        return ms >= minMs && ms <= maxMs;
      })
      .sort((a, b) => a.punchTimeUtc.getTime() - b.punchTimeUtc.getTime());
  }

  // Standard day shift window on workDate in Asia/Vientiane
  let dayStartMs = vientianeLocalToUtc(workDateStr, '00:00', 0).getTime();
  const earlyBufferMs = bounds.scheduledStartUtc.getTime() - 4 * 3600_000;
  if (earlyBufferMs < dayStartMs) {
    dayStartMs = earlyBufferMs;
  }
  const dayEndMs = vientianeLocalToUtc(workDateStr, '23:59:59', 0).getTime();

  // Exclude morning check-outs belonging to previous day's overnight shift
  let excludeBeforeMs = dayStartMs;
  if (prevDayWasOvernight && prevShift) {
    const prevDateStr = addDaysIsoDate(workDateStr, -1);
    const prevBounds = computeShiftBoundaries(prevDateStr, schedule, prevShift);
    const prevCheckOutHorizon = prevBounds.scheduledEndUtc.getTime() + 60 * 60_000;
    const cutoffExclude = Math.max(
      prevCheckOutHorizon,
      Math.min(
        prevBounds.scheduledEndUtc.getTime() + 4 * 3600_000,
        bounds.scheduledStartUtc.getTime() - 60 * 60_000,
      ),
    );
    if (cutoffExclude > excludeBeforeMs) {
      excludeBeforeMs = cutoffExclude;
    }
  }

  return allEmployeePunches
    .filter((p) => {
      const ms = p.punchTimeUtc.getTime();
      return ms >= excludeBeforeMs && ms <= dayEndMs;
    })
    .sort((a, b) => a.punchTimeUtc.getTime() - b.punchTimeUtc.getTime());
}

/**
 * Remove double-taps within duplicateDebounceSeconds.
 * Explicit contrasting CHECK_IN <-> CHECK_OUT pairs are preserved while repeated/AUTO taps within debounce collapse cleanly.
 */
export function deduplicatePunches(
  punches: RawPunchInput[],
  debounceSeconds: number,
): RawPunchInput[] {
  const sorted = [...punches].sort((a, b) => a.punchTimeUtc.getTime() - b.punchTimeUtc.getTime());
  const kept: RawPunchInput[] = [];
  const windowMs = Math.max(0, debounceSeconds) * 1000;

  for (const current of sorted) {
    const prev = kept[kept.length - 1];
    if (!prev) {
      kept.push(current);
      continue;
    }
    const diffMs = current.punchTimeUtc.getTime() - prev.punchTimeUtc.getTime();
    const isContrastingExplicit =
      (prev.punchType === 'CHECK_IN' && current.punchType === 'CHECK_OUT') ||
      (prev.punchType === 'CHECK_OUT' && current.punchType === 'CHECK_IN');

    if (diffMs <= windowMs && !isContrastingExplicit) {
      continue;
    }
    kept.push(current);
  }
  return kept;
}

export function doesHolidayMatchDate(
  holiday: HolidayRuleInput,
  workDateStr: string,
  employeeDepartmentId: string,
): boolean {
  if (!holiday.isActive) return false;
  if (holiday.scope === 'DEPARTMENT' && holiday.departmentId !== employeeDepartmentId) {
    return false;
  }
  const hIso = formatDateOnlyIso(holiday.holidayDate);
  if (holiday.isRecurring) {
    return hIso.slice(5) === workDateStr.slice(5);
  }
  return hIso === workDateStr;
}

function computeBreakOverlapMinutes(
  inUtc: Date,
  outUtc: Date,
  breakStartUtc: Date | null,
  breakEndUtc: Date | null,
  fallbackBreakMinutes: number,
): number {
  const spanMinutes = Math.max(0, Math.floor((outUtc.getTime() - inUtc.getTime()) / 60_000));
  if (breakStartUtc && breakEndUtc) {
    const overlapStart = Math.max(inUtc.getTime(), breakStartUtc.getTime());
    const overlapEnd = Math.min(outUtc.getTime(), breakEndUtc.getTime());
    if (overlapEnd > overlapStart) {
      return Math.min(
        fallbackBreakMinutes || 999,
        Math.floor((overlapEnd - overlapStart) / 60_000),
      );
    }
    return 0;
  }
  if (fallbackBreakMinutes > 0 && spanMinutes >= fallbackBreakMinutes + 180) {
    return fallbackBreakMinutes;
  }
  return 0;
}

export function calculateDailyAttendance(params: {
  workDateStr: string;
  employeeId: string;
  employeeDepartmentId: string;
  schedule: ScheduleRuleInput;
  shift: ShiftRuleInput;
  windowPunches: RawPunchInput[];
  holidays: HolidayRuleInput[];
  approvedLeave: ApprovedLeaveDayRecord | null;
  approvedCorrections: ApprovedCorrectionInput[];
  nowUtc: Date;
}): DailyCalculationResult {
  const {
    workDateStr,
    employeeDepartmentId,
    schedule,
    shift,
    windowPunches,
    holidays,
    approvedLeave,
    approvedCorrections,
    nowUtc,
  } = params;

  const bounds = computeShiftBoundaries(workDateStr, schedule, shift);
  const isoWeekday = getIsoWeekday(workDateStr);
  const isScheduledDay = schedule.workingDays.includes(isoWeekday);

  const isHoliday = holidays.some((h) =>
    doesHolidayMatchDate(h, workDateStr, employeeDepartmentId),
  );
  const isBusinessTrip = approvedCorrections.some((c) => c.correctionType === 'BUSINESS_TRIP');
  const hasApprovedLeave = Boolean(approvedLeave);

  const dedupedRaw = deduplicatePunches(windowPunches, schedule.duplicateDebounceSeconds);
  const punchAdjustments = approvedCorrections.filter((c) => c.correctionType !== 'BUSINESS_TRIP');
  const isCorrected = punchAdjustments.length > 0;

  // Determine effective check-in / check-out considering approved punch adjustments
  const checkInCandidates = dedupedRaw.filter(
    (p) => p.punchType !== 'BREAK_IN' && p.punchType !== 'BREAK_OUT',
  );
  let firstInUtc: Date | null = null;
  let lastOutUtc: Date | null = null;
  let onlyExplicitCheckout = false;

  if (checkInCandidates.length === 1) {
    const lone = checkInCandidates[0]!;
    if (lone.punchType === 'CHECK_OUT') {
      onlyExplicitCheckout = true;
      lastOutUtc = lone.punchTimeUtc;
    } else {
      firstInUtc = lone.punchTimeUtc;
    }
  } else if (checkInCandidates.length >= 2) {
    firstInUtc = checkInCandidates[0]!.punchTimeUtc;
    lastOutUtc = checkInCandidates[checkInCandidates.length - 1]!.punchTimeUtc;
  }

  for (const adj of punchAdjustments) {
    if (adj.requestedCheckInUtc) {
      firstInUtc = adj.requestedCheckInUtc;
      onlyExplicitCheckout = false;
    }
    if (adj.requestedCheckOutUtc) {
      lastOutUtc = adj.requestedCheckOutUtc;
    }
  }

  // Ensure ordering sanity if corrected timestamps flip
  if (firstInUtc && lastOutUtc && lastOutUtc.getTime() < firstInUtc.getTime()) {
    lastOutUtc = firstInUtc;
  }

  let breakMinutes = 0;
  let workedMinutes = 0;
  let regularMinutes = 0;
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;

  if (firstInUtc && lastOutUtc && lastOutUtc.getTime() > firstInUtc.getTime()) {
    breakMinutes = computeBreakOverlapMinutes(
      firstInUtc,
      lastOutUtc,
      bounds.breakStartUtc,
      bounds.breakEndUtc,
      shift.breakMinutes,
    );
    const grossMinutes = Math.floor((lastOutUtc.getTime() - firstInUtc.getTime()) / 60_000);
    workedMinutes = Math.max(0, grossMinutes - breakMinutes);
    regularMinutes = Math.min(workedMinutes, shift.standardWorkMinutes);

    if (shift.overtimeEnabled) {
      const otBasisMinutes =
        !isScheduledDay || isHoliday
          ? workedMinutes
          : Math.max(
              0,
              Math.floor((lastOutUtc.getTime() - bounds.scheduledEndUtc.getTime()) / 60_000),
            );
      if (otBasisMinutes >= schedule.overtimeMinMinutes) {
        overtimeMinutes = Math.min(otBasisMinutes, schedule.overtimeMaxDailyMinutes);
      }
    }
  }

  // 1. Holiday precedence
  if (isHoliday) {
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc,
      lastOutUtc,
      breakMinutes,
      workedMinutes,
      regularMinutes: shift.standardWorkMinutes,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: 'HOLIDAY',
      isScheduled: false,
      hasApprovedLeave,
      isHoliday: true,
      isBusinessTrip,
      isCorrected,
      notes: 'Public or organization holiday',
    };
  }

  // 2. Approved Business Trip precedence
  if (isBusinessTrip) {
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc,
      lastOutUtc,
      breakMinutes,
      workedMinutes: Math.max(workedMinutes, shift.standardWorkMinutes),
      regularMinutes: shift.standardWorkMinutes,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: 'BUSINESS_TRIP',
      isScheduled: true,
      hasApprovedLeave: false,
      isHoliday: false,
      isBusinessTrip: true,
      isCorrected: true,
      notes: 'Approved business trip',
    };
  }

  // 3. Approved Leave integration interface precedence (full-day vs partial AM/PM half-day)
  if (hasApprovedLeave && approvedLeave!.portion === 'FULL') {
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc,
      lastOutUtc,
      breakMinutes,
      workedMinutes,
      regularMinutes: shift.standardWorkMinutes,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: 'LEAVE',
      isScheduled: true,
      hasApprovedLeave: true,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: `${approvedLeave!.leaveTypeCode}: ${approvedLeave!.leaveTypeNameEn}`,
    };
  }

  if (hasApprovedLeave && (approvedLeave!.portion === 'AM' || approvedLeave!.portion === 'PM')) {
    const excusedMinutes = Math.floor(shift.standardWorkMinutes / 2);
    const midpointMs = Math.floor(
      (bounds.scheduledStartUtc.getTime() + bounds.scheduledEndUtc.getTime()) / 2,
    );
    const workHalfStartUtc =
      approvedLeave!.portion === 'AM'
        ? (bounds.breakEndUtc ?? new Date(midpointMs))
        : bounds.scheduledStartUtc;
    const workHalfEndUtc =
      approvedLeave!.portion === 'PM'
        ? (bounds.breakStartUtc ?? new Date(midpointMs))
        : bounds.scheduledEndUtc;

    if (!firstInUtc && !lastOutUtc) {
      const beforeWorkHalfCutoff =
        nowUtc.getTime() < workHalfStartUtc.getTime() + shift.graceLateMinutes * 60_000;
      return {
        scheduledStartUtc: bounds.scheduledStartUtc,
        scheduledEndUtc: bounds.scheduledEndUtc,
        evaluationCutoffUtc: bounds.evaluationCutoffUtc,
        firstInUtc: null,
        lastOutUtc: null,
        breakMinutes: 0,
        workedMinutes: 0,
        regularMinutes: excusedMinutes,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        rawPunchCount: windowPunches.length,
        dedupedPunchCount: dedupedRaw.length,
        status: beforeWorkHalfCutoff ? 'LEAVE' : 'ABSENT',
        isScheduled: true,
        hasApprovedLeave: true,
        isHoliday: false,
        isBusinessTrip: false,
        isCorrected,
        notes: `${approvedLeave!.leaveTypeCode} (${approvedLeave!.portion} leave approved)${beforeWorkHalfCutoff ? '' : ' — unexcused remaining half-day absent'}`,
      };
    }

    if (onlyExplicitCheckout || (!firstInUtc && lastOutUtc) || (firstInUtc && !lastOutUtc)) {
      const partialLate = firstInUtc
        ? Math.max(0, Math.floor((firstInUtc.getTime() - workHalfStartUtc.getTime()) / 60_000))
        : 0;
      const effLate = partialLate > shift.graceLateMinutes ? partialLate : 0;
      const missingCheckout =
        onlyExplicitCheckout ||
        (!firstInUtc && Boolean(lastOutUtc)) ||
        nowUtc.getTime() >= bounds.missingCheckoutCutoffUtc.getTime();
      return {
        scheduledStartUtc: bounds.scheduledStartUtc,
        scheduledEndUtc: bounds.scheduledEndUtc,
        evaluationCutoffUtc: bounds.evaluationCutoffUtc,
        firstInUtc,
        lastOutUtc,
        breakMinutes: 0,
        workedMinutes: 0,
        regularMinutes: excusedMinutes,
        lateMinutes: effLate,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        rawPunchCount: windowPunches.length,
        dedupedPunchCount: dedupedRaw.length,
        status: missingCheckout ? 'MISSING_PUNCH' : effLate > 0 ? 'LATE' : 'PRESENT',
        isScheduled: true,
        hasApprovedLeave: true,
        isHoliday: false,
        isBusinessTrip: false,
        isCorrected,
        notes: `${approvedLeave!.leaveTypeCode} (${approvedLeave!.portion} leave approved)`,
      };
    }

    const rawHalfLate = firstInUtc
      ? Math.floor((firstInUtc.getTime() - workHalfStartUtc.getTime()) / 60_000)
      : 0;
    const halfLateMinutes = rawHalfLate > shift.graceLateMinutes ? rawHalfLate : 0;
    const rawHalfEarly = lastOutUtc
      ? Math.floor((workHalfEndUtc.getTime() - lastOutUtc.getTime()) / 60_000)
      : 0;
    const halfEarlyMinutes = rawHalfEarly > shift.graceEarlyLeaveMinutes ? rawHalfEarly : 0;

    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc,
      lastOutUtc,
      breakMinutes,
      workedMinutes,
      regularMinutes: Math.min(shift.standardWorkMinutes, workedMinutes + excusedMinutes),
      lateMinutes: halfLateMinutes,
      earlyLeaveMinutes: halfEarlyMinutes,
      overtimeMinutes,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: halfLateMinutes > 0 ? 'LATE' : 'PRESENT',
      isScheduled: true,
      hasApprovedLeave: true,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: `${approvedLeave!.leaveTypeCode} (${approvedLeave!.portion} leave approved)`,
    };
  }

  // 4. Non-working day without leave/trip/holiday
  if (!isScheduledDay) {
    if (windowPunches.length === 0 && !isCorrected) {
      return {
        scheduledStartUtc: null,
        scheduledEndUtc: null,
        evaluationCutoffUtc: null,
        firstInUtc: null,
        lastOutUtc: null,
        breakMinutes: 0,
        workedMinutes: 0,
        regularMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        rawPunchCount: 0,
        dedupedPunchCount: 0,
        status: 'NOT_YET_DUE',
        isScheduled: false,
        hasApprovedLeave: false,
        isHoliday: false,
        isBusinessTrip: false,
        isCorrected: false,
        notes: 'Non-working day',
        skipPersistIfEmpty: true,
      };
    }
    return {
      scheduledStartUtc: null,
      scheduledEndUtc: null,
      evaluationCutoffUtc: null,
      firstInUtc,
      lastOutUtc,
      breakMinutes,
      workedMinutes,
      regularMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status:
        onlyExplicitCheckout ||
        (firstInUtc && !lastOutUtc && nowUtc >= bounds.missingCheckoutCutoffUtc)
          ? 'MISSING_PUNCH'
          : 'PRESENT',
      isScheduled: false,
      hasApprovedLeave: false,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: 'Worked on non-scheduled day',
    };
  }

  // 5. Scheduled working day with zero effective check-in/out
  if (!firstInUtc && !lastOutUtc) {
    const isBeforeCutoff = nowUtc.getTime() < bounds.evaluationCutoffUtc.getTime();
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc: null,
      lastOutUtc: null,
      breakMinutes: 0,
      workedMinutes: 0,
      regularMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: isBeforeCutoff ? 'NOT_YET_DUE' : 'ABSENT',
      isScheduled: true,
      hasApprovedLeave: false,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: isBeforeCutoff
        ? 'Pending evaluation cutoff'
        : 'No attendance punch after evaluation cutoff',
    };
  }

  // Compute lateness when firstIn exists
  if (firstInUtc) {
    const rawLate = Math.floor(
      (firstInUtc.getTime() - bounds.scheduledStartUtc.getTime()) / 60_000,
    );
    lateMinutes = rawLate > shift.graceLateMinutes ? rawLate : 0;
  }

  // 6. Missing Check-In or Missing Check-Out
  if (onlyExplicitCheckout || (!firstInUtc && lastOutUtc)) {
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc: null,
      lastOutUtc,
      breakMinutes: 0,
      workedMinutes: 0,
      regularMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: 'MISSING_PUNCH',
      isScheduled: true,
      hasApprovedLeave: false,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: 'Missing check-in record',
    };
  }

  if (firstInUtc && !lastOutUtc) {
    const missingCheckout = nowUtc.getTime() >= bounds.missingCheckoutCutoffUtc.getTime();
    return {
      scheduledStartUtc: bounds.scheduledStartUtc,
      scheduledEndUtc: bounds.scheduledEndUtc,
      evaluationCutoffUtc: bounds.evaluationCutoffUtc,
      firstInUtc,
      lastOutUtc: null,
      breakMinutes: 0,
      workedMinutes: 0,
      regularMinutes: 0,
      lateMinutes,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      rawPunchCount: windowPunches.length,
      dedupedPunchCount: dedupedRaw.length,
      status: missingCheckout ? 'MISSING_PUNCH' : lateMinutes > 0 ? 'LATE' : 'PRESENT',
      isScheduled: true,
      hasApprovedLeave: false,
      isHoliday: false,
      isBusinessTrip: false,
      isCorrected,
      notes: missingCheckout
        ? 'Missing check-out punch past cutoff'
        : 'Shift in progress (checked in)',
    };
  }

  // 7. Complete Check-In + Check-Out
  if (lastOutUtc) {
    const rawEarly = Math.floor((bounds.scheduledEndUtc.getTime() - lastOutUtc.getTime()) / 60_000);
    earlyLeaveMinutes = rawEarly > shift.graceEarlyLeaveMinutes ? rawEarly : 0;
  }

  return {
    scheduledStartUtc: bounds.scheduledStartUtc,
    scheduledEndUtc: bounds.scheduledEndUtc,
    evaluationCutoffUtc: bounds.evaluationCutoffUtc,
    firstInUtc,
    lastOutUtc,
    breakMinutes,
    workedMinutes,
    regularMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    overtimeMinutes,
    rawPunchCount: windowPunches.length,
    dedupedPunchCount: dedupedRaw.length,
    status: lateMinutes > 0 ? 'LATE' : 'PRESENT',
    isScheduled: true,
    hasApprovedLeave: false,
    isHoliday: false,
    isBusinessTrip: false,
    isCorrected,
    notes: isCorrected ? 'Processed with approved correction' : null,
  };
}

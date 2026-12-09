import { getTodayVientianeDateStr } from '@moffice/config';
import type {
  MasterDatePresetDto,
  MasterKpiFormulaDto,
  MasterPeriodComparisonDto,
} from '@moffice/types';

export interface ResolvedMasterPeriod {
  preset: MasterDatePresetDto;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  spanDays: number;
}

function parseIsoDateUtc(dateStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const dt = parseIsoDateUtc(dateStr);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateUtc(dt);
}

export function diffDaysInclusive(from: string, to: string): number {
  const a = parseIsoDateUtc(from).getTime();
  const b = parseIsoDateUtc(to).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

/**
 * Resolves global period presets and exact previous-period comparison windows in Asia/Vientiane.
 */
export function resolveMasterDateRange(params: {
  preset?: MasterDatePresetDto;
  from?: string;
  to?: string;
  todayLocal?: string;
}): ResolvedMasterPeriod {
  const todayLocal = params.todayLocal ?? getTodayVientianeDateStr();
  let preset: MasterDatePresetDto =
    params.preset ?? (params.from || params.to ? 'CUSTOM' : 'TODAY');

  let from = todayLocal;
  let to = todayLocal;
  let previousFrom = addDaysToDateStr(todayLocal, -1);
  let previousTo = addDaysToDateStr(todayLocal, -1);

  if (params.from || params.to) {
    from = params.from ?? params.to ?? todayLocal;
    to = params.to ?? params.from ?? todayLocal;
    if (to < from) {
      throw new Error('INVALID_DATE_RANGE');
    }
    if (!params.preset) {
      preset = 'CUSTOM';
    }
  }

  if (preset === 'TODAY') {
    from = todayLocal;
    to = todayLocal;
    previousFrom = addDaysToDateStr(todayLocal, -1);
    previousTo = previousFrom;
  } else if (preset === 'THIS_WEEK') {
    const dt = parseIsoDateUtc(todayLocal);
    const dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    from = addDaysToDateStr(todayLocal, mondayOffset);
    to = addDaysToDateStr(from, 6);
    previousFrom = addDaysToDateStr(from, -7);
    previousTo = addDaysToDateStr(to, -7);
  } else if (preset === 'THIS_MONTH') {
    const [y = 2026, m = 1] = todayLocal.split('-').map(Number);
    from = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
    const endDt = new Date(Date.UTC(y, m, 0));
    to = formatIsoDateUtc(endDt);

    const prevMonthEnd = new Date(Date.UTC(y, m - 1, 0));
    const prevMonthStart = new Date(
      Date.UTC(prevMonthEnd.getUTCFullYear(), prevMonthEnd.getUTCMonth(), 1),
    );
    previousFrom = formatIsoDateUtc(prevMonthStart);
    previousTo = formatIsoDateUtc(prevMonthEnd);
  } else if (preset === 'THIS_QUARTER') {
    const [y = 2026, m = 1] = todayLocal.split('-').map(Number);
    const qIndex = Math.floor((m - 1) / 3); // 0..3
    const qStartMonth = qIndex * 3 + 1;
    const qEndMonth = qStartMonth + 2;
    from = `${String(y).padStart(4, '0')}-${String(qStartMonth).padStart(2, '0')}-01`;
    to = formatIsoDateUtc(new Date(Date.UTC(y, qEndMonth, 0)));

    const prevQEnd = new Date(Date.UTC(y, qStartMonth - 1, 0));
    const prevQStartMonth = prevQEnd.getUTCMonth() - 2;
    const prevQStart = new Date(Date.UTC(prevQEnd.getUTCFullYear(), prevQStartMonth, 1));
    previousFrom = formatIsoDateUtc(prevQStart);
    previousTo = formatIsoDateUtc(prevQEnd);
  } else if (preset === 'THIS_YEAR') {
    const [y = 2026] = todayLocal.split('-').map(Number);
    from = `${y}-01-01`;
    to = `${y}-12-31`;
    previousFrom = `${y - 1}-01-01`;
    previousTo = `${y - 1}-12-31`;
  } else {
    // CUSTOM equal-span preceding window
    const span = diffDaysInclusive(from, to);
    previousTo = addDaysToDateStr(from, -1);
    previousFrom = addDaysToDateStr(previousTo, -(span - 1));
  }

  return {
    preset,
    from,
    to,
    previousFrom,
    previousTo,
    spanDays: diffDaysInclusive(from, to),
  };
}

/**
 * Documented Attendance Rate formula matching M03 AttendanceService:
 * Denominator = eligible scheduled employees (scheduled - notYetDue)
 * Numerator = onTime (PRESENT) + late (LATE) + approved business trips (BUSINESS_TRIP)
 * Returns 0 cleanly when denominator is 0 (never NaN / Infinity).
 */
export function computeAttendanceRateFormula(input: {
  scheduledCount: number;
  notYetDueCount: number;
  presentCount: number;
  lateCount: number;
  businessTripCount: number;
}): MasterKpiFormulaDto {
  const eligibleScheduled = Math.max(0, input.scheduledCount - input.notYetDueCount);
  const attended = Math.max(0, input.presentCount + input.lateCount + input.businessTripCount);
  const pct = eligibleScheduled > 0 ? Math.round((attended / eligibleScheduled) * 1000) / 10 : 0;

  return {
    key: 'attendance-rate',
    formulaCode: '(PRESENT + LATE + BUSINESS_TRIP) / max(0, SCHEDULED - NOT_YET_DUE) * 100',
    numerator: attended,
    denominator: eligibleScheduled,
    resultPercent: pct,
    resultValue: pct,
    zeroDenominatorFallback: 0,
  };
}

/**
 * Documented Task Completion Rate formula across the exact filtered task population:
 * Denominator = filtered total tasks (open + completed)
 * Numerator = filtered tasks in COMPLETED status category
 * Returns 0 cleanly when denominator is 0.
 */
export function computeTaskCompletionFormula(input: {
  completedTasks: number;
  totalTasks: number;
}): MasterKpiFormulaDto {
  const safeTotal = Math.max(0, input.totalTasks);
  const safeCompleted = Math.max(0, Math.min(safeTotal, input.completedTasks));
  const pct = safeTotal > 0 ? Math.round((safeCompleted / safeTotal) * 1000) / 10 : 0;

  return {
    key: 'task-completion-rate',
    formulaCode: 'FILTERED_COMPLETED_TASKS / FILTERED_TOTAL_TASKS * 100',
    numerator: safeCompleted,
    denominator: safeTotal,
    resultPercent: pct,
    resultValue: pct,
    zeroDenominatorFallback: 0,
  };
}

/**
 * Zero-denominator-safe period comparison helper.
 */
export function computePeriodComparison(
  currentValue: number | null,
  previousValue: number | null,
  previousPeriodFrom: string,
  previousPeriodTo: string,
): MasterPeriodComparisonDto {
  if (currentValue === null || previousValue === null) {
    return {
      currentValue,
      previousValue,
      deltaValue: null,
      deltaPercent: null,
      trend: 'flat',
      previousPeriodFrom,
      previousPeriodTo,
    };
  }

  const deltaValue = Number((currentValue - previousValue).toFixed(2));
  const deltaPercent =
    previousValue !== 0
      ? Math.round(((currentValue - previousValue) / Math.abs(previousValue)) * 1000) / 10
      : null;

  const trend: 'up' | 'down' | 'flat' = deltaValue > 0 ? 'up' : deltaValue < 0 ? 'down' : 'flat';

  return {
    currentValue,
    previousValue,
    deltaValue,
    deltaPercent,
    trend,
    previousPeriodFrom,
    previousPeriodTo,
  };
}

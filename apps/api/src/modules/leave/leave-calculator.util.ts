import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import type { LeavePortionDto } from '@moffice/types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function parseIsoDateToUtcMidnight(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: `Invalid ISO date string: ${dateStr}`,
    });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: `Invalid calendar date: ${dateStr}`,
    });
  }
  return d;
}

export function formatUtcDateAsIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function enumerateDateStrings(startDateLocal: string, endDateLocal: string): string[] {
  const start = parseIsoDateToUtcMidnight(startDateLocal);
  const end = parseIsoDateToUtcMidnight(endDateLocal);
  if (end.getTime() < start.getTime()) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'End date must be on or after start date.',
    });
  }
  const diffDays = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1;
  if (diffDays > 366) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Single leave request cannot span more than 366 calendar days.',
    });
  }
  const dates: string[] = [];
  for (let i = 0; i < diffDays; i++) {
    dates.push(formatUtcDateAsIso(new Date(start.getTime() + i * MS_PER_DAY)));
  }
  return dates;
}

export function isWeekendUtcMidnight(dateStr: string): boolean {
  const dow = parseIsoDateToUtcMidnight(dateStr).getUTCDay();
  return dow === 0 || dow === 6;
}

export interface LeaveDaysComputationResult {
  totalDays: number;
  workingDates: string[];
  portionByDate: Map<string, LeavePortionDto>;
}

export function calculateLeaveDays(params: {
  startDateLocal: string;
  endDateLocal: string;
  startPortion: LeavePortionDto;
  endPortion: LeavePortionDto;
  holidayDates: Set<string>;
  allowHalfDay: boolean;
  includeNonWorkingDays?: boolean;
}): LeaveDaysComputationResult {
  if (!params.allowHalfDay && (params.startPortion !== 'FULL' || params.endPortion !== 'FULL')) {
    throw new UnprocessableEntityException({
      code: 'HALF_DAY_NOT_ALLOWED',
      message: 'Half-day leave is not enabled for this leave type.',
    });
  }

  const allDates = enumerateDateStrings(params.startDateLocal, params.endDateLocal);
  const portionByDate = new Map<string, LeavePortionDto>();
  const workingDates: string[] = [];
  let totalDays = 0;

  for (const dateStr of allDates) {
    const isWorkingDay =
      Boolean(params.includeNonWorkingDays) ||
      (!isWeekendUtcMidnight(dateStr) && !params.holidayDates.has(dateStr));
    if (!isWorkingDay) continue;

    let portion: LeavePortionDto = 'FULL';
    if (allDates.length === 1) {
      if (params.startPortion !== 'FULL' && params.endPortion !== 'FULL') {
        if (params.startPortion !== params.endPortion) {
          throw new BadRequestException({
            code: 'VALIDATION_FAILED',
            message: 'Single-day leave portions must match AM/PM or both be FULL.',
          });
        }
        portion = params.startPortion;
      } else if (params.startPortion !== 'FULL') {
        portion = params.startPortion;
      } else if (params.endPortion !== 'FULL') {
        portion = params.endPortion;
      }
    } else if (dateStr === params.startDateLocal && params.startPortion !== 'FULL') {
      portion = params.startPortion;
    } else if (dateStr === params.endDateLocal && params.endPortion !== 'FULL') {
      portion = params.endPortion;
    }

    const weight = portion === 'FULL' ? 1 : 0.5;
    workingDates.push(dateStr);
    portionByDate.set(dateStr, portion);
    totalDays = Number((totalDays + weight).toFixed(2));
  }

  if (totalDays <= 0 || workingDates.length === 0) {
    throw new UnprocessableEntityException({
      code: 'NO_WORKING_DAYS_IN_RANGE',
      message: 'Selected date range contains zero working days (weekends/holidays excluded).',
    });
  }

  return { totalDays, workingDates, portionByDate };
}

export function portionsOverlap(a: LeavePortionDto, b: LeavePortionDto): boolean {
  if (a === 'FULL' || b === 'FULL') return true;
  return a === b;
}

export function doLeavePortionMapsOverlap(
  left: Map<string, LeavePortionDto>,
  right: Map<string, LeavePortionDto>,
): string | null {
  for (const [dateStr, leftPortion] of left.entries()) {
    const rightPortion = right.get(dateStr);
    if (rightPortion && portionsOverlap(leftPortion, rightPortion)) {
      return dateStr;
    }
  }
  return null;
}

export function computeAvailableBalanceDays(balance: {
  entitledDays: number;
  carriedOverDays: number;
  accruedDays: number;
  adjustedDays: number;
  expiredDays?: number;
  pendingDays: number;
  usedDays: number;
}): number {
  const value =
    balance.entitledDays +
    balance.carriedOverDays +
    balance.accruedDays +
    balance.adjustedDays -
    (balance.expiredDays ?? 0) -
    balance.pendingDays -
    balance.usedDays;
  return Number(value.toFixed(2));
}

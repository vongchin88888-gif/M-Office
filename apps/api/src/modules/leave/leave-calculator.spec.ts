import { describe, expect, it } from 'vitest';
import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import {
  calculateLeaveDays,
  computeAvailableBalanceDays,
  doLeavePortionMapsOverlap,
  portionsOverlap,
} from './leave-calculator.util';

describe('leave-calculator.util', () => {
  it('excludes weekends and public holidays across a multi-day range', () => {
    // 2026-12-04 (Fri) -> 2026-12-08 (Tue); Dec 5-6 Sat/Sun; Dec 7 holiday
    const res = calculateLeaveDays({
      startDateLocal: '2026-12-04',
      endDateLocal: '2026-12-08',
      startPortion: 'FULL',
      endPortion: 'FULL',
      holidayDates: new Set(['2026-12-07']),
      allowHalfDay: true,
    });
    expect(res.totalDays).toBe(2);
    expect(res.workingDates).toEqual(['2026-12-04', '2026-12-08']);
  });

  it('calculates single-day AM/PM half-days accurately', () => {
    const am = calculateLeaveDays({
      startDateLocal: '2026-12-09',
      endDateLocal: '2026-12-09',
      startPortion: 'AM',
      endPortion: 'AM',
      holidayDates: new Set(),
      allowHalfDay: true,
    });
    expect(am.totalDays).toBe(0.5);
    expect(am.portionByDate.get('2026-12-09')).toBe('AM');
  });

  it('calculates multi-day with PM start and AM end accurately', () => {
    // 2026-12-09 (Wed PM = 0.5) + 2026-12-10 (Thu FULL = 1) + 2026-12-11 (Fri AM = 0.5) = 2.0
    const res = calculateLeaveDays({
      startDateLocal: '2026-12-09',
      endDateLocal: '2026-12-11',
      startPortion: 'PM',
      endPortion: 'AM',
      holidayDates: new Set(),
      allowHalfDay: true,
    });
    expect(res.totalDays).toBe(2);
    expect(res.portionByDate.get('2026-12-09')).toBe('PM');
    expect(res.portionByDate.get('2026-12-10')).toBe('FULL');
    expect(res.portionByDate.get('2026-12-11')).toBe('AM');
  });

  it('rejects half-day when leave type forbids it', () => {
    expect(() =>
      calculateLeaveDays({
        startDateLocal: '2026-12-09',
        endDateLocal: '2026-12-09',
        startPortion: 'AM',
        endPortion: 'AM',
        holidayDates: new Set(),
        allowHalfDay: false,
      }),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects ranges with zero working days (weekend-only)', () => {
    // 2026-12-05 (Sat) -> 2026-12-06 (Sun)
    expect(() =>
      calculateLeaveDays({
        startDateLocal: '2026-12-05',
        endDateLocal: '2026-12-06',
        startPortion: 'FULL',
        endPortion: 'FULL',
        holidayDates: new Set(),
        allowHalfDay: true,
      }),
    ).toThrow(UnprocessableEntityException);
  });

  it('rejects inverted date ranges cleanly', () => {
    expect(() =>
      calculateLeaveDays({
        startDateLocal: '2026-12-10',
        endDateLocal: '2026-12-09',
        startPortion: 'FULL',
        endPortion: 'FULL',
        holidayDates: new Set(),
        allowHalfDay: true,
      }),
    ).toThrow(BadRequestException);
  });

  it('detects AM vs PM portion non-overlap and FULL overlap', () => {
    expect(portionsOverlap('AM', 'PM')).toBe(false);
    expect(portionsOverlap('AM', 'AM')).toBe(true);
    expect(portionsOverlap('FULL', 'PM')).toBe(true);

    const a = new Map([['2026-12-09', 'AM' as const]]);
    const b = new Map([['2026-12-09', 'PM' as const]]);
    const c = new Map([['2026-12-09', 'FULL' as const]]);
    expect(doLeavePortionMapsOverlap(a, b)).toBeNull();
    expect(doLeavePortionMapsOverlap(a, c)).toBe('2026-12-09');
  });

  it('computes net available balance accurately with decimal precision', () => {
    expect(
      computeAvailableBalanceDays({
        entitledDays: 15,
        carriedOverDays: 2,
        accruedDays: 0,
        adjustedDays: -1.5,
        pendingDays: 1.5,
        usedDays: 2,
      }),
    ).toBe(12);
  });

  it('subtracts expiredDays from available balance cleanly', () => {
    expect(
      computeAvailableBalanceDays({
        entitledDays: 15,
        carriedOverDays: 3,
        accruedDays: 0,
        adjustedDays: 0,
        expiredDays: 2,
        pendingDays: 1,
        usedDays: 4,
      }),
    ).toBe(11);
  });
});

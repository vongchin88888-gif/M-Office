import { describe, expect, it } from 'vitest';
import {
  computeRoomUtilizationRate,
  expandMeetingOccurrences,
  parseVientianeDateTimeToUtc,
  rangesOverlap,
  toVientianeDateString,
  toVientianeTimeString,
  validateRoomCapacity,
} from './meeting-schedule.util';

describe('M10 Meeting & Room Schedule Utilities', () => {
  it('converts Asia/Vientiane wall clock cleanly and enforces half-open room overlap rules', () => {
    const startA = parseVientianeDateTimeToUtc('2026-12-01', '09:00');
    const endA = parseVientianeDateTimeToUtc('2026-12-01', '10:30');
    expect(startA.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(toVientianeDateString(startA)).toBe('2026-12-01');
    expect(toVientianeTimeString(startA)).toBe('09:00');

    // Adjacent booking [10:30, 11:30] does NOT overlap [09:00, 10:30]
    const adjStart = parseVientianeDateTimeToUtc('2026-12-01', '10:30');
    const adjEnd = parseVientianeDateTimeToUtc('2026-12-01', '11:30');
    expect(rangesOverlap(startA, endA, adjStart, adjEnd)).toBe(false);

    // Partial & enclosing overlaps DO conflict
    expect(
      rangesOverlap(
        startA,
        endA,
        parseVientianeDateTimeToUtc('2026-12-01', '10:00'),
        parseVientianeDateTimeToUtc('2026-12-01', '11:00'),
      ),
    ).toBe(true);
    expect(
      rangesOverlap(
        startA,
        endA,
        parseVientianeDateTimeToUtc('2026-12-01', '08:30'),
        parseVientianeDateTimeToUtc('2026-12-01', '11:00'),
      ),
    ).toBe(true);
  });

  it('expands DAILY, WEEKLY, and month-clamped MONTHLY recurring occurrences cleanly', () => {
    const weekly = expandMeetingOccurrences({
      dateLocal: '2026-12-01',
      startTimeLocal: '14:00',
      endTimeLocal: '15:30',
      recurrenceRule: 'WEEKLY',
      recurrenceInterval: 1,
      recurrenceCount: 3,
    });
    expect(weekly.map((o) => o.occurrenceDateLocal)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
    ]);
    expect(weekly[2]?.startAtUtc.toISOString()).toBe('2026-12-15T07:00:00.000Z');

    // Jan 31 + 1 month clamps safely to Feb 28 in non-leap year 2027
    const monthly = expandMeetingOccurrences({
      dateLocal: '2027-01-31',
      startTimeLocal: '09:00',
      endTimeLocal: '10:00',
      recurrenceRule: 'MONTHLY',
      recurrenceInterval: 1,
      recurrenceEndDate: '2027-03-31',
    });
    expect(monthly.map((o) => o.occurrenceDateLocal)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
  });

  it('validates room capacity for in-person/hybrid vs virtual and computes utilization rate', () => {
    expect(
      validateRoomCapacity({
        meetingMode: 'IN_PERSON',
        roomCapacity: 6,
        expectedAttendees: 8,
        invitedCount: 4,
      }),
    ).toEqual({ valid: false, effectiveAttendees: 8 });

    expect(
      validateRoomCapacity({
        meetingMode: 'VIRTUAL',
        roomCapacity: 6,
        expectedAttendees: 20,
        invitedCount: 20,
      }),
    ).toEqual({ valid: true, effectiveAttendees: 20 });

    const pct = computeRoomUtilizationRate({
      bookings: [
        {
          startAtUtc: parseVientianeDateTimeToUtc('2026-12-01', '08:00'),
          endAtUtc: parseVientianeDateTimeToUtc('2026-12-01', '12:30'),
        },
      ],
      activeRoomCount: 1,
      fromDateLocal: '2026-12-01',
      toDateLocal: '2026-12-01',
      dailyWorkingHours: 9,
    });
    expect(pct).toBe(50);
  });
});

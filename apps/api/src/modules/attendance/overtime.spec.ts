import { describe, expect, it } from 'vitest';
import { createOvertimeRequestSchema, verifyOvertimeSchema } from '@moffice/validation';
import { doMinutesRangesOverlap, parseHhMmMinutes } from './overtime.service';

describe('Overtime Management helpers & validation', () => {
  it('parses HH:mm times accurately and detects overlapping vs adjacent intervals', () => {
    expect(parseHhMmMinutes('08:00')).toBe(480);
    expect(parseHhMmMinutes('17:30')).toBe(1050);
    expect(parseHhMmMinutes('20:15')).toBe(1215);

    // Adjacent windows [17:30, 19:30) and [19:30, 21:00) must NOT overlap
    expect(doMinutesRangesOverlap(1050, 1170, 1170, 1260)).toBe(false);
    // Overlapping windows [17:30, 19:30) and [19:00, 21:00) MUST overlap
    expect(doMinutesRangesOverlap(1050, 1170, 1140, 1260)).toBe(true);
  });

  it('rejects endTimeLocal <= startTimeLocal and accepts valid overtime payloads', () => {
    const inverted = createOvertimeRequestSchema.safeParse({
      overtimeDateLocal: '2026-12-15',
      startTimeLocal: '19:30',
      endTimeLocal: '17:30',
      category: 'WEEKDAY_AFTER_SHIFT',
      reasonLo: 'ຊ່ວຍວຽກປິດງົບ',
    });
    expect(inverted.success).toBe(false);

    const equal = createOvertimeRequestSchema.safeParse({
      overtimeDateLocal: '2026-12-15',
      startTimeLocal: '18:00',
      endTimeLocal: '18:00',
      reasonLo: 'ຊ່ວຍວຽກປິດງົບ',
    });
    expect(equal.success).toBe(false);

    const valid = createOvertimeRequestSchema.safeParse({
      overtimeDateLocal: '2026-12-15',
      startTimeLocal: '17:30',
      endTimeLocal: '19:30',
      category: 'WEEKDAY_AFTER_SHIFT',
      reasonLo: 'ຊ່ວຍວຽກປິດງົບ',
      submitNow: true,
    });
    expect(valid.success).toBe(true);

    const verifyValid = verifyOvertimeSchema.safeParse({
      actualVerifiedMinutes: 110,
      approvedPayableMinutes: 110,
    });
    expect(verifyValid.success).toBe(true);
  });
});

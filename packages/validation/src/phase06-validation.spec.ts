import { describe, expect, it } from 'vitest';
import {
  assignEmployeeShiftSchema,
  createAttendanceCorrectionSchema,
  createHolidaySchema,
  createShiftSchema,
  createWorkScheduleSchema,
  processAttendanceSchema,
} from './index';

describe('Phase 06 Attendance Zod Validation Schemas', () => {
  it('validates configurable work schedules, overnight shifts, and holiday calendars', () => {
    const sched = createWorkScheduleSchema.parse({
      code: 'SHIFT_OPS_24',
      nameLo: 'ຕາຕະລາງຜັດປ່ຽນ',
      nameEn: 'Operations Schedule',
      workingDays: [1, 2, 3, 4, 5, 6],
      evaluationCutoffLocal: '10:30',
      duplicateDebounceSeconds: 90,
      overtimeMinMinutes: 30,
      overtimeMaxDailyMinutes: 240,
    });
    expect(sched.workingDays).toEqual([1, 2, 3, 4, 5, 6]);

    const shift = createShiftSchema.parse({
      workScheduleId: '11111111-1111-4111-8111-111111111111',
      code: 'NIGHT_2200',
      nameLo: 'ກະກາງຄືນ',
      nameEn: 'Night Shift',
      startTimeLocal: '22:00',
      endTimeLocal: '06:00',
      isOvernight: true,
      breakStartLocal: '02:00',
      breakEndLocal: '02:30',
      breakMinutes: 30,
      graceLateMinutes: 10,
      standardWorkMinutes: 450,
    });
    expect(shift.isOvernight).toBe(true);

    const holiday = createHolidaySchema.parse({
      holidayDate: '2026-12-02',
      nameLo: 'ວັນຊາດ ສປປ ລາວ',
      nameEn: 'Lao National Day',
      scope: 'NATIONAL',
    });
    expect(holiday.scope).toBe('NATIONAL');
  });

  it('rejects reversed effective date ranges and validates attendance corrections', () => {
    expect(() =>
      assignEmployeeShiftSchema.parse({
        employeeId: '11111111-1111-4111-8111-111111111111',
        workScheduleId: '22222222-2222-4222-8222-222222222222',
        shiftId: '33333333-3333-4333-8333-333333333333',
        effectiveFrom: '2026-12-10',
        effectiveTo: '2026-12-01',
      }),
    ).toThrow();

    expect(() => processAttendanceSchema.parse({ from: '2026-12-10', to: '2026-12-01' })).toThrow();

    const cor = createAttendanceCorrectionSchema.parse({
      attendanceDate: '2026-11-26',
      correctionType: 'BUSINESS_TRIP',
      reason: 'Official field mission to Savannakhet branch',
      destination: 'Savannakhet',
    });
    expect(cor.correctionType).toBe('BUSINESS_TRIP');
  });
});

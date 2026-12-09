import { describe, expect, it } from 'vitest';
import {
  calculateDailyAttendance,
  deduplicatePunches,
  selectWindowPunchesForDate,
  vientianeLocalToUtc,
  type ScheduleRuleInput,
  type ShiftRuleInput,
} from './attendance-calculator';

const sampleSchedule: ScheduleRuleInput = {
  id: 'sched-1',
  workingDays: [1, 2, 3, 4, 5],
  evaluationCutoffLocal: '10:30',
  duplicateDebounceSeconds: 120,
  overtimeMinMinutes: 30,
  overtimeMaxDailyMinutes: 180,
};

const sampleDayShift: ShiftRuleInput = {
  id: 'shift-day',
  startTimeLocal: '08:00',
  endTimeLocal: '17:00',
  isOvernight: false,
  breakStartLocal: '12:00',
  breakEndLocal: '13:00',
  breakMinutes: 60,
  graceLateMinutes: 15,
  graceEarlyLeaveMinutes: 5,
  missingCheckoutCutoffMinutes: 240,
  standardWorkMinutes: 480,
  overtimeEnabled: true,
};

const sampleOvernightShift: ShiftRuleInput = {
  id: 'shift-night',
  startTimeLocal: '22:00',
  endTimeLocal: '06:00',
  isOvernight: true,
  breakStartLocal: '02:00',
  breakEndLocal: '02:30',
  breakMinutes: 30,
  graceLateMinutes: 10,
  graceEarlyLeaveMinutes: 0,
  missingCheckoutCutoffMinutes: 180,
  standardWorkMinutes: 450,
  overtimeEnabled: true,
};

describe('Attendance Calculator Engine (Phase 06)', () => {
  it('marks employee NOT_YET_DUE before evaluation cutoff and ABSENT after cutoff on scheduled day', () => {
    const workDateStr = '2026-11-26'; // Thursday
    const beforeCutoff = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '09:15'),
    });
    expect(beforeCutoff.status).toBe('NOT_YET_DUE');
    expect(beforeCutoff.isScheduled).toBe(true);

    const afterCutoff = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '10:35'),
    });
    expect(afterCutoff.status).toBe('ABSENT');
    expect(afterCutoff.workedMinutes).toBe(0);
  });

  it('respects configurable grace period, break deduction, and daily overtime cap', () => {
    const workDateStr = '2026-11-26';
    const withinGrace = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '08:14'), punchType: 'CHECK_IN' },
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '17:45'), punchType: 'CHECK_OUT' },
      ],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '22:00'),
    });
    expect(withinGrace.status).toBe('PRESENT');
    expect(withinGrace.lateMinutes).toBe(0);
    expect(withinGrace.breakMinutes).toBe(60);
    // 08:14 -> 17:45 = 9h31m (571m) - 60m break = 511m
    expect(withinGrace.workedMinutes).toBe(511);
    // 17:00 -> 17:45 = 45m >= 30m min OT threshold
    expect(withinGrace.overtimeMinutes).toBe(45);

    const lateArrival = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '08:25'), punchType: 'AUTO' },
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '21:30'), punchType: 'AUTO' },
      ],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '23:00'),
    });
    expect(lateArrival.status).toBe('LATE');
    expect(lateArrival.lateMinutes).toBe(25);
    // 17:00 -> 21:30 = 270m, capped at overtimeMaxDailyMinutes (180m)
    expect(lateArrival.overtimeMinutes).toBe(180);
  });

  it('deduplicates rapid duplicate biometric punches and detects missing checkout cleanly', () => {
    const workDateStr = '2026-11-26';
    const raw = [
      { punchTimeUtc: vientianeLocalToUtc(workDateStr, '07:59:00'), punchType: 'AUTO' as const },
      { punchTimeUtc: vientianeLocalToUtc(workDateStr, '07:59:45'), punchType: 'AUTO' as const },
    ];
    const deduped = deduplicatePunches(raw, 120);
    expect(deduped).toHaveLength(1);

    // Without checkout past cutoff -> MUST become MISSING_PUNCH (not 0m PRESENT!)
    const missingOut = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: raw,
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '21:30'),
    });
    expect(missingOut.status).toBe('MISSING_PUNCH');
    expect(missingOut.rawPunchCount).toBe(2);
    expect(missingOut.dedupedPunchCount).toBe(1);
    expect(missingOut.firstInUtc).toEqual(vientianeLocalToUtc(workDateStr, '07:59:00'));
    expect(missingOut.lastOutUtc).toBeNull();
  });

  it('handles national/department holidays and holiday overtime without false absence', () => {
    const workDateStr = '2026-12-02'; // National Holiday Wednesday
    const holidays = [
      {
        holidayDate: new Date('2026-12-02T00:00:00.000Z'),
        scope: 'NATIONAL' as const,
        departmentId: null,
        isPaid: true,
        isRecurring: false,
        isActive: true,
      },
    ];

    const idleHoliday = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays,
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '18:00'),
    });
    expect(idleHoliday.status).toBe('HOLIDAY');
    expect(idleHoliday.isHoliday).toBe(true);
    expect(idleHoliday.regularMinutes).toBe(480);

    const workedHoliday = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '09:00'), punchType: 'CHECK_IN' },
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '11:30'), punchType: 'CHECK_OUT' },
      ],
      holidays,
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '18:00'),
    });
    expect(workedHoliday.status).toBe('HOLIDAY');
    expect(workedHoliday.workedMinutes).toBe(150);
    expect(workedHoliday.overtimeMinutes).toBe(150);
  });

  it('handles overnight shifts cleanly across midnight in Asia/Vientiane without polluting next day', () => {
    const nightDate = '2026-11-26';
    const nextDate = '2026-11-27';
    const allPunches = [
      { punchTimeUtc: vientianeLocalToUtc(nightDate, '21:55'), punchType: 'CHECK_IN' as const },
      { punchTimeUtc: vientianeLocalToUtc(nextDate, '06:05'), punchType: 'CHECK_OUT' as const },
    ];

    const nightWindow = selectWindowPunchesForDate({
      workDateStr: nightDate,
      allEmployeePunches: allPunches,
      schedule: sampleSchedule,
      shift: sampleOvernightShift,
      prevDayWasOvernight: false,
    });
    expect(nightWindow).toHaveLength(2);

    const nightRes = calculateDailyAttendance({
      workDateStr: nightDate,
      employeeId: 'emp-night',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleOvernightShift,
      windowPunches: nightWindow,
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(nextDate, '10:00'),
    });
    expect(nightRes.status).toBe('PRESENT');
    expect(nightRes.lateMinutes).toBe(0);
    // 21:55 -> 06:05 = 8h10m (490m) - 30m break (02:00-02:30) = 460m
    expect(nightRes.workedMinutes).toBe(460);
    expect(nightRes.breakMinutes).toBe(30);

    // Morning 06:05 checkout on 2026-11-27 must NOT be misclassified as 2026-11-27 shift check-in
    const nextDayWindow = selectWindowPunchesForDate({
      workDateStr: nextDate,
      allEmployeePunches: allPunches,
      schedule: sampleSchedule,
      shift: sampleOvernightShift,
      prevDayWasOvernight: true,
      prevShift: sampleOvernightShift,
    });
    // Wait: nightWindow for 2026-11-27 starts at 22:00 - 4h = 18:00 Nov 27
    expect(nextDayWindow).toHaveLength(0);

    // Even if switched back to day shift on 2026-11-27, prior overnight 06:05 punch is excluded
    const dayAfterNightWindow = selectWindowPunchesForDate({
      workDateStr: nextDate,
      allEmployeePunches: allPunches,
      schedule: sampleSchedule,
      shift: sampleDayShift,
      prevDayWasOvernight: true,
      prevShift: sampleOvernightShift,
    });
    expect(dayAfterNightWindow).toHaveLength(0);
  });

  it('supports Approved Leave integration, Business Trips, and Approved Punch Corrections', () => {
    const workDateStr = '2026-11-26';
    const leaveRes = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: {
        employeeId: 'emp-1',
        leaveDate: workDateStr,
        leaveTypeCode: 'ANNUAL',
        leaveTypeNameLo: 'ພັກປະຈຳປີ',
        leaveTypeNameEn: 'Annual Leave',
        portion: 'FULL',
        sourceReferenceId: 'LV-001',
      },
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '18:00'),
    });
    expect(leaveRes.status).toBe('LEAVE');
    expect(leaveRes.hasApprovedLeave).toBe(true);

    const tripRes = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [
        {
          correctionType: 'BUSINESS_TRIP',
          requestedCheckInUtc: null,
          requestedCheckOutUtc: null,
        },
      ],
      nowUtc: vientianeLocalToUtc(workDateStr, '18:00'),
    });
    expect(tripRes.status).toBe('BUSINESS_TRIP');
    expect(tripRes.isBusinessTrip).toBe(true);
    expect(tripRes.workedMinutes).toBe(480);

    // Approved MISSING_CHECK_OUT resolves missing punch cleanly into PRESENT
    const correctedCheckout = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '08:05'), punchType: 'CHECK_IN' },
      ],
      holidays: [],
      approvedLeave: null,
      approvedCorrections: [
        {
          correctionType: 'MISSING_CHECK_OUT',
          requestedCheckInUtc: null,
          requestedCheckOutUtc: vientianeLocalToUtc(workDateStr, '17:05'),
        },
      ],
      nowUtc: vientianeLocalToUtc(workDateStr, '22:00'),
    });
    expect(correctedCheckout.status).toBe('PRESENT');
    expect(correctedCheckout.isCorrected).toBe(true);
    expect(correctedCheckout.workedMinutes).toBe(480);
  });

  it('evaluates AM partial-day approved leave without marking morning absence and computes PM punches cleanly', () => {
    const workDateStr = '2026-11-26';
    // Only worked afternoon (13:05 - 17:00) on approved AM leave -> PRESENT, lateMinutes = 0 (within grace from 13:00)
    const amLeaveWithPmWork = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '13:05'), punchType: 'CHECK_IN' },
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '17:00'), punchType: 'CHECK_OUT' },
      ],
      holidays: [],
      approvedLeave: {
        employeeId: 'emp-1',
        leaveDate: workDateStr,
        leaveTypeCode: 'ANNUAL',
        leaveTypeNameLo: 'ລາພັກປະຈຳປີ',
        leaveTypeNameEn: 'Annual Leave',
        portion: 'AM',
        sourceReferenceId: 'lr-am-1',
      },
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '22:00'),
    });
    expect(amLeaveWithPmWork.hasApprovedLeave).toBe(true);
    expect(amLeaveWithPmWork.status).toBe('PRESENT');
    expect(amLeaveWithPmWork.lateMinutes).toBe(0);
    expect(amLeaveWithPmWork.workedMinutes).toBe(235);

    // During approved AM leave period (at 10:35 past regular 10:30 cutoff) -> remains LEAVE, NOT ABSENT
    const amLeaveAtMorningCutoff = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: {
        employeeId: 'emp-1',
        leaveDate: workDateStr,
        leaveTypeCode: 'ANNUAL',
        leaveTypeNameLo: 'ລາພັກປະຈຳປີ',
        leaveTypeNameEn: 'Annual Leave',
        portion: 'AM',
        sourceReferenceId: 'lr-am-2',
      },
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '10:35'),
    });
    expect(amLeaveAtMorningCutoff.status).toBe('LEAVE');
    expect(amLeaveAtMorningCutoff.hasApprovedLeave).toBe(true);
    expect(amLeaveAtMorningCutoff.regularMinutes).toBe(240);

    // Past afternoon shift end (22:00) with zero PM punches -> missed unexcused PM half-day
    const amLeaveMissedPm = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [],
      holidays: [],
      approvedLeave: {
        employeeId: 'emp-1',
        leaveDate: workDateStr,
        leaveTypeCode: 'ANNUAL',
        leaveTypeNameLo: 'ລາພັກປະຈຳປີ',
        leaveTypeNameEn: 'Annual Leave',
        portion: 'AM',
        sourceReferenceId: 'lr-am-2',
      },
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '22:00'),
    });
    expect(amLeaveMissedPm.status).toBe('ABSENT');
    expect(amLeaveMissedPm.regularMinutes).toBe(240);
  });

  it('evaluates PM partial-day approved leave strictly for morning shift punches', () => {
    const workDateStr = '2026-11-26';
    // Worked morning 08:20 - 12:00 on PM leave -> LATE by 20m, earlyLeaveMinutes = 0
    const pmLeaveMorningLate = calculateDailyAttendance({
      workDateStr,
      employeeId: 'emp-1',
      employeeDepartmentId: 'dept-1',
      schedule: sampleSchedule,
      shift: sampleDayShift,
      windowPunches: [
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '08:20'), punchType: 'CHECK_IN' },
        { punchTimeUtc: vientianeLocalToUtc(workDateStr, '12:00'), punchType: 'CHECK_OUT' },
      ],
      holidays: [],
      approvedLeave: {
        employeeId: 'emp-1',
        leaveDate: workDateStr,
        leaveTypeCode: 'ANNUAL',
        leaveTypeNameLo: 'ລາພັກປະຈຳປີ',
        leaveTypeNameEn: 'Annual Leave',
        portion: 'PM',
        sourceReferenceId: 'lr-pm-1',
      },
      approvedCorrections: [],
      nowUtc: vientianeLocalToUtc(workDateStr, '22:00'),
    });
    expect(pmLeaveMorningLate.hasApprovedLeave).toBe(true);
    expect(pmLeaveMorningLate.status).toBe('LATE');
    expect(pmLeaveMorningLate.lateMinutes).toBe(20);
    expect(pmLeaveMorningLate.earlyLeaveMinutes).toBe(0);
  });
});

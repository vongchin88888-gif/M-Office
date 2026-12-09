import { describe, expect, it } from 'vitest';
import {
  computeAttendanceRateFormula,
  computePeriodComparison,
  computeTaskCompletionFormula,
  resolveMasterDateRange,
} from './master-kpi.util';

describe('Phase 17 Master Dashboard KPI formulas & period resolution', () => {
  it('resolves all 6 global period presets and exact previous comparison windows in Asia/Vientiane', () => {
    const today = resolveMasterDateRange({ preset: 'TODAY', todayLocal: '2026-11-26' });
    expect(today.from).toBe('2026-11-26');
    expect(today.to).toBe('2026-11-26');
    expect(today.previousFrom).toBe('2026-11-25');
    expect(today.previousTo).toBe('2026-11-25');

    // 2026-11-26 is a Thursday (Mon=2026-11-23 .. Sun=2026-11-29)
    const week = resolveMasterDateRange({ preset: 'THIS_WEEK', todayLocal: '2026-11-26' });
    expect(week.from).toBe('2026-11-23');
    expect(week.to).toBe('2026-11-29');
    expect(week.previousFrom).toBe('2026-11-16');
    expect(week.previousTo).toBe('2026-11-22');

    const month = resolveMasterDateRange({ preset: 'THIS_MONTH', todayLocal: '2026-11-26' });
    expect(month.from).toBe('2026-11-01');
    expect(month.to).toBe('2026-11-30');
    expect(month.previousFrom).toBe('2026-10-01');
    expect(month.previousTo).toBe('2026-10-31');

    const quarter = resolveMasterDateRange({ preset: 'THIS_QUARTER', todayLocal: '2026-11-26' });
    expect(quarter.from).toBe('2026-10-01');
    expect(quarter.to).toBe('2026-12-31');
    expect(quarter.previousFrom).toBe('2026-07-01');
    expect(quarter.previousTo).toBe('2026-09-30');

    const year = resolveMasterDateRange({ preset: 'THIS_YEAR', todayLocal: '2026-02-15' });
    expect(year.from).toBe('2026-01-01');
    expect(year.to).toBe('2026-12-31');
    expect(year.previousFrom).toBe('2025-01-01');
    expect(year.previousTo).toBe('2025-12-31');

    const custom = resolveMasterDateRange({
      preset: 'CUSTOM',
      from: '2026-11-10',
      to: '2026-11-14',
    });
    expect(custom.spanDays).toBe(5);
    expect(custom.previousFrom).toBe('2026-11-05');
    expect(custom.previousTo).toBe('2026-11-09');
  });

  it('throws on inverted custom date ranges', () => {
    expect(() =>
      resolveMasterDateRange({ preset: 'CUSTOM', from: '2026-11-20', to: '2026-11-10' }),
    ).toThrow('INVALID_DATE_RANGE');
  });

  it('computes documented attendance rate and task completion rate with zero-denominator safety', () => {
    // 10 scheduled, 2 not yet due => 8 eligible; 5 present + 1 late + 1 trip = 7 attended => 87.5%
    const att = computeAttendanceRateFormula({
      scheduledCount: 10,
      notYetDueCount: 2,
      presentCount: 5,
      lateCount: 1,
      businessTripCount: 1,
    });
    expect(att.denominator).toBe(8);
    expect(att.numerator).toBe(7);
    expect(att.resultPercent).toBe(87.5);

    const zeroAtt = computeAttendanceRateFormula({
      scheduledCount: 3,
      notYetDueCount: 3,
      presentCount: 0,
      lateCount: 0,
      businessTripCount: 0,
    });
    expect(zeroAtt.denominator).toBe(0);
    expect(zeroAtt.resultPercent).toBe(0);
    expect(Number.isFinite(zeroAtt.resultPercent!)).toBe(true);

    const task = computeTaskCompletionFormula({ completedTasks: 3, totalTasks: 8 });
    expect(task.resultPercent).toBe(37.5);

    const zeroTask = computeTaskCompletionFormula({ completedTasks: 0, totalTasks: 0 });
    expect(zeroTask.resultPercent).toBe(0);
  });

  it('computes period comparisons cleanly including zero previous period baseline', () => {
    const up = computePeriodComparison(90, 80, '2026-11-24', '2026-11-24');
    expect(up.deltaValue).toBe(10);
    expect(up.deltaPercent).toBe(12.5);
    expect(up.trend).toBe('up');

    const zeroBase = computePeriodComparison(5, 0, '2026-11-24', '2026-11-24');
    expect(zeroBase.deltaValue).toBe(5);
    expect(zeroBase.deltaPercent).toBeNull();
    expect(zeroBase.trend).toBe('up');

    const unavail = computePeriodComparison(null, null, '2026-11-24', '2026-11-24');
    expect(unavail.deltaValue).toBeNull();
    expect(unavail.trend).toBe('flat');
  });
});

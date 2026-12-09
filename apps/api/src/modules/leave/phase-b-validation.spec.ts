import { describe, expect, it } from 'vitest';
import {
  adjustLeaveBalanceSchema,
  createKpiCycleSchema,
  createKpiEvaluationSchema,
  createLeaveRequestSchema,
  submitKpiManagerReviewSchema,
} from '@moffice/validation';

describe('Phase B Zod Validation Schemas', () => {
  const uuid1 = '11111111-1111-4111-8111-111111111111';
  const uuid2 = '22222222-2222-4222-8222-222222222222';

  it('validates leave request date ordering and half-day portion rules', () => {
    const valid = createLeaveRequestSchema.safeParse({
      leaveTypeId: uuid1,
      startDateLocal: '2026-12-10',
      endDateLocal: '2026-12-10',
      startPortion: 'AM',
      endPortion: 'AM',
      reasonLo: 'ລາພັກເຄິ່ງມື້ເຊົ້າ',
    });
    expect(valid.success).toBe(true);

    const inverted = createLeaveRequestSchema.safeParse({
      leaveTypeId: uuid1,
      startDateLocal: '2026-12-12',
      endDateLocal: '2026-12-10',
      reasonLo: 'Inverted range',
    });
    expect(inverted.success).toBe(false);

    const mismatchHalf = createLeaveRequestSchema.safeParse({
      leaveTypeId: uuid1,
      startDateLocal: '2026-12-10',
      endDateLocal: '2026-12-10',
      startPortion: 'AM',
      endPortion: 'PM',
      reasonLo: 'Same day mismatch',
    });
    expect(mismatchHalf.success).toBe(false);
  });

  it('forbids zero delta adjustments in adjustLeaveBalanceSchema', () => {
    expect(
      adjustLeaveBalanceSchema.safeParse({
        employeeId: uuid1,
        leaveTypeId: uuid2,
        year: 2026,
        deltaDays: 0,
        reason: 'Invalid zero delta',
      }).success,
    ).toBe(false);

    expect(
      adjustLeaveBalanceSchema.safeParse({
        employeeId: uuid1,
        leaveTypeId: uuid2,
        year: 2026,
        deltaDays: 2.5,
        reason: 'Carryover policy credit',
      }).success,
    ).toBe(true);
  });

  it('validates KPI cycle date bounds and weight sum limits <= 100%', () => {
    expect(
      createKpiCycleSchema.safeParse({
        cycleCode: 'KPI-2026-Q4',
        year: 2026,
        nameLo: 'Q4',
        nameEn: 'Q4',
        startDateLocal: '2026-12-31',
        endDateLocal: '2026-10-01',
      }).success,
    ).toBe(false);

    const overWeight = createKpiEvaluationSchema.safeParse({
      cycleId: uuid1,
      employeeId: uuid2,
      items: [
        {
          titleLo: 'M1',
          titleEn: 'M1',
          category: 'OPERATIONAL',
          weightPct: 60,
          targetValue: 100,
          unitLabel: '%',
        },
        {
          titleLo: 'M2',
          titleEn: 'M2',
          category: 'COMPLIANCE',
          weightPct: 50,
          targetValue: 100,
          unitLabel: '%',
        },
      ],
    });
    expect(overWeight.success).toBe(false);
  });

  it('rejects out-of-range manager KPI scores (>100 or <0)', () => {
    expect(
      submitKpiManagerReviewSchema.safeParse({
        items: [{ id: uuid1, managerScore: 105 }],
      }).success,
    ).toBe(false);

    expect(
      submitKpiManagerReviewSchema.safeParse({
        items: [{ id: uuid1, managerScore: -1 }],
      }).success,
    ).toBe(false);
  });
});

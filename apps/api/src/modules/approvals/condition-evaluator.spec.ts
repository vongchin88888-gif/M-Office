import { describe, expect, it } from 'vitest';
import { evaluateWorkflowCondition } from './condition-evaluator';

describe('evaluateWorkflowCondition', () => {
  it('activates steps with no condition and evaluates EQ / IN / numeric thresholds accurately', () => {
    expect(evaluateWorkflowCondition(null, { totalDays: 1 })).toBe(true);
    expect(
      evaluateWorkflowCondition({ field: 'totalDays', op: 'GTE', value: 3 }, { totalDays: 5 }),
    ).toBe(true);
    expect(
      evaluateWorkflowCondition({ field: 'totalDays', op: 'GTE', value: 3 }, { totalDays: 2 }),
    ).toBe(false);
    expect(
      evaluateWorkflowCondition(
        { field: 'confidentiality', op: 'IN', value: ['CONFIDENTIAL', 'SECRET'] },
        { confidentiality: 'SECRET' },
      ),
    ).toBe(true);
    expect(
      evaluateWorkflowCondition(
        { field: 'confidentiality', op: 'IN', value: ['CONFIDENTIAL', 'SECRET'] },
        { confidentiality: 'INTERNAL' },
      ),
    ).toBe(false);
    expect(
      evaluateWorkflowCondition(
        { field: 'meta.requiresExecutive', op: 'EQ', value: true },
        { meta: { requiresExecutive: true } },
      ),
    ).toBe(true);
    expect(
      evaluateWorkflowCondition({ field: 'destination', op: 'EXISTS' }, { destination: 'Pakse' }),
    ).toBe(true);
    expect(
      evaluateWorkflowCondition({ field: 'destination', op: 'EXISTS' }, { destination: '' }),
    ).toBe(false);
  });
});

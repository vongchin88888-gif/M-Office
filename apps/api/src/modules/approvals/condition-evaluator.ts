import type { WorkflowStepConditionDto } from '@moffice/types';

function readFieldValue(context: Record<string, unknown>, fieldPath: string): unknown {
  const parts = fieldPath.split('.');
  let current: unknown = context;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Evaluates a declarative conditional step rule against workflow instance contextJson.
 * Missing/null condition always returns true (step is active).
 */
export function evaluateWorkflowCondition(condition: unknown, rawContext: unknown): boolean {
  if (!condition || typeof condition !== 'object') return true;
  const parsed = condition as Partial<WorkflowStepConditionDto>;
  if (!parsed.field || !parsed.op) return true;

  const context =
    rawContext && typeof rawContext === 'object' ? (rawContext as Record<string, unknown>) : {};
  const actual = readFieldValue(context, parsed.field);
  const expected = parsed.value;

  switch (parsed.op) {
    case 'EXISTS':
      return actual !== undefined && actual !== null && actual !== '';
    case 'EQ':
      return actual === expected;
    case 'NEQ':
      return actual !== expected;
    case 'GT':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'GTE':
      return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'LT':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'LTE':
      return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'IN':
      return Array.isArray(expected) && expected.includes(actual as never);
    default:
      return true;
  }
}

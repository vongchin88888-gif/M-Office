import type { TaskRecurrenceRuleDto } from '@moffice/types';

const VIENTIANE_OFFSET_MS = 7 * 60 * 60 * 1000;

export function toVientianeDateString(date: Date): string {
  const shifted = new Date(date.getTime() + VIENTIANE_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function vientianeDateEndToUtc(dateStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y, m - 1, d, 23 - 7, 59, 59, 999));
}

export function vientianeDateStartToUtc(dateStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map((n) => Number(n));
  return new Date(Date.UTC(y, m - 1, d, -7, 0, 0, 0));
}

/**
 * Checks whether adding dependency edge (newTaskId -> newDependsOnTaskId) introduces a cycle.
 * Returns true if newTaskId === newDependsOnTaskId or if newTaskId is reachable from newDependsOnTaskId.
 */
export function hasDependencyCycle(
  existingEdges: ReadonlyArray<{ taskId: string; dependsOnTaskId: string }>,
  newTaskId: string,
  newDependsOnTaskId: string,
): boolean {
  if (newTaskId === newDependsOnTaskId) {
    return true;
  }

  const adj = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adj.get(edge.taskId) ?? [];
    list.push(edge.dependsOnTaskId);
    adj.set(edge.taskId, list);
  }

  const visited = new Set<string>();
  const stack = [newDependsOnTaskId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === newTaskId) {
      return true;
    }
    if (visited.has(current)) continue;
    visited.add(current);
    const nextNodes = adj.get(current) ?? [];
    for (const next of nextNodes) {
      if (!visited.has(next)) {
        stack.push(next);
      }
    }
  }

  return false;
}

export function computeNextRecurrenceDueUtc(params: {
  currentDueUtc: Date | null;
  fallbackStartUtc: Date;
  rule: TaskRecurrenceRuleDto;
  interval: number;
  recurrenceEndDate: Date | null;
}): Date | null {
  if (params.rule === 'NONE') return null;

  const interval = Math.max(1, params.interval || 1);
  const anchor = params.currentDueUtc ?? params.fallbackStartUtc;
  const shifted = new Date(anchor.getTime() + VIENTIANE_OFFSET_MS);

  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();

  let nextShifted: Date;
  if (params.rule === 'DAILY') {
    nextShifted = new Date(Date.UTC(year, month, day + interval, hour, minute, second));
  } else if (params.rule === 'WEEKLY') {
    nextShifted = new Date(Date.UTC(year, month, day + interval * 7, hour, minute, second));
  } else {
    // MONTHLY: preserve wall-clock day or clamp to last day of target month
    const targetMonthIndex = month + interval;
    const targetYear = year + Math.floor(targetMonthIndex / 12);
    const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
    const daysInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(day, daysInTargetMonth);
    nextShifted = new Date(Date.UTC(targetYear, normalizedMonth, clampedDay, hour, minute, second));
  }

  const nextUtc = new Date(nextShifted.getTime() - VIENTIANE_OFFSET_MS);
  if (params.recurrenceEndDate) {
    const endStr = params.recurrenceEndDate.toISOString().slice(0, 10);
    const endCutoff = vientianeDateEndToUtc(endStr);
    if (nextUtc.getTime() > endCutoff.getTime()) {
      return null;
    }
  }
  return nextUtc;
}

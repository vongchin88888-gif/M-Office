import { describe, expect, it } from 'vitest';
import { computeNextRecurrenceDueUtc, hasDependencyCycle } from './task-graph.util';

describe('M06 Task Graph & Recurrence Pure Utilities', () => {
  it('detects direct self-loops, multi-hop dependency cycles, and allows acyclic DAG paths', () => {
    const edges = [
      { taskId: 'B', dependsOnTaskId: 'A' },
      { taskId: 'C', dependsOnTaskId: 'B' },
      { taskId: 'D', dependsOnTaskId: 'B' },
    ];

    // Self cycle: A -> A
    expect(hasDependencyCycle(edges, 'A', 'A')).toBe(true);

    // Transitive cycle: A depending on C completes A -> C -> B -> A
    expect(hasDependencyCycle(edges, 'A', 'C')).toBe(true);

    // Valid acyclic diamond edge: D depending on C (D -> C -> B -> A)
    expect(hasDependencyCycle(edges, 'D', 'C')).toBe(false);
  });

  it('computes DAILY, WEEKLY, and MONTHLY recurrence timestamps in Asia/Vientiane with month clamping and end-date cutoff', () => {
    // 2026-01-31 09:00 Asia/Vientiane = 2026-01-31 02:00Z
    const jan31Utc = new Date('2026-01-31T02:00:00.000Z');

    const dailyNext = computeNextRecurrenceDueUtc({
      currentDueUtc: jan31Utc,
      fallbackStartUtc: jan31Utc,
      rule: 'DAILY',
      interval: 2,
      recurrenceEndDate: null,
    });
    expect(dailyNext?.toISOString()).toBe('2026-02-02T02:00:00.000Z');

    const weeklyNext = computeNextRecurrenceDueUtc({
      currentDueUtc: jan31Utc,
      fallbackStartUtc: jan31Utc,
      rule: 'WEEKLY',
      interval: 1,
      recurrenceEndDate: null,
    });
    expect(weeklyNext?.toISOString()).toBe('2026-02-07T02:00:00.000Z');

    // Monthly from Jan 31 clamps cleanly to Feb 28 (non-leap year 2026), keeping 09:00 ICT (02:00Z)
    const monthlyNext = computeNextRecurrenceDueUtc({
      currentDueUtc: jan31Utc,
      fallbackStartUtc: jan31Utc,
      rule: 'MONTHLY',
      interval: 1,
      recurrenceEndDate: null,
    });
    expect(monthlyNext?.toISOString()).toBe('2026-02-28T02:00:00.000Z');

    // Past end date returns null
    const stopped = computeNextRecurrenceDueUtc({
      currentDueUtc: jan31Utc,
      fallbackStartUtc: jan31Utc,
      rule: 'MONTHLY',
      interval: 1,
      recurrenceEndDate: new Date('2026-02-15T00:00:00.000Z'),
    });
    expect(stopped).toBeNull();
  });
});

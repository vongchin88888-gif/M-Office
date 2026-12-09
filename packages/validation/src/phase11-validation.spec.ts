import { describe, expect, it } from 'vitest';
import {
  addTaskDependencySchema,
  createProjectSchema,
  createTaskSchema,
  createTaskStatusSchema,
  taskDashboardQuerySchema,
} from './index';

describe('Phase 11 M06 Task & Project Zod Validation', () => {
  it('accepts valid project, task, status, dependency, and dashboard filter payloads', () => {
    const project = createProjectSchema.parse({
      nameLo: 'ໂຄງການຍົກລະດັບລະບົບ',
      nameEn: 'Digital Upgrade Project',
      departmentId: '11111111-1111-4111-8111-111111111111',
      startDate: '2026-11-26',
      isRestricted: true,
    });
    expect(project.status).toBe('ACTIVE');

    const task = createTaskSchema.parse({
      titleLo: 'ກວດກາຂໍ້ມູນ',
      titleEn: 'Audit dataset',
      departmentId: '11111111-1111-4111-8111-111111111111',
      priority: 'HIGH',
      recurrenceRule: 'WEEKLY',
      recurrenceInterval: 2,
      subtasks: [{ titleLo: 'ຂັ້ນ 1', titleEn: 'Step 1' }],
    });
    expect(task.priority).toBe('HIGH');

    const status = createTaskStatusSchema.parse({
      code: 'QA_REVIEW',
      nameLo: 'ກວດສອບຄຸນນະພາບ',
      nameEn: 'QA Review',
      category: 'IN_REVIEW',
      colorHex: '#0EA5E9',
    });
    expect(status.category).toBe('IN_REVIEW');

    const query = taskDashboardQuerySchema.parse({
      scopeView: 'MY',
      overdueOnly: 'true',
      page: '2',
    });
    expect(query.overdueOnly).toBe(true);
    expect(query.page).toBe(2);
  });

  it('rejects malformed colors, out-of-range progress/intervals, and invalid dependency UUIDs', () => {
    expect(
      createTaskSchema.safeParse({
        titleLo: 'ວຽກ',
        titleEn: 'Task',
        progressPct: 120,
        recurrenceInterval: 0,
      }).success,
    ).toBe(false);

    expect(
      createTaskStatusSchema.safeParse({
        code: 'BAD_COLOR',
        nameLo: 'ສະຖານະ',
        nameEn: 'Status',
        category: 'TODO',
        colorHex: 'blue',
      }).success,
    ).toBe(false);

    expect(
      addTaskDependencySchema.safeParse({
        dependsOnTaskId: 'not-a-uuid',
        dependencyType: 'FINISH_TO_START',
      }).success,
    ).toBe(false);
  });
});

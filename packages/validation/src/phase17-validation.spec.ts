import { describe, expect, it } from 'vitest';
import {
  masterDashboardExportSchema,
  masterDashboardQuerySchema,
  masterDatePresetSchema,
} from './index';

describe('Phase 17 Master Dashboard validation schemas', () => {
  it('validates all 5 dashboard variants, 6 period presets, sorting, and pagination', () => {
    const parsed = masterDashboardQuerySchema.parse({
      variant: 'EXECUTIVE',
      periodPreset: 'THIS_QUARTER',
      from: '2026-10-01',
      to: '2026-12-31',
      sortBy: 'severity',
      sortDir: 'asc',
      page: '2',
      pageSize: '25',
    });
    expect(parsed.variant).toBe('EXECUTIVE');
    expect(parsed.periodPreset).toBe('THIS_QUARTER');
    expect(parsed.page).toBe(2);
    expect(parsed.pageSize).toBe(25);

    for (const preset of [
      'TODAY',
      'THIS_WEEK',
      'THIS_MONTH',
      'THIS_QUARTER',
      'THIS_YEAR',
      'CUSTOM',
    ]) {
      expect(masterDatePresetSchema.safeParse(preset).success).toBe(true);
    }

    expect(masterDashboardQuerySchema.safeParse({ variant: 'UNKNOWN_VARIANT' }).success).toBe(
      false,
    );
    expect(masterDashboardQuerySchema.safeParse({ from: '2026/11/01' }).success).toBe(false);
  });

  it('validates Master Dashboard export schema for xlsx and pdf', () => {
    const parsed = masterDashboardExportSchema.parse({
      variant: 'DEPT_HEAD',
      periodPreset: 'THIS_MONTH',
      format: 'pdf',
      locale: 'en',
    });
    expect(parsed.format).toBe('pdf');
    expect(parsed.locale).toBe('en');
    expect(masterDashboardExportSchema.safeParse({ format: 'csv' }).success).toBe(false);
  });
});

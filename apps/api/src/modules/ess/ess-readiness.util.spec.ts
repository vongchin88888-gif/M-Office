import { describe, expect, it } from 'vitest';
import type { EssActivityRowDto } from '@moffice/types';
import {
  buildEssModuleReadiness,
  filterAndPaginateEssActivity,
  maskSensitiveEssValue,
} from './ess-readiness.util';

describe('Phase 16 ESS Readiness & Activity Utilities', () => {
  it('returns truthful module readiness descriptors for unimplemented dependencies', () => {
    expect(buildEssModuleReadiness('M04')).toEqual({
      moduleCode: 'M04',
      moduleImplemented: false,
      pendingOpenQuestions: ['OQ-LV-01', 'OQ-LV-02', 'OQ-LV-03', 'OQ-LV-04'],
      statusCode: 'AWAITING_DOMAIN_PHASE',
    });
    expect(buildEssModuleReadiness('M08').pendingOpenQuestions).toEqual(['OQ-AST-01']);
    expect(buildEssModuleReadiness('M09')).toEqual({
      moduleCode: 'M09',
      moduleImplemented: true,
      pendingOpenQuestions: [],
      statusCode: 'ACTIVE',
    });
    expect(buildEssModuleReadiness('M11').pendingOpenQuestions).toEqual(['OQ-NOTIF-01']);
  });

  it('masks sensitive IDs cleanly without exposing leading digits', () => {
    expect(maskSensitiveEssValue('01-123456789')).toBe('********6789');
    expect(maskSensitiveEssValue('1234')).toBe('****');
    expect(maskSensitiveEssValue(null)).toBeNull();
  });

  it('filters, sorts, and paginates personal ESS activity rows accurately', () => {
    const rows: EssActivityRowDto[] = [
      {
        id: '1',
        sourceModule: 'M03',
        referenceCode: 'ATT-2026-11-26',
        category: 'ATTENDANCE',
        titleLo: 'PRESENT',
        titleEn: 'PRESENT',
        dateLocal: '2026-11-26',
        status: 'PRESENT',
        route: '/ess/attendance',
      },
      {
        id: '2',
        sourceModule: 'M06',
        referenceCode: 'TSK-2026-00010',
        category: 'TASK',
        titleLo: 'ວຽກ',
        titleEn: 'Quarterly Audit',
        dateLocal: '2026-11-28',
        status: 'IN_PROGRESS',
        route: '/ess/tasks',
      },
      {
        id: '3',
        sourceModule: 'M12',
        referenceCode: 'EPR-2026-00001',
        category: 'PROFILE_CHANGE',
        titleLo: 'ເບີໂທ',
        titleEn: 'Phone Correction',
        dateLocal: '2026-11-29',
        status: 'PENDING',
        route: '/ess/profile',
      },
    ];

    const byModule = filterAndPaginateEssActivity(rows, {
      sourceModule: 'M06',
      sortBy: 'dateLocal',
      sortDir: 'desc',
      page: 1,
      pageSize: 10,
    });
    expect(byModule.total).toBe(1);
    expect(byModule.items[0]!.referenceCode).toBe('TSK-2026-00010');

    const paged = filterAndPaginateEssActivity(rows, {
      from: '2026-11-26',
      to: '2026-11-29',
      sortBy: 'dateLocal',
      sortDir: 'asc',
      page: 2,
      pageSize: 2,
    });
    expect(paged.total).toBe(3);
    expect(paged.items.length).toBe(1);
    expect(paged.items[0]!.referenceCode).toBe('EPR-2026-00001');
  });
});

import { describe, expect, it } from 'vitest';
import type { ReportColumnDefDto } from '@moffice/types';
import type { AuthContext } from '../../platform/security/auth.decorators';
import {
  applyGroupingSortingAndTotals,
  computeNextRunUtc,
  resolvePermittedColumns,
} from './report-catalog.util';

const MOCK_COLUMNS: ReportColumnDefDto[] = [
  { id: 'employeeCode', labelLo: 'ລະຫັດ', labelEn: 'Code', type: 'text' },
  { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Dept', type: 'text' },
  { id: 'workedHours', labelLo: 'ຊົ່ວໂມງ', labelEn: 'Hours', type: 'number' },
  {
    id: 'nationalIdMasked',
    labelLo: 'ບັດ (PII)',
    labelEn: 'National ID',
    type: 'text',
    requiredPermission: 'hr:pii:read',
  },
];

function mockAuth(perms: string[]): AuthContext {
  const permissionMap = new Map(
    perms.map((p) => [
      p,
      {
        moduleCode: 'M02',
        action: 'VIEW' as const,
        dataScope: 'GLOBAL' as const,
        departmentScopeIds: [],
      },
    ]),
  );
  return {
    userId: '00000000-0000-0000-0000-000000000001',
    sessionId: '00000000-0000-0000-0000-000000000002',
    username: 'test.user',
    email: 'test@lhse.local.invalid',
    displayNameLo: 'Test',
    displayNameEn: 'Test',
    employeeId: null,
    departmentId: null,
    departmentCode: null,
    mfaEnabled: false,
    mustChangePassword: false,
    roleCodes: ['DEPT_HEAD'],
    roles: [],
    permissions: [],
    permissionMap,
    authMethod: 'bearer',
  };
}

describe('report-catalog.util', () => {
  it('filters default columns by permission and rejects explicit unauthorized PII column requests', () => {
    const noPiiAuth = mockAuth(['reports:analytics:view', 'hr:employee:view']);
    const res1 = resolvePermittedColumns({
      allColumns: MOCK_COLUMNS,
      defaultColumns: ['employeeCode', 'departmentCode', 'nationalIdMasked'],
      auth: noPiiAuth,
      isSuperAdmin: false,
    });
    expect(res1.permittedColumns.map((c) => c.id)).toEqual([
      'employeeCode',
      'departmentCode',
      'workedHours',
    ]);
    expect(res1.selectedColumns.map((c) => c.id)).toEqual(['employeeCode', 'departmentCode']);

    expect(() =>
      resolvePermittedColumns({
        allColumns: MOCK_COLUMNS,
        defaultColumns: ['employeeCode'],
        requestedColumnIds: ['employeeCode', 'nationalIdMasked'],
        auth: noPiiAuth,
        isSuperAdmin: false,
      }),
    ).toThrow();

    const piiAuth = mockAuth(['reports:analytics:view', 'hr:employee:view', 'hr:pii:read']);
    const res2 = resolvePermittedColumns({
      allColumns: MOCK_COLUMNS,
      defaultColumns: ['employeeCode'],
      requestedColumnIds: ['employeeCode', 'nationalIdMasked'],
      auth: piiAuth,
      isSuperAdmin: false,
    });
    expect(res2.selectedColumns.map((c) => c.id)).toEqual(['employeeCode', 'nationalIdMasked']);
  });

  it('reconciles exact totals, group summaries, search, sorting, and pagination', () => {
    const rows = [
      { employeeCode: 'E03', departmentCode: 'DEPT_02', workedHours: 8.5 },
      { employeeCode: 'E01', departmentCode: 'DEPT_01', workedHours: 7.25 },
      { employeeCode: 'E02', departmentCode: 'DEPT_01', workedHours: 8.0 },
    ];
    const result = applyGroupingSortingAndTotals({
      rows,
      columns: MOCK_COLUMNS.slice(0, 3),
      groupBy: 'departmentCode',
      sortBy: 'workedHours',
      sortDir: 'desc',
      page: 1,
      pageSize: 2,
    });
    expect(result.totals.rowCount).toBe(3);
    expect(result.totals.numericSums.workedHours).toBe(23.75);
    expect(result.groupedSummary).toEqual([
      { groupKey: 'DEPT_01', count: 2, numericSums: { workedHours: 15.25 } },
      { groupKey: 'DEPT_02', count: 1, numericSums: { workedHours: 8.5 } },
    ]);
    expect(result.pagedRows.map((r) => r.employeeCode)).toEqual(['E03', 'E02']);
  });

  it('computes deterministic Asia/Vientiane (+7h) next schedule timestamps', () => {
    // 2026-12-01T00:00:00Z is 2026-12-01 07:00:00 ICT -> 08:30 ICT is 01:30 UTC same day
    const ref = new Date('2026-12-01T00:00:00.000Z');
    const daily = computeNextRunUtc({ frequency: 'DAILY', timeLocal: '08:30' }, ref);
    expect(daily.toISOString()).toBe('2026-12-01T01:30:00.000Z');

    // Past 08:30 ICT (02:00 UTC = 09:00 ICT) pushes DAILY to next day 01:30 UTC
    const afterRef = new Date('2026-12-01T02:00:00.000Z');
    const dailyNext = computeNextRunUtc({ frequency: 'DAILY', timeLocal: '08:30' }, afterRef);
    expect(dailyNext.toISOString()).toBe('2026-12-02T01:30:00.000Z');

    // MONTHLY on 15th at 09:00 ICT -> 2026-12-15T02:00:00.000Z
    const monthly = computeNextRunUtc(
      { frequency: 'MONTHLY', dayOfMonth: 15, timeLocal: '09:00' },
      ref,
    );
    expect(monthly.toISOString()).toBe('2026-12-15T02:00:00.000Z');
  });
});

import { describe, expect, it } from 'vitest';
import {
  createContractSchema,
  createEmployeeSchema,
  createHrDepartmentSchema,
  hrImportRowDataSchema,
} from './index';

describe('Phase 05 HR & Org validation schemas', () => {
  it('validates employee onboarding payloads and rejects invalid codes', () => {
    const parsed = createEmployeeSchema.parse({
      employeeCode: 'LHSE-EMP-104',
      fullNameLo: 'ທົດສອບ ພະນັກງານ',
      fullNameEn: 'Test Employee',
      departmentId: '11111111-1111-4111-8111-111111111111',
      employmentStatus: 'ACTIVE',
      hireDate: '2026-11-01',
    });
    expect(parsed.employeeCode).toBe('LHSE-EMP-104');

    expect(() =>
      createEmployeeSchema.parse({
        employeeCode: 'bad code spaces!',
        fullNameLo: 'Test',
        fullNameEn: 'Test',
        departmentId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toThrow();
  });

  it('validates contracts, departments, and Excel import rows', () => {
    const ctr = createContractSchema.parse({
      contractNo: 'CTR-2026-01',
      contractType: 'FIXED_TERM',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
    expect(ctr.contractType).toBe('FIXED_TERM');

    const dept = createHrDepartmentSchema.parse({
      code: 'DEPT_FIN',
      nameLo: 'ພະແນກການເງິນ',
      nameEn: 'Finance Department',
    });
    expect(dept.sortOrder).toBe(10);

    const row = hrImportRowDataSchema.parse({
      employeeCode: 'IMP-01',
      fullNameLo: 'ນຳເຂົ້າ 01',
      fullNameEn: 'Imported 01',
      departmentCode: 'DEPT_01',
    });
    expect(row.employmentStatus).toBe('ACTIVE');
  });
});

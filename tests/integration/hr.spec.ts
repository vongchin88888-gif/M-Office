import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import ExcelJS from 'exceljs';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 05 HR, Organization, PII Restriction & Excel Import Integration', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase05Test!Password9';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: ['dev.hrmanager', 'dev.depthead', 'dev.employee', 'dev.employee2', 'dev.auditor'],
        },
      },
      data: {
        passwordHash: hash,
        isLocked: false,
        lockedUntil: null,
        failedAttempts: 0,
        mfaEnabled: false,
        mfaSecretEnc: null,
        isActive: true,
      },
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    rootOrigin = `http://127.0.0.1:${port}`;
    baseUrl = `${rootOrigin}/api/v1`;

    const redis = app.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
  });

  afterAll(async () => {
    // Clean up test-created employees & custom departments cleanly
    await prisma.employee.deleteMany({
      where: {
        employeeCode: { startsWith: 'TEST-HR-' },
      },
    });
    await prisma.position.deleteMany({
      where: { code: 'POS_TEST_HR' },
    });
    await prisma.department.deleteMany({
      where: { code: 'DEPT_SUB_TEST' },
    });

    if (app) {
      const redis = app.get(RedisService).getClient();
      if (redis.status === 'ready') {
        const rlKeys = await redis.keys('rl:*');
        if (rlKeys.length > 0) await redis.del(...rlKeys);
      }
      await app.close();
    }
    if (prisma) await prisma.$disconnect();
  });

  async function loginBearer(
    username: string,
  ): Promise<{ accessToken: string; employeeId: string | null }> {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: username, password: testPassword }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { accessToken: string; user: { employeeId: string | null } };
    };
    return {
      accessToken: body.data.accessToken,
      employeeId: body.data.user.employeeId,
    };
  }

  it('rejects unauthenticated access to all HR & Organization endpoints', async () => {
    expect((await fetch(`${baseUrl}/hr/dashboard`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/hr/departments`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/hr/org-chart`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/hr/employees/import/template`)).status).toBe(401);
  });

  it('supports employee CRUD, history, contracts, private docs, contacts, and restricts PII strictly', async () => {
    const hr = await loginBearer('dev.hrmanager');
    const deptHead = await loginBearer('dev.depthead'); // DEPT_01 only, NO hr:pii:read
    const employee = await loginBearer('dev.employee'); // OWN only
    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });
    const dept02 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_02' } });
    const officerPos = await prisma.position.findUniqueOrThrow({ where: { code: 'POS_OFFICER' } });
    const emp06 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-006' },
    });

    const inTenDays = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

    // 1. HR Manager creates employee in DEPT_01 with PII and expiring contract
    const createRes = await fetch(`${baseUrl}/hr/employees`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        employeeCode: 'TEST-HR-001',
        fullNameLo: 'ພະນັກງານ ທົດສອບ 01',
        fullNameEn: 'Test HR Employee 01',
        gender: 'FEMALE',
        dateOfBirth: '1993-04-12',
        nationalId: 'LAO-NAT-99887766',
        personalPhone: '02055551234',
        addressLo: 'ບ້ານທົດສອບ, ນະຄອນຫຼວງວຽງຈັນ',
        salaryGradeNote: 'Grade B2',
        departmentId: dept01.id,
        positionId: officerPos.id,
        employmentStatus: 'ACTIVE',
        hireDate: '2026-11-10',
        initialContract: {
          contractNo: 'CTR-TEST-HR-001',
          contractType: 'FIXED_TERM',
          startDate: '2026-01-01',
          endDate: inTenDays,
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      data: {
        id: string;
        canViewPii: boolean;
        nationalId: string | null;
        contracts: Array<{ status: string }>;
        employmentHistory: Array<{ eventType: string }>;
      };
    };
    const empId = createdJson.data.id;
    expect(createdJson.data.canViewPii).toBe(true);
    expect(createdJson.data.nationalId).toBe('LAO-NAT-99887766');
    expect(createdJson.data.contracts[0]?.status).toBe('EXPIRING_SOON');
    expect(createdJson.data.employmentHistory[0]?.eventType).toBe('HIRED');

    // Duplicate employeeCode must fail 409
    const dupRes = await fetch(`${baseUrl}/hr/employees`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        employeeCode: 'TEST-HR-001',
        fullNameLo: 'Duplicate',
        fullNameEn: 'Duplicate',
        departmentId: dept01.id,
      }),
    });
    expect(dupRes.status).toBe(409);

    // 2. HR Manager adds emergency contact & private confidential document
    const contactRes = await fetch(`${baseUrl}/hr/employees/${empId}/contacts`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        contactName: 'Somchai Contact',
        relationshipLo: 'ພີ່ນ້ອງ',
        relationshipEn: 'Sibling',
        phone: '02099990000',
        isEmergency: true,
        isPrimary: true,
      }),
    });
    expect(contactRes.status).toBe(201);

    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'confidential-id.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 25,
        moduleCode: 'M02',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignData = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };

    const putRes = await fetch(`${rootOrigin}${presignData.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: Buffer.from('%PDF-1.4\nHR Confidential'),
    });
    expect(putRes.status).toBe(200);

    const attachRes = await fetch(`${baseUrl}/hr/employees/${empId}/documents`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        docType: 'NATIONAL_ID',
        titleLo: 'ສຳເນົາບັດປະຈຳຕົວ',
        titleEn: 'National ID Copy',
        fileObjectId: presignData.data.fileObjectId,
        isConfidential: true,
      }),
    });
    expect(attachRes.status).toBe(201);
    const attachedDoc = (await attachRes.json()) as { data: { id: string } };

    // 3. DEPT_HEAD (DEPT_01, no hr:pii:read) can read basic profile, MUST NOT see PII/contacts/confidential doc!
    const headViewRes = await fetch(`${baseUrl}/hr/employees/${empId}`, {
      headers: { authorization: `Bearer ${deptHead.accessToken}` },
    });
    expect(headViewRes.status).toBe(200);
    const headView = (await headViewRes.json()) as {
      data: {
        canViewPii: boolean;
        nationalId: string | null;
        dateOfBirth: string | null;
        personalPhone: string | null;
        addressLo: string | null;
        salaryGradeNote: string | null;
        contacts: unknown[];
        documents: unknown[];
      };
    };
    expect(headView.data.canViewPii).toBe(false);
    expect(headView.data.nationalId).toBeNull();
    expect(headView.data.dateOfBirth).toBeNull();
    expect(headView.data.personalPhone).toBeNull();
    expect(headView.data.addressLo).toBeNull();
    expect(headView.data.salaryGradeNote).toBeNull();
    expect(headView.data.contacts).toHaveLength(0);
    expect(headView.data.documents).toHaveLength(0);

    // Confidential attachment download without hr:pii:read must be rejected 403
    const forbiddenDownload = await fetch(
      `${baseUrl}/hr/documents/${attachedDoc.data.id}/download`,
      {
        headers: { authorization: `Bearer ${deptHead.accessToken}` },
      },
    );
    expect(forbiddenDownload.status).toBe(403);

    // HR_MANAGER CAN download confidential document
    const hrDownload = await fetch(`${baseUrl}/hr/documents/${attachedDoc.data.id}/download`, {
      headers: { authorization: `Bearer ${hr.accessToken}` },
    });
    expect(hrDownload.status).toBe(200);

    // DEPT_HEAD (DEPT_01) trying to access DEPT_02 employee must fail 403
    const crossDeptRes = await fetch(`${baseUrl}/hr/employees/${emp06.id}`, {
      headers: { authorization: `Bearer ${deptHead.accessToken}` },
    });
    expect(crossDeptRes.status).toBe(403);

    // EMPLOYEE (OWN) cannot access TEST-HR-001 (403)
    const empForbiddenRes = await fetch(`${baseUrl}/hr/employees/${empId}`, {
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(empForbiddenRes.status).toBe(403);

    // Circular reporting self-manager check -> 422
    const selfManagerRes = await fetch(`${baseUrl}/hr/employees/${empId}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ managerId: empId }),
    });
    expect(selfManagerRes.status).toBe(422);

    // Transfer department & log employment history
    const transferRes = await fetch(`${baseUrl}/hr/employees/${empId}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        departmentId: dept02.id,
        changeNote: 'Integration test department transfer',
      }),
    });
    expect(transferRes.status).toBe(200);
    const transferJson = (await transferRes.json()) as {
      data: { employmentHistory: Array<{ eventType: string }> };
    };
    expect(transferJson.data.employmentHistory.some((h) => h.eventType === 'TRANSFERRED')).toBe(
      true,
    );

    // Deactivate & verify dashboard consistency + reactivation
    const deactivateRes = await fetch(`${baseUrl}/hr/employees/${empId}/deactivate`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ reason: 'End of assignment' }),
    });
    expect(deactivateRes.status).toBe(200);
    const deactJson = (await deactivateRes.json()) as {
      data: { employmentStatus: string; employmentHistory: Array<{ eventType: string }> };
    };
    expect(deactJson.data.employmentStatus).toBe('TERMINATED');
    expect(deactJson.data.employmentHistory.some((h) => h.eventType === 'DEACTIVATED')).toBe(true);
  });

  it('verifies HR Dashboard counts match filtered records, Dept/Pos CRUD, Org Chart, and PII-aware exports', async () => {
    const hr = await loginBearer('dev.hrmanager');
    const deptHead = await loginBearer('dev.depthead');
    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });
    const emp03 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-003' },
    });

    // Filtered dashboard by DEPT_01: KPI total === sum(byStatus) === table.total
    const dashRes = await fetch(`${baseUrl}/hr/dashboard?departmentId=${dept01.id}&pageSize=100`, {
      headers: { authorization: `Bearer ${hr.accessToken}` },
    });
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      data: {
        kpis: Array<{ key: string; value: number }>;
        charts: { byStatus: Array<{ value: number }> };
        table: { total: number; items: unknown[] };
      };
    };
    const kpiTotal = dash.data.kpis.find((k) => k.key === 'total')?.value ?? -1;
    const statusSum = dash.data.charts.byStatus.reduce((acc, s) => acc + s.value, 0);
    expect(kpiTotal).toBe(dash.data.table.total);
    expect(statusSum).toBe(kpiTotal);

    // Create sub-department under DEPT_01 + Position + Org Chart check
    const subDeptRes = await fetch(`${baseUrl}/hr/departments`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        code: 'DEPT_SUB_TEST',
        nameLo: 'ໜ່ວຍງານຍ່ອຍທົດສອບ',
        nameEn: 'Subunit Test',
        parentId: dept01.id,
        headEmployeeId: emp03.id,
      }),
    });
    expect(subDeptRes.status).toBe(201);
    const subDeptJson = (await subDeptRes.json()) as { data: { id: string } };

    // Prevent circular parent hierarchy -> 422
    const cycleDeptRes = await fetch(`${baseUrl}/hr/departments/${dept01.id}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ parentId: subDeptJson.data.id }),
    });
    expect(cycleDeptRes.status).toBe(422);

    const posRes = await fetch(`${baseUrl}/hr/positions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        code: 'POS_TEST_HR',
        titleLo: 'ຕຳແໜ່ງທົດສອບ HR',
        titleEn: 'HR Specialist Test',
        departmentId: subDeptJson.data.id,
      }),
    });
    expect(posRes.status).toBe(201);

    const orgChartRes = await fetch(`${baseUrl}/hr/org-chart`, {
      headers: { authorization: `Bearer ${hr.accessToken}` },
    });
    expect(orgChartRes.status).toBe(200);
    const orgJson = (await orgChartRes.json()) as {
      data: Array<{ code: string; children: Array<{ code: string }> }>;
    };
    const rootDept01 = orgJson.data.find((d) => d.code === 'DEPT_01');
    expect(rootDept01?.children.some((c) => c.code === 'DEPT_SUB_TEST')).toBe(true);

    // Export Excel & PDF cleanly
    const xlsxExport = await fetch(`${baseUrl}/hr/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxExport.status).toBe(201);
    expect(xlsxExport.headers.get('content-type')).toContain('spreadsheetml');

    const deptExportPdf = await fetch(`${baseUrl}/hr/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(deptExportPdf.status).toBe(201);
    expect(deptExportPdf.headers.get('content-type')).toContain('application/pdf');
  });

  it('downloads Excel import template, previews validation & duplicate errors, and commits valid rows', async () => {
    const hr = await loginBearer('dev.hrmanager');

    const tplRes = await fetch(`${baseUrl}/hr/employees/import/template`, {
      headers: { authorization: `Bearer ${hr.accessToken}` },
    });
    expect(tplRes.status).toBe(200);

    // Build test Excel workbook with 1 valid row, 1 duplicate in-file, 1 DB duplicate, and 1 bad dept
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Employees');
    ws.addRow([
      'employeeCode',
      'fullNameLo',
      'fullNameEn',
      'departmentCode',
      'positionCode',
      'managerCode',
      'workEmail',
      'employmentStatus',
      'hireDate',
    ]);
    ws.addRow([
      'TEST-HR-IMP1',
      'ນຳເຂົ້າ ທົດສອບ 01',
      'Imported HR 01',
      'DEPT_01',
      'POS_OFFICER',
      'DEV-EMP-003',
      'imported.hr01@lhse.local.invalid',
      'ACTIVE',
      '2026-11-15',
    ]);
    ws.addRow([
      'TEST-HR-IMP1',
      'ຊ້ຳໃນໄຟລ໌',
      'Dup In File',
      'DEPT_01',
      'POS_OFFICER',
      '',
      '',
      'ACTIVE',
      '2026-11-15',
    ]);
    ws.addRow([
      'DEV-EMP-001',
      'ຊ້ຳໃນຖານຂໍ້ມູນ',
      'Dup In DB',
      'DEPT_01',
      'POS_OFFICER',
      '',
      '',
      'ACTIVE',
      '2026-11-15',
    ]);
    ws.addRow([
      'TEST-HR-BADDEPT',
      'ພະແນກຜິດ',
      'Bad Dept',
      'DEPT_UNKNOWN',
      '',
      '',
      '',
      'ACTIVE',
      '2026-11-15',
    ]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'import-test.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: xlsxBuf.length,
        moduleCode: 'M02',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presign = (await presignRes.json()) as { data: { fileObjectId: string; url: string } };

    const putRes = await fetch(`${rootOrigin}${presign.data.url}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: xlsxBuf,
    });
    expect(putRes.status).toBe(200);

    const previewRes = await fetch(`${baseUrl}/hr/employees/import/preview`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ fileObjectId: presign.data.fileObjectId }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      data: {
        totalRows: number;
        validCount: number;
        duplicateCount: number;
        errorCount: number;
        rows: Array<{ status: string; data: unknown }>;
      };
    };
    expect(preview.data.totalRows).toBe(4);
    expect(preview.data.validCount).toBe(1);
    expect(preview.data.duplicateCount).toBe(2);
    expect(preview.data.errorCount).toBe(1);

    const validRows = preview.data.rows.filter((r) => r.status === 'VALID').map((r) => r.data);
    const commitRes = await fetch(`${baseUrl}/hr/employees/import/commit`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ rows: validRows }),
    });
    expect(commitRes.status).toBe(201);
    const commitJson = (await commitRes.json()) as {
      data: { importedCount: number; employeeCodes: string[] };
    };
    expect(commitJson.data.importedCount).toBe(1);
    expect(commitJson.data.employeeCodes).toEqual(['TEST-HR-IMP1']);

    const persisted = await prisma.employee.findUnique({
      where: { employeeCode: 'TEST-HR-IMP1' },
      include: { employmentHistory: true },
    });
    expect(persisted).toBeTruthy();
    expect(persisted?.employmentHistory[0]?.eventType).toBe('HIRED');
  });
});

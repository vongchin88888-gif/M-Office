import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { DefaultApprovedLeaveAdapter } from '../../apps/api/src/modules/attendance/default-leave.adapter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 06 Attendance Management Domain, Schedules, Corrections & CSV Import Integration', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase06Test!Password9';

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
    if (prisma) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.approvalAction.deleteMany({
          where: {
            instance: {
              subjectType: 'AttendanceCorrection',
              OR: [
                { requesterEmployee: { employeeCode: { startsWith: 'TEST-ATT-' } } },
                { summaryEn: { contains: '[PHASE06-TEST]' } },
              ],
            },
          },
        });
        await tx.workflowInstance.deleteMany({
          where: {
            subjectType: 'AttendanceCorrection',
            OR: [
              { requesterEmployee: { employeeCode: { startsWith: 'TEST-ATT-' } } },
              { summaryEn: { contains: '[PHASE06-TEST]' } },
            ],
          },
        });
        await tx.attendanceRawLog.deleteMany({
          where: {
            OR: [
              { employeeCodeRaw: { startsWith: 'TEST-ATT-' } },
              { employee: { employeeCode: { in: ['DEV-EMP-005', 'DEV-EMP-006'] } } },
              { sourceRef: { startsWith: 'ATT-COR-' } },
            ],
          },
        });
      });
      await prisma.attendanceCorrection.deleteMany({
        where: {
          OR: [
            { employee: { employeeCode: { startsWith: 'TEST-ATT-' } } },
            { reason: { contains: '[PHASE06-TEST]' } },
          ],
        },
      });
      await prisma.attendanceDaily.deleteMany({
        where: {
          OR: [
            { employee: { employeeCode: { startsWith: 'TEST-ATT-' } } },
            {
              AND: [
                { employee: { employeeCode: { in: ['DEV-EMP-005', 'DEV-EMP-006'] } } },
                {
                  attendanceDate: {
                    in: [
                      new Date('2026-11-24T00:00:00Z'),
                      new Date('2026-11-25T00:00:00Z'),
                      new Date('2026-11-26T00:00:00Z'),
                    ],
                  },
                },
              ],
            },
          ],
        },
      });
      await prisma.holiday.deleteMany({ where: { nameEn: { contains: '[PHASE06-TEST]' } } });
      await prisma.employeeShift.deleteMany({ where: { note: { contains: '[PHASE06-TEST]' } } });
      await prisma.shift.deleteMany({ where: { code: { startsWith: 'TEST_SHIFT_' } } });
      await prisma.workSchedule.deleteMany({ where: { code: { startsWith: 'TEST_SCHED_' } } });
      await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: 'TEST-ATT-' } } });
      await prisma.$disconnect();
    }
    if (app) {
      const redis = app.get(RedisService).getClient();
      if (redis.status === 'ready') {
        const rlKeys = await redis.keys('rl:*');
        if (rlKeys.length > 0) await redis.del(...rlKeys);
      }
      await app.close();
    }
  });

  async function loginBearer(
    username: string,
  ): Promise<{ accessToken: string; employeeId: string }> {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: username, password: testPassword }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { accessToken: string; user: { employeeId: string } };
    };
    return { accessToken: json.data.accessToken, employeeId: json.data.user.employeeId };
  }

  it('rejects unauthenticated requests and enforces cross-department & OWN isolation', async () => {
    for (const ep of [
      '/attendance/dashboard',
      '/attendance/timesheets',
      '/attendance/schedules',
      '/attendance/corrections',
      '/attendance/import/template?format=csv',
    ]) {
      const r = await fetch(`${baseUrl}${ep}`);
      expect(r.status).toBe(401);
    }

    const emp1 = await loginBearer('dev.employee');
    const emp2 = await loginBearer('dev.employee2');
    const deptHead = await loginBearer('dev.depthead');
    const dept02 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_02' } });

    // Employee 1 cannot read Employee 2 timesheet (403)
    const crossEmpRes = await fetch(
      `${baseUrl}/attendance/timesheets?employeeId=${emp2.employeeId}&period=monthly&anchorDate=2026-11-26`,
      { headers: { authorization: `Bearer ${emp1.accessToken}` } },
    );
    expect(crossEmpRes.status).toBe(403);

    // Dept 01 Head cannot query Dept 02 attendance dashboard (403)
    const crossDeptRes = await fetch(`${baseUrl}/attendance/dashboard?departmentId=${dept02.id}`, {
      headers: { authorization: `Bearer ${deptHead.accessToken}` },
    });
    expect(crossDeptRes.status).toBe(403);
  });

  it('enforces PostgreSQL trigger immutability on attendance_raw_logs and supports configurable schedules, overnight shifts, holidays, leaves & corrections', async () => {
    const hr = await loginBearer('dev.hrmanager');
    const emp1 = await loginBearer('dev.employee');
    const emp2 = await loginBearer('dev.employee2');
    const deptHead = await loginBearer('dev.depthead');
    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });

    // 1. Create custom schedule & overnight shift via API
    const schedRes = await fetch(`${baseUrl}/attendance/schedules`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        code: 'TEST_SCHED_OPS',
        nameLo: 'ຕາຕະລາງທົດສອບ Phase 06',
        nameEn: 'Test Ops Schedule',
        workingDays: [1, 2, 3, 4, 5],
        evaluationCutoffLocal: '10:30',
        duplicateDebounceSeconds: 120,
        overtimeMinMinutes: 30,
        overtimeMaxDailyMinutes: 240,
      }),
    });
    expect(schedRes.status).toBe(201);
    const schedJson = (await schedRes.json()) as { data: { id: string } };

    const shiftRes = await fetch(`${baseUrl}/attendance/shifts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        workScheduleId: schedJson.data.id,
        code: 'TEST_SHIFT_NIGHT',
        nameLo: 'ກະກາງຄືນທົດສອບ',
        nameEn: 'Test Night Shift',
        startTimeLocal: '22:00',
        endTimeLocal: '06:00',
        isOvernight: true,
        breakStartLocal: '02:00',
        breakEndLocal: '02:30',
        breakMinutes: 30,
        graceLateMinutes: 10,
        standardWorkMinutes: 450,
      }),
    });
    expect(shiftRes.status).toBe(201);
    const shiftJson = (await shiftRes.json()) as { data: { id: string } };

    // Create isolated test employee and assign overnight shift
    const testEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-ATT-01',
        fullNameLo: 'ພະນັກງານທົດສອບ 06',
        fullNameEn: 'Test Attendance 01',
        departmentId: dept01.id,
        employmentStatus: 'ACTIVE',
      },
    });
    const assignRes = await fetch(`${baseUrl}/attendance/employee-shifts`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        employeeId: testEmp.id,
        workScheduleId: schedJson.data.id,
        shiftId: shiftJson.data.id,
        effectiveFrom: '2026-11-24',
        note: '[PHASE06-TEST] overnight assignment',
      }),
    });
    expect(assignRes.status).toBe(201);

    // 2. Create Holiday on 2026-11-24
    const holRes = await fetch(`${baseUrl}/attendance/holidays`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        holidayDate: '2026-11-24',
        nameLo: 'ວັນພັກທົດສອບ',
        nameEn: '[PHASE06-TEST] Test Holiday',
        scope: 'NATIONAL',
      }),
    });
    expect(holRes.status).toBe(201);

    // 3. Record overnight punches on 2026-11-25 22:00 ICT & 2026-11-26 06:10 ICT
    const p1 = await fetch(`${baseUrl}/attendance/punches`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        employeeId: testEmp.id,
        punchDate: '2026-11-25',
        punchTimeLocal: '22:00',
        punchType: 'CHECK_IN',
      }),
    });
    expect(p1.status).toBe(201);
    const p1Json = (await p1.json()) as { data: { rawLog: { id: string } } };

    // Assert DB immutability trigger rejects UPDATE and unguarded DELETE on attendance_raw_logs
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "attendance_raw_logs" SET "source_ref" = 'tampered' WHERE id = '${p1Json.data.rawLog.id}'`,
      ),
    ).rejects.toThrow(/immutable/);

    await expect(
      prisma.attendanceRawLog.delete({ where: { id: p1Json.data.rawLog.id } }),
    ).rejects.toThrow(/immutable/);

    const p2 = await fetch(`${baseUrl}/attendance/punches`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        employeeId: testEmp.id,
        punchDate: '2026-11-26',
        punchTimeLocal: '06:10',
        punchType: 'CHECK_OUT',
      }),
    });
    expect(p2.status).toBe(201);

    // 4. Register Approved Leave override via Leave Port for DEV-EMP-006 on 2026-11-25
    const leaveAdapter = app.get(DefaultApprovedLeaveAdapter);
    leaveAdapter.registerApprovedLeaveOverride({
      employeeId: emp2.employeeId,
      leaveDate: '2026-11-25',
      leaveTypeCode: 'ANNUAL',
      leaveTypeNameLo: 'ລາພັກປະຈຳປີ',
      leaveTypeNameEn: 'Annual Leave',
      portion: 'FULL',
      sourceReferenceId: 'TEST-LV-001',
    });

    const procRes = await fetch(`${baseUrl}/attendance/process`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: '2026-11-24', to: '2026-11-25' }),
    });
    expect(procRes.status).toBe(200);

    leaveAdapter.clearApprovedLeaveOverrides();

    const emp2LeaveTs = await fetch(
      `${baseUrl}/attendance/timesheets?employeeId=${emp2.employeeId}&period=daily&anchorDate=2026-11-25`,
      { headers: { authorization: `Bearer ${hr.accessToken}` } },
    );
    expect(emp2LeaveTs.status).toBe(200);
    const emp2LeaveJson = (await emp2LeaveTs.json()) as {
      data: { days: Array<{ status: string; hasApprovedLeave: boolean }> };
    };
    expect(emp2LeaveJson.data.days[0]?.status).toBe('LEAVE');
    expect(emp2LeaveJson.data.days[0]?.hasApprovedLeave).toBe(true);

    const tsNightRes = await fetch(
      `${baseUrl}/attendance/timesheets?employeeId=${testEmp.id}&period=weekly&anchorDate=2026-11-25`,
      { headers: { authorization: `Bearer ${hr.accessToken}` } },
    );
    expect(tsNightRes.status).toBe(200);
    const tsNight = (await tsNightRes.json()) as {
      data: { days: Array<{ attendanceDate: string; status: string; workedMinutes: number }> };
    };
    expect(tsNight.data.days.find((d) => d.attendanceDate === '2026-11-24')?.status).toBe(
      'HOLIDAY',
    );
    const nov25 = tsNight.data.days.find((d) => d.attendanceDate === '2026-11-25');
    expect(nov25?.status).toBe('PRESENT');
    expect(nov25?.workedMinutes).toBe(460); // 490m gross - 30m break

    // 5. Employee correction & business trip workflow + Dept Head approval & cross-dept block
    const tripCreate = await fetch(`${baseUrl}/attendance/corrections`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        attendanceDate: '2026-11-25',
        correctionType: 'BUSINESS_TRIP',
        destination: 'Luang Prabang',
        reason: '[PHASE06-TEST] Official provincial delegation',
      }),
    });
    expect(tripCreate.status).toBe(201);
    const tripJson = (await tripCreate.json()) as { data: { id: string } };

    // Cross-department Dept 01 Head cannot reject/approve Dept 02 employee's correction
    const emp2Cor = await fetch(`${baseUrl}/attendance/corrections`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        attendanceDate: '2026-11-26',
        correctionType: 'MISSING_CHECK_OUT',
        requestedCheckOutLocal: '17:00',
        reason: '[PHASE06-TEST] Dept 02 missing out',
      }),
    });
    expect(emp2Cor.status).toBe(201);
    const emp2CorJson = (await emp2Cor.json()) as { data: { id: string } };

    const blockedCrossApprove = await fetch(
      `${baseUrl}/attendance/corrections/${emp2CorJson.data.id}/approve`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${deptHead.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reviewNote: 'Should be forbidden' }),
      },
    );
    expect(blockedCrossApprove.status).toBe(403);

    // Dept 01 Head approves emp1 Business Trip -> attendance_daily becomes BUSINESS_TRIP
    const approveTrip = await fetch(
      `${baseUrl}/attendance/corrections/${tripJson.data.id}/approve`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${deptHead.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reviewNote: 'Approved official trip' }),
      },
    );
    expect(approveTrip.status).toBe(200);

    const emp1TsRes = await fetch(
      `${baseUrl}/attendance/timesheets?employeeId=${emp1.employeeId}&period=daily&anchorDate=2026-11-25`,
      { headers: { authorization: `Bearer ${emp1.accessToken}` } },
    );
    expect(emp1TsRes.status).toBe(200);
    const emp1Ts = (await emp1TsRes.json()) as {
      data: { days: Array<{ status: string; isBusinessTrip: boolean }> };
    };
    expect(emp1Ts.data.days[0]?.status).toBe('BUSINESS_TRIP');
    expect(emp1Ts.data.days[0]?.isBusinessTrip).toBe(true);
  });

  it('supports manual CSV import preview/commit, dashboard total reconciliation, and XLSX/PDF exports', async () => {
    const hr = await loginBearer('dev.hrmanager');

    const tplCsv = await fetch(`${baseUrl}/attendance/import/template?format=csv`, {
      headers: { authorization: `Bearer ${hr.accessToken}` },
    });
    expect(tplCsv.status).toBe(200);
    expect(tplCsv.headers.get('content-type')).toContain('text/csv');

    const csvBody = [
      'employeeCode,punchDate,punchTime,punchType,note',
      'DEV-EMP-005,2026-11-26,08:02,CHECK_IN,Valid morning arrival',
      'DEV-EMP-005,2026-11-26,08:02,CHECK_IN,Duplicate in same file',
      'UNKNOWN-999,2026-11-26,08:00,CHECK_IN,Bad employee code',
    ].join('\n');
    const csvBuf = Buffer.from(csvBody, 'utf-8');

    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'attendance-batch.csv',
        mimeType: 'text/csv',
        sizeBytes: csvBuf.length,
        moduleCode: 'M03',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presign = (await presignRes.json()) as { data: { fileObjectId: string; url: string } };

    const putRes = await fetch(`${rootOrigin}${presign.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'text/csv' },
      body: csvBuf,
    });
    expect(putRes.status).toBe(200);

    const previewRes = await fetch(`${baseUrl}/attendance/import/preview`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fileObjectId: presign.data.fileObjectId }),
    });
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      data: {
        totalRows: number;
        validCount: number;
        duplicateCount: number;
        errorCount: number;
        canCommit: boolean;
        rows: Array<{ status: string; data: Record<string, unknown> }>;
      };
    };
    expect(previewJson.data.totalRows).toBe(3);
    expect(previewJson.data.validCount).toBe(1);
    expect(previewJson.data.duplicateCount).toBe(1);
    expect(previewJson.data.errorCount).toBe(1);

    const validRows = previewJson.data.rows.filter((r) => r.status === 'VALID').map((r) => r.data);
    const commitRes = await fetch(`${baseUrl}/attendance/import/commit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ rows: validRows }),
    });
    expect(commitRes.status).toBe(201);

    // Dashboard totals MUST reconcile strictly with filtered attendance records
    const dashRes = await fetch(
      `${baseUrl}/attendance/dashboard?from=2026-11-25&to=2026-11-26&pageSize=100`,
      { headers: { authorization: `Bearer ${hr.accessToken}` } },
    );
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      data: {
        summary: {
          onTimeCount: number;
          lateCount: number;
          leaveCount: number;
          missingPunchCount: number;
          absentCount: number;
          holidayCount: number;
          businessTripCount: number;
          notYetDueCount: number;
          checkedInCount: number;
        };
        charts: { byStatus: Array<{ value: number }> };
        table: { total: number; items: Array<{ firstInUtc: string | null }> };
      };
    };

    const s = dash.data.summary;
    const sumStatuses =
      s.onTimeCount +
      s.lateCount +
      s.leaveCount +
      s.missingPunchCount +
      s.absentCount +
      s.holidayCount +
      s.businessTripCount +
      s.notYetDueCount;
    expect(sumStatuses).toBe(dash.data.table.total);
    expect(dash.data.charts.byStatus.reduce((acc, c) => acc + c.value, 0)).toBe(
      dash.data.table.total,
    );
    expect(dash.data.table.items.filter((r) => r.firstInUtc !== null).length).toBe(
      s.checkedInCount,
    );

    // Export Excel & PDF cleanly
    const xlsxRes = await fetch(`${baseUrl}/attendance/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'xlsx', locale: 'en', from: '2026-11-25', to: '2026-11-26' }),
    });
    expect(xlsxRes.status).toBe(201);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml');

    const pdfRes = await fetch(`${baseUrl}/attendance/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'pdf', locale: 'lo', from: '2026-11-25', to: '2026-11-26' }),
    });
    expect(pdfRes.status).toBe(201);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
  });
});

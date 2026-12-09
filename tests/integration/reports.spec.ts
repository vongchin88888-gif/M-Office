import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DataScope,
  DocumentConfidentiality,
  DocumentDirection,
  DocumentStatus,
  MeetingBookingStatus,
  PrismaClient,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import ExcelJS from 'exceljs';
import { getTodayVientianeDateStr } from '@moffice/config';
import type {
  ReportJobRowDto,
  ReportPreviewPayload,
  ReportScheduleDto,
  ReportsDashboardPayload,
} from '@moffice/types';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 18 Reports & Analytics Center (M13): RBAC, ACLs, Grouping/Totals, Sanitized Exports, Lao PDF, Jobs & Schedules', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  const testPassword = 'Phase18Test!Password9';
  const testStartedAt = new Date();

  let dept01Id = '';
  let dept02Id = '';
  let positionId = '';
  let docCatId = '';
  let todoStatusId = '';
  let completedStatusId = '';
  let roomId = '';
  let execUserId = '';
  let execEmpId = '';

  async function cleanupTestData(client: PrismaClient) {
    const taskRows = await client.task.findMany({
      where: { taskCode: { startsWith: 'TEST-P18-' } },
      select: { id: true },
    });
    const taskIds = taskRows.map((t) => t.id);

    const docRows = await client.document.findMany({
      where: { registryNumber: { startsWith: 'DOC-P18-' } },
      select: { id: true },
    });
    const docIds = docRows.map((d) => d.id);

    const empRows = await client.employee.findMany({
      where: {
        employeeCode: {
          in: ['TEST-P18-EXEC', 'TEST-P18-NOPII', 'TEST-P18-INJ1', 'TEST-P18-INJ2'],
        },
      },
      select: { id: true },
    });
    const empIds = empRows.map((e) => e.id);

    const schedRows = await client.reportSchedule.findMany({
      where: { titleEn: { contains: '[PHASE18-TEST]' } },
      select: { id: true },
    });
    const schedIds = schedRows.map((s) => s.id);

    const testUsers = await client.user.findMany({
      where: { username: { in: ['p18.executive', 'p18.no_pii'] } },
      select: { id: true },
    });
    const testUserIds = testUsers.map((u) => u.id);

    await client.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.reportExportJob.deleteMany({
          where: { createdAt: { gte: testStartedAt } },
        });
        if (schedIds.length > 0) {
          await tx.reportSchedule.deleteMany({ where: { id: { in: schedIds } } });
        }
        await tx.exportLog.deleteMany({
          where: { moduleCode: 'M13', createdAt: { gte: testStartedAt } },
        });
        await tx.fileObject.deleteMany({
          where: { moduleCode: 'M13', createdAt: { gte: testStartedAt } },
        });
        await tx.auditLog.deleteMany({
          where: { moduleCode: 'M13', occurredAt: { gte: testStartedAt } },
        });
        await tx.securityEvent.deleteMany({
          where: {
            eventType: { startsWith: 'RBAC_REPORT_' },
            occurredAt: { gte: testStartedAt },
          },
        });
        await tx.notification.deleteMany({
          where: { moduleCode: 'M13', createdAt: { gte: testStartedAt } },
        });

        await tx.roomBooking.deleteMany({ where: { bookingCode: { startsWith: 'BK-P18-' } } });
        await tx.meetingRoom.deleteMany({ where: { roomCode: { startsWith: 'RM-P18-' } } });

        if (docIds.length > 0) {
          await tx.documentAccessLog.deleteMany({ where: { documentId: { in: docIds } } });
          await tx.documentRecipient.deleteMany({ where: { documentId: { in: docIds } } });
          await tx.documentRouting.deleteMany({ where: { documentId: { in: docIds } } });
          await tx.document.deleteMany({ where: { id: { in: docIds } } });
        }

        if (taskIds.length > 0) {
          await tx.taskActivity.deleteMany({ where: { taskId: { in: taskIds } } });
          await tx.taskAssignee.deleteMany({ where: { taskId: { in: taskIds } } });
          await tx.task.deleteMany({ where: { id: { in: taskIds } } });
        }

        if (empIds.length > 0) {
          await tx.attendanceDaily.deleteMany({ where: { employeeId: { in: empIds } } });
        }
        if (testUserIds.length > 0) {
          await tx.userRole.deleteMany({ where: { userId: { in: testUserIds } } });
          await tx.user.deleteMany({ where: { id: { in: testUserIds } } });
        }
      },
      { timeout: 30000 },
    );

    await client.rolePermission.deleteMany({
      where: { role: { code: 'P18_REPORT_NO_PII' } },
    });
    await client.role.deleteMany({
      where: { code: 'P18_REPORT_NO_PII' },
    });
    if (empIds.length > 0) {
      await client.employee.deleteMany({ where: { id: { in: empIds } } });
    }
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);
    await cleanupTestData(prisma);

    const [depts, pos, docCat, statuses, execRole, perms] = await Promise.all([
      prisma.department.findMany({
        where: { code: { in: ['DEPT_01', 'DEPT_02'] }, deletedAt: null },
        select: { id: true, code: true },
      }),
      prisma.position.findFirstOrThrow({ where: { deletedAt: null }, select: { id: true } }),
      prisma.documentCategory.findFirstOrThrow({
        where: { isActive: true },
        select: { id: true },
      }),
      prisma.taskStatusConfig.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.role.findUniqueOrThrow({ where: { code: 'EXECUTIVE' } }),
      prisma.permission.findMany({
        where: {
          code: {
            in: [
              'reports:analytics:view',
              'reports:analytics:export',
              'hr:employee:view',
              'documents:record:view',
              'tasks:item:view',
            ],
          },
        },
        select: { id: true, code: true },
      }),
    ]);

    dept01Id = depts.find((d) => d.code === 'DEPT_01')!.id;
    dept02Id = depts.find((d) => d.code === 'DEPT_02')!.id;
    positionId = pos.id;
    docCatId = docCat.id;
    todoStatusId = statuses.find((s) => s.category === 'IN_PROGRESS')?.id ?? statuses[0]!.id;
    completedStatusId = statuses.find((s) => s.category === 'COMPLETED')!.id;

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: [
            'dev.admin',
            'dev.itadmin',
            'dev.hrmanager',
            'dev.depthead',
            'dev.depthead2',
            'dev.employee',
            'dev.employee2',
            'dev.auditor',
          ],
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

    const execEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-P18-EXEC',
        departmentId: dept01Id,
        positionId,
        fullNameLo: 'ຜູ້ບໍລິຫານ P18',
        fullNameEn: '[PHASE18-TEST] Executive',
        employmentStatus: 'ACTIVE',
        hireDate: new Date('2025-01-10T00:00:00.000Z'),
        isDemoRecord: false,
      },
    });
    execEmpId = execEmp.id;
    const execUser = await prisma.user.create({
      data: {
        employeeId: execEmp.id,
        username: 'p18.executive',
        email: 'p18.executive@lhse.local.invalid',
        displayNameLo: 'ຜູ້ບໍລິຫານ P18',
        displayNameEn: '[PHASE18-TEST] Executive',
        passwordHash: hash,
        passwordUpdatedAt: new Date(),
        isActive: true,
        isDevOnly: true,
      },
    });
    execUserId = execUser.id;
    await prisma.userRole.create({ data: { userId: execUser.id, roleId: execRole.id } });

    const noPiiRole = await prisma.role.create({
      data: {
        organization: { connect: { code: 'LHSE' } },
        code: 'P18_REPORT_NO_PII',
        nameLo: 'ລາຍງານບໍ່ມີສິດ PII/Secret P18',
        nameEn: 'P18 Reporter Without PII or Confidential',
        defaultScope: DataScope.GLOBAL,
        isSystem: false,
        isActive: true,
      },
    });
    await prisma.rolePermission.createMany({
      data: perms.map((p) => ({
        roleId: noPiiRole.id,
        permissionId: p.id,
        dataScope: DataScope.GLOBAL,
      })),
    });

    const noPiiEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-P18-NOPII',
        departmentId: dept01Id,
        positionId,
        fullNameLo: 'ນັກວິເຄາະ P18',
        fullNameEn: '[PHASE18-TEST] No-PII Analyst',
        employmentStatus: 'ACTIVE',
        hireDate: new Date('2025-02-01T00:00:00.000Z'),
        isDemoRecord: false,
      },
    });
    const noPiiUser = await prisma.user.create({
      data: {
        employeeId: noPiiEmp.id,
        username: 'p18.no_pii',
        email: 'p18.no_pii@lhse.local.invalid',
        displayNameLo: 'ນັກວິເຄາະ P18',
        displayNameEn: '[PHASE18-TEST] No-PII Analyst',
        passwordHash: hash,
        passwordUpdatedAt: new Date(),
        isActive: true,
        isDevOnly: true,
      },
    });
    await prisma.userRole.create({ data: { userId: noPiiUser.id, roleId: noPiiRole.id } });

    // Create formula-injection test employees & domain records across DEPT_01 and DEPT_02
    const [injEmp1, injEmp2] = await Promise.all([
      prisma.employee.create({
        data: {
          employeeCode: 'TEST-P18-INJ1',
          departmentId: dept01Id,
          positionId,
          fullNameLo: 'ພະນັກງານທົດສອບ ສະບາຍດີ P18',
          fullNameEn: '=SUM(1,1)',
          employmentStatus: 'ACTIVE',
          hireDate: new Date('2025-03-01T00:00:00.000Z'),
          personalPhone: '020-5555-1801',
          nationalIdMasked: 'LA-****-1801',
          isDemoRecord: false,
        },
      }),
      prisma.employee.create({
        data: {
          employeeCode: 'TEST-P18-INJ2',
          departmentId: dept02Id,
          positionId,
          fullNameLo: 'ພະນັກງານ P18 ພະແນກ 2',
          fullNameEn: '+CMD|calc',
          employmentStatus: 'ACTIVE',
          hireDate: new Date('2025-03-02T00:00:00.000Z'),
          personalPhone: '020-5555-1802',
          nationalIdMasked: 'LA-****-1802',
          isDemoRecord: false,
        },
      }),
    ]);

    const todayStr = getTodayVientianeDateStr();
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    await Promise.all([
      prisma.attendanceDaily.create({
        data: {
          employeeId: injEmp1.id,
          attendanceDate: todayDate,
          departmentIdSnapshot: dept01Id,
          status: 'PRESENT',
          isScheduled: true,
          workedMinutes: 480,
          lateMinutes: 0,
          overtimeMinutes: 30,
          firstInUtc: new Date(`${todayStr}T08:00:00.000+07:00`),
          lastOutUtc: new Date(`${todayStr}T17:30:00.000+07:00`),
          notes: '[PHASE18-TEST] Present row',
        },
      }),
      prisma.attendanceDaily.create({
        data: {
          employeeId: injEmp2.id,
          attendanceDate: todayDate,
          departmentIdSnapshot: dept02Id,
          status: 'LATE',
          isScheduled: true,
          workedMinutes: 465,
          lateMinutes: 15,
          overtimeMinutes: 0,
          firstInUtc: new Date(`${todayStr}T08:15:00.000+07:00`),
          lastOutUtc: new Date(`${todayStr}T17:00:00.000+07:00`),
          notes: '[PHASE18-TEST] Late row',
        },
      }),
      prisma.document.create({
        data: {
          registryNumber: 'DOC-P18-PUB',
          direction: DocumentDirection.INCOMING,
          categoryId: docCatId,
          confidentiality: DocumentConfidentiality.PUBLIC,
          titleLo: '@SUM(1,2) [PHASE18-TEST] ເອກະສານສາທາລະນະ',
          titleEn: '@SUM(1,2) [PHASE18-TEST] Public Document',
          documentDate: todayDate,
          ownerDepartmentId: dept01Id,
          createdByUserId: execUserId,
          createdByEmployeeId: execEmpId,
          status: DocumentStatus.DISPATCHED,
          submittedAtUtc: new Date(Date.now() - 4 * 3_600_000),
          dispatchedAtUtc: new Date(),
        },
      }),
      prisma.document.create({
        data: {
          registryNumber: 'DOC-P18-SEC',
          direction: DocumentDirection.INTERNAL_MEMO,
          categoryId: docCatId,
          confidentiality: DocumentConfidentiality.SECRET,
          titleLo: '[PHASE18-TEST] ເອກະສານລັບສູງສຸດ',
          titleEn: '[PHASE18-TEST] Secret Classified Memo',
          documentDate: todayDate,
          ownerDepartmentId: dept01Id,
          createdByUserId: execUserId,
          createdByEmployeeId: execEmpId,
          status: DocumentStatus.APPROVED,
          submittedAtUtc: new Date(Date.now() - 2 * 3_600_000),
          approvedAtUtc: new Date(),
        },
      }),
      prisma.task.create({
        data: {
          taskCode: 'TEST-P18-TSK-01',
          departmentId: dept01Id,
          statusId: todoStatusId,
          titleLo: 'ວຽກ P18 40%',
          titleEn: '[PHASE18-TEST] Active Progress 40',
          priority: 'HIGH',
          progressPct: 40,
          dueAtUtc: new Date(Date.now() + 86_400_000),
          createdByUserId: execUserId,
          createdByEmployeeId: execEmpId,
        },
      }),
      prisma.task.create({
        data: {
          taskCode: 'TEST-P18-TSK-02',
          departmentId: dept02Id,
          statusId: completedStatusId,
          titleLo: 'ວຽກ P18 100%',
          titleEn: '[PHASE18-TEST] Completed Progress 100',
          priority: 'MEDIUM',
          progressPct: 100,
          dueAtUtc: new Date(Date.now() + 86_400_000),
          completedAtUtc: new Date(),
          createdByUserId: execUserId,
          createdByEmployeeId: execEmpId,
        },
      }),
    ]);

    const room = await prisma.meetingRoom.create({
      data: {
        roomCode: 'RM-P18-01',
        nameLo: 'ຫ້ອງປະຊຸມ P18',
        nameEn: '[PHASE18-TEST] Analytics Hall',
        locationLo: 'ຊັ້ນ 3',
        locationEn: '3rd Floor',
        capacity: 12,
        isActive: true,
        createdByUserId: execUserId,
      },
    });
    roomId = room.id;

    await prisma.roomBooking.create({
      data: {
        bookingCode: 'BK-P18-001',
        roomId,
        occurrenceDateLocal: todayStr,
        departmentId: dept01Id,
        organizerUserId: execUserId,
        organizerEmployeeId: execEmpId,
        titleLo: 'ກອງປະຊຸມ P18',
        titleEn: '[PHASE18-TEST] Metrics Review Meeting',
        startAtUtc: new Date(`${todayStr}T09:00:00.000+07:00`),
        endAtUtc: new Date(`${todayStr}T10:30:00.000+07:00`),
        expectedAttendees: 8,
        status: MeetingBookingStatus.CONFIRMED,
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
    baseUrl = `http://127.0.0.1:${port}/api/v1`;

    const redis = app.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await cleanupTestData(prisma);
        await prisma.$disconnect();
      }
    } finally {
      if (app) {
        const redis = app.get(RedisService).getClient();
        if (redis.status === 'ready') {
          const rlKeys = await redis.keys('rl:*');
          if (rlKeys.length > 0) await redis.del(...rlKeys);
        }
        await app.close();
      }
    }
  });

  async function loginBearer(identifier: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: testPassword, issueBearerToken: true }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { accessToken: string; user: { id: string; employeeId: string | null } };
    };
    return {
      token: json.data.accessToken,
      userId: json.data.user.id,
    };
  }

  function authedJson(token: string, method: string, endpoint: string, body?: unknown) {
    return fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  it('rejects unauthenticated requests (401), blocks unauthorized roles (403), enforces department isolation, PII/ACL/audit boundaries & preview/export parity', async () => {
    expect((await fetch(`${baseUrl}/reports/dashboard`)).status).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/reports/preview`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ templateCode: 'RPT-HR-DIRECTORY' }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/reports/export`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ templateCode: 'RPT-HR-DIRECTORY', format: 'XLSX' }),
        })
      ).status,
    ).toBe(401);

    const [emp, deptHead, hrMgr, noPii, auditor, exec] = await Promise.all([
      loginBearer('dev.employee'),
      loginBearer('dev.depthead'),
      loginBearer('dev.hrmanager'),
      loginBearer('p18.no_pii'),
      loginBearer('dev.auditor'),
      loginBearer('p18.executive'),
    ]);

    // 1. EMPLOYEE has no reports:analytics:* permission
    expect((await authedJson(emp.token, 'GET', '/reports/dashboard')).status).toBe(403);
    expect(
      (
        await authedJson(emp.token, 'POST', '/reports/preview', {
          templateCode: 'RPT-HR-DIRECTORY',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authedJson(emp.token, 'POST', '/reports/export', {
          templateCode: 'RPT-HR-DIRECTORY',
          format: 'XLSX',
        })
      ).status,
    ).toBe(403);

    // 2. DEPT_HEAD (DEPT_01): allowed DEPT_01, rejected on DEPT_02 and Audit report on both preview & export
    const dhDash = await authedJson(deptHead.token, 'GET', '/reports/dashboard');
    expect(dhDash.status).toBe(200);
    const dhDashJson = ((await dhDash.json()) as { data: ReportsDashboardPayload }).data;
    expect(dhDashJson.appliedScope).toBe('DEPARTMENT');
    expect(dhDashJson.departments.map((d) => d.code)).toEqual(['DEPT_01']);

    const dhDept1Preview = await authedJson(deptHead.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-HR-DIRECTORY',
      departmentId: dept01Id,
      q: 'TEST-P18-INJ',
    });
    expect(dhDept1Preview.status).toBe(200);
    const dhDept1Data = ((await dhDept1Preview.json()) as { data: ReportPreviewPayload }).data;
    expect(dhDept1Data.rows.map((r) => r.employeeCode)).toEqual(['TEST-P18-INJ1']);

    expect(
      (
        await authedJson(deptHead.token, 'POST', '/reports/preview', {
          templateCode: 'RPT-HR-DIRECTORY',
          departmentId: dept02Id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authedJson(deptHead.token, 'POST', '/reports/export', {
          templateCode: 'RPT-HR-DIRECTORY',
          departmentId: dept02Id,
          format: 'XLSX',
        })
      ).status,
    ).toBe(403);

    // 3. Audit report (RPT-AUDIT-SECURITY) strictly gated by security:audit:audit
    expect(
      (
        await authedJson(deptHead.token, 'POST', '/reports/preview', {
          templateCode: 'RPT-AUDIT-SECURITY',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authedJson(hrMgr.token, 'POST', '/reports/export', {
          templateCode: 'RPT-AUDIT-SECURITY',
          format: 'PDF',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authedJson(auditor.token, 'POST', '/reports/preview', {
          templateCode: 'RPT-AUDIT-SECURITY',
        })
      ).status,
    ).toBe(200);

    // 4. HR PII column enforcement & M05 Document CONFIDENTIAL/SECRET ACL enforcement
    const noPiiPreview = await authedJson(noPii.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-HR-DIRECTORY',
      q: 'TEST-P18-INJ',
    });
    expect(noPiiPreview.status).toBe(200);
    const noPiiJson = ((await noPiiPreview.json()) as { data: ReportPreviewPayload }).data;
    expect(noPiiJson.template.permittedColumns.some((c) => c.id === 'nationalIdMasked')).toBe(
      false,
    );
    expect(noPiiJson.template.permittedColumns.some((c) => c.id === 'personalPhone')).toBe(false);

    // Explicit request for PII columns throws 403 on both preview & export
    expect(
      (
        await authedJson(noPii.token, 'POST', '/reports/preview', {
          templateCode: 'RPT-HR-DIRECTORY',
          columns: ['employeeCode', 'nationalIdMasked'],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await authedJson(noPii.token, 'POST', '/reports/export', {
          templateCode: 'RPT-HR-DIRECTORY',
          columns: ['employeeCode', 'personalPhone'],
          format: 'XLSX',
        })
      ).status,
    ).toBe(403);

    // Document ACLs: p18.no_pii lacks documents:confidential:view so SECRET doc is excluded; exec sees SECRET
    const [docNoConf, docExec] = await Promise.all([
      authedJson(noPii.token, 'POST', '/reports/preview', {
        templateCode: 'RPT-DOC-REGISTER',
        q: 'DOC-P18-',
      }),
      authedJson(exec.token, 'POST', '/reports/preview', {
        templateCode: 'RPT-DOC-REGISTER',
        q: 'DOC-P18-',
      }),
    ]);
    expect(docNoConf.status).toBe(200);
    expect(docExec.status).toBe(200);
    const docNoConfRegs = (
      (await docNoConf.json()) as { data: ReportPreviewPayload }
    ).data.rows.map((r) => r.registryNumber);
    const docExecRegs = ((await docExec.json()) as { data: ReportPreviewPayload }).data.rows.map(
      (r) => r.registryNumber,
    );
    expect(docNoConfRegs).toContain('DOC-P18-PUB');
    expect(docNoConfRegs).not.toContain('DOC-P18-SEC');
    expect(docExecRegs).toContain('DOC-P18-PUB');
    expect(docExecRegs).toContain('DOC-P18-SEC');

    // Audit security log captured denied RBAC probes
    const deniedEvents = await prisma.securityEvent.findMany({
      where: {
        eventType: {
          in: [
            'RBAC_REPORT_SCOPE_DENIED',
            'RBAC_REPORT_PERMISSION_DENIED',
            'RBAC_REPORT_COLUMN_DENIED',
          ],
        },
        occurredAt: { gte: testStartedAt },
      },
    });
    expect(deniedEvents.length).toBeGreaterThanOrEqual(4);
  });

  it('reconciles preview totals, grouping, sorting with live DB records across M02/M03/M06/M10 and reports honest unimplemented status for M04/M08/M09', async () => {
    const exec = await loginBearer('p18.executive');
    const todayStr = getTodayVientianeDateStr();

    const hrMgr = await loginBearer('dev.hrmanager');

    // Dashboard check
    const dashRes = await authedJson(exec.token, 'GET', '/reports/dashboard');
    expect(dashRes.status).toBe(200);
    const dash = ((await dashRes.json()) as { data: ReportsDashboardPayload }).data;
    expect(dash.templates.length).toBe(12);
    expect(dash.kpis.availableReportsCount).toBe(12);

    // 1. HR Directory: EXECUTIVE lacks hr:pii:read -> succeeds on non-PII columns; HR_MANAGER reads masked PII
    const hrRes = await authedJson(exec.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-HR-DIRECTORY',
      q: 'TEST-P18-INJ',
      columns: ['employeeCode', 'fullNameEn', 'departmentCode', 'employmentStatus'],
      groupBy: 'departmentCode',
      sortBy: 'employeeCode',
      sortDir: 'asc',
    });
    expect(hrRes.status).toBe(200);
    const hrPayload = ((await hrRes.json()) as { data: ReportPreviewPayload }).data;
    expect(hrPayload.totals.rowCount).toBe(2);
    expect(hrPayload.rows.map((r) => r.employeeCode)).toEqual(['TEST-P18-INJ1', 'TEST-P18-INJ2']);
    expect(hrPayload.groupedSummary).toEqual([
      { groupKey: 'DEPT_01', count: 1, numericSums: {} },
      { groupKey: 'DEPT_02', count: 1, numericSums: {} },
    ]);

    const hrPiiRes = await authedJson(hrMgr.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-HR-DIRECTORY',
      q: 'TEST-P18-INJ',
      columns: ['employeeCode', 'fullNameEn', 'departmentCode', 'nationalIdMasked'],
      sortBy: 'employeeCode',
      sortDir: 'asc',
    });
    expect(hrPiiRes.status).toBe(200);
    const hrPiiPayload = ((await hrPiiRes.json()) as { data: ReportPreviewPayload }).data;
    expect(hrPiiPayload.rows[0]!.nationalIdMasked).toBe('LA-****-1801');

    // 2. Attendance Daily, Timesheet & Late/Missing (with configurable permitted columns including overtimeMinutes)
    const attDaily = await authedJson(exec.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-ATT-DAILY',
      from: todayStr,
      to: todayStr,
      q: 'TEST-P18-INJ',
      columns: [
        'attendanceDate',
        'employeeCode',
        'fullName',
        'workedHours',
        'lateMinutes',
        'overtimeMinutes',
        'status',
      ],
    });
    expect(attDaily.status).toBe(200);
    const attDailyPayload = ((await attDaily.json()) as { data: ReportPreviewPayload }).data;
    expect(attDailyPayload.totals.rowCount).toBe(2);
    expect(attDailyPayload.totals.numericSums.lateMinutes).toBe(15);
    expect(attDailyPayload.totals.numericSums.overtimeMinutes).toBe(30);
    expect(attDailyPayload.totals.numericSums.workedHours).toBe(15.75);

    const attTs = await authedJson(exec.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-ATT-TIMESHEET',
      from: todayStr,
      to: todayStr,
      q: 'TEST-P18-INJ',
    });
    expect(attTs.status).toBe(200);
    const attTsPayload = ((await attTs.json()) as { data: ReportPreviewPayload }).data;
    expect(attTsPayload.totals.rowCount).toBe(2);
    expect(attTsPayload.totals.numericSums.presentDays).toBe(1);
    expect(attTsPayload.totals.numericSums.lateDays).toBe(1);

    const attLate = await authedJson(exec.token, 'POST', '/reports/preview', {
      templateCode: 'RPT-ATT-LATE-MISSING',
      from: todayStr,
      to: todayStr,
      q: 'TEST-P18-INJ',
    });
    expect(attLate.status).toBe(200);
    const attLatePayload = ((await attLate.json()) as { data: ReportPreviewPayload }).data;
    expect(attLatePayload.totals.rowCount).toBe(1);
    expect(attLatePayload.rows[0]!.employeeCode).toBe('TEST-P18-INJ2');

    // 3. Task Progress & Meeting Utilization
    const [taskRes, mtgRes] = await Promise.all([
      authedJson(exec.token, 'POST', '/reports/preview', {
        templateCode: 'RPT-TASK-PROGRESS',
        q: 'TEST-P18-TSK',
      }),
      authedJson(exec.token, 'POST', '/reports/preview', {
        templateCode: 'RPT-MEETING-ROOM',
        from: todayStr,
        to: todayStr,
        q: 'BK-P18-001',
      }),
    ]);
    expect(taskRes.status).toBe(200);
    const taskPayload = ((await taskRes.json()) as { data: ReportPreviewPayload }).data;
    expect(taskPayload.totals.rowCount).toBe(2);
    expect(taskPayload.totals.numericSums.progressPct).toBe(140);

    expect(mtgRes.status).toBe(200);
    const mtgPayload = ((await mtgRes.json()) as { data: ReportPreviewPayload }).data;
    expect(mtgPayload.totals.rowCount).toBe(1);
    expect(mtgPayload.totals.numericSums.durationMinutes).toBe(90);

    // 4. Honest deferred status for M04/M08/M09
    const [lvRes, astRes, vehRes] = await Promise.all([
      authedJson(exec.token, 'POST', '/reports/preview', { templateCode: 'RPT-LEAVE-SUMMARY' }),
      authedJson(exec.token, 'POST', '/reports/preview', { templateCode: 'RPT-ASSET-INVENTORY' }),
      authedJson(exec.token, 'POST', '/reports/preview', { templateCode: 'RPT-VEHICLE-USAGE' }),
    ]);
    expect(lvRes.status).toBe(200);
    expect(astRes.status).toBe(200);
    expect(vehRes.status).toBe(200);

    const lvJson = ((await lvRes.json()) as { data: ReportPreviewPayload }).data;
    const astJson = ((await astRes.json()) as { data: ReportPreviewPayload }).data;
    const vehJson = ((await vehRes.json()) as { data: ReportPreviewPayload }).data;
    expect(lvJson.availability).toEqual({
      implemented: false,
      statusCode: 'AWAITING_DOMAIN_PHASE',
      pendingOpenQuestions: ['OQ-LV-01', 'OQ-LV-02', 'OQ-LV-03', 'OQ-LV-04'],
    });
    expect(astJson.availability.statusCode).toBe('AWAITING_DOMAIN_PHASE');
    expect(astJson.availability.pendingOpenQuestions).toEqual(['OQ-AST-01']);
    expect(vehJson.availability.implemented).toBe(true);
    expect(vehJson.availability.statusCode).toBe('ACTIVE');
    expect(vehJson.availability.pendingOpenQuestions).toEqual([]);
  });

  it('neutralizes Excel formula injection payloads (=, +, @) in XLSX exports and embeds NotoSansLao TTF font in PDF exports with ExportLog & AuditLog', async () => {
    const exec = await loginBearer('p18.executive');

    // 1. XLSX Export with '=', '+' payloads and Lao UTF-8 text
    const xlsxHrRes = await authedJson(exec.token, 'POST', '/reports/export', {
      templateCode: 'RPT-HR-DIRECTORY',
      format: 'XLSX',
      locale: 'lo',
      q: 'TEST-P18-INJ',
    });
    expect(xlsxHrRes.status).toBe(200);
    expect(xlsxHrRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBuf = Buffer.from(await xlsxHrRes.arrayBuffer());
    expect(xlsxBuf.subarray(0, 2).toString('utf8')).toBe('PK');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as never);
    const ws = wb.worksheets[0]!;
    const cellValues: string[] = [];
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value !== null && cell.value !== undefined) {
          cellValues.push(String(cell.value));
        }
      });
    });
    expect(cellValues.some((v) => v.includes('ພະນັກງານທົດສອບ ສະບາຍດີ P18'))).toBe(true);
    expect(cellValues).toContain("'=SUM(1,1)");
    expect(cellValues).toContain("'+CMD|calc");
    expect(cellValues.some((v) => v.startsWith('=SUM(1,1)'))).toBe(false);
    expect(cellValues.some((v) => v.startsWith('+CMD|calc'))).toBe(false);

    // Also test '@' trigger in Document Register XLSX
    const xlsxDocRes = await authedJson(exec.token, 'POST', '/reports/export', {
      templateCode: 'RPT-DOC-REGISTER',
      format: 'XLSX',
      locale: 'en',
      q: 'DOC-P18-PUB',
    });
    expect(xlsxDocRes.status).toBe(200);
    const wbDoc = new ExcelJS.Workbook();
    await wbDoc.xlsx.load(Buffer.from(await xlsxDocRes.arrayBuffer()) as never);
    const docCells: string[] = [];
    wbDoc.worksheets[0]!.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value !== null && cell.value !== undefined) {
          docCells.push(String(cell.value));
        }
      });
    });
    expect(docCells.some((v) => v.startsWith("'@SUM(1,2)"))).toBe(true);
    expect(docCells.some((v) => v.startsWith('@SUM(1,2)'))).toBe(false);

    // 2. Lao & English PDF exports verify %PDF-, embedded TTF font (/FontFile2 + NotoSansLao)
    const [pdfLoRes, pdfEnRes] = await Promise.all([
      authedJson(exec.token, 'POST', '/reports/export', {
        templateCode: 'RPT-HR-DIRECTORY',
        format: 'PDF',
        locale: 'lo',
        q: 'TEST-P18-INJ',
      }),
      authedJson(exec.token, 'POST', '/reports/export', {
        templateCode: 'RPT-MEETING-ROOM',
        format: 'PDF',
        locale: 'en',
        q: 'BK-P18-001',
      }),
    ]);
    expect(pdfLoRes.status).toBe(200);
    expect(pdfLoRes.headers.get('content-type')).toContain('application/pdf');
    const pdfLoBuf = Buffer.from(await pdfLoRes.arrayBuffer());
    expect(pdfLoBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const pdfLatin = pdfLoBuf.toString('latin1');
    expect(pdfLatin).toContain('/FontFile2');
    expect(pdfLatin).toMatch(/NotoSansLao/i);

    expect(pdfEnRes.status).toBe(200);
    const pdfEnBuf = Buffer.from(await pdfEnRes.arrayBuffer());
    expect(pdfEnBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const [exportLogs, auditLogs] = await Promise.all([
      prisma.exportLog.findMany({
        where: { moduleCode: 'M13', userId: exec.userId, createdAt: { gte: testStartedAt } },
      }),
      prisma.auditLog.findMany({
        where: {
          moduleCode: 'M13',
          actorUserId: exec.userId,
          action: 'EXPORT',
          occurredAt: { gte: testStartedAt },
        },
      }),
    ]);
    expect(exportLogs.length).toBeGreaterThanOrEqual(4);
    expect(auditLogs.length).toBeGreaterThanOrEqual(4);
  });

  it('executes BullMQ background report jobs end-to-end, enforces job download ACLs, and validates authorized scheduled report deliveries', async () => {
    const [exec, deptHead, deptHead2, hrMgr, emp] = await Promise.all([
      loginBearer('p18.executive'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.hrmanager'),
      loginBearer('dev.employee'),
    ]);

    // 1. Trigger BullMQ background job and poll until COMPLETED
    const queueRes = await authedJson(exec.token, 'POST', '/reports/run', {
      templateCode: 'RPT-ATT-DAILY',
      format: 'XLSX',
      locale: 'en',
      mode: 'BACKGROUND',
      q: 'TEST-P18-INJ',
    });
    expect(queueRes.status).toBe(200);
    let job = ((await queueRes.json()) as { data: ReportJobRowDto }).data;
    expect(job.isBackground).toBe(true);

    const deadline = Date.now() + 20_000;
    while ((job.status === 'PENDING' || job.status === 'PROCESSING') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      const pollRes = await authedJson(exec.token, 'GET', `/reports/jobs/${job.id}`);
      expect(pollRes.status).toBe(200);
      job = ((await pollRes.json()) as { data: ReportJobRowDto }).data;
    }
    expect(job.status).toBe('COMPLETED');
    expect(job.canDownload).toBe(true);
    expect(job.totalRows).toBe(2);

    // Download generated private file
    const dlRes = await authedJson(exec.token, 'GET', `/reports/jobs/${job.id}/download`);
    expect(dlRes.status).toBe(200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(dlBuf.subarray(0, 2).toString('utf8')).toBe('PK');

    // Non-owner dept head cannot download or retry exec's global job
    expect(
      (await authedJson(deptHead2.token, 'GET', `/reports/jobs/${job.id}/download`)).status,
    ).toBe(403);
    expect(
      (await authedJson(deptHead2.token, 'POST', `/reports/jobs/${job.id}/retry`)).status,
    ).toBe(403);

    // 2. Scheduled report authorization checks:
    // Reject schedule including unauthorized recipient (dev.employee lacks reports:analytics:view)
    const badRecRes = await authedJson(exec.token, 'POST', '/reports/schedules', {
      templateCode: 'RPT-TASK-PROGRESS',
      titleLo: '[PHASE18-TEST] Invalid Recipient Schedule',
      titleEn: '[PHASE18-TEST] Invalid Recipient Schedule',
      frequency: 'WEEKLY',
      dayOfWeek: 1,
      timeLocal: '08:30',
      format: 'PDF',
      locale: 'en',
      departmentId: dept01Id,
      recipientUserIds: [emp.userId],
    });
    expect(badRecRes.status).toBe(403);

    // Reject audit schedule targeting HR manager lacking security:audit:audit
    const badAuditRecRes = await authedJson(exec.token, 'POST', '/reports/schedules', {
      templateCode: 'RPT-AUDIT-SECURITY',
      titleLo: '[PHASE18-TEST] Unauthorized Audit Recipient',
      titleEn: '[PHASE18-TEST] Unauthorized Audit Recipient',
      frequency: 'DAILY',
      timeLocal: '07:00',
      format: 'XLSX',
      locale: 'en',
      recipientUserIds: [hrMgr.userId],
    });
    expect(badAuditRecRes.status).toBe(403);

    // Reject Dept Head (DEPT_01) scheduling report for DEPT_02
    const badScopeSched = await authedJson(deptHead.token, 'POST', '/reports/schedules', {
      templateCode: 'RPT-TASK-PROGRESS',
      titleLo: '[PHASE18-TEST] Cross-Dept Schedule',
      titleEn: '[PHASE18-TEST] Cross-Dept Schedule',
      frequency: 'DAILY',
      timeLocal: '09:00',
      format: 'XLSX',
      locale: 'lo',
      departmentId: dept02Id,
      recipientUserIds: [deptHead.userId],
    });
    expect(badScopeSched.status).toBe(403);

    // Create valid schedule for DEPT_01 Tasks -> triggers run-now + notification delivery
    const createSchedRes = await authedJson(exec.token, 'POST', '/reports/schedules', {
      templateCode: 'RPT-TASK-PROGRESS',
      titleLo: '[PHASE18-TEST] ສະຫຼຸບວຽກພະແນກ 01',
      titleEn: '[PHASE18-TEST] Weekly DEPT_01 Task Progress',
      frequency: 'WEEKLY',
      dayOfWeek: 1,
      timeLocal: '08:30',
      format: 'PDF',
      locale: 'lo',
      departmentId: dept01Id,
      q: 'TEST-P18-TSK',
      recipientUserIds: [deptHead.userId],
    });
    expect(createSchedRes.status).toBe(201);
    const createdSched = ((await createSchedRes.json()) as { data: ReportScheduleDto }).data;
    expect(createdSched.scheduleCode).toMatch(/^RPTS-/);
    expect(createdSched.isActive).toBe(true);

    const runNowRes = await authedJson(
      exec.token,
      'POST',
      `/reports/schedules/${createdSched.id}/run-now`,
    );
    expect(runNowRes.status).toBe(200);
    const runNowJob = ((await runNowRes.json()) as { data: ReportJobRowDto }).data;
    expect(runNowJob.status).toBe('COMPLETED');
    expect(runNowJob.totalRows).toBe(1);

    const dhNotifications = await prisma.notification.findMany({
      where: {
        userId: deptHead.userId,
        moduleCode: 'M13',
        createdAt: { gte: testStartedAt },
      },
    });
    expect(dhNotifications.length).toBeGreaterThanOrEqual(1);

    const patchSchedRes = await authedJson(
      exec.token,
      'PATCH',
      `/reports/schedules/${createdSched.id}`,
      { isActive: false, timeLocal: '09:45' },
    );
    expect(patchSchedRes.status).toBe(200);
    const patched = ((await patchSchedRes.json()) as { data: ReportScheduleDto }).data;
    expect(patched.isActive).toBe(false);
    expect(patched.timeLocal).toBe('09:45');

    const delSchedRes = await authedJson(
      exec.token,
      'DELETE',
      `/reports/schedules/${createdSched.id}`,
    );
    expect(delSchedRes.status).toBe(200);

    // Search integration hits /reports for authorized users
    const searchRes = await authedJson(exec.token, 'GET', '/search?q=Reports');
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { data: { results: Array<{ route: string }> } };
    expect(searchJson.data.results.some((r) => r.route === '/reports')).toBe(true);
  }, 45000);
});

import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataScope, PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { getTodayVientianeDateStr } from '@moffice/config';
import type { MasterDashboardPayload } from '@moffice/types';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 17 Enterprise Master Dashboard (M01): Variants, Anti-Disclosure, Formula Reconciliation, Cross-Filtering & Exports', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  const testPassword = 'Phase17Test!Password9';
  const testStartedAt = new Date();

  let dept01Id = '';
  let dept02Id = '';
  let execEmpId = '';
  let todoStatusId = '';
  let completedStatusId = '';

  async function cleanupTestData(client: PrismaClient) {
    const taskRows = await client.task.findMany({
      where: { taskCode: { startsWith: 'TEST-P17-' } },
      select: { id: true },
    });
    const taskIds = taskRows.map((t) => t.id);

    const empRows = await client.employee.findMany({
      where: { employeeCode: { in: ['TEST-P17-EXEC', 'TEST-P17-MIN'] } },
      select: { id: true },
    });
    const empIds = empRows.map((e) => e.id);

    await client.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        if (taskIds.length > 0) {
          await tx.taskActivity.deleteMany({ where: { taskId: { in: taskIds } } });
          await tx.taskAssignee.deleteMany({ where: { taskId: { in: taskIds } } });
          await tx.task.deleteMany({ where: { id: { in: taskIds } } });
        }
        if (empIds.length > 0) {
          await tx.attendanceDaily.deleteMany({ where: { employeeId: { in: empIds } } });
        }
        await tx.exportLog.deleteMany({
          where: { moduleCode: 'M01', createdAt: { gte: testStartedAt } },
        });
        await tx.userRole.deleteMany({
          where: { user: { username: { in: ['p17.executive', 'p17.minimal'] } } },
        });
        await tx.user.deleteMany({
          where: { username: { in: ['p17.executive', 'p17.minimal'] } },
        });
      },
      { timeout: 25000 },
    );

    await client.rolePermission.deleteMany({
      where: { role: { code: 'P17_VIEW_ONLY' } },
    });
    await client.role.deleteMany({
      where: { code: 'P17_VIEW_ONLY' },
    });
    await client.employee.deleteMany({
      where: { employeeCode: { in: ['TEST-P17-EXEC', 'TEST-P17-MIN'] } },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);
    await cleanupTestData(prisma);

    const [depts, positions, execRole, masterViewPerm, statuses] = await Promise.all([
      prisma.department.findMany({
        where: { code: { in: ['DEPT_01', 'DEPT_02'] }, deletedAt: null },
        select: { id: true, code: true },
      }),
      prisma.position.findFirstOrThrow({
        where: { deletedAt: null },
        select: { id: true },
      }),
      prisma.role.findUniqueOrThrow({ where: { code: 'EXECUTIVE' } }),
      prisma.permission.findUniqueOrThrow({ where: { code: 'master:dashboard:view' } }),
      prisma.taskStatusConfig.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
    ]);

    dept01Id = depts.find((d) => d.code === 'DEPT_01')!.id;
    dept02Id = depts.find((d) => d.code === 'DEPT_02')!.id;
    todoStatusId = statuses.find((s) => s.category === 'TODO')!.id;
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

    // Synthetic Executive account matching seeded EXECUTIVE role
    const execEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-P17-EXEC',
        departmentId: dept01Id,
        positionId: positions.id,
        fullNameLo: 'ຜູ້ບໍລິຫານທົດສອບ P17',
        fullNameEn: '[PHASE17-TEST] Executive',
        employmentStatus: 'ACTIVE',
        hireDate: new Date('2025-01-10T00:00:00.000Z'),
        isDemoRecord: false,
      },
    });
    execEmpId = execEmp.id;
    const execUser = await prisma.user.create({
      data: {
        employeeId: execEmp.id,
        username: 'p17.executive',
        email: 'p17.executive@lhse.local.invalid',
        displayNameLo: 'ຜູ້ບໍລິຫານທົດສອບ P17',
        displayNameEn: '[PHASE17-TEST] Executive',
        passwordHash: hash,
        passwordUpdatedAt: new Date(),
        isActive: true,
        isDevOnly: true,
      },
    });
    await prisma.userRole.create({
      data: { userId: execUser.id, roleId: execRole.id },
    });

    // Minimal role holding master:dashboard:view GLOBAL ONLY (no docs/tasks/approvals/devices/export)
    const minRole = await prisma.role.create({
      data: {
        organization: { connect: { code: 'LHSE' } },
        code: 'P17_VIEW_ONLY',
        nameLo: 'ທົດສອບ M01 ເທົ່ານັ້ນ',
        nameEn: 'P17 Master View Only',
        defaultScope: DataScope.GLOBAL,
        isSystem: false,
        isActive: true,
      },
    });
    await prisma.rolePermission.create({
      data: {
        roleId: minRole.id,
        permissionId: masterViewPerm.id,
        dataScope: DataScope.GLOBAL,
      },
    });
    const minEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-P17-MIN',
        departmentId: dept01Id,
        positionId: positions.id,
        fullNameLo: 'ຜູ້ໃຊ້ສິດຈຳກັດ P17',
        fullNameEn: '[PHASE17-TEST] Minimal M01 User',
        employmentStatus: 'ACTIVE',
        hireDate: new Date('2025-01-10T00:00:00.000Z'),
        isDemoRecord: false,
      },
    });
    const minUser = await prisma.user.create({
      data: {
        employeeId: minEmp.id,
        username: 'p17.minimal',
        email: 'p17.minimal@lhse.local.invalid',
        displayNameLo: 'ຜູ້ໃຊ້ສິດຈຳກັດ P17',
        displayNameEn: '[PHASE17-TEST] Minimal M01 User',
        passwordHash: hash,
        passwordUpdatedAt: new Date(),
        isActive: true,
        isDevOnly: true,
      },
    });
    await prisma.userRole.create({
      data: { userId: minUser.id, roleId: minRole.id },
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
      data: {
        accessToken: string;
        user: {
          id: string;
          employeeId: string | null;
          departmentId: string | null;
          username: string;
        };
      };
    };
    return {
      accessToken: json.data.accessToken,
      userId: json.data.user.id,
      employeeId: json.data.user.employeeId,
      departmentId: json.data.user.departmentId,
    };
  }

  async function getDashboard(token: string, query = '') {
    return fetch(`${baseUrl}/master-dashboard/dashboard${query ? `?${query}` : ''}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  }

  it('rejects unauthenticated requests (401) and enforces strict role variant + department anti-disclosure across all 5 variants', async () => {
    const unauthGet = await fetch(`${baseUrl}/master-dashboard/dashboard`);
    expect(unauthGet.status).toBe(401);
    const unauthPost = await fetch(`${baseUrl}/master-dashboard/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(unauthPost.status).toBe(401);

    const [emp, deptHead, hrMgr, itAdmin, exec, minimal] = await Promise.all([
      loginBearer('dev.employee'),
      loginBearer('dev.depthead'),
      loginBearer('dev.hrmanager'),
      loginBearer('dev.itadmin'),
      loginBearer('p17.executive'),
      loginBearer('p17.minimal'),
    ]);

    // 1. EMPLOYEE -> PERSONAL only, rejects EXECUTIVE/DEPT_HEAD/HR/IT_HEALTH & departmentId
    const empRes = await getDashboard(emp.accessToken);
    expect(empRes.status).toBe(200);
    const empJson = (await empRes.json()) as { data: MasterDashboardPayload };
    expect(empJson.data.activeVariant).toBe('PERSONAL');
    expect(empJson.data.allowedVariants).toEqual(['PERSONAL']);
    expect(empJson.data.appliedScope).toBe('OWN');
    expect(empJson.data.systemHealth).toBeNull();
    expect(empJson.data.kpis.find((k) => k.key === 'total-employees')?.value).toBe(1);
    expect(empJson.data.kpis.find((k) => k.key === 'device-health')?.authorized).toBe(false);
    expect(empJson.data.kpis.find((k) => k.key === 'device-health')?.value).toBeNull();

    for (const badVar of ['EXECUTIVE', 'DEPT_HEAD', 'HR', 'IT_HEALTH']) {
      const denied = await getDashboard(emp.accessToken, `variant=${badVar}`);
      expect(denied.status).toBe(403);
    }
    const empDeptProbe = await getDashboard(
      emp.accessToken,
      `variant=PERSONAL&departmentId=${dept01Id}`,
    );
    expect(empDeptProbe.status).toBe(403);

    const empBadExport = await fetch(`${baseUrl}/master-dashboard/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp.accessToken}`,
      },
      body: JSON.stringify({ variant: 'EXECUTIVE', format: 'xlsx', locale: 'en' }),
    });
    expect(empBadExport.status).toBe(403);

    // 2. DEPT_HEAD -> DEPT_HEAD locked to assigned DEPT_01, rejects DEPT_02 and EXECUTIVE/IT_HEALTH
    const dhRes = await getDashboard(deptHead.accessToken);
    expect(dhRes.status).toBe(200);
    const dhJson = (await dhRes.json()) as { data: MasterDashboardPayload };
    expect(dhJson.data.activeVariant).toBe('DEPT_HEAD');
    expect(dhJson.data.appliedScope).toBe('DEPARTMENT');
    expect(dhJson.data.departments.map((d) => d.code)).toEqual(['DEPT_01']);

    expect((await getDashboard(deptHead.accessToken, `departmentId=${dept02Id}`)).status).toBe(403);
    expect((await getDashboard(deptHead.accessToken, 'variant=EXECUTIVE')).status).toBe(403);
    expect((await getDashboard(deptHead.accessToken, 'variant=IT_HEALTH')).status).toBe(403);

    // 3. HR_MANAGER -> HR default
    const hrRes = await getDashboard(hrMgr.accessToken);
    expect(hrRes.status).toBe(200);
    const hrJson = (await hrRes.json()) as { data: MasterDashboardPayload };
    expect(hrJson.data.activeVariant).toBe('HR');
    expect(hrJson.data.appliedScope).toBe('GLOBAL');
    expect((await getDashboard(hrMgr.accessToken, 'variant=EXECUTIVE')).status).toBe(403);

    // 4. IT_ADMIN -> IT_HEALTH default with infra, security, and biometric devices authorized
    const itRes = await getDashboard(itAdmin.accessToken);
    expect(itRes.status).toBe(200);
    const itJson = (await itRes.json()) as { data: MasterDashboardPayload };
    expect(itJson.data.activeVariant).toBe('IT_HEALTH');
    expect(itJson.data.systemHealth).toBeTruthy();
    expect(itJson.data.systemHealth?.checks.database.status).toBe('up');
    expect(itJson.data.systemHealth?.checks.redis.status).toBe('up');
    expect(itJson.data.systemHealth?.checks.queue.status).toBe('up');
    expect(itJson.data.systemHealth?.checks.storage.status).toBe('up');
    expect(itJson.data.systemHealth?.identityAndSecurity.authorized).toBe(true);
    expect(itJson.data.systemHealth?.biometricDevices.authorized).toBe(true);

    // 5. EXECUTIVE -> EXECUTIVE default with GLOBAL scope + allowed switch to DEPT_HEAD filtered to DEPT_02
    const execRes = await getDashboard(exec.accessToken);
    expect(execRes.status).toBe(200);
    const execJson = (await execRes.json()) as { data: MasterDashboardPayload };
    expect(execJson.data.activeVariant).toBe('EXECUTIVE');
    expect(execJson.data.appliedScope).toBe('GLOBAL');

    const execDeptSwitch = await getDashboard(
      exec.accessToken,
      `variant=DEPT_HEAD&departmentId=${dept02Id}`,
    );
    expect(execDeptSwitch.status).toBe(200);
    const execDeptJson = (await execDeptSwitch.json()) as { data: MasterDashboardPayload };
    expect(execDeptJson.data.activeVariant).toBe('DEPT_HEAD');
    expect(execDeptJson.data.departments.map((d) => d.code)).toEqual(['DEPT_02']);

    // 6. Minimal master:dashboard:view user receives 0 cross-module leakage & 403 export
    const minRes = await getDashboard(minimal.accessToken);
    expect(minRes.status).toBe(200);
    const minJson = (await minRes.json()) as { data: MasterDashboardPayload };
    expect(minJson.data.kpis.find((k) => k.key === 'incoming-outgoing-docs')?.authorized).toBe(
      false,
    );
    expect(minJson.data.kpis.find((k) => k.key === 'incoming-outgoing-docs')?.value).toBeNull();
    expect(minJson.data.kpis.find((k) => k.key === 'open-completed-tasks')?.authorized).toBe(false);
    expect(minJson.data.kpis.find((k) => k.key === 'pending-approvals')?.authorized).toBe(false);
    expect(minJson.data.canExport).toBe(false);

    const minExport = await fetch(`${baseUrl}/master-dashboard/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${minimal.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(minExport.status).toBe(403);

    // SecurityEvent audit trail logged denied probes
    const secEvents = await prisma.securityEvent.findMany({
      where: {
        eventType: { in: ['RBAC_MASTER_VARIANT_DENIED', 'RBAC_MASTER_SCOPE_DENIED'] },
        occurredAt: { gte: testStartedAt },
      },
    });
    expect(secEvents.length).toBeGreaterThanOrEqual(4);
  });

  it('reconciles KPIs & formulas mathematically against DB mutations, handles 0-denominators cleanly, surfaces M04/M08/M09 honesty, and produces valid exports', async () => {
    const exec = await loginBearer('p17.executive');
    const todayStr = getTodayVientianeDateStr();
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const earlierTodayUtc = new Date(`${todayStr}T00:00:05.000+07:00`);

    // Ensure known AttendanceDaily row for synthetic exec user today
    await prisma.attendanceDaily.upsert({
      where: { employeeId_attendanceDate: { employeeId: execEmpId, attendanceDate: todayDate } },
      update: {
        departmentIdSnapshot: dept01Id,
        status: 'PRESENT',
        isScheduled: true,
        firstInUtc: new Date(),
      },
      create: {
        employeeId: execEmpId,
        attendanceDate: todayDate,
        departmentIdSnapshot: dept01Id,
        status: 'PRESENT',
        isScheduled: true,
        firstInUtc: new Date(),
      },
    });

    // Create 1 open overdue task earlier today (Asia/Vientiane) in DEPT_01
    const createdTask = await prisma.task.create({
      data: {
        taskCode: 'TEST-P17-TASK-01',
        departmentId: dept01Id,
        statusId: todoStatusId,
        titleLo: 'ວຽກທົດສອບ P17',
        titleEn: '[PHASE17-TEST] Live Dashboard Sync Task',
        priority: 'HIGH',
        dueAtUtc: earlierTodayUtc,
        createdByUserId: exec.userId,
        createdByEmployeeId: execEmpId,
      },
    });

    // Call TODAY dashboard and reconcile HR + Attendance + Tasks against live Prisma counts
    const res1 = await getDashboard(exec.accessToken, 'periodPreset=TODAY');
    expect(res1.status).toBe(200);
    const d1 = ((await res1.json()) as { data: MasterDashboardPayload }).data;

    const [dbEmpCount, dbDeptCount, dbDailyToday] = await Promise.all([
      prisma.employee.count({ where: { deletedAt: null } }),
      prisma.department.count({ where: { deletedAt: null, isActive: true } }),
      prisma.attendanceDaily.findMany({
        where: { attendanceDate: todayDate },
        select: { status: true, isScheduled: true, firstInUtc: true },
      }),
    ]);

    expect(d1.kpis.find((k) => k.key === 'total-employees')?.value).toBe(dbEmpCount);
    expect(d1.kpis.find((k) => k.key === 'active-departments')?.value).toBe(dbDeptCount);

    const expectedPresent = dbDailyToday.filter((r) => r.status === 'PRESENT').length;
    const expectedLate = dbDailyToday.filter((r) => r.status === 'LATE').length;
    const expectedScheduled = dbDailyToday.filter((r) => r.isScheduled).length;
    const expectedNotDue = dbDailyToday.filter((r) => r.status === 'NOT_YET_DUE').length;
    const expectedTrip = dbDailyToday.filter((r) => r.status === 'BUSINESS_TRIP').length;

    expect(d1.kpis.find((k) => k.key === 'on-time-employees')?.value).toBe(expectedPresent);
    expect(d1.kpis.find((k) => k.key === 'late-employees')?.value).toBe(expectedLate);
    expect(d1.kpis.find((k) => k.key === 'scheduled-employees')?.value).toBe(expectedScheduled);

    const attFormula1 = d1.formulas.find((f) => f.key === 'attendance-rate')!;
    const expectedElig = Math.max(0, expectedScheduled - expectedNotDue);
    const expectedNum = expectedPresent + expectedLate + expectedTrip;
    expect(attFormula1.numerator).toBe(expectedNum);
    expect(attFormula1.denominator).toBe(expectedElig);
    expect(attFormula1.resultPercent).toBe(
      expectedElig > 0 ? Math.round((expectedNum / expectedElig) * 1000) / 10 : 0,
    );

    // Live mutation: flip exec employee today PRESENT -> LATE, and mark test task COMPLETED
    await Promise.all([
      prisma.attendanceDaily.update({
        where: { employeeId_attendanceDate: { employeeId: execEmpId, attendanceDate: todayDate } },
        data: { status: 'LATE' },
      }),
      prisma.task.update({
        where: { id: createdTask.id },
        data: { statusId: completedStatusId, completedAtUtc: new Date(), progressPct: 100 },
      }),
    ]);

    // Check THIS_WEEK window (which includes yesterdayUtc + todayDate) before vs after task completion
    const weekRes = await getDashboard(exec.accessToken, 'periodPreset=THIS_WEEK');
    expect(weekRes.status).toBe(200);
    const dWeek = ((await weekRes.json()) as { data: MasterDashboardPayload }).data;
    expect(dWeek.kpis.find((k) => k.key === 'late-employees')?.value).toBeGreaterThanOrEqual(
      expectedLate + 1,
    );
    expect(dWeek.charts.taskProgress.summary.completed).toBeGreaterThanOrEqual(1);

    // Cross-filter M06 shows only M06 rows in operational feed
    const cfRes = await getDashboard(
      exec.accessToken,
      `periodPreset=CUSTOM&from=2025-01-01&to=2030-12-31&crossFilterKey=module&crossFilterValue=M06`,
    );
    expect(cfRes.status).toBe(200);
    const cfData = ((await cfRes.json()) as { data: MasterDashboardPayload }).data;
    expect(cfData.feedTable.items.length).toBeGreaterThanOrEqual(1);
    expect(cfData.feedTable.items.every((row) => row.sourceModule === 'M06')).toBe(true);
    expect(cfData.feedTable.items.some((row) => row.referenceCode === 'TEST-P17-TASK-01')).toBe(
      true,
    );

    // Zero-denominator protection on empty future period -> clean 0 (no NaN / Infinity)
    const emptyRes = await getDashboard(
      exec.accessToken,
      'periodPreset=CUSTOM&from=2099-01-01&to=2099-01-02',
    );
    expect(emptyRes.status).toBe(200);
    const emptyData = ((await emptyRes.json()) as { data: MasterDashboardPayload }).data;
    expect(emptyData.charts.attendanceTrend.attendanceRatePercent).toBe(0);
    expect(emptyData.charts.taskProgress.summary.completionRatePct).toBe(0);
    expect(emptyData.formulas.every((f) => Number.isFinite(f.resultValue ?? 0))).toBe(true);

    // Invalid custom date range rejected cleanly
    expect(
      (await getDashboard(exec.accessToken, 'periodPreset=CUSTOM&from=2026-05-10&to=2026-05-01'))
        .status,
    ).toBe(400);

    // All 6 period presets succeed
    for (const preset of ['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'THIS_QUARTER', 'THIS_YEAR']) {
      const pRes = await getDashboard(exec.accessToken, `periodPreset=${preset}`);
      expect(pRes.status).toBe(200);
      const pJson = ((await pRes.json()) as { data: MasterDashboardPayload }).data;
      expect(pJson.period.preset).toBe(preset);
      expect(pJson.period.previousFrom <= pJson.period.previousTo).toBe(true);
    }

    // Honest availability of unimplemented modules M04/M08 vs active M09
    expect(d1.moduleAvailability.M04.implemented).toBe(false);
    expect(d1.moduleAvailability.M04.statusCode).toBe('AWAITING_DOMAIN_PHASE');
    expect(d1.moduleAvailability.M04.pendingOpenQuestions).toContain('OQ-LV-01');
    expect(d1.moduleAvailability.M08.implemented).toBe(false);
    expect(d1.moduleAvailability.M08.pendingOpenQuestions).toEqual(['OQ-AST-01']);
    expect(d1.moduleAvailability.M09.implemented).toBe(true);
    expect(d1.moduleAvailability.M09.statusCode).toBe('ACTIVE');
    expect(d1.moduleAvailability.M09.pendingOpenQuestions).toEqual([]);
    expect(d1.kpis.find((k) => k.key === 'total-assigned-assets')?.value).toBeNull();
    expect(typeof d1.kpis.find((k) => k.key === 'available-vehicles')?.value).toBe('number');

    // Global Search surfaces M01 Master Dashboard route
    const searchRes = await fetch(`${baseUrl}/search?q=Master`, {
      headers: { authorization: `Bearer ${exec.accessToken}` },
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      data: { results: Array<{ route: string; moduleCode: string }> };
    };
    expect(
      searchJson.data.results.some((r) => r.route === '/dashboard' && r.moduleCode === 'M01'),
    ).toBe(true);

    // Exports (.xlsx PK magic bytes & .pdf %PDF-)
    const xlsxRes = await fetch(`${baseUrl}/master-dashboard/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${exec.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en', periodPreset: 'THIS_MONTH' }),
    });
    expect(xlsxRes.status).toBe(200);
    const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(xlsxBytes[0]).toBe(0x50);
    expect(xlsxBytes[1]).toBe(0x4b);

    const pdfRes = await fetch(`${baseUrl}/master-dashboard/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${exec.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo', periodPreset: 'THIS_MONTH' }),
    });
    expect(pdfRes.status).toBe(200);
    const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('latin1', 0, 5);
    expect(pdfText).toBe('%PDF-');

    const exportLogs = await prisma.exportLog.findMany({
      where: { moduleCode: 'M01', createdAt: { gte: testStartedAt } },
    });
    expect(exportLogs.length).toBeGreaterThanOrEqual(2);
  });
});

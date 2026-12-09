import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ApprovalRequestType,
  EmploymentStatus,
  PrismaClient,
  WorkflowApproverType,
  WorkflowStepExecutionMode,
} from '@prisma/client';
import { ApprovalEngineService } from '../../apps/api/src/modules/approvals/approval-engine.service';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { APPROVED_LEAVE_INTEGRATION } from '../../apps/api/src/modules/attendance/interfaces/approved-leave.port';
import type { ApprovedLeaveIntegrationPort } from '../../apps/api/src/modules/attendance/interfaces/approved-leave.port';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase B: Leave Management (M04), Attendance Bridge, HR KPI Evaluation & RBAC Isolation', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  const testPassword = 'PhaseBTest!Password9';

  function findFutureWeekdays(startOffsetDays: number, count: number): string[] {
    const out: string[] = [];
    let offset = startOffsetDays;
    while (out.length < count && offset < startOffsetDays + 45) {
      const dt = new Date(Date.now() + offset * 86_400_000);
      const dateStr = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone: 'Asia/Vientiane',
      }).format(dt);
      const dow = new Date(`${dateStr}T00:00:00.000Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) {
        out.push(dateStr);
      }
      offset += 1;
    }
    return out;
  }

  async function cleanupTestData(client: PrismaClient) {
    const testLeaveReqs = await client.leaveRequest.findMany({
      where: {
        OR: [
          { reasonEn: { contains: '[PHASEB-TEST]' } },
          { reasonLo: { contains: '[PHASEB-TEST]' } },
        ],
      },
      select: { id: true },
    });
    const testReqIds = testLeaveReqs.map((r) => r.id);

    await client.overtimeRequest.deleteMany({
      where: {
        OR: [
          { reasonEn: { contains: '[PHASEB-TEST]' } },
          { reasonLo: { contains: '[PHASEB-TEST]' } },
        ],
      },
    });
    await client.attendanceDaily.deleteMany({
      where: { attendanceDate: { gte: new Date('2028-01-01T00:00:00Z') } },
    });
    await client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
      await tx.attendanceRawLog.deleteMany({
        where: { punchTimeUtc: { gte: new Date('2028-01-01T00:00:00Z') } },
      });
    });
    await client.holiday.deleteMany({
      where: { nameEn: { contains: '[PHASEB-TEST]' } },
    });
    await client.holidayCalendar.deleteMany({
      where: { code: { startsWith: 'TEST-CAL-PB' } },
    });
    await client.leaveEntitlement.deleteMany({
      where: {
        OR: [{ note: { contains: '[PHASEB-TEST]' } }, { year: { gt: 2027 } }],
      },
    });

    if (testReqIds.length > 0) {
      await client.leaveBalanceLedger.deleteMany({
        where: { leaveRequestId: { in: testReqIds } },
      });
      await client.leaveRequestAttachment.deleteMany({
        where: { leaveRequestId: { in: testReqIds } },
      });
      await client.leaveRequest.deleteMany({
        where: { id: { in: testReqIds } },
      });
    }

    await client.leaveBalanceLedger.deleteMany({
      where: { reason: { contains: '[PHASEB-TEST]' } },
    });

    await client.kpiEvaluationItem.deleteMany({
      where: {
        evaluation: {
          OR: [
            { cycle: { cycleCode: { startsWith: 'TEST-PB-' } } },
            { employeeComment: { contains: '[PHASEB-TEST]' } },
            { managerComment: { contains: '[PHASEB-TEST]' } },
          ],
        },
      },
    });
    await client.kpiEvaluation.deleteMany({
      where: {
        OR: [
          { cycle: { cycleCode: { startsWith: 'TEST-PB-' } } },
          { employeeComment: { contains: '[PHASEB-TEST]' } },
          { managerComment: { contains: '[PHASEB-TEST]' } },
        ],
      },
    });
    await client.kpiMetricTemplate.deleteMany({
      where: { cycle: { cycleCode: { startsWith: 'TEST-PB-' } } },
    });
    await client.kpiCycle.deleteMany({
      where: { cycleCode: { startsWith: 'TEST-PB-' } },
    });

    const workflows = await client.workflowInstance.findMany({
      where: {
        OR: [
          { titleEn: { contains: '[PHASEB-TEST]' } },
          { summaryEn: { contains: '[PHASEB-TEST]' } },
          { contextJson: { path: ['cycleCode'], string_starts_with: 'TEST-PB-' } },
          ...(testReqIds.length > 0 ? [{ subjectId: { in: testReqIds } }] : []),
          { subjectId: '00000000-0000-4000-8000-000000000101' },
        ],
      },
      select: { id: true },
    });
    if (workflows.length > 0) {
      const wfIds = workflows.map((w) => w.id);
      await client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.approvalAction.deleteMany({ where: { instanceId: { in: wfIds } } });
        await tx.workflowInstanceTask.deleteMany({ where: { instanceId: { in: wfIds } } });
        await tx.workflowInstance.deleteMany({ where: { id: { in: wfIds } } });
      });
    }

    await client.leavePolicy.deleteMany({
      where: { code: { startsWith: 'POL-TEST-PB' } },
    });
    await client.leaveType.deleteMany({
      where: { code: { startsWith: 'TEST_PB_' } },
    });
    await client.notification.deleteMany({
      where: {
        moduleCode: { in: ['M04', 'M02'] },
        messageEn: { contains: '[PHASEB-TEST]' },
      },
    });
    await client.leaveBalanceLedger.deleteMany({
      where: { leaveBalance: { year: { gt: 2027 } } },
    });
    await client.leaveBalance.deleteMany({
      where: { year: { gt: 2027 } },
    });
    const testWfDefs = await client.workflowDefinition.findMany({
      where: { code: { startsWith: 'TEST-WF-PB' } },
      select: { id: true },
    });
    if (testWfDefs.length > 0) {
      const defIds = testWfDefs.map((d) => d.id);
      await client.workflowDefinition.updateMany({
        where: { id: { in: defIds } },
        data: { activeVersionId: null },
      });
      await client.workflowStep.deleteMany({
        where: { workflowVersion: { definitionId: { in: defIds } } },
      });
      await client.workflowVersion.deleteMany({
        where: { definitionId: { in: defIds } },
      });
      await client.workflowDefinition.deleteMany({
        where: { id: { in: defIds } },
      });
    }
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);
    await cleanupTestData(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: [
            'dev.admin',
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
    if (prisma) {
      await cleanupTestData(prisma);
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

  async function loginBearer(identifier: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: testPassword }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        accessToken: string;
        user: { id: string; employeeId: string | null; departmentId: string | null };
      };
    };
    return {
      token: json.data.accessToken,
      user: json.data.user,
    };
  }

  async function apiJson<T>(
    token: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    route: string,
    body?: unknown,
  ): Promise<{ status: number; json: T }> {
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, json: parsed as T };
  }

  it('completes M04 Leave lifecycle: reserve on submit, overlap & half-day enforcement, M07 approval deduction, live M03 attendance bridge, and reversal on cancel', async () => {
    const [hr, head1, emp1, emp2] = await Promise.all([
      loginBearer('dev.hrmanager'),
      loginBearer('dev.depthead'),
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
    ]);

    const weekdays = findFutureWeekdays(25, 4);
    expect(weekdays.length).toBeGreaterThanOrEqual(4);
    const d1 = weekdays[0]!;
    const d2 = weekdays[1]!;

    // 1. Check seeded configurable leave types and personal balances
    const typesRes = await apiJson<{ data: Array<{ id: string; code: string }> }>(
      emp1.token,
      'GET',
      '/leave/types',
    );
    expect(typesRes.status).toBe(200);
    const annualType = typesRes.json.data.find((t) => t.code === 'ANNUAL');
    expect(annualType).toBeDefined();

    const leaveYear = d1.slice(0, 4);

    // Record baseline ANNUAL available balance for emp1 in target leave year
    const balBeforeRes = await apiJson<{
      data: Array<{
        leaveTypeId: string;
        availableDays: number;
        pendingDays: number;
        usedDays: number;
      }>;
    }>(emp1.token, 'GET', `/leave/balances?employeeId=${emp1.user.employeeId}&year=${leaveYear}`);
    expect(balBeforeRes.status).toBe(200);
    const balBefore = balBeforeRes.json.data.find((b) => b.leaveTypeId === annualType!.id) ?? {
      leaveTypeId: annualType!.id,
      availableDays: 15,
      pendingDays: 0,
      usedDays: 0,
    };
    expect(balBefore.availableDays).toBeGreaterThanOrEqual(5);

    // 2. Anti-IDOR: emp1 cannot create a leave request targeting emp2 under OWN scope
    const idorCreate = await apiJson(emp1.token, 'POST', '/leave/requests', {
      employeeId: emp2.user.employeeId,
      leaveTypeId: annualType!.id,
      startDateLocal: d1,
      endDateLocal: d1,
      reasonLo: '[PHASEB-TEST] Unauthorized IDOR create',
      reasonEn: '[PHASEB-TEST] Unauthorized IDOR create',
      submitNow: false,
    });
    expect(idorCreate.status).toBe(403);

    // 3. Emp1 submits Morning half-day (AM = 0.5 day) on d1
    const amCreate = await apiJson<{
      data: {
        id: string;
        requestCode: string;
        totalDays: number;
        status: string;
        workflowInstanceId: string | null;
      };
    }>(emp1.token, 'POST', '/leave/requests', {
      leaveTypeId: annualType!.id,
      startDateLocal: d1,
      endDateLocal: d1,
      startPortion: 'AM',
      endPortion: 'AM',
      reasonLo: '[PHASEB-TEST] ລາຕອນເຊົ້າ',
      reasonEn: '[PHASEB-TEST] Morning half-day leave',
      submitNow: true,
    });
    expect(amCreate.status).toBe(201);
    expect(amCreate.json.data.totalDays).toBe(0.5);
    expect(amCreate.json.data.status).toBe('PENDING_APPROVAL');
    expect(amCreate.json.data.workflowInstanceId).toBeTruthy();

    // Balance reserved immediately (+0.5 pendingDays)
    const balAfterReserve = await apiJson<{
      data: Array<{ leaveTypeId: string; availableDays: number; pendingDays: number }>;
    }>(emp1.token, 'GET', `/leave/balances?employeeId=${emp1.user.employeeId}&year=${leaveYear}`);
    const reservedRow = balAfterReserve.json.data.find((b) => b.leaveTypeId === annualType!.id)!;
    expect(reservedRow.pendingDays).toBeCloseTo(balBefore.pendingDays + 0.5, 2);
    expect(reservedRow.availableDays).toBeCloseTo(balBefore.availableDays - 0.5, 2);

    // 4. Overlapping AM leave on d1 is REJECTED (409), while non-overlapping PM leave on d1 succeeds!
    const overlapRes = await apiJson(emp1.token, 'POST', '/leave/requests', {
      leaveTypeId: annualType!.id,
      startDateLocal: d1,
      endDateLocal: d1,
      startPortion: 'FULL',
      endPortion: 'FULL',
      reasonLo: '[PHASEB-TEST] Overlap FULL on AM',
      reasonEn: '[PHASEB-TEST] Overlap FULL on AM',
      submitNow: true,
    });
    expect(overlapRes.status).toBe(409);

    const pmRes = await apiJson<{ data: { id: string; totalDays: number } }>(
      emp1.token,
      'POST',
      '/leave/requests',
      {
        leaveTypeId: annualType!.id,
        startDateLocal: d1,
        endDateLocal: d1,
        startPortion: 'PM',
        endPortion: 'PM',
        reasonLo: '[PHASEB-TEST] Afternoon PM leave',
        reasonEn: '[PHASEB-TEST] Afternoon PM leave',
        submitNow: true,
      },
    );
    expect(pmRes.status).toBe(201);
    expect(pmRes.json.data.totalDays).toBe(0.5);

    // 5. Department Head (same dept) approves AM leave; HR policy check conditional skipped because < 3 days -> immediately APPROVED!
    const approveRes = await apiJson<{ data: { status: string } }>(
      head1.token,
      'POST',
      `/leave/requests/${amCreate.json.data.id}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Approved by Dept Head' },
    );
    expect(approveRes.status).toBe(200);
    expect(approveRes.json.data.status).toBe('APPROVED');

    // Verify deduction moved pending -> used
    const balAfterApprove = await apiJson<{
      data: Array<{ leaveTypeId: string; pendingDays: number; usedDays: number }>;
    }>(emp1.token, 'GET', `/leave/balances?employeeId=${emp1.user.employeeId}&year=${leaveYear}`);
    const approvedBalRow = balAfterApprove.json.data.find((b) => b.leaveTypeId === annualType!.id)!;
    expect(approvedBalRow.usedDays).toBeCloseTo(balBefore.usedDays + 0.5, 2);

    // 6. Verify M03 Attendance integration port reads LIVE approved M04 LeaveRequest!
    const leavePort = app.get<ApprovedLeaveIntegrationPort>(APPROVED_LEAVE_INTEGRATION);
    const liveMap = await leavePort.getApprovedLeavesForRange(
      [{ id: emp1.user.employeeId!, employmentStatus: EmploymentStatus.ACTIVE }],
      d1,
      d2,
    );
    const liveEntry = liveMap.get(`${emp1.user.employeeId}::${d1}`);
    expect(liveEntry).toBeDefined();
    expect(liveEntry?.leaveTypeCode).toBe('ANNUAL');
    expect(liveEntry?.sourceReferenceId).toBe(amCreate.json.data.id);

    // 7. Cancel BOTH approved AM and pending PM requests and verify full balance release/reversal
    const cancelAm = await apiJson<{ data: { status: string } }>(
      hr.token,
      'POST',
      `/leave/requests/${amCreate.json.data.id}/cancel`,
      { reason: '[PHASEB-TEST] Cancel approved for cleanup reversal test' },
    );
    expect(cancelAm.status).toBe(200);
    expect(cancelAm.json.data.status).toBe('CANCELLED');

    const cancelPm = await apiJson<{ data: { status: string } }>(
      emp1.token,
      'POST',
      `/leave/requests/${pmRes.json.data.id}/cancel`,
      { reason: '[PHASEB-TEST] Cancel pending PM' },
    );
    expect(cancelPm.status).toBe(200);

    const balAfterCancel = await apiJson<{
      data: Array<{
        leaveTypeId: string;
        availableDays: number;
        pendingDays: number;
        usedDays: number;
      }>;
    }>(emp1.token, 'GET', `/leave/balances?employeeId=${emp1.user.employeeId}&year=${leaveYear}`);
    const restored = balAfterCancel.json.data.find((b) => b.leaveTypeId === annualType!.id)!;
    expect(restored.availableDays).toBeCloseTo(balBefore.availableDays, 2);
    expect(restored.pendingDays).toBeCloseTo(balBefore.pendingDays, 2);
    expect(restored.usedDays).toBeCloseTo(balBefore.usedDays, 2);

    // 8. Concurrent double-submission serialization test on d2 via pg_advisory_xact_lock
    const [c1, c2] = await Promise.all([
      apiJson(emp1.token, 'POST', '/leave/requests', {
        leaveTypeId: annualType!.id,
        startDateLocal: d2,
        endDateLocal: d2,
        startPortion: 'FULL',
        endPortion: 'FULL',
        reasonLo: '[PHASEB-TEST] Concurrent A',
        reasonEn: '[PHASEB-TEST] Concurrent A',
        submitNow: true,
      }),
      apiJson(emp1.token, 'POST', '/leave/requests', {
        leaveTypeId: annualType!.id,
        startDateLocal: d2,
        endDateLocal: d2,
        startPortion: 'FULL',
        endPortion: 'FULL',
        reasonLo: '[PHASEB-TEST] Concurrent B',
        reasonEn: '[PHASEB-TEST] Concurrent B',
        submitNow: true,
      }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Clean up winning request
    const winnerId =
      c1.status === 201
        ? (c1.json as { data: { id: string } }).data.id
        : (c2.json as { data: { id: string } }).data.id;
    await apiJson(emp1.token, 'POST', `/leave/requests/${winnerId}/cancel`, {
      reason: '[PHASEB-TEST] Concurrent cleanup',
    });
  });

  it('completes M02 HR KPI Evaluation workflow (Cycle -> Templates -> Self-Assessment -> Manager Scoring -> M07 Sign-off) & enforces RBAC + Exports + Reports', async () => {
    const [hr, head1, deptHead2, emp1, exec] = await Promise.all([
      loginBearer('dev.hrmanager'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
      loginBearer('dev.admin'),
    ]);

    // 1. Employee lacks hr:kpi:manage (403) while HR Manager creates cycle & templates
    const deniedCycle = await apiJson(emp1.token, 'POST', '/hr/kpi/cycles', {
      cycleCode: 'TEST-PB-DENIED',
      year: 2026,
      nameLo: 'Denied',
      nameEn: 'Denied',
      startDateLocal: '2026-07-01',
      endDateLocal: '2026-12-31',
    });
    expect(deniedCycle.status).toBe(403);

    const cycleRes = await apiJson<{ data: { id: string; cycleCode: string } }>(
      hr.token,
      'POST',
      '/hr/kpi/cycles',
      {
        cycleCode: 'TEST-PB-2026',
        year: 2026,
        nameLo: 'ຮອບທົດສອບ KPI',
        nameEn: '[PHASEB-TEST] Review Cycle',
        startDateLocal: '2026-07-01',
        endDateLocal: '2026-12-31',
        status: 'OPEN',
      },
    );
    expect(cycleRes.status).toBe(201);
    const cycleId = cycleRes.json.data.id;

    const tpl1 = await apiJson<{ data: { id: string } }>(hr.token, 'POST', '/hr/kpi/templates', {
      cycleId,
      code: 'T1',
      titleLo: 'ຜົນສຳເລັດວຽກ',
      titleEn: 'Core Delivery',
      category: 'OPERATIONAL',
      weightPct: 60,
      targetValue: 100,
    });
    expect(tpl1.status).toBe(201);

    const tpl2 = await apiJson<{ data: { id: string } }>(hr.token, 'POST', '/hr/kpi/templates', {
      cycleId,
      code: 'T2',
      titleLo: 'ລະບຽບວິໄນ',
      titleEn: 'Compliance',
      category: 'COMPLIANCE',
      weightPct: 40,
      targetValue: 100,
    });
    expect(tpl2.status).toBe(201);

    // Exceeding 100% weight must fail 422
    const overWeight = await apiJson(hr.token, 'POST', '/hr/kpi/templates', {
      cycleId,
      code: 'T3',
      titleLo: 'Overflow',
      titleEn: 'Overflow',
      weightPct: 10,
      targetValue: 100,
    });
    expect(overWeight.status).toBe(422);

    // 2. Open evaluation for emp1
    const evalCreate = await apiJson<{
      data: {
        id: string;
        evaluationCode: string;
        status: string;
        items: Array<{ id: string }>;
      };
    }>(hr.token, 'POST', '/hr/kpi/evaluations', {
      cycleId,
      employeeId: emp1.user.employeeId,
      reviewerEmployeeId: head1.user.employeeId,
    });
    expect(evalCreate.status).toBe(201);
    expect(evalCreate.json.data.items.length).toBe(2);
    const evalId = evalCreate.json.data.id;

    // Duplicate evaluation for same cycle + employee is rejected (409)
    const dupEval = await apiJson(hr.token, 'POST', '/hr/kpi/evaluations', {
      cycleId,
      employeeId: emp1.user.employeeId,
    });
    expect(dupEval.status).toBe(409);

    // Cross-department isolation: DEPT_02 head cannot read DEPT_01 employee evaluation
    const crossDeptGet = await apiJson(deptHead2.token, 'GET', `/hr/kpi/evaluations/${evalId}`);
    expect(crossDeptGet.status).toBe(403);

    // 3. Emp1 submits self-assessment (60% * 90 + 40% * 80 = 86)
    const selfRes = await apiJson<{
      data: { status: string; selfTotalScore: number | null };
    }>(emp1.token, 'POST', `/hr/kpi/evaluations/${evalId}/self-assessment`, {
      employeeComment: '[PHASEB-TEST] Self evaluation complete',
      submitForReview: true,
      items: [
        { id: evalCreate.json.data.items[0]!.id, selfActualValue: 92, selfScore: 90 },
        { id: evalCreate.json.data.items[1]!.id, selfActualValue: 85, selfScore: 80 },
      ],
    });
    expect(selfRes.status).toBe(200);
    expect(selfRes.json.data.status).toBe('SELF_SUBMITTED');
    expect(selfRes.json.data.selfTotalScore).toBe(86);

    // 4. Manager reviews & submits for M07 workflow approval (60% * 95 + 40% * 90 = 93 => EXCEEDS_A)
    const mgrRes = await apiJson<{
      data: {
        status: string;
        finalTotalScore: number | null;
        ratingBand: string | null;
        workflowInstanceId: string | null;
      };
    }>(head1.token, 'POST', `/hr/kpi/evaluations/${evalId}/manager-review`, {
      managerComment: '[PHASEB-TEST] Strong delivery across all OKRs',
      submitForApproval: true,
      items: [
        { id: evalCreate.json.data.items[0]!.id, managerActualValue: 96, managerScore: 95 },
        { id: evalCreate.json.data.items[1]!.id, managerActualValue: 95, managerScore: 90 },
      ],
    });
    expect(mgrRes.status).toBe(200);
    expect(mgrRes.json.data.status).toBe('PENDING_APPROVAL');
    expect(mgrRes.json.data.finalTotalScore).toBe(93);
    expect(mgrRes.json.data.ratingBand).toBe('EXCEEDS_A');
    expect(mgrRes.json.data.workflowInstanceId).toBeTruthy();

    // 5. Progress M07 WF_KPI_EVALUATION_DEFAULT stages -> COMPLETED!
    const wfId = mgrRes.json.data.workflowInstanceId!;
    const wfApprove1 = await apiJson(head1.token, 'POST', `/approvals/instances/${wfId}/act`, {
      action: 'APPROVE',
      comment: '[PHASEB-TEST] Stage 1 approved',
    });
    expect(wfApprove1.status).toBe(200);

    const wfApprove2 = await apiJson(hr.token, 'POST', `/approvals/instances/${wfId}/act`, {
      action: 'APPROVE',
      comment: '[PHASEB-TEST] Stage 2 HR sign-off',
    });
    expect(wfApprove2.status).toBe(200);

    const completedEval = await apiJson<{ data: { status: string } }>(
      emp1.token,
      'GET',
      `/hr/kpi/evaluations/${evalId}`,
    );
    expect(completedEval.status).toBe(200);
    expect(completedEval.json.data.status).toBe('COMPLETED');

    // 6. Export checks (.pdf NotoSansLao & .xlsx) & Reports Center (RPT-HR-KPI)
    const pdfLeave = await fetch(`${baseUrl}/leave/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${exec.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(pdfLeave.status).toBe(200);
    const pdfBuf = Buffer.from(await pdfLeave.arrayBuffer());
    expect(pdfBuf.subarray(0, 4).toString('ascii')).toBe('%PDF');

    const xlsxKpi = await fetch(`${baseUrl}/hr/kpi/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${hr.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxKpi.status).toBe(200);

    const rptKpi = await apiJson<{
      data: {
        availability: { implemented: boolean; statusCode: string };
        rows: Array<{ evaluationCode: string }>;
      };
    }>(hr.token, 'POST', '/reports/preview', { templateCode: 'RPT-HR-KPI' });
    expect(rptKpi.status).toBe(200);
    expect(rptKpi.json.data.availability.implemented).toBe(true);
    expect(rptKpi.json.data.availability.statusCode).toBe('ACTIVE');
    expect(
      rptKpi.json.data.rows.some((r) => r.evaluationCode === evalCreate.json.data.evaluationCode),
    ).toBe(true);

    // 7. Advisory notice on KPI dashboard & HR KPI History own-scope isolation
    const [kpiDashRes, histSelfRes, histCrossRes] = await Promise.all([
      apiJson<{
        data: {
          advisoryNotice?: { employmentDecisionAutomation: boolean };
        };
      }>(emp1.token, 'GET', '/hr/kpi/dashboard?scopeView=MY'),
      apiJson<{ data: Array<{ id: string }> }>(
        emp1.token,
        'GET',
        `/hr/kpi/history/${emp1.user.employeeId!}`,
      ),
      apiJson(
        emp1.token,
        'GET',
        `/hr/kpi/history/${emp1.user.employeeId!.replace(/.$/, (c) => (c === '0' ? '1' : '0'))}`,
      ),
    ]);
    expect(kpiDashRes.status).toBe(200);
    expect(kpiDashRes.json.data.advisoryNotice?.employmentDecisionAutomation).toBe(false);
    expect(histSelfRes.status).toBe(200);
    expect(histSelfRes.json.data.some((r) => r.id === evalId)).toBe(true);
    expect([403, 404]).toContain(histCrossRes.status);
  });

  it('enforces Leave policy approval activation, Holiday exclusion, Entitlement expiry sweep, concurrent leave balance safety, return/resubmit, post-approval cancellation refund & PARALLEL_ALL M07 approvals', async () => {
    const [hr, head1, head2, emp1, emp2] = await Promise.all([
      loginBearer('dev.hrmanager'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
    ]);

    const weekdays2028: string[] = [];
    for (let day = 1; day <= 25 && weekdays2028.length < 10; day++) {
      const ds = `2028-02-${String(day).padStart(2, '0')}`;
      const dow = new Date(`${ds}T00:00:00Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays2028.push(ds);
    }
    const [d1, d2, d3, d4, d5, d6, d7] = weekdays2028 as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];

    // 1. Create an unapproved placeholder leave policy -> verify isApprovedPolicy=false & isActive=false -> approve via POST /leave/policies/:id/approve
    const typesRes = await apiJson<{ data: Array<{ id: string; code: string }> }>(
      hr.token,
      'GET',
      '/leave/types',
    );
    const annualType = typesRes.json.data.find((t) => t.code === 'ANNUAL')!;
    const createPolRes = await apiJson<{
      data: { id: string; isApprovedPolicy: boolean; isActive: boolean };
    }>(hr.token, 'POST', '/leave/policies', {
      code: `POL-TEST-PB-${Date.now()}`,
      leaveTypeId: annualType.id,
      nameLo: '[PHASEB-TEST] ນະໂຍບາຍລາພັກປີ 2028',
      nameEn: '[PHASEB-TEST] 2028 Leave Policy',
      annualQuotaDays: 15,
      accrualMode: 'UPFRONT_ANNUAL',
      maxCarryoverDays: 5,
      effectiveFromYear: 2028,
      isPlaceholder: true,
      isApprovedPolicy: false,
      isActive: false,
    });
    expect(createPolRes.status).toBe(201);
    expect(createPolRes.json.data.isApprovedPolicy).toBe(false);
    expect(createPolRes.json.data.isActive).toBe(false);

    const approvePolRes = await apiJson<{
      data: { id: string; isApprovedPolicy: boolean; isActive: boolean; isPlaceholder: boolean };
    }>(hr.token, 'POST', `/leave/policies/${createPolRes.json.data.id}/approve`, {});
    expect(approvePolRes.status).toBe(200);
    expect(approvePolRes.json.data.isApprovedPolicy).toBe(true);
    expect(approvePolRes.json.data.isActive).toBe(true);
    expect(approvePolRes.json.data.isPlaceholder).toBe(false);

    // 2. Grant LeaveEntitlement for 2028 (emp1 gets 4 days, emp2 gets 2 days due to expire before 2028-02-01)
    const [ent1, ent2] = await Promise.all([
      apiJson<{ data: { id: string; status: string } }>(hr.token, 'POST', '/leave/entitlements', {
        employeeId: emp1.user.employeeId,
        leaveTypeId: annualType.id,
        leavePolicyId: approvePolRes.json.data.id,
        year: 2028,
        entitledDays: 4,
        carriedOverDays: 0,
        validFromLocal: '2028-01-01',
        expiresAtLocal: '2028-12-31',
        note: '[PHASEB-TEST] Grant 4d 2028',
      }),
      apiJson<{ data: { id: string; status: string } }>(hr.token, 'POST', '/leave/entitlements', {
        employeeId: emp2.user.employeeId,
        leaveTypeId: annualType.id,
        year: 2028,
        entitledDays: 2,
        carriedOverDays: 0,
        validFromLocal: '2028-01-01',
        expiresAtLocal: '2028-01-31',
        note: '[PHASEB-TEST] Expiring grant',
      }),
    ]);
    expect(ent1.status).toBe(201);
    expect(ent2.status).toBe(201);

    // Run Expiry Sweep as of 2028-02-01 -> ent2 expires (EXPIRE ledger), emp2 request for 2028 fails insufficient entitlement (422)
    const sweepRes = await apiJson<{ data: { expiredCount: number } }>(
      hr.token,
      'POST',
      '/leave/entitlements/expire-sweep',
      { asOfDateLocal: '2028-02-01', year: 2028 },
    );
    expect(sweepRes.status).toBe(200);
    expect(sweepRes.json.data.expiredCount).toBeGreaterThanOrEqual(1);

    const emp2InsuffRes = await apiJson(emp2.token, 'POST', '/leave/requests', {
      leaveTypeId: annualType.id,
      startDateLocal: d1,
      endDateLocal: d1,
      reasonLo: '[PHASEB-TEST] Exceed expired entitlement',
      reasonEn: '[PHASEB-TEST] Exceed expired entitlement',
      submitNow: true,
    });
    expect(emp2InsuffRes.status).toBe(422);

    // 3. HolidayCalendar & Holiday exclusion: mark d2 as holiday -> range d1..d3 calculates totalDays = 2
    const calRes = await apiJson<{ data: { id: string } }>(
      hr.token,
      'POST',
      '/leave/holiday-calendars',
      {
        code: `TEST-CAL-PB-${Date.now()}`,
        year: 2028,
        nameLo: '[PHASEB-TEST] ປະຕິທິນວັນພັກ 2028',
        nameEn: '[PHASEB-TEST] 2028 Test Calendar',
        isActive: true,
      },
    );
    expect(calRes.status).toBe(201);

    const holRes = await apiJson(hr.token, 'POST', '/attendance/holidays', {
      holidayDate: d2,
      nameLo: '[PHASEB-TEST] ວັນພັກທົດສອບ',
      nameEn: '[PHASEB-TEST] Test Holiday d2',
      scope: 'NATIONAL',
      isPaid: true,
    });
    expect(holRes.status).toBe(201);

    const holSpanLeave = await apiJson<{ data: { id: string; totalDays: number } }>(
      emp1.token,
      'POST',
      '/leave/requests',
      {
        leaveTypeId: annualType.id,
        startDateLocal: d1,
        endDateLocal: d3,
        reasonLo: '[PHASEB-TEST] Holiday exclusion check',
        reasonEn: '[PHASEB-TEST] Holiday exclusion check',
        submitNow: false,
      },
    );
    expect(holSpanLeave.status).toBe(201);
    expect(holSpanLeave.json.data.totalDays).toBe(2);

    // Clean up draft so dates d1..d3 stay free
    await apiJson(emp1.token, 'POST', `/leave/requests/${holSpanLeave.json.data.id}/cancel`, {
      reason: '[PHASEB-TEST] Cancel holiday draft',
    });

    // 4. Return + Resubmit + Duplicate approval prevention + Cross-dept isolation
    const retCreate = await apiJson<{ data: { id: string; status: string } }>(
      emp1.token,
      'POST',
      '/leave/requests',
      {
        leaveTypeId: annualType.id,
        startDateLocal: d1,
        endDateLocal: d1,
        reasonLo: '[PHASEB-TEST] Return resubmit flow',
        reasonEn: '[PHASEB-TEST] Return resubmit flow',
        submitNow: true,
      },
    );
    expect(retCreate.status).toBe(201);

    // Cross-department depthead2 blocked (403)
    const crossDeptDecide = await apiJson(
      head2.token,
      'POST',
      `/leave/requests/${retCreate.json.data.id}/decide`,
      { decision: 'APPROVE', comment: 'Cross-dept attempt' },
    );
    expect(crossDeptDecide.status).toBe(403);

    // DeptHead returns for correction -> status RETURNED
    const retDecide = await apiJson<{ data: { status: string } }>(
      head1.token,
      'POST',
      `/leave/requests/${retCreate.json.data.id}/decide`,
      { decision: 'RETURN', comment: '[PHASEB-TEST] Please clarify handover' },
    );
    expect(retDecide.status).toBe(200);
    expect(retDecide.json.data.status).toBe('RETURNED');

    // Employee updates & resubmits -> APPROVED by head1 -> duplicate approve rejected (422)
    const resubmitRes = await apiJson<{ data: { status: string } }>(
      emp1.token,
      'PATCH',
      `/leave/requests/${retCreate.json.data.id}`,
      { handoverNotes: 'Delegated to DEV-EMP-0002', submitNow: true },
    );
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.json.data.status).toBe('PENDING_APPROVAL');

    const finalApproveRes = await apiJson<{ data: { status: string } }>(
      head1.token,
      'POST',
      `/leave/requests/${retCreate.json.data.id}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Approved after resubmit' },
    );
    expect(finalApproveRes.status).toBe(200);
    expect(finalApproveRes.json.data.status).toBe('APPROVED');

    const dupApproveRes = await apiJson(
      head1.token,
      'POST',
      `/leave/requests/${retCreate.json.data.id}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Duplicate' },
    );
    expect(dupApproveRes.status).toBe(422);

    // 5. Post-approval cancellation workflow (APPROVED -> CANCELLATION_PENDING -> duplicate 422 -> M07 approval -> CANCELLED + REFUND ledger)
    const cancelReqRes = await apiJson<{
      data: { id: string; status: string; cancellationWorkflowInstanceId: string | null };
    }>(emp1.token, 'POST', `/leave/requests/${retCreate.json.data.id}/cancel-request`, {
      reason: '[PHASEB-TEST] Schedule changed, cancel approved leave',
    });
    expect(cancelReqRes.status).toBe(200);
    expect(cancelReqRes.json.data.status).toBe('CANCELLATION_PENDING');
    const cancelWfId = cancelReqRes.json.data.cancellationWorkflowInstanceId!;
    expect(cancelWfId).toBeTruthy();

    const dupCancelReqRes = await apiJson(
      emp1.token,
      'POST',
      `/leave/requests/${retCreate.json.data.id}/cancel-request`,
      { reason: '[PHASEB-TEST] Duplicate cancel' },
    );
    expect(dupCancelReqRes.status).toBe(422);

    // Progress 2-stage WF_LEAVE_CANCELLATION_DEFAULT (head1 -> hr)
    const cancelWf1 = await apiJson(head1.token, 'POST', `/approvals/instances/${cancelWfId}/act`, {
      action: 'APPROVE',
      comment: '[PHASEB-TEST] DeptHead approve cancellation',
    });
    expect(cancelWf1.status).toBe(200);
    const cancelWf2 = await apiJson(hr.token, 'POST', `/approvals/instances/${cancelWfId}/act`, {
      action: 'APPROVE',
      comment: '[PHASEB-TEST] HR approve refund',
    });
    expect(cancelWf2.status).toBe(200);

    const afterRefundReq = await apiJson<{ data: { status: string } }>(
      emp1.token,
      'GET',
      `/leave/requests/${retCreate.json.data.id}`,
    );
    expect(afterRefundReq.json.data.status).toBe('CANCELLED');

    const txRes = await apiJson<{ data: Array<{ txType: string; leaveRequestId: string | null }> }>(
      hr.token,
      'GET',
      `/leave/transactions?employeeId=${emp1.user.employeeId}`,
    );
    expect(
      txRes.json.data.some(
        (t) =>
          t.leaveRequestId === retCreate.json.data.id &&
          (t.txType === 'REVERSAL' || t.txType === 'REFUND'),
      ),
    ).toBe(true);

    // 6. Concurrent leave submissions against remaining 4d entitlement -> cannot overspend balance!
    const [concA, concB] = await Promise.all([
      apiJson(emp1.token, 'POST', '/leave/requests', {
        leaveTypeId: annualType.id,
        startDateLocal: d4,
        endDateLocal: d6, // 3 days
        reasonLo: '[PHASEB-TEST] Concurrent A (3d)',
        reasonEn: '[PHASEB-TEST] Concurrent A (3d)',
        submitNow: true,
      }),
      apiJson(emp1.token, 'POST', '/leave/requests', {
        leaveTypeId: annualType.id,
        startDateLocal: d5,
        endDateLocal: d7, // 3 days (total would be 6d > 4d)
        reasonLo: '[PHASEB-TEST] Concurrent B (3d)',
        reasonEn: '[PHASEB-TEST] Concurrent B (3d)',
        submitNow: true,
      }),
    ]);
    const okCount = [concA.status, concB.status].filter((s) => s === 201).length;
    expect(okCount).toBe(1);
    const balCheck = await apiJson<{
      data: Array<{ year: number; leaveTypeId: string; availableDays: number }>;
    }>(emp1.token, 'GET', `/leave/balances?year=2028&employeeId=${emp1.user.employeeId}`);
    const bal2028 = balCheck.json.data.find((b) => b.leaveTypeId === annualType.id)!;
    expect(bal2028.availableDays).toBeGreaterThanOrEqual(0);

    // 7. PARALLEL_ALL M07 Workflow Execution Verification (requires both DEPT_HEAD & HR_MANAGER in stage 1)
    const approvalEngine = app.get(ApprovalEngineService);
    const [deptHeadRole, hrRole, emp1Row] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { code: 'DEPT_HEAD' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'HR_MANAGER' } }),
      prisma.employee.findUniqueOrThrow({ where: { id: emp1.user.employeeId! } }),
    ]);
    const parDef = await prisma.workflowDefinition.create({
      data: {
        code: `TEST-WF-PB-PAR-${Date.now()}`,
        requestType: ApprovalRequestType.LEAVE_REQUEST,
        moduleCode: 'M04',
        nameLo: '[PHASEB-TEST] Parallel All Approval',
        nameEn: '[PHASEB-TEST] Parallel All Approval',
        allowSelfApproval: false,
        isSystem: false,
        isActive: true,
      },
    });
    const parVersion = await prisma.workflowVersion.create({
      data: {
        definitionId: parDef.id,
        versionNumber: 1,
        isPublished: true,
        publishedAtUtc: new Date(),
      },
    });
    await prisma.workflowStep.createMany({
      data: [
        {
          workflowVersionId: parVersion.id,
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'PAR_CHECK',
          executionMode: WorkflowStepExecutionMode.PARALLEL_ALL,
          nameLo: 'ຫົວໜ້າພະແນກ (Parallel)',
          nameEn: 'Dept Head (Parallel)',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
        },
        {
          workflowVersionId: parVersion.id,
          stageOrder: 1,
          stepOrder: 2,
          stageKey: 'PAR_CHECK',
          executionMode: WorkflowStepExecutionMode.PARALLEL_ALL,
          nameLo: 'HR (Parallel)',
          nameEn: 'HR Manager (Parallel)',
          approverType: WorkflowApproverType.ROLE,
          approverRoleId: hrRole.id,
          slaHours: 24,
        },
      ],
    });
    await prisma.workflowDefinition.update({
      where: { id: parDef.id },
      data: { activeVersionId: parVersion.id },
    });
    expect(deptHeadRole.id).toBeTruthy();
    const parInstance = await prisma.$transaction((tx) =>
      approvalEngine.startWorkflowInTx(tx, {
        requestType: ApprovalRequestType.LEAVE_REQUEST,
        definitionCode: parDef.code,
        subjectType: 'ApprovalTestSubject',
        subjectId: '00000000-0000-4000-8000-000000000101',
        subjectCode: 'PAR-001',
        titleLo: '[PHASEB-TEST] Parallel M07 Test',
        titleEn: '[PHASEB-TEST] Parallel M07 Test',
        summaryLo: '[PHASEB-TEST] Parallel test',
        summaryEn: '[PHASEB-TEST] Parallel test',
        departmentId: emp1Row.departmentId,
        requesterUserId: emp1.user.id,
        requesterEmployeeId: emp1Row.id,
        correlationId: 'pb-par-test',
      }),
    );
    // Step 1 (head1 approves) -> still IN_REVIEW (waiting HR branch)
    const parAct1 = await apiJson<{ data: { status: string } }>(
      head1.token,
      'POST',
      `/approvals/instances/${parInstance.instance.id}/act`,
      { action: 'APPROVE', comment: '[PHASEB-TEST] Parallel branch 1' },
    );
    expect(parAct1.status).toBe(200);
    expect(parAct1.json.data.status).toBe('IN_REVIEW');

    // Step 2 (hr approves) -> completes APPROVED!
    const parAct2 = await apiJson<{ data: { status: string } }>(
      hr.token,
      'POST',
      `/approvals/instances/${parInstance.instance.id}/act`,
      { action: 'APPROVE', comment: '[PHASEB-TEST] Parallel branch 2' },
    );
    expect(parAct2.status).toBe(200);
    expect(parAct2.json.data.status).toBe('APPROVED');
  }, 45000);

  it('verifies partial-day AM leave Attendance integration, Overtime lifecycle (overlap, shift guard, M07, verify-actual, no hardcoded multipliers), Payroll interface & new M13 reports', async () => {
    const [hr, head1, head2, emp1] = await Promise.all([
      loginBearer('dev.hrmanager'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
    ]);

    const weekdays2028: string[] = [];
    for (let day = 10; day <= 25 && weekdays2028.length < 3; day++) {
      const ds = `2028-02-${String(day).padStart(2, '0')}`;
      const dow = new Date(`${ds}T00:00:00Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays2028.push(ds);
    }
    const [amDate, otDate] = weekdays2028 as [string, string];

    const typesRes = await apiJson<{ data: Array<{ id: string; code: string }> }>(
      hr.token,
      'GET',
      '/leave/types',
    );
    const annualType = typesRes.json.data.find((t) => t.code === 'ANNUAL')!;
    await apiJson(hr.token, 'POST', '/leave/entitlements', {
      employeeId: emp1.user.employeeId,
      leaveTypeId: annualType.id,
      year: 2028,
      entitledDays: 5,
      validFromLocal: '2028-01-01',
      expiresAtLocal: '2028-12-31',
      note: '[PHASEB-TEST] 2028 OT/AM test pool',
    });

    // 1. Approved AM Leave + PM Punches -> Attendance status PRESENT with hasApprovedLeave = true
    const amLeave = await apiJson<{ data: { id: string } }>(emp1.token, 'POST', '/leave/requests', {
      leaveTypeId: annualType.id,
      startDateLocal: amDate,
      endDateLocal: amDate,
      startPortion: 'AM',
      endPortion: 'AM',
      reasonLo: '[PHASEB-TEST] AM Leave for attendance bridge',
      reasonEn: '[PHASEB-TEST] AM Leave for attendance bridge',
      submitNow: true,
    });
    expect(amLeave.status).toBe(201);
    const amApprove = await apiJson(
      head1.token,
      'POST',
      `/leave/requests/${amLeave.json.data.id}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Approve AM leave' },
    );
    expect(amApprove.status).toBe(200);

    await apiJson(hr.token, 'POST', '/attendance/punches', {
      employeeId: emp1.user.employeeId,
      punchDate: amDate,
      punchTimeLocal: '13:05:00',
      punchType: 'CHECK_IN',
      note: '[PHASEB-TEST] PM check-in after AM leave',
    });
    await apiJson(hr.token, 'POST', '/attendance/punches', {
      employeeId: emp1.user.employeeId,
      punchDate: amDate,
      punchTimeLocal: '17:00:00',
      punchType: 'CHECK_OUT',
      note: '[PHASEB-TEST] PM check-out after AM leave',
    });
    const procRes = await apiJson(hr.token, 'POST', '/attendance/process', {
      from: amDate,
      to: amDate,
      employeeId: emp1.user.employeeId,
    });
    expect(procRes.status).toBe(200);

    const dailyRec = await prisma.attendanceDaily.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId: emp1.user.employeeId!,
          attendanceDate: new Date(`${amDate}T00:00:00Z`),
        },
      },
    });
    expect(dailyRec).toBeTruthy();
    expect(dailyRec!.hasApprovedLeave).toBe(true);
    expect(dailyRec!.status).toBe('PRESENT');

    // 2. Payroll Leave Integration endpoint returns approved 2028 leave cleanly
    const payrollLeaveRes = await apiJson<{ data: Array<{ requestId: string }> }>(
      hr.token,
      'GET',
      `/leave/payroll-interface?from=${amDate}&to=${amDate}`,
    );
    expect(payrollLeaveRes.status).toBe(200);
    expect(payrollLeaveRes.json.data.some((r) => r.requestId === amLeave.json.data.id)).toBe(true);

    // 3. Overtime Lifecycle: Reject shift overlap (422), Create & Submit OT (18:00-20:00 = 120m), Reject OT overlap (409), Self/Cross-dept blocks (403)
    const shiftOverlapOt = await apiJson(emp1.token, 'POST', '/overtime/requests', {
      overtimeDateLocal: otDate,
      startTimeLocal: '09:00',
      endTimeLocal: '11:00',
      category: 'WEEKDAY_AFTER_SHIFT',
      reasonLo: '[PHASEB-TEST] Overlaps regular shift',
      reasonEn: '[PHASEB-TEST] Overlaps regular shift',
      submitNow: true,
    });
    expect(shiftOverlapOt.status).toBe(422);

    const otCreate = await apiJson<{
      data: { id: string; requestCode: string; requestedMinutes: number; status: string };
    }>(emp1.token, 'POST', '/overtime/requests', {
      overtimeDateLocal: otDate,
      startTimeLocal: '18:00',
      endTimeLocal: '20:00',
      category: 'WEEKDAY_AFTER_SHIFT',
      reasonLo: '[PHASEB-TEST] ເຮັດ OT ປິດລະບົບ',
      reasonEn: '[PHASEB-TEST] Month-end system closing OT',
      submitNow: true,
    });
    expect(otCreate.status).toBe(201);
    expect(otCreate.json.data.requestedMinutes).toBe(120);
    expect(otCreate.json.data.status).toBe('PENDING_APPROVAL');
    const otId = otCreate.json.data.id;

    const otOverlap = await apiJson(emp1.token, 'POST', '/overtime/requests', {
      overtimeDateLocal: otDate,
      startTimeLocal: '19:00',
      endTimeLocal: '21:00',
      reasonLo: '[PHASEB-TEST] Overlapping OT',
      reasonEn: '[PHASEB-TEST] Overlapping OT',
    });
    expect(otOverlap.status).toBe(409);

    const otSelfApprove = await apiJson(emp1.token, 'POST', `/overtime/requests/${otId}/decide`, {
      decision: 'APPROVE',
    });
    expect(otSelfApprove.status).toBe(403);

    const otCrossDept = await apiJson(head2.token, 'POST', `/overtime/requests/${otId}/decide`, {
      decision: 'APPROVE',
    });
    expect(otCrossDept.status).toBe(403);

    // 2-stage M07 OT approval: head1 -> hr -> APPROVED
    const otApp1 = await apiJson<{ data: { status: string } }>(
      head1.token,
      'POST',
      `/overtime/requests/${otId}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Stage 1 OT approved' },
    );
    expect(otApp1.status).toBe(200);
    expect(otApp1.json.data.status).toBe('PENDING_APPROVAL');

    const otApp2 = await apiJson<{ data: { status: string } }>(
      hr.token,
      'POST',
      `/overtime/requests/${otId}/decide`,
      { decision: 'APPROVE', comment: '[PHASEB-TEST] Stage 2 HR OT approved' },
    );
    expect(otApp2.status).toBe(200);
    expect(otApp2.json.data.status).toBe('APPROVED');

    // Verify actual attendance punches -> derived minutes match 18:00-19:45 (105m)
    await apiJson(hr.token, 'POST', '/attendance/punches', {
      employeeId: emp1.user.employeeId,
      punchDate: otDate,
      punchTimeLocal: '08:00:00',
      punchType: 'CHECK_IN',
      note: '[PHASEB-TEST] OT day in',
    });
    await apiJson(hr.token, 'POST', '/attendance/punches', {
      employeeId: emp1.user.employeeId,
      punchDate: otDate,
      punchTimeLocal: '19:45:00',
      punchType: 'CHECK_OUT',
      note: '[PHASEB-TEST] OT day out',
    });
    await apiJson(hr.token, 'POST', '/attendance/process', {
      from: otDate,
      to: otDate,
      employeeId: emp1.user.employeeId,
    });

    const verifyOtRes = await apiJson<{
      data: { actualVerifiedMinutes: number | null; approvedPayableMinutes: number | null };
    }>(hr.token, 'POST', `/overtime/requests/${otId}/verify-actual`, {});
    expect(verifyOtRes.status).toBe(200);
    expect(verifyOtRes.json.data.actualVerifiedMinutes).toBe(105);
    expect(verifyOtRes.json.data.approvedPayableMinutes).toBe(105);

    const payrollOtRes = await apiJson<{
      data: Array<{
        overtimeRequestId: string;
        hourlyMultiplier: null;
        ratePolicyStatus: string;
        approvedPayableMinutes: number;
      }>;
    }>(hr.token, 'GET', `/overtime/payroll-interface?from=${otDate}&to=${otDate}`);
    expect(payrollOtRes.status).toBe(200);
    const otPayrollRec = payrollOtRes.json.data.find((r) => r.overtimeRequestId === otId)!;
    expect(otPayrollRec).toBeTruthy();
    expect(otPayrollRec.hourlyMultiplier).toBeNull();
    expect(otPayrollRec.ratePolicyStatus).toBe('PENDING_LHSE_PAYROLL_POLICY');
    expect(otPayrollRec.approvedPayableMinutes).toBe(105);

    // Export Overtime .xlsx & .pdf + new M13 Report Previews (RPT-LEAVE-BALANCE, RPT-LEAVE-PENDING, RPT-OVERTIME-SUMMARY)
    const [otXlsx, otPdf, rptBal, rptPend, rptOt, empRptDeny] = await Promise.all([
      fetch(`${baseUrl}/overtime/export`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${hr.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
      }),
      fetch(`${baseUrl}/overtime/export`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${hr.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
      }),
      apiJson<{ data: { availability: { implemented: boolean }; rows: unknown[] } }>(
        hr.token,
        'POST',
        '/reports/preview',
        { templateCode: 'RPT-LEAVE-BALANCE' },
      ),
      apiJson<{ data: { availability: { implemented: boolean }; rows: unknown[] } }>(
        hr.token,
        'POST',
        '/reports/preview',
        { templateCode: 'RPT-LEAVE-PENDING' },
      ),
      apiJson<{
        data: { availability: { implemented: boolean }; rows: Array<{ requestCode: string }> };
      }>(hr.token, 'POST', '/reports/preview', {
        templateCode: 'RPT-OVERTIME-SUMMARY',
        from: otDate,
        to: otDate,
      }),
      apiJson(emp1.token, 'POST', '/reports/preview', { templateCode: 'RPT-OVERTIME-SUMMARY' }),
    ]);
    expect(otXlsx.status).toBe(200);
    expect(otPdf.status).toBe(200);
    expect(rptBal.status).toBe(200);
    expect(rptBal.json.data.availability.implemented).toBe(true);
    expect(rptPend.status).toBe(200);
    expect(rptOt.status).toBe(200);
    expect(rptOt.json.data.rows.some((r) => r.requestCode === otCreate.json.data.requestCode)).toBe(
      true,
    );
    expect(empRptDeny.status).toBe(403);
  }, 45000);
});

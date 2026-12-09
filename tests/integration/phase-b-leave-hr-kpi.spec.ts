import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EmploymentStatus, PrismaClient } from '@prisma/client';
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
      where: { leaveBalance: { year: { gt: 2026 } } },
    });
    await client.leaveBalance.deleteMany({
      where: { year: { gt: 2026 } },
    });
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
  });
});

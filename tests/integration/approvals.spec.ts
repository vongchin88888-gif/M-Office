import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { ApprovalEngineService } from '../../apps/api/src/modules/approvals/approval-engine.service';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 09 Shared Digital Approval Engine (M07) & M03 Attendance Integration', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let engine: ApprovalEngineService;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase09Test!Password9';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: [
            'dev.admin',
            'dev.itadmin',
            'dev.hrmanager',
            'dev.depthead',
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

    const docRole = await prisma.role.findUniqueOrThrow({ where: { code: 'DOCUMENT_OFFICER' } });
    const docUser = await prisma.user.upsert({
      where: { username: 'p09.docofficer' },
      update: {
        passwordHash: hash,
        isActive: true,
        isLocked: false,
        failedAttempts: 0,
        mfaEnabled: false,
        deletedAt: null,
      },
      create: {
        username: 'p09.docofficer',
        email: 'p09.docofficer@lhse.local.invalid',
        displayNameLo: 'ພະນັກງານເອກະສານທົດສອບ',
        displayNameEn: 'Test Document Officer P09',
        passwordHash: hash,
        isActive: true,
      },
    });
    const existingDocRoleLink = await prisma.userRole.findFirst({
      where: { userId: docUser.id, roleId: docRole.id },
    });
    if (!existingDocRoleLink) {
      await prisma.userRole.create({
        data: { userId: docUser.id, roleId: docRole.id },
      });
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    engine = app.get(ApprovalEngineService);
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
            OR: [
              { instance: { titleEn: { contains: '[PHASE09-TEST]' } } },
              { instance: { summaryEn: { contains: '[PHASE09-TEST]' } } },
              { instance: { definition: { code: { startsWith: 'TEST_WF_P09_' } } } },
            ],
          },
        });
        await tx.workflowInstance.deleteMany({
          where: {
            OR: [
              { titleEn: { contains: '[PHASE09-TEST]' } },
              { summaryEn: { contains: '[PHASE09-TEST]' } },
              { definition: { code: { startsWith: 'TEST_WF_P09_' } } },
            ],
          },
        });
        await tx.attendanceRawLog.deleteMany({
          where: {
            sourceRef: { startsWith: 'ATT-COR-' },
            createdAt: { gte: new Date(Date.now() - 3_600_000) },
          },
        });
      });
      await prisma.attendanceCorrection.deleteMany({
        where: { reason: { contains: '[PHASE09-TEST]' } },
      });
      await prisma.attendanceDaily.deleteMany({
        where: {
          attendanceDate: new Date('2026-11-28T00:00:00.000Z'),
          employee: { employeeCode: 'DEV-EMP-005' },
        },
      });
      await prisma.delegation.deleteMany({
        where: { reason: { contains: '[PHASE09-TEST]' } },
      });
      await prisma.workflowDefinition.deleteMany({
        where: { code: { startsWith: 'TEST_WF_P09_' } },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.auditLog.deleteMany({
          where: { actorUser: { username: 'p09.docofficer' } },
        });
        await tx.user.deleteMany({
          where: { username: 'p09.docofficer' },
        });
      });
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
      body: JSON.stringify({ identifier, password: testPassword, issueBearerToken: true }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        accessToken: string;
        user: { id: string; employeeId: string | null; departmentId: string | null };
      };
    };
    return {
      accessToken: json.data.accessToken,
      userId: json.data.user.id,
      employeeId: json.data.user.employeeId,
      departmentId: json.data.user.departmentId,
    };
  }

  it('supports versioned workflows (preserving active instances across updates), parallel/conditional steps, return/resubmit, and PostgreSQL action immutability', async () => {
    const admin = await loginBearer('dev.admin');
    const emp1 = await loginBearer('dev.employee');
    const emp2 = await loginBearer('dev.employee2');
    const deptHead = await loginBearer('dev.depthead');
    const hr = await loginBearer('dev.hrmanager');
    const docOfficer = await loginBearer('p09.docofficer');

    const roles = await prisma.role.findMany();
    const hrRoleId = roles.find((r) => r.code === 'HR_MANAGER')!.id;
    const docRoleId = roles.find((r) => r.code === 'DOCUMENT_OFFICER')!.id;

    // 1. Create custom versioned workflow v1:
    // Stage 1: PARALLEL_ALL (Dept Head + named emp2)
    // Stage 2: Conditional ROLE (HR_MANAGER) only when context.requiresHr === true
    // Stage 3: PARALLEL_ANY (docRole OR named hr)
    const wfCode = `TEST_WF_P09_${Date.now()}`;
    const createWfRes = await fetch(`${baseUrl}/approvals/workflows`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        code: wfCode,
        requestType: 'INTERNAL_REQUEST',
        moduleCode: 'M07',
        nameLo: 'ຂັ້ນຕອນທົດສອບ Phase 09',
        nameEn: 'Test Versioned Parallel Conditional Workflow',
        allowSelfApproval: false,
        changeSummary: 'v1 parallel & conditional',
        steps: [
          {
            stageOrder: 1,
            stepOrder: 1,
            stageKey: 'PARALLEL_DEPT_HEAD',
            executionMode: 'PARALLEL_ALL',
            nameLo: 'ຫົວໜ້າພະແນກ',
            nameEn: 'Dept Head Branch',
            approverType: 'DEPARTMENT_HEAD',
            slaHours: 24,
          },
          {
            stageOrder: 1,
            stepOrder: 2,
            stageKey: 'PARALLEL_PEER',
            executionMode: 'PARALLEL_ALL',
            nameLo: 'ຜູ້ຮ່ວມກວດກາ',
            nameEn: 'Named Reviewer Branch',
            approverType: 'NAMED_USER',
            approverUserId: emp2.userId,
            slaHours: 24,
          },
          {
            stageOrder: 2,
            stepOrder: 3,
            stageKey: 'CONDITIONAL_HR',
            executionMode: 'SEQUENTIAL',
            nameLo: 'ກວດສອບ HR',
            nameEn: 'Conditional HR Check',
            approverType: 'ROLE',
            approverRoleId: hrRoleId,
            conditionJson: { field: 'requiresHr', op: 'EQ', value: true },
            slaHours: 24,
          },
          {
            stageOrder: 3,
            stepOrder: 4,
            stageKey: 'ANY_DOC_OFFICER',
            executionMode: 'PARALLEL_ANY',
            nameLo: 'ຝ່າຍເອກະສານ',
            nameEn: 'Document Officer Pool',
            approverType: 'ROLE',
            approverRoleId: docRoleId,
            slaHours: 24,
          },
          {
            stageOrder: 3,
            stepOrder: 5,
            stageKey: 'ANY_HR_BACKUP',
            executionMode: 'PARALLEL_ANY',
            nameLo: 'HR Backup',
            nameEn: 'HR Backup Pool',
            approverType: 'ROLE',
            approverRoleId: hrRoleId,
            slaHours: 24,
          },
        ],
      }),
    });
    expect(createWfRes.status).toBe(201);
    const wfDef = (await createWfRes.json()) as {
      data: { id: string; activeVersionNumber: number };
    };
    expect(wfDef.data.activeVersionNumber).toBe(1);

    // 2. Upload private attachment & submit Instance A pinned to v1 (requiresHr: false so Stage 2 skips!)
    const noteBuf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf-8');
    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'memo-justification.pdf',
        mimeType: 'application/pdf',
        sizeBytes: noteBuf.length,
        moduleCode: 'M07',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignJson = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };
    const putRes = await fetch(`${rootOrigin}${presignJson.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: noteBuf,
    });
    expect(putRes.status).toBe(200);

    const submitARes = await fetch(`${baseUrl}/approvals/instances`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        definitionCode: wfCode,
        requestType: 'INTERNAL_REQUEST',
        titleLo: '[PHASE09-TEST] ຄຳຂໍ A',
        titleEn: '[PHASE09-TEST] Instance A (v1)',
        summaryEn: '[PHASE09-TEST] Parallel & conditional check',
        contextJson: { requiresHr: false },
        attachmentFileIds: [presignJson.data.fileObjectId],
      }),
    });
    expect(submitARes.status).toBe(201);
    const instA = (await submitARes.json()) as {
      data: {
        id: string;
        versionNumber: number;
        status: string;
        isLegallyBindingESignature: boolean;
        signatureDisclaimerEn: string;
      };
    };
    expect(instA.data.versionNumber).toBe(1);
    expect(instA.data.isLegallyBindingESignature).toBe(false);
    expect(instA.data.signatureDisclaimerEn).toContain('not legally binding');

    // Publish v2 (single step by HR only) -> Instance A MUST stay on v1!
    const v2Res = await fetch(`${baseUrl}/approvals/workflows/${wfDef.data.id}/versions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        changeSummary: 'v2 simplified single HR step',
        steps: [
          {
            stageOrder: 1,
            stepOrder: 1,
            stageKey: 'HR_ONLY',
            executionMode: 'SEQUENTIAL',
            nameLo: 'HR ອະນຸມັດ',
            nameEn: 'HR Only v2',
            approverType: 'ROLE',
            approverRoleId: hrRoleId,
            slaHours: 12,
          },
        ],
      }),
    });
    expect(v2Res.status).toBe(201);

    // Self-approval blocked (emp1 cannot act even if policy violated)
    const selfAct = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Self attempt' }),
    });
    expect(selfAct.status).toBe(422);

    // Unauthorized caller cannot act or view
    const auditorAct = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    expect(auditorAct.status).toBe(403);

    // Reject/Return without comment -> 422 validation failed (Zod -> RFC 9457)
    const emptyReturn = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'RETURN_FOR_CORRECTION', comment: '' }),
    });
    expect(emptyReturn.status).toBe(422);

    // Dept head returns for correction
    const returnRes = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'RETURN_FOR_CORRECTION', comment: 'Need clearer breakdown' }),
    });
    expect(returnRes.status).toBe(200);
    const returnedA = (await returnRes.json()) as { data: { status: string } };
    expect(returnedA.data.status).toBe('RETURNED');

    // Requester edits & resubmits -> round 2 on pinned v1!
    const resubmitRes = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/resubmit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        comment: 'Updated breakdown attached',
        summaryEn: '[PHASE09-TEST] Resubmitted round 2',
      }),
    });
    expect(resubmitRes.status).toBe(200);
    const resubmittedA = (await resubmitRes.json()) as {
      data: { submissionRound: number; versionNumber: number; status: string };
    };
    expect(resubmittedA.data.submissionRound).toBe(2);
    expect(resubmittedA.data.versionNumber).toBe(1);
    expect(resubmittedA.data.status).toBe('PENDING');

    // Branch 1 of Stage 1: deptHead approves -> Instance stays IN_REVIEW (PARALLEL_ALL waits for emp2)
    const app1 = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Dept head ok' }),
    });
    expect(app1.status).toBe(200);
    const afterApp1 = (await app1.json()) as {
      data: { status: string; currentStageOrder: number };
    };
    expect(afterApp1.data.status).toBe('IN_REVIEW');
    expect(afterApp1.data.currentStageOrder).toBe(1);

    // Duplicate approval by deptHead MUST fail with 409 Conflict!
    const dupApp = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Duplicate attempt' }),
    });
    expect(dupApp.status).toBe(409);

    // Branch 2 of Stage 1: emp2 approves -> Stage 2 skipped (requiresHr=false) -> advances directly to Stage 3!
    const app2 = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Peer ok' }),
    });
    expect(app2.status).toBe(200);
    const afterApp2 = (await app2.json()) as {
      data: { status: string; currentStageOrder: number; actions: Array<{ actionType: string }> };
    };
    expect(afterApp2.data.status).toBe('IN_REVIEW');
    expect(afterApp2.data.currentStageOrder).toBe(3);
    expect(afterApp2.data.actions.some((a) => a.actionType === 'SKIPPED')).toBe(true);

    // Authorized participant downloads private attachment
    const dlRes = await fetch(
      `${baseUrl}/approvals/instances/${instA.data.id}/attachments/${presignJson.data.fileObjectId}/download`,
      { headers: { authorization: `Bearer ${docOfficer.accessToken}` } },
    );
    expect(dlRes.status).toBe(200);

    // Stage 3 PARALLEL_ANY: docOfficer approves -> completes immediately & skips HR backup branch!
    const app3 = await fetch(`${baseUrl}/approvals/instances/${instA.data.id}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Doc Officer finalized stage 3' }),
    });
    expect(app3.status).toBe(200);
    const finalizedA = (await app3.json()) as {
      data: { status: string; actions: Array<{ id: string }> };
    };
    expect(finalizedA.data.status).toBe('APPROVED');

    // Submit Instance B -> MUST use v2 (versionNumber = 2)!
    const submitBRes = await fetch(`${baseUrl}/approvals/instances`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        definitionCode: wfCode,
        requestType: 'INTERNAL_REQUEST',
        titleLo: '[PHASE09-TEST] ຄຳຂໍ B',
        titleEn: '[PHASE09-TEST] Instance B (v2)',
        summaryEn: '[PHASE09-TEST] Should run v2',
      }),
    });
    expect(submitBRes.status).toBe(201);
    const instB = (await submitBRes.json()) as { data: { id: string; versionNumber: number } };
    expect(instB.data.versionNumber).toBe(2);

    // HR approves Instance B in 1 step -> APPROVED
    const appB = await fetch(`${baseUrl}/approvals/instances/${instB.data.id}/act`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hr.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', comment: 'HR v2 signoff' }),
    });
    expect(appB.status).toBe(200);

    // Verify PostgreSQL immutability trigger on approval_actions rejects UPDATE and unguarded DELETE
    const firstActionId = finalizedA.data.actions[0]!.id;
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "approval_actions" SET "comment" = 'tampered' WHERE id = '${firstActionId}'`,
      ),
    ).rejects.toThrow(/immutable/i);
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "approval_actions" WHERE id = '${firstActionId}'`),
    ).rejects.toThrow(/immutable/i);
  });

  it('enforces time-limited delegations, SLA escalations, Attendance M03 live integration, and XLSX/PDF exports', async () => {
    const emp1 = await loginBearer('dev.employee');
    const deptHead = await loginBearer('dev.depthead');
    const emp2 = await loginBearer('dev.employee2');
    const auditor = await loginBearer('dev.auditor');
    const hr = await loginBearer('dev.hrmanager');

    // 1. Self-delegation blocked (422)
    const selfDel = await fetch(`${baseUrl}/approvals/delegations`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        delegateUserId: deptHead.userId,
        reason: '[PHASE09-TEST] Self delegation',
        validFromUtc: new Date(Date.now() - 60_000).toISOString(),
        validToUtc: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    });
    expect(selfDel.status).toBe(422);

    // Valid time-limited delegation from Dept Head -> emp2 for ATTENDANCE_CORRECTION
    const delRes = await fetch(`${baseUrl}/approvals/delegations`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        delegateUserId: emp2.userId,
        requestType: 'ATTENDANCE_CORRECTION',
        reason: '[PHASE09-TEST] Acting while Dept Head on leave',
        validFromUtc: new Date(Date.now() - 60_000).toISOString(),
        validToUtc: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    });
    expect(delRes.status).toBe(201);
    const delJson = (await delRes.json()) as {
      data: { id: string; isCurrentlyEffective: boolean };
    };
    expect(delJson.data.isCurrentlyEffective).toBe(true);

    // 2. M03 Attendance Correction submitted -> automatically creates M07 WorkflowInstance!
    const corRes = await fetch(`${baseUrl}/attendance/corrections`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        attendanceDate: '2026-11-28',
        correctionType: 'BUSINESS_TRIP',
        destination: 'Vang Vieng',
        reason: '[PHASE09-TEST] Attendance-to-Approval live integration',
      }),
    });
    expect(corRes.status).toBe(201);
    const corJson = (await corRes.json()) as {
      data: { id: string; requestCode: string; workflowInstanceId: string | null };
    };
    expect(corJson.data.workflowInstanceId).toBeTruthy();

    // Test SLA Escalation sweep by backdating task dueAtUtc to past
    await prisma.workflowInstanceTask.updateMany({
      where: { instanceId: corJson.data.workflowInstanceId! },
      data: { dueAtUtc: new Date(Date.now() - 3_600_000) },
    });
    const sweepRes = await engine.runSlaEscalationSweep('phase09-test-sweep', hr.userId);
    expect(sweepRes.escalatedCount).toBeGreaterThanOrEqual(1);

    // Delegate emp2 approves M03 request FROM Shared Approval Center (/approvals/instances/:id/act)!
    const delegateActRes = await fetch(
      `${baseUrl}/approvals/instances/${corJson.data.workflowInstanceId}/act`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${emp2.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'APPROVE',
          comment: 'Approved on behalf of Dept Head via delegation',
        }),
      },
    );
    expect(delegateActRes.status).toBe(200);
    const actedJson = (await delegateActRes.json()) as {
      data: {
        status: string;
        actions: Array<{ actionType: string; delegatedFromUserId: string | null }>;
      };
    };
    expect(actedJson.data.status).toBe('APPROVED');
    expect(
      actedJson.data.actions.some(
        (a) => a.actionType === 'DELEGATED' && a.delegatedFromUserId === deptHead.userId,
      ),
    ).toBe(true);
    expect(actedJson.data.actions.some((a) => a.actionType === 'ESCALATED')).toBe(true);

    // Verify M03 AttendanceCorrection synced to APPROVED & attendance_daily became BUSINESS_TRIP!
    const syncedCor = await prisma.attendanceCorrection.findUniqueOrThrow({
      where: { id: corJson.data.id },
    });
    expect(syncedCor.status).toBe('APPROVED');
    const dailyRow = await prisma.attendanceDaily.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId: emp1.employeeId!,
          attendanceDate: new Date('2026-11-28T00:00:00.000Z'),
        },
      },
    });
    expect(dailyRow?.status).toBe('BUSINESS_TRIP');

    // Revoke delegation
    const revokeRes = await fetch(`${baseUrl}/approvals/delegations/${delJson.data.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${deptHead.accessToken}` },
    });
    expect(revokeRes.status).toBe(200);

    // Auditor dashboard + Excel + PDF exports
    const dashRes = await fetch(`${baseUrl}/approvals/dashboard`, {
      headers: { authorization: `Bearer ${auditor.accessToken}` },
    });
    expect(dashRes.status).toBe(200);

    const xlsxRes = await fetch(`${baseUrl}/approvals/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auditor.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml');

    const pdfRes = await fetch(`${baseUrl}/approvals/export`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${auditor.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
  });
});

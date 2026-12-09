import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataScope, PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { getTodayVientianeDateStr } from '@moffice/config';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 16 Employee Self-Service Portal (M12 ESS): Anti-IDOR, Profile Requests, M07 Callbacks, Domain Reuse & Preferences', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase16Test!Password9';
  const testStartedAt = new Date();

  let originalEmp1Snapshot: {
    id: string;
    personalPhone: string | null;
    workPhone: string | null;
    addressLo: string | null;
    addressEn: string | null;
    nationalIdEnc: string | null;
    nationalIdMasked: string | null;
  } | null = null;

  async function cleanupTestData(client: PrismaClient, emp1Id?: string | null) {
    const reqs = await client.essProfileChangeRequest.findMany({
      where: { reason: { contains: '[PHASE16-TEST]' } },
      select: { id: true, workflowInstanceId: true },
    });
    const reqIds = reqs.map((r) => r.id);
    const wfIds = reqs.map((r) => r.workflowInstanceId).filter((id): id is string => Boolean(id));

    await client.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        if (wfIds.length > 0) {
          await tx.approvalAction.deleteMany({
            where: { instanceId: { in: wfIds } },
          });
          await tx.workflowInstanceTask.deleteMany({
            where: { instanceId: { in: wfIds } },
          });
        }
        if (reqIds.length > 0) {
          await tx.essProfileChangeRequest.deleteMany({
            where: { id: { in: reqIds } },
          });
        }
        if (wfIds.length > 0) {
          await tx.workflowInstance.deleteMany({
            where: { id: { in: wfIds } },
          });
        }
        if (emp1Id) {
          await tx.attendanceRawLog.deleteMany({
            where: {
              employeeId: emp1Id,
              createdAt: { gte: testStartedAt },
            },
          });
          await tx.attendanceDaily.deleteMany({
            where: {
              employeeId: emp1Id,
              createdAt: { gte: testStartedAt },
            },
          });
        }
      },
      { timeout: 25000 },
    );

    await client.employeeContact.deleteMany({
      where: { contactName: { contains: '[PHASE16-TEST]' } },
    });
    await client.notification.deleteMany({
      where: {
        moduleCode: 'M12',
        createdAt: { gte: testStartedAt },
      },
    });
    await client.userPreference.deleteMany({
      where: {
        user: {
          username: {
            in: ['dev.employee', 'dev.employee2', 'dev.hrmanager', 'p16.noapprovals'],
          },
        },
      },
    });
    await client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
      await tx.userRole.deleteMany({
        where: { user: { username: 'p16.noapprovals' } },
      });
      await tx.user.deleteMany({
        where: { username: 'p16.noapprovals' },
      });
    });
    await client.rolePermission.deleteMany({
      where: { role: { code: 'P16_ESS_ONLY' } },
    });
    await client.role.deleteMany({
      where: { code: 'P16_ESS_ONLY' },
    });
    await client.employee.deleteMany({
      where: { employeeCode: 'TEST-ESS-001' },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const emp1Row = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-005' },
      select: {
        id: true,
        departmentId: true,
        positionId: true,
        personalPhone: true,
        workPhone: true,
        addressLo: true,
        addressEn: true,
        nationalIdEnc: true,
        nationalIdMasked: true,
      },
    });
    originalEmp1Snapshot = {
      id: emp1Row.id,
      personalPhone: emp1Row.personalPhone,
      workPhone: emp1Row.workPhone,
      addressLo: emp1Row.addressLo,
      addressEn: emp1Row.addressEn,
      nationalIdEnc: emp1Row.nationalIdEnc,
      nationalIdMasked: emp1Row.nationalIdMasked,
    };

    await cleanupTestData(prisma, emp1Row.id);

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

    // Synthetic minimal-role user holding ess:self:view ONLY (no approvals:workflow:view)
    const essOnlyRole = await prisma.role.create({
      data: {
        organization: { connect: { code: 'LHSE' } },
        code: 'P16_ESS_ONLY',
        nameLo: 'ທົດສອບ ESS ເທົ່ານັ້ນ',
        nameEn: 'P16 ESS Self View Only',
        defaultScope: DataScope.OWN,
        isSystem: false,
        isActive: true,
      },
    });
    const essSelfPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: 'ess:self:view' },
    });
    await prisma.rolePermission.create({
      data: {
        roleId: essOnlyRole.id,
        permissionId: essSelfPerm.id,
        dataScope: DataScope.OWN,
      },
    });
    const limitedEmp = await prisma.employee.create({
      data: {
        employeeCode: 'TEST-ESS-001',
        departmentId: emp1Row.departmentId,
        positionId: emp1Row.positionId,
        fullNameLo: 'ຜູ້ທົດສອບ ESS ບໍ່ມີສິດອະນຸມັດ',
        fullNameEn: '[PHASE16-TEST] No-Approvals Employee',
        employmentStatus: 'ACTIVE',
        hireDate: new Date('2025-01-15T00:00:00.000Z'),
        isDemoRecord: false,
      },
    });
    const limitedUser = await prisma.user.create({
      data: {
        employeeId: limitedEmp.id,
        username: 'p16.noapprovals',
        email: 'p16.noapprovals@lhse.local.invalid',
        displayNameLo: 'ຜູ້ທົດສອບ ESS ບໍ່ມີສິດອະນຸມັດ',
        displayNameEn: '[PHASE16-TEST] Limited ESS User',
        passwordHash: hash,
        passwordUpdatedAt: new Date(),
        isActive: true,
        isDevOnly: true,
      },
    });
    await prisma.userRole.create({
      data: {
        userId: limitedUser.id,
        roleId: essOnlyRole.id,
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
    try {
      if (prisma) {
        if (originalEmp1Snapshot) {
          await prisma.employee.update({
            where: { id: originalEmp1Snapshot.id },
            data: {
              personalPhone: originalEmp1Snapshot.personalPhone,
              workPhone: originalEmp1Snapshot.workPhone,
              addressLo: originalEmp1Snapshot.addressLo,
              addressEn: originalEmp1Snapshot.addressEn,
              nationalIdEnc: originalEmp1Snapshot.nationalIdEnc,
              nationalIdMasked: originalEmp1Snapshot.nationalIdMasked,
            },
          });
        }
        await cleanupTestData(prisma, originalEmp1Snapshot?.id);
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
      employeeId: json.data.user.employeeId!,
      departmentId: json.data.user.departmentId,
      username: json.data.user.username,
    };
  }

  it('rejects unauthenticated requests (401) and strictly blocks IDOR tampering across ESS and reused domain APIs (403 + SecurityEvent)', async () => {
    const unauthEndpoints = [
      { method: 'GET', url: `${baseUrl}/ess/dashboard` },
      { method: 'GET', url: `${baseUrl}/ess/profile` },
      { method: 'GET', url: `${baseUrl}/ess/profile-requests` },
      { method: 'GET', url: `${baseUrl}/ess/approvals` },
      { method: 'GET', url: `${baseUrl}/ess/preferences` },
      { method: 'POST', url: `${baseUrl}/ess/profile-requests`, body: {} },
      { method: 'POST', url: `${baseUrl}/ess/export`, body: {} },
    ];
    for (const ep of unauthEndpoints) {
      const res = await fetch(ep.url, {
        method: ep.method,
        ...(ep.body ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
      });
      expect(res.status).toBe(401);
    }

    const [emp1, emp2, limitedUser] = await Promise.all([
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
      loginBearer('p16.noapprovals'),
    ]);

    expect(emp1.employeeId).toBeTruthy();
    expect(emp2.employeeId).toBeTruthy();
    expect(emp1.employeeId).not.toBe(emp2.employeeId);

    const todayStr = getTodayVientianeDateStr();
    const idorProbes: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [
      { method: 'GET', url: `${baseUrl}/ess/dashboard?employeeId=${emp2.employeeId}` },
      { method: 'GET', url: `${baseUrl}/ess/dashboard?userId=${emp2.userId}` },
      { method: 'GET', url: `${baseUrl}/ess/profile?employeeId=${emp2.employeeId}` },
      { method: 'GET', url: `${baseUrl}/ess/profile-requests?employeeId=${emp2.employeeId}` },
      { method: 'GET', url: `${baseUrl}/ess/approvals?employeeId=${emp2.employeeId}` },
      {
        method: 'POST',
        url: `${baseUrl}/ess/profile-requests`,
        body: {
          employeeId: emp2.employeeId,
          fieldType: 'PERSONAL_PHONE',
          proposedValueEn: '+856 20 9999 0000',
          reason: '[PHASE16-TEST] IDOR probe',
        },
      },
      {
        method: 'POST',
        url: `${baseUrl}/ess/export`,
        body: {
          employeeId: emp2.employeeId,
          format: 'xlsx',
          locale: 'en',
        },
      },
      {
        method: 'GET',
        url: `${baseUrl}/attendance/timesheets?employeeId=${emp2.employeeId}&period=monthly&anchorDate=${todayStr}`,
      },
      {
        method: 'POST',
        url: `${baseUrl}/attendance/punches`,
        body: { employeeId: emp2.employeeId, punchType: 'CHECK_IN' },
      },
      { method: 'GET', url: `${baseUrl}/hr/employees/${emp2.employeeId}` },
    ];

    for (const probe of idorProbes) {
      const res = await fetch(probe.url, {
        method: probe.method,
        headers: {
          authorization: `Bearer ${emp1.accessToken}`,
          ...(probe.body ? { 'content-type': 'application/json' } : {}),
        },
        ...(probe.body ? { body: JSON.stringify(probe.body) } : {}),
      });
      expect(res.status, `Expected 403 for IDOR probe ${probe.method} ${probe.url}`).toBe(403);
    }

    const secEvents = await prisma.securityEvent.findMany({
      where: {
        userId: emp1.userId,
        eventType: 'RBAC_IDOR_ATTEMPT',
        occurredAt: { gte: testStartedAt },
      },
    });
    expect(secEvents.length).toBeGreaterThanOrEqual(7);

    // User lacking approvals:workflow:view -> 403 on /ess/approvals & authorized=false on /ess/dashboard
    const limitedApprovals = await fetch(`${baseUrl}/ess/approvals`, {
      headers: { authorization: `Bearer ${limitedUser.accessToken}` },
    });
    expect(limitedApprovals.status).toBe(403);

    const limitedDashRes = await fetch(`${baseUrl}/ess/dashboard`, {
      headers: { authorization: `Bearer ${limitedUser.accessToken}` },
    });
    expect(limitedDashRes.status).toBe(200);
    const limitedDashJson = (await limitedDashRes.json()) as {
      data: { approvalsSummary: { authorized: boolean } };
    };
    expect(limitedDashJson.data.approvalsSummary.authorized).toBe(false);
  });

  it('protects core HR fields until HR approves profile correction, enforces anti-self-approval and cross-dept boundaries, and syncs M07 workflow callbacks', async () => {
    const [emp1, emp2, dept2Head, hrManager] = await Promise.all([
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.hrmanager'),
    ]);

    const empBeforeReq = await prisma.employee.findUniqueOrThrow({
      where: { id: emp1.employeeId },
      select: { personalPhone: true },
    });
    const targetPhone =
      empBeforeReq.personalPhone === '+856 20 5555 1616'
        ? '+856 20 5555 1688'
        : '+856 20 5555 1616';

    // 1. Employee submits PERSONAL_PHONE request
    const phoneReqRes = await fetch(`${baseUrl}/ess/profile-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        fieldType: 'PERSONAL_PHONE',
        proposedValueEn: targetPhone,
        reason: '[PHASE16-TEST] Update personal mobile number',
      }),
    });
    expect(phoneReqRes.status).toBe(201);
    const phoneReq = (
      (await phoneReqRes.json()) as {
        data: {
          id: string;
          requestCode: string;
          workflowInstanceId: string | null;
          status: string;
        };
      }
    ).data;
    expect(phoneReq.status).toBe('PENDING');
    expect(phoneReq.workflowInstanceId).toBeTruthy();

    // Protected HR field on employees table MUST NOT mutate while request is PENDING
    const empWhilePending = await prisma.employee.findUniqueOrThrow({
      where: { id: emp1.employeeId },
      select: { personalPhone: true },
    });
    expect(empWhilePending.personalPhone).toBe(empBeforeReq.personalPhone);
    expect(empWhilePending.personalPhone).not.toBe(targetPhone);

    // 2. Employee submits NATIONAL_ID request (encrypted & masked) + EMERGENCY_CONTACT request
    const nidReqRes = await fetch(`${baseUrl}/ess/profile-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        fieldType: 'NATIONAL_ID',
        proposedValueEn: 'P16-NID-998877',
        reason: '[PHASE16-TEST] Renew national ID card',
      }),
    });
    expect(nidReqRes.status).toBe(201);
    const nidReq = (
      (await nidReqRes.json()) as {
        data: {
          id: string;
          proposedValueEn: string | null;
          hasSecretProposedValue: boolean;
          workflowInstanceId: string | null;
        };
      }
    ).data;
    expect(nidReq.hasSecretProposedValue).toBe(true);
    expect(nidReq.proposedValueEn).not.toBe('P16-NID-998877');
    expect(nidReq.proposedValueEn).toContain('8877');

    const contactReqRes = await fetch(`${baseUrl}/ess/profile-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        fieldType: 'EMERGENCY_CONTACT',
        proposedContact: {
          contactName: '[PHASE16-TEST] Next Of Kin',
          relationshipLo: 'ພີ່ນ້ອງ',
          relationshipEn: 'Relative',
          phone: '+856 20 5555 9999',
          isEmergency: true,
          isPrimary: false,
        },
        reason: '[PHASE16-TEST] Add emergency contact then cancel',
      }),
    });
    expect(contactReqRes.status).toBe(201);
    const contactReq = ((await contactReqRes.json()) as { data: { id: string } }).data;

    // 3. Employee 2 cannot cancel Employee 1's request (403)
    const emp2Cancel = await fetch(`${baseUrl}/ess/profile-requests/${contactReq.id}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}` },
    });
    expect(emp2Cancel.status).toBe(403);

    // Employee 1 cancels their own emergency contact request
    const emp1Cancel = await fetch(`${baseUrl}/ess/profile-requests/${contactReq.id}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(emp1Cancel.status).toBe(200);
    const cancelledJson = (await emp1Cancel.json()) as { data: { status: string } };
    expect(cancelledJson.data.status).toBe('CANCELLED');

    // 4. Cross-department reviewer (DEPT_02 head) cannot review DEPT_01 employee request (403)
    const crossDeptReview = await fetch(`${baseUrl}/ess/profile-requests/${phoneReq.id}/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept2Head.accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVED',
        reviewNote: '[PHASE16-TEST] Unauthorized cross-dept review',
      }),
    });
    expect(crossDeptReview.status).toBe(403);

    // 5. Anti-self-approval: HR Manager cannot approve their OWN profile change request (403 SELF_APPROVAL_FORBIDDEN)
    const hrOwnReqRes = await fetch(`${baseUrl}/ess/profile-requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${hrManager.accessToken}`,
      },
      body: JSON.stringify({
        fieldType: 'WORK_PHONE',
        proposedValueEn: '+856 21 555 0000',
        reason: '[PHASE16-TEST] Self approval check request',
      }),
    });
    expect(hrOwnReqRes.status).toBe(201);
    const hrOwnReq = ((await hrOwnReqRes.json()) as { data: { id: string } }).data;

    const hrSelfReview = await fetch(`${baseUrl}/ess/profile-requests/${hrOwnReq.id}/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${hrManager.accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVED',
        reviewNote: '[PHASE16-TEST] Attempt self approval',
      }),
    });
    expect(hrSelfReview.status).toBe(403);

    // 6a. HR Manager approves PHONE request via ESS review endpoint -> atomic apply to M02 + sync M07 + notification
    const approvePhoneRes = await fetch(`${baseUrl}/ess/profile-requests/${phoneReq.id}/review`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${hrManager.accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVED',
        reviewNote: '[PHASE16-TEST] Approved updated mobile number',
      }),
    });
    expect(approvePhoneRes.status).toBe(200);
    const approvedPhoneJson = (await approvePhoneRes.json()) as {
      data: { status: string; appliedAtUtc: string | null };
    };
    expect(approvedPhoneJson.data.status).toBe('APPROVED');
    expect(approvedPhoneJson.data.appliedAtUtc).toBeTruthy();

    const phoneWf = await prisma.workflowInstance.findUniqueOrThrow({
      where: { id: phoneReq.workflowInstanceId! },
      select: { status: true },
    });
    expect(phoneWf.status).toBe('APPROVED');

    // 6b. HR Manager approves NATIONAL_ID request via M07 Approval Engine act endpoint -> callback updates M02 & M12!
    const approveNidViaM07 = await fetch(
      `${baseUrl}/approvals/instances/${nidReq.workflowInstanceId}/act`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${hrManager.accessToken}`,
        },
        body: JSON.stringify({
          action: 'APPROVE',
          comment: '[PHASE16-TEST] Approved NID via M07 callback',
          acknowledgeNonLegalNotice: true,
        }),
      },
    );
    expect(approveNidViaM07.status).toBe(200);

    // Verify Employee 1 GET /ess/profile reflects both applied changes cleanly
    const profileAfterRes = await fetch(`${baseUrl}/ess/profile`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(profileAfterRes.status).toBe(200);
    const profileAfter = (
      (await profileAfterRes.json()) as {
        data: {
          employee: { personalPhone: string | null; nationalId: string | null };
          changeRequests: Array<{ id: string; status: string }>;
        };
      }
    ).data;
    expect(profileAfter.employee.personalPhone).toBe(targetPhone);
    expect(profileAfter.employee.nationalId).toBe('P16-NID-998877');
    expect(profileAfter.changeRequests.find((r) => r.id === nidReq.id)?.status).toBe('APPROVED');

    const applyAudits = await prisma.auditLog.findMany({
      where: {
        moduleCode: 'M02',
        action: 'ESS_PROFILE_CHANGE_APPLIED',
        entityId: emp1.employeeId,
        occurredAt: { gte: testStartedAt },
      },
    });
    expect(applyAudits.length).toBeGreaterThanOrEqual(2);
  });

  it('reuses domain APIs (attendance punch + dashboard + search + export), persists preferences, and exposes honest M04/M08/M09/M11 readiness', async () => {
    const emp1 = await loginBearer('dev.employee');

    // Quick check-in via existing M03 attendance endpoint
    const punchRes = await fetch(`${baseUrl}/attendance/punches`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ punchType: 'CHECK_IN' }),
    });
    expect([200, 201]).toContain(punchRes.status);

    // Preferences persistence
    const putPrefRes = await fetch(`${baseUrl}/ess/preferences`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        preferredLocale: 'en',
        preferredTheme: 'dark',
        defaultEssTab: '/ess/tasks',
        emailNotifications: false,
        inAppNotifications: true,
      }),
    });
    expect(putPrefRes.status).toBe(200);

    const getPrefRes = await fetch(`${baseUrl}/ess/preferences`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(getPrefRes.status).toBe(200);
    const prefJson = (await getPrefRes.json()) as {
      data: {
        preferredLocale: string;
        preferredTheme: string;
        defaultEssTab: string | null;
        emailNotifications: boolean;
      };
    };
    expect(prefJson.data.preferredLocale).toBe('en');
    expect(prefJson.data.preferredTheme).toBe('dark');
    expect(prefJson.data.defaultEssTab).toBe('/ess/tasks');
    expect(prefJson.data.emailNotifications).toBe(false);

    // ESS Dashboard aggregates M02/M03/M05/M06/M07/M10 + honest M04/M08/M09/M11 readiness
    const dashRes = await fetch(`${baseUrl}/ess/dashboard`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(dashRes.status).toBe(200);
    const dashJson = (await dashRes.json()) as {
      data: {
        profileSummary: { employeeCode: string } | null;
        todayAttendance: { firstInLocal: string | null };
        leaveIntegration: {
          readiness: { moduleCode: string; moduleImplemented: boolean; statusCode: string };
        };
        assetsIntegration: {
          readiness: { moduleCode: string; moduleImplemented: boolean; statusCode: string };
        };
        vehiclesIntegration: {
          readiness: { moduleCode: string; moduleImplemented: boolean; statusCode: string };
        };
        announcementsIntegration: {
          readiness: { moduleCode: string; moduleImplemented: boolean; statusCode: string };
        };
        approvalsSummary: { authorized: boolean };
      };
    };
    expect(dashJson.data.profileSummary?.employeeCode).toBe('DEV-EMP-005');
    expect(dashJson.data.todayAttendance.firstInLocal).toBeTruthy();
    expect(dashJson.data.leaveIntegration.readiness.moduleCode).toBe('M04');
    expect(dashJson.data.leaveIntegration.readiness.moduleImplemented).toBe(false);
    expect(dashJson.data.leaveIntegration.readiness.statusCode).toBe('AWAITING_DOMAIN_PHASE');
    expect(dashJson.data.assetsIntegration.readiness.moduleImplemented).toBe(false);
    expect(dashJson.data.vehiclesIntegration.readiness.moduleImplemented).toBe(true);
    expect(dashJson.data.vehiclesIntegration.readiness.statusCode).toBe('ACTIVE');
    expect(dashJson.data.announcementsIntegration.readiness.moduleImplemented).toBe(false);
    expect(dashJson.data.approvalsSummary.authorized).toBe(true);

    // Personal statement exports (.xlsx and .pdf)
    const xlsxRes = await fetch(`${baseUrl}/ess/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxRes.status).toBe(200);
    const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(xlsxBytes[0]).toBe(0x50); // 'P'
    expect(xlsxBytes[1]).toBe(0x4b); // 'K'

    const pdfRes = await fetch(`${baseUrl}/ess/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(pdfRes.status).toBe(200);
    const pdfText = Buffer.from(await pdfRes.arrayBuffer()).toString('latin1', 0, 5);
    expect(pdfText).toBe('%PDF-');

    // Global Search surfaces M12 ESS routes
    const searchRes = await fetch(`${baseUrl}/search?q=ESS`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      data: { results: Array<{ route: string; moduleCode: string }> };
    };
    expect(searchJson.data.results.some((item) => item.route.startsWith('/ess'))).toBe(true);
  });
});

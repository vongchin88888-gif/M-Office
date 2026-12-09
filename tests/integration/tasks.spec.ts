import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 11 Task & Project Management (M06): Security, Kanban, Dependencies, Recurrence & Dashboard', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase11Test!Password9';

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

    const roles = await prisma.role.findMany();
    const execRole = roles.find((r) => r.code === 'EXECUTIVE')!;

    const execUser = await prisma.user.upsert({
      where: { username: 'p11.executive' },
      update: {
        passwordHash: hash,
        isActive: true,
        isLocked: false,
        mfaEnabled: false,
        deletedAt: null,
      },
      create: {
        username: 'p11.executive',
        email: 'p11.executive@lhse.local.invalid',
        displayNameLo: 'Executive P11',
        displayNameEn: 'Executive P11',
        passwordHash: hash,
        isActive: true,
      },
    });
    const hasExecLink = await prisma.userRole.findFirst({
      where: { userId: execUser.id, roleId: execRole.id },
    });
    if (!hasExecLink) {
      await prisma.userRole.create({ data: { userId: execUser.id, roleId: execRole.id } });
    }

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
      await prisma.task.deleteMany({ where: { titleEn: { contains: '[PHASE11-TEST]' } } });
      await prisma.project.deleteMany({ where: { nameEn: { contains: '[PHASE11-TEST]' } } });
      await prisma.taskStatusConfig.deleteMany({ where: { code: { startsWith: 'TEST_P11_' } } });
      await prisma.fileObject.deleteMany({ where: { originalName: { startsWith: 'p11-' } } });
      await prisma.notification.deleteMany({
        where: { moduleCode: 'M06', messageEn: { contains: '[PHASE11-TEST]' } },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.auditLog.deleteMany({
          where: { actorUser: { username: 'p11.executive' } },
        });
        await tx.user.deleteMany({ where: { username: 'p11.executive' } });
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

  it('enforces unauthorized project isolation, multi-user assignments, comments, private attachments, dependency cycle prevention, and configurable statuses', async () => {
    const unauthRes = await fetch(`${baseUrl}/tasks/dashboard`);
    expect(unauthRes.status).toBe(401);

    const [dept1Head, dept2Head, emp1, emp2, execUser] = await Promise.all([
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
      loginBearer('p11.executive'),
    ]);

    // 1. Dept 01 Head creates a restricted project with emp1 on team, and an open Dept 01 project
    const restrictedRes = await fetch(`${baseUrl}/tasks/projects`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        nameLo: 'ໂຄງການລັບພະແນກ 01 [PHASE11-TEST]',
        nameEn: 'Restricted Dept01 Project [PHASE11-TEST]',
        departmentId: dept1Head.departmentId,
        startDate: '2026-11-26',
        isRestricted: true,
        members: [{ employeeId: emp1.employeeId, role: 'MEMBER' }],
      }),
    });
    expect(restrictedRes.status).toBe(201);
    const restrictedProj = ((await restrictedRes.json()) as { data: { id: string; code: string } })
      .data;

    const openRes = await fetch(`${baseUrl}/tasks/projects`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        nameLo: 'ໂຄງການທົ່ວໄປພະແນກ 01 [PHASE11-TEST]',
        nameEn: 'Open Dept01 Project [PHASE11-TEST]',
        departmentId: dept1Head.departmentId,
        startDate: '2026-11-26',
        isRestricted: false,
      }),
    });
    expect(openRes.status).toBe(201);
    const openProj = ((await openRes.json()) as { data: { id: string } }).data;

    // 2. Unauthorized users cannot access Dept 01 or restricted projects:
    // Cross-department head (Dept 02) blocked on Dept 01 projects
    expect(
      (
        await fetch(`${baseUrl}/tasks/projects/${openProj.id}`, {
          headers: { authorization: `Bearer ${dept2Head.accessToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/tasks/dashboard?projectId=${openProj.id}`, {
          headers: { authorization: `Bearer ${dept2Head.accessToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/tasks`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${dept2Head.accessToken}`,
          },
          body: JSON.stringify({
            projectId: openProj.id,
            titleLo: 'ແຊກແຊງ',
            titleEn: 'Cross dept inject [PHASE11-TEST]',
          }),
        })
      ).status,
    ).toBe(403);

    // Non-member Dept 02 employee blocked on Dept 01 project
    expect(
      (
        await fetch(`${baseUrl}/tasks/projects/${restrictedProj.id}`, {
          headers: { authorization: `Bearer ${emp2.accessToken}` },
        })
      ).status,
    ).toBe(403);

    // Executive (even GLOBAL) blocked from restricted project unless added to team
    expect(
      (
        await fetch(`${baseUrl}/tasks/projects/${restrictedProj.id}`, {
          headers: { authorization: `Bearer ${execUser.accessToken}` },
        })
      ).status,
    ).toBe(403);

    // Authorized team member emp1 CAN access restricted project
    expect(
      (
        await fetch(`${baseUrl}/tasks/projects/${restrictedProj.id}`, {
          headers: { authorization: `Bearer ${emp1.accessToken}` },
        })
      ).status,
    ).toBe(200);

    // 3. Configurable task status creation
    const statusCreateRes = await fetch(`${baseUrl}/tasks/statuses`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        code: 'TEST_P11_QA',
        nameLo: 'ກວດສອບຄຸນນະພາບ [PHASE11-TEST]',
        nameEn: 'QA Verification [PHASE11-TEST]',
        category: 'IN_REVIEW',
        colorHex: '#0EA5E9',
        sortOrder: 35,
      }),
    });
    expect(statusCreateRes.status).toBe(201);

    // 4. Create Tasks T1, T2, T3, assign multi-user, test cycle prevention A -> B -> C -> A
    const createTask = async (titleSuffix: string) => {
      const r = await fetch(`${baseUrl}/tasks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${dept1Head.accessToken}`,
        },
        body: JSON.stringify({
          projectId: restrictedProj.id,
          titleLo: `ໜ້າວຽກ ${titleSuffix} [PHASE11-TEST]`,
          titleEn: `Task ${titleSuffix} [PHASE11-TEST]`,
          priority: 'HIGH',
          assigneeEmployeeIds: [emp1.employeeId],
        }),
      });
      expect(r.status).toBe(201);
      return ((await r.json()) as { data: { id: string; taskCode: string } }).data;
    };

    const t1 = await createTask('Alpha');
    const t2 = await createTask('Beta');
    const t3 = await createTask('Gamma');

    // Multi-user assignment
    const assignRes = await fetch(`${baseUrl}/tasks/${t1.id}/assignees`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        assignees: [
          { employeeId: emp1.employeeId, isLead: true },
          { employeeId: dept1Head.employeeId, isLead: false },
        ],
      }),
    });
    expect(assignRes.status).toBe(200);
    const assignJson = (await assignRes.json()) as { data: { assignees: unknown[] } };
    expect(assignJson.data.assignees.length).toBe(2);

    // Valid dependency chain: t2 depends on t1, t3 depends on t2
    expect(
      (
        await fetch(`${baseUrl}/tasks/${t2.id}/dependencies`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${dept1Head.accessToken}`,
          },
          body: JSON.stringify({ dependsOnTaskId: t1.id, dependencyType: 'FINISH_TO_START' }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await fetch(`${baseUrl}/tasks/${t3.id}/dependencies`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${dept1Head.accessToken}`,
          },
          body: JSON.stringify({ dependsOnTaskId: t2.id, dependencyType: 'FINISH_TO_START' }),
        })
      ).status,
    ).toBe(201);

    // Cycle attempts MUST reject with 422 TASK_DEPENDENCY_CYCLE: t1 -> t1 and t1 -> t3
    const selfCycleRes = await fetch(`${baseUrl}/tasks/${t1.id}/dependencies`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ dependsOnTaskId: t1.id, dependencyType: 'FINISH_TO_START' }),
    });
    expect(selfCycleRes.status).toBe(422);

    const triCycleRes = await fetch(`${baseUrl}/tasks/${t1.id}/dependencies`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ dependsOnTaskId: t3.id, dependencyType: 'FINISH_TO_START' }),
    });
    expect(triCycleRes.status).toBe(422);
    const triCycleProblem = (await triCycleRes.json()) as { code: string };
    expect(triCycleProblem.code).toBe('TASK_DEPENDENCY_CYCLE');

    // 5. Comments + Private attachment upload/confirm/download + Global Search check
    const commentRes = await fetch(`${baseUrl}/tasks/${t1.id}/comments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ body: 'Working on task deliverables cleanly [PHASE11-TEST]' }),
    });
    expect(commentRes.status).toBe(201);

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');
    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        fileName: 'p11-spec.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfBytes.length,
        moduleCode: 'M06',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignBody = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };
    const putRes = await fetch(`${rootOrigin}${presignBody.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: pdfBytes,
    });
    expect(putRes.status).toBe(200);

    const attRes = await fetch(`${baseUrl}/tasks/${t1.id}/attachments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        fileObjectId: presignBody.data.fileObjectId,
        label: 'P11 Evidence Spec',
      }),
    });
    expect(attRes.status).toBe(201);
    const attDetail = (await attRes.json()) as {
      data: { attachments: Array<{ id: string }>; activities: Array<{ actionType: string }> };
    };
    expect(attDetail.data.attachments.length).toBe(1);
    expect(attDetail.data.activities.some((a) => a.actionType === 'COMMENTED')).toBe(true);
    expect(attDetail.data.activities.some((a) => a.actionType === 'ATTACHMENT_ADDED')).toBe(true);

    const dlRes = await fetch(
      `${baseUrl}/tasks/${t1.id}/attachments/${attDetail.data.attachments[0]!.id}/download`,
      { headers: { authorization: `Bearer ${dept1Head.accessToken}` } },
    );
    expect(dlRes.status).toBe(200);

    // Scoped Global Search hides restricted project from Dept 02 head, shows to Dept 01 head
    const searchDept1 = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent(restrictedProj.code)}`,
      { headers: { authorization: `Bearer ${dept1Head.accessToken}` } },
    );
    expect(searchDept1.status).toBe(200);
    const searchDept1Body = (await searchDept1.json()) as {
      data: { results: Array<{ category: string; id: string }> };
    };
    expect(searchDept1Body.data.results.some((r) => r.category === 'PROJECT')).toBe(true);

    const searchDept2 = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent(restrictedProj.code)}`,
      { headers: { authorization: `Bearer ${dept2Head.accessToken}` } },
    );
    expect(searchDept2.status).toBe(200);
    const searchDept2Body = (await searchDept2.json()) as {
      data: { results: Array<{ category: string; id: string }> };
    };
    expect(searchDept2Body.data.results.some((r) => r.category === 'PROJECT')).toBe(false);
  });

  it('persists Kanban moves, rejects blocked FINISH_TO_START moves for rollback, spawns recurring tasks, triggers overdue alerts, verifies dashboard KPI parity & exports', async () => {
    const [dept1Head, emp1] = await Promise.all([
      loginBearer('dev.depthead'),
      loginBearer('dev.employee'),
    ]);

    const statusesRes = await fetch(`${baseUrl}/tasks/statuses`, {
      headers: { authorization: `Bearer ${dept1Head.accessToken}` },
    });
    expect(statusesRes.status).toBe(200);
    const statuses = ((await statusesRes.json()) as { data: Array<{ id: string; code: string }> })
      .data;
    const inProgressId = statuses.find((s) => s.code === 'IN_PROGRESS')!.id;
    const completedId = statuses.find((s) => s.code === 'COMPLETED')!.id;

    // 1. Create overdue recurring parent task (due yesterday) & dependent child task
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const parentRes = await fetch(`${baseUrl}/tasks`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        departmentId: dept1Head.departmentId,
        titleLo: 'ວຽກກວດປະຈຳວັນ [PHASE11-TEST]',
        titleEn: 'Daily Recurring Audit [PHASE11-TEST]',
        priority: 'URGENT',
        startAtUtc: twoDaysAgo,
        dueAtUtc: yesterday,
        recurrenceRule: 'DAILY',
        recurrenceInterval: 1,
        assigneeEmployeeIds: [emp1.employeeId],
        subtasks: [
          { titleLo: 'ກວດ 1', titleEn: 'Check 1' },
          { titleLo: 'ກວດ 2', titleEn: 'Check 2' },
        ],
      }),
    });
    expect(parentRes.status).toBe(201);
    const parentTask = (
      (await parentRes.json()) as {
        data: { id: string; taskCode: string; subtasks: Array<{ id: string }> };
      }
    ).data;

    const depTaskRes = await fetch(`${baseUrl}/tasks`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        departmentId: dept1Head.departmentId,
        titleLo: 'ວຽກລໍຖ້າຕໍ່ເນື່ອງ [PHASE11-TEST]',
        titleEn: 'Blocked Follow-up [PHASE11-TEST]',
        priority: 'MEDIUM',
        assigneeEmployeeIds: [emp1.employeeId],
      }),
    });
    expect(depTaskRes.status).toBe(201);
    const depTask = ((await depTaskRes.json()) as { data: { id: string } }).data;

    await fetch(`${baseUrl}/tasks/${depTask.id}/dependencies`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ dependsOnTaskId: parentTask.id, dependencyType: 'FINISH_TO_START' }),
    });

    // 2. Attempting to move blocked depTask to IN_PROGRESS fails with 422 (drives UI optimistic rollback)
    const blockedMove = await fetch(`${baseUrl}/tasks/${depTask.id}/status`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ statusId: inProgressId }),
    });
    expect(blockedMove.status).toBe(422);

    // 3. Run overdue notification sweep -> notifies emp1 cleanly
    const sweepRes = await fetch(`${baseUrl}/tasks/automation/sweep`, {
      method: 'POST',
      headers: { authorization: `Bearer ${dept1Head.accessToken}` },
    });
    expect(sweepRes.status).toBe(200);
    const sweepData = ((await sweepRes.json()) as { data: { overdueNotifiedCount: number } }).data;
    expect(sweepData.overdueNotifiedCount).toBeGreaterThanOrEqual(1);

    const empNotifsRes = await fetch(`${baseUrl}/notifications`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    const empNotifs = (
      (await empNotifsRes.json()) as {
        data: { items: Array<{ moduleCode: string; titleEn: string }> };
      }
    ).data;
    expect(
      empNotifs.items.some(
        (n) => n.moduleCode === 'M06' && n.titleEn.includes(parentTask.taskCode),
      ),
    ).toBe(true);

    // 4. Subtask toggle updates task progressPct to 50%
    const subToggleRes = await fetch(
      `${baseUrl}/tasks/${parentTask.id}/subtasks/${parentTask.subtasks[0]!.id}`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${emp1.accessToken}`,
        },
        body: JSON.stringify({ isCompleted: true }),
      },
    );
    expect(subToggleRes.status).toBe(200);
    expect(
      ((await subToggleRes.json()) as { data: { progressPct: number } }).data.progressPct,
    ).toBe(50);

    // 5. Move parentTask -> COMPLETED via Kanban endpoint -> persists across reload & spawns next DAILY occurrence
    const completeParent = await fetch(`${baseUrl}/tasks/${parentTask.id}/status`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ statusId: completedId }),
    });
    expect(completeParent.status).toBe(200);
    const completedParentData = (
      (await completeParent.json()) as {
        data: { statusCode: string; progressPct: number; completedAtUtc: string | null };
      }
    ).data;
    expect(completedParentData.statusCode).toBe('COMPLETED');
    expect(completedParentData.progressPct).toBe(100);
    expect(completedParentData.completedAtUtc).toBeTruthy();

    // Unblocked depTask can now move to IN_PROGRESS and persists cleanly
    const unblockedMove = await fetch(`${baseUrl}/tasks/${depTask.id}/status`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ statusId: inProgressId }),
    });
    expect(unblockedMove.status).toBe(200);

    // Verify next recurring child task was created in TODO with 0% progress
    const spawnedChild = await prisma.task.findFirst({
      where: { parentRecurringTaskId: parentTask.id, deletedAt: null },
      include: { status: true, subtasks: true },
    });
    expect(spawnedChild).toBeTruthy();
    expect(spawnedChild!.status.code).toBe('TODO');
    expect(spawnedChild!.subtasks.length).toBe(2);
    expect(spawnedChild!.subtasks.every((s) => !s.isCompleted)).toBe(true);

    // 6. Dashboard drill-down parity & employeeWorkload gate
    const dashDeptHeadRes = await fetch(`${baseUrl}/tasks/dashboard`, {
      headers: { authorization: `Bearer ${dept1Head.accessToken}` },
    });
    expect(dashDeptHeadRes.status).toBe(200);
    const dashDeptHead = (
      (await dashDeptHeadRes.json()) as {
        data: {
          canViewEmployeeWorkload: boolean;
          summary: {
            totalTasks: number;
            todoCount: number;
            inProgressCount: number;
            completedCount: number;
          };
          table: { total: number };
          charts: { employeeWorkload: unknown[] };
        };
      }
    ).data;
    expect(dashDeptHead.canViewEmployeeWorkload).toBe(true);
    expect(dashDeptHead.charts.employeeWorkload.length).toBeGreaterThanOrEqual(1);
    expect(dashDeptHead.summary.totalTasks).toBe(dashDeptHead.table.total);

    const dashCompletedRes = await fetch(`${baseUrl}/tasks/dashboard?category=COMPLETED`, {
      headers: { authorization: `Bearer ${dept1Head.accessToken}` },
    });
    const dashCompleted = (
      (await dashCompletedRes.json()) as { data: { table: { total: number } } }
    ).data;
    expect(dashCompleted.table.total).toBe(dashDeptHead.summary.completedCount);

    // Employee does NOT get team employeeWorkload breakdown
    const dashEmpRes = await fetch(`${baseUrl}/tasks/dashboard?scopeView=MY`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(dashEmpRes.status).toBe(200);
    const dashEmp = (
      (await dashEmpRes.json()) as {
        data: { canViewEmployeeWorkload: boolean; charts: { employeeWorkload: unknown[] } };
      }
    ).data;
    expect(dashEmp.canViewEmployeeWorkload).toBe(false);
    expect(dashEmp.charts.employeeWorkload).toEqual([]);

    // 7. Permission-aware Excel & PDF export
    const xlsxRes = await fetch(`${baseUrl}/tasks/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml');
    expect((await xlsxRes.arrayBuffer()).byteLength).toBeGreaterThan(500);

    const pdfRes = await fetch(`${baseUrl}/tasks/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'en' }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    expect((await pdfRes.arrayBuffer()).byteLength).toBeGreaterThan(500);
  });
});

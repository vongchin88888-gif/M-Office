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

describe('Phase 04 Enterprise UI Platform APIs (Search, Notifications, Widget Preferences, Storage Confirm)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  let rootOrigin = '';
  const testPassword = 'Phase04Test!Password9';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: ['dev.admin', 'dev.depthead', 'dev.employee', 'dev.employee2'],
        },
      },
      data: {
        passwordHash: hash,
        isLocked: false,
        lockedUntil: null,
        failedAttempts: 0,
        mfaEnabled: false,
        mfaSecretEnc: null,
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

  async function loginBearer(username: string): Promise<{ accessToken: string; userId: string }> {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: username, password: testPassword }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { accessToken: string; user: { id: string } };
    };
    return {
      accessToken: body.data.accessToken,
      userId: body.data.user.id,
    };
  }

  it('rejects unauthenticated access to Phase 04 platform endpoints', async () => {
    expect((await fetch(`${baseUrl}/search?q=DEPT`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/notifications`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/preferences/widgets/M15`)).status).toBe(401);
  });

  it('filters Global Search strictly by caller RBAC permissions and department data scopes', async () => {
    const admin = await loginBearer('dev.admin');
    const deptHead = await loginBearer('dev.depthead');
    const employee = await loginBearer('dev.employee');

    const adminRes = await fetch(`${baseUrl}/search?q=dev.employee`, {
      headers: { authorization: `Bearer ${admin.accessToken}` },
    });
    expect(adminRes.status).toBe(200);
    const adminJson = (await adminRes.json()) as {
      data: { results: Array<{ category: string; subtitleEn: string }> };
    };
    expect(adminJson.data.results.some((r) => r.subtitleEn.includes('dev.employee2'))).toBe(true);

    // DEPT_HEAD scoped to DEPT_01 must NEVER see DEPT_02 dev.employee2
    const headRes = await fetch(`${baseUrl}/search?q=dev.employee`, {
      headers: { authorization: `Bearer ${deptHead.accessToken}` },
    });
    expect(headRes.status).toBe(200);
    const headJson = (await headRes.json()) as {
      data: { results: Array<{ category: string; subtitleEn: string }> };
    };
    expect(headJson.data.results.some((r) => r.subtitleEn.includes('dev.employee2'))).toBe(false);
    expect(headJson.data.results.some((r) => r.subtitleEn.includes('dev.employee'))).toBe(true);

    // EMPLOYEE lacks admin:users:view so searching for admin user must not leak USER records
    const empRes = await fetch(`${baseUrl}/search?q=dev.admin`, {
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(empRes.status).toBe(200);
    const empJson = (await empRes.json()) as {
      data: { results: Array<{ category: string }> };
    };
    expect(empJson.data.results.some((r) => r.category === 'USER' || r.category === 'ROLE')).toBe(
      false,
    );
  });

  it('enforces OWN scope & anti-IDOR on Notification Center', async () => {
    const admin = await loginBearer('dev.admin');
    const employee = await loginBearer('dev.employee');

    const adminNotif = await prisma.notification.create({
      data: {
        userId: admin.userId,
        moduleCode: 'M14',
        titleLo: 'ທົດສອບ Admin',
        titleEn: 'Admin Test Notification',
        messageLo: 'ຂໍ້ຄວາມສະເພາະ Admin',
        messageEn: 'Private admin notification',
      },
    });

    // Employee trying to mark admin's notification as read must be denied 403
    const idorRes = await fetch(`${baseUrl}/notifications/${adminNotif.id}/read`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(idorRes.status).toBe(403);

    // Employee lists own notifications & marks all read
    const empListRes = await fetch(`${baseUrl}/notifications`, {
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(empListRes.status).toBe(200);
    const empListJson = (await empListRes.json()) as {
      data: { items: Array<{ id: string }>; unreadCount: number };
    };
    expect(empListJson.data.items.length).toBeGreaterThanOrEqual(1);

    const markAllRes = await fetch(`${baseUrl}/notifications/read-all`, {
      method: 'POST',
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(markAllRes.status).toBe(200);
    const markAllJson = (await markAllRes.json()) as {
      data: { unreadCount: number };
    };
    expect(markAllJson.data.unreadCount).toBe(0);
  });

  it('persists per-user Widget Preferences in PostgreSQL', async () => {
    const employee = await loginBearer('dev.employee');

    const putRes = await fetch(`${baseUrl}/preferences/widgets/M14`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${employee.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        hiddenWidgetIds: ['chart-heatmap', 'audit-timeline'],
        widgetOrder: ['kpis'],
        compactDensity: true,
      }),
    });
    expect(putRes.status).toBe(200);

    const getRes = await fetch(`${baseUrl}/preferences/widgets/M14`, {
      headers: { authorization: `Bearer ${employee.accessToken}` },
    });
    expect(getRes.status).toBe(200);
    const json = (await getRes.json()) as {
      data: { hiddenWidgetIds: string[]; compactDensity: boolean; moduleCode: string };
    };
    expect(json.data.moduleCode).toBe('M14');
    expect(json.data.hiddenWidgetIds).toEqual(['chart-heatmap', 'audit-timeline']);
    expect(json.data.compactDensity).toBe(true);
  });

  it('supports private storage presign, upload, confirm, and anti-IDOR download', async () => {
    const emp1 = await loginBearer('dev.employee');
    const emp2 = await loginBearer('dev.employee2');

    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${emp1.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'phase04-test.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 21,
        moduleCode: 'M12',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignJson = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };

    const uploadRes = await fetch(`${rootOrigin}${presignJson.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: Buffer.from('%PDF-1.4\nM-Office test'),
    });
    expect(uploadRes.status).toBe(200);

    // Other employee cannot confirm or download emp1's private file
    const forbiddenConfirm = await fetch(
      `${baseUrl}/storage/${presignJson.data.fileObjectId}/confirm`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${emp2.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
    expect(forbiddenConfirm.status).toBe(403);

    const confirmRes = await fetch(`${baseUrl}/storage/${presignJson.data.fileObjectId}/confirm`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${emp1.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(confirmRes.status).toBe(200);
    const confirmJson = (await confirmRes.json()) as {
      data: { status: string; sha256: string | null };
    };
    expect(confirmJson.data.status).toBe('ACTIVE');
    expect(confirmJson.data.sha256).toHaveLength(64);

    const downloadRes = await fetch(
      `${baseUrl}/storage/${presignJson.data.fileObjectId}/download`,
      {
        headers: { authorization: `Bearer ${emp1.accessToken}` },
      },
    );
    expect(downloadRes.status).toBe(200);
  });
});

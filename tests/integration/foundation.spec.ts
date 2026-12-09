import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';
import { runDemo103Seed } from '../../database/seeds/demo-103';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 02 Foundation Integration (PostgreSQL + Prisma + Redis + BullMQ + Storage + API)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  let adminBearer = '';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const tempPassword = 'FoundationTestPass123!';
    const hash = await hashPasswordArgon2id(tempPassword);
    await prisma.user.update({
      where: { username: 'dev.admin' },
      data: {
        passwordHash: hash,
        isLocked: false,
        lockedUntil: null,
        failedAttempts: 0,
        mfaEnabled: false,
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

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'dev.admin', password: tempPassword }),
    });
    const loginJson = (await loginRes.json()) as { data: { accessToken: string } };
    adminBearer = loginJson.data.accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (prisma) await prisma.$disconnect();
  });

  it('executes core seed repeatedly without duplicating records', async () => {
    const first = await runCoreSeed(prisma);
    const second = await runCoreSeed(prisma);

    expect(first.organizationCode).toBe('LHSE');
    expect(second.departmentsCount).toBe(first.departmentsCount);
    expect(second.departmentsCount).toBeGreaterThanOrEqual(5);
    expect(second.rolesCount).toBe(first.rolesCount);
    expect(second.permissionsCount).toBe(first.permissionsCount);
  });

  it('returns x-correlation-id and live health/readiness checks from NestJS API', async () => {
    const res = await fetch(`${baseUrl}/health/ready`, {
      headers: { 'x-correlation-id': 'integration-corr-01' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-correlation-id')).toBe('integration-corr-01');

    const body = (await res.json()) as {
      status: string;
      checks: {
        database: { status: string };
        redis: { status: string };
        queue: { status: string };
        storage: { status: string };
      };
    };
    expect(body.status).toBe('ok');
    expect(body.checks.database.status).toBe('up');
    expect(body.checks.redis.status).toBe('up');
    expect(body.checks.queue.status).toBe('up');
    expect(body.checks.storage.status).toBe('up');
  });

  it('serves real seeded LHSE organization & 5 placeholder departments on /foundation/overview', async () => {
    const res = await fetch(`${baseUrl}/foundation/overview`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        organization: { code: string; timezone: string; defaultLocale: string };
        departments: Array<{ code: string }>;
        modules: Array<{ code: string }>;
      };
    };

    expect(json.data.organization.code).toBe('LHSE');
    expect(json.data.organization.timezone).toBe('Asia/Vientiane');
    expect(json.data.organization.defaultLocale).toBe('lo');
    expect(json.data.departments.map((d) => d.code)).toEqual([
      'DEPT_01',
      'DEPT_02',
      'DEPT_03',
      'DEPT_04',
      'DEPT_05',
    ]);
    expect(json.data.modules).toHaveLength(15);
  });

  it('rejects unauthenticated storage presign, returns RFC 7807 validation error when authenticated, and uploads private object', async () => {
    const unauthRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100,
        moduleCode: 'M05',
      }),
    });
    expect(unauthRes.status).toBe(401);

    const badRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminBearer}`,
      },
      body: JSON.stringify({
        fileName: 'bad.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 100,
        moduleCode: 'M05',
      }),
    });
    expect(badRes.status).toBe(422);
    const badBody = (await badRes.json()) as { code: string; correlationId: string };
    expect(badBody.code).toBe('VALIDATION_FAILED');
    expect(badBody.correlationId).toBeTruthy();

    const goodRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminBearer}`,
      },
      body: JSON.stringify({
        fileName: 'foundation-test.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 16,
        moduleCode: 'M05',
      }),
    });
    expect(goodRes.status).toBe(201);
    const goodBody = (await goodRes.json()) as { data: { url: string; driver: string } };
    expect(goodBody.data.driver).toBe('local-private');

    const rootOrigin = baseUrl.replace(/\/api\/v1$/, '');
    const putRes = await fetch(`${rootOrigin}${goodBody.data.url}`, {
      method: 'PUT',
      body: Buffer.from('%PDF-1.4 test-doc'),
    });
    expect(putRes.status).toBe(200);
  });

  it('guards optional demo-103 seed behind SEED_DEMO_DATA=true and creates 103 synthetic employees when enabled', async () => {
    const prevFlag = process.env.SEED_DEMO_DATA;
    process.env.SEED_DEMO_DATA = 'false';
    await expect(runDemo103Seed(prisma)).rejects.toThrow(/SEED_DEMO_DATA=true/);

    process.env.SEED_DEMO_DATA = 'true';
    const demoResult = await runDemo103Seed(prisma);
    expect(demoResult.demoEmployeesTotal).toBe(103);
    expect(Object.keys(demoResult.departmentBreakdown).sort()).toEqual([
      'DEPT_01',
      'DEPT_02',
      'DEPT_03',
      'DEPT_04',
      'DEPT_05',
    ]);

    await prisma.employee.deleteMany({ where: { isDemoRecord: true } });
    process.env.SEED_DEMO_DATA = prevFlag;
  });
});

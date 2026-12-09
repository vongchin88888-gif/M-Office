import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { BackupJobDto, SecurityAuditDashboardPayload } from '@moffice/types';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parseSetCookies(res: Response): Record<string, string> {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawList =
    typeof getSetCookie === 'function'
      ? getSetCookie.call(res.headers)
      : (res.headers.get('set-cookie')?.split(/,(?=[^;]+=[^;]+)/) ?? []);

  const cookies: Record<string, string> = {};
  for (const entry of rawList) {
    const firstPart = entry.split(';')[0]?.trim() ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      cookies[firstPart.slice(0, eqIdx).trim()] = decodeURIComponent(
        firstPart.slice(eqIdx + 1).trim(),
      );
    }
  }
  return cookies;
}

function signDeviceBatch(params: {
  deviceCode: string;
  apiKey: string;
  hmacSecret: string;
  payload: Record<string, unknown>;
  nonce?: string;
}) {
  const body = JSON.stringify(params.payload);
  const timestamp = String(Date.now());
  const nonce = params.nonce ?? crypto.randomBytes(16).toString('hex');
  const bodySha = crypto.createHash('sha256').update(body).digest('hex');
  const signature = crypto
    .createHmac('sha256', params.hmacSecret)
    .update(`${params.deviceCode}:${timestamp}:${nonce}:${bodySha}`)
    .digest('hex');

  return {
    body,
    nonce,
    headers: {
      'content-type': 'application/json',
      'x-device-code': params.deviceCode,
      'x-device-api-key': params.apiKey,
      'x-device-timestamp': timestamp,
      'x-device-nonce': nonce,
      'x-device-signature': signature,
      'x-forwarded-proto': 'https',
    },
  };
}

describe('Phase 19 Security, OWASP Hardening, Immutability Triggers, Rate Limit, Batched ZKTeco & Encrypted Backup/Restore', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let originUrl = '';
  let baseUrl = '';
  const testPassword = 'Phase19Test!Password9';
  const testStartedAt = new Date();

  const createdDeviceIds: string[] = [];
  const createdFileIds: string[] = [];
  const createdObjectKeys: string[] = [];
  const createdBackupJobIds: string[] = [];
  const createdBackupFiles: string[] = [];

  async function loginBearer(identifier: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: testPassword, issueBearerToken: true }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { accessToken: string; user: { id: string } };
    };
    return { token: json.data.accessToken, userId: json.data.user.id };
  }

  async function loginCookies(identifier: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: testPassword, issueBearerToken: false }),
    });
    expect(res.status).toBe(200);
    const cookies = parseSetCookies(res);
    const cookieHeader = Object.entries(cookies)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
    return {
      cookieHeader,
      csrfToken: cookies.moffice_csrf ?? '',
    };
  }

  async function clearRedisRateLimits() {
    if (!app) return;
    const redis = app.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: ['dev.admin', 'dev.itadmin', 'dev.hrmanager', 'dev.auditor', 'dev.employee'],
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
    const httpAdapterInstance = app.getHttpAdapter().getInstance() as {
      disable?: (setting: string) => void;
    };
    httpAdapterInstance.disable?.('x-powered-by');
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    await app.listen(0);

    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    originUrl = `http://127.0.0.1:${port}`;
    baseUrl = `${originUrl}/api/v1`;

    await clearRedisRateLimits();
  }, 60000);

  afterAll(async () => {
    try {
      await clearRedisRateLimits();
      if (prisma) {
        await prisma.backupPolicy.updateMany({
          where: { policyCode: 'BKP-DAILY-0200' },
          data: { cronExpression: '0 2 * * *', retentionDays: 30, isEnabled: true },
        });

        await prisma.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
            if (createdDeviceIds.length > 0) {
              await tx.deviceIngestNonce.deleteMany({
                where: { deviceId: { in: createdDeviceIds } },
              });
              await tx.attendanceQuarantineEvent.deleteMany({
                where: { deviceId: { in: createdDeviceIds } },
              });
              await tx.deviceFailedEvent.deleteMany({
                where: { deviceId: { in: createdDeviceIds } },
              });
              await tx.attendanceRawLog.deleteMany({
                where: { biometricDeviceId: { in: createdDeviceIds } },
              });
              await tx.deviceSyncJob.deleteMany({ where: { deviceId: { in: createdDeviceIds } } });
              await tx.deviceUserMapping.deleteMany({
                where: { deviceId: { in: createdDeviceIds } },
              });
              await tx.biometricDevice.deleteMany({ where: { id: { in: createdDeviceIds } } });
            }
            await tx.attendanceDaily.deleteMany({
              where: {
                employee: { employeeCode: 'DEV-EMP-005' },
                attendanceDate: new Date('2026-11-28T00:00:00.000Z'),
              },
            });
            await tx.fileObject.deleteMany({
              where: {
                OR: [
                  ...(createdFileIds.length > 0 ? [{ id: { in: createdFileIds } }] : []),
                  { originalName: { startsWith: 'p19-rl-probe-' } },
                ],
              },
            });
            if (createdBackupJobIds.length > 0) {
              await tx.backupJob.deleteMany({ where: { id: { in: createdBackupJobIds } } });
            }
            await tx.securityEvent.deleteMany({
              where: {
                occurredAt: { gte: testStartedAt },
                eventType: { in: ['API_RATE_LIMITED', 'DEVICE_REPLAY_DETECTED'] },
              },
            });
            await tx.auditLog.deleteMany({
              where: {
                moduleCode: 'M14',
                occurredAt: { gte: testStartedAt },
              },
            });
          },
          { timeout: 30000 },
        );

        for (const key of createdObjectKeys) {
          const objPath = path.resolve(process.cwd(), '.local-storage', key);
          await fs.rm(objPath, { force: true }).catch(() => undefined);
        }
        for (const fileName of createdBackupFiles) {
          const bkpPath = path.resolve(process.cwd(), '.local-storage', 'backups', fileName);
          await fs.rm(bkpPath, { force: true }).catch(() => undefined);
        }
        await prisma.$disconnect();
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  }, 60000);

  it('sets hardened OWASP HTTP response headers and disables X-Powered-By', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toContain('geolocation=()');
    expect(res.headers.get('x-permitted-cross-domain-policies')).toBe('none');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-site');
    expect(res.headers.get('cache-control')).toContain('no-store');
    // Health endpoint intentionally uses @SkipRateLimit() so liveness probes are never throttled
    expect(res.headers.get('x-ratelimit-limit')).toBeNull();

    // Non-health authenticated/public endpoints emit X-RateLimit-* headers
    const admin = await loginBearer('dev.admin');
    const rateLimitedHeaderRes = await fetch(`${baseUrl}/search?q=phase19`, {
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(rateLimitedHeaderRes.status).toBe(200);
    expect(Number(rateLimitedHeaderRes.headers.get('x-ratelimit-limit'))).toBeGreaterThanOrEqual(1);
    expect(rateLimitedHeaderRes.headers.get('x-ratelimit-remaining')).not.toBeNull();
  });

  it('enforces CSRF double-submit protection on cookie-authenticated mutations', async () => {
    const { cookieHeader, csrfToken } = await loginCookies('dev.admin');
    expect(cookieHeader).toContain('moffice_at=');
    expect(csrfToken.length).toBeGreaterThanOrEqual(16);

    // Without x-csrf-token header -> rejected 403
    const noCsrfRes = await fetch(`${baseUrl}/security/backups/policy`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
      },
      body: JSON.stringify({ retentionDays: 45 }),
    });
    expect(noCsrfRes.status).toBe(403);

    // With valid matching x-csrf-token header -> accepted 200
    const withCsrfRes = await fetch(`${baseUrl}/security/backups/policy`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ retentionDays: 45 }),
    });
    expect(withCsrfRes.status).toBe(200);
    const updated = (await withCsrfRes.json()) as { data: { retentionDays: number } };
    expect(updated.data.retentionDays).toBe(45);

    // Restore 30 days
    const restoreRes = await fetch(`${baseUrl}/security/backups/policy`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ retentionDays: 30 }),
    });
    expect(restoreRes.status).toBe(200);
  });

  it('enforces RBAC, backup privilege separation, and SQLi/XSS query sanitization on M14 Security Dashboard', async () => {
    const [emp, auditor, admin] = await Promise.all([
      loginBearer('dev.employee'),
      loginBearer('dev.auditor'),
      loginBearer('dev.admin'),
    ]);

    // Standard employee cannot inspect security audit dashboard or trigger backups
    expect(
      (
        await fetch(`${baseUrl}/security/audit/dashboard`, {
          headers: { authorization: `Bearer ${emp.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/security/backups/run`, {
          method: 'POST',
          headers: { authorization: `Bearer ${emp.token}` },
        })
      ).status,
    ).toBe(403);

    // Auditor can inspect unified AuditLog + IntegrationHealth + BackupStatus read-only, CANNOT manage backups
    const audDashRes = await fetch(`${baseUrl}/security/audit/dashboard?sourceFilter=AUDIT_LOG`, {
      headers: { authorization: `Bearer ${auditor.token}` },
    });
    expect(audDashRes.status).toBe(200);
    const audDash = ((await audDashRes.json()) as { data: SecurityAuditDashboardPayload }).data;
    expect(audDash.canManageBackups).toBe(false);
    expect(audDash.auditActivity?.totalAuditLogs24h).toBeGreaterThanOrEqual(0);
    expect(audDash.integrationHealth?.databaseStatus).toBe('up');
    expect(audDash.integrationHealth?.redisStatus).toBe('up');
    expect(audDash.backupStatus?.encryptionEnabled).toBe(true);
    expect(audDash.backupStatus?.policy?.policyCode).toBe('BKP-DAILY-0200');

    expect(
      (
        await fetch(`${baseUrl}/security/backups/run`, {
          method: 'POST',
          headers: { authorization: `Bearer ${auditor.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/security/backups/restore-drill`, {
          method: 'POST',
          headers: { authorization: `Bearer ${auditor.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/security/backups/policy`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${auditor.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ retentionDays: 14 }),
        })
      ).status,
    ).toBe(403);

    // Parameterized SQLi / XSS probe strings return clean 200 without DB error or stack trace
    const sqliRes = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent("' UNION SELECT version()-- <script>alert(1)</script>")}`,
      { headers: { authorization: `Bearer ${admin.token}` } },
    );
    expect(sqliRes.status).toBe(200);

    const adminDashSqli = await fetch(
      `${baseUrl}/security/audit/dashboard?search=${encodeURIComponent("'; DROP TABLE audit_logs;--")}`,
      { headers: { authorization: `Bearer ${admin.token}` } },
    );
    expect(adminDashSqli.status).toBe(200);
  });

  it('enforces PostgreSQL immutability triggers preventing UPDATE/DELETE on audit_logs, security_events, and export_logs', async () => {
    const adminUser = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.admin' } });
    const probeAudit = await prisma.auditLog.create({
      data: {
        actorUserId: adminUser.id,
        actorRole: 'SUPER_ADMIN',
        moduleCode: 'M14',
        action: 'PHASE19_IMMUTABILITY_PROBE',
        entityType: 'AuditLog',
        entityId: 'p19-probe',
        correlationId: 'p19-immutability-test',
      },
    });
    const probeSec = await prisma.securityEvent.create({
      data: {
        userId: adminUser.id,
        usernameAttempt: 'dev.admin',
        eventType: 'API_RATE_LIMITED',
        severity: 'LOW',
        correlationId: 'p19-immutability-test',
      },
    });
    const probeExport = await prisma.exportLog.create({
      data: {
        userId: adminUser.id,
        moduleCode: 'M14',
        format: 'JSON',
        rowCount: 1,
        filtersJson: {},
      },
    });

    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${probeAudit.id}::uuid`,
    ).rejects.toThrow(/strictly immutable/i);

    await expect(
      prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${probeAudit.id}::uuid`,
    ).rejects.toThrow(/strictly immutable/i);

    await expect(
      prisma.$executeRaw`UPDATE security_events SET event_type = 'TAMPERED' WHERE id = ${probeSec.id}::uuid`,
    ).rejects.toThrow(/strictly immutable/i);

    await expect(
      prisma.$executeRaw`DELETE FROM export_logs WHERE id = ${probeExport.id}::uuid`,
    ).rejects.toThrow(/strictly immutable/i);

    // Cleanup probes cleanly using authorized teardown flag
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
      await tx.auditLog.delete({ where: { id: probeAudit.id } });
      await tx.securityEvent.delete({ where: { id: probeSec.id } });
      await tx.exportLog.delete({ where: { id: probeExport.id } });
    });
  });

  it('enforces upload size cap, immutable ACTIVE object overwrite prevention, IDOR download check, and safe download headers', async () => {
    const [admin, emp] = await Promise.all([loginBearer('dev.admin'), loginBearer('dev.employee')]);

    // 0. Disallowed MIME type (text/plain) rejected by allowlist
    const disallowedRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'p19-disallowed.txt',
        mimeType: 'text/plain',
        sizeBytes: 32,
        moduleCode: 'M14',
      }),
    });
    expect(disallowedRes.status).toBe(422);

    // 1. Presign upload for admin (sanitizing unsafe filename chars)
    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'p19-evidence<script>.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 32,
        moduleCode: 'M14',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignJson = (await presignRes.json()) as {
      data: { fileObjectId: string; objectKey: string; url: string };
    };
    createdFileIds.push(presignJson.data.fileObjectId);
    createdObjectKeys.push(presignJson.data.objectKey);

    const putUrl = presignJson.data.url.startsWith('http')
      ? presignJson.data.url
      : `${originUrl}${presignJson.data.url}`;

    // 2. Upload payload successfully
    const putOkRes = await fetch(putUrl, {
      method: 'PUT',
      body: Buffer.from('phase19 verified payload', 'utf8'),
    });
    expect(putOkRes.status).toBe(200);

    // 3. Re-uploading to finalized ACTIVE object returns 409 STORAGE_OBJECT_ALREADY_FINALIZED
    const putOverwriteRes = await fetch(putUrl, {
      method: 'PUT',
      body: Buffer.from('overwrite attempt', 'utf8'),
    });
    expect(putOverwriteRes.status).toBe(409);

    // 4. Other user (dev.employee) cannot download admin's private file (IDOR 403)
    const idorDownloadRes = await fetch(
      `${baseUrl}/storage/${presignJson.data.fileObjectId}/download`,
      {
        headers: { authorization: `Bearer ${emp.token}` },
      },
    );
    expect(idorDownloadRes.status).toBe(403);

    // 5. Authorized owner download URL sets sandbox CSP, nosniff, and attachment disposition
    const dlMetaRes = await fetch(`${baseUrl}/storage/${presignJson.data.fileObjectId}/download`, {
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(dlMetaRes.status).toBe(200);
    const dlMetaJson = (await dlMetaRes.json()) as { data: { url: string } };
    const getUrl = dlMetaJson.data.url.startsWith('http')
      ? dlMetaJson.data.url
      : `${originUrl}${dlMetaJson.data.url}`;
    const dlFileRes = await fetch(getUrl);
    expect(dlFileRes.status).toBe(200);
    expect(dlFileRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(dlFileRes.headers.get('content-security-policy')).toBe('sandbox');
    expect(dlFileRes.headers.get('content-disposition')).toContain('attachment; filename=');
    expect(dlFileRes.headers.get('cache-control')).toContain('no-store');

    // 6. Oversized > 25MB stream fails with 413 Payload Too Large
    const bigPresign = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'p19-oversize.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        moduleCode: 'M14',
      }),
    });
    expect(bigPresign.status).toBe(201);
    const bigJson = (await bigPresign.json()) as {
      data: { fileObjectId: string; objectKey: string; url: string };
    };
    createdFileIds.push(bigJson.data.fileObjectId);
    createdObjectKeys.push(bigJson.data.objectKey);

    const bigUrl = bigJson.data.url.startsWith('http')
      ? bigJson.data.url
      : `${originUrl}${bigJson.data.url}`;
    const overLimitBuf = Buffer.alloc(25 * 1024 * 1024 + 1024, 0x41);
    const bigPutRes = await fetch(bigUrl, { method: 'PUT', body: overLimitBuf });
    expect(bigPutRes.status).toBe(413);
  }, 30000);

  it('enforces Redis-backed per-user upload rate limit (60/min) with 429 + Retry-After and SecurityEvent logging', async () => {
    await clearRedisRateLimits();
    const admin = await loginBearer('dev.admin');

    let hit429 = false;
    let lastRetryAfter: string | null = null;
    for (let batchStart = 0; batchStart < 62; batchStart += 16) {
      const batchSize = Math.min(16, 62 - batchStart);
      const responses = await Promise.all(
        Array.from({ length: batchSize }, (_, idx) =>
          fetch(`${baseUrl}/storage/presign-upload`, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${admin.token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              fileName: `p19-rl-probe-${batchStart + idx}.pdf`,
              mimeType: 'application/pdf',
              sizeBytes: 128,
              moduleCode: 'M06',
            }),
          }),
        ),
      );
      for (const r of responses) {
        if (r.status === 429) {
          hit429 = true;
          lastRetryAfter = r.headers.get('retry-after');
        }
      }
    }

    expect(hit429).toBe(true);
    expect(Number(lastRetryAfter)).toBeGreaterThanOrEqual(1);

    const rlEvent = await prisma.securityEvent.findFirst({
      where: {
        eventType: 'API_RATE_LIMITED',
        occurredAt: { gte: testStartedAt },
      },
      orderBy: { occurredAt: 'desc' },
    });
    expect(rlEvent).not.toBeNull();
    await clearRedisRateLimits();
  }, 30000);

  it('ingests batched ZKTeco punches idempotently without N+1 duplication and rejects nonce replay', async () => {
    const [itAdmin, hrManager] = await Promise.all([
      loginBearer('dev.itadmin'),
      loginBearer('dev.hrmanager'),
    ]);

    const devCode = `ZK-P19-${Date.now().toString().slice(-6)}`;
    const createDevRes = await fetch(`${baseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itAdmin.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: devCode,
        nameLo: 'ເຄື່ອງ Phase 19 Batch Test',
        nameEn: 'Phase 19 Batched Recovery Test',
        connectionMode: 'MOCK',
        pollingIntervalSec: 60,
        clockDriftThresholdSec: 60,
      }),
    });
    expect(createDevRes.status).toBe(201);
    const createdDev = (await createDevRes.json()) as {
      data: {
        device: { id: string };
        credentials: { apiKey: string; hmacSecret: string };
      };
    };
    const devId = createdDev.data.device.id;
    createdDeviceIds.push(devId);

    const emp5 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-005' },
    });
    const mapRes = await fetch(`${baseUrl}/attendance/devices/mappings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hrManager.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: devId,
        deviceUserId: '1905',
        employeeId: emp5.id,
        isActive: true,
      }),
    });
    expect(mapRes.status).toBe(201);

    const payload = {
      deviceCode: devCode,
      batchId: `P19-BATCH-${Date.now()}`,
      adapterType: 'MOCK',
      triggerType: 'RETRY_QUEUE',
      runDailyReconcile: true,
      events: Array.from({ length: 5 }, (_, i) => ({
        externalEventId: `${devCode}-EVT-${i + 1}`,
        deviceUserId: '1905',
        punchTimeUtc: `2026-11-28T0${i + 1}:00:00.000Z`,
        rawDeviceTimestamp: `2026-11-28 0${i + 8}:00:00`,
        verifyMode: 'FINGERPRINT',
        inOutState: i === 0 ? 'CHECK_IN' : i === 4 ? 'CHECK_OUT' : 'AUTO',
      })),
    };

    const firstSigned = signDeviceBatch({
      deviceCode: devCode,
      apiKey: createdDev.data.credentials.apiKey,
      hmacSecret: createdDev.data.credentials.hmacSecret,
      payload,
    });

    const ingest1Res = await fetch(`${baseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: firstSigned.headers,
      body: firstSigned.body,
    });
    expect(ingest1Res.status).toBe(200);
    const ingest1Json = (await ingest1Res.json()) as {
      data: { insertedCount: number; duplicateCount: number };
    };
    expect(ingest1Json.data.insertedCount).toBe(5);
    expect(ingest1Json.data.duplicateCount).toBe(0);

    // Replay same nonce -> 409 REPLAY_DETECTED
    const replayRes = await fetch(`${baseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: firstSigned.headers,
      body: firstSigned.body,
    });
    expect(replayRes.status).toBe(409);

    // Fresh nonce + duplicate externalEventId batch -> idempotent 0 inserted, 5 duplicate
    const retrySigned = signDeviceBatch({
      deviceCode: devCode,
      apiKey: createdDev.data.credentials.apiKey,
      hmacSecret: createdDev.data.credentials.hmacSecret,
      payload,
    });
    const ingest2Res = await fetch(`${baseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: retrySigned.headers,
      body: retrySigned.body,
    });
    expect(ingest2Res.status).toBe(200);
    const ingest2Json = (await ingest2Res.json()) as {
      data: { insertedCount: number; duplicateCount: number };
    };
    expect(ingest2Json.data.insertedCount).toBe(0);
    expect(ingest2Json.data.duplicateCount).toBe(5);
  });

  it('executes AES-256-GCM encrypted PostgreSQL backup and isolated temporary DB restore drill via API', async () => {
    const admin = await loginBearer('dev.admin');

    const drillRes = await fetch(`${baseUrl}/security/backups/restore-drill`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect(drillRes.status).toBe(200);
    const drillJson = (await drillRes.json()) as { data: BackupJobDto };
    const job = drillJson.data;

    createdBackupJobIds.push(job.id);
    if (job.backupFileName) createdBackupFiles.push(job.backupFileName);

    expect(job.status).toBe('VERIFIED');
    expect(job.restoreVerified).toBe(true);
    expect(job.encryptionAlg).toBe('AES-256-GCM');
    expect(job.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(job.restoredTablesCount ?? 0).toBeGreaterThanOrEqual(50);

    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        moduleCode: 'M14',
        action: 'BACKUP_RESTORE_DRILL_VERIFIED',
        entityId: job.id,
      },
    });
    expect(auditEntry).not.toBeNull();
  }, 60000);
});

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule as ApiAppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { AttendanceDeviceService } from '../../apps/api/src/modules/attendance/attendance-device.service';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';
import { AppModule as GatewayAppModule } from '../../services/attendance-gateway/src/app.module';
import { GatewaySyncService } from '../../services/attendance-gateway/src/sync/gateway-sync.service';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function loginAs(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: username, password }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { accessToken: string } };
  return body.data.accessToken;
}

function signDevicePayload(params: {
  deviceCode: string;
  apiKey: string;
  hmacSecret: string;
  payload: Record<string, unknown>;
  timestamp?: string;
  nonce?: string;
}) {
  const body = JSON.stringify(params.payload);
  const timestamp = params.timestamp ?? String(Date.now());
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

describe('Phase 07 ZKTeco K50 Gateway, Secure Ingestion, Quarantine & Offline Recovery Integration', () => {
  let apiApp: INestApplication;
  let gatewayApp: INestApplication;
  let prisma: PrismaClient;
  let apiOrigin = '';
  let apiBaseUrl = '';
  let gatewayOrigin = '';
  let gatewaySyncService: GatewaySyncService;
  let apiDeviceService: AttendanceDeviceService;
  let tempQueueDir = '';
  const testPassword = 'Phase07Test!Password9';
  const createdDeviceIds: string[] = [];

  beforeAll(async () => {
    tempQueueDir = await fs.mkdtemp(path.join(os.tmpdir(), 'moffice-p07-queue-'));
    process.env.GATEWAY_QUEUE_DIR = tempQueueDir;
    process.env.GATEWAY_POLLING_ENABLED = 'false';

    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: ['dev.itadmin', 'dev.hrmanager', 'dev.auditor', 'dev.employee', 'dev.depthead'],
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

    const apiRef = await Test.createTestingModule({
      imports: [ApiAppModule],
    }).compile();
    apiApp = apiRef.createNestApplication();
    apiApp.use(cookieParser());
    apiApp.setGlobalPrefix('api/v1');
    apiApp.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await apiApp.init();
    await apiApp.listen(0);
    const apiAddr = apiApp.getHttpServer().address();
    const apiPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : 0;
    apiOrigin = `http://127.0.0.1:${apiPort}`;
    apiBaseUrl = `${apiOrigin}/api/v1`;
    apiDeviceService = apiRef.get(AttendanceDeviceService);

    const gwRef = await Test.createTestingModule({
      imports: [GatewayAppModule],
    }).compile();
    gatewayApp = gwRef.createNestApplication();
    await gatewayApp.init();
    await gatewayApp.listen(0);
    const gwAddr = gatewayApp.getHttpServer().address();
    const gwPort = typeof gwAddr === 'object' && gwAddr ? gwAddr.port : 0;
    gatewayOrigin = `http://127.0.0.1:${gwPort}`;
    gatewaySyncService = gwRef.get(GatewaySyncService);

    // Wire dynamic test ports and isolated queue dir in memory
    gatewaySyncService.configureCoreApiBaseUrl(apiBaseUrl);
    gatewaySyncService.configureQueueDirForRuntime(tempQueueDir);
    apiDeviceService.configureGatewayUrlForRuntime(gatewayOrigin);

    const redis = apiApp.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        if (createdDeviceIds.length > 0) {
          await tx.attendanceQuarantineEvent.deleteMany({
            where: { deviceId: { in: createdDeviceIds } },
          });
          await tx.deviceFailedEvent.deleteMany({
            where: { deviceId: { in: createdDeviceIds } },
          });
          await tx.attendanceRawLog.deleteMany({
            where: { biometricDeviceId: { in: createdDeviceIds } },
          });
          await tx.deviceSyncJob.deleteMany({
            where: { deviceId: { in: createdDeviceIds } },
          });
          await tx.deviceUserMapping.deleteMany({
            where: { deviceId: { in: createdDeviceIds } },
          });
          await tx.biometricDevice.deleteMany({
            where: { id: { in: createdDeviceIds } },
          });
        }
        await tx.attendanceDaily.deleteMany({
          where: {
            employee: { employeeCode: { in: ['DEV-EMP-005', 'DEV-EMP-006'] } },
            attendanceDate: {
              in: [new Date('2026-11-23T00:00:00Z'), new Date('2026-11-24T00:00:00Z')],
            },
          },
        });
      });
      await prisma.$disconnect();
    }
    if (gatewayApp) await gatewayApp.close();
    if (apiApp) {
      const redis = apiApp.get(RedisService).getClient();
      if (redis.status === 'ready') {
        const rlKeys = await redis.keys('rl:*');
        if (rlKeys.length > 0) await redis.del(...rlKeys);
      }
      await apiApp.close();
    }
    if (tempQueueDir) await fs.rm(tempQueueDir, { recursive: true, force: true });
  }, 30000);

  it('enforces RBAC, public-IP rejection, safety gate on unapproved TCP/IP hardware, TLS, HMAC, and replay protection', async () => {
    const unauthRes = await fetch(`${apiBaseUrl}/attendance/devices/dashboard`);
    expect(unauthRes.status).toBe(401);

    const [empToken, auditorToken, itToken] = await Promise.all([
      loginAs(apiBaseUrl, 'dev.employee', testPassword),
      loginAs(apiBaseUrl, 'dev.auditor', testPassword),
      loginAs(apiBaseUrl, 'dev.itadmin', testPassword),
    ]);

    const empRes = await fetch(`${apiBaseUrl}/attendance/devices/dashboard`, {
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(empRes.status).toBe(403);

    // Auditor can inspect device dashboard read-only, cannot mutate
    const audDash = await fetch(`${apiBaseUrl}/attendance/devices/dashboard`, {
      headers: { authorization: `Bearer ${auditorToken}` },
    });
    expect(audDash.status).toBe(200);
    const dashJson = (await audDash.json()) as {
      data: {
        devices: Array<{
          deviceCode: string;
          hardwareCompatibilityStatus: string;
          endpointHostMasked: string | null;
        }>;
        gatewayQueue: { reachable: boolean };
      };
    };
    expect(dashJson.data.gatewayQueue.reachable).toBe(true);
    const refFscan = dashJson.data.devices.find((d) => d.deviceCode === 'LHSE-FSCAN.008');
    expect(refFscan).toBeDefined();
    expect(refFscan?.hardwareCompatibilityStatus).toBe('PENDING_PHYSICAL_TEST');
    expect(refFscan?.endpointHostMasked).toBeNull();

    const audCreate = await fetch(`${apiBaseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${auditorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: 'ZK-AUD-BLOCK',
        nameLo: 'ທົດສອບ',
        nameEn: 'Auditor Blocked',
      }),
    });
    expect(audCreate.status).toBe(403);

    // Reject public WAN IP
    const publicIpRes = await fetch(`${apiBaseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: 'ZK-PUB-REJECT',
        nameLo: 'ເຄື່ອງສາທາລະນະ',
        nameEn: 'Public IP Reject',
        connectionMode: 'TCP_IP',
        endpointHost: '8.8.8.8',
        endpointPort: 4370,
      }),
    });
    expect(publicIpRes.status).toBe(422);

    // Register private TCP/IP device WITHOUT physical authorization -> precheck/sync must stay BLOCKED
    const tcpCode = `ZK-TCP-${Date.now().toString().slice(-6)}`;
    const createTcpRes = await fetch(`${apiBaseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: tcpCode,
        nameLo: 'ເຄື່ອງ ZKTeco K50 TCP',
        nameEn: 'ZKTeco K50 TCP Pending',
        connectionMode: 'TCP_IP',
        endpointHost: '192.168.99.20',
        endpointPort: 4370,
        commKey: '0',
        firmwareVersion: 'Ver 6.60',
        sdkVersion: 'zkemkeeper-6.x',
        tlsRequired: true,
      }),
    });
    expect(createTcpRes.status).toBe(201);
    const createdTcp = (await createTcpRes.json()) as {
      data: {
        device: { id: string; hardwareCompatibilityStatus: string };
        credentials: { apiKey: string; hmacSecret: string };
      };
    };
    createdDeviceIds.push(createdTcp.data.device.id);
    expect(createdTcp.data.device.hardwareCompatibilityStatus).toBe('PENDING_PHYSICAL_TEST');

    // Syncing unapproved TCP_IP hardware must be BLOCKED safely
    const blockedSyncRes = await fetch(
      `${apiBaseUrl}/attendance/devices/${createdTcp.data.device.id}/sync`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ triggerType: 'MANUAL_ADMIN' }),
      },
    );
    expect(blockedSyncRes.status).toBe(200);
    const blockedBody = (await blockedSyncRes.json()) as {
      data: { blocked: boolean; blockedReason: string };
    };
    expect(blockedBody.data.blocked).toBe(true);
    expect(blockedBody.data.blockedReason).toBeTruthy();

    // Direct /integrations/attendance/events security tests:
    const validPayload = {
      deviceCode: tcpCode,
      batchId: 'SEC-TEST-01',
      adapterType: 'MOCK',
      triggerType: 'MANUAL_ADMIN',
      events: [
        {
          externalEventId: 'SEC-EVT-1',
          deviceUserId: '1005',
          punchTimeUtc: '2026-11-26T01:00:00.000Z',
          rawDeviceTimestamp: '2026-11-26 08:00:00',
          verifyMode: 'FINGERPRINT',
          inOutState: 'CHECK_IN',
        },
      ],
    };

    // 1. Plain HTTP proxy / missing TLS rejected (403 TLS_REQUIRED)
    const noTlsSigned = signDevicePayload({
      deviceCode: tcpCode,
      apiKey: createdTcp.data.credentials.apiKey,
      hmacSecret: createdTcp.data.credentials.hmacSecret,
      payload: validPayload,
    });
    const noTlsRes = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: { ...noTlsSigned.headers, 'x-forwarded-proto': 'http' },
      body: noTlsSigned.body,
    });
    expect(noTlsRes.status).toBe(403);

    // 2. Forbidden fingerprint template field rejected (403 DEVICE_FORBIDDEN_COMMAND)
    const tplRes = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: noTlsSigned.headers,
      body: JSON.stringify({ ...validPayload, fingerprintTemplate: 'FORBIDDEN' }),
    });
    expect(tplRes.status).toBe(403);

    // 3. Wrong API key / tampered HMAC rejected (401 DEVICE_AUTH_INVALID)
    const badHmac = signDevicePayload({
      deviceCode: tcpCode,
      apiKey: createdTcp.data.credentials.apiKey,
      hmacSecret: 'wrong-secret-0000000000000000000000',
      payload: validPayload,
    });
    const badHmacRes = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: badHmac.headers,
      body: badHmac.body,
    });
    expect(badHmacRes.status).toBe(401);

    // 4. Expired timestamp rejected (401 DEVICE_TIMESTAMP_EXPIRED)
    const staleSigned = signDevicePayload({
      deviceCode: tcpCode,
      apiKey: createdTcp.data.credentials.apiKey,
      hmacSecret: createdTcp.data.credentials.hmacSecret,
      payload: validPayload,
      timestamp: String(Date.now() - 3600_000),
    });
    const staleRes = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: staleSigned.headers,
      body: staleSigned.body,
    });
    expect(staleRes.status).toBe(401);

    // 5. Valid TLS + HMAC succeeds ONCE, then exact nonce replay fails (409 REPLAY_DETECTED)
    const goodSigned = signDevicePayload({
      deviceCode: tcpCode,
      apiKey: createdTcp.data.credentials.apiKey,
      hmacSecret: createdTcp.data.credentials.hmacSecret,
      payload: validPayload,
    });
    const firstOk = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: goodSigned.headers,
      body: goodSigned.body,
    });
    expect(firstOk.status).toBe(200);

    const replayRes = await fetch(`${apiBaseUrl}/integrations/attendance/events`, {
      method: 'POST',
      headers: goodSigned.headers,
      body: goodSigned.body,
    });
    expect(replayRes.status).toBe(409);
  });

  it('prevents duplicates across Mock & USB imports, detects clock drift, quarantines unknown users, and resolves them transactionally', async () => {
    const [itToken, hrToken] = await Promise.all([
      loginAs(apiBaseUrl, 'dev.itadmin', testPassword),
      loginAs(apiBaseUrl, 'dev.hrmanager', testPassword),
    ]);

    const mockCode = `ZK-MOCK-${Date.now().toString().slice(-6)}`;
    const createMockRes = await fetch(`${apiBaseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: mockCode,
        nameLo: 'ເຄື່ອງຈຳລອງ Mock K50',
        nameEn: 'Mock ZKTeco K50',
        connectionMode: 'MOCK',
        pollingIntervalSec: 60,
        clockDriftThresholdSec: 60,
      }),
    });
    expect(createMockRes.status).toBe(201);
    const mockDeviceId = ((await createMockRes.json()) as { data: { device: { id: string } } }).data
      .device.id;
    createdDeviceIds.push(mockDeviceId);

    const emp5 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-005' },
    });
    const emp6 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-006' },
    });

    // HR Manager creates explicit employee-to-PIN mapping for PIN 1005 -> DEV-EMP-005 (leaving 999999 unmapped)
    const mapRes = await fetch(`${apiBaseUrl}/attendance/devices/mappings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId: mockDeviceId,
        deviceUserId: '1005',
        employeeId: emp5.id,
        isActive: true,
      }),
    });
    expect(mapRes.status).toBe(201);

    // Sync via Gateway MockAdapter with 1 mapped punch + 1 unknown PIN punch + 120s clock drift alert
    const mockSyncRes = await fetch(`${apiBaseUrl}/attendance/devices/${mockDeviceId}/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        triggerType: 'MANUAL_ADMIN',
        mockScenario: {
          simulatedClockDriftSec: 120,
          punches: [
            {
              deviceUserId: '1005',
              punchTimeLocal: '2026-11-24 07:55:00',
              verifyMode: 'FINGERPRINT',
              inOutState: 'CHECK_IN',
            },
            {
              deviceUserId: '999999',
              deviceUserNameRaw: 'Unknown Visitor',
              punchTimeLocal: '2026-11-24 08:10:00',
              verifyMode: 'PIN',
              inOutState: 'CHECK_IN',
            },
          ],
        },
      }),
    });
    expect(mockSyncRes.status).toBe(200);
    const mockSyncBody = (await mockSyncRes.json()) as {
      data: {
        ingestResult: {
          insertedCount: number;
          quarantinedCount: number;
          driftAlertTriggered: boolean;
        };
      };
    };
    expect(mockSyncBody.data.ingestResult.insertedCount).toBe(1);
    expect(mockSyncBody.data.ingestResult.quarantinedCount).toBe(1);
    expect(mockSyncBody.data.ingestResult.driftAlertTriggered).toBe(true);

    // Confirm unknown PIN 999999 was NOT assigned to any employee in attendance_raw_logs
    const rawFor999 = await prisma.attendanceRawLog.count({
      where: { biometricDeviceId: mockDeviceId, deviceUserId: '999999' },
    });
    expect(rawFor999).toBe(0);

    // Repeated USB import with exact duplicate of PIN 1005 (07:55) & 999999 (08:10) + 1 new afternoon punch (17:05)
    const usbContent = [
      '1005\t2026-11-24 07:55:00\t1\t0\t1',
      '999999\t2026-11-24 08:10:00\t1\t0\t3',
      '1005\t2026-11-24 17:05:00\t1\t1\t1',
    ].join('\n');
    const usbRes = await fetch(`${apiBaseUrl}/attendance/devices/${mockDeviceId}/usb-import`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hrToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'k50_attlog.dat',
        fileFormat: 'DAT',
        content: usbContent,
        runDailyReconcile: true,
      }),
    });
    expect(usbRes.status).toBe(200);
    const usbBody = (await usbRes.json()) as {
      data: {
        parsedCount: number;
        ingestResult: { insertedCount: number; duplicateCount: number; quarantinedCount: number };
      };
    };
    expect(usbBody.data.parsedCount).toBe(3);
    expect(usbBody.data.ingestResult.insertedCount).toBe(1);
    expect(usbBody.data.ingestResult.duplicateCount).toBe(2);
    expect(usbBody.data.ingestResult.quarantinedCount).toBe(0);

    // Resolve quarantined PIN 999999 -> DEV-EMP-006
    const quarantineRow = await prisma.attendanceQuarantineEvent.findFirstOrThrow({
      where: { deviceId: mockDeviceId, deviceUserId: '999999', status: 'UNMAPPED' },
    });
    const resolveRes = await fetch(
      `${apiBaseUrl}/attendance/devices/quarantine/${quarantineRow.id}/resolve`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${hrToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          employeeId: emp6.id,
          createMapping: true,
          resolveAllForUser: true,
          runDailyReconcile: true,
        }),
      },
    );
    expect(resolveRes.status).toBe(200);
    const resolveBody = (await resolveRes.json()) as {
      data: { resolvedCount: number; promotedRawCount: number };
    };
    expect(resolveBody.data.resolvedCount).toBe(1);
    expect(resolveBody.data.promotedRawCount).toBe(1);

    const emp6Logs = await prisma.attendanceRawLog.count({
      where: { biometricDeviceId: mockDeviceId, employeeId: emp6.id },
    });
    expect(emp6Logs).toBe(1);
  });

  it('persists queued batches in gateway disk queue during network outage and delivers them cleanly on recovery', async () => {
    const itToken = await loginAs(apiBaseUrl, 'dev.itadmin', testPassword);

    const recCode = `ZK-REC-${Date.now().toString().slice(-6)}`;
    const createRes = await fetch(`${apiBaseUrl}/attendance/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceCode: recCode,
        nameLo: 'ເຄື່ອງທົດສອບກູ້ຄືນເຄືອຂ່າຍ',
        nameEn: 'Recovery Queue K50',
        connectionMode: 'MOCK',
      }),
    });
    expect(createRes.status).toBe(201);
    const deviceId = ((await createRes.json()) as { data: { device: { id: string } } }).data.device
      .id;
    createdDeviceIds.push(deviceId);

    const emp5 = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: 'DEV-EMP-005' },
    });
    await fetch(`${apiBaseUrl}/attendance/devices/mappings`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        deviceUserId: '5005',
        employeeId: emp5.id,
        isActive: true,
      }),
    });

    // Simulate network outage between attendance-gateway and Core API
    gatewaySyncService.configureCoreApiBaseUrl('http://127.0.0.1:1/api/v1');

    const offlineSyncRes = await fetch(`${apiBaseUrl}/attendance/devices/${deviceId}/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        triggerType: 'RECONCILIATION',
        mockScenario: {
          punches: [
            {
              deviceUserId: '5005',
              punchTimeLocal: '2026-11-23 08:02:00',
              verifyMode: 'FINGERPRINT',
              inOutState: 'CHECK_IN',
              isDelayedRecord: true,
            },
          ],
        },
      }),
    });
    expect(offlineSyncRes.status).toBe(200);
    const offlineBody = (await offlineSyncRes.json()) as {
      data: { queued: boolean; queueStats: { pendingCount: number } };
    };
    expect(offlineBody.data.queued).toBe(true);
    expect(offlineBody.data.queueStats.pendingCount).toBeGreaterThanOrEqual(1);

    // Verify zero events lost on disk queue and surfaced in Device Dashboard
    const dashWhileOutage = await fetch(`${apiBaseUrl}/attendance/devices/dashboard`, {
      headers: { authorization: `Bearer ${itToken}` },
    });
    expect(dashWhileOutage.status).toBe(200);
    const dashBody = (await dashWhileOutage.json()) as {
      data: { summary: { gatewayPendingQueueCount: number } };
    };
    expect(dashBody.data.summary.gatewayPendingQueueCount).toBeGreaterThanOrEqual(1);

    // Restore network link to Core API & flush queued batches
    gatewaySyncService.configureCoreApiBaseUrl(apiBaseUrl);
    const flushRes = await fetch(`${apiBaseUrl}/attendance/devices/queue/flush`, {
      method: 'POST',
      headers: { authorization: `Bearer ${itToken}` },
    });
    expect(flushRes.status).toBe(200);
    const flushBody = (await flushRes.json()) as {
      data: {
        flushedCount: number;
        queueStats: { pendingCount: number };
        results: Array<{ insertedCount: number }>;
      };
    };
    expect(flushBody.data.flushedCount).toBeGreaterThanOrEqual(1);
    expect(flushBody.data.queueStats.pendingCount).toBe(0);
    expect(flushBody.data.results.some((r) => r.insertedCount === 1)).toBe(true);

    // Verify Device Fleet exports (.xlsx & .pdf)
    const [xlsxRes, pdfRes] = await Promise.all([
      fetch(`${apiBaseUrl}/attendance/devices/export`, {
        method: 'POST',
        headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
      }),
      fetch(`${apiBaseUrl}/attendance/devices/export`, {
        method: 'POST',
        headers: { authorization: `Bearer ${itToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'pdf', locale: 'en' }),
      }),
    ]);
    expect(xlsxRes.status).toBe(200);
    expect(pdfRes.status).toBe(200);
  });
});

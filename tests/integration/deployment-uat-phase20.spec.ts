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
import type { AdminOperationsStatusPayload, MaintenanceModeStateDto } from '@moffice/types';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { HealthController } from '../../apps/api/src/health/health.controller';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';
import {
  applyProductionImportBundle,
  validateProductionImportBundle,
} from '../../scripts/prod-import.mjs';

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

describe('Phase 20 Deployment, Maintenance Mode, Prometheus Metrics & Production Data Import', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let originUrl = '';
  let baseUrl = '';
  const testPassword = ['Phase20Test', '!Pass9'].join('');
  const testStartedAt = new Date();
  let tempRootDir = '';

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

  async function clearRedisKeys() {
    if (!app) return;
    const redis = app.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
    await redis.del('moffice:sys:maintenance_mode');
  }

  beforeAll(async () => {
    tempRootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'moffice-phase20-'));
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    // Ensure clean disabled maintenance baseline before test run
    await prisma.systemConfig.deleteMany({
      where: { key: 'platform.maintenance_mode' },
    });

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: ['dev.admin', 'dev.itadmin', 'dev.auditor', 'dev.employee'],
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

    await clearRedisKeys();
  }, 60_000);

  afterAll(async () => {
    try {
      await clearRedisKeys();
      if (prisma) {
        await prisma.systemConfig.deleteMany({
          where: { key: 'platform.maintenance_mode' },
        });
        await prisma.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
            await tx.securityEvent.deleteMany({
              where: {
                occurredAt: { gte: testStartedAt },
                eventType: {
                  in: ['SYSTEM_MAINTENANCE_ENABLED', 'SYSTEM_MAINTENANCE_DISABLED'],
                },
              },
            });
            await tx.auditLog.deleteMany({
              where: {
                occurredAt: { gte: testStartedAt },
                moduleCode: 'M15',
                action: {
                  in: [
                    'MAINTENANCE_MODE_ENABLED',
                    'MAINTENANCE_MODE_DISABLED',
                    'SYSTEM_MONITOR_CHECK',
                  ],
                },
              },
            });
          },
          { timeout: 30_000 },
        );
        await prisma.$disconnect();
      }
      if (app) await app.close();
      if (tempRootDir) await fs.rm(tempRootDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors during shutdown
    }
  });

  it('serves /health/maintenance, /health/prometheus and enforces RBAC on /admin/operations/status', async () => {
    const maintRes = await fetch(`${baseUrl}/health/maintenance`);
    expect(maintRes.status).toBe(200);
    const maintBody = (await maintRes.json()) as { data: MaintenanceModeStateDto };
    expect(maintBody.data.enabled).toBe(false);

    const promRes = await fetch(`${baseUrl}/health/prometheus`);
    expect(promRes.status).toBe(200);
    const promText = await promRes.text();
    expect(promText).toContain('moffice_up 1');
    expect(promText).toContain('moffice_dependency_up{dependency="postgres"} 1');

    // Employee must receive 403 on operations console endpoint
    const emp = await loginBearer('dev.employee');
    const empOps = await fetch(`${baseUrl}/admin/operations/status`, {
      headers: { authorization: `Bearer ${emp.token}` },
    });
    expect(empOps.status).toBe(403);

    // Auditor & Admin can read operations status and receive honest blocked release gates
    const auditor = await loginBearer('dev.auditor');
    const audOps = await fetch(`${baseUrl}/admin/operations/status`, {
      headers: { authorization: `Bearer ${auditor.token}` },
    });
    expect(audOps.status).toBe(200);
    const statusJson = (await audOps.json()) as { data: AdminOperationsStatusPayload };
    expect(statusJson.data.productionReady).toBe(false);
    expect(statusJson.data.infrastructure.databaseStatus).toBe('up');
    expect(statusJson.data.infrastructure.redisStatus).toBe('up');
    expect(
      statusJson.data.releaseGates.some((g) => g.key === 'zkteco-hardware-verified' && !g.passed),
    ).toBe(true);
    expect(statusJson.data.releaseGates.some((g) => g.key === 'no-demo-data' && !g.passed)).toBe(
      true,
    );
    expect(
      statusJson.data.releaseGates.some((g) => g.key === 'uat-signoff-register' && !g.passed),
    ).toBe(true);
  });

  it('enforces Prometheus scrape bearer token whenever METRICS_SCRAPE_TOKEN is configured', async () => {
    const healthCtrl = app.get(HealthController);
    const fakeConfig = {
      get: (key: string) =>
        key === 'METRICS_SCRAPE_TOKEN' ? 'phase20-prom-secret-token-value' : undefined,
    };
    const origConfig = (healthCtrl as unknown as { configService: unknown }).configService;
    (healthCtrl as unknown as { configService: unknown }).configService = fakeConfig;

    try {
      const noAuth = await fetch(`${baseUrl}/health/prometheus`);
      expect(noAuth.status).toBe(401);

      const badAuth = await fetch(`${baseUrl}/health/prometheus`, {
        headers: { authorization: 'Bearer wrong-token' },
      });
      expect(badAuth.status).toBe(401);

      const goodAuth = await fetch(`${baseUrl}/health/prometheus`, {
        headers: { authorization: 'Bearer phase20-prom-secret-token-value' },
      });
      expect(goodAuth.status).toBe(200);
      expect(await goodAuth.text()).toContain('moffice_up 1');
    } finally {
      (healthCtrl as unknown as { configService: unknown }).configService = origConfig;
    }
  });

  it('toggles global Maintenance Mode, blocks normal employee traffic with 503 while preserving admin & health routes, and audits lifecycle', async () => {
    const adminCookies = await loginCookies('dev.admin');
    const empBearer = await loginBearer('dev.employee');
    const auditorCookies = await loginCookies('dev.auditor');

    // Auditor lacks admin:roles:manage and cannot toggle maintenance
    const audToggle = await fetch(`${baseUrl}/admin/operations/maintenance`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: auditorCookies.cookieHeader,
        'x-csrf-token': auditorCookies.csrfToken,
      },
      body: JSON.stringify({ enabled: true }),
    });
    expect(audToggle.status).toBe(403);

    // Enable maintenance mode via admin cookie + CSRF
    const enableRes = await fetch(`${baseUrl}/admin/operations/maintenance`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookies.cookieHeader,
        'x-csrf-token': adminCookies.csrfToken,
      },
      body: JSON.stringify({
        enabled: true,
        noticeLo: 'ທົດສອບໂໝດບຳລຸງຮັກສາ Phase 20',
        noticeEn: 'Phase 20 scheduled maintenance window test',
        estimatedEndAtUtc: '2026-12-08T18:00:00.000Z',
      }),
    });
    expect(enableRes.status).toBe(200);

    // Public maintenance state endpoint reflects active maintenance
    const pubMaint = await fetch(`${baseUrl}/health/maintenance`);
    expect(pubMaint.status).toBe(200);
    const pubData = (await pubMaint.json()) as { data: MaintenanceModeStateDto };
    expect(pubData.data.enabled).toBe(true);
    expect(pubData.data.noticeEn).toBe('Phase 20 scheduled maintenance window test');

    // Employee ESS API must be rejected cleanly with 503 SYSTEM_MAINTENANCE_ACTIVE
    const blockedEss = await fetch(`${baseUrl}/ess/dashboard`, {
      headers: { authorization: `Bearer ${empBearer.token}` },
    });
    expect(blockedEss.status).toBe(503);
    const blockedBody = (await blockedEss.json()) as { code?: string };
    expect(blockedBody.code).toBe('SYSTEM_MAINTENANCE_ACTIVE');

    // Employee /auth/me remains allowed cleanly
    const empMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${empBearer.token}` },
    });
    expect(empMe.status).toBe(200);

    // Admin retains normal access even to /tasks/dashboard during maintenance
    const adminTasks = await fetch(`${baseUrl}/tasks/dashboard`, {
      headers: { cookie: adminCookies.cookieHeader },
    });
    expect(adminTasks.status).toBe(200);

    // Trigger manual monitor sweep audit event
    const sweepRes = await fetch(`${baseUrl}/admin/operations/monitor-check`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookies.cookieHeader,
        'x-csrf-token': adminCookies.csrfToken,
      },
    });
    expect(sweepRes.status).toBe(200);

    // Disable maintenance mode cleanly
    const disableRes = await fetch(`${baseUrl}/admin/operations/maintenance`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookies.cookieHeader,
        'x-csrf-token': adminCookies.csrfToken,
      },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableRes.status).toBe(200);

    // Employee ESS recovers to 200 immediately
    const recoveredEss = await fetch(`${baseUrl}/ess/dashboard`, {
      headers: { authorization: `Bearer ${empBearer.token}` },
    });
    expect(recoveredEss.status).toBe(200);

    const auditCount = await prisma.auditLog.count({
      where: {
        occurredAt: { gte: testStartedAt },
        moduleCode: 'M15',
        action: {
          in: ['MAINTENANCE_MODE_ENABLED', 'MAINTENANCE_MODE_DISABLED', 'SYSTEM_MONITOR_CHECK'],
        },
      },
    });
    expect(auditCount).toBeGreaterThanOrEqual(3);
  });

  it('validates clean production bundles, hard-rejects demo/cycle/dirty DB imports, and commits cleanly inside rolled-back DB tx', async () => {
    const cleanDir = path.join(tempRootDir, 'clean-bundle');
    await fs.mkdir(cleanDir, { recursive: true });

    await fs.writeFile(
      path.join(cleanDir, 'departments.csv'),
      [
        'code,nameLo,nameEn,sortOrder',
        'PROD_D1,ພະແນກບໍລິຫານ,General Administration,1',
        'PROD_D2,ພະແນກບັນຊີ,Finance and Accounting,2',
        'PROD_D3,ພະແນກຊັບພະຍາກອນມະນຸດ,Human Resources,3',
        'PROD_D4,ພະແນກວິຊາການ,Technical Operations,4',
        'PROD_D5,ພະແນກໄອທີ,Information Technology,5',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'positions.csv'),
      [
        'code,titleLo,titleEn,departmentCode,jobGradeCode',
        'PROD_POS_DIR,ຫົວໜ້າພະແນກ,Department Director,PROD_D1,GRADE_HEAD',
        'PROD_POS_STF,ພະນັກງານວິຊາການ,Specialist Staff,PROD_D5,GRADE_STAFF',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'employees.csv'),
      [
        'employeeCode,fullNameLo,fullNameEn,departmentCode,positionCode,managerCode,employmentStatus,hireDate,nationalId,contractNo,contractType',
        'LHSE-0001,ທ່ານ ສົມພອນ ວົງສະຫວັດ,Somphone Vongsavat,PROD_D1,PROD_POS_DIR,,ACTIVE,2024-01-15,01-99887766,CTR-LHSE-0001,PERMANENT',
        'LHSE-0002,ນາງ ຈັນທາ ແກ້ວມະນີ,Chantha Keomany,PROD_D5,PROD_POS_STF,LHSE-0001,ACTIVE,2025-03-01,01-55443322,CTR-LHSE-0002,PERMANENT',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'device-mappings.csv'),
      [
        'deviceCode,deviceUserId,employeeCode,deviceUserNameRaw',
        'LHSE-FSCAN.008,8001,LHSE-0001,Somphone',
        'LHSE-FSCAN.008,8002,LHSE-0002,Chantha',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'work-schedules.csv'),
      [
        'scheduleCode,scheduleNameLo,scheduleNameEn,workingDays,evaluationCutoffLocal,isDefault,shiftCode,shiftNameLo,shiftNameEn,startTimeLocal,endTimeLocal,graceLateMinutes,breakMinutes',
        'LHSE-STD-01,ໂມງການປົກກະຕິ,LHSE Standard Shift,MON;TUE;WED;THU;FRI,18:30,false,LHSE-SHF-DAY,ກະເຊົ້າ,Day Shift,08:00,17:00,15,60',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'leave-policies.csv'),
      [
        'leaveTypeCode,nameLo,nameEn,annualQuotaDays,carryoverMaxDays,requiresAttachmentAfterDays',
        'ANNUAL,ພັກຜ່ອນປະຈຳປີ,Annual Leave,15,5,0',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      path.join(cleanDir, 'approval-matrix.csv'),
      [
        'workflowCode,requestType,moduleCode,nameLo,nameEn,allowSelfApproval,stageOrder,stepOrder,stageKey,executionMode,stepNameLo,stepNameEn,approverType,approverRoleCode,slaHours',
        'WF_LHSE_LEAVE_P20,LEAVE_REQUEST,M04,ອະນຸມັດລາພັກ LHSE,LHSE Leave Approval,false,1,1,DEPT_HEAD_REVIEW,SEQUENTIAL,ຫົວໜ້າພະແນກ,Department Head,DEPARTMENT_HEAD,DEPT_HEAD,24',
      ].join('\n'),
      'utf8',
    );

    const preview = validateProductionImportBundle({ sourceDir: cleanDir });
    expect(preview.summary.departments).toBe(5);
    expect(preview.summary.employees).toBe(2);
    expect(preview.summary.deviceMappings).toBe(2);
    expect(preview.summary.approvalMatrixSteps).toBe(1);

    // Rejects dirty DB that still has dev/demo records
    await expect(
      applyProductionImportBundle({
        prisma,
        sourceDir: cleanDir,
        approvalRef: 'LHSE-HR-2026-001',
      }),
    ).rejects.toThrow(/PROD_IMPORT_DIRTY_DB/);

    // Rejects any DEMO-EMP / DEV-EMP / .demo.invalid artifacts in source package
    const demoDir = path.join(tempRootDir, 'demo-rejected');
    await fs.mkdir(demoDir, { recursive: true });
    await fs.writeFile(
      path.join(demoDir, 'employees.csv'),
      [
        'employeeCode,fullNameLo,fullNameEn,departmentCode,positionCode,employmentStatus,hireDate',
        'DEMO-EMP-999,ພະນັກງານທົດລອງ,Demo Employee,PROD_D1,PROD_POS_STF,ACTIVE,2025-01-01',
      ].join('\n'),
      'utf8',
    );
    expect(() => validateProductionImportBundle({ sourceDir: demoDir })).toThrow(
      /PROD_IMPORT_REJECT_DEMO/,
    );

    // Rejects circular manager reporting hierarchy
    const cycleDir = path.join(tempRootDir, 'cycle-rejected');
    await fs.mkdir(cycleDir, { recursive: true });
    await fs.writeFile(
      path.join(cycleDir, 'employees.csv'),
      [
        'employeeCode,fullNameLo,fullNameEn,departmentCode,positionCode,managerCode,employmentStatus,hireDate',
        'LHSE-A,ທ່ານ ກ,Person A,PROD_D1,PROD_POS_STF,LHSE-B,ACTIVE,2025-01-01',
        'LHSE-B,ທ່ານ ຂ,Person B,PROD_D1,PROD_POS_STF,LHSE-A,ACTIVE,2025-01-01',
      ].join('\n'),
      'utf8',
    );
    expect(() => validateProductionImportBundle({ sourceDir: cycleDir })).toThrow(
      /PROD_IMPORT_MANAGER_CYCLE/,
    );

    // Execute full atomic apply inside a rolled-back transaction simulating clean DB
    await expect(
      prisma.$transaction(
        async (tx) => {
          await tx.employee.updateMany({
            where: { isDemoRecord: true, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          await tx.user.updateMany({
            where: { isDevOnly: true, deletedAt: null },
            data: { deletedAt: new Date() },
          });

          const prevCredKey = process.env.DEVICE_CREDENTIAL_KEY;
          process.env.DEVICE_CREDENTIAL_KEY = prevCredKey || crypto.randomBytes(24).toString('hex');

          try {
            const res = await applyProductionImportBundle({
              prisma: tx,
              sourceDir: cleanDir,
              approvalRef: 'LHSE-HR-2026-001',
            });
            expect(res.ok).toBe(true);
            expect(res.summary.departments).toBe(5);
            expect(res.summary.employees).toBe(2);

            const emp1 = await tx.employee.findUniqueOrThrow({
              where: { employeeCode: 'LHSE-0001' },
            });
            const emp2 = await tx.employee.findUniqueOrThrow({
              where: { employeeCode: 'LHSE-0002' },
            });
            expect(emp2.managerId).toBe(emp1.id);
            expect(emp1.isDemoRecord).toBe(false);
            expect(emp1.nationalIdMasked).toBe('*******7766');
            expect(emp1.nationalIdEnc).toBeTruthy();

            const cfg = await tx.systemConfig.findUniqueOrThrow({
              where: { key: 'hr.approved_leave_policies_config' },
            });
            expect((cfg.valueJson as { approvalRef: string }).approvalRef).toBe('LHSE-HR-2026-001');

            const wf = await tx.workflowDefinition.findUniqueOrThrow({
              where: { code: 'WF_LHSE_LEAVE_P20' },
            });
            expect(wf.activeVersionId).toBeTruthy();
          } finally {
            process.env.DEVICE_CREDENTIAL_KEY = prevCredKey;
          }

          throw new Error('__PHASE20_ROLLBACK_TX__');
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow('__PHASE20_ROLLBACK_TX__');
  });
});

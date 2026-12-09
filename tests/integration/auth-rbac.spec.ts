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
import {
  computeTotpCode,
  decryptSecretAesGcm,
  hashPasswordArgon2id,
} from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const h of setCookieHeaders) {
    if (h.startsWith(`${name}=`)) {
      return h.slice(name.length + 1).split(';')[0] ?? null;
    }
  }
  return null;
}

describe('Phase 03 Authentication, RBAC, Scopes, Anti-IDOR & Security Audit Integration', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  const testPassword = 'Phase03Test!Password9';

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

    // Clear test rate-limit counters before running auth integration suite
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

  async function loginAs(username: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: username, password: testPassword }),
    });
    const setCookies = res.headers.getSetCookie?.() ?? [];
    const json = (await res.json()) as {
      data: { accessToken: string; csrfToken: string; user: { id: string; sessionId: string } };
    };
    return { res, setCookies, json };
  }

  it('rejects unauthenticated access to all protected auth, admin, and security APIs', async () => {
    const endpoints = [
      `${baseUrl}/auth/me`,
      `${baseUrl}/admin/users/dashboard`,
      `${baseUrl}/admin/roles`,
      `${baseUrl}/admin/permissions`,
      `${baseUrl}/security/sessions`,
      `${baseUrl}/security/audit/dashboard`,
    ];

    for (const url of endpoints) {
      const res = await fetch(url);
      expect(res.status).toBe(401);
    }
  });

  it('issues HttpOnly/SameSite cookies, enforces CSRF on cookie mutations, and detects refresh token reuse', async () => {
    const { res, setCookies, json } = await loginAs('dev.admin');
    expect(res.status).toBe(200);
    expect(json.data.accessToken).toBeTruthy();

    const rtHeader = setCookies.find((c) => c.startsWith('moffice_rt=')) ?? '';
    expect(rtHeader).toContain('HttpOnly');
    expect(rtHeader).toContain('SameSite=Lax');

    const atVal = extractCookieValue(setCookies, 'moffice_at')!;
    const rtVal = extractCookieValue(setCookies, 'moffice_rt')!;
    const csrfVal = extractCookieValue(setCookies, 'moffice_csrf')!;
    expect(atVal && rtVal && csrfVal).toBeTruthy();

    // Cookie-authenticated mutation without X-CSRF-Token must fail 403
    const csrfMissingRes = await fetch(`${baseUrl}/admin/users/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `moffice_at=${atVal}; moffice_csrf=${csrfVal}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
    });
    expect(csrfMissingRes.status).toBe(403);

    // Cookie-authenticated mutation WITH matching X-CSRF-Token succeeds
    const exportOkRes = await fetch(`${baseUrl}/admin/users/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': csrfVal,
        cookie: `moffice_at=${atVal}; moffice_csrf=${csrfVal}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
    });
    expect(exportOkRes.status).toBe(201);
    expect(exportOkRes.headers.get('content-type')).toContain('spreadsheetml');

    // Refresh token rotation
    const refreshRes1 = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `moffice_rt=${rtVal}` },
    });
    expect(refreshRes1.status).toBe(200);

    // Replaying the old rotated refresh token MUST trigger reuse detection & revoke session!
    const replayRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `moffice_rt=${rtVal}` },
    });
    expect(replayRes.status).toBe(401);

    // Original access JWT for that compromised session is immediately invalid
    const meAfterReuse = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${json.data.accessToken}` },
    });
    expect(meAfterReuse.status).toBe(401);
  });

  it('prevents employees from accessing admin APIs or other employees records (anti-IDOR)', async () => {
    const empLogin = await loginAs('dev.employee');
    const emp2 = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.employee2' } });
    const empToken = empLogin.json.data.accessToken;

    const otherUserRes = await fetch(`${baseUrl}/admin/users/${emp2.id}`, {
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(otherUserRes.status).toBe(403);

    const auditRes = await fetch(`${baseUrl}/security/audit/dashboard`, {
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(auditRes.status).toBe(403);

    const rolesRes = await fetch(`${baseUrl}/admin/roles`, {
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(rolesRes.status).toBe(403);
  });

  it('prevents department heads from accessing unauthorized departments', async () => {
    const headLogin = await loginAs('dev.depthead');
    const headToken = headLogin.json.data.accessToken;

    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });
    const dept02 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_02' } });
    const empDept1 = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.employee' } });
    const empDept2 = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.employee2' } });

    // Allowed own department dashboard
    const ownDash = await fetch(`${baseUrl}/admin/users/dashboard?departmentId=${dept01.id}`, {
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(ownDash.status).toBe(200);
    const ownDashJson = (await ownDash.json()) as {
      data: { table: { items: Array<{ departmentCode: string }> } };
      meta: { appliedScope: string };
    };
    expect(ownDashJson.meta.appliedScope).toBe('DEPARTMENT');
    expect(ownDashJson.data.table.items.every((u) => u.departmentCode === 'DEPT_01')).toBe(true);

    // Cross-department dashboard filter rejected 403
    const otherDash = await fetch(`${baseUrl}/admin/users/dashboard?departmentId=${dept02.id}`, {
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(otherDash.status).toBe(403);

    // Same-dept employee record allowed; cross-dept employee record rejected 403
    const sameDeptUser = await fetch(`${baseUrl}/admin/users/${empDept1.id}`, {
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(sameDeptUser.status).toBe(200);

    const otherDeptUser = await fetch(`${baseUrl}/admin/users/${empDept2.id}`, {
      headers: { authorization: `Bearer ${headToken}` },
    });
    expect(otherDeptUser.status).toBe(403);
  });

  it('blocks privilege escalation by IT Administrator against SUPER_ADMIN or self roles', async () => {
    const itLogin = await loginAs('dev.itadmin');
    const itToken = itLogin.json.data.accessToken;
    const itUserId = itLogin.json.data.user.id;

    const superRole = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const targetEmp = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.employee' } });

    const escalateOther = await fetch(`${baseUrl}/admin/users/${targetEmp.id}/roles`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${itToken}`,
      },
      body: JSON.stringify({ roleAssignments: [{ roleId: superRole.id }] }),
    });
    expect(escalateOther.status).toBe(403);

    const escalateSelf = await fetch(`${baseUrl}/admin/users/${itUserId}/roles`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${itToken}`,
      },
      body: JSON.stringify({ roleAssignments: [{ roleId: superRole.id }] }),
    });
    expect(escalateSelf.status).toBe(403);
  });

  it('supports immediate logout, admin session revocation, lockout, unlock, password reset, and TOTP MFA', async () => {
    // 1. Logout invalidates token immediately
    const empLogin = await loginAs('dev.employee');
    const empToken = empLogin.json.data.accessToken;
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${empToken}` },
    });
    expect(meAfterLogout.status).toBe(401);

    // 2. Admin session revocation invalidates active token immediately
    const adminLogin = await loginAs('dev.admin');
    const adminToken = adminLogin.json.data.accessToken;
    const empLogin2 = await loginAs('dev.employee');
    const empSessionId = empLogin2.json.data.user.sessionId;

    const revokeRes = await fetch(`${baseUrl}/security/sessions/${empSessionId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(revokeRes.status).toBe(200);

    const meAfterRevoke = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${empLogin2.json.data.accessToken}` },
    });
    expect(meAfterRevoke.status).toBe(401);

    // 3. Repeated failed logins lock account; Admin unlock restores access
    for (let i = 0; i < 4; i += 1) {
      const failRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: 'dev.employee2', password: 'WrongPassword!1' }),
      });
      expect(failRes.status).toBe(401);
    }
    const lockRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'dev.employee2', password: 'WrongPassword!1' }),
    });
    expect(lockRes.status).toBe(423);

    const emp2 = await prisma.user.findUniqueOrThrow({ where: { username: 'dev.employee2' } });
    const unlockRes = await fetch(`${baseUrl}/admin/users/${emp2.id}/unlock`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(unlockRes.status).toBe(200);

    const emp2Ok = await loginAs('dev.employee2');
    expect(emp2Ok.res.status).toBe(200);

    // 4. TOTP MFA setup & challenge login
    const mfaSetupRes = await fetch(`${baseUrl}/auth/mfa/setup`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2Ok.json.data.accessToken}` },
    });
    expect(mfaSetupRes.status).toBe(201);
    const setupJson = (await mfaSetupRes.json()) as {
      data: { otpauthUri: string; setupToken: string };
    };
    const secretB32 = new URL(setupJson.data.otpauthUri).searchParams.get('secret')!;
    const validTotp = computeTotpCode(secretB32);

    const mfaConfirmRes = await fetch(`${baseUrl}/auth/mfa/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp2Ok.json.data.accessToken}`,
      },
      body: JSON.stringify({ setupToken: setupJson.data.setupToken, code: validTotp }),
    });
    expect(mfaConfirmRes.status).toBe(200);

    const challengeLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'dev.employee2', password: testPassword }),
    });
    expect(challengeLogin.status).toBe(200);
    const challengeJson = (await challengeLogin.json()) as {
      data: { mfaRequired: boolean; mfaChallengeToken: string };
    };
    expect(challengeJson.data.mfaRequired).toBe(true);

    const storedEmp2 = await prisma.user.findUniqueOrThrow({ where: { id: emp2.id } });
    const decryptedSecret = decryptSecretAesGcm(
      storedEmp2.mfaSecretEnc!,
      process.env.DEVICE_CREDENTIAL_KEY!,
    );
    const verifyRes = await fetch(`${baseUrl}/auth/mfa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challengeToken: challengeJson.data.mfaChallengeToken,
        code: computeTotpCode(decryptedSecret),
      }),
    });
    expect(verifyRes.status).toBe(200);

    // 5. Auditor can view & export audit dashboard (PDF + XLSX)
    const auditorLogin = await loginAs('dev.auditor');
    const auditDash = await fetch(`${baseUrl}/security/audit/dashboard`, {
      headers: { authorization: `Bearer ${auditorLogin.json.data.accessToken}` },
    });
    expect(auditDash.status).toBe(200);

    const auditPdf = await fetch(`${baseUrl}/security/audit/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${auditorLogin.json.data.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(auditPdf.status).toBe(201);
    expect(auditPdf.headers.get('content-type')).toContain('application/pdf');

    // 6. Admin reset token issuance -> password reset confirmation revokes existing sessions
    const emp2Fresh = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        identifier: 'dev.employee2',
        password: testPassword,
        mfaCode: computeTotpCode(decryptedSecret),
      }),
    });
    expect(emp2Fresh.status).toBe(200);
    const emp2SessionToken = ((await emp2Fresh.json()) as { data: { accessToken: string } }).data
      .accessToken;

    const resetTokenRes = await fetch(`${baseUrl}/admin/users/${emp2.id}/reset-token`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(resetTokenRes.status).toBe(201);
    const resetTokenJson = (await resetTokenRes.json()) as { data: { token: string } };

    const newResetPass = 'ResetStrong!2026Pass';
    const resetConfirmRes = await fetch(`${baseUrl}/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: resetTokenJson.data.token, newPassword: newResetPass }),
    });
    expect(resetConfirmRes.status).toBe(200);

    // Existing session is immediately revoked after password reset
    const oldSessionAfterReset = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${emp2SessionToken}` },
    });
    expect(oldSessionAfterReset.status).toBe(401);
  });
});

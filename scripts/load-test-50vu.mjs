#!/usr/bin/env node
/**
 * Phase 19: 50 Concurrent Virtual Users (50-VU) Representative Read/Write Concurrency Benchmark
 * Executes 50 concurrent async virtual-user loops against a live M-Office API instance and records
 * exact measured latency (p50, p95, p99, max), throughput (req/s), and error rates cleanly.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import dotenv from 'dotenv';
import { Algorithm, hash as argon2Hash } from '@node-rs/argon2';
import { PrismaClient } from '@prisma/client';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const Redis = requireFromApi('ioredis');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const BASE_URL = (process.env.LOAD_TEST_API_URL || 'http://127.0.0.1:4010/api/v1').replace(
  /\/$/,
  '',
);
const VIRTUAL_USERS = Number(process.env.LOAD_TEST_VUS || 50);
const ITERATIONS_PER_VU = Number(process.env.LOAD_TEST_ROUNDS || 6);
const TEMP_PASSWORD = 'Phase19Load!Password9';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(latencies) {
  const s = [...latencies].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    count: s.length,
    minMs: s.length ? Number(s[0].toFixed(2)) : 0,
    avgMs: s.length ? Number((sum / s.length).toFixed(2)) : 0,
    p50Ms: percentile(s, 50),
    p95Ms: percentile(s, 95),
    p99Ms: percentile(s, 99),
    maxMs: s.length ? Number(s[s.length - 1].toFixed(2)) : 0,
  };
}

async function main() {
  const prisma = new PrismaClient();
  await prisma.$connect();

  const redis = new Redis({
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    lazyConnect: true,
  });

  const createdTaskIds = [];

  let origUsers = [];
  let prismaRef = prisma;

  try {
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);

    const seedUsernames = [
      'dev.admin',
      'dev.hrmanager',
      'dev.depthead',
      'dev.auditor',
      'dev.employee',
    ];
    origUsers = await prisma.user.findMany({
      where: { username: { in: seedUsernames } },
      select: { id: true, passwordHash: true },
    });
    const hash = await argon2Hash(TEMP_PASSWORD, {
      algorithm: Algorithm.Argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await prisma.user.updateMany({
      where: { username: { in: seedUsernames } },
      data: {
        passwordHash: hash,
        isLocked: false,
        lockedUntil: null,
        failedAttempts: 0,
        mfaEnabled: false,
      },
    });

    const tokens = {};
    for (const uname of seedUsernames) {
      const loginRes = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          identifier: uname,
          password: TEMP_PASSWORD,
          issueBearerToken: true,
        }),
      });
      if (!loginRes.ok) {
        throw new Error(`Login failed for ${uname}: HTTP ${loginRes.status}`);
      }
      const j = await loginRes.json();
      tokens[uname] = j.data.accessToken;
    }

    const [dept01, todoStatus] = await Promise.all([
      prisma.department.findFirstOrThrow({
        where: { code: 'DEPT_01', deletedAt: null },
        select: { id: true },
      }),
      prisma.taskStatusConfig.findFirstOrThrow({
        where: { category: 'TODO', isActive: true },
        select: { id: true },
      }),
    ]);

    const readLatencies = [];
    const writeLatencies = [];
    const byOperation = {};
    let totalRequests = 0;
    let error4xx = 0;
    let error5xx = 0;

    const record = (op, isWrite, ms, status) => {
      totalRequests += 1;
      if (status >= 500) error5xx += 1;
      else if (status >= 400) error4xx += 1;
      (isWrite ? writeLatencies : readLatencies).push(ms);
      if (!byOperation[op]) byOperation[op] = [];
      byOperation[op].push(ms);
    };

    const runVu = async (vuIndex) => {
      const adminToken = tokens['dev.admin'];
      const hrToken = tokens['dev.hrmanager'];
      const dhToken = tokens['dev.depthead'];
      const audToken = tokens['dev.auditor'];
      const empToken = tokens['dev.employee'];

      for (let round = 0; round < ITERATIONS_PER_VU; round += 1) {
        const scenario = (vuIndex + round) % 5;

        if (scenario === 0) {
          const t0 = performance.now();
          const res = await fetch(`${BASE_URL}/master-dashboard/dashboard`, {
            headers: { authorization: `Bearer ${adminToken}` },
          });
          await res.arrayBuffer();
          record('GET /master-dashboard/dashboard', false, performance.now() - t0, res.status);
        } else if (scenario === 1) {
          const t0 = performance.now();
          const res = await fetch(`${BASE_URL}/reports/dashboard`, {
            headers: { authorization: `Bearer ${hrToken}` },
          });
          await res.arrayBuffer();
          record('GET /reports/dashboard', false, performance.now() - t0, res.status);
        } else if (scenario === 2) {
          const t0 = performance.now();
          const res = await fetch(`${BASE_URL}/security/audit/dashboard`, {
            headers: { authorization: `Bearer ${audToken}` },
          });
          await res.arrayBuffer();
          record('GET /security/audit/dashboard', false, performance.now() - t0, res.status);
        } else if (scenario === 3) {
          const t0 = performance.now();
          const res = await fetch(`${BASE_URL}/ess/dashboard`, {
            headers: { authorization: `Bearer ${empToken}` },
          });
          await res.arrayBuffer();
          record('GET /ess/dashboard', false, performance.now() - t0, res.status);
        } else {
          // Representative concurrent DB transaction write (Task creation under advisory lock + audit log)
          const t0 = performance.now();
          const res = await fetch(`${BASE_URL}/tasks`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${dhToken}`,
            },
            body: JSON.stringify({
              departmentId: dept01.id,
              statusId: todoStatus.id,
              titleLo: `[LOAD-TEST-P19] ວຽກ VU-${vuIndex}-${round}`,
              titleEn: `[LOAD-TEST-P19] Concurrency Task VU-${vuIndex}-${round}`,
              priority: 'MEDIUM',
            }),
          });
          const body = await res.json().catch(() => null);
          if (body?.data?.id) {
            createdTaskIds.push(body.data.id);
          }
          record('POST /tasks', true, performance.now() - t0, res.status);
        }
      }
    };

    const suiteStart = performance.now();
    await Promise.all(Array.from({ length: VIRTUAL_USERS }, (_, idx) => runVu(idx)));
    const elapsedSec = Math.max(0.001, (performance.now() - suiteStart) / 1000);

    if (createdTaskIds.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.taskActivity.deleteMany({ where: { taskId: { in: createdTaskIds } } });
        await tx.taskAssignee.deleteMany({ where: { taskId: { in: createdTaskIds } } });
        await tx.task.deleteMany({ where: { id: { in: createdTaskIds } } });
        await tx.auditLog.deleteMany({ where: { entityId: { in: createdTaskIds } } });
      });
    }

    const opBreakdown = {};
    for (const [k, v] of Object.entries(byOperation)) {
      opBreakdown[k] = summarize(v);
    }

    console.log(
      JSON.stringify(
        {
          workloadProfile: {
            concurrentVirtualUsers: VIRTUAL_USERS,
            roundsPerVu: ITERATIONS_PER_VU,
            totalRequests,
            elapsedSec: Number(elapsedSec.toFixed(2)),
            throughputReqPerSec: Number((totalRequests / elapsedSec).toFixed(2)),
            http4xxCount: error4xx,
            http5xxCount: error5xx,
          },
          reads: summarize(readLatencies),
          writes: summarize(writeLatencies),
          operations: opBreakdown,
        },
        null,
        2,
      ),
    );
  } finally {
    const leftover = await prismaRef.task
      .findMany({ where: { titleEn: { contains: '[LOAD-TEST-P19]' } }, select: { id: true } })
      .catch(() => []);
    if (leftover.length > 0) {
      const ids = leftover.map((t) => t.id);
      await prismaRef
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
          await tx.taskActivity.deleteMany({ where: { taskId: { in: ids } } });
          await tx.taskAssignee.deleteMany({ where: { taskId: { in: ids } } });
          await tx.task.deleteMany({ where: { id: { in: ids } } });
          await tx.auditLog.deleteMany({ where: { entityId: { in: ids } } });
        })
        .catch(() => undefined);
    }
    for (const orig of origUsers) {
      await prismaRef.user
        .update({
          where: { id: orig.id },
          data: { passwordHash: orig.passwordHash },
        })
        .catch(() => undefined);
    }
    const rlCleanup = await redis.keys('rl:*').catch(() => []);
    if (rlCleanup.length > 0) await redis.del(...rlCleanup).catch(() => undefined);
    await redis.quit().catch(() => redis.disconnect());
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[load-test-50vu] Failed:', err);
  process.exit(1);
});

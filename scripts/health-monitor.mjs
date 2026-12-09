#!/usr/bin/env node
/**
 * Phase 20: System Health, Queue, Backup Staleness & Release Monitor CLI.
 * Usage: node scripts/health-monitor.mjs [--api-url=http://127.0.0.1:4010/api/v1]
 */
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function readFlagValue(prefix) {
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
}

async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const apiUrl = (
    readFlagValue('--api-url=') ||
    process.env.MONITOR_API_URL ||
    `http://127.0.0.1:${process.env.API_PORT || 4010}/api/v1`
  ).replace(/\/$/, '');

  const prisma = new PrismaClient();
  await prisma.$connect();

  try {
    const [liveRes, readyRes, maintRes, latestBackup, latestDrill, deviceSummary] =
      await Promise.all([
        fetchJsonWithTimeout(`${apiUrl}/health`),
        fetchJsonWithTimeout(`${apiUrl}/health/ready`),
        fetchJsonWithTimeout(`${apiUrl}/health/maintenance`),
        prisma.backupJob.findFirst({
          where: { status: { in: ['COMPLETED', 'VERIFIED'] } },
          orderBy: { completedAtUtc: 'desc' },
          select: { jobCode: true, completedAtUtc: true },
        }),
        prisma.backupJob.findFirst({
          where: { status: 'VERIFIED', restoreVerified: true },
          orderBy: { restoreVerifiedAtUtc: 'desc' },
          select: { jobCode: true, restoreVerifiedAtUtc: true, restoredTablesCount: true },
        }),
        prisma.biometricDevice.groupBy({
          by: ['healthStatus'],
          where: { deletedAt: null, isActive: true },
          _count: { _all: true },
        }),
      ]);

    const alerts = [];
    if (!liveRes.ok)
      alerts.push({
        severity: 'critical',
        code: 'API_UNREACHABLE',
        detail: liveRes.error || liveRes.status,
      });
    if (readyRes.ok && readyRes.json?.status !== 'ok') {
      alerts.push({
        severity: 'critical',
        code: 'DEPENDENCY_DEGRADED',
        checks: readyRes.json?.checks,
      });
    }
    const lastDrillMs = latestDrill?.restoreVerifiedAtUtc?.getTime() ?? 0;
    if (!lastDrillMs || Date.now() - lastDrillMs > 48 * 3600_000) {
      alerts.push({ severity: 'high', code: 'BACKUP_VERIFICATION_STALE', latestDrill });
    }

    const report = {
      checkedAtUtc: new Date().toISOString(),
      apiUrl,
      apiLiveness: liveRes.ok ? 'up' : 'unreachable',
      apiReadiness: readyRes.json?.status ?? 'unreachable',
      maintenanceEnabled: Boolean(maintRes.json?.data?.enabled),
      latestBackup,
      latestVerifiedDrill: latestDrill,
      biometricDevices: deviceSummary,
      alerts,
    };

    if (alerts.length > 0 && process.env.ALERT_WEBHOOK_URL) {
      await fetch(process.env.ALERT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(report),
      }).catch(() => undefined);
    }

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[health-monitor] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

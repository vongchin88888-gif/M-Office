#!/usr/bin/env node
/**
 * Phase 20: Encrypted Backup Verification & Controlled Database Rollback CLI.
 * Usage:
 *   node scripts/prod-rollback.mjs --list
 *   node scripts/prod-rollback.mjs --target-backup=BKP-20261203055823-E01A --verify-only
 *   node scripts/prod-rollback.mjs --target-backup=BKP-... --confirm-rollback --review-ref=INC-001
 */
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const execFileAsync = promisify(execFile);
const MAGIC_HEADER = Buffer.from('MBKP', 'ascii');

function readFlagValue(prefix) {
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
}

function resolvePgBinary(name) {
  if (process.env.PG_BIN_DIR) {
    const p = path.join(
      process.env.PG_BIN_DIR,
      process.platform === 'win32' ? `${name}.exe` : name,
    );
    if (fs.existsSync(p)) return p;
  }
  if (process.platform === 'win32') {
    const p = `C:\\Users\\Pc\\pgsql\\pgsql\\bin\\${name}.exe`;
    if (fs.existsSync(p)) return p;
  }
  return name;
}

function parseDbUrl() {
  const url = new URL(process.env.DATABASE_URL || '');
  return {
    host: url.hostname || 'localhost',
    port: url.port || '5432',
    username: decodeURIComponent(url.username || 'postgres'),
    password: decodeURIComponent(url.password || ''),
    dbName: url.pathname.replace(/^\//, '') || 'moffice_dev',
  };
}

function decryptEnvelope(envelope) {
  if (envelope.byteLength < 32 || !envelope.subarray(0, 4).equals(MAGIC_HEADER)) {
    throw new Error('Invalid MBKP backup archive header');
  }
  const rawKey =
    process.env.BACKUP_ENCRYPTION_KEY || 'dev-only-backup-encryption-key-replace-in-prod-32b';
  const key = crypto.createHash('sha256').update(rawKey, 'utf8').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, envelope.subarray(4, 16));
  decipher.setAuthTag(envelope.subarray(16, 32));
  return Buffer.concat([decipher.update(envelope.subarray(32)), decipher.final()]);
}

async function main() {
  const prisma = new PrismaClient();
  await prisma.$connect();

  try {
    if (process.argv.includes('--list')) {
      const jobs = await prisma.backupJob.findMany({
        where: { status: { in: ['COMPLETED', 'VERIFIED'] } },
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          jobCode: true,
          status: true,
          backupFileName: true,
          checksumSha256: true,
          restoreVerified: true,
          completedAtUtc: true,
        },
      });
      console.log(JSON.stringify({ availableBackups: jobs }, null, 2));
      return;
    }

    const targetJobCode = readFlagValue('--target-backup=');
    if (!targetJobCode) {
      throw new Error('Provide --list or --target-backup=<JOB_CODE>');
    }

    const job = await prisma.backupJob.findUnique({ where: { jobCode: targetJobCode } });
    if (!job || !job.encryptedObjectPath || !job.checksumSha256) {
      throw new Error(`Verified backup archive not found for jobCode=${targetJobCode}`);
    }

    const encBytes = await fsp.readFile(job.encryptedObjectPath);
    const actualSha = crypto.createHash('sha256').update(encBytes).digest('hex');
    if (actualSha !== job.checksumSha256) {
      throw new Error(
        `Checksum mismatch on ${job.jobCode}: expected=${job.checksumSha256} actual=${actualSha}`,
      );
    }
    const decrypted = decryptEnvelope(encBytes);

    const db = parseDbUrl();
    const pgEnv = { ...process.env, PGPASSWORD: db.password };
    const tmpDump = path.join(
      path.dirname(job.encryptedObjectPath),
      `${job.jobCode}-rollback.dump.tmp`,
    );
    await fsp.writeFile(tmpDump, decrypted);

    const verifyOnly =
      process.argv.includes('--verify-only') || !process.argv.includes('--confirm-rollback');
    if (verifyOnly) {
      const verifyDb = `moffice_rollback_verify_${crypto.randomBytes(2).toString('hex')}`;
      try {
        await execFileAsync(
          resolvePgBinary('psql'),
          [
            '-h',
            db.host,
            '-p',
            db.port,
            '-U',
            db.username,
            '-d',
            'postgres',
            '-c',
            `CREATE DATABASE "${verifyDb}";`,
          ],
          { env: pgEnv, timeout: 30_000 },
        );
        await execFileAsync(
          resolvePgBinary('pg_restore'),
          [
            '-h',
            db.host,
            '-p',
            db.port,
            '-U',
            db.username,
            '-d',
            verifyDb,
            '--no-owner',
            '--no-privileges',
            tmpDump,
          ],
          { env: pgEnv, timeout: 90_000 },
        );
        console.log(
          JSON.stringify({
            ok: true,
            mode: 'verify-only',
            jobCode: job.jobCode,
            checksumVerified: true,
            verifyDb,
          }),
        );
      } finally {
        await fsp.unlink(tmpDump).catch(() => undefined);
        await execFileAsync(
          resolvePgBinary('psql'),
          [
            '-h',
            db.host,
            '-p',
            db.port,
            '-U',
            db.username,
            '-d',
            'postgres',
            '-c',
            `DROP DATABASE IF EXISTS "${verifyDb}" WITH (FORCE);`,
          ],
          { env: pgEnv, timeout: 20_000 },
        ).catch(() => undefined);
      }
      return;
    }

    const reviewRef = readFlagValue('--review-ref=');
    if (!reviewRef) {
      await fsp.unlink(tmpDump).catch(() => undefined);
      throw new Error('Live rollback requires --review-ref=<INCIDENT_OR_CHANGE_TICKET>');
    }

    try {
      await execFileAsync(
        resolvePgBinary('pg_restore'),
        [
          '-h',
          db.host,
          '-p',
          db.port,
          '-U',
          db.username,
          '-d',
          db.dbName,
          '--clean',
          '--if-exists',
          '--no-owner',
          '--no-privileges',
          tmpDump,
        ],
        { env: pgEnv, timeout: 120_000 },
      );
      await prisma.auditLog.create({
        data: {
          actorRole: 'RELEASE_OPERATOR',
          moduleCode: 'M15',
          action: 'PRODUCTION_ROLLBACK_COMPLETED',
          entityType: 'DatabaseBackup',
          entityId: job.id,
          correlationId: `rollback-${Date.now()}`,
          metadataJson: { targetJobCode: job.jobCode, reviewRef },
        },
      });
      console.log(JSON.stringify({ ok: true, mode: 'restored', jobCode: job.jobCode, reviewRef }));
    } finally {
      await fsp.unlink(tmpDump).catch(() => undefined);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[prod-rollback] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

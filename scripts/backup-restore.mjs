#!/usr/bin/env node
/**
 * Phase 19: Automated AES-256-GCM Encrypted PostgreSQL Backup & Isolated Restore Verification Drill CLI.
 * Usage:
 *   node scripts/backup-restore.mjs backup
 *   node scripts/backup-restore.mjs drill
 */
import dotenv from 'dotenv';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PrismaClient, BackupJobStatus, BackupTriggerType } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const execFileAsync = promisify(execFile);
const MAGIC_HEADER = Buffer.from('MBKP', 'ascii');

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

function deriveKey() {
  const key =
    process.env.BACKUP_ENCRYPTION_KEY || 'dev-only-backup-encryption-key-replace-in-prod-32b';
  return crypto.createHash('sha256').update(key, 'utf8').digest();
}

function encryptEnvelope(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = Buffer.concat([MAGIC_HEADER, iv, tag, enc]);
  const sha256 = crypto.createHash('sha256').update(envelope).digest('hex');
  return { envelope, sha256 };
}

function decryptEnvelope(envelope) {
  if (envelope.byteLength < 32 || !envelope.subarray(0, 4).equals(MAGIC_HEADER)) {
    throw new Error('Invalid MBKP backup header');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(), envelope.subarray(4, 16));
  decipher.setAuthTag(envelope.subarray(16, 32));
  return Buffer.concat([decipher.update(envelope.subarray(32)), decipher.final()]);
}

async function runCli() {
  const mode = process.argv[2] === 'drill' ? 'drill' : 'backup';
  const prisma = new PrismaClient();
  await prisma.$connect();

  try {
    const policy = await prisma.backupPolicy.upsert({
      where: { policyCode: 'BKP-DAILY-0200' },
      update: {},
      create: {
        policyCode: 'BKP-DAILY-0200',
        nameLo: 'ນະໂຍບາຍສຳຮອງຖານຂໍ້ມູນເຂົ້າລະຫັດປະຈຳວັນ (02:00 ICT)',
        nameEn: 'Daily Encrypted PostgreSQL & Evidence Backup (02:00 ICT)',
        cronExpression: '0 2 * * *',
        retentionDays: 30,
        encryptionAlg: 'AES-256-GCM',
        isEnabled: true,
        targetDir: './.local-storage/backups',
      },
    });

    const backupDir = path.resolve(process.cwd(), policy.targetDir);
    await fsp.mkdir(backupDir, { recursive: true });
    const db = parseDbUrl();
    const pgEnv = { ...process.env, PGPASSWORD: db.password };
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    const jobCode = `BKP-${ts}-${rand}`;

    const plainPath = path.join(backupDir, `${jobCode}.dump.tmp`);
    const encName = `${jobCode}.dump.enc`;
    const encPath = path.join(backupDir, encName);

    const bkpJob = await prisma.backupJob.create({
      data: {
        jobCode,
        policyId: policy.id,
        triggerType: mode === 'drill' ? BackupTriggerType.RESTORE_DRILL : BackupTriggerType.MANUAL,
        status: BackupJobStatus.RUNNING,
        encryptionAlg: policy.encryptionAlg,
      },
    });

    const tmpRestore = path.join(backupDir, `${jobCode}-verify.dump.tmp`);
    const verifyDbName = `moffice_restore_verify_${crypto.randomBytes(2).toString('hex')}`;

    try {
      await execFileAsync(
        resolvePgBinary('pg_dump'),
        ['-Fc', '-h', db.host, '-p', db.port, '-U', db.username, '-d', db.dbName, '-f', plainPath],
        { env: pgEnv, timeout: 60_000 },
      );
      const plainBuf = await fsp.readFile(plainPath);
      const { envelope, sha256 } = encryptEnvelope(plainBuf);
      await fsp.writeFile(encPath, envelope);
      await fsp.unlink(plainPath).catch(() => undefined);

      let restoredTablesCount = null;
      if (mode === 'drill') {
        const encDisk = await fsp.readFile(encPath);
        const decrypted = decryptEnvelope(encDisk);
        await fsp.writeFile(tmpRestore, decrypted);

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
            `CREATE DATABASE "${verifyDbName}";`,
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
            verifyDbName,
            '--no-owner',
            '--no-privileges',
            tmpRestore,
          ],
          { env: pgEnv, timeout: 90_000 },
        );

        const { stdout } = await execFileAsync(
          resolvePgBinary('psql'),
          [
            '-h',
            db.host,
            '-p',
            db.port,
            '-U',
            db.username,
            '-d',
            verifyDbName,
            '-t',
            '-A',
            '-c',
            "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public'), (SELECT COUNT(*) FROM organizations), (SELECT COUNT(*) FROM users);",
          ],
          { env: pgEnv, timeout: 20_000 },
        );
        const [tbls, orgs, usrs] = stdout.trim().split('|').map(Number);
        if (!tbls || tbls < 20 || !orgs || orgs < 1 || !usrs || usrs < 1) {
          throw new Error(`Restore integrity failed: ${stdout.trim()}`);
        }
        restoredTablesCount = tbls;
      }

      const now = new Date();
      const finished = await prisma.backupJob.update({
        where: { id: bkpJob.id },
        data: {
          status: mode === 'drill' ? BackupJobStatus.VERIFIED : BackupJobStatus.COMPLETED,
          backupFileName: encName,
          encryptedObjectPath: encPath,
          sizeBytes: envelope.byteLength,
          checksumSha256: sha256,
          restoreVerified: mode === 'drill',
          restoreVerifiedAtUtc: mode === 'drill' ? now : null,
          restoreTargetDb: mode === 'drill' ? verifyDbName : null,
          restoredTablesCount,
          completedAtUtc: now,
        },
      });
      await prisma.backupPolicy.update({
        where: { id: policy.id },
        data: { lastRunAtUtc: now },
      });
      console.log(
        JSON.stringify({
          mode,
          jobCode: finished.jobCode,
          status: finished.status,
          encryptionAlg: finished.encryptionAlg,
          sizeBytes: finished.sizeBytes,
          checksumSha256: finished.checksumSha256,
          restoredTablesCount: finished.restoredTablesCount,
          retentionDays: policy.retentionDays,
        }),
      );
    } finally {
      await fsp.unlink(plainPath).catch(() => undefined);
      await fsp.unlink(tmpRestore).catch(() => undefined);
      if (mode === 'drill') {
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
            `DROP DATABASE IF EXISTS "${verifyDbName}" WITH (FORCE);`,
          ],
          { env: pgEnv, timeout: 20_000 },
        ).catch(() => undefined);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

runCli().catch((err) => {
  console.error('[backup-restore] Failed:', err);
  process.exit(1);
});

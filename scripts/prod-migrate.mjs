#!/usr/bin/env node
/**
 * Phase 20: Gated Database Migration Deployment CLI with Pre-Migration Encrypted Backup.
 * Usage:
 *   node scripts/prod-migrate.mjs --confirm-migration --review-ref=CHG-2026-001
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function readFlagValue(prefix) {
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
}

async function main() {
  const confirmed = process.argv.includes('--confirm-migration');
  const reviewRef = readFlagValue('--review-ref=');
  const env = process.env.DEPLOYMENT_ENV || process.env.NODE_ENV || 'development';

  if (!confirmed || !reviewRef) {
    throw new Error(
      'Refusing live migration: pass --confirm-migration and --review-ref=<CHANGE_TICKET>.',
    );
  }
  if (
    (env === 'production' || process.env.NODE_ENV === 'production') &&
    process.env.ALLOW_PROD_MIGRATION !== 'true'
  ) {
    throw new Error(
      'Production migration blocked: set ALLOW_PROD_MIGRATION=true after migration review approval.',
    );
  }

  const pnpmBin = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

  // 1. Capture pre-migration AES-256-GCM encrypted backup
  const backupStdout = execFileSync(process.execPath, ['scripts/backup-restore.mjs', 'backup'], {
    encoding: 'utf8',
  }).trim();

  // 2. Apply approved Prisma migrations (never migrate dev!)
  const migrateOut = execFileSync(pnpmBin, ['--filter', '@moffice/database', 'migrate:deploy'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  }).trim();

  // 3. Record audited migration event
  const prisma = new PrismaClient();
  await prisma.$connect();
  try {
    await prisma.auditLog.create({
      data: {
        actorRole: 'RELEASE_OPERATOR',
        moduleCode: 'M15',
        action: 'PRODUCTION_MIGRATION_DEPLOYED',
        entityType: 'DatabaseSchema',
        correlationId: `mig-${Date.now()}`,
        metadataJson: {
          reviewRef,
          deploymentEnv: env,
          preMigrationBackup: backupStdout,
        },
      },
    });
  } finally {
    await prisma.$disconnect();
  }

  console.log(
    JSON.stringify({
      ok: true,
      reviewRef,
      deploymentEnv: env,
      preMigrationBackup: backupStdout,
      migrateOutputSummary: migrateOut.split(/\r?\n/).slice(-5),
    }),
  );
}

main().catch((err) => {
  console.error('[prod-migrate] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

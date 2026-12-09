#!/usr/bin/env node
/**
 * Phase 20: Production Administrator Bootstrap CLI (Zero Dev Accounts, Zero Demo Data)
 * Usage:
 *   PROD_BOOTSTRAP_ADMIN_USERNAME=lhse.admin PROD_BOOTSTRAP_ADMIN_EMAIL=it-admin@lhse.la \
 *   PROD_BOOTSTRAP_ADMIN_PASSWORD='<StrongPassword>' node scripts/prod-bootstrap.mjs --confirm-bootstrap
 */
import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient, AuthTokenType, SecuritySeverity } from '@prisma/client';
import { Algorithm, hash as argon2Hash } from '@node-rs/argon2';
import {
  passwordPolicySchema,
  prodBootstrapAdminSchema,
} from '../packages/validation/dist/index.js';
import { runCoreSeed } from '../database/seeds/seed.ts';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function hasFlag(flag) {
  return process.argv.includes(flag);
}

async function main() {
  if (process.env.DEMO_MODE === 'true' || process.env.SEED_DEMO_DATA === 'true') {
    throw new Error('Refusing production bootstrap while DEMO_MODE or SEED_DEMO_DATA is true.');
  }
  if (!hasFlag('--confirm-bootstrap')) {
    throw new Error('Pass --confirm-bootstrap explicitly to execute production admin bootstrap.');
  }

  process.env.PROD_SEED_NO_DEV_USERS = 'true';
  const prisma = new PrismaClient();
  await prisma.$connect();

  try {
    const core = await runCoreSeed(prisma);
    if (core.devUsersSeeded > 0) {
      throw new Error(
        `Safety violation: devUsersSeeded=${core.devUsersSeeded} during production bootstrap.`,
      );
    }

    const demoCount = await prisma.employee.count({
      where: { isDemoRecord: true, deletedAt: null },
    });
    const devCount = await prisma.user.count({ where: { isDevOnly: true, deletedAt: null } });
    if (demoCount > 0 || devCount > 0) {
      throw new Error(
        `Target database contains disallowed demo/dev artifacts (demoEmployees=${demoCount}, devUsers=${devCount}). Clean database before production bootstrap.`,
      );
    }

    const parsed = prodBootstrapAdminSchema.parse({
      username: process.env.PROD_BOOTSTRAP_ADMIN_USERNAME,
      email: process.env.PROD_BOOTSTRAP_ADMIN_EMAIL,
      displayNameLo: process.env.PROD_BOOTSTRAP_ADMIN_NAME_LO || 'ຜູ້ດູແລລະບົບສູງສຸດ (Production)',
      displayNameEn: process.env.PROD_BOOTSTRAP_ADMIN_NAME_EN || 'Production Super Administrator',
      password: process.env.PROD_BOOTSTRAP_ADMIN_PASSWORD || undefined,
    });

    if (parsed.password) {
      passwordPolicySchema.parse(parsed.password);
    }

    const superRole = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const randomFallback = crypto.randomBytes(24).toString('base64url') + '!A1a';
    const passwordHash = await argon2Hash(parsed.password ?? randomFallback, {
      algorithm: Algorithm.Argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    const user = await prisma.user.upsert({
      where: { username: parsed.username },
      update: {
        email: parsed.email,
        displayNameLo: parsed.displayNameLo,
        displayNameEn: parsed.displayNameEn,
        isActive: true,
        isDevOnly: false,
        passwordHash,
        passwordUpdatedAt: new Date(),
      },
      create: {
        username: parsed.username,
        email: parsed.email,
        displayNameLo: parsed.displayNameLo,
        displayNameEn: parsed.displayNameEn,
        isActive: true,
        isDevOnly: false,
        passwordHash,
        passwordUpdatedAt: new Date(),
      },
    });

    const existingAssign = await prisma.userRole.findFirst({
      where: { userId: user.id, roleId: superRole.id, departmentScopeId: null },
    });
    if (!existingAssign) {
      await prisma.userRole.create({
        data: { userId: user.id, roleId: superRole.id },
      });
    }

    let activationIssued = false;
    if (!parsed.password) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      await prisma.authToken.create({
        data: {
          userId: user.id,
          tokenType: AuthTokenType.ACTIVATION,
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 3600_000),
        },
      });
      activationIssued = true;
    }

    await prisma.$transaction([
      prisma.auditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: 'SUPER_ADMIN',
          moduleCode: 'M15',
          action: 'PRODUCTION_ADMIN_BOOTSTRAPPED',
          entityType: 'User',
          entityId: user.id,
          correlationId: `bootstrap-${Date.now()}`,
          metadataJson: {
            username: user.username,
            activationIssued,
            permissionsCount: core.permissionsCount,
            rolesCount: core.rolesCount,
          },
        },
      }),
      prisma.securityEvent.create({
        data: {
          userId: user.id,
          usernameAttempt: user.username,
          eventType: 'PROD_SUPER_ADMIN_BOOTSTRAPPED',
          severity: SecuritySeverity.MEDIUM,
          correlationId: `bootstrap-${Date.now()}`,
          detailsJson: { activationIssued },
        },
      }),
    ]);

    console.log(
      JSON.stringify({
        ok: true,
        username: user.username,
        roleAssigned: 'SUPER_ADMIN',
        activationIssued,
        devUsersSeeded: core.devUsersSeeded,
        permissionsCount: core.permissionsCount,
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[prod-bootstrap] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

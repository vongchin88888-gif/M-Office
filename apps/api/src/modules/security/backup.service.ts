import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackupJobStatus, BackupTriggerType } from '@moffice/database';
import type { BackupJobDto, BackupPolicyDto } from '@moffice/types';
import { backupTriggerSchema, updateBackupPolicySchema, type ApiEnv } from '@moffice/validation';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CacheService } from '../../platform/redis/cache.service';
import { RedisService } from '../../platform/redis/redis.service';
import type { AuthContext } from '../../platform/security/auth.decorators';

const execFileAsync = promisify(execFile);
const MAGIC_HEADER = Buffer.from('MBKP', 'ascii');

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Optional() @Inject(RedisService) private readonly redisService?: RedisService,
  ) {}

  onModuleInit(): void {
    const enabled = this.configService.get('BACKUP_SCHEDULER_ENABLED', { infer: true });
    const runtimeRole = this.configService.get('API_RUNTIME_ROLE', { infer: true });
    if (!enabled || runtimeRole === 'api' || process.env.NODE_ENV === 'test') {
      return;
    }
    this.schedulerTimer = setInterval(() => {
      void this.runScheduledSweepIfDue().catch((err) => {
        this.logger.error(
          `Scheduled encrypted backup sweep error: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, 15 * 60_000);
    this.schedulerTimer.unref?.();
    this.logger.log('Automated AES-256-GCM daily backup scheduler initialized (15m cadence check)');
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private async runScheduledSweepIfDue(): Promise<void> {
    const policy = await this.ensureDefaultPolicy();
    if (!policy.isEnabled) return;

    const now = Date.now();
    const lastMs = policy.lastRunAtUtc?.getTime() ?? 0;
    if (now - lastMs < 23 * 3600_000) return;

    const redis = this.redisService?.getClient();
    if (redis) {
      if (redis.status === 'wait') await redis.connect();
      const acquired = await redis.set('backup:daily:scheduler:lock', '1', 'EX', 3600, 'NX');
      if (acquired !== 'OK') return;
    }

    const admin = await this.prisma.user.findFirst({
      where: {
        deletedAt: null,
        isActive: true,
        userRoles: { some: { role: { code: 'SUPER_ADMIN' } } },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, username: true },
    });
    if (!admin) return;

    const syntheticSystemAuth = {
      userId: admin.id,
      username: admin.username,
      roleCodes: ['SUPER_ADMIN'],
    };
    const job = await this.runEncryptedBackup(
      syntheticSystemAuth,
      { triggerType: 'MANUAL' },
      `sched-bkp-${Date.now()}`,
    );
    this.logger.log(`Automated encrypted backup completed cleanly: ${job.jobCode}`);
  }

  private resolveRepoRoot(): string {
    const cwd = process.cwd();
    if (cwd.endsWith(`${path.sep}apps${path.sep}api`)) {
      return path.resolve(cwd, '../..');
    }
    return cwd;
  }

  private resolveBackupDir(targetDir: string): string {
    return path.isAbsolute(targetDir) ? targetDir : path.resolve(this.resolveRepoRoot(), targetDir);
  }

  private resolvePgBinary(name: 'pg_dump' | 'pg_restore' | 'psql'): string {
    const winDefault = `C:\\Users\\Pc\\pgsql\\pgsql\\bin\\${name}.exe`;
    const candidates = [
      process.env.PG_BIN_DIR ? path.join(process.env.PG_BIN_DIR, name) : '',
      process.platform === 'win32' ? winDefault : '',
      name,
    ].filter(Boolean);
    return candidates[0]!;
  }

  private async resolveAvailablePgBinary(name: 'pg_dump' | 'pg_restore' | 'psql'): Promise<string> {
    if (process.env.PG_BIN_DIR) {
      const candidate = path.join(
        process.env.PG_BIN_DIR,
        process.platform === 'win32' ? `${name}.exe` : name,
      );
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        // Fallback to PATH lookup below
      }
    }
    if (process.platform === 'win32') {
      const winBin = `C:\\Users\\Pc\\pgsql\\pgsql\\bin\\${name}.exe`;
      try {
        await fs.access(winBin);
        return winBin;
      } catch {
        // Fallback to PATH
      }
    }
    return this.resolvePgBinary(name) === name ? name : name;
  }

  private getEncryptionKeyBytes(): Buffer {
    const rawKey = this.configService.get('BACKUP_ENCRYPTION_KEY', { infer: true });
    return crypto.createHash('sha256').update(rawKey, 'utf8').digest();
  }

  private parseDatabaseConnection(): {
    host: string;
    port: string;
    username: string;
    password: string;
    dbName: string;
  } {
    const rawUrl = this.configService.get('DATABASE_URL', { infer: true });
    const parsed = new URL(rawUrl);
    return {
      host: parsed.hostname || 'localhost',
      port: parsed.port || '5432',
      username: decodeURIComponent(parsed.username || 'postgres'),
      password: decodeURIComponent(parsed.password || ''),
      dbName: parsed.pathname.replace(/^\//, '') || 'moffice_dev',
    };
  }

  encryptBufferAes256Gcm(plaintext: Buffer): {
    encryptedEnvelope: Buffer;
    ciphertextSha256: string;
  } {
    const key = this.getEncryptionKeyBytes();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const envelope = Buffer.concat([MAGIC_HEADER, iv, authTag, encrypted]);
    const ciphertextSha256 = crypto.createHash('sha256').update(envelope).digest('hex');
    return { encryptedEnvelope: envelope, ciphertextSha256 };
  }

  decryptBufferAes256Gcm(envelope: Buffer): Buffer {
    if (envelope.byteLength < 32 || !envelope.subarray(0, 4).equals(MAGIC_HEADER)) {
      throw new Error('Invalid encrypted backup archive header');
    }
    const iv = envelope.subarray(4, 16);
    const authTag = envelope.subarray(16, 32);
    const ciphertext = envelope.subarray(32);
    const key = this.getEncryptionKeyBytes();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  async ensureDefaultPolicy() {
    return this.prisma.backupPolicy.upsert({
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
  }

  toPolicyDto(p: {
    id: string;
    policyCode: string;
    nameLo: string;
    nameEn: string;
    cronExpression: string;
    retentionDays: number;
    encryptionAlg: string;
    isEnabled: boolean;
    lastRunAtUtc: Date | null;
    nextRunAtUtc: Date | null;
  }): BackupPolicyDto {
    return {
      id: p.id,
      policyCode: p.policyCode,
      nameLo: p.nameLo,
      nameEn: p.nameEn,
      cronExpression: p.cronExpression,
      retentionDays: p.retentionDays,
      encryptionAlg: p.encryptionAlg,
      isEnabled: p.isEnabled,
      lastRunAtUtc: p.lastRunAtUtc ? p.lastRunAtUtc.toISOString() : null,
      nextRunAtUtc: p.nextRunAtUtc ? p.nextRunAtUtc.toISOString() : null,
    };
  }

  toJobDto(j: {
    id: string;
    jobCode: string;
    triggerType: BackupTriggerType;
    status: BackupJobStatus;
    backupFileName: string | null;
    sizeBytes: number | null;
    checksumSha256: string | null;
    encryptionAlg: string;
    restoreVerified: boolean;
    restoreVerifiedAtUtc: Date | null;
    restoredTablesCount: number | null;
    errorMessage: string | null;
    startedAtUtc: Date;
    completedAtUtc: Date | null;
    triggeredByUser?: { username: string } | null;
  }): BackupJobDto {
    return {
      id: j.id,
      jobCode: j.jobCode,
      triggerType: j.triggerType,
      status: j.status,
      backupFileName: j.backupFileName,
      sizeBytes: j.sizeBytes,
      checksumSha256: j.checksumSha256,
      encryptionAlg: j.encryptionAlg,
      restoreVerified: j.restoreVerified,
      restoreVerifiedAtUtc: j.restoreVerifiedAtUtc ? j.restoreVerifiedAtUtc.toISOString() : null,
      restoredTablesCount: j.restoredTablesCount,
      errorMessage: j.errorMessage,
      triggeredByUsername: j.triggeredByUser?.username ?? null,
      startedAtUtc: j.startedAtUtc.toISOString(),
      completedAtUtc: j.completedAtUtc ? j.completedAtUtc.toISOString() : null,
    };
  }

  async getBackupSummary(): Promise<{
    policy: BackupPolicyDto;
    encryptionEnabled: boolean;
    recentJobs: BackupJobDto[];
    lastSuccessfulBackupAtUtc: string | null;
    lastVerifiedRestoreAtUtc: string | null;
  }> {
    const policy = await this.ensureDefaultPolicy();
    const [recentJobs, lastSuccess, lastVerified] = await Promise.all([
      this.prisma.backupJob.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { triggeredByUser: { select: { username: true } } },
      }),
      this.prisma.backupJob.findFirst({
        where: { status: { in: [BackupJobStatus.COMPLETED, BackupJobStatus.VERIFIED] } },
        orderBy: { completedAtUtc: 'desc' },
        select: { completedAtUtc: true },
      }),
      this.prisma.backupJob.findFirst({
        where: { restoreVerified: true, status: BackupJobStatus.VERIFIED },
        orderBy: { restoreVerifiedAtUtc: 'desc' },
        select: { restoreVerifiedAtUtc: true },
      }),
    ]);

    return {
      policy: this.toPolicyDto(policy),
      encryptionEnabled: policy.encryptionAlg === 'AES-256-GCM',
      recentJobs: recentJobs.map((j) => this.toJobDto(j)),
      lastSuccessfulBackupAtUtc: lastSuccess?.completedAtUtc
        ? lastSuccess.completedAtUtc.toISOString()
        : null,
      lastVerifiedRestoreAtUtc: lastVerified?.restoreVerifiedAtUtc
        ? lastVerified.restoreVerifiedAtUtc.toISOString()
        : null,
    };
  }

  async updatePolicy(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<BackupPolicyDto> {
    const dto = updateBackupPolicySchema.parse(rawBody ?? {});
    const policy = await this.ensureDefaultPolicy();
    const updated = await this.prisma.backupPolicy.update({
      where: { id: policy.id },
      data: {
        ...(dto.cronExpression !== undefined ? { cronExpression: dto.cronExpression } : {}),
        ...(dto.retentionDays !== undefined ? { retentionDays: dto.retentionDays } : {}),
        ...(dto.isEnabled !== undefined ? { isEnabled: dto.isEnabled } : {}),
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M14',
        action: 'BACKUP_POLICY_UPDATED',
        entityType: 'BackupPolicy',
        entityId: updated.id,
        correlationId,
        metadataJson: {
          retentionDays: updated.retentionDays,
          cronExpression: updated.cronExpression,
          isEnabled: updated.isEnabled,
        },
      },
    });
    await this.cacheService.invalidatePrefix('m14:');
    return this.toPolicyDto(updated);
  }

  private async nextJobCode(): Promise<string> {
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `BKP-${ts}-${rand}`;
  }

  private async pruneOldArchives(backupDir: string, retentionDays: number): Promise<void> {
    try {
      const entries = await fs.readdir(backupDir, { withFileTypes: true });
      const cutoffMs = Date.now() - retentionDays * 86_400_000;
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.dump.enc')) continue;
        const full = path.join(backupDir, entry.name);
        const stat = await fs.stat(full);
        if (stat.mtimeMs < cutoffMs) {
          await fs.unlink(full).catch(() => undefined);
        }
      }
    } catch {
      // Ignore missing dir or transient unlink failure
    }
  }

  async runEncryptedBackup(
    auth: Pick<AuthContext, 'userId' | 'username' | 'roleCodes'>,
    rawBody: unknown,
    correlationId: string,
  ): Promise<BackupJobDto> {
    const dto = backupTriggerSchema.parse(rawBody ?? {});
    if (dto.triggerType === 'RESTORE_DRILL') {
      return this.runIsolatedRestoreDrill(auth, correlationId);
    }

    const policy = await this.ensureDefaultPolicy();
    const jobCode = await this.nextJobCode();
    const backupDir = this.resolveBackupDir(policy.targetDir);
    await fs.mkdir(backupDir, { recursive: true });

    const startedAt = new Date();
    const job = await this.prisma.backupJob.create({
      data: {
        jobCode,
        policyId: policy.id,
        triggerType: BackupTriggerType.MANUAL,
        status: BackupJobStatus.RUNNING,
        encryptionAlg: policy.encryptionAlg,
        triggeredByUserId: auth.userId,
        startedAtUtc: startedAt,
      },
      include: { triggeredByUser: { select: { username: true } } },
    });

    const plainPath = path.join(backupDir, `${jobCode}.dump.tmp`);
    const encFileName = `${jobCode}.dump.enc`;
    const encPath = path.join(backupDir, encFileName);

    try {
      const db = this.parseDatabaseConnection();
      const pgDumpBin = await this.resolveAvailablePgBinary('pg_dump');
      await execFileAsync(
        pgDumpBin,
        ['-Fc', '-h', db.host, '-p', db.port, '-U', db.username, '-d', db.dbName, '-f', plainPath],
        {
          env: { ...process.env, PGPASSWORD: db.password },
          timeout: 60_000,
        },
      );

      const plainBytes = await fs.readFile(plainPath);
      const { encryptedEnvelope, ciphertextSha256 } = this.encryptBufferAes256Gcm(plainBytes);
      await fs.writeFile(encPath, encryptedEnvelope);
      await this.pruneOldArchives(backupDir, policy.retentionDays);

      const completedAt = new Date();
      const [updatedJob] = await this.prisma.$transaction([
        this.prisma.backupJob.update({
          where: { id: job.id },
          data: {
            status: BackupJobStatus.COMPLETED,
            backupFileName: encFileName,
            encryptedObjectPath: encPath,
            sizeBytes: encryptedEnvelope.byteLength,
            checksumSha256: ciphertextSha256,
            completedAtUtc: completedAt,
          },
          include: { triggeredByUser: { select: { username: true } } },
        }),
        this.prisma.backupPolicy.update({
          where: { id: policy.id },
          data: { lastRunAtUtc: completedAt },
        }),
        this.prisma.auditLog.create({
          data: {
            actorUserId: auth.userId,
            actorRole: auth.roleCodes[0] ?? null,
            moduleCode: 'M14',
            action: 'BACKUP_ENCRYPTED_COMPLETED',
            entityType: 'BackupJob',
            entityId: job.id,
            correlationId,
            metadataJson: {
              jobCode,
              encryptionAlg: policy.encryptionAlg,
              sizeBytes: encryptedEnvelope.byteLength,
              checksumSha256: ciphertextSha256,
            },
          },
        }),
      ]);
      await this.cacheService.invalidatePrefix('m14:');
      return this.toJobDto(updatedJob);
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 950);
      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: {
          status: BackupJobStatus.FAILED,
          errorMessage: msg,
          completedAtUtc: new Date(),
        },
      });
      throw err;
    } finally {
      await fs.unlink(plainPath).catch(() => undefined);
    }
  }

  async runIsolatedRestoreDrill(
    auth: Pick<AuthContext, 'userId' | 'username' | 'roleCodes'>,
    correlationId: string,
  ): Promise<BackupJobDto> {
    // First produce a fresh AES-256-GCM encrypted backup archive
    const createdBackup = await this.runEncryptedBackup(
      auth,
      { triggerType: 'MANUAL' },
      correlationId,
    );

    const policy = await this.ensureDefaultPolicy();
    const jobCode = await this.nextJobCode();
    const backupDir = this.resolveBackupDir(policy.targetDir);
    const encPath = path.join(backupDir, createdBackup.backupFileName!);
    const tempRestoreDump = path.join(backupDir, `${jobCode}-restore.dump.tmp`);
    const verifyDbName = `moffice_restore_verify_${crypto.randomBytes(2).toString('hex')}`;

    const job = await this.prisma.backupJob.create({
      data: {
        jobCode,
        policyId: policy.id,
        triggerType: BackupTriggerType.RESTORE_DRILL,
        status: BackupJobStatus.RUNNING,
        backupFileName: createdBackup.backupFileName,
        encryptedObjectPath: encPath,
        sizeBytes: createdBackup.sizeBytes,
        checksumSha256: createdBackup.checksumSha256,
        encryptionAlg: policy.encryptionAlg,
        restoreTargetDb: verifyDbName,
        triggeredByUserId: auth.userId,
      },
      include: { triggeredByUser: { select: { username: true } } },
    });

    const db = this.parseDatabaseConnection();
    const psqlBin = await this.resolveAvailablePgBinary('psql');
    const pgRestoreBin = await this.resolveAvailablePgBinary('pg_restore');
    const pgEnv = { ...process.env, PGPASSWORD: db.password };

    try {
      const encBytes = await fs.readFile(encPath);
      const actualSha = crypto.createHash('sha256').update(encBytes).digest('hex');
      if (createdBackup.checksumSha256 && actualSha !== createdBackup.checksumSha256) {
        throw new Error('Encrypted backup checksum mismatch before restore drill');
      }

      const plainDump = this.decryptBufferAes256Gcm(encBytes);
      await fs.writeFile(tempRestoreDump, plainDump);

      // Create isolated temporary DB cleanly without touching primary DB
      await execFileAsync(
        psqlBin,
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

      // Restore archive into isolated temporary DB
      await execFileAsync(
        pgRestoreBin,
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
          tempRestoreDump,
        ],
        { env: pgEnv, timeout: 90_000 },
      );

      // Verify restored schema tables and core organization row integrity
      const { stdout } = await execFileAsync(
        psqlBin,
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
      const [tablesStr, orgStr, usersStr] = stdout.trim().split('|');
      const restoredTablesCount = Number(tablesStr ?? 0);
      const restoredOrgCount = Number(orgStr ?? 0);
      const restoredUsersCount = Number(usersStr ?? 0);
      if (restoredTablesCount < 20 || restoredOrgCount < 1 || restoredUsersCount < 1) {
        throw new Error(
          `Restored DB integrity check failed (tables=${restoredTablesCount}, orgs=${restoredOrgCount}, users=${restoredUsersCount})`,
        );
      }

      const now = new Date();
      const [verifiedJob] = await this.prisma.$transaction([
        this.prisma.backupJob.update({
          where: { id: job.id },
          data: {
            status: BackupJobStatus.VERIFIED,
            restoreVerified: true,
            restoreVerifiedAtUtc: now,
            restoredTablesCount,
            completedAtUtc: now,
          },
          include: { triggeredByUser: { select: { username: true } } },
        }),
        this.prisma.auditLog.create({
          data: {
            actorUserId: auth.userId,
            actorRole: auth.roleCodes[0] ?? null,
            moduleCode: 'M14',
            action: 'BACKUP_RESTORE_DRILL_VERIFIED',
            entityType: 'BackupJob',
            entityId: job.id,
            correlationId,
            metadataJson: {
              jobCode,
              sourceBackup: createdBackup.jobCode,
              verifyDbName,
              restoredTablesCount,
              restoredOrgCount,
              restoredUsersCount,
            },
          },
        }),
      ]);

      await this.cacheService.invalidatePrefix('m14:');
      return this.toJobDto(verifiedJob);
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 950);
      this.logger.error(`Restore drill failed (${jobCode}): ${msg}`);
      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: {
          status: BackupJobStatus.FAILED,
          errorMessage: msg,
          completedAtUtc: new Date(),
        },
      });
      throw err;
    } finally {
      await fs.unlink(tempRestoreDump).catch(() => undefined);
      await execFileAsync(
        psqlBin,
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
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${verifyDbName}';`,
        ],
        { env: pgEnv, timeout: 15_000 },
      ).catch(() => undefined);
      await execFileAsync(
        psqlBin,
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
          `DROP DATABASE IF EXISTS "${verifyDbName}";`,
        ],
        { env: pgEnv, timeout: 15_000 },
      ).catch(() => undefined);
    }
  }
}

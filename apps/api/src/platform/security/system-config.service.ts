import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AdminOperationsGateItemDto,
  AdminOperationsStatusPayload,
  DependencyStatus,
  MaintenanceModeStateDto,
} from '@moffice/types';
import { type ApiEnv, updateMaintenanceModeSchema } from '@moffice/validation';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../redis/cache.service';
import { RedisService } from '../redis/redis.service';
import { PrivateStorageService } from '../storage/private-storage.service';
import type { AuthContext } from './auth.decorators';

const MAINTENANCE_KEY = 'platform.maintenance_mode';
const BULL_QUEUES = [
  'moffice-foundation',
  'moffice-approvals',
  'moffice-tasks',
  'moffice-vehicles',
  'moffice-reports',
] as const;

const DEFAULT_MAINTENANCE_STATE: MaintenanceModeStateDto = {
  enabled: false,
  noticeLo: 'ລະບົບກຳລັງປັບປຸງບຳລຸງຮັກສາຕາມແຜນງານ. ກະລຸນາລໍຖ້າ ຫຼື ຕິດຕໍ່ຜູ້ດູແລລະບົບ.',
  noticeEn:
    'Scheduled system maintenance is currently in progress. Please wait or contact LHSE IT Administration.',
  scheduledStartAtUtc: null,
  estimatedEndAtUtc: null,
  updatedAtUtc: null,
  updatedByUsername: null,
};

@Injectable()
export class SystemConfigService {
  private readonly logger = new Logger(SystemConfigService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(PrivateStorageService) private readonly storageService: PrivateStorageService,
  ) {}

  async getMaintenanceState(): Promise<MaintenanceModeStateDto> {
    return this.cacheService.getOrSetJson('m15:maintenance_mode', 5, async () => {
      try {
        const row = await this.prisma.systemConfig.findUnique({
          where: { key: MAINTENANCE_KEY },
        });
        if (!row || typeof row.valueJson !== 'object' || row.valueJson === null) {
          return DEFAULT_MAINTENANCE_STATE;
        }
        const val = row.valueJson as Record<string, unknown>;
        return {
          enabled: Boolean(val.enabled),
          noticeLo:
            typeof val.noticeLo === 'string' && val.noticeLo.trim()
              ? val.noticeLo
              : DEFAULT_MAINTENANCE_STATE.noticeLo,
          noticeEn:
            typeof val.noticeEn === 'string' && val.noticeEn.trim()
              ? val.noticeEn
              : DEFAULT_MAINTENANCE_STATE.noticeEn,
          scheduledStartAtUtc:
            typeof val.scheduledStartAtUtc === 'string' ? val.scheduledStartAtUtc : null,
          estimatedEndAtUtc:
            typeof val.estimatedEndAtUtc === 'string' ? val.estimatedEndAtUtc : null,
          updatedAtUtc: row.updatedAt.toISOString(),
          updatedByUsername: row.updatedBy ?? null,
        };
      } catch (err) {
        this.logger.warn(
          `Failed reading maintenance state, defaulting disabled: ${err instanceof Error ? err.message : String(err)}`,
        );
        return DEFAULT_MAINTENANCE_STATE;
      }
    });
  }

  async setMaintenanceMode(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MaintenanceModeStateDto> {
    const dto = updateMaintenanceModeSchema.parse(rawBody ?? {});
    const current = await this.getMaintenanceState();
    const nextValue = {
      enabled: dto.enabled,
      noticeLo: dto.noticeLo ?? current.noticeLo,
      noticeEn: dto.noticeEn ?? current.noticeEn,
      scheduledStartAtUtc:
        dto.scheduledStartAtUtc !== undefined
          ? dto.scheduledStartAtUtc
          : dto.enabled
            ? new Date().toISOString()
            : null,
      estimatedEndAtUtc:
        dto.estimatedEndAtUtc !== undefined ? dto.estimatedEndAtUtc : current.estimatedEndAtUtc,
    };

    const org = await this.prisma.organization.findFirstOrThrow({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    const saved = await this.prisma.systemConfig.upsert({
      where: { key: MAINTENANCE_KEY },
      update: {
        valueJson: nextValue,
        updatedBy: auth.username,
      },
      create: {
        organizationId: org.id,
        key: MAINTENANCE_KEY,
        valueJson: nextValue,
        updatedBy: auth.username,
      },
    });

    await this.prisma.$transaction([
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: dto.enabled ? 'MAINTENANCE_MODE_ENABLED' : 'MAINTENANCE_MODE_DISABLED',
          entityType: 'SystemConfig',
          entityId: saved.id,
          correlationId,
          metadataJson: nextValue,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType: dto.enabled ? 'SYSTEM_MAINTENANCE_ENABLED' : 'SYSTEM_MAINTENANCE_DISABLED',
          severity: 'MEDIUM',
          correlationId,
          detailsJson: nextValue,
        },
      }),
    ]);

    await this.cacheService.invalidatePrefix('m15:maintenance_mode');
    return {
      ...nextValue,
      updatedAtUtc: saved.updatedAt.toISOString(),
      updatedByUsername: auth.username,
    };
  }

  async collectQueueStats(): Promise<
    Array<{ name: string; waiting: number; active: number; failed: number }>
  > {
    const client = this.redisService.getClient();
    try {
      if (client.status === 'wait') await client.connect();
      return await Promise.all(
        BULL_QUEUES.map(async (q) => {
          const [waiting, active, failed] = await Promise.all([
            client.llen(`bull:${q}:wait`),
            client.llen(`bull:${q}:active`),
            client.zcard(`bull:${q}:failed`),
          ]);
          return { name: q, waiting, active, failed };
        }),
      );
    } catch {
      return BULL_QUEUES.map((q) => ({ name: q, waiting: 0, active: 0, failed: 0 }));
    }
  }

  async checkGatewayHealth(): Promise<DependencyStatus> {
    const gatewayUrl = this.configService.get('GATEWAY_URL', { infer: true });
    if (!gatewayUrl) return 'not_configured';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 800);
      const res = await fetch(`${gatewayUrl.replace(/\/$/, '')}/health`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok ? 'up' : 'degraded';
    } catch {
      return 'degraded';
    }
  }

  async getOperationsStatus(): Promise<AdminOperationsStatusPayload> {
    const nodeEnv = this.configService.get('NODE_ENV', { infer: true });
    const deploymentEnv =
      this.configService.get('DEPLOYMENT_ENV', { infer: true }) ?? 'development';
    const runtimeRole = this.configService.get('API_RUNTIME_ROLE', { infer: true }) ?? 'combined';
    const demoMode = Boolean(this.configService.get('DEMO_MODE', { infer: true }));
    const backupSchedulerEnabled = Boolean(
      this.configService.get('BACKUP_SCHEDULER_ENABLED', { infer: true }),
    );
    const swaggerEnabled =
      this.configService.get('SWAGGER_ENABLED', { infer: true }) ?? nodeEnv !== 'production';
    const storageDriver = this.configService.get('STORAGE_DRIVER', { infer: true });

    const [
      maintenance,
      dbPing,
      redisPing,
      storageRes,
      gatewayRes,
      queues,
      activeEmployeesCount,
      departmentsCount,
      positionsCount,
      demoEmployeesCount,
      devUsersCount,
      activeDeviceMappingsCount,
      authorizedBiometricDevicesCount,
      policy,
      lastBackup,
      lastVerified,
      migrations,
    ] = await Promise.all([
      this.getMaintenanceState(),
      this.prisma
        .ping()
        .then(() => 'up' as DependencyStatus)
        .catch(() => 'down' as DependencyStatus),
      this.redisService
        .ping()
        .then(() => 'up' as DependencyStatus)
        .catch(() => 'down' as DependencyStatus),
      this.storageService.checkHealth().then((r) => r.status),
      this.checkGatewayHealth(),
      this.collectQueueStats(),
      this.prisma.employee.count({
        where: {
          deletedAt: null,
          isDemoRecord: false,
          employmentStatus: { in: ['ACTIVE', 'PROBATION', 'ON_LEAVE'] },
        },
      }),
      this.prisma.department.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.position.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.employee.count({ where: { deletedAt: null, isDemoRecord: true } }),
      this.prisma.user.count({ where: { deletedAt: null, isDevOnly: true } }),
      this.prisma.deviceUserMapping.count({ where: { isActive: true } }),
      this.prisma.biometricDevice.count({
        where: { deletedAt: null, isActive: true, isRealHardwareAuthorized: true },
      }),
      this.prisma.backupPolicy.findFirst({ orderBy: { createdAt: 'asc' } }),
      this.prisma.backupJob.findFirst({
        where: { status: { in: ['COMPLETED', 'VERIFIED'] } },
        orderBy: { completedAtUtc: 'desc' },
        select: { completedAtUtc: true },
      }),
      this.prisma.backupJob.findFirst({
        where: { status: 'VERIFIED', restoreVerified: true },
        orderBy: { restoreVerifiedAtUtc: 'desc' },
        select: { restoreVerifiedAtUtc: true, restoredTablesCount: true },
      }),
      this.prisma.$queryRaw<Array<{ migration_name: string }>>`
          SELECT migration_name
          FROM _prisma_migrations
          WHERE rolled_back_at IS NULL AND finished_at IS NOT NULL
          ORDER BY finished_at DESC, migration_name DESC
        `.catch(() => []),
    ]);

    const openQuestionsCount = 28;
    const isProdEnvClean =
      deploymentEnv === 'production' && !demoMode && !swaggerEnabled && storageDriver === 's3';
    const hasNoDemoOrDevArtifacts = demoEmployeesCount === 0 && devUsersCount === 0;
    const has103RealStaff = activeEmployeesCount >= 103 && departmentsCount >= 5;
    const hasVerifiedRecentBackup = Boolean(lastVerified?.restoreVerifiedAtUtc);
    const hasPhysicalDeviceVerified =
      authorizedBiometricDevicesCount > 0 && activeDeviceMappingsCount > 0;

    const releaseGates: AdminOperationsGateItemDto[] = [
      {
        key: 'env-hardening',
        labelLo: 'ສະພາບແວດລ້ອມ Production, TLS & Private S3',
        labelEn: 'Production Environment Separation, Swagger Off & Private S3',
        passed: isProdEnvClean,
        blocking: true,
        detailLo: `Env=${deploymentEnv}, DEMO_MODE=${String(demoMode)}, Swagger=${String(swaggerEnabled)}, Storage=${storageDriver}`,
        detailEn: `Env=${deploymentEnv}, DEMO_MODE=${String(demoMode)}, Swagger=${String(swaggerEnabled)}, Storage=${storageDriver}`,
      },
      {
        key: 'no-demo-data',
        labelLo: 'ປອດຂໍ້ມູນທົດລອງ Demo / Dev Accounts',
        labelEn: 'Zero Demo Employees & Zero Dev-Only Accounts',
        passed: hasNoDemoOrDevArtifacts,
        blocking: true,
        detailLo: `Demo employees=${demoEmployeesCount}, Dev accounts=${devUsersCount}`,
        detailEn: `Demo employees=${demoEmployeesCount}, Dev accounts=${devUsersCount}`,
      },
      {
        key: 'hr-roster-imported',
        labelLo: 'ນຳເຂົ້າຂໍ້ມູນ HR 5 ພະແນກ ແລະ ພະນັກງານຈິງ 103+ ຄົນ',
        labelEn: '5 Real LHSE Departments & 103+ Authorized Employees Imported',
        passed: has103RealStaff,
        blocking: true,
        detailLo: `Departments=${departmentsCount}, Active non-demo employees=${activeEmployeesCount}`,
        detailEn: `Departments=${departmentsCount}, Active non-demo employees=${activeEmployeesCount}`,
      },
      {
        key: 'backup-restore-verified',
        labelLo: 'ທົດສອບກູ້ຄືນຖານຂໍ້ມູນເຂົ້າລະຫັດ AES-256-GCM',
        labelEn: 'AES-256-GCM Encrypted Backup & Restore Verification Drill',
        passed: hasVerifiedRecentBackup,
        blocking: true,
        detailLo: lastVerified?.restoreVerifiedAtUtc
          ? `Verified at ${lastVerified.restoreVerifiedAtUtc.toISOString()} (${lastVerified.restoredTablesCount ?? 0} tables)`
          : 'No verified restore drill recorded',
        detailEn: lastVerified?.restoreVerifiedAtUtc
          ? `Verified at ${lastVerified.restoreVerifiedAtUtc.toISOString()} (${lastVerified.restoredTablesCount ?? 0} tables)`
          : 'No verified restore drill recorded',
      },
      {
        key: 'zkteco-hardware-verified',
        labelLo: 'ທົດສອບເຄື່ອງ ZKTeco K50 (LHSE-FSCAN.008) & ຜູກ PIN ຈິງ',
        labelEn: 'Physical ZKTeco K50 Verification & Live PIN Mappings',
        passed: hasPhysicalDeviceVerified,
        blocking: true,
        detailLo: `Authorized devices=${authorizedBiometricDevicesCount}, PIN mappings=${activeDeviceMappingsCount}`,
        detailEn: `Authorized devices=${authorizedBiometricDevicesCount}, PIN mappings=${activeDeviceMappingsCount}`,
      },
      {
        key: 'infra-health',
        labelLo: 'ສຸຂະພາບຖານຂໍ້ມູນ PostgreSQL, Redis & Storage',
        labelEn: 'Core PostgreSQL, Redis & Private Storage Readiness',
        passed: dbPing === 'up' && redisPing === 'up' && storageRes === 'up',
        blocking: true,
        detailLo: `PostgreSQL=${dbPing}, Redis=${redisPing}, Storage=${storageRes}, Gateway=${gatewayRes}`,
        detailEn: `PostgreSQL=${dbPing}, Redis=${redisPing}, Storage=${storageRes}, Gateway=${gatewayRes}`,
      },
      {
        key: 'uat-signoff-register',
        labelLo: 'ການຢືນຢັນ UAT 5 ພະແນກ (HR, IT, ຜູ້ບໍລິຫານ) & ຂໍ້ກຳນົດທຸລະກິດ',
        labelEn: 'Formal 5-Department UAT & HR/IT/Management Sign-Off',
        passed: false,
        blocking: true,
        detailLo: `ລໍຖ້າເອກະສານລົງນາມ UAT & Open Questions (${openQuestionsCount} ລາຍການໃນ docs/OPEN_QUESTIONS.md)`,
        detailEn: `Awaiting formal signed UAT checklist & resolution of ${openQuestionsCount} items in docs/OPEN_QUESTIONS.md`,
      },
    ];

    const productionReady = releaseGates.filter((g) => g.blocking).every((g) => g.passed);

    return {
      deploymentEnv,
      runtimeRole,
      nodeEnv,
      demoMode,
      backupSchedulerEnabled,
      swaggerEnabled,
      storageDriver,
      latestMigrationName: migrations[0]?.migration_name ?? null,
      appliedMigrationsCount: migrations.length,
      maintenance,
      dataHygiene: {
        activeEmployeesCount,
        departmentsCount,
        positionsCount,
        demoEmployeesCount,
        devUsersCount,
        activeDeviceMappingsCount,
        authorizedBiometricDevicesCount,
        openQuestionsCount,
      },
      infrastructure: {
        databaseStatus: dbPing,
        redisStatus: redisPing,
        storageStatus: storageRes,
        zktecoGatewayStatus: gatewayRes,
        queues,
      },
      backups: {
        policyCode: policy?.policyCode ?? null,
        encryptionEnabled: policy?.encryptionAlg === 'AES-256-GCM',
        retentionDays: policy?.retentionDays ?? null,
        lastBackupAtUtc: lastBackup?.completedAtUtc?.toISOString() ?? null,
        lastVerifiedRestoreAtUtc: lastVerified?.restoreVerifiedAtUtc?.toISOString() ?? null,
        lastVerifiedTablesCount: lastVerified?.restoredTablesCount ?? null,
      },
      productionReady,
      releaseGates,
    };
  }
}

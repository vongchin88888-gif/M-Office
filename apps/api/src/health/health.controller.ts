import crypto from 'node:crypto';
import { Controller, Get, Inject, Req, Res, UnauthorizedException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { ServiceReadinessReport } from '@moffice/types';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '@moffice/validation';
import type { Queue } from 'bullmq';
import type { Response } from 'express';
import type { RequestWithCorrelation } from '../common/middleware/correlation-id.middleware';
import { Public, SkipRateLimit } from '../platform/security/auth.decorators';
import { SystemConfigService } from '../platform/security/system-config.service';
import { PrismaService } from '../platform/prisma/prisma.service';
import { FOUNDATION_QUEUE_NAME } from '../platform/redis/foundation.processor';
import { RedisService } from '../platform/redis/redis.service';
import { PrivateStorageService } from '../platform/storage/private-storage.service';

@ApiTags('Health')
@Public()
@SkipRateLimit()
@Controller('health')
export class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(SystemConfigService) private readonly systemConfig: SystemConfigService,
    @InjectQueue(FOUNDATION_QUEUE_NAME) private readonly foundationQueue: Queue,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Liveness check' })
  @ApiResponse({ status: 200, description: 'API process is running' })
  getLiveness(@Req() req: RequestWithCorrelation) {
    return {
      data: {
        status: 'ok',
        service: 'm-office-api',
        version: '0.2.0',
        environment: this.configService.get('NODE_ENV', { infer: true }),
        uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      },
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness check (PostgreSQL, Redis, BullMQ, Private Storage)' })
  @ApiResponse({ status: 200, description: 'Readiness status of core infrastructure' })
  async getReadiness(@Req() req: RequestWithCorrelation): Promise<ServiceReadinessReport> {
    let dbStatus: ServiceReadinessReport['checks']['database'] = { status: 'down' };
    try {
      const latencyMs = await this.prisma.ping();
      dbStatus = { status: 'up', latencyMs };
    } catch (err) {
      dbStatus = {
        status: 'down',
        detail: err instanceof Error ? err.message : 'Database ping failed',
      };
    }

    let redisStatus: ServiceReadinessReport['checks']['redis'] = { status: 'down' };
    try {
      const latencyMs = await this.redis.ping();
      redisStatus = { status: 'up', latencyMs };
    } catch (err) {
      redisStatus = {
        status: 'down',
        detail: err instanceof Error ? err.message : 'Redis ping failed',
      };
    }

    let queueStatus: ServiceReadinessReport['checks']['queue'] = { status: 'down' };
    try {
      const counts = await this.foundationQueue.getJobCounts('wait', 'active', 'failed');
      queueStatus = {
        status: 'up',
        detail: `Queue ${FOUNDATION_QUEUE_NAME} ready (wait=${counts.wait}, active=${counts.active})`,
      };
    } catch (err) {
      queueStatus = {
        status: 'down',
        detail: err instanceof Error ? err.message : 'Queue ping failed',
      };
    }

    const storageHealth = await this.storage.checkHealth();
    const allUp =
      dbStatus.status === 'up' &&
      redisStatus.status === 'up' &&
      queueStatus.status === 'up' &&
      storageHealth.status === 'up';

    return {
      status: allUp ? 'ok' : 'degraded',
      service: 'm-office-api',
      version: '0.2.0',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      timezone: 'Asia/Vientiane',
      timestampUtc: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      correlationId: req.correlationId ?? 'unknown',
      checks: {
        database: dbStatus,
        redis: redisStatus,
        queue: queueStatus,
        storage: storageHealth,
      },
    };
  }

  @Get('maintenance')
  @ApiOperation({ summary: 'Public current system maintenance mode state' })
  async getMaintenanceState(@Req() req: RequestWithCorrelation) {
    const data = await this.systemConfig.getMaintenanceState();
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('prometheus')
  @ApiOperation({ summary: 'Prometheus / OpenMetrics scrape endpoint (token protected in prod)' })
  async getPrometheusMetrics(@Req() req: RequestWithCorrelation, @Res() res: Response) {
    const expectedToken = (
      this.configService.get('METRICS_SCRAPE_TOKEN', { infer: true }) ?? ''
    ).trim();
    if (expectedToken) {
      const authHeader = req.header('authorization') ?? '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const a = Buffer.from(token, 'utf8');
      const b = Buffer.from(expectedToken, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new UnauthorizedException({
          code: 'METRICS_UNAUTHORIZED',
          message: 'Valid metrics bearer token is required.',
        });
      }
    }

    const status = await this.systemConfig.getOperationsStatus();
    const lastVerifiedMs = status.backups.lastVerifiedRestoreAtUtc
      ? Date.parse(status.backups.lastVerifiedRestoreAtUtc)
      : NaN;
    const hoursSinceBackup = Number.isFinite(lastVerifiedMs)
      ? Math.max(0, Math.round(((Date.now() - lastVerifiedMs) / 3600_000) * 100) / 100)
      : 9999;
    const degradedDevices = await this.prisma.biometricDevice.count({
      where: {
        deletedAt: null,
        isActive: true,
        healthStatus: { in: ['DEGRADED', 'OFFLINE'] },
      },
    });
    const securityEvents24h = await this.prisma.securityEvent.count({
      where: { occurredAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
    });

    const lines = [
      '# HELP moffice_up API process availability',
      '# TYPE moffice_up gauge',
      'moffice_up 1',
      '# HELP moffice_http_uptime_seconds Process uptime in seconds',
      '# TYPE moffice_http_uptime_seconds counter',
      `moffice_http_uptime_seconds ${Math.floor((Date.now() - this.startedAt) / 1000)}`,
      '# HELP moffice_dependency_up Dependency status (1=up, 0=degraded/down)',
      '# TYPE moffice_dependency_up gauge',
      `moffice_dependency_up{dependency="postgres"} ${status.infrastructure.databaseStatus === 'up' ? 1 : 0}`,
      `moffice_dependency_up{dependency="redis"} ${status.infrastructure.redisStatus === 'up' ? 1 : 0}`,
      `moffice_dependency_up{dependency="storage"} ${status.infrastructure.storageStatus === 'up' ? 1 : 0}`,
      `moffice_dependency_up{dependency="gateway"} ${status.infrastructure.zktecoGatewayStatus === 'up' ? 1 : 0}`,
      '# HELP moffice_maintenance_mode_active Maintenance mode state (1=enabled)',
      '# TYPE moffice_maintenance_mode_active gauge',
      `moffice_maintenance_mode_active ${status.maintenance.enabled ? 1 : 0}`,
      '# HELP moffice_active_employees Active non-demo employees in HR registry',
      '# TYPE moffice_active_employees gauge',
      `moffice_active_employees ${status.dataHygiene.activeEmployeesCount}`,
      '# HELP moffice_backup_hours_since_last_verified Hours since last verified AES-256-GCM restore drill',
      '# TYPE moffice_backup_hours_since_last_verified gauge',
      `moffice_backup_hours_since_last_verified ${hoursSinceBackup}`,
      '# HELP moffice_biometric_devices_degraded_or_offline Biometric devices degraded or offline',
      '# TYPE moffice_biometric_devices_degraded_or_offline gauge',
      `moffice_biometric_devices_degraded_or_offline ${degradedDevices}`,
      '# HELP moffice_security_events_24h Security events recorded in the last 24h',
      '# TYPE moffice_security_events_24h gauge',
      `moffice_security_events_24h ${securityEvents24h}`,
      '# HELP moffice_queue_waiting BullMQ waiting jobs per queue',
      '# TYPE moffice_queue_waiting gauge',
      ...status.infrastructure.queues.map(
        (q) => `moffice_queue_waiting{queue="${q.name}"} ${q.waiting}`,
      ),
      '# HELP moffice_queue_failed BullMQ failed jobs per queue',
      '# TYPE moffice_queue_failed gauge',
      ...status.infrastructure.queues.map(
        (q) => `moffice_queue_failed{queue="${q.name}"} ${q.failed}`,
      ),
      '',
    ];

    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(lines.join('\n'));
  }
}

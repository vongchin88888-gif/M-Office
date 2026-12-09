import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AttendanceInOutState,
  AttendancePunchSource,
  AttendanceVerifyMode,
  DeviceConnectionMode,
  DeviceHealthStatus,
  DeviceModel,
  DeviceSyncStatus,
  DeviceSyncTrigger,
  FailedEventStatus,
  HardwareCompatibilityStatus,
  QuarantineStatus,
  type BiometricDevice,
  type Prisma,
} from '@moffice/database';
import type {
  AttendanceQuarantineEventDto,
  BiometricDeviceDto,
  DeviceCredentialBundleDto,
  DeviceDashboardPayload,
  DeviceFailedEventDto,
  DevicePrecheckReportDto,
  DeviceSyncJobDto,
  DeviceUserMappingDto,
  GatewayDeviceRuntimeConfigDto,
  GatewayQueueSummaryDto,
  Locale,
} from '@moffice/types';
import {
  type ApiEnv,
  authorizeDeviceHardwareSchema,
  createBiometricDeviceSchema,
  exportRequestSchema,
  quarantineStatusSchema,
  resolveQuarantineSchema,
  triggerDeviceSyncSchema,
  updateBiometricDeviceSchema,
  upsertDeviceUserMappingSchema,
  usbDeviceImportSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import {
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  generateOpaqueToken,
  sha256Hex,
} from '../../platform/security/crypto.util';
import { SseService } from '../../platform/sse/sse.service';
import { addDaysIsoDate, toVientianeDateStr } from './attendance-calculator';
import { AttendanceService } from './attendance.service';
import { buildDevicePunchDedupeKey, DeviceIntegrationService } from './device-integration.service';

const SUPPORTED_READ_ONLY_COMMANDS = [
  'GET_DEVICE_INFO',
  'GET_DEVICE_TIME',
  'GET_ATTENDANCE_LOGS',
  'GET_DEVICE_USERS',
] as const;

function maskPrivateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return '***.***.***';
  return `${parts[0]}.${parts[1]}.***.${parts[3]}`;
}

function formatTimeVientiane(dateUtc: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(dateUtc);
}

@Injectable()
export class AttendanceDeviceService {
  private runtimeGatewayUrlOverride: string | null = null;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<ApiEnv, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(DeviceIntegrationService) private readonly integrationService: DeviceIntegrationService,
  ) {}

  configureGatewayUrlForRuntime(url: string): void {
    this.runtimeGatewayUrlOverride = url.replace(/\/+$/, '');
  }

  private getGatewayBaseUrl(): string {
    return (
      this.runtimeGatewayUrlOverride ??
      this.config.get('GATEWAY_URL', { infer: true }).replace(/\/+$/, '')
    );
  }

  private getMasterKey(): string {
    return this.config.get('DEVICE_CREDENTIAL_KEY', { infer: true });
  }

  private toDeviceDto(
    row: Prisma.BiometricDeviceGetPayload<{
      include: {
        department: { select: { code: true } };
        authorizedByUser: { select: { displayNameLo: true; displayNameEn: true } };
        _count: { select: { quarantineEvents: true; failedEvents: true } };
      };
    }>,
    unmappedCount: number,
    failedCount: number,
  ): BiometricDeviceDto {
    return {
      id: row.id,
      deviceCode: row.deviceCode,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      manufacturer: row.manufacturer,
      model: row.model,
      serialNumber: row.serialNumber,
      connectionMode: row.connectionMode,
      locationLabel: row.locationLabel,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      endpointHostMasked: row.endpointHostMasked,
      hasEndpointConfigured: Boolean(row.endpointHostEnc),
      endpointPort: row.endpointPort,
      hasCommKeyConfigured: Boolean(row.commKeyEnc),
      credentialKeyId: row.credentialKeyId,
      tlsRequired: row.tlsRequired,
      timezone: row.timezone,
      pollingIntervalSec: row.pollingIntervalSec,
      reconciliationIntervalSec: row.reconciliationIntervalSec,
      reconciliationWindowMinutes: row.reconciliationWindowMinutes,
      clockDriftThresholdSec: row.clockDriftThresholdSec,
      firmwareVersion: row.firmwareVersion,
      sdkVersion: row.sdkVersion,
      hardwareCompatibilityStatus: row.hardwareCompatibilityStatus,
      readOnlyCommandsVerified: row.readOnlyCommandsVerified,
      isRealHardwareAuthorized: row.isRealHardwareAuthorized,
      authorizedByNameLo: row.authorizedByUser?.displayNameLo ?? null,
      authorizedByNameEn: row.authorizedByUser?.displayNameEn ?? null,
      authorizedAtUtc: row.authorizedAtUtc ? row.authorizedAtUtc.toISOString() : null,
      authorizationNote: row.authorizationNote,
      isActive: row.isActive,
      healthStatus: row.healthStatus,
      lastHeartbeatAtUtc: row.lastHeartbeatAtUtc ? row.lastHeartbeatAtUtc.toISOString() : null,
      lastSuccessfulSyncAtUtc: row.lastSuccessfulSyncAtUtc
        ? row.lastSuccessfulSyncAtUtc.toISOString()
        : null,
      lastSyncCursorUtc: row.lastSyncCursorUtc ? row.lastSyncCursorUtc.toISOString() : null,
      lastClockDriftSec: row.lastClockDriftSec,
      consecutiveFailures: row.consecutiveFailures,
      lastErrorMessage: row.lastErrorMessage,
      totalImportedLogs: row.totalImportedLogs,
      unmappedCount,
      failedCount,
      createdAtUtc: row.createdAt.toISOString(),
      updatedAtUtc: row.updatedAt.toISOString(),
    };
  }

  private buildRuntimeConfig(device: BiometricDevice): GatewayDeviceRuntimeConfigDto {
    const masterKey = this.getMasterKey();
    return {
      deviceId: device.id,
      deviceCode: device.deviceCode,
      manufacturer: device.manufacturer,
      model: device.model,
      connectionMode: device.connectionMode,
      endpointHost: device.endpointHostEnc
        ? decryptSecretAesGcm(device.endpointHostEnc, masterKey)
        : null,
      endpointPort: device.endpointPort,
      commKey: device.commKeyEnc ? decryptSecretAesGcm(device.commKeyEnc, masterKey) : null,
      tlsRequired: device.tlsRequired,
      timezone: device.timezone,
      pollingIntervalSec: device.pollingIntervalSec,
      reconciliationIntervalSec: device.reconciliationIntervalSec,
      reconciliationWindowMinutes: device.reconciliationWindowMinutes,
      clockDriftThresholdSec: device.clockDriftThresholdSec,
      firmwareVersion: device.firmwareVersion,
      sdkVersion: device.sdkVersion,
      readOnlyCommandsVerified: device.readOnlyCommandsVerified,
      isRealHardwareAuthorized: device.isRealHardwareAuthorized,
      hardwareCompatibilityStatus: device.hardwareCompatibilityStatus,
      isActive: device.isActive,
      lastSyncCursorUtc: device.lastSyncCursorUtc ? device.lastSyncCursorUtc.toISOString() : null,
      credentialKeyId: device.credentialKeyId,
      apiKey: '',
      hmacSecret: decryptSecretAesGcm(device.hmacSecretEnc, masterKey),
    };
  }

  async getRuntimeConfigsForGateway(): Promise<GatewayDeviceRuntimeConfigDto[]> {
    const devices = await this.prisma.biometricDevice.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { deviceCode: 'asc' },
    });
    return devices.map((d) => this.buildRuntimeConfig(d));
  }

  private async callGateway<T>(path: string, init: RequestInit = {}): Promise<T> {
    const gatewayToken = this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true });
    const headers = new Headers(init.headers);
    headers.set('x-gateway-token', gatewayToken);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    let res: Response;
    try {
      res = await fetch(`${this.getGatewayBaseUrl()}${path}`, {
        ...init,
        headers,
      });
    } catch (err) {
      throw new ServiceUnavailableException({
        code: 'GATEWAY_UNAVAILABLE',
        message:
          err instanceof Error
            ? `Attendance gateway service is unreachable: ${err.message}`
            : 'Attendance gateway service is unreachable.',
      });
    }

    if (!res.ok) {
      const msg = await res.text().catch(() => `HTTP ${res.status}`);
      throw new UnprocessableEntityException({
        code: 'GATEWAY_OPERATION_FAILED',
        message: `Gateway returned HTTP ${res.status}: ${msg}`,
      });
    }

    return (await res.json()) as T;
  }

  private async fetchGatewayQueueSafe(): Promise<GatewayQueueSummaryDto> {
    try {
      return await this.callGateway<GatewayQueueSummaryDto>('/internal/queue');
    } catch {
      return {
        reachable: false,
        pendingCount: 0,
        deadLetterCount: 0,
        hardwareProbeMode: 'UNREACHABLE',
        items: [],
      };
    }
  }

  async getDashboard(
    _auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<DeviceDashboardPayload> {
    const deptFilter =
      typeof rawQuery.departmentId === 'string' && rawQuery.departmentId
        ? rawQuery.departmentId
        : null;
    const statusFilter =
      typeof rawQuery.crossFilterKey === 'string' &&
      rawQuery.crossFilterKey === 'healthStatus' &&
      typeof rawQuery.crossFilterValue === 'string'
        ? (rawQuery.crossFilterValue as DeviceHealthStatus)
        : null;
    const quarantineFilterRaw =
      typeof rawQuery.quarantineStatus === 'string' && rawQuery.quarantineStatus
        ? quarantineStatusSchema.safeParse(rawQuery.quarantineStatus)
        : null;
    const quarantineStatusFilter: QuarantineStatus | undefined = quarantineFilterRaw?.success
      ? (quarantineFilterRaw.data as QuarantineStatus)
      : undefined;

    const deviceWhere: Prisma.BiometricDeviceWhereInput = {
      deletedAt: null,
      ...(deptFilter ? { departmentId: deptFilter } : {}),
    };

    const [
      devices,
      unmappedGrouped,
      failedGrouped,
      syncJobs,
      quarantineEvents,
      failedEvents,
      mappings,
      departments,
      gatewayQueue,
    ] = await Promise.all([
      this.prisma.biometricDevice.findMany({
        where: deviceWhere,
        orderBy: [{ deviceCode: 'asc' }],
        include: {
          department: { select: { code: true } },
          authorizedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          _count: { select: { quarantineEvents: true, failedEvents: true } },
        },
      }),
      this.prisma.attendanceQuarantineEvent.groupBy({
        by: ['deviceId'],
        where: { status: QuarantineStatus.UNMAPPED },
        _count: true,
      }),
      this.prisma.deviceFailedEvent.groupBy({
        by: ['deviceId'],
        where: { status: { in: [FailedEventStatus.PENDING_RETRY, FailedEventStatus.FAILED] } },
        _count: true,
      }),
      this.prisma.deviceSyncJob.findMany({
        where: deptFilter ? { device: { departmentId: deptFilter } } : undefined,
        orderBy: { startedAtUtc: 'desc' },
        take: 40,
        include: { device: { select: { deviceCode: true } } },
      }),
      this.prisma.attendanceQuarantineEvent.findMany({
        where: {
          ...(deptFilter ? { device: { departmentId: deptFilter } } : {}),
          ...(quarantineStatusFilter ? { status: quarantineStatusFilter } : {}),
        },
        orderBy: [{ status: 'asc' }, { punchTimeUtc: 'desc' }],
        take: 100,
        include: {
          device: { select: { deviceCode: true } },
          resolvedEmployee: {
            select: { employeeCode: true, fullNameLo: true, fullNameEn: true },
          },
        },
      }),
      this.prisma.deviceFailedEvent.findMany({
        where: deptFilter ? { device: { departmentId: deptFilter } } : undefined,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 100,
        include: { device: { select: { deviceCode: true } } },
      }),
      this.prisma.deviceUserMapping.findMany({
        where: deptFilter ? { device: { departmentId: deptFilter } } : undefined,
        orderBy: [{ device: { deviceCode: 'asc' } }, { deviceUserId: 'asc' }],
        take: 250,
        include: {
          device: { select: { deviceCode: true } },
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              department: { select: { code: true } },
            },
          },
        },
      }),
      this.prisma.department.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        select: {
          id: true,
          code: true,
          nameLo: true,
          nameEn: true,
          sortOrder: true,
          isActive: true,
          isPlaceholder: true,
        },
      }),
      this.fetchGatewayQueueSafe(),
    ]);

    const unmappedCountByDevice = new Map(unmappedGrouped.map((u) => [u.deviceId, u._count]));
    const failedCountByDevice = new Map(failedGrouped.map((f) => [f.deviceId, f._count]));

    const allDeviceDtos = devices.map((d) =>
      this.toDeviceDto(d, unmappedCountByDevice.get(d.id) ?? 0, failedCountByDevice.get(d.id) ?? 0),
    );
    const filteredDevices = statusFilter
      ? allDeviceDtos.filter((d) => d.healthStatus === statusFilter)
      : allDeviceDtos;

    const healthCounts = new Map<DeviceHealthStatus, number>();
    let onlineDevices = 0;
    let offlineDevices = 0;
    let pendingPhysicalTestDevices = 0;
    let totalImportedLogs = 0;
    let clockDriftAlertsCount = 0;

    for (const d of allDeviceDtos) {
      healthCounts.set(
        d.healthStatus as DeviceHealthStatus,
        (healthCounts.get(d.healthStatus as DeviceHealthStatus) ?? 0) + 1,
      );
      if (d.healthStatus === 'ONLINE' || d.healthStatus === 'STANDBY') onlineDevices += 1;
      if (d.healthStatus === 'OFFLINE') offlineDevices += 1;
      if (d.hardwareCompatibilityStatus === 'PENDING_PHYSICAL_TEST')
        pendingPhysicalTestDevices += 1;
      totalImportedLogs += d.totalImportedLogs;
      if (Math.abs(d.lastClockDriftSec) > d.clockDriftThresholdSec) clockDriftAlertsCount += 1;
    }

    const totalQuarantinedEvents = quarantineEvents.filter((q) => q.status === 'UNMAPPED').length;
    const distinctUnmappedUsers = new Set(
      quarantineEvents
        .filter((q) => q.status === 'UNMAPPED')
        .map((q) => `${q.deviceId}::${q.deviceUserId}`),
    ).size;
    const activeFailedCount = failedEvents.filter(
      (f) => f.status === 'PENDING_RETRY' || f.status === 'FAILED',
    ).length;

    const syncTrendAgg = new Map<
      string,
      { date: string; inserted: number; duplicate: number; quarantined: number; failed: number }
    >();
    for (const job of syncJobs) {
      const dateStr = toVientianeDateStr(job.startedAtUtc);
      const bucket = syncTrendAgg.get(dateStr) ?? {
        date: dateStr,
        inserted: 0,
        duplicate: 0,
        quarantined: 0,
        failed: 0,
      };
      bucket.inserted += job.insertedCount;
      bucket.duplicate += job.duplicateCount;
      bucket.quarantined += job.quarantinedCount;
      bucket.failed += job.failedCount;
      syncTrendAgg.set(dateStr, bucket);
    }

    const syncJobDtos: DeviceSyncJobDto[] = syncJobs.map((j) => ({
      id: j.id,
      deviceId: j.deviceId,
      deviceCode: j.device.deviceCode,
      triggerType: j.triggerType,
      adapterType: j.adapterType,
      status: j.status,
      startedAtUtc: j.startedAtUtc.toISOString(),
      finishedAtUtc: j.finishedAtUtc ? j.finishedAtUtc.toISOString() : null,
      cursorFromUtc: j.cursorFromUtc ? j.cursorFromUtc.toISOString() : null,
      cursorToUtc: j.cursorToUtc ? j.cursorToUtc.toISOString() : null,
      fetchedCount: j.fetchedCount,
      insertedCount: j.insertedCount,
      duplicateCount: j.duplicateCount,
      quarantinedCount: j.quarantinedCount,
      failedCount: j.failedCount,
      clockDriftSec: j.clockDriftSec,
      queuePendingCount: j.queuePendingCount,
      correlationId: j.correlationId,
      errorMessage: j.errorMessage,
    }));

    const quarantineDtos: AttendanceQuarantineEventDto[] = quarantineEvents.map((q) => ({
      id: q.id,
      deviceId: q.deviceId,
      deviceCode: q.device.deviceCode,
      syncJobId: q.syncJobId,
      deviceUserId: q.deviceUserId,
      deviceUserNameRaw: q.deviceUserNameRaw,
      punchTimeUtc: q.punchTimeUtc.toISOString(),
      punchTimeLocal: formatTimeVientiane(q.punchTimeUtc),
      rawDeviceTimestamp: q.rawDeviceTimestamp,
      verifyMode: q.verifyMode,
      inOutState: q.inOutState,
      status: q.status,
      resolvedEmployeeId: q.resolvedEmployeeId,
      resolvedEmployeeCode: q.resolvedEmployee?.employeeCode ?? null,
      resolvedEmployeeNameLo: q.resolvedEmployee?.fullNameLo ?? null,
      resolvedEmployeeNameEn: q.resolvedEmployee?.fullNameEn ?? null,
      resolvedAtUtc: q.resolvedAtUtc ? q.resolvedAtUtc.toISOString() : null,
      createdAtUtc: q.createdAt.toISOString(),
    }));

    const failedDtos: DeviceFailedEventDto[] = failedEvents.map((f) => ({
      id: f.id,
      deviceId: f.deviceId,
      deviceCode: f.device.deviceCode,
      syncJobId: f.syncJobId,
      externalEventId: f.externalEventId,
      deviceUserId: f.deviceUserId,
      errorCode: f.errorCode,
      errorMessage: f.errorMessage,
      retryCount: f.retryCount,
      status: f.status,
      lastAttemptAtUtc: f.lastAttemptAtUtc.toISOString(),
      createdAtUtc: f.createdAt.toISOString(),
    }));

    const mappingDtos: DeviceUserMappingDto[] = mappings.map((m) => ({
      id: m.id,
      deviceId: m.deviceId,
      deviceCode: m.device.deviceCode,
      deviceUserId: m.deviceUserId,
      deviceUserNameRaw: m.deviceUserNameRaw,
      employeeId: m.employeeId,
      employeeCode: m.employee.employeeCode,
      fullNameLo: m.employee.fullNameLo,
      fullNameEn: m.employee.fullNameEn,
      departmentCode: m.employee.department.code,
      isActive: m.isActive,
      createdAtUtc: m.createdAt.toISOString(),
    }));

    return {
      kpis: [
        {
          key: 'totalDevices',
          labelKey: 'attendance.devices.kpis.totalDevices',
          value: allDeviceDtos.length,
          unit: 'count',
        },
        {
          key: 'onlineDevices',
          labelKey: 'attendance.devices.kpis.onlineDevices',
          value: onlineDevices,
          unit: 'count',
          drillDownFilterKey: 'healthStatus',
          drillDownFilterValue: 'ONLINE',
        },
        {
          key: 'importedLogs',
          labelKey: 'attendance.devices.kpis.importedLogs',
          value: totalImportedLogs,
          unit: 'count',
        },
        {
          key: 'pendingQueueAndFailed',
          labelKey: 'attendance.devices.kpis.pendingQueueAndFailed',
          value: gatewayQueue.pendingCount + gatewayQueue.deadLetterCount + activeFailedCount,
          unit: 'count',
        },
        {
          key: 'unmappedUsers',
          labelKey: 'attendance.devices.kpis.unmappedUsers',
          value: distinctUnmappedUsers,
          unit: 'count',
        },
        {
          key: 'clockDriftAlerts',
          labelKey: 'attendance.devices.kpis.clockDriftAlerts',
          value: clockDriftAlertsCount,
          unit: 'count',
          drillDownFilterKey: 'healthStatus',
          drillDownFilterValue: 'DEGRADED',
        },
      ],
      summary: {
        totalDevices: allDeviceDtos.length,
        onlineDevices,
        offlineDevices,
        pendingPhysicalTestDevices,
        totalImportedLogs,
        gatewayPendingQueueCount: gatewayQueue.pendingCount + gatewayQueue.deadLetterCount,
        failedRecordsCount: activeFailedCount,
        unmappedUsersCount: distinctUnmappedUsers,
        quarantinedEventsCount: totalQuarantinedEvents,
        clockDriftAlertsCount,
      },
      charts: {
        byHealthStatus: (
          ['ONLINE', 'STANDBY', 'DEGRADED', 'OFFLINE', 'UNCONFIGURED'] as DeviceHealthStatus[]
        )
          .map((st) => ({ status: st, value: healthCounts.get(st) ?? 0 }))
          .filter((item) => item.value > 0),
        syncTrend: Array.from(syncTrendAgg.values()).sort((a, b) => a.date.localeCompare(b.date)),
      },
      devices: filteredDevices,
      syncJobs: syncJobDtos,
      quarantineEvents: quarantineDtos,
      failedEvents: failedDtos,
      mappings: mappingDtos,
      gatewayQueue,
      departments: departments.map((d) => ({
        id: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        sortOrder: d.sortOrder,
        isActive: d.isActive,
        isPlaceholder: d.isPlaceholder,
      })),
    };
  }

  async createDevice(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ device: BiometricDeviceDto; credentials: DeviceCredentialBundleDto }> {
    const dto = createBiometricDeviceSchema.parse(rawBody);
    const existing = await this.prisma.biometricDevice.findUnique({
      where: { deviceCode: dto.deviceCode },
    });
    if (existing) {
      throw new ConflictException({
        code: 'CONFLICT_STATE',
        message: `Device code ${dto.deviceCode} already exists.`,
      });
    }

    const masterKey = this.getMasterKey();
    const apiKey = `k50_${generateOpaqueToken(24)}`;
    const hmacSecret = generateOpaqueToken(32);
    const credentialKeyId = `K50-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    const created = await this.prisma.$transaction(async (tx) => {
      const dev = await tx.biometricDevice.create({
        data: {
          deviceCode: dto.deviceCode,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          manufacturer: dto.manufacturer,
          model: dto.model as DeviceModel,
          serialNumber: dto.serialNumber ?? null,
          connectionMode: dto.connectionMode as DeviceConnectionMode,
          locationLabel: dto.locationLabel ?? null,
          departmentId: dto.departmentId ?? null,
          endpointHostEnc: dto.endpointHost
            ? encryptSecretAesGcm(dto.endpointHost, masterKey)
            : null,
          endpointHostMasked: dto.endpointHost ? maskPrivateIp(dto.endpointHost) : null,
          endpointPort: dto.endpointPort ?? null,
          commKeyEnc: dto.commKey ? encryptSecretAesGcm(dto.commKey, masterKey) : null,
          credentialKeyId,
          apiKeyHash: sha256Hex(apiKey),
          hmacSecretEnc: encryptSecretAesGcm(hmacSecret, masterKey),
          tlsRequired: dto.tlsRequired,
          timezone: dto.timezone,
          pollingIntervalSec: dto.pollingIntervalSec,
          reconciliationIntervalSec: dto.reconciliationIntervalSec,
          reconciliationWindowMinutes: dto.reconciliationWindowMinutes,
          clockDriftThresholdSec: dto.clockDriftThresholdSec,
          firmwareVersion: dto.firmwareVersion ?? null,
          sdkVersion: dto.sdkVersion ?? null,
          hardwareCompatibilityStatus: HardwareCompatibilityStatus.PENDING_PHYSICAL_TEST,
          readOnlyCommandsVerified: false,
          isRealHardwareAuthorized: false,
          isActive: dto.isActive,
          healthStatus:
            dto.connectionMode === 'TCP_IP' && !dto.endpointHost
              ? DeviceHealthStatus.UNCONFIGURED
              : DeviceHealthStatus.STANDBY,
        },
        include: {
          department: { select: { code: true } },
          authorizedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          _count: { select: { quarantineEvents: true, failedEvents: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'BiometricDevice',
          entityId: dev.id,
          correlationId,
          metadataJson: {
            deviceCode: dev.deviceCode,
            connectionMode: dev.connectionMode,
            endpointHostMasked: dev.endpointHostMasked,
          },
        },
      });
      return dev;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.device.updated' });
    return {
      device: this.toDeviceDto(created, 0, 0),
      credentials: {
        deviceId: created.id,
        deviceCode: created.deviceCode,
        credentialKeyId,
        apiKey,
        hmacSecret,
      },
    };
  }

  async updateDevice(
    auth: AuthContext,
    deviceId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<BiometricDeviceDto> {
    const dto = updateBiometricDeviceSchema.parse(rawBody);
    const existing = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    const masterKey = this.getMasterKey();
    const hardwareSensitiveChanged =
      dto.endpointHost !== undefined ||
      dto.endpointPort !== undefined ||
      dto.commKey !== undefined ||
      dto.firmwareVersion !== undefined ||
      dto.sdkVersion !== undefined ||
      dto.connectionMode !== undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const dev = await tx.biometricDevice.update({
        where: { id: deviceId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.manufacturer !== undefined ? { manufacturer: dto.manufacturer } : {}),
          ...(dto.model !== undefined ? { model: dto.model as DeviceModel } : {}),
          ...(dto.serialNumber !== undefined ? { serialNumber: dto.serialNumber } : {}),
          ...(dto.connectionMode !== undefined
            ? { connectionMode: dto.connectionMode as DeviceConnectionMode }
            : {}),
          ...(dto.locationLabel !== undefined ? { locationLabel: dto.locationLabel } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.endpointHost !== undefined
            ? {
                endpointHostEnc: dto.endpointHost
                  ? encryptSecretAesGcm(dto.endpointHost, masterKey)
                  : null,
                endpointHostMasked: dto.endpointHost ? maskPrivateIp(dto.endpointHost) : null,
              }
            : {}),
          ...(dto.endpointPort !== undefined ? { endpointPort: dto.endpointPort } : {}),
          ...(dto.commKey !== undefined
            ? { commKeyEnc: dto.commKey ? encryptSecretAesGcm(dto.commKey, masterKey) : null }
            : {}),
          ...(dto.tlsRequired !== undefined ? { tlsRequired: dto.tlsRequired } : {}),
          ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
          ...(dto.pollingIntervalSec !== undefined
            ? { pollingIntervalSec: dto.pollingIntervalSec }
            : {}),
          ...(dto.reconciliationIntervalSec !== undefined
            ? { reconciliationIntervalSec: dto.reconciliationIntervalSec }
            : {}),
          ...(dto.reconciliationWindowMinutes !== undefined
            ? { reconciliationWindowMinutes: dto.reconciliationWindowMinutes }
            : {}),
          ...(dto.clockDriftThresholdSec !== undefined
            ? { clockDriftThresholdSec: dto.clockDriftThresholdSec }
            : {}),
          ...(dto.firmwareVersion !== undefined ? { firmwareVersion: dto.firmwareVersion } : {}),
          ...(dto.sdkVersion !== undefined ? { sdkVersion: dto.sdkVersion } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(hardwareSensitiveChanged
            ? {
                hardwareCompatibilityStatus: HardwareCompatibilityStatus.PENDING_PHYSICAL_TEST,
                isRealHardwareAuthorized: false,
                readOnlyCommandsVerified: false,
              }
            : {}),
        },
        include: {
          department: { select: { code: true } },
          authorizedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          _count: { select: { quarantineEvents: true, failedEvents: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'BiometricDevice',
          entityId: dev.id,
          correlationId,
          metadataJson: {
            deviceCode: dev.deviceCode,
            hardwareSensitiveChanged,
          },
        },
      });
      return dev;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.device.updated' });
    return this.toDeviceDto(updated, updated._count.quarantineEvents, updated._count.failedEvents);
  }

  async rotateCredentials(
    auth: AuthContext,
    deviceId: string,
    correlationId: string,
  ): Promise<DeviceCredentialBundleDto> {
    const existing = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    const masterKey = this.getMasterKey();
    const apiKey = `k50_${generateOpaqueToken(24)}`;
    const hmacSecret = generateOpaqueToken(32);
    const credentialKeyId = `K50-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    await this.prisma.$transaction(async (tx) => {
      await tx.biometricDevice.update({
        where: { id: deviceId },
        data: {
          credentialKeyId,
          apiKeyHash: sha256Hex(apiKey),
          hmacSecretEnc: encryptSecretAesGcm(hmacSecret, masterKey),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'BiometricDeviceCredential',
          entityId: existing.id,
          correlationId,
          metadataJson: { deviceCode: existing.deviceCode, credentialKeyId },
        },
      });
    });

    return {
      deviceId: existing.id,
      deviceCode: existing.deviceCode,
      credentialKeyId,
      apiKey,
      hmacSecret,
    };
  }

  async runPrecheck(
    auth: AuthContext,
    deviceId: string,
    correlationId: string,
  ): Promise<DevicePrecheckReportDto> {
    const device = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!device) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    const runtimeConfig = this.buildRuntimeConfig(device);
    const report = await this.callGateway<DevicePrecheckReportDto>(
      `/internal/devices/${encodeURIComponent(device.deviceCode)}/precheck`,
      {
        method: 'POST',
        body: JSON.stringify({ deviceConfig: runtimeConfig }),
      },
    );

    const nextCompatStatus =
      report.firmwareCompatible &&
      report.sdkCompatible &&
      report.networkAuthorized &&
      report.readOnlyCommandsVerified
        ? device.hardwareCompatibilityStatus === HardwareCompatibilityStatus.PHYSICAL_VERIFIED
          ? HardwareCompatibilityStatus.PHYSICAL_VERIFIED
          : HardwareCompatibilityStatus.PRECHECK_PASSED
        : device.hardwareCompatibilityStatus;

    await this.prisma.$transaction(async (tx) => {
      await tx.biometricDevice.update({
        where: { id: device.id },
        data: { hardwareCompatibilityStatus: nextCompatStatus },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'AUDIT',
          entityType: 'BiometricDevicePrecheck',
          entityId: device.id,
          correlationId,
          metadataJson: {
            deviceCode: device.deviceCode,
            firmwareCompatible: report.firmwareCompatible,
            sdkCompatible: report.sdkCompatible,
            networkAuthorized: report.networkAuthorized,
            readOnlyCommandsVerified: report.readOnlyCommandsVerified,
          },
        },
      });
    });

    return {
      ...report,
      hardwareCompatibilityStatus: nextCompatStatus,
      allowedCommands: [...SUPPORTED_READ_ONLY_COMMANDS],
    };
  }

  async authorizeHardwareTest(
    auth: AuthContext,
    deviceId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<BiometricDeviceDto> {
    const dto = authorizeDeviceHardwareSchema.parse(rawBody);
    const existing = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    if (!dto.readOnlyCommandsConfirmed || !dto.explicitAuthorizationGranted) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message:
          'Both read-only command confirmation and explicit physical test authorization are required.',
      });
    }

    if (!existing.endpointHostEnc || !existing.endpointPort || !existing.commKeyEnc) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message:
          'Authorized private IP, port, and communication key must be configured before authorizing physical device access.',
      });
    }

    if (dto.markPhysicalVerified && existing.connectionMode !== DeviceConnectionMode.TCP_IP) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message:
          'Physical compatibility verification is only permitted for TCP/IP physical ZKTeco K50 units, never Mock or USB adapters.',
      });
    }

    const updatedWithMeta = await this.prisma.$transaction(async (tx) => {
      await tx.biometricDevice.update({
        where: { id: existing.id },
        data: {
          firmwareVersion: dto.firmwareVersion,
          sdkVersion: dto.sdkVersion,
          readOnlyCommandsVerified: true,
          isRealHardwareAuthorized: true,
          authorizedByUserId: auth.userId,
          authorizedAtUtc: new Date(),
          authorizationNote: dto.authorizationNote,
          hardwareCompatibilityStatus: dto.markPhysicalVerified
            ? HardwareCompatibilityStatus.PHYSICAL_VERIFIED
            : HardwareCompatibilityStatus.PRECHECK_PASSED,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'APPROVE',
          entityType: 'BiometricDeviceAuthorization',
          entityId: existing.id,
          correlationId,
          metadataJson: {
            deviceCode: existing.deviceCode,
            firmwareVersion: dto.firmwareVersion,
            sdkVersion: dto.sdkVersion,
            markPhysicalVerified: dto.markPhysicalVerified,
            authorizationNote: dto.authorizationNote,
          },
        },
      });
      return tx.biometricDevice.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          department: { select: { code: true } },
          authorizedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          _count: { select: { quarantineEvents: true, failedEvents: true } },
        },
      });
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.device.authorized' });
    return this.toDeviceDto(
      updatedWithMeta,
      updatedWithMeta._count.quarantineEvents,
      updatedWithMeta._count.failedEvents,
    );
  }

  async triggerManualSync(
    auth: AuthContext,
    deviceId: string,
    rawBody: unknown,
    correlationId: string,
  ) {
    const dto = triggerDeviceSyncSchema.parse(rawBody ?? {});
    if (process.env.NODE_ENV === 'production' && dto.mockScenario) {
      throw new ForbiddenException({
        code: 'DEMO_MODE_DISABLED',
        message: 'Mock scenarios cannot be injected in production.',
      });
    }

    const device = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!device) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    const runtimeConfig = this.buildRuntimeConfig(device);
    const res = await this.callGateway<{
      queued: boolean;
      queueId: string;
      blocked: boolean;
      blockedReason: string | null;
      ingestResult: unknown;
      queueStats: GatewayQueueSummaryDto;
    }>(`/internal/devices/${encodeURIComponent(device.deviceCode)}/sync`, {
      method: 'POST',
      body: JSON.stringify({
        deviceConfig: runtimeConfig,
        triggerType: dto.triggerType,
        ...(dto.mockScenario ? { mockScenario: dto.mockScenario } : {}),
      }),
    });

    if (res.blocked) {
      const blockedJob = await this.prisma.deviceSyncJob.create({
        data: {
          deviceId: device.id,
          triggerType: dto.triggerType as DeviceSyncTrigger,
          adapterType: device.connectionMode,
          status: DeviceSyncStatus.BLOCKED,
          startedAtUtc: new Date(),
          finishedAtUtc: new Date(),
          triggeredByUserId: auth.userId,
          correlationId,
          errorMessage: res.blockedReason ?? 'Blocked by ZKTeco hardware safety policy.',
        },
      });
      await this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'AUDIT',
          entityType: 'DeviceSyncJob',
          entityId: blockedJob.id,
          correlationId,
          metadataJson: {
            deviceCode: device.deviceCode,
            status: 'BLOCKED',
            blockedReason: res.blockedReason,
          },
        },
      });
    }

    return res;
  }

  async usbImport(auth: AuthContext, deviceId: string, rawBody: unknown, correlationId: string) {
    const dto = usbDeviceImportSchema.parse(rawBody);
    const device = await this.prisma.biometricDevice.findFirst({
      where: { id: deviceId, deletedAt: null },
    });
    if (!device) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Biometric device not found.',
      });
    }

    const runtimeConfig = this.buildRuntimeConfig(device);
    const res = await this.callGateway<{
      parsedCount: number;
      queued: boolean;
      queueId: string;
      error: string | null;
      ingestResult: unknown;
      queueStats: GatewayQueueSummaryDto;
    }>('/internal/usb/parse-and-ingest', {
      method: 'POST',
      body: JSON.stringify({
        deviceConfig: runtimeConfig,
        usbInput: dto,
      }),
    });

    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M03',
        action: 'CREATE',
        entityType: 'UsbDeviceImport',
        entityId: device.id,
        correlationId,
        metadataJson: {
          deviceCode: device.deviceCode,
          fileName: dto.fileName,
          fileFormat: dto.fileFormat,
          parsedCount: res.parsedCount,
          queued: res.queued,
        },
      },
    });

    return res;
  }

  async flushGatewayQueue(auth: AuthContext, correlationId: string) {
    const runtimeConfigs = await this.getRuntimeConfigsForGateway();
    const res = await this.callGateway<Record<string, unknown>>('/internal/queue/flush', {
      method: 'POST',
      body: JSON.stringify({ includeDeadLetters: true, deviceConfigs: runtimeConfigs }),
    });

    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M03',
        action: 'UPDATE',
        entityType: 'GatewayQueueFlush',
        correlationId,
        metadataJson: {
          flushedCount: (res.flushedCount as number | undefined) ?? 0,
        },
      },
    });

    return res;
  }

  async upsertMapping(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DeviceUserMappingDto> {
    const dto = upsertDeviceUserMappingSchema.parse(rawBody);
    const [device, employee] = await Promise.all([
      this.prisma.biometricDevice.findFirst({ where: { id: dto.deviceId, deletedAt: null } }),
      this.prisma.employee.findFirst({ where: { id: dto.employeeId, deletedAt: null } }),
    ]);
    if (!device) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Device not found.' });
    }
    if (!employee) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }

    const mapping = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.deviceUserMapping.upsert({
        where: {
          deviceId_deviceUserId: {
            deviceId: dto.deviceId,
            deviceUserId: dto.deviceUserId,
          },
        },
        update: {
          employeeId: dto.employeeId,
          deviceUserNameRaw: dto.deviceUserNameRaw ?? null,
          isActive: dto.isActive,
          mappedByUserId: auth.userId,
        },
        create: {
          deviceId: dto.deviceId,
          deviceUserId: dto.deviceUserId,
          deviceUserNameRaw: dto.deviceUserNameRaw ?? null,
          employeeId: dto.employeeId,
          isActive: dto.isActive,
          mappedByUserId: auth.userId,
        },
        include: {
          device: { select: { deviceCode: true } },
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              department: { select: { code: true } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'DeviceUserMapping',
          entityId: saved.id,
          correlationId,
          metadataJson: {
            deviceCode: saved.device.deviceCode,
            deviceUserId: saved.deviceUserId,
            employeeCode: saved.employee.employeeCode,
          },
        },
      });
      return saved;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.device.mapping.updated' });
    return {
      id: mapping.id,
      deviceId: mapping.deviceId,
      deviceCode: mapping.device.deviceCode,
      deviceUserId: mapping.deviceUserId,
      deviceUserNameRaw: mapping.deviceUserNameRaw,
      employeeId: mapping.employeeId,
      employeeCode: mapping.employee.employeeCode,
      fullNameLo: mapping.employee.fullNameLo,
      fullNameEn: mapping.employee.fullNameEn,
      departmentCode: mapping.employee.department.code,
      isActive: mapping.isActive,
      createdAtUtc: mapping.createdAt.toISOString(),
    };
  }

  async deleteMapping(auth: AuthContext, mappingId: string, correlationId: string) {
    const existing = await this.prisma.deviceUserMapping.findUnique({
      where: { id: mappingId },
      include: { device: { select: { deviceCode: true } } },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Mapping not found.' });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.deviceUserMapping.delete({ where: { id: mappingId } });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'DELETE',
          entityType: 'DeviceUserMapping',
          entityId: mappingId,
          correlationId,
          metadataJson: {
            deviceCode: existing.device.deviceCode,
            deviceUserId: existing.deviceUserId,
          },
        },
      });
    });

    return { deleted: true };
  }

  async resolveQuarantine(
    auth: AuthContext,
    quarantineId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ resolvedCount: number; promotedRawCount: number; processedDailyCount: number }> {
    const dto = resolveQuarantineSchema.parse(rawBody);
    const [targetEvent, emp] = await Promise.all([
      this.prisma.attendanceQuarantineEvent.findUnique({
        where: { id: quarantineId },
        include: { device: true },
      }),
      this.prisma.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
      }),
    ]);

    if (!targetEvent) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Quarantined event not found.',
      });
    }
    if (!emp) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Target employee not found.',
      });
    }
    if (targetEvent.status !== QuarantineStatus.UNMAPPED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Only UNMAPPED quarantine events can be resolved.',
      });
    }

    const candidates = dto.resolveAllForUser
      ? await this.prisma.attendanceQuarantineEvent.findMany({
          where: {
            deviceId: targetEvent.deviceId,
            deviceUserId: targetEvent.deviceUserId,
            status: QuarantineStatus.UNMAPPED,
          },
          orderBy: { punchTimeUtc: 'asc' },
        })
      : [targetEvent];

    const reconcileDates = new Set<string>();
    const promotedResult = await this.prisma.$transaction(async (tx) => {
      if (dto.createMapping) {
        await tx.deviceUserMapping.upsert({
          where: {
            deviceId_deviceUserId: {
              deviceId: targetEvent.deviceId,
              deviceUserId: targetEvent.deviceUserId,
            },
          },
          update: {
            employeeId: emp.id,
            deviceUserNameRaw: targetEvent.deviceUserNameRaw ?? null,
            isActive: true,
            mappedByUserId: auth.userId,
          },
          create: {
            deviceId: targetEvent.deviceId,
            deviceUserId: targetEvent.deviceUserId,
            deviceUserNameRaw: targetEvent.deviceUserNameRaw ?? null,
            employeeId: emp.id,
            isActive: true,
            mappedByUserId: auth.userId,
          },
        });
      }

      let promotedRawCount = 0;
      const now = new Date();
      for (const q of candidates) {
        const dedupeKey = buildDevicePunchDedupeKey(
          q.deviceId,
          q.deviceUserId,
          q.punchTimeUtc,
          q.inOutState,
        );
        let rawLog = await tx.attendanceRawLog.findUnique({ where: { dedupeKey } });
        if (!rawLog) {
          rawLog = await tx.attendanceRawLog.create({
            data: {
              employeeId: emp.id,
              biometricDeviceId: q.deviceId,
              employeeCodeRaw: emp.employeeCode,
              deviceUserId: q.deviceUserId,
              rawDeviceTimestamp: q.rawDeviceTimestamp,
              punchTimeUtc: q.punchTimeUtc,
              punchType: q.inOutState as AttendanceInOutState,
              verifyMode: q.verifyMode as AttendanceVerifyMode,
              source: AttendancePunchSource.DEVICE_SYNC,
              sourceRef: `${targetEvent.device.deviceCode}:QUARANTINE_RESOLVED`,
              dedupeKey,
              rawPayloadJson: q.rawPayloadJson ?? undefined,
              createdByUserId: auth.userId,
            },
          });
          promotedRawCount += 1;
        }

        await tx.attendanceQuarantineEvent.update({
          where: { id: q.id },
          data: {
            status: QuarantineStatus.RESOLVED,
            resolvedEmployeeId: emp.id,
            resolvedByUserId: auth.userId,
            resolvedAtUtc: now,
            rawLogId: rawLog.id,
          },
        });

        const vDate = toVientianeDateStr(q.punchTimeUtc);
        reconcileDates.add(vDate);
        reconcileDates.add(addDaysIsoDate(vDate, -1));
      }

      if (promotedRawCount > 0) {
        await tx.biometricDevice.update({
          where: { id: targetEvent.deviceId },
          data: { totalImportedLogs: { increment: promotedRawCount } },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'APPROVE',
          entityType: 'AttendanceQuarantineResolution',
          entityId: targetEvent.id,
          correlationId,
          metadataJson: {
            deviceCode: targetEvent.device.deviceCode,
            deviceUserId: targetEvent.deviceUserId,
            employeeCode: emp.employeeCode,
            resolvedCount: candidates.length,
            promotedRawCount,
          },
        },
      });

      return { resolvedCount: candidates.length, promotedRawCount };
    });

    let processedDailyCount = 0;
    if (dto.runDailyReconcile && reconcileDates.size > 0) {
      const sorted = Array.from(reconcileDates).sort();
      const proc = await this.attendanceService.processRangeInternal({
        from: sorted[0]!,
        to: sorted[sorted.length - 1]!,
        employeeIds: [emp.id],
        nowUtc: new Date(),
      });
      processedDailyCount = proc.processedCount;
    }

    this.sseService.emit({ module: 'M03', event: 'attendance.device.quarantine.resolved' });
    this.sseService.emit({ module: 'M03', event: 'attendance.daily.reconciled' });

    return {
      ...promotedResult,
      processedDailyCount,
    };
  }

  async ignoreQuarantine(auth: AuthContext, quarantineId: string, correlationId: string) {
    const existing = await this.prisma.attendanceQuarantineEvent.findUnique({
      where: { id: quarantineId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Quarantined event not found.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.attendanceQuarantineEvent.update({
        where: { id: quarantineId },
        data: {
          status: QuarantineStatus.IGNORED,
          resolvedByUserId: auth.userId,
          resolvedAtUtc: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'AttendanceQuarantineEvent',
          entityId: quarantineId,
          correlationId,
          metadataJson: { action: 'IGNORED' },
        },
      });
    });

    return { ignored: true };
  }

  async retryFailedEvent(auth: AuthContext, failedId: string, correlationId: string) {
    const existing = await this.prisma.deviceFailedEvent.findUnique({
      where: { id: failedId },
      include: { device: true },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Failed device event not found.',
      });
    }

    const raw = existing.rawPayloadJson as Record<string, unknown>;
    const extId = String(raw.externalEventId ?? existing.externalEventId ?? failedId);
    const devUserId = String(raw.deviceUserId ?? existing.deviceUserId ?? '');
    const punchTimeUtc = typeof raw.punchTimeUtc === 'string' ? raw.punchTimeUtc : undefined;
    const punchTimeLocal = typeof raw.punchTimeLocal === 'string' ? raw.punchTimeLocal : undefined;

    if (!devUserId || (!punchTimeUtc && !punchTimeLocal)) {
      await this.prisma.deviceFailedEvent.update({
        where: { id: failedId },
        data: {
          retryCount: { increment: 1 },
          lastAttemptAtUtc: new Date(),
          status: FailedEventStatus.FAILED,
        },
      });
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Failed record lacks valid deviceUserId or timestamp for retry.',
      });
    }

    try {
      const res = await this.integrationService.processValidatedDeviceBatch(
        existing.device,
        {
          deviceCode: existing.device.deviceCode,
          batchId: `RETRY-${failedId.slice(0, 8)}`,
          adapterType: existing.device.connectionMode,
          triggerType: 'RETRY_QUEUE',
          events: [
            {
              externalEventId: extId,
              deviceUserId: devUserId,
              punchTimeUtc,
              punchTimeLocal,
              rawDeviceTimestamp: String(raw.rawDeviceTimestamp ?? punchTimeLocal ?? punchTimeUtc),
              verifyMode: (raw.verifyMode as AttendanceVerifyMode) ?? 'FINGERPRINT',
              inOutState: (raw.inOutState as AttendanceInOutState) ?? 'AUTO',
            },
          ],
        },
        correlationId,
        auth.userId,
      );

      if (res.failedCount === 0) {
        await this.prisma.deviceFailedEvent.update({
          where: { id: failedId },
          data: {
            retryCount: { increment: 1 },
            status: FailedEventStatus.RESOLVED,
            resolvedAtUtc: new Date(),
            lastAttemptAtUtc: new Date(),
          },
        });
      }
      return res;
    } catch (err) {
      await this.prisma.deviceFailedEvent.update({
        where: { id: failedId },
        data: {
          retryCount: { increment: 1 },
          status: FailedEventStatus.FAILED,
          lastAttemptAtUtc: new Date(),
          errorMessage: err instanceof Error ? err.message : 'Retry failed',
        },
      });
      throw new BadRequestException({
        code: 'RETRY_FAILED',
        message: err instanceof Error ? err.message : 'Failed to retry device event.',
      });
    }
  }

  async dismissFailedEvent(auth: AuthContext, failedId: string, correlationId: string) {
    const existing = await this.prisma.deviceFailedEvent.findUnique({ where: { id: failedId } });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Failed device event not found.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.deviceFailedEvent.update({
        where: { id: failedId },
        data: { status: FailedEventStatus.DISMISSED, resolvedAtUtc: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'DeviceFailedEvent',
          entityId: failedId,
          correlationId,
          metadataJson: { status: 'DISMISSED' },
        },
      });
    });

    return { dismissed: true };
  }

  async exportDeviceReport(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = exportRequestSchema.parse(rawBody);
    const dashboard = await this.getDashboard(auth, dto);

    const columns: Array<ExportColumnDef<BiometricDeviceDto>> = [
      { headerLo: 'ລະຫັດເຄື່ອງ', headerEn: 'Device Code', value: (r) => r.deviceCode, width: 18 },
      {
        headerLo: 'ຊື່ເຄື່ອງ',
        headerEn: 'Device Name',
        value: (r) => (dto.locale === 'lo' ? r.nameLo : r.nameEn),
        width: 28,
      },
      { headerLo: 'ໂໝດ', headerEn: 'Mode', value: (r) => r.connectionMode, width: 14 },
      { headerLo: 'ສະຖານະ', headerEn: 'Health', value: (r) => r.healthStatus, width: 14 },
      {
        headerLo: 'ຄວາມພ້ອມຮາດແວ',
        headerEn: 'Hardware Compat',
        value: (r) => r.hardwareCompatibilityStatus,
        width: 22,
      },
      {
        headerLo: 'Sync ຫຼ້າສຸດ (UTC)',
        headerEn: 'Last Sync (UTC)',
        value: (r) => r.lastSuccessfulSyncAtUtc ?? '-',
        width: 24,
      },
      {
        headerLo: 'ນຳເຂົ້າແລ້ວ',
        headerEn: 'Imported',
        value: (r) => r.totalImportedLogs,
        width: 12,
      },
      {
        headerLo: 'ກັກກັນ',
        headerEn: 'Quarantined',
        value: (r) => r.unmappedCount,
        width: 12,
      },
      { headerLo: 'ຜິດພາດ', headerEn: 'Failed', value: (r) => r.failedCount, width: 10 },
    ];

    return this.exportService.generateExport<BiometricDeviceDto>({
      auth,
      moduleCode: 'M03',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານສະຖານະເຄື່ອງສະແກນ ZKTeco K50 M-Office',
      titleEn: 'M-Office ZKTeco K50 Biometric Device Report',
      filters: { departmentId: dto.departmentId ?? null },
      rows: dashboard.devices,
      columns,
      correlationId,
    });
  }

  async getMasterDeviceHealthSummary(allowedDeptIds: string[] | null): Promise<{
    totalDevices: number;
    onlineOrStandbyDevices: number;
    degradedDevices: number;
    offlineDevices: number;
    quarantineUnmappedCount: number;
    failedOrRetryCount: number;
  }> {
    const deviceWhere: Prisma.BiometricDeviceWhereInput = {
      deletedAt: null,
      isActive: true,
      ...(allowedDeptIds ? { departmentId: { in: allowedDeptIds } } : {}),
    };

    const [devices, quarantineUnmappedCount, failedOrRetryCount] = await Promise.all([
      this.prisma.biometricDevice.findMany({
        where: deviceWhere,
        select: { id: true, healthStatus: true },
      }),
      this.prisma.attendanceQuarantineEvent.count({
        where: {
          status: QuarantineStatus.UNMAPPED,
          ...(allowedDeptIds ? { device: { departmentId: { in: allowedDeptIds } } } : {}),
        },
      }),
      this.prisma.deviceFailedEvent.count({
        where: {
          status: { in: [FailedEventStatus.PENDING_RETRY, FailedEventStatus.FAILED] },
          ...(allowedDeptIds ? { device: { departmentId: { in: allowedDeptIds } } } : {}),
        },
      }),
    ]);

    let onlineOrStandbyDevices = 0;
    let degradedDevices = 0;
    let offlineDevices = 0;
    for (const d of devices) {
      if (d.healthStatus === 'ONLINE' || d.healthStatus === 'STANDBY') {
        onlineOrStandbyDevices += 1;
      } else if (d.healthStatus === 'DEGRADED') {
        degradedDevices += 1;
      } else if (d.healthStatus === 'OFFLINE') {
        offlineDevices += 1;
      }
    }

    return {
      totalDevices: devices.length,
      onlineOrStandbyDevices,
      degradedDevices,
      offlineDevices,
      quarantineUnmappedCount,
      failedOrRetryCount,
    };
  }
}

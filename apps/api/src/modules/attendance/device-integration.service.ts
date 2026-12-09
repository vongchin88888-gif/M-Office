import crypto from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AttendanceInOutState,
  AttendancePunchSource,
  AttendanceVerifyMode,
  DeviceConnectionMode,
  DeviceHealthStatus,
  DeviceSyncStatus,
  DeviceSyncTrigger,
  FailedEventStatus,
  QuarantineStatus,
  SecuritySeverity,
  type BiometricDevice,
  type Prisma,
} from '@moffice/database';
import type {
  IngestAttendanceEventsPayloadDto,
  IngestAttendanceEventsResultDto,
} from '@moffice/types';
import {
  type ApiEnv,
  hasForbiddenBiometricOrMutationFields,
  ingestAttendanceEventsSchema,
} from '@moffice/validation';
import type { Request } from 'express';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import { decryptSecretAesGcm, sha256Hex } from '../../platform/security/crypto.util';
import { SseService } from '../../platform/sse/sse.service';
import { addDaysIsoDate, toVientianeDateStr, vientianeLocalToUtc } from './attendance-calculator';
import { AttendanceService } from './attendance.service';

export interface RequestWithRawBody extends Request {
  correlationId?: string;
  rawBody?: Buffer;
}

export function buildDevicePunchDedupeKey(
  deviceId: string,
  deviceUserId: string,
  punchTimeUtc: Date,
  inOutState: string,
): string {
  return `zk:${sha256Hex(`${deviceId}::${deviceUserId}::${punchTimeUtc.toISOString()}::${inOutState}`).slice(0, 64)}`;
}

export function buildQuarantineDedupeKey(
  deviceId: string,
  deviceUserId: string,
  punchTimeUtc: Date,
  inOutState: string,
): string {
  return `qzk:${sha256Hex(`${deviceId}::${deviceUserId}::${punchTimeUtc.toISOString()}::${inOutState}`).slice(0, 64)}`;
}

@Injectable()
export class DeviceIntegrationService {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<ApiEnv, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  private isLoopbackIp(ip: string | undefined): boolean {
    if (!ip) return false;
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  }

  private async logDeviceSecurityEvent(params: {
    eventType: string;
    severity: SecuritySeverity;
    req: RequestWithRawBody;
    correlationId: string;
    deviceCode?: string;
    details: Record<string, unknown>;
  }): Promise<void> {
    await this.prisma.securityEvent
      .create({
        data: {
          usernameAttempt: params.deviceCode ?? null,
          eventType: params.eventType,
          severity: params.severity,
          ipAddress: params.req.ip ?? null,
          userAgent: params.req.header('user-agent')?.slice(0, 500) ?? null,
          correlationId: params.correlationId,
          detailsJson: params.details as Prisma.InputJsonValue,
        },
      })
      .catch(() => undefined);
  }

  private parseEventTimestampUtc(raw: { punchTimeUtc?: string; punchTimeLocal?: string }): Date {
    if (raw.punchTimeUtc) {
      const parsed = new Date(raw.punchTimeUtc);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    if (raw.punchTimeLocal) {
      const m = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}(?::\d{2})?)$/.exec(
        raw.punchTimeLocal.trim(),
      );
      if (m) {
        return vientianeLocalToUtc(m[1]!, m[2]!);
      }
    }
    throw new Error('Invalid punch timestamp format.');
  }

  async ingestEvents(
    req: RequestWithRawBody,
    rawBody: unknown,
    correlationId: string,
  ): Promise<IngestAttendanceEventsResultDto> {
    // 1. Explicitly reject any forbidden biometric template or device log-deletion / mutation fields
    const forbiddenField = hasForbiddenBiometricOrMutationFields(rawBody);
    if (forbiddenField) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_FORBIDDEN_FIELD_REJECTED',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        details: { forbiddenField },
      });
      throw new ForbiddenException({
        code: 'DEVICE_FORBIDDEN_COMMAND',
        message: `Rejected prohibited biometric template or device log mutation field: ${forbiddenField}`,
      });
    }

    // 2. Strict payload schema check
    const parsedPayload = ingestAttendanceEventsSchema.safeParse(rawBody);
    if (!parsedPayload.success) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.validation.failed',
        message: parsedPayload.error.issues.map((i) => i.message).join('; '),
      });
    }
    const dto: IngestAttendanceEventsPayloadDto = parsedPayload.data;

    // 3. Enforce TLS prior to device credential checks so non-TLS submissions are blocked unambiguously
    const forwardedProto = req.header('x-forwarded-proto')?.toLowerCase();
    const isHttps = Boolean(req.secure || forwardedProto === 'https');
    const explicitHttp = Boolean(forwardedProto && forwardedProto !== 'https');
    const requireTlsEnv = this.config.get('REQUIRE_DEVICE_INGEST_TLS', { infer: true });
    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';

    if (explicitHttp || ((requireTlsEnv || isProd || !this.isLoopbackIp(req.ip)) && !isHttps)) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_INGEST_TLS_REQUIRED',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: dto.deviceCode,
        details: { forwardedProto: forwardedProto ?? null, secure: Boolean(req.secure) },
      });
      throw new ForbiddenException({
        code: 'TLS_REQUIRED',
        message: 'HTTPS / TLS transport is required for device attendance ingestion.',
      });
    }

    // 4. Lookup active biometric device
    const device = await this.prisma.biometricDevice.findFirst({
      where: { deviceCode: dto.deviceCode, deletedAt: null },
    });
    if (!device || !device.isActive) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_AUTH_UNKNOWN_OR_INACTIVE',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: dto.deviceCode,
        details: { deviceCode: dto.deviceCode },
      });
      throw new UnauthorizedException({
        code: 'DEVICE_AUTH_INVALID',
        message: 'Unknown or inactive attendance device.',
      });
    }

    if (device.tlsRequired && !isHttps) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_INGEST_TLS_REQUIRED',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: dto.deviceCode,
        details: { deviceTlsRequired: true },
      });
      throw new ForbiddenException({
        code: 'TLS_REQUIRED',
        message: 'This device requires TLS encryption on ingestion requests.',
      });
    }

    // 5. Authenticate device-specific credential & HMAC signature + timestamp freshness
    const tsHeader = req.header('x-device-timestamp');
    const nonce = req.header('x-device-nonce')?.trim() ?? '';
    const signature = req.header('x-device-signature')?.trim() ?? '';
    const apiKeyHeader = req.header('x-device-api-key')?.trim() ?? '';
    const gatewayTokenHeader = req.header('x-gateway-token')?.trim() ?? '';
    const credentialIdHeader = req.header('x-device-credential-id')?.trim() ?? '';

    if (!tsHeader || nonce.length < 16 || nonce.length > 128 || !signature) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_AUTH_MISSING_HEADERS',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: {
          hasTimestamp: Boolean(tsHeader),
          nonceLength: nonce.length,
          hasSig: Boolean(signature),
        },
      });
      throw new UnauthorizedException({
        code: 'DEVICE_AUTH_INVALID',
        message: 'Device authentication headers (timestamp, nonce, signature) are required.',
      });
    }

    const tsMs = /^\d+$/.test(tsHeader) ? Number(tsHeader) : Date.parse(tsHeader);
    const maxSkewSec = Number(
      this.config.get('DEVICE_INGEST_MAX_SKEW_SEC', { infer: true }) || 300,
    );
    if (Number.isNaN(tsMs) || Math.abs(Date.now() - tsMs) > maxSkewSec * 1000) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_TIMESTAMP_SKEW',
        severity: SecuritySeverity.MEDIUM,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: { tsHeader },
      });
      throw new UnauthorizedException({
        code: 'DEVICE_TIMESTAMP_EXPIRED',
        message: 'Device request timestamp is expired or outside permitted skew window.',
      });
    }

    // Verify caller possesses EITHER the device API key OR authenticated gateway token + matching keyId
    let credentialMatched = false;
    if (apiKeyHeader) {
      const hashCandidate = sha256Hex(apiKeyHeader);
      const bufA = Buffer.from(hashCandidate, 'utf8');
      const bufB = Buffer.from(device.apiKeyHash, 'utf8');
      credentialMatched = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
    } else if (gatewayTokenHeader && credentialIdHeader === device.credentialKeyId) {
      const expectedGw = this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true });
      const bufA = Buffer.from(gatewayTokenHeader, 'utf8');
      const bufB = Buffer.from(expectedGw, 'utf8');
      credentialMatched = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
    }

    if (!credentialMatched) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_CREDENTIAL_MISMATCH',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: { credentialIdHeader: credentialIdHeader || null },
      });
      throw new UnauthorizedException({
        code: 'DEVICE_AUTH_INVALID',
        message: 'Invalid device credentials.',
      });
    }

    const masterKey = this.config.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const hmacSecret = decryptSecretAesGcm(device.hmacSecretEnc, masterKey);
    const serializedCandidate = JSON.stringify(rawBody);
    const rawCandidate = req.rawBody ? req.rawBody.toString('utf8') : null;
    const bodyHashes = [
      sha256Hex(serializedCandidate),
      ...(rawCandidate ? [sha256Hex(rawCandidate)] : []),
    ];

    const sigMatches = bodyHashes.some((bodyHash) => {
      const expectedSig = crypto
        .createHmac('sha256', hmacSecret)
        .update(`${device.deviceCode}:${tsHeader}:${nonce}:${bodyHash}`)
        .digest('hex');
      const a = Buffer.from(signature, 'utf8');
      const b = Buffer.from(expectedSig, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });

    if (!sigMatches) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_HMAC_SIGNATURE_INVALID',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: { batchId: dto.batchId },
      });
      throw new UnauthorizedException({
        code: 'DEVICE_AUTH_INVALID',
        message: 'Invalid HMAC signature for attendance device batch.',
      });
    }

    // 6. Replay protection (Redis single-use + durable PostgreSQL unique constraint)
    const redis = this.redisService.getClient();
    const redisNonceKey = `device:nonce:${device.id}:${nonce}`;
    const redisOk = await redis
      .set(redisNonceKey, '1', 'EX', Math.max(60, maxSkewSec * 2), 'NX')
      .catch(() => 'SKIP');
    if (redisOk === null) {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_REPLAY_DETECTED',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: { nonce, source: 'redis' },
      });
      throw new ConflictException({
        code: 'REPLAY_DETECTED',
        message: 'Duplicate device request nonce rejected (replay protection).',
      });
    }

    try {
      await this.prisma.deviceIngestNonce.create({
        data: {
          deviceId: device.id,
          nonce,
          expiresAtUtc: new Date(Date.now() + Math.max(60, maxSkewSec * 2) * 1000),
        },
      });
    } catch {
      await this.logDeviceSecurityEvent({
        eventType: 'DEVICE_REPLAY_DETECTED',
        severity: SecuritySeverity.HIGH,
        req,
        correlationId,
        deviceCode: device.deviceCode,
        details: { nonce, source: 'postgres' },
      });
      throw new ConflictException({
        code: 'REPLAY_DETECTED',
        message: 'Duplicate device request nonce rejected (replay protection).',
      });
    }

    return this.processValidatedDeviceBatch(device, dto, correlationId);
  }

  async processValidatedDeviceBatch(
    device: BiometricDevice,
    dto: IngestAttendanceEventsPayloadDto,
    correlationId: string,
    triggeredByUserId?: string,
  ): Promise<IngestAttendanceEventsResultDto> {
    const nowUtc = new Date();
    let clockDriftSec = 0;
    if (dto.deviceClockUtc) {
      const clockMs = Date.parse(dto.deviceClockUtc);
      if (!Number.isNaN(clockMs)) {
        clockDriftSec = Math.round((clockMs - nowUtc.getTime()) / 1000);
      }
    }
    const driftAlertTriggered = Math.abs(clockDriftSec) > device.clockDriftThresholdSec;

    const mappings = await this.prisma.deviceUserMapping.findMany({
      where: {
        deviceId: device.id,
        isActive: true,
        employee: { deletedAt: null },
      },
      include: {
        employee: { select: { id: true, employeeCode: true, departmentId: true } },
      },
    });
    const mappingByDeviceUser = new Map(mappings.map((m) => [m.deviceUserId, m]));

    const syncJob = await this.prisma.deviceSyncJob.create({
      data: {
        deviceId: device.id,
        triggerType: dto.triggerType as DeviceSyncTrigger,
        adapterType: dto.adapterType as DeviceConnectionMode,
        status: DeviceSyncStatus.RUNNING,
        startedAtUtc: nowUtc,
        cursorFromUtc: dto.cursorFromUtc ? new Date(dto.cursorFromUtc) : null,
        cursorToUtc: dto.cursorToUtc ? new Date(dto.cursorToUtc) : nowUtc,
        fetchedCount: dto.events.length,
        clockDriftSec,
        queuePendingCount: dto.queuePendingCount ?? 0,
        triggeredByUserId: triggeredByUserId ?? null,
        correlationId,
      },
    });

    let insertedCount = 0;
    let duplicateCount = 0;
    let quarantinedCount = 0;
    let failedCount = 0;
    const reconcileEmployees = new Set<string>();
    const reconcileDates = new Set<string>();

    const source =
      dto.adapterType === 'USB_IMPORT'
        ? AttendancePunchSource.USB_IMPORT
        : AttendancePunchSource.DEVICE_SYNC;

    // Eliminate N+1 SQL roundtrips by pre-parsing timestamps & pre-fetching all candidate dedupe keys in 2 batch queries
    const failedRowsToCreate: Prisma.DeviceFailedEventCreateManyInput[] = [];
    const candidateQuarantines: Array<{
      qKey: string;
      data: Prisma.AttendanceQuarantineEventCreateManyInput;
    }> = [];
    const candidateRawLogs: Array<{
      dedupeKey: string;
      employeeId: string;
      vDate: string;
      data: Prisma.AttendanceRawLogCreateManyInput;
    }> = [];

    for (const evt of dto.events) {
      let punchTimeUtc: Date;
      try {
        punchTimeUtc = this.parseEventTimestampUtc(evt);
      } catch (err) {
        failedCount += 1;
        failedRowsToCreate.push({
          deviceId: device.id,
          syncJobId: syncJob.id,
          externalEventId: evt.externalEventId,
          deviceUserId: evt.deviceUserId,
          rawPayloadJson: evt as unknown as Prisma.InputJsonValue,
          errorCode: 'INVALID_EVENT_TIMESTAMP',
          errorMessage: err instanceof Error ? err.message : 'Invalid event timestamp.',
          status: FailedEventStatus.PENDING_RETRY,
        });
        continue;
      }

      const mapping = mappingByDeviceUser.get(evt.deviceUserId);
      if (!mapping) {
        const qKey = buildQuarantineDedupeKey(
          device.id,
          evt.deviceUserId,
          punchTimeUtc,
          evt.inOutState,
        );
        candidateQuarantines.push({
          qKey,
          data: {
            deviceId: device.id,
            syncJobId: syncJob.id,
            deviceUserId: evt.deviceUserId,
            deviceUserNameRaw: evt.deviceUserNameRaw ?? null,
            punchTimeUtc,
            rawDeviceTimestamp: evt.rawDeviceTimestamp,
            verifyMode: evt.verifyMode as AttendanceVerifyMode,
            inOutState: evt.inOutState as AttendanceInOutState,
            dedupeKey: qKey,
            rawPayloadJson: evt as unknown as Prisma.InputJsonValue,
            status: QuarantineStatus.UNMAPPED,
          },
        });
        continue;
      }

      const dedupeKey = buildDevicePunchDedupeKey(
        device.id,
        evt.deviceUserId,
        punchTimeUtc,
        evt.inOutState,
      );
      candidateRawLogs.push({
        dedupeKey,
        employeeId: mapping.employee.id,
        vDate: toVientianeDateStr(punchTimeUtc),
        data: {
          employeeId: mapping.employee.id,
          biometricDeviceId: device.id,
          employeeCodeRaw: mapping.employee.employeeCode,
          deviceUserId: evt.deviceUserId,
          rawDeviceTimestamp: evt.rawDeviceTimestamp,
          punchTimeUtc,
          punchType: evt.inOutState as AttendanceInOutState,
          verifyMode: evt.verifyMode as AttendanceVerifyMode,
          source,
          sourceRef: `${device.deviceCode}:${dto.batchId}`,
          dedupeKey,
          rawPayloadJson: {
            externalEventId: evt.externalEventId,
            adapterType: dto.adapterType,
            triggerType: dto.triggerType,
            isDelayedRecord: Boolean(evt.isDelayedRecord),
          },
          createdByUserId: triggeredByUserId ?? null,
        },
      });
    }

    const [existingQRows, existingRawRows] = await Promise.all([
      candidateQuarantines.length > 0
        ? this.prisma.attendanceQuarantineEvent.findMany({
            where: { dedupeKey: { in: candidateQuarantines.map((c) => c.qKey) } },
            select: { dedupeKey: true },
          })
        : Promise.resolve([]),
      candidateRawLogs.length > 0
        ? this.prisma.attendanceRawLog.findMany({
            where: { dedupeKey: { in: candidateRawLogs.map((c) => c.dedupeKey) } },
            select: { dedupeKey: true },
          })
        : Promise.resolve([]),
    ]);

    const seenQKeys = new Set(existingQRows.map((r) => r.dedupeKey));
    const quarantinesToInsert: Prisma.AttendanceQuarantineEventCreateManyInput[] = [];
    for (const c of candidateQuarantines) {
      if (seenQKeys.has(c.qKey)) {
        duplicateCount += 1;
      } else {
        seenQKeys.add(c.qKey);
        quarantinesToInsert.push(c.data);
        quarantinedCount += 1;
      }
    }

    const seenRawKeys = new Set(existingRawRows.map((r) => r.dedupeKey));
    const rawLogsToInsert: Prisma.AttendanceRawLogCreateManyInput[] = [];
    for (const c of candidateRawLogs) {
      if (seenRawKeys.has(c.dedupeKey)) {
        duplicateCount += 1;
      } else {
        seenRawKeys.add(c.dedupeKey);
        rawLogsToInsert.push(c.data);
        insertedCount += 1;
        reconcileEmployees.add(c.employeeId);
        reconcileDates.add(c.vDate);
        reconcileDates.add(addDaysIsoDate(c.vDate, -1));
      }
    }

    if (
      failedRowsToCreate.length > 0 ||
      quarantinesToInsert.length > 0 ||
      rawLogsToInsert.length > 0
    ) {
      await this.prisma.$transaction(async (tx) => {
        if (failedRowsToCreate.length > 0) {
          await tx.deviceFailedEvent.createMany({ data: failedRowsToCreate });
        }
        if (quarantinesToInsert.length > 0) {
          await tx.attendanceQuarantineEvent.createMany({
            data: quarantinesToInsert,
            skipDuplicates: true,
          });
        }
        if (rawLogsToInsert.length > 0) {
          await tx.attendanceRawLog.createMany({
            data: rawLogsToInsert,
            skipDuplicates: true,
          });
        }
      });
    }

    let reconciledDailyCount = 0;
    if (dto.runDailyReconcile !== false && reconcileEmployees.size > 0 && reconcileDates.size > 0) {
      const sortedDates = Array.from(reconcileDates).sort();
      const procRes = await this.attendanceService.processRangeInternal({
        from: sortedDates[0]!,
        to: sortedDates[sortedDates.length - 1]!,
        employeeIds: Array.from(reconcileEmployees),
        nowUtc: new Date(),
      });
      reconciledDailyCount = procRes.processedCount;
    }

    const finishedAt = new Date();
    const jobStatus =
      failedCount > 0 && insertedCount + duplicateCount + quarantinedCount === 0
        ? DeviceSyncStatus.FAILED
        : failedCount > 0
          ? DeviceSyncStatus.PARTIAL
          : DeviceSyncStatus.SUCCESS;

    await this.prisma.$transaction(async (tx) => {
      await tx.deviceSyncJob.update({
        where: { id: syncJob.id },
        data: {
          status: jobStatus,
          finishedAtUtc: finishedAt,
          insertedCount,
          duplicateCount,
          quarantinedCount,
          failedCount,
        },
      });

      const nextHealth: DeviceHealthStatus = driftAlertTriggered
        ? DeviceHealthStatus.DEGRADED
        : device.connectionMode === DeviceConnectionMode.USB_IMPORT
          ? DeviceHealthStatus.STANDBY
          : DeviceHealthStatus.ONLINE;

      await tx.biometricDevice.update({
        where: { id: device.id },
        data: {
          healthStatus: nextHealth,
          lastHeartbeatAtUtc: finishedAt,
          lastSuccessfulSyncAtUtc: finishedAt,
          lastSyncCursorUtc: dto.cursorToUtc ? new Date(dto.cursorToUtc) : finishedAt,
          lastClockDriftSec: clockDriftSec,
          consecutiveFailures: 0,
          lastErrorMessage: driftAlertTriggered
            ? `Clock drift alert: ${clockDriftSec}s deviates beyond ${device.clockDriftThresholdSec}s threshold`
            : null,
          totalImportedLogs: { increment: insertedCount },
        },
      });

      if (driftAlertTriggered) {
        await tx.securityEvent.create({
          data: {
            usernameAttempt: device.deviceCode,
            eventType: 'DEVICE_CLOCK_DRIFT_ALERT',
            severity: SecuritySeverity.MEDIUM,
            correlationId,
            detailsJson: {
              deviceId: device.id,
              deviceCode: device.deviceCode,
              clockDriftSec,
              thresholdSec: device.clockDriftThresholdSec,
            },
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: triggeredByUserId ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'DeviceSyncJob',
          entityId: syncJob.id,
          correlationId,
          metadataJson: {
            deviceCode: device.deviceCode,
            batchId: dto.batchId,
            adapterType: dto.adapterType,
            triggerType: dto.triggerType,
            fetchedCount: dto.events.length,
            insertedCount,
            duplicateCount,
            quarantinedCount,
            failedCount,
            clockDriftSec,
          },
        },
      });
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.device.synced' });
    if (insertedCount > 0) {
      this.sseService.emit({ module: 'M03', event: 'attendance.daily.reconciled' });
    }
    if (quarantinedCount > 0) {
      this.sseService.emit({ module: 'M03', event: 'attendance.device.quarantine' });
    }

    return {
      syncJobId: syncJob.id,
      deviceId: device.id,
      deviceCode: device.deviceCode,
      batchId: dto.batchId,
      status: jobStatus,
      fetchedCount: dto.events.length,
      insertedCount,
      duplicateCount,
      quarantinedCount,
      failedCount,
      clockDriftSec,
      driftAlertTriggered,
      reconciledDailyCount,
    };
  }
}

import crypto from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  DevicePrecheckReportDto,
  DeviceSyncTriggerDto,
  GatewayDeviceRuntimeConfigDto,
  GatewayQueueSummaryDto,
  IngestAttendanceEventsPayloadDto,
  IngestAttendanceEventsResultDto,
} from '@moffice/types';
import type { GatewayEnv } from '@moffice/validation';
import { MockDeviceAdapter } from '../adapters/mock-device.adapter';
import { UsbImportAdapter } from '../adapters/usb-import.adapter';
import { ZktecoK50Adapter } from '../adapters/zkteco-k50.adapter';
import { SUPPORTED_READ_ONLY_COMMANDS } from '../adapters/command-policy';
import type {
  DeviceAdapterConfig,
  MockScenarioInput,
  UsbParseInput,
} from '../interfaces/attendance-device-adapter.interface';
import { PersistentEventQueue } from '../queue/persistent-event-queue';

@Injectable()
export class GatewaySyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GatewaySyncService.name);
  private queue: PersistentEventQueue;
  private readonly mockAdapter = new MockDeviceAdapter();
  private readonly usbAdapter = new UsbImportAdapter();
  private readonly zktecoAdapter: ZktecoK50Adapter;
  private readonly lastPollAt = new Map<string, number>();
  private readonly lastReconcileAt = new Map<string, number>();

  private coreApiBaseUrl: string;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(@Inject(ConfigService) private readonly config: ConfigService<GatewayEnv, true>) {
    const queueDir = this.config.get('GATEWAY_QUEUE_DIR', { infer: true }) || './.gateway-queue';
    const allowReal = Boolean(this.config.get('ALLOW_REAL_DEVICE_ACCESS', { infer: true }));
    this.coreApiBaseUrl = this.config.get('CORE_API_URL', { infer: true }).replace(/\/+$/, '');
    this.queue = new PersistentEventQueue(queueDir);
    this.zktecoAdapter = new ZktecoK50Adapter(allowReal);
  }

  configureCoreApiBaseUrl(url: string): void {
    this.coreApiBaseUrl = url.replace(/\/+$/, '');
  }

  configureQueueDirForRuntime(queueDir: string): void {
    this.queue = new PersistentEventQueue(queueDir);
  }

  getQueueInstance(): PersistentEventQueue {
    return this.queue;
  }

  isRealHardwareAllowedByGatewayEnv(): boolean {
    return Boolean(this.config.get('ALLOW_REAL_DEVICE_ACCESS', { infer: true }));
  }

  onModuleInit(): void {
    const pollingEnabled = Boolean(this.config.get('GATEWAY_POLLING_ENABLED', { infer: true }));
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    if (!pollingEnabled || nodeEnv === 'test') {
      return;
    }

    // Background polling loop evaluates per-device configurable intervals (default 60s)
    this.schedulerTimer = setInterval(() => {
      void this.runScheduledCycle().catch((err) => {
        this.logger.warn(
          { error: err instanceof Error ? err.message : String(err) },
          'Scheduled attendance polling cycle encountered an error',
        );
      });
    }, 15_000);
    this.schedulerTimer.unref();

    // Background retry queue drainer respects exponential backoff timestamps
    this.flushTimer = setInterval(() => {
      void this.flushDueQueueItems().catch((err) => {
        this.logger.warn(
          { error: err instanceof Error ? err.message : String(err) },
          'Queue flush cycle encountered an error',
        );
      });
    }, 5_000);
    this.flushTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private toAdapterConfig(dev: GatewayDeviceRuntimeConfigDto): DeviceAdapterConfig {
    return {
      deviceId: dev.deviceId,
      deviceCode: dev.deviceCode,
      manufacturer: dev.manufacturer,
      model: dev.model,
      connectionMode: dev.connectionMode,
      endpointHost: dev.endpointHost,
      endpointPort: dev.endpointPort,
      commKey: dev.commKey,
      tlsRequired: dev.tlsRequired,
      timezone: dev.timezone,
      pollingIntervalSec: dev.pollingIntervalSec,
      reconciliationWindowMinutes: dev.reconciliationWindowMinutes,
      clockDriftThresholdSec: dev.clockDriftThresholdSec,
      firmwareVersion: dev.firmwareVersion,
      sdkVersion: dev.sdkVersion,
      readOnlyCommandsVerified: dev.readOnlyCommandsVerified,
      isRealHardwareAuthorized: dev.isRealHardwareAuthorized,
      hardwareCompatibilityStatus: dev.hardwareCompatibilityStatus,
      isActive: dev.isActive,
    };
  }

  signIngestRequest(
    deviceCode: string,
    credentialKeyId: string,
    apiKey: string,
    hmacSecret: string,
    payload: IngestAttendanceEventsPayloadDto,
  ): { headers: Record<string, string>; body: string } {
    const body = JSON.stringify(payload);
    const timestamp = String(Date.now());
    const nonce = crypto.randomBytes(16).toString('hex');
    const bodySha = crypto.createHash('sha256').update(body).digest('hex');
    const signature = crypto
      .createHmac('sha256', hmacSecret)
      .update(`${deviceCode}:${timestamp}:${nonce}:${bodySha}`)
      .digest('hex');

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-device-code': deviceCode,
      'x-device-credential-id': credentialKeyId,
      ...(apiKey ? { 'x-device-api-key': apiKey } : {}),
      'x-device-timestamp': timestamp,
      'x-device-nonce': nonce,
      'x-device-signature': signature,
      'x-gateway-token': this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true }),
    };

    if (this.config.get('GATEWAY_TLS_FORWARD_HEADER', { infer: true })) {
      headers['x-forwarded-proto'] = 'https';
    }
    return { headers, body };
  }

  async runPrecheck(dev: GatewayDeviceRuntimeConfigDto): Promise<DevicePrecheckReportDto> {
    const adapterCfg = this.toAdapterConfig(dev);
    const compat = await this.zktecoAdapter.verifyCompatibility(adapterCfg);
    const auth = await this.zktecoAdapter.verifyAuthorization(adapterCfg);
    return {
      deviceId: dev.deviceId,
      deviceCode: dev.deviceCode,
      manufacturer: dev.manufacturer,
      model: dev.model,
      firmwareCompatible: compat.firmwareCompatible,
      sdkCompatible: compat.sdkCompatible,
      networkAuthorized: auth.networkAuthorized,
      readOnlyCommandsVerified: auth.readOnlyCommandsVerified,
      physicalAuthorizationGranted: auth.physicalAuthorizationGranted,
      allowedCommands: [...SUPPORTED_READ_ONLY_COMMANDS],
      blockedReason:
        !compat.compatible && compat.issues.length > 0
          ? compat.issues.join(' ')
          : auth.blockedReason,
      hardwareCompatibilityStatus:
        compat.compatible && auth.networkAuthorized && auth.readOnlyCommandsVerified
          ? dev.hardwareCompatibilityStatus === 'PHYSICAL_VERIFIED'
            ? 'PHYSICAL_VERIFIED'
            : 'PRECHECK_PASSED'
          : dev.hardwareCompatibilityStatus,
      checkedAtUtc: new Date().toISOString(),
    };
  }

  async syncDevice(
    dev: GatewayDeviceRuntimeConfigDto,
    options: {
      triggerType: DeviceSyncTriggerDto;
      mockScenario?: MockScenarioInput;
    },
  ): Promise<{
    queued: boolean;
    queueId: string;
    blocked: boolean;
    blockedReason: string | null;
    ingestResult: IngestAttendanceEventsResultDto | null;
    queueStats: GatewayQueueSummaryDto;
  }> {
    const adapterCfg = this.toAdapterConfig(dev);

    // Select adapter strictly respecting hardware safety
    const useMock = dev.connectionMode === 'MOCK' || Boolean(options.mockScenario);
    const adapter =
      dev.connectionMode === 'TCP_IP' && !options.mockScenario
        ? this.zktecoAdapter
        : dev.connectionMode === 'USB_IMPORT' && !options.mockScenario
          ? this.usbAdapter
          : this.mockAdapter;

    if (adapter === this.zktecoAdapter) {
      const precheck = await this.runPrecheck(dev);
      if (
        !precheck.firmwareCompatible ||
        !precheck.sdkCompatible ||
        !precheck.physicalAuthorizationGranted
      ) {
        return {
          queued: false,
          queueId: '',
          blocked: true,
          blockedReason:
            precheck.blockedReason ??
            'Physical hardware access requires precheck and authorization.',
          ingestResult: null,
          queueStats: await this.getQueueSummary(),
        };
      }
    }

    const cursorFrom = dev.lastSyncCursorUtc ? new Date(dev.lastSyncCursorUtc) : null;
    const now = new Date();
    const pullResult =
      options.triggerType === 'RECONCILIATION'
        ? await adapter.reconcileDelayedEvents(
            adapterCfg,
            new Date(now.getTime() - dev.reconciliationWindowMinutes * 60_000),
            now,
            options.mockScenario,
          )
        : await adapter.pullIncrementalEvents(adapterCfg, cursorFrom, options.mockScenario);

    const queueStatsBefore = await this.getQueueSummary();
    const payload: IngestAttendanceEventsPayloadDto = {
      deviceCode: dev.deviceCode,
      batchId: `GW-${crypto.randomUUID().slice(0, 18)}`,
      adapterType: useMock ? 'MOCK' : pullResult.adapterType,
      triggerType: options.triggerType,
      deviceClockUtc: pullResult.deviceClockUtc,
      cursorFromUtc: pullResult.cursorFromUtc,
      cursorToUtc: pullResult.cursorToUtc,
      queuePendingCount: queueStatsBefore.pendingCount,
      runDailyReconcile: true,
      events: pullResult.events,
    };

    const entry = await this.queue.enqueue(payload, now);
    const flushed = await this.deliverEntryWithDeviceSecret(entry.queueId, entry.payload, dev);

    return {
      queued: !flushed.delivered,
      queueId: entry.queueId,
      blocked: false,
      blockedReason: flushed.delivered ? null : flushed.error,
      ingestResult: flushed.ingestResult,
      queueStats: await this.getQueueSummary(),
    };
  }

  async parseAndIngestUsb(
    dev: GatewayDeviceRuntimeConfigDto,
    usbInput: UsbParseInput,
    runDailyReconcile = true,
  ): Promise<{
    parsedCount: number;
    queued: boolean;
    queueId: string;
    error: string | null;
    ingestResult: IngestAttendanceEventsResultDto | null;
    queueStats: GatewayQueueSummaryDto;
  }> {
    const adapterCfg = this.toAdapterConfig(dev);
    const parsed = this.usbAdapter.parseUsbExport(adapterCfg, usbInput);
    const queueStatsBefore = await this.getQueueSummary();

    const payload: IngestAttendanceEventsPayloadDto = {
      deviceCode: dev.deviceCode,
      batchId: `USB-${crypto.randomUUID().slice(0, 18)}`,
      adapterType: 'USB_IMPORT',
      triggerType: 'USB_UPLOAD',
      deviceClockUtc: parsed.deviceClockUtc,
      cursorFromUtc: null,
      cursorToUtc: parsed.cursorToUtc,
      queuePendingCount: queueStatsBefore.pendingCount,
      runDailyReconcile,
      events: parsed.events,
    };

    const entry = await this.queue.enqueue(payload);
    const delivered = await this.deliverEntryWithDeviceSecret(entry.queueId, entry.payload, dev);

    return {
      parsedCount: parsed.events.length,
      queued: !delivered.delivered,
      queueId: entry.queueId,
      error: delivered.error,
      ingestResult: delivered.ingestResult,
      queueStats: await this.getQueueSummary(),
    };
  }

  async simulateOfflineEnqueue(
    payload: IngestAttendanceEventsPayloadDto,
  ): Promise<{ queueId: string; queueStats: GatewayQueueSummaryDto }> {
    const entry = await this.queue.enqueue(payload);
    return {
      queueId: entry.queueId,
      queueStats: await this.getQueueSummary(),
    };
  }

  async getQueueSummary(): Promise<GatewayQueueSummaryDto> {
    const stats = await this.queue.getStats();
    return {
      reachable: true,
      pendingCount: stats.pendingCount,
      deadLetterCount: stats.deadLetterCount,
      hardwareProbeMode: this.isRealHardwareAllowedByGatewayEnv()
        ? 'AUTHORIZED_READ_ONLY'
        : 'GUARDED_MOCK_AND_USB_ONLY',
      items: stats.items,
    };
  }

  async fetchRuntimeDeviceConfigs(): Promise<GatewayDeviceRuntimeConfigDto[]> {
    const token = this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true });
    const res = await fetch(`${this.coreApiBaseUrl}/integrations/attendance/gateway-config`, {
      headers: {
        'x-gateway-token': token,
        ...(this.config.get('GATEWAY_TLS_FORWARD_HEADER', { infer: true })
          ? { 'x-forwarded-proto': 'https' }
          : {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch gateway device configs (HTTP ${res.status})`);
    }
    const body = (await res.json()) as { data?: GatewayDeviceRuntimeConfigDto[] };
    return Array.isArray(body.data) ? body.data : [];
  }

  async flushDueQueueItems(
    includeDeadLetters = false,
    deviceConfigsOverride?: GatewayDeviceRuntimeConfigDto[],
  ): Promise<{
    requeuedCount: number;
    flushedCount: number;
    failedCount: number;
    results: IngestAttendanceEventsResultDto[];
    queueStats: GatewayQueueSummaryDto;
  }> {
    if (this.flushing) {
      return {
        requeuedCount: 0,
        flushedCount: 0,
        failedCount: 0,
        results: [],
        queueStats: await this.getQueueSummary(),
      };
    }

    this.flushing = true;
    try {
      const requeuedCount = includeDeadLetters ? await this.queue.requeueAll(new Date(), true) : 0;
      const due = await this.queue.getDueItems(new Date());
      if (due.length === 0) {
        return {
          requeuedCount,
          flushedCount: 0,
          failedCount: 0,
          results: [],
          queueStats: await this.getQueueSummary(),
        };
      }

      const configs =
        deviceConfigsOverride ?? (await this.fetchRuntimeDeviceConfigs().catch(() => []));
      const configByCode = new Map(configs.map((c) => [c.deviceCode, c]));

      let flushedCount = 0;
      let failedCount = 0;
      const results: IngestAttendanceEventsResultDto[] = [];

      for (const item of due) {
        const cfg = configByCode.get(item.deviceCode);
        if (!cfg) {
          await this.queue.markRetryFailed(
            item.queueId,
            `Device runtime credentials unavailable for ${item.deviceCode}`,
          );
          failedCount += 1;
          continue;
        }
        const delivered = await this.deliverEntryWithDeviceSecret(item.queueId, item.payload, cfg);
        if (delivered.delivered && delivered.ingestResult) {
          flushedCount += 1;
          results.push(delivered.ingestResult);
        } else {
          failedCount += 1;
        }
      }

      return {
        requeuedCount,
        flushedCount,
        failedCount,
        results,
        queueStats: await this.getQueueSummary(),
      };
    } finally {
      this.flushing = false;
    }
  }

  private async deliverEntryWithDeviceSecret(
    queueId: string,
    payload: IngestAttendanceEventsPayloadDto,
    dev: GatewayDeviceRuntimeConfigDto,
  ): Promise<{
    delivered: boolean;
    error: string | null;
    ingestResult: IngestAttendanceEventsResultDto | null;
  }> {
    try {
      const signed = this.signIngestRequest(
        dev.deviceCode,
        dev.credentialKeyId,
        dev.apiKey,
        dev.hmacSecret,
        {
          ...payload,
          queuePendingCount: (await this.queue.getStats()).pendingCount,
        },
      );
      const res = await fetch(`${this.coreApiBaseUrl}/integrations/attendance/events`, {
        method: 'POST',
        headers: signed.headers,
        body: signed.body,
      });

      if (!res.ok) {
        const txt = await res.text().catch(() => `HTTP ${res.status}`);
        await this.queue.markRetryFailed(queueId, `Ingest rejected (${res.status}): ${txt}`);
        return { delivered: false, error: `Ingest HTTP ${res.status}`, ingestResult: null };
      }

      const parsed = (await res.json()) as { data?: IngestAttendanceEventsResultDto };
      await this.queue.markAckedAndRemove(queueId);
      return {
        delivered: true,
        error: null,
        ingestResult: parsed.data ?? null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error sending events to Core API';
      await this.queue.markRetryFailed(queueId, msg);
      return { delivered: false, error: msg, ingestResult: null };
    }
  }

  private async runScheduledCycle(): Promise<void> {
    const configs = await this.fetchRuntimeDeviceConfigs();
    const nowMs = Date.now();
    const defaultPollSec = Number(
      this.config.get('GATEWAY_DEFAULT_POLL_INTERVAL_SEC', { infer: true }) || 60,
    );
    const defaultReconcileSec = Number(
      this.config.get('GATEWAY_RECONCILIATION_INTERVAL_SEC', { infer: true }) || 900,
    );

    for (const dev of configs) {
      if (!dev.isActive || dev.connectionMode === 'USB_IMPORT') continue;
      if (
        dev.connectionMode === 'TCP_IP' &&
        (!dev.isRealHardwareAuthorized || !this.isRealHardwareAllowedByGatewayEnv())
      ) {
        continue;
      }

      const pollSec = Math.max(10, dev.pollingIntervalSec || defaultPollSec);
      const lastPoll = this.lastPollAt.get(dev.deviceCode) ?? 0;
      if (nowMs - lastPoll >= pollSec * 1000) {
        this.lastPollAt.set(dev.deviceCode, nowMs);
        await this.syncDevice(dev, { triggerType: 'SCHEDULED_POLL' });
      }

      const reconSec = Math.max(60, dev.reconciliationIntervalSec || defaultReconcileSec);
      const lastRecon = this.lastReconcileAt.get(dev.deviceCode) ?? 0;
      if (nowMs - lastRecon >= reconSec * 1000) {
        this.lastReconcileAt.set(dev.deviceCode, nowMs);
        await this.syncDevice(dev, { triggerType: 'RECONCILIATION' });
      }
    }
  }
}

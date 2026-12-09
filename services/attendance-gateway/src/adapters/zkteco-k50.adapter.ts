import crypto from 'node:crypto';
import type {
  AttendanceDeviceAdapter,
  AuthorizationVerificationResult,
  DeviceAdapterConfig,
  DeviceHealthProbeResult,
  DevicePullResult,
  FirmwareCompatibilityResult,
} from '../interfaces/attendance-device-adapter.interface';
import {
  assertReadOnlyCommandAllowed,
  DeviceSafetyViolationError,
  isSupportedK50Firmware,
  isSupportedK50Sdk,
  SUPPORTED_READ_ONLY_COMMANDS,
  validatePrivateDeviceNetwork,
} from './command-policy';

export interface ZktecoDeviceTransport {
  connect(host: string, port: number, commKey: string): Promise<void>;
  disconnect(): Promise<void>;
  getDeviceTime(): Promise<Date>;
  getAttendanceLogs(
    fromUtc: Date | null,
    toUtc: Date,
  ): Promise<
    Array<{
      deviceUserId: string;
      deviceUserNameRaw?: string;
      punchTimeUtc: Date;
      rawDeviceTimestamp: string;
      verifyMode: 'FINGERPRINT' | 'CARD' | 'PIN';
      inOutState: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_OUT' | 'BREAK_IN' | 'AUTO';
    }>
  >;
}

class GuardedPhysicalZktecoTransport implements ZktecoDeviceTransport {
  async connect(): Promise<void> {
    throw new DeviceSafetyViolationError(
      'PHYSICAL_TRANSPORT_NOT_ATTACHED',
      'Physical ZKTeco TCP/4370 socket connection requires authorized hardware verification session on management VLAN.',
    );
  }
  async disconnect(): Promise<void> {
    return;
  }
  async getDeviceTime(): Promise<Date> {
    throw new DeviceSafetyViolationError(
      'PHYSICAL_TRANSPORT_NOT_ATTACHED',
      'Physical device time query requires active authorized transport.',
    );
  }
  async getAttendanceLogs(): Promise<never> {
    throw new DeviceSafetyViolationError(
      'PHYSICAL_TRANSPORT_NOT_ATTACHED',
      'Physical device log pull requires active authorized transport.',
    );
  }
}

export class ZktecoK50Adapter implements AttendanceDeviceAdapter {
  readonly mode = 'TCP_IP' as const;

  constructor(
    private readonly allowRealDeviceAccess: boolean,
    private readonly transport: ZktecoDeviceTransport = new GuardedPhysicalZktecoTransport(),
  ) {}

  assertCommandPermitted(command: string): void {
    assertReadOnlyCommandAllowed(command);
  }

  async verifyCompatibility(config: DeviceAdapterConfig): Promise<FirmwareCompatibilityResult> {
    const issues: string[] = [];
    if (config.manufacturer !== 'ZKTeco' || config.model !== 'ZKTECO_K50') {
      issues.push('Only ZKTeco K50 terminals are validated for this adapter.');
    }
    const firmwareCompatible = isSupportedK50Firmware(config.firmwareVersion);
    if (!firmwareCompatible) {
      issues.push('ZKTeco K50 firmware version is unverified or incompatible.');
    }
    const sdkCompatible = isSupportedK50Sdk(config.sdkVersion);
    if (!sdkCompatible) {
      issues.push('SDK / protocol profile must match verified read-only K50 profiles.');
    }
    if (!config.readOnlyCommandsVerified) {
      issues.push('Read-only attendance command policy has not been verified.');
    }

    return {
      compatible: firmwareCompatible && sdkCompatible && issues.length === 0,
      firmwareCompatible,
      sdkCompatible,
      allowedCommands: [...SUPPORTED_READ_ONLY_COMMANDS],
      issues,
    };
  }

  async verifyAuthorization(config: DeviceAdapterConfig): Promise<AuthorizationVerificationResult> {
    const network = validatePrivateDeviceNetwork(
      config.endpointHost,
      config.endpointPort,
      Boolean(config.commKey && config.commKey.trim().length > 0),
    );
    const readOnlyCommandsVerified = config.readOnlyCommandsVerified;
    const physicalAuthorizationGranted =
      config.isRealHardwareAuthorized && this.allowRealDeviceAccess;

    let blockedReason: string | null = null;
    if (!network.ok) {
      blockedReason = network.reason;
    } else if (!readOnlyCommandsVerified) {
      blockedReason = 'Read-only command allowlist must be verified prior to connecting.';
    } else if (!config.isRealHardwareAuthorized) {
      blockedReason =
        'Explicit physical hardware test authorization is required on the device record.';
    } else if (!this.allowRealDeviceAccess) {
      blockedReason =
        'ALLOW_REAL_DEVICE_ACCESS=false on gateway: physical ZKTeco TCP access is blocked by safety gate.';
    }

    return {
      authorized: blockedReason === null,
      networkAuthorized: network.ok,
      readOnlyCommandsVerified,
      physicalAuthorizationGranted,
      blockedReason,
    };
  }

  private async runWithSafetyGate<T>(
    config: DeviceAdapterConfig,
    command: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    assertReadOnlyCommandAllowed(command);

    const compat = await this.verifyCompatibility(config);
    if (!compat.compatible) {
      throw new DeviceSafetyViolationError(
        'HARDWARE_COMPATIBILITY_REQUIRED',
        compat.issues.join(' '),
      );
    }

    const auth = await this.verifyAuthorization(config);
    if (!auth.authorized) {
      throw new DeviceSafetyViolationError(
        'HARDWARE_AUTH_REQUIRED',
        auth.blockedReason ?? 'Real device connection is not authorized.',
      );
    }

    return operation();
  }

  async checkHealth(config: DeviceAdapterConfig): Promise<DeviceHealthProbeResult> {
    const compat = await this.verifyCompatibility(config);
    const auth = await this.verifyAuthorization(config);
    if (!compat.compatible || !auth.authorized) {
      return {
        healthStatus: 'STANDBY',
        reachable: false,
        deviceClockUtc: null,
        clockDriftSec: 0,
        detail: auth.blockedReason ?? compat.issues.join(' ') ?? 'Pending hardware verification.',
      };
    }

    return this.runWithSafetyGate(config, 'GET_DEVICE_TIME', async () => {
      await this.transport.connect(config.endpointHost!, config.endpointPort!, config.commKey!);
      try {
        const deviceTime = await this.transport.getDeviceTime();
        const driftSec = Math.round((deviceTime.getTime() - Date.now()) / 1000);
        return {
          healthStatus: Math.abs(driftSec) > config.clockDriftThresholdSec ? 'DEGRADED' : 'ONLINE',
          reachable: true,
          deviceClockUtc: deviceTime.toISOString(),
          clockDriftSec: driftSec,
          detail: 'Authorized K50 read-only health check succeeded.',
        };
      } finally {
        await this.transport.disconnect();
      }
    });
  }

  async pullIncrementalEvents(
    config: DeviceAdapterConfig,
    cursorFromUtc: Date | null,
  ): Promise<DevicePullResult> {
    return this.pullWindow(config, cursorFromUtc, new Date(), false);
  }

  async reconcileDelayedEvents(
    config: DeviceAdapterConfig,
    windowFromUtc: Date,
    windowToUtc: Date,
  ): Promise<DevicePullResult> {
    return this.pullWindow(config, windowFromUtc, windowToUtc, true);
  }

  private async pullWindow(
    config: DeviceAdapterConfig,
    fromUtc: Date | null,
    toUtc: Date,
    isDelayedRecord: boolean,
  ): Promise<DevicePullResult> {
    return this.runWithSafetyGate(config, 'GET_ATTENDANCE_LOGS', async () => {
      await this.transport.connect(config.endpointHost!, config.endpointPort!, config.commKey!);
      try {
        const deviceClock = await this.transport.getDeviceTime();
        const driftSec = Math.round((deviceClock.getTime() - Date.now()) / 1000);
        const rows = await this.transport.getAttendanceLogs(fromUtc, toUtc);
        return {
          adapterType: 'TCP_IP',
          deviceCode: config.deviceCode,
          cursorFromUtc: fromUtc ? fromUtc.toISOString() : null,
          cursorToUtc: toUtc.toISOString(),
          deviceClockUtc: deviceClock.toISOString(),
          clockDriftSec: driftSec,
          events: rows.map((row) => ({
            externalEventId: crypto
              .createHash('sha256')
              .update(
                `${config.deviceCode}::${row.deviceUserId}::${row.punchTimeUtc.toISOString()}::${row.inOutState}`,
              )
              .digest('hex')
              .slice(0, 48),
            deviceUserId: row.deviceUserId,
            deviceUserNameRaw: row.deviceUserNameRaw ?? null,
            punchTimeUtc: row.punchTimeUtc.toISOString(),
            rawDeviceTimestamp: row.rawDeviceTimestamp,
            verifyMode: row.verifyMode,
            inOutState: row.inOutState,
            isDelayedRecord,
          })),
        };
      } finally {
        await this.transport.disconnect();
      }
    });
  }
}

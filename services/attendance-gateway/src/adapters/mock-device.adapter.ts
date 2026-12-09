import crypto from 'node:crypto';
import type {
  AdapterPunchRecord,
  AttendanceDeviceAdapter,
  AuthorizationVerificationResult,
  DeviceAdapterConfig,
  DeviceHealthProbeResult,
  DevicePullResult,
  FirmwareCompatibilityResult,
  MockScenarioInput,
} from '../interfaces/attendance-device-adapter.interface';
import { parseDeviceLocalTimeToUtc, SUPPORTED_READ_ONLY_COMMANDS } from './command-policy';

export class MockDeviceAdapter implements AttendanceDeviceAdapter {
  readonly mode = 'MOCK' as const;

  async verifyCompatibility(): Promise<FirmwareCompatibilityResult> {
    return {
      compatible: true,
      firmwareCompatible: true,
      sdkCompatible: true,
      allowedCommands: [...SUPPORTED_READ_ONLY_COMMANDS],
      issues: [],
    };
  }

  async verifyAuthorization(): Promise<AuthorizationVerificationResult> {
    return {
      authorized: true,
      networkAuthorized: true,
      readOnlyCommandsVerified: true,
      physicalAuthorizationGranted: false,
      blockedReason: null,
    };
  }

  async checkHealth(
    config: DeviceAdapterConfig,
    scenario?: MockScenarioInput,
  ): Promise<DeviceHealthProbeResult> {
    if (!config.isActive || scenario?.simulateOffline) {
      return {
        healthStatus: 'OFFLINE',
        reachable: false,
        deviceClockUtc: null,
        clockDriftSec: 0,
        detail: scenario?.simulateOffline
          ? 'Simulated ZKTeco K50 offline fault.'
          : 'Device inactive.',
      };
    }

    const drift = scenario?.simulatedClockDriftSec ?? 0;
    const deviceClock = new Date(Date.now() + drift * 1000);
    return {
      healthStatus: Math.abs(drift) > config.clockDriftThresholdSec ? 'DEGRADED' : 'ONLINE',
      reachable: true,
      deviceClockUtc: deviceClock.toISOString(),
      clockDriftSec: drift,
      detail: 'Mock ZKTeco K50 simulator healthy (zero physical hardware traffic).',
    };
  }

  async pullIncrementalEvents(
    config: DeviceAdapterConfig,
    cursorFromUtc: Date | null,
    scenario?: MockScenarioInput,
  ): Promise<DevicePullResult> {
    if (scenario?.simulateOffline) {
      throw new Error(`Simulated device network outage for ${config.deviceCode}`);
    }

    const now = new Date();
    const drift = scenario?.simulatedClockDriftSec ?? 0;
    const deviceClock = new Date(now.getTime() + drift * 1000);

    const events = this.buildScenarioEvents(config, now, scenario, false);
    return {
      adapterType: 'MOCK',
      deviceCode: config.deviceCode,
      cursorFromUtc: cursorFromUtc ? cursorFromUtc.toISOString() : null,
      cursorToUtc: now.toISOString(),
      deviceClockUtc: deviceClock.toISOString(),
      clockDriftSec: drift,
      events,
    };
  }

  async reconcileDelayedEvents(
    config: DeviceAdapterConfig,
    windowFromUtc: Date,
    windowToUtc: Date,
    scenario?: MockScenarioInput,
  ): Promise<DevicePullResult> {
    if (scenario?.simulateOffline) {
      throw new Error(`Simulated reconciliation outage for ${config.deviceCode}`);
    }

    const drift = scenario?.simulatedClockDriftSec ?? 0;
    const deviceClock = new Date(windowToUtc.getTime() + drift * 1000);
    const events = this.buildScenarioEvents(config, windowToUtc, scenario, true);

    return {
      adapterType: 'MOCK',
      deviceCode: config.deviceCode,
      cursorFromUtc: windowFromUtc.toISOString(),
      cursorToUtc: windowToUtc.toISOString(),
      deviceClockUtc: deviceClock.toISOString(),
      clockDriftSec: drift,
      events,
    };
  }

  private buildScenarioEvents(
    config: DeviceAdapterConfig,
    anchorUtc: Date,
    scenario?: MockScenarioInput,
    defaultDelayed = false,
  ): AdapterPunchRecord[] {
    if (scenario?.punches && scenario.punches.length > 0) {
      return scenario.punches.map((p) => {
        const utcDate = parseDeviceLocalTimeToUtc(p.punchTimeLocal, config.timezone);
        const inOutState = p.inOutState ?? 'AUTO';
        return {
          externalEventId: crypto
            .createHash('sha256')
            .update(
              `${config.deviceCode}::${p.deviceUserId}::${utcDate.toISOString()}::${inOutState}`,
            )
            .digest('hex')
            .slice(0, 48),
          deviceUserId: p.deviceUserId,
          deviceUserNameRaw: p.deviceUserNameRaw ?? null,
          punchTimeUtc: utcDate.toISOString(),
          rawDeviceTimestamp: p.punchTimeLocal,
          verifyMode: p.verifyMode ?? 'FINGERPRINT',
          inOutState,
          isDelayedRecord: p.isDelayedRecord ?? defaultDelayed,
        };
      });
    }

    // Empty deterministic pull when no synthetic scenario punches are injected
    return [];
  }
}

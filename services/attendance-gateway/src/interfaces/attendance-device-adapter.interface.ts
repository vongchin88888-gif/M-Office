import type {
  AttendanceInOutStateDto,
  AttendanceVerifyModeDto,
  DeviceConnectionModeDto,
  DeviceHealthStatusDto,
  HardwareCompatibilityStatusDto,
  SupportedReadOnlyDeviceCommand,
} from '@moffice/types';

export interface DeviceAdapterConfig {
  deviceId: string;
  deviceCode: string;
  manufacturer: string;
  model: 'ZKTECO_K50';
  connectionMode: DeviceConnectionModeDto;
  endpointHost: string | null;
  endpointPort: number | null;
  commKey: string | null;
  tlsRequired: boolean;
  timezone: string;
  pollingIntervalSec: number;
  reconciliationWindowMinutes: number;
  clockDriftThresholdSec: number;
  firmwareVersion: string | null;
  sdkVersion: string | null;
  readOnlyCommandsVerified: boolean;
  isRealHardwareAuthorized: boolean;
  hardwareCompatibilityStatus: HardwareCompatibilityStatusDto;
  isActive: boolean;
}

export interface FirmwareCompatibilityResult {
  compatible: boolean;
  firmwareCompatible: boolean;
  sdkCompatible: boolean;
  allowedCommands: SupportedReadOnlyDeviceCommand[];
  issues: string[];
}

export interface AuthorizationVerificationResult {
  authorized: boolean;
  networkAuthorized: boolean;
  readOnlyCommandsVerified: boolean;
  physicalAuthorizationGranted: boolean;
  blockedReason: string | null;
}

export interface DeviceHealthProbeResult {
  healthStatus: DeviceHealthStatusDto;
  reachable: boolean;
  deviceClockUtc: string | null;
  clockDriftSec: number;
  detail: string;
}

export interface AdapterPunchRecord {
  externalEventId: string;
  deviceUserId: string;
  deviceUserNameRaw?: string | null;
  punchTimeUtc: string;
  rawDeviceTimestamp: string;
  verifyMode: AttendanceVerifyModeDto;
  inOutState: AttendanceInOutStateDto;
  isDelayedRecord: boolean;
}

export interface DevicePullResult {
  adapterType: DeviceConnectionModeDto;
  deviceCode: string;
  cursorFromUtc: string | null;
  cursorToUtc: string;
  deviceClockUtc: string | null;
  clockDriftSec: number;
  events: AdapterPunchRecord[];
}

export interface MockScenarioInput {
  punches?: Array<{
    deviceUserId: string;
    deviceUserNameRaw?: string;
    punchTimeLocal: string;
    verifyMode?: AttendanceVerifyModeDto;
    inOutState?: AttendanceInOutStateDto;
    isDelayedRecord?: boolean;
  }>;
  simulatedClockDriftSec?: number;
  simulateOffline?: boolean;
}

export interface UsbParseInput {
  fileName: string;
  fileFormat: 'DAT' | 'CSV' | 'JSON';
  content: string;
  deviceClockUtc?: string | null;
}

export interface AttendanceDeviceAdapter {
  readonly mode: DeviceConnectionModeDto;
  verifyCompatibility(config: DeviceAdapterConfig): Promise<FirmwareCompatibilityResult>;
  verifyAuthorization(config: DeviceAdapterConfig): Promise<AuthorizationVerificationResult>;
  checkHealth(config: DeviceAdapterConfig): Promise<DeviceHealthProbeResult>;
  pullIncrementalEvents(
    config: DeviceAdapterConfig,
    cursorFromUtc: Date | null,
    scenario?: MockScenarioInput,
  ): Promise<DevicePullResult>;
  reconcileDelayedEvents(
    config: DeviceAdapterConfig,
    windowFromUtc: Date,
    windowToUtc: Date,
    scenario?: MockScenarioInput,
  ): Promise<DevicePullResult>;
}

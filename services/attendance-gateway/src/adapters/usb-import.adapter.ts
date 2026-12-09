import crypto from 'node:crypto';
import type { AttendanceInOutStateDto, AttendanceVerifyModeDto } from '@moffice/types';
import { hasForbiddenBiometricOrMutationFields } from '@moffice/validation';
import type {
  AdapterPunchRecord,
  AttendanceDeviceAdapter,
  AuthorizationVerificationResult,
  DeviceAdapterConfig,
  DeviceHealthProbeResult,
  DevicePullResult,
  FirmwareCompatibilityResult,
  UsbParseInput,
} from '../interfaces/attendance-device-adapter.interface';
import {
  DeviceSafetyViolationError,
  parseDeviceLocalTimeToUtc,
  SUPPORTED_READ_ONLY_COMMANDS,
} from './command-policy';

function mapZktecoInOutState(raw: string | undefined): AttendanceInOutStateDto {
  const val = (raw ?? '').trim().toUpperCase();
  if (val === '0' || val === 'CHECK_IN' || val === 'IN') return 'CHECK_IN';
  if (val === '1' || val === 'CHECK_OUT' || val === 'OUT') return 'CHECK_OUT';
  if (val === '2' || val === 'BREAK_OUT') return 'BREAK_OUT';
  if (val === '3' || val === 'BREAK_IN') return 'BREAK_IN';
  return 'AUTO';
}

function mapZktecoVerifyMode(raw: string | undefined): AttendanceVerifyModeDto {
  const val = (raw ?? '').trim().toUpperCase();
  if (val === '1' || val === '15' || val === 'FP' || val === 'FINGERPRINT') return 'FINGERPRINT';
  if (val === '4' || val === 'CARD' || val === 'RFID') return 'CARD';
  if (val === '0' || val === '3' || val === 'PIN' || val === 'PWD') return 'PIN';
  if (val === 'MANUAL') return 'MANUAL';
  return 'FINGERPRINT';
}

export class UsbImportAdapter implements AttendanceDeviceAdapter {
  readonly mode = 'USB_IMPORT' as const;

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

  async checkHealth(config: DeviceAdapterConfig): Promise<DeviceHealthProbeResult> {
    return {
      healthStatus: config.isActive ? 'STANDBY' : 'OFFLINE',
      reachable: false,
      deviceClockUtc: null,
      clockDriftSec: 0,
      detail: 'USB offline import mode active (read-only attlog parser).',
    };
  }

  async pullIncrementalEvents(
    config: DeviceAdapterConfig,
    cursorFromUtc: Date | null,
  ): Promise<DevicePullResult> {
    return {
      adapterType: 'USB_IMPORT',
      deviceCode: config.deviceCode,
      cursorFromUtc: cursorFromUtc ? cursorFromUtc.toISOString() : null,
      cursorToUtc: new Date().toISOString(),
      deviceClockUtc: null,
      clockDriftSec: 0,
      events: [],
    };
  }

  async reconcileDelayedEvents(
    config: DeviceAdapterConfig,
    windowFromUtc: Date,
    windowToUtc: Date,
  ): Promise<DevicePullResult> {
    return {
      adapterType: 'USB_IMPORT',
      deviceCode: config.deviceCode,
      cursorFromUtc: windowFromUtc.toISOString(),
      cursorToUtc: windowToUtc.toISOString(),
      deviceClockUtc: null,
      clockDriftSec: 0,
      events: [],
    };
  }

  parseUsbExport(config: DeviceAdapterConfig, input: UsbParseInput): DevicePullResult {
    const records: AdapterPunchRecord[] = [];
    const seenKeys = new Set<string>();
    const content = input.content.trim();
    if (!content) {
      throw new Error('USB export content is empty.');
    }

    const pushEvent = (params: {
      deviceUserId: string;
      deviceUserNameRaw?: string | null;
      rawTimestamp: string;
      verifyMode?: string;
      inOutState?: string;
    }) => {
      const pin = params.deviceUserId.trim();
      if (!pin) return;
      const utcDate = parseDeviceLocalTimeToUtc(params.rawTimestamp, config.timezone);
      const inOutState = mapZktecoInOutState(params.inOutState);
      const verifyMode = mapZktecoVerifyMode(params.verifyMode);
      const externalEventId = crypto
        .createHash('sha256')
        .update(`${config.deviceCode}::${pin}::${utcDate.toISOString()}::${inOutState}`)
        .digest('hex')
        .slice(0, 48);

      if (seenKeys.has(externalEventId)) return;
      seenKeys.add(externalEventId);

      records.push({
        externalEventId,
        deviceUserId: pin,
        deviceUserNameRaw: params.deviceUserNameRaw ?? null,
        punchTimeUtc: utcDate.toISOString(),
        rawDeviceTimestamp: params.rawTimestamp.trim(),
        verifyMode,
        inOutState,
        isDelayedRecord: true,
      });
    };

    if (input.fileFormat === 'JSON') {
      const parsed = JSON.parse(content) as unknown;
      const forbiddenField = hasForbiddenBiometricOrMutationFields(parsed);
      if (forbiddenField) {
        throw new DeviceSafetyViolationError(
          'DEVICE_FORBIDDEN_COMMAND',
          `Prohibited biometric template or device mutation field detected: ${forbiddenField}`,
        );
      }
      const list = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' &&
            parsed &&
            Array.isArray((parsed as { records?: unknown[] }).records)
          ? (parsed as { records: unknown[] }).records
          : [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const hit = hasForbiddenBiometricOrMutationFields(item);
        if (hit) {
          throw new DeviceSafetyViolationError(
            'DEVICE_FORBIDDEN_COMMAND',
            `Prohibited biometric template or device mutation field detected: ${hit}`,
          );
        }
        const row = item as Record<string, unknown>;
        const pin = String(row.deviceUserId ?? row.biometricPin ?? row.pin ?? '').trim();
        const ts = String(row.punchTime ?? row.timestamp ?? row.rawDeviceTimestamp ?? '').trim();
        if (!pin || !ts) continue;
        pushEvent({
          deviceUserId: pin,
          deviceUserNameRaw:
            typeof row.deviceUserNameRaw === 'string' ? row.deviceUserNameRaw : null,
          rawTimestamp: ts,
          verifyMode: typeof row.verifyMode === 'string' ? row.verifyMode : undefined,
          inOutState: typeof row.inOutState === 'string' ? row.inOutState : undefined,
        });
      }
    } else {
      const lines = content
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        const forbiddenLower = line.toLowerCase();
        if (
          forbiddenLower.includes('fingerprinttemplate') ||
          forbiddenLower.includes('templatedata')
        ) {
          throw new DeviceSafetyViolationError(
            'DEVICE_FORBIDDEN_COMMAND',
            'Prohibited fingerprint template data detected in USB export.',
          );
        }

        // Support both tab-separated ZKTeco attlog.dat and comma-separated CSV
        const cols =
          input.fileFormat === 'DAT' || line.includes('\t')
            ? line.split('\t').map((c) => c.trim())
            : line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));

        if (
          i === 0 &&
          (cols[0]?.toLowerCase() === 'pin' || cols[0]?.toLowerCase() === 'deviceuserid')
        ) {
          continue;
        }
        if (cols.length < 2) continue;

        const firstCol = cols[0] ?? '';
        const secondCol = cols[1] ?? '';
        if (!firstCol || !secondCol) continue;

        if (input.fileFormat === 'DAT') {
          // Standard ZKTeco K50 attlog.dat: PIN \t YYYY-MM-DD HH:mm:ss \t DeviceNo \t InOutState \t VerifyMode \t WorkCode
          pushEvent({
            deviceUserId: firstCol,
            rawTimestamp: secondCol,
            inOutState: cols[3] ?? '0',
            verifyMode: cols[4] ?? '1',
          });
        } else {
          // CSV: deviceUserId,punchTime,inOutState,verifyMode,deviceUserNameRaw
          pushEvent({
            deviceUserId: firstCol,
            rawTimestamp: secondCol,
            inOutState: cols[2] ?? 'AUTO',
            verifyMode: cols[3] ?? 'FINGERPRINT',
            deviceUserNameRaw: cols[4] ?? null,
          });
        }
      }
    }

    const now = new Date();
    const deviceClock = input.deviceClockUtc ? new Date(input.deviceClockUtc) : null;
    const clockDriftSec =
      deviceClock && !Number.isNaN(deviceClock.getTime())
        ? Math.round((deviceClock.getTime() - now.getTime()) / 1000)
        : 0;

    return {
      adapterType: 'USB_IMPORT',
      deviceCode: config.deviceCode,
      cursorFromUtc: null,
      cursorToUtc: now.toISOString(),
      deviceClockUtc: deviceClock ? deviceClock.toISOString() : null,
      clockDriftSec,
      events: records,
    };
  }
}

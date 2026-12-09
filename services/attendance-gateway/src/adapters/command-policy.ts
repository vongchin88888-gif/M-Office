import type { SupportedReadOnlyDeviceCommand } from '@moffice/types';
import { isPrivateOrVpnIpv4 } from '@moffice/validation';

export const SUPPORTED_READ_ONLY_COMMANDS: readonly SupportedReadOnlyDeviceCommand[] = [
  'GET_DEVICE_INFO',
  'GET_DEVICE_TIME',
  'GET_ATTENDANCE_LOGS',
  'GET_DEVICE_USERS',
] as const;

export const FORBIDDEN_DEVICE_COMMANDS = new Set<string>([
  'GET_FINGERPRINT_TEMPLATE',
  'GET_USER_TEMPLATES',
  'DELETE_ATTENDANCE_LOGS',
  'CLEAR_DEVICE_LOGS',
  'CLEAR_DATA',
  'SET_DEVICE_SETTINGS',
  'MODIFY_DEVICE_TIME',
  'ENROLL_USER',
  'DELETE_USER',
  'FACTORY_RESET',
]);

const COMPATIBLE_K50_FIRMWARE_PREFIXES = ['Ver 6.60', 'Ver 8.0', 'ZAM', 'ZLM', 'ZK-K50', 'AC'];
const COMPATIBLE_K50_SDK_PROFILES = [
  'standalone-tcp-4370',
  'zkemkeeper-6.x',
  'adms-iclock-3.x',
  'zk-k50-pull-v1',
];

export class DeviceSafetyViolationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DeviceSafetyViolationError';
    this.code = code;
  }
}

export function assertReadOnlyCommandAllowed(command: string): SupportedReadOnlyDeviceCommand {
  if (FORBIDDEN_DEVICE_COMMANDS.has(command)) {
    throw new DeviceSafetyViolationError(
      'DEVICE_FORBIDDEN_COMMAND',
      `Forbidden biometric command "${command}" blocked: fingerprint template retrieval, log deletion, and settings mutation are strictly prohibited.`,
    );
  }
  if (!SUPPORTED_READ_ONLY_COMMANDS.includes(command as SupportedReadOnlyDeviceCommand)) {
    throw new DeviceSafetyViolationError(
      'DEVICE_UNSUPPORTED_COMMAND',
      `Command "${command}" is not in the approved ZKTeco read-only command allowlist.`,
    );
  }
  return command as SupportedReadOnlyDeviceCommand;
}

export function isSupportedK50Firmware(firmwareVersion: string | null | undefined): boolean {
  if (!firmwareVersion || !firmwareVersion.trim()) return false;
  const trimmed = firmwareVersion.trim();
  return COMPATIBLE_K50_FIRMWARE_PREFIXES.some((prefix) =>
    trimmed.toLowerCase().startsWith(prefix.toLowerCase()),
  );
}

export function isSupportedK50Sdk(sdkVersion: string | null | undefined): boolean {
  if (!sdkVersion || !sdkVersion.trim()) return false;
  const normalized = sdkVersion.trim().toLowerCase();
  return COMPATIBLE_K50_SDK_PROFILES.includes(normalized);
}

export function validatePrivateDeviceNetwork(
  host: string | null | undefined,
  port: number | null | undefined,
  commKeyPresent: boolean,
): { ok: boolean; reason: string | null } {
  if (!host || !host.trim()) {
    return { ok: false, reason: 'Device endpoint host is not configured.' };
  }
  if (!isPrivateOrVpnIpv4(host.trim())) {
    return {
      ok: false,
      reason: 'Device network cannot be exposed publicly; host must be a private VLAN/VPN IP.',
    };
  }
  if (!port || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, reason: 'Valid authorized device TCP port is required.' };
  }
  if (!commKeyPresent) {
    return { ok: false, reason: 'Device communication key is required before hardware access.' };
  }
  return { ok: true, reason: null };
}

export function parseDeviceLocalTimeToUtc(rawTimestamp: string, timezone = 'Asia/Vientiane'): Date {
  const trimmed = rawTimestamp.trim();
  // Explicit offset or Z
  if (/([zZ]|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid timestamp: ${rawTimestamp}`);
    }
    return parsed;
  }

  // Format: YYYY-MM-DD HH:mm:ss or YYYY-MM-DD HH:mm
  const match = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Unsupported device timestamp format: ${rawTimestamp}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const min = Number(match[5]);
  const sec = Number(match[6] ?? '0');

  // Default organization timezone Asia/Vientiane is UTC+07:00 (no DST)
  const offsetHours = timezone === 'UTC' ? 0 : 7;
  const utcMs = Date.UTC(year, month - 1, day, hour, min, sec) - offsetHours * 60 * 60 * 1000;
  return new Date(utcMs);
}

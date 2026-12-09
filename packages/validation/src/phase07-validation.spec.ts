import { describe, expect, it } from 'vitest';
import {
  authorizeDeviceHardwareSchema,
  createBiometricDeviceSchema,
  hasForbiddenBiometricOrMutationFields,
  ingestAttendanceEventsSchema,
  isPrivateOrVpnIpv4,
} from './index';

describe('Phase 07 ZKTeco K50 Integration Zod Validation & Safety Checks', () => {
  it('allows authorized private VLAN/VPN IPv4 addresses and rejects public internet IPs', () => {
    expect(isPrivateOrVpnIpv4('10.20.30.40')).toBe(true);
    expect(isPrivateOrVpnIpv4('172.16.10.5')).toBe(true);
    expect(isPrivateOrVpnIpv4('192.168.1.50')).toBe(true);
    expect(isPrivateOrVpnIpv4('127.0.0.1')).toBe(true);

    expect(isPrivateOrVpnIpv4('8.8.8.8')).toBe(false);
    expect(isPrivateOrVpnIpv4('172.32.0.1')).toBe(false);
    expect(isPrivateOrVpnIpv4('203.0.113.10')).toBe(false);
    expect(isPrivateOrVpnIpv4('<DEVICE_IP_PLACEHOLDER>')).toBe(false);

    const badPublic = createBiometricDeviceSchema.safeParse({
      deviceCode: 'LHSE-FSCAN.009',
      nameLo: 'ເຄື່ອງທົດສອບ',
      nameEn: 'Test Device',
      connectionMode: 'TCP_IP',
      endpointHost: '8.8.8.8',
      endpointPort: 4370,
    });
    expect(badPublic.success).toBe(false);

    const goodPrivate = createBiometricDeviceSchema.safeParse({
      deviceCode: 'LHSE-FSCAN.009',
      nameLo: 'ເຄື່ອງທົດສອບ',
      nameEn: 'Test Device',
      connectionMode: 'TCP_IP',
      endpointHost: '192.168.10.50',
      endpointPort: 4370,
      pollingIntervalSec: 60,
    });
    expect(goodPrivate.success).toBe(true);
  });

  it('rejects forbidden fingerprint template or device log deletion fields and validates ingestion payloads', () => {
    expect(
      hasForbiddenBiometricOrMutationFields({
        deviceCode: 'LHSE-FSCAN.008',
        fingerprintTemplate: 'base64...',
      }),
    ).toBe('fingerprintTemplate');

    expect(
      hasForbiddenBiometricOrMutationFields({
        events: [
          {
            externalEventId: 'E1',
            deviceUserId: '1005',
            rawDeviceTimestamp: '2026-11-26 08:00:00',
            punchTimeUtc: '2026-11-26T01:00:00.000Z',
            deleteLogsAfterSync: true,
          },
        ],
      }),
    ).toBe('deleteLogsAfterSync');

    const validBatch = ingestAttendanceEventsSchema.safeParse({
      deviceCode: 'LHSE-FSCAN.008',
      batchId: 'BATCH-001',
      adapterType: 'MOCK',
      triggerType: 'MANUAL_ADMIN',
      events: [
        {
          externalEventId: 'EVT-001',
          deviceUserId: '1005',
          punchTimeUtc: '2026-11-26T01:00:00.000Z',
          rawDeviceTimestamp: '2026-11-26 08:00:00',
          verifyMode: 'FINGERPRINT',
          inOutState: 'CHECK_IN',
        },
      ],
    });
    expect(validBatch.success).toBe(true);

    const authSchemaOk = authorizeDeviceHardwareSchema.safeParse({
      firmwareVersion: 'Ver 6.60',
      sdkVersion: 'zkemkeeper-6.x',
      readOnlyCommandsConfirmed: true,
      explicitAuthorizationGranted: true,
      authorizationNote: 'Approved maintenance window #2026-11',
      markPhysicalVerified: false,
    });
    expect(authSchemaOk.success).toBe(true);
  });
});

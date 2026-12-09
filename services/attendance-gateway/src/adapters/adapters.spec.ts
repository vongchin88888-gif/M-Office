import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockDeviceAdapter } from './mock-device.adapter';
import { UsbImportAdapter } from './usb-import.adapter';
import { ZktecoK50Adapter, type ZktecoDeviceTransport } from './zkteco-k50.adapter';
import type { DeviceAdapterConfig } from '../interfaces/attendance-device-adapter.interface';
import { computeExponentialBackoffMs, PersistentEventQueue } from '../queue/persistent-event-queue';

const baseConfig: DeviceAdapterConfig = {
  deviceId: '11111111-1111-4111-8111-111111111111',
  deviceCode: 'LHSE-FSCAN.008',
  manufacturer: 'ZKTeco',
  model: 'ZKTECO_K50',
  connectionMode: 'TCP_IP',
  endpointHost: '192.168.10.50',
  endpointPort: 4370,
  commKey: '0',
  tlsRequired: true,
  timezone: 'Asia/Vientiane',
  pollingIntervalSec: 60,
  reconciliationWindowMinutes: 1440,
  clockDriftThresholdSec: 60,
  firmwareVersion: 'Ver 6.60 Jan 2024',
  sdkVersion: 'zkemkeeper-6.x',
  readOnlyCommandsVerified: true,
  isRealHardwareAuthorized: true,
  hardwareCompatibilityStatus: 'PHYSICAL_VERIFIED',
  isActive: true,
};

describe('Phase 07 Attendance Gateway Adapters & Persistent Offline Queue', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces read-only command allowlist and blocks hardware access without explicit authorization and private IP', async () => {
    const unauthAdapter = new ZktecoK50Adapter(false);
    expect(() => unauthAdapter.assertCommandPermitted('GET_FINGERPRINT_TEMPLATE')).toThrow(
      /fingerprint template retrieval/i,
    );
    expect(() => unauthAdapter.assertCommandPermitted('DELETE_ATTENDANCE_LOGS')).toThrow(
      /log deletion/i,
    );
    expect(() => unauthAdapter.assertCommandPermitted('SET_DEVICE_SETTINGS')).toThrow(
      /settings mutation/i,
    );
    expect(() => unauthAdapter.assertCommandPermitted('GET_ATTENDANCE_LOGS')).not.toThrow();

    // Blocked when ALLOW_REAL_DEVICE_ACCESS=false
    await expect(unauthAdapter.pullIncrementalEvents(baseConfig, null)).rejects.toThrow(
      /ALLOW_REAL_DEVICE_ACCESS=false/,
    );

    // Blocked when public IP is supplied (must not expose device network publicly)
    const authAdapter = new ZktecoK50Adapter(true);
    const publicIpAuth = await authAdapter.verifyAuthorization({
      ...baseConfig,
      endpointHost: '8.8.8.8',
    });
    expect(publicIpAuth.authorized).toBe(false);
    expect(publicIpAuth.networkAuthorized).toBe(false);

    // Succeeds read-only pull ONLY when compatibility, private IP, commKey, read-only policy, and physical authorization all pass
    const fakeTransport: ZktecoDeviceTransport = {
      connect: async () => undefined,
      disconnect: async () => undefined,
      getDeviceTime: async () => new Date(),
      getAttendanceLogs: async () => [
        {
          deviceUserId: '1005',
          deviceUserNameRaw: 'Test Staff',
          punchTimeUtc: new Date('2026-11-26T01:00:00.000Z'),
          rawDeviceTimestamp: '2026-11-26 08:00:00',
          verifyMode: 'FINGERPRINT',
          inOutState: 'CHECK_IN',
        },
      ],
    };
    const authorizedTransportAdapter = new ZktecoK50Adapter(true, fakeTransport);
    const pull = await authorizedTransportAdapter.pullIncrementalEvents(baseConfig, null);
    expect(pull.events).toHaveLength(1);
    expect(pull.events[0]!.deviceUserId).toBe('1005');
  });

  it('parses ZKTeco USB attlog.dat format in Asia/Vientiane without templates or log mutation', () => {
    const usb = new UsbImportAdapter();
    const datContent = [
      '1005\t2026-11-26 07:55:00\t1\t0\t1',
      '1005\t2026-11-26 07:55:00\t1\t0\t1',
      '9999\t2026-11-26 17:05:00\t1\t1\t4',
    ].join('\n');

    const res = usb.parseUsbExport(baseConfig, {
      fileName: 'attlog.dat',
      fileFormat: 'DAT',
      content: datContent,
    });
    // Exact duplicate line in USB file is collapsed cleanly
    expect(res.events).toHaveLength(2);
    expect(res.events[0]!.punchTimeUtc).toBe('2026-11-26T00:55:00.000Z');
    expect(res.events[0]!.inOutState).toBe('CHECK_IN');
    expect(res.events[0]!.verifyMode).toBe('FINGERPRINT');
    expect(res.events[1]!.punchTimeUtc).toBe('2026-11-26T10:05:00.000Z');
    expect(res.events[1]!.inOutState).toBe('CHECK_OUT');
    expect(res.events[1]!.verifyMode).toBe('CARD');

    // Rejects forbidden template payload in USB JSON import
    expect(() =>
      usb.parseUsbExport(baseConfig, {
        fileName: 'bad.json',
        fileFormat: 'JSON',
        content: JSON.stringify([
          { deviceUserId: '1005', punchTime: '2026-11-26 08:00:00', fingerprintTemplate: 'abc' },
        ]),
      }),
    ).toThrow(/Prohibited biometric template/i);
  });

  it('simulates mock device offline/drift/reconciliation and persists offline queue across instances with exponential backoff', async () => {
    const mock = new MockDeviceAdapter();
    await expect(
      mock.pullIncrementalEvents(baseConfig, null, { simulateOffline: true }),
    ).rejects.toThrow(/outage/i);

    const recon = await mock.reconcileDelayedEvents(
      baseConfig,
      new Date('2026-11-25T00:00:00.000Z'),
      new Date('2026-11-26T00:00:00.000Z'),
      {
        simulatedClockDriftSec: 120,
        punches: [
          {
            deviceUserId: '1005',
            punchTimeLocal: '2026-11-26 08:05:00',
            inOutState: 'CHECK_IN',
          },
        ],
      },
    );
    expect(recon.clockDriftSec).toBe(120);
    expect(recon.events[0]!.isDelayedRecord).toBe(true);

    // Persistent disk queue check
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'moffice-gw-q-'));
    tempDirs.push(tmpDir);

    const q1 = new PersistentEventQueue(tmpDir, 1000, 3);
    const entry = await q1.enqueue({
      deviceCode: 'LHSE-FSCAN.008',
      batchId: 'B-TEST-1',
      adapterType: 'MOCK',
      triggerType: 'MANUAL_ADMIN',
      events: recon.events,
    });
    await q1.markRetryFailed(entry.queueId, 'ECONNREFUSED', new Date('2026-11-26T00:00:00.000Z'));

    // Second instance reading same directory recovers queue state from disk
    const q2 = new PersistentEventQueue(tmpDir, 1000, 3);
    const stats = await q2.getStats();
    expect(stats.pendingCount).toBe(1);
    expect(stats.items[0]!.attemptCount).toBe(1);
    expect(stats.items[0]!.lastError).toContain('ECONNREFUSED');
    expect(computeExponentialBackoffMs(1, 2000)).toBe(2000);
    expect(computeExponentialBackoffMs(3, 2000)).toBe(8000);
  });
});

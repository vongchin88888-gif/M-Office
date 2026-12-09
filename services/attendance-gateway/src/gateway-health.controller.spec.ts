import { describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { GatewayHealthController } from './gateway-health.controller';

describe('GatewayHealthController', () => {
  it('returns guarded standby safety metadata on liveness check', async () => {
    const config = new ConfigService({
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: 6379,
      CORE_API_URL: 'http://localhost:4010/api/v1',
      ALLOW_REAL_DEVICE_ACCESS: false,
    });
    const controller = new GatewayHealthController(config as never);
    const res = controller.getHealth({ correlationId: 'gw-test-1' } as never);
    expect(res.status).toBe('ok');
    expect(res.hardwareProbeMode).toBe('GUARDED_MOCK_AND_USB_ONLY');
    expect(res.adapters).toEqual(['ZktecoK50Adapter', 'UsbImportAdapter', 'MockDeviceAdapter']);
    expect(res.correlationId).toBe('gw-test-1');
    await controller.onModuleDestroy();
  });
});

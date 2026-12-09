import { Controller, Get, Inject, OnModuleDestroy, Optional, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { GatewayEnv } from '@moffice/validation';
import type { Request } from 'express';
import Redis from 'ioredis';
import crypto from 'node:crypto';
import { GatewaySyncService } from './sync/gateway-sync.service';

interface GatewayRequest extends Request {
  correlationId?: string;
}

@Controller()
export class GatewayHealthController implements OnModuleDestroy {
  private readonly startedAt = Date.now();
  private readonly redis: Redis;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<GatewayEnv, true>,
    @Optional() @Inject(GatewaySyncService) private readonly syncService?: GatewaySyncService,
  ) {
    this.redis = new Redis({
      host: this.config.get('REDIS_HOST', { infer: true }),
      port: this.config.get('REDIS_PORT', { infer: true }),
      password: this.config.get('REDIS_PASSWORD', { infer: true }) || undefined,
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    });
  }

  @Get('health')
  getHealth(@Req() req: GatewayRequest) {
    const allowReal = Boolean(this.config.get('ALLOW_REAL_DEVICE_ACCESS', { infer: true }));
    return {
      status: 'ok',
      service: 'm-office-attendance-gateway',
      version: '0.7.0',
      timezone: 'Asia/Vientiane',
      hardwareProbeMode: allowReal ? 'AUTHORIZED_READ_ONLY' : 'GUARDED_MOCK_AND_USB_ONLY',
      adapters: ['ZktecoK50Adapter', 'UsbImportAdapter', 'MockDeviceAdapter'],
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      correlationId: req.correlationId ?? crypto.randomUUID(),
      timestampUtc: new Date().toISOString(),
    };
  }

  @Get('ready')
  async getReadiness(@Req() req: GatewayRequest) {
    let redisUp = false;
    let redisDetail = 'ok';
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      redisUp = (await this.redis.ping()) === 'PONG';
    } catch (err) {
      redisDetail = err instanceof Error ? err.message : 'Redis unavailable';
    }

    const allowReal = Boolean(this.config.get('ALLOW_REAL_DEVICE_ACCESS', { infer: true }));
    const queueSummary = this.syncService
      ? await this.syncService.getQueueSummary().catch(() => null)
      : null;

    return {
      status: redisUp ? 'ok' : 'degraded',
      service: 'm-office-attendance-gateway',
      timezone: 'Asia/Vientiane',
      coreApiTarget: this.config.get('CORE_API_URL', { infer: true }),
      checks: {
        redis: { status: redisUp ? 'up' : 'down', detail: redisDetail },
        zktecoAdapter: {
          status: 'standby',
          detail: allowReal
            ? 'Authorized read-only K50 mode armed (per-device physical authorization enforced)'
            : 'Guarded standby: MockDeviceAdapter and UsbImportAdapter active; physical K50 requires explicit authorization',
        },
        persistentQueue: {
          status: 'ok',
          pendingCount: queueSummary?.pendingCount ?? 0,
          deadLetterCount: queueSummary?.deadLetterCount ?? 0,
        },
      },
      correlationId: req.correlationId ?? crypto.randomUUID(),
      timestampUtc: new Date().toISOString(),
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status === 'wait' || this.redis.status === 'end') {
      this.redis.disconnect();
      return;
    }
    await this.redis.quit().catch(() => {
      this.redis.disconnect();
    });
  }
}

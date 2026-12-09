import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '@moffice/validation';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(@Inject(ConfigService) configService: ConfigService<ApiEnv, true>) {
    const host = configService.get('REDIS_HOST', { infer: true });
    const port = configService.get('REDIS_PORT', { infer: true });
    const password = configService.get('REDIS_PASSWORD', { infer: true });

    this.client = new Redis({
      host,
      port,
      password: password || undefined,
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async ping(): Promise<number> {
    const start = Date.now();
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
    const pong = await this.client.ping();
    if (pong !== 'PONG') {
      throw new Error(`Unexpected Redis PING response: ${pong}`);
    }
    return Date.now() - start;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => {
      this.client.disconnect();
    });
  }
}

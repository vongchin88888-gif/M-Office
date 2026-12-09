import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '@moffice/validation';
import { CacheService } from './cache.service';
import { FOUNDATION_QUEUE_NAME, FoundationQueueProcessor } from './foundation.processor';
import { RedisService } from './redis.service';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<ApiEnv, true>) => ({
        connection: {
          host: configService.get('REDIS_HOST', { infer: true }),
          port: configService.get('REDIS_PORT', { infer: true }),
          password: configService.get('REDIS_PASSWORD', { infer: true }) || undefined,
        },
      }),
    }),
    BullModule.registerQueue({
      name: FOUNDATION_QUEUE_NAME,
    }),
  ],
  providers: [RedisService, CacheService, FoundationQueueProcessor],
  exports: [RedisService, CacheService, BullModule],
})
export class RedisQueueModule {}

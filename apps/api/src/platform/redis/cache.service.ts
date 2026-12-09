import { Inject, Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

@Injectable()
export class CacheService {
  constructor(@Inject(RedisService) private readonly redisService: RedisService) {}

  async getJson<T>(key: string): Promise<T | null> {
    const client = this.redisService.getClient();
    try {
      if (client.status === 'wait') await client.connect();
      const raw = await client.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSec: number): Promise<void> {
    const client = this.redisService.getClient();
    try {
      if (client.status === 'wait') await client.connect();
      await client.setex(key, Math.max(1, ttlSec), JSON.stringify(value));
    } catch {
      // Cache write failures degrade safely without failing business reads
    }
  }

  async getOrSetJson<T>(key: string, ttlSec: number, compute: () => Promise<T>): Promise<T> {
    if (process.env.NODE_ENV === 'test') {
      return compute();
    }
    const cached = await this.getJson<T>(key);
    if (cached !== null) {
      return cached;
    }
    const computed = await compute();
    await this.setJson(key, computed, ttlSec);
    return computed;
  }

  async invalidatePrefix(prefix: string): Promise<void> {
    const client = this.redisService.getClient();
    try {
      if (client.status === 'wait') await client.connect();
      let cursor = '0';
      do {
        const [nextCursor, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length > 0) {
          await client.del(...keys);
        }
      } while (cursor !== '0');
    } catch {
      // Ignore cache invalidation transient errors
    }
  }
}

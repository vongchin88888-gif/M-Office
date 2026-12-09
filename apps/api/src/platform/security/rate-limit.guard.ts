import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { SecuritySeverity } from '@moffice/database';
import type { ApiEnv } from '@moffice/validation';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  RATE_LIMIT_KEY,
  SKIP_RATE_LIMIT_KEY,
  type RateLimitOptions,
  type RequestWithAuth,
} from './auth.decorators';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const res = context.switchToHttp().getResponse<Response>();
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';

    const custom = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const isExportRoute = path.endsWith('/export') || path === '/api/v1/reports/run';
    const max: number =
      custom?.max ??
      (isExportRoute
        ? (this.configService.get('EXPORT_RATE_LIMIT_MAX', { infer: true }) ?? 60)
        : (this.configService.get('API_RATE_LIMIT_MAX', { infer: true }) ?? 600));
    const windowSec: number =
      custom?.windowSec ??
      this.configService.get('API_RATE_LIMIT_WINDOW_SEC', { infer: true }) ??
      60;
    const bucket = custom?.bucket ?? (isExportRoute ? 'export' : 'api');

    const actorKey = req.authContext?.userId ?? req.ip ?? 'unknown';
    const redisKey = `rl:${bucket}:${actorKey}`;

    const redis = this.redisService.getClient();
    try {
      if (redis.status === 'wait') await redis.connect();
      const count = await redis.incr(redisKey);
      if (count === 1) {
        await redis.expire(redisKey, windowSec);
      }
      const ttl = count > max ? await redis.ttl(redisKey) : windowSec;
      const remaining = Math.max(0, max - count);

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(remaining));

      if (count > max) {
        const retryAfter = Math.max(1, ttl > 0 ? ttl : windowSec);
        res.setHeader('Retry-After', String(retryAfter));
        await this.prisma.securityEvent
          .create({
            data: {
              userId: req.authContext?.userId ?? null,
              usernameAttempt: req.authContext?.username ?? actorKey,
              eventType: 'API_RATE_LIMITED',
              severity: SecuritySeverity.MEDIUM,
              ipAddress: req.ip ?? null,
              correlationId: req.correlationId ?? 'unknown',
              detailsJson: {
                bucket,
                path,
                count,
                max,
                windowSec,
              },
            },
          })
          .catch(() => undefined);

        throw new HttpException(
          {
            code: 'RATE_LIMIT_EXCEEDED',
            messageKey: 'errors.auth.rateLimited',
            message: 'Request rate limit exceeded. Please retry shortly.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
    }

    return true;
  }
}

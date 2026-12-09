import { Injectable, MiddlewareConsumer, Module, NestMiddleware, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { gatewayEnvSchema, validateEnv } from '@moffice/validation';
import type { NextFunction, Request, Response } from 'express';
import { LoggerModule } from 'nestjs-pino';
import crypto from 'node:crypto';
import path from 'node:path';
import { GatewayHealthController } from './gateway-health.controller';
import { GatewayInternalController } from './sync/gateway-internal.controller';
import { GatewaySyncService } from './sync/gateway-sync.service';

interface ReqWithId extends Request {
  correlationId?: string;
}

@Injectable()
class GatewayCorrelationMiddleware implements NestMiddleware {
  use(req: ReqWithId, res: Response, next: NextFunction): void {
    const incoming = req.header('x-correlation-id');
    const id = incoming && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    req.correlationId = id;
    res.setHeader('x-correlation-id', id);
    next();
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [path.resolve(process.cwd(), '../../.env'), path.resolve(process.cwd(), '.env')],
      validate: (raw) => validateEnv(gatewayEnvSchema, raw),
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        redact: {
          paths: [
            'req.headers.x-gateway-token',
            'req.headers.x-device-api-key',
            'req.headers.x-device-signature',
            '*.commKey',
            '*.hmacSecret',
            '*.apiKey',
          ],
          censor: '[REDACTED]',
        },
        customProps: (req) => ({
          correlationId: (req as ReqWithId).correlationId,
          service: 'm-office-attendance-gateway',
        }),
      },
    }),
  ],
  controllers: [GatewayHealthController, GatewayInternalController],
  providers: [GatewaySyncService],
  exports: [GatewaySyncService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(GatewayCorrelationMiddleware).forRoutes('*');
  }
}

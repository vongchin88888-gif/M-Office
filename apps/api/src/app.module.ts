import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { apiEnvSchema, validateEnv } from '@moffice/validation';
import { LoggerModule } from 'nestjs-pino';
import path from 'node:path';
import {
  CorrelationIdMiddleware,
  type RequestWithCorrelation,
} from './common/middleware/correlation-id.middleware';
import { SecurityHeadersMiddleware } from './common/middleware/security-headers.middleware';
import { FoundationModule } from './foundation/foundation.module';
import { HealthModule } from './health/health.module';
import { AdminModule } from './modules/admin/admin.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { AuthModule } from './modules/auth/auth.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EssModule } from './modules/ess/ess.module';
import { HrModule } from './modules/hr/hr.module';
import { LeaveModule } from './modules/leave/leave.module';
import { MasterDashboardModule } from './modules/master-dashboard/master-dashboard.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { PlatformUiModule } from './modules/platform-ui/platform-ui.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SecurityModule } from './modules/security/security.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';
import { ExportModule } from './platform/export/export.module';
import { PrismaModule } from './platform/prisma/prisma.module';
import { RedisQueueModule } from './platform/redis/redis-queue.module';
import { CsrfGuard } from './platform/security/csrf.guard';
import { JwtAuthGuard } from './platform/security/jwt-auth.guard';
import { MaintenanceModeGuard } from './platform/security/maintenance-mode.guard';
import { RateLimitGuard } from './platform/security/rate-limit.guard';
import { RbacGuard } from './platform/security/rbac.guard';
import { SecurityPlatformModule } from './platform/security/security-platform.module';
import { SseModule } from './platform/sse/sse.module';
import { StorageController } from './platform/storage.controller';
import { StorageModule } from './platform/storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [path.resolve(process.cwd(), '../../.env'), path.resolve(process.cwd(), '.env')],
      validate: (raw) => validateEnv(apiEnvSchema, raw),
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        customProps: (req) => ({
          correlationId: (req as RequestWithCorrelation).correlationId,
          service: 'm-office-api',
        }),
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-gateway-token"]',
            'req.headers["x-device-api-key"]',
            'req.headers["x-device-signature"]',
            '*.password',
            '*.passwordHash',
            '*.newPassword',
            '*.currentPassword',
            '*.secret',
            '*.token',
            '*.refreshToken',
            '*.commKey',
            '*.hmacSecret',
            '*.apiKey',
          ],
          censor: '[REDACTED]',
        },
        autoLogging: {
          ignore: (req) => req.url === '/api/v1/health',
        },
      },
    }),
    PrismaModule,
    RedisQueueModule,
    StorageModule,
    SecurityPlatformModule,
    ExportModule,
    SseModule,
    HealthModule,
    FoundationModule,
    AuthModule,
    AdminModule,
    SecurityModule,
    PlatformUiModule,
    HrModule,
    ApprovalsModule,
    AttendanceModule,
    DocumentsModule,
    TasksModule,
    VehiclesModule,
    LeaveModule,
    MeetingsModule,
    EssModule,
    MasterDashboardModule,
    ReportsModule,
  ],
  controllers: [StorageController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: MaintenanceModeGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: RbacGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware, SecurityHeadersMiddleware).forRoutes('*');
  }
}

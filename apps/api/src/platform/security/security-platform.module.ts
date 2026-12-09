import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { ApiEnv } from '@moffice/validation';
import { CsrfGuard } from './csrf.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { MaintenanceModeGuard } from './maintenance-mode.guard';
import { RateLimitGuard } from './rate-limit.guard';
import { RbacGuard } from './rbac.guard';
import { ScopeAuthorizationService } from './scope-authorization.service';
import { SystemConfigService } from './system-config.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  providers: [
    JwtAuthGuard,
    MaintenanceModeGuard,
    RbacGuard,
    CsrfGuard,
    RateLimitGuard,
    ScopeAuthorizationService,
    SystemConfigService,
  ],
  exports: [
    JwtModule,
    JwtAuthGuard,
    MaintenanceModeGuard,
    RbacGuard,
    CsrfGuard,
    RateLimitGuard,
    ScopeAuthorizationService,
    SystemConfigService,
  ],
})
export class SecurityPlatformModule {}

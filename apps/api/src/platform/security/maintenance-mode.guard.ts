import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RequestWithAuth } from './auth.decorators';
import { SystemConfigService } from './system-config.service';

const ALWAYS_ALLOWED_PREFIXES = [
  '/api/v1/health',
  '/api/v1/foundation/overview',
  '/api/v1/auth/login',
  '/api/v1/auth/mfa/',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/me',
  '/api/v1/admin/operations',
  '/api/v1/security',
] as const;

@Injectable()
export class MaintenanceModeGuard implements CanActivate {
  constructor(@Inject(SystemConfigService) private readonly systemConfig: SystemConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';

    if (ALWAYS_ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return true;
    }

    const state = await this.systemConfig.getMaintenanceState();
    if (!state.enabled) {
      return true;
    }

    const roles = req.authContext?.roleCodes ?? [];
    if (roles.includes('SUPER_ADMIN') || roles.includes('IT_ADMIN')) {
      return true;
    }

    throw new ServiceUnavailableException({
      code: 'SYSTEM_MAINTENANCE_ACTIVE',
      messageKey: 'adminOperations.maintenanceBannerDefault',
      message: state.noticeEn,
      details: {
        noticeLo: state.noticeLo,
        noticeEn: state.noticeEn,
        estimatedEndAtUtc: state.estimatedEndAtUtc,
      },
    });
  }
}

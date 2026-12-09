import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { DataScope, EffectivePermissionGrant } from '@moffice/types';
import type { Request } from 'express';

export const IS_PUBLIC_KEY = 'moffice:is_public';
export const REQUIRE_PERMISSIONS_KEY = 'moffice:require_permissions';
export const REQUIRE_ANY_PERMISSIONS_KEY = 'moffice:require_any_permissions';
export const ALLOW_AUTHENTICATED_KEY = 'moffice:allow_authenticated';
export const SKIP_CSRF_KEY = 'moffice:skip_csrf';
export const RATE_LIMIT_KEY = 'moffice:rate_limit';
export const SKIP_RATE_LIMIT_KEY = 'moffice:skip_rate_limit';

export interface RateLimitOptions {
  max: number;
  windowSec: number;
  bucket?: string;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRE_PERMISSIONS_KEY, permissions);
export const RequireAnyPermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRE_ANY_PERMISSIONS_KEY, permissions);
export const AllowAnyAuthenticated = () => SetMetadata(ALLOW_AUTHENTICATED_KEY, true);
export const SkipCsrf = () => SetMetadata(SKIP_CSRF_KEY, true);
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);

export interface AuthContext {
  userId: string;
  sessionId: string;
  username: string;
  email: string;
  displayNameLo: string;
  displayNameEn: string;
  employeeId: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  roleCodes: string[];
  roles: Array<{
    id: string;
    code: string;
    nameLo: string;
    nameEn: string;
    departmentScopeId: string | null;
    departmentCode: string | null;
  }>;
  permissions: EffectivePermissionGrant[];
  permissionMap: Map<string, { dataScope: DataScope; departmentScopeIds: string[] }>;
  authMethod: 'bearer' | 'cookie';
}

export interface RequestWithAuth extends Request {
  correlationId?: string;
  authContext?: AuthContext;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const req = ctx.switchToHttp().getRequest<RequestWithAuth>();
    if (!req.authContext) {
      throw new Error('AuthContext missing on request');
    }
    return req.authContext;
  },
);

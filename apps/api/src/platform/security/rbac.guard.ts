import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ALLOW_AUTHENTICATED_KEY,
  IS_PUBLIC_KEY,
  REQUIRE_ANY_PERMISSIONS_KEY,
  REQUIRE_PERMISSIONS_KEY,
  type RequestWithAuth,
} from './auth.decorators';

@Injectable()
export class RbacGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const allowAuthenticated = this.reflector.getAllAndOverride<boolean>(ALLOW_AUTHENTICATED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredPermissions = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRE_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredAnyPermissions = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRE_ANY_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const auth = req.authContext;
    if (!auth) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.denied',
        message: 'Authentication context unavailable.',
      });
    }

    const hasAllMeta = Boolean(requiredPermissions && requiredPermissions.length > 0);
    const hasAnyMeta = Boolean(requiredAnyPermissions && requiredAnyPermissions.length > 0);

    if (allowAuthenticated && !hasAllMeta && !hasAnyMeta) {
      return true;
    }

    if (!hasAllMeta && !hasAnyMeta) {
      // Deny by default if endpoint omitted both @RequirePermissions and @AllowAnyAuthenticated
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.missingPolicy',
        message: 'Endpoint has no explicit RBAC policy.',
      });
    }

    if (hasAllMeta && !requiredPermissions!.every((perm) => auth.permissionMap.has(perm))) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.denied',
        message: `Missing required permission(s): ${requiredPermissions!.join(', ')}`,
      });
    }

    if (hasAnyMeta && !requiredAnyPermissions!.some((perm) => auth.permissionMap.has(perm))) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.denied',
        message: `Missing one of required permissions: ${requiredAnyPermissions!.join(', ')}`,
      });
    }

    return true;
  }
}

import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { DataScope, EffectivePermissionGrant } from '@moffice/types';
import type { ApiEnv } from '@moffice/validation';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { IS_PUBLIC_KEY, type AuthContext, type RequestWithAuth } from './auth.decorators';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  username: string;
  typ: 'access';
}

const SCOPE_RANK: Record<DataScope, number> = {
  OWN: 1,
  ASSIGNED: 2,
  DEPARTMENT: 3,
  GLOBAL: 4,
};

const PRIVILEGED_ROLES = new Set(['SUPER_ADMIN', 'IT_ADMIN', 'EXECUTIVE', 'AUDITOR']);

export function isPrivilegedRoleSet(roleCodes: string[]): boolean {
  return roleCodes.some((c) => PRIVILEGED_ROLES.has(c));
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const { token, authMethod } = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException({
        code: 'AUTH_UNAUTHORIZED',
        messageKey: 'errors.auth.missingToken',
        message: 'Authentication required.',
      });
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwtService.verifyAsync<AccessTokenClaims>(token, {
        secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
      });
    } catch {
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_EXPIRED',
        messageKey: 'errors.auth.invalidToken',
        message: 'Invalid or expired access token.',
      });
    }

    if (claims.typ !== 'access' || !claims.sub || !claims.sid) {
      throw new UnauthorizedException({
        code: 'AUTH_TOKEN_INVALID',
        messageKey: 'errors.auth.invalidToken',
        message: 'Invalid access token claims.',
      });
    }

    const redis = this.redisService.getClient();
    const revokedFlag = await redis.get(`session:revoked:${claims.sid}`).catch(() => null);
    if (revokedFlag === '1') {
      throw new UnauthorizedException({
        code: 'AUTH_SESSION_REVOKED',
        messageKey: 'errors.auth.sessionRevoked',
        message: 'Session has been revoked.',
      });
    }

    const session = await this.prisma.userSession.findUnique({
      where: { id: claims.sid },
      include: {
        user: {
          include: {
            employee: {
              include: { department: true },
            },
            userRoles: {
              include: {
                departmentScope: true,
                role: {
                  include: {
                    rolePermissions: {
                      include: { permission: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.userId !== claims.sub) {
      throw new UnauthorizedException({
        code: 'AUTH_SESSION_INVALID',
        messageKey: 'errors.auth.sessionInvalid',
        message: 'Session not found.',
      });
    }

    if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      await redis.setex(`session:revoked:${session.id}`, 900, '1').catch(() => undefined);
      throw new UnauthorizedException({
        code: 'AUTH_SESSION_REVOKED',
        messageKey: 'errors.auth.sessionRevoked',
        message: 'Session has expired or been revoked.',
      });
    }

    const user = session.user;
    if (!user.isActive || user.deletedAt) {
      throw new UnauthorizedException({
        code: 'AUTH_ACCOUNT_DISABLED',
        messageKey: 'errors.auth.accountDisabled',
        message: 'Account is disabled.',
      });
    }

    if (user.isLocked || (user.lockedUntil && user.lockedUntil.getTime() > Date.now())) {
      throw new ForbiddenException({
        code: 'AUTH_ACCOUNT_LOCKED',
        messageKey: 'errors.auth.accountLocked',
        message: 'Account is locked.',
      });
    }

    // Build effective permission & scope map
    const permissionMap = new Map<
      string,
      {
        moduleCode: string;
        action: EffectivePermissionGrant['action'];
        dataScope: DataScope;
        departmentScopeIds: Set<string>;
      }
    >();

    const roles: AuthContext['roles'] = [];
    for (const ur of user.userRoles) {
      if (!ur.role.isActive) continue;
      roles.push({
        id: ur.role.id,
        code: ur.role.code,
        nameLo: ur.role.nameLo,
        nameEn: ur.role.nameEn,
        departmentScopeId: ur.departmentScopeId,
        departmentCode: ur.departmentScope?.code ?? null,
      });

      const fallbackDeptId = ur.departmentScopeId ?? user.employee?.departmentId ?? null;

      for (const rp of ur.role.rolePermissions) {
        const perm = rp.permission;
        const existing = permissionMap.get(perm.code);
        if (!existing) {
          const deptSet = new Set<string>();
          if (rp.dataScope === 'DEPARTMENT' && fallbackDeptId) {
            deptSet.add(fallbackDeptId);
          }
          permissionMap.set(perm.code, {
            moduleCode: perm.moduleCode,
            action: perm.action,
            dataScope: rp.dataScope,
            departmentScopeIds: deptSet,
          });
        } else {
          if (SCOPE_RANK[rp.dataScope] > SCOPE_RANK[existing.dataScope]) {
            existing.dataScope = rp.dataScope;
          }
          if (rp.dataScope === 'DEPARTMENT' && fallbackDeptId) {
            existing.departmentScopeIds.add(fallbackDeptId);
          }
        }
      }
    }

    const effectivePermissions: EffectivePermissionGrant[] = [];
    const lookupMap = new Map<string, { dataScope: DataScope; departmentScopeIds: string[] }>();

    for (const [code, val] of permissionMap.entries()) {
      const deptIds = Array.from(val.departmentScopeIds);
      effectivePermissions.push({
        code,
        moduleCode: val.moduleCode,
        action: val.action,
        dataScope: val.dataScope,
        departmentScopeIds: deptIds,
      });
      lookupMap.set(code, { dataScope: val.dataScope, departmentScopeIds: deptIds });
    }

    req.authContext = {
      userId: user.id,
      sessionId: session.id,
      username: user.username,
      email: user.email,
      displayNameLo: user.displayNameLo,
      displayNameEn: user.displayNameEn,
      employeeId: user.employeeId,
      departmentId: user.employee?.departmentId ?? null,
      departmentCode: user.employee?.department.code ?? null,
      mfaEnabled: user.mfaEnabled,
      mustChangePassword: user.mustChangePassword,
      roleCodes: roles.map((r) => r.code),
      roles,
      permissions: effectivePermissions,
      permissionMap: lookupMap,
      authMethod,
    };

    return true;
  }

  private extractToken(req: RequestWithAuth): {
    token: string | null;
    authMethod: 'bearer' | 'cookie';
  } {
    const authHeader = req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      return { token: authHeader.slice(7).trim(), authMethod: 'bearer' };
    }
    const cookieToken = (req.cookies as Record<string, string> | undefined)?.moffice_at;
    if (cookieToken) {
      return { token: cookieToken, authMethod: 'cookie' };
    }
    return { token: null, authMethod: 'bearer' };
  }
}

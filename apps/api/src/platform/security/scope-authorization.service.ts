import { ForbiddenException, Injectable } from '@nestjs/common';
import type { DataScope, Prisma } from '@moffice/database';
import type { AuthContext } from './auth.decorators';

@Injectable()
export class ScopeAuthorizationService {
  getGrant(
    auth: AuthContext,
    permissionCode: string,
  ): { dataScope: DataScope; departmentScopeIds: string[] } {
    const grant = auth.permissionMap.get(permissionCode);
    if (!grant) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.denied',
        message: `Missing permission ${permissionCode}`,
      });
    }
    return grant;
  }

  assertDepartmentFilterAllowed(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string | null,
  ): { appliedScope: DataScope; allowedDepartmentIds: string[] | null } {
    const grant = this.getGrant(auth, permissionCode);

    if (grant.dataScope === 'GLOBAL') {
      return {
        appliedScope: 'GLOBAL',
        allowedDepartmentIds: requestedDepartmentId ? [requestedDepartmentId] : null,
      };
    }

    if (grant.dataScope === 'DEPARTMENT') {
      if (grant.departmentScopeIds.length === 0) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.noDepartmentAssigned',
          message: 'No department scope assigned for this account.',
        });
      }
      if (requestedDepartmentId && !grant.departmentScopeIds.includes(requestedDepartmentId)) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.crossDepartmentDenied',
          message: 'Access to the requested department is denied.',
        });
      }
      return {
        appliedScope: 'DEPARTMENT',
        allowedDepartmentIds: requestedDepartmentId
          ? [requestedDepartmentId]
          : grant.departmentScopeIds,
      };
    }

    // ASSIGNED or OWN scopes cannot query arbitrary departments
    if (requestedDepartmentId && requestedDepartmentId !== auth.departmentId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Access to another department is denied.',
      });
    }

    return {
      appliedScope: grant.dataScope,
      allowedDepartmentIds: auth.departmentId ? [auth.departmentId] : [],
    };
  }

  assertCanAccessUserRecord(
    auth: AuthContext,
    permissionCode: string,
    target: {
      id: string;
      employee?: { departmentId: string; managerId?: string | null } | null;
    },
  ): DataScope {
    const grant = this.getGrant(auth, permissionCode);

    if (grant.dataScope === 'GLOBAL') return 'GLOBAL';

    if (grant.dataScope === 'DEPARTMENT') {
      if (target.id === auth.userId) return 'DEPARTMENT';
      const targetDeptId = target.employee?.departmentId;
      if (targetDeptId && grant.departmentScopeIds.includes(targetDeptId)) {
        return 'DEPARTMENT';
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Cannot access user records outside your assigned department.',
      });
    }

    if (grant.dataScope === 'ASSIGNED') {
      if (
        target.id === auth.userId ||
        (auth.employeeId && target.employee?.managerId === auth.employeeId)
      ) {
        return 'ASSIGNED';
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.assignedScopeDenied',
        message: 'Cannot access unassigned records.',
      });
    }

    // OWN scope
    if (target.id === auth.userId) return 'OWN';
    throw new ForbiddenException({
      code: 'RBAC_SCOPE_DENIED',
      messageKey: 'errors.rbac.ownScopeDenied',
      message: 'Employees may only access their own records.',
    });
  }

  buildUserListWhere(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string | null,
  ): { where: Prisma.UserWhereInput; appliedScope: DataScope } {
    const { appliedScope, allowedDepartmentIds } = this.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );

    if (appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        where: allowedDepartmentIds
          ? { employee: { departmentId: { in: allowedDepartmentIds } } }
          : {},
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        where: {
          employee: {
            departmentId: { in: allowedDepartmentIds ?? [] },
          },
        },
      };
    }

    if (appliedScope === 'ASSIGNED') {
      return {
        appliedScope,
        where: {
          OR: [
            { id: auth.userId },
            ...(auth.employeeId ? [{ employee: { managerId: auth.employeeId } }] : []),
          ],
        },
      };
    }

    return {
      appliedScope: 'OWN',
      where: { id: auth.userId },
    };
  }

  assertCanManageRoleCode(auth: AuthContext, targetRoleCodes: string[]): void {
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    if (!isSuperAdmin && targetRoleCodes.includes('SUPER_ADMIN')) {
      throw new ForbiddenException({
        code: 'RBAC_PRIVILEGE_ESCALATION',
        messageKey: 'errors.rbac.superAdminRequired',
        message: 'Only Super Admin may assign or modify SUPER_ADMIN privileges.',
      });
    }
  }

  canViewEmployeePii(auth: AuthContext, targetEmployeeId: string): boolean {
    if (auth.permissionMap.has('hr:pii:read')) return true;
    return Boolean(auth.employeeId && auth.employeeId === targetEmployeeId);
  }

  assertCanAccessEmployeeRecord(
    auth: AuthContext,
    permissionCode: string,
    target: { id: string; departmentId: string; managerId?: string | null },
  ): DataScope {
    const grant = this.getGrant(auth, permissionCode);
    if (grant.dataScope === 'GLOBAL') return 'GLOBAL';

    if (grant.dataScope === 'DEPARTMENT') {
      if (
        (auth.employeeId && target.id === auth.employeeId) ||
        grant.departmentScopeIds.includes(target.departmentId)
      ) {
        return 'DEPARTMENT';
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Cannot access employee records outside your assigned department.',
      });
    }

    if (grant.dataScope === 'ASSIGNED') {
      if (
        (auth.employeeId && target.id === auth.employeeId) ||
        (auth.employeeId && target.managerId === auth.employeeId)
      ) {
        return 'ASSIGNED';
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.assignedScopeDenied',
        message: 'Cannot access unassigned employee records.',
      });
    }

    if (auth.employeeId && target.id === auth.employeeId) {
      return 'OWN';
    }
    throw new ForbiddenException({
      code: 'RBAC_SCOPE_DENIED',
      messageKey: 'errors.rbac.ownScopeDenied',
      message: 'Employees may only access their own HR record.',
    });
  }

  buildEmployeeListWhere(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string | null,
  ): { where: Prisma.EmployeeWhereInput; appliedScope: DataScope } {
    const { appliedScope, allowedDepartmentIds } = this.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );

    if (appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        where: allowedDepartmentIds ? { departmentId: { in: allowedDepartmentIds } } : {},
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        where: { departmentId: { in: allowedDepartmentIds ?? [] } },
      };
    }

    if (appliedScope === 'ASSIGNED') {
      if (!auth.employeeId) {
        return { appliedScope, where: { id: '00000000-0000-0000-0000-000000000000' } };
      }
      return {
        appliedScope,
        where: {
          OR: [{ id: auth.employeeId }, { managerId: auth.employeeId }],
        },
      };
    }

    return {
      appliedScope: 'OWN',
      where: auth.employeeId
        ? { id: auth.employeeId }
        : { id: '00000000-0000-0000-0000-000000000000' },
    };
  }
}

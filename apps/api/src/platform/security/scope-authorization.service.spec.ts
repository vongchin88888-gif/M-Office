import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from './auth.decorators';
import { ScopeAuthorizationService } from './scope-authorization.service';

function makeAuth(overrides: Partial<AuthContext>): AuthContext {
  return {
    userId: 'u-1',
    sessionId: 's-1',
    username: 'user1',
    email: 'user1@lhse.local.invalid',
    displayNameLo: 'User 1',
    displayNameEn: 'User 1',
    employeeId: 'e-1',
    departmentId: 'dept-1',
    departmentCode: 'DEPT_01',
    mfaEnabled: false,
    mustChangePassword: false,
    roleCodes: ['EMPLOYEE'],
    roles: [],
    permissions: [],
    permissionMap: new Map(),
    authMethod: 'bearer',
    ...overrides,
  };
}

describe('ScopeAuthorizationService', () => {
  const service = new ScopeAuthorizationService();

  it('blocks Employee (OWN scope) from accessing another employee user record (anti-IDOR)', () => {
    const empAuth = makeAuth({
      userId: 'u-emp-1',
      permissionMap: new Map([['admin:users:view', { dataScope: 'OWN', departmentScopeIds: [] }]]),
    });

    expect(
      service.assertCanAccessUserRecord(empAuth, 'admin:users:view', {
        id: 'u-emp-1',
        employee: { departmentId: 'dept-1' },
      }),
    ).toBe('OWN');

    expect(() =>
      service.assertCanAccessUserRecord(empAuth, 'admin:users:view', {
        id: 'u-emp-2',
        employee: { departmentId: 'dept-1' },
      }),
    ).toThrow(ForbiddenException);
  });

  it('blocks Department Head from accessing or filtering another department', () => {
    const deptHeadAuth = makeAuth({
      userId: 'u-head-1',
      roleCodes: ['DEPT_HEAD'],
      permissionMap: new Map([
        ['admin:users:view', { dataScope: 'DEPARTMENT', departmentScopeIds: ['dept-1'] }],
      ]),
    });

    expect(() =>
      service.assertDepartmentFilterAllowed(deptHeadAuth, 'admin:users:view', 'dept-2'),
    ).toThrow(ForbiddenException);

    expect(() =>
      service.assertCanAccessUserRecord(deptHeadAuth, 'admin:users:view', {
        id: 'u-other',
        employee: { departmentId: 'dept-2' },
      }),
    ).toThrow(ForbiddenException);

    expect(
      service.assertCanAccessUserRecord(deptHeadAuth, 'admin:users:view', {
        id: 'u-same-dept',
        employee: { departmentId: 'dept-1' },
      }),
    ).toBe('DEPARTMENT');
  });

  it('prevents non-SUPER_ADMIN from assigning or escalating to SUPER_ADMIN', () => {
    const itAdmin = makeAuth({ roleCodes: ['IT_ADMIN'] });
    expect(() => service.assertCanManageRoleCode(itAdmin, ['SUPER_ADMIN'])).toThrow(
      ForbiddenException,
    );

    const superAdmin = makeAuth({ roleCodes: ['SUPER_ADMIN'] });
    expect(() => service.assertCanManageRoleCode(superAdmin, ['SUPER_ADMIN'])).not.toThrow();
  });
});

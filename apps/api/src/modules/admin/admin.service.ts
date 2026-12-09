import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthTokenType, Prisma, SecuritySeverity } from '@moffice/database';
import type {
  DataScope,
  Locale,
  PermissionDto,
  RoleDto,
  UserRowDto,
  UsersDashboardPayload,
} from '@moffice/types';
import {
  assignUserRolesSchema,
  createRoleSchema,
  createUserSchema,
  dashboardQuerySchema,
  exportRequestSchema,
  lockUserSchema,
  updateRolePermissionsSchema,
  updateRoleSchema,
  updateUserSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import { ExportService } from '../../platform/export/export.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import {
  generateOpaqueToken,
  hashPasswordArgon2id,
  sha256Hex,
} from '../../platform/security/crypto.util';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SystemConfigService } from '../../platform/security/system-config.service';
import { SseService } from '../../platform/sse/sse.service';
import { NotificationsService } from '../platform-ui/notifications.service';

@Injectable()
export class AdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(SystemConfigService) private readonly systemConfig: SystemConfigService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  async getUsersDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: UsersDashboardPayload; appliedScope: DataScope }> {
    const query = dashboardQuerySchema.parse(rawQuery);
    const { where: scopeWhere, appliedScope } = this.scopeAuth.buildUserListWhere(
      auth,
      'admin:users:view',
      query.departmentId,
    );

    const baseWhere: Prisma.UserWhereInput = {
      AND: [scopeWhere, { deletedAt: null }],
    };

    const [
      totalUsers,
      activeUsers,
      lockedUsers,
      mfaEnabledUsers,
      departments,
      scopedUsersForCharts,
    ] = await Promise.all([
      this.prisma.user.count({ where: baseWhere }),
      this.prisma.user.count({
        where: { AND: [baseWhere, { isActive: true, isLocked: false }] },
      }),
      this.prisma.user.count({
        where: {
          AND: [
            baseWhere,
            {
              OR: [{ isLocked: true }, { lockedUntil: { gt: new Date() } }],
            },
          ],
        },
      }),
      this.prisma.user.count({
        where: { AND: [baseWhere, { mfaEnabled: true }] },
      }),
      this.prisma.department.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          code: true,
          nameLo: true,
          nameEn: true,
          sortOrder: true,
          isActive: true,
        },
      }),
      this.prisma.user.findMany({
        where: baseWhere,
        select: {
          isActive: true,
          isLocked: true,
          lockedUntil: true,
          employee: {
            select: {
              department: { select: { code: true, nameLo: true, nameEn: true } },
            },
          },
        },
      }),
    ]);

    // Build chart buckets
    const deptCounts = new Map<
      string,
      { code: string; nameLo: string; nameEn: string; value: number }
    >();
    for (const d of departments) {
      deptCounts.set(d.code, { code: d.code, nameLo: d.nameLo, nameEn: d.nameEn, value: 0 });
    }
    const statusCounts = { ACTIVE: 0, LOCKED: 0, INACTIVE: 0 };

    for (const u of scopedUsersForCharts) {
      const dept = u.employee?.department;
      if (dept && deptCounts.has(dept.code)) {
        deptCounts.get(dept.code)!.value += 1;
      }
      const currentlyLocked =
        u.isLocked || (u.lockedUntil !== null && u.lockedUntil.getTime() > Date.now());
      if (currentlyLocked) statusCounts.LOCKED += 1;
      else if (u.isActive) statusCounts.ACTIVE += 1;
      else statusCounts.INACTIVE += 1;
    }

    const tableWhere = this.applyUserTableFilters(baseWhere, query);
    const orderBy = this.buildUserOrderBy(query.sortBy, query.sortDir);

    const [tableTotal, rows] = await Promise.all([
      this.prisma.user.count({ where: tableWhere }),
      this.prisma.user.findMany({
        where: tableWhere,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          employee: { include: { department: true } },
          userRoles: {
            include: {
              role: true,
              departmentScope: true,
            },
          },
        },
      }),
    ]);

    return {
      appliedScope,
      payload: {
        kpis: [
          { key: 'total', labelKey: 'users.kpis.total', value: totalUsers, unit: 'count' },
          {
            key: 'active',
            labelKey: 'users.kpis.active',
            value: activeUsers,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'ACTIVE',
          },
          {
            key: 'locked',
            labelKey: 'users.kpis.locked',
            value: lockedUsers,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'LOCKED',
          },
          {
            key: 'mfaEnabled',
            labelKey: 'users.kpis.mfaEnabled',
            value: mfaEnabledUsers,
            unit: 'count',
          },
        ],
        charts: {
          byDepartment: Array.from(deptCounts.values()).map((d) => ({
            key: d.code,
            label: d.code,
            labelLo: d.nameLo,
            labelEn: d.nameEn,
            value: d.value,
          })),
          byStatus: [
            { key: 'ACTIVE', label: 'ACTIVE', value: statusCounts.ACTIVE },
            { key: 'LOCKED', label: 'LOCKED', value: statusCounts.LOCKED },
            { key: 'INACTIVE', label: 'INACTIVE', value: statusCounts.INACTIVE },
          ],
        },
        table: {
          items: rows.map((r) => this.mapUserRow(r)),
          total: tableTotal,
          page: query.page,
          pageSize: query.pageSize,
        },
        departments,
      },
    };
  }

  async exportUsers(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = exportRequestSchema.parse(rawBody);
    const { where: scopeWhere } = this.scopeAuth.buildUserListWhere(
      auth,
      'admin:users:export',
      dto.departmentId,
    );
    const tableWhere = this.applyUserTableFilters({ AND: [scopeWhere, { deletedAt: null }] }, dto);

    const rows = await this.prisma.user.findMany({
      where: tableWhere,
      orderBy: { createdAt: 'desc' },
      take: 2000,
      include: {
        employee: { include: { department: true } },
        userRoles: { include: { role: true, departmentScope: true } },
      },
    });

    const mapped = rows.map((r) => this.mapUserRow(r));
    return this.exportService.generateExport<UserRowDto>({
      auth,
      moduleCode: 'M15',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານບັນຊີຜູ້ໃຊ້ລະບົບ M-Office (LHSE)',
      titleEn: 'M-Office Users Directory Report (LHSE)',
      filters: {
        departmentId: dto.departmentId ?? null,
        crossFilterKey: dto.crossFilterKey ?? null,
        crossFilterValue: dto.crossFilterValue ?? null,
        search: dto.search ?? null,
      },
      rows: mapped,
      correlationId,
      columns: [
        { headerLo: 'ຊື່ຜູ້ໃຊ້', headerEn: 'Username', width: 20, value: (r) => r.username },
        {
          headerLo: 'ຊື່ສະແດງ',
          headerEn: 'Display Name',
          width: 28,
          value: (r) => (dto.locale === 'lo' ? r.displayNameLo : r.displayNameEn),
        },
        {
          headerLo: 'ພະແນກ',
          headerEn: 'Department',
          width: 18,
          value: (r) => r.departmentCode ?? '-',
        },
        {
          headerLo: 'ບົດບາດ',
          headerEn: 'Roles',
          width: 28,
          value: (r) => r.roles.map((role) => role.roleCode).join(', '),
        },
        {
          headerLo: 'ສະຖານະ',
          headerEn: 'Status',
          width: 14,
          value: (r) => (r.isLocked ? 'LOCKED' : r.isActive ? 'ACTIVE' : 'INACTIVE'),
        },
        {
          headerLo: 'MFA',
          headerEn: 'MFA',
          width: 10,
          value: (r) => (r.mfaEnabled ? 'ON' : 'OFF'),
        },
      ],
    });
  }

  async getUserById(auth: AuthContext, userId: string): Promise<UserRowDto> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        employee: { include: { department: true } },
        userRoles: { include: { role: true, departmentScope: true } },
      },
    });
    if (!user) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        messageKey: 'errors.users.notFound',
        message: 'User not found.',
      });
    }

    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:view', user);
    return this.mapUserRow(user);
  }

  async createUser(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<UserRowDto> {
    const dto = createUserSchema.parse(rawBody);
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'admin:users:create', dto.departmentId);

    const roleIds = dto.roleAssignments.map((r) => r.roleId);
    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds }, isActive: true },
    });
    if (roles.length !== new Set(roleIds).size) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.roles.invalidSelection',
        message: 'One or more selected roles are invalid.',
      });
    }

    this.scopeAuth.assertCanManageRoleCode(
      auth,
      roles.map((r) => r.code),
    );

    const dept = await this.prisma.department.findUnique({ where: { id: dto.departmentId } });
    if (!dept || dept.deletedAt) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.departments.notFound',
        message: 'Department not found.',
      });
    }

    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: dto.username, mode: 'insensitive' } },
          { email: { equals: dto.email, mode: 'insensitive' } },
        ],
      },
    });
    if (existing) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        messageKey: 'errors.users.duplicate',
        message: 'Username or email already exists.',
      });
    }

    const passwordHash = dto.initialPassword
      ? await hashPasswordArgon2id(dto.initialPassword)
      : null;

    const createdUser = await this.prisma.$transaction(async (tx) => {
      const empCode = `USR-${Date.now().toString(36).toUpperCase()}`;
      const employee = await tx.employee.create({
        data: {
          employeeCode: empCode,
          fullNameLo: dto.displayNameLo,
          fullNameEn: dto.displayNameEn,
          workEmail: dto.email,
          departmentId: dto.departmentId,
          isDemoRecord: false,
        },
      });

      const user = await tx.user.create({
        data: {
          employeeId: employee.id,
          username: dto.username,
          email: dto.email,
          displayNameLo: dto.displayNameLo,
          displayNameEn: dto.displayNameEn,
          passwordHash,
          passwordUpdatedAt: passwordHash ? new Date() : null,
          mustChangePassword: !passwordHash,
          isActive: Boolean(passwordHash),
        },
      });

      for (const ra of dto.roleAssignments) {
        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: ra.roleId,
            departmentScopeId: ra.departmentScopeId ?? null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'USER_CREATED',
          entityType: 'User',
          entityId: user.id,
          correlationId,
          metadataJson: { username: user.username, departmentCode: dept.code },
        },
      });

      return tx.user.findUniqueOrThrow({
        where: { id: user.id },
        include: {
          employee: { include: { department: true } },
          userRoles: { include: { role: true, departmentScope: true } },
        },
      });
    });

    this.sseService.emit({
      module: 'M15',
      event: 'admin.user.created',
      departmentId: dto.departmentId,
    });

    return this.mapUserRow(createdUser);
  }

  async updateUser(
    auth: AuthContext,
    userId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<UserRowDto> {
    const dto = updateUserSchema.parse(rawBody);
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        employee: { include: { department: true } },
        userRoles: { include: { role: true } },
      },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }

    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:update', target);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );
    if (dto.departmentId) {
      this.scopeAuth.assertDepartmentFilterAllowed(auth, 'admin:users:update', dto.departmentId);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          ...(dto.email ? { email: dto.email } : {}),
          ...(dto.displayNameLo ? { displayNameLo: dto.displayNameLo } : {}),
          ...(dto.displayNameEn ? { displayNameEn: dto.displayNameEn } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      if (target.employeeId && (dto.departmentId || dto.displayNameLo || dto.displayNameEn)) {
        await tx.employee.update({
          where: { id: target.employeeId },
          data: {
            ...(dto.departmentId ? { departmentId: dto.departmentId } : {}),
            ...(dto.displayNameLo ? { fullNameLo: dto.displayNameLo } : {}),
            ...(dto.displayNameEn ? { fullNameEn: dto.displayNameEn } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'USER_UPDATED',
          entityType: 'User',
          entityId: userId,
          correlationId,
          metadataJson: dto as never,
        },
      });

      return tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: {
          employee: { include: { department: true } },
          userRoles: { include: { role: true, departmentScope: true } },
        },
      });
    });

    this.sseService.emit({ module: 'M15', event: 'admin.user.updated' });
    return this.mapUserRow(updated);
  }

  async assignUserRoles(
    auth: AuthContext,
    userId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<UserRowDto> {
    if (userId === auth.userId) {
      throw new ForbiddenException({
        code: 'RBAC_PRIVILEGE_ESCALATION',
        messageKey: 'errors.rbac.cannotModifyOwnRoles',
        message: 'Users cannot modify their own assigned roles.',
      });
    }

    const dto = assignUserRolesSchema.parse(rawBody);
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        employee: true,
        userRoles: { include: { role: true } },
      },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }

    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:assign', target);
    // Block non-SUPER_ADMIN from touching SUPER_ADMIN targets or granting SUPER_ADMIN
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );

    const newRoleIds = dto.roleAssignments.map((r) => r.roleId);
    const newRoles = await this.prisma.role.findMany({
      where: { id: { in: newRoleIds }, isActive: true },
    });
    if (newRoles.length !== new Set(newRoleIds).size) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid role selection.',
      });
    }
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      newRoles.map((r) => r.code),
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId } });
      for (const ra of dto.roleAssignments) {
        await tx.userRole.create({
          data: {
            userId,
            roleId: ra.roleId,
            departmentScopeId: ra.departmentScopeId ?? null,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'USER_ROLES_UPDATED',
          entityType: 'User',
          entityId: userId,
          correlationId,
          metadataJson: { roles: newRoles.map((r) => r.code) },
        },
      });
      await tx.securityEvent.create({
        data: {
          userId,
          usernameAttempt: target.username,
          eventType: 'RBAC_USER_ROLES_UPDATED',
          severity: SecuritySeverity.MEDIUM,
          correlationId,
          detailsJson: { actorUserId: auth.userId, roles: newRoles.map((r) => r.code) },
        },
      });

      return tx.user.findUniqueOrThrow({
        where: { id: userId },
        include: {
          employee: { include: { department: true } },
          userRoles: { include: { role: true, departmentScope: true } },
        },
      });
    });

    this.sseService.emit({ module: 'M15', event: 'admin.user.roles_updated' });
    this.sseService.emit({ module: 'M14', event: 'security.rbac.updated' });
    await this.notificationsService
      .createForUser({
        userId,
        moduleCode: 'M15',
        titleLo: 'ບົດບາດ RBAC ຂອງທ່ານຖືກປັບປຸງ',
        titleEn: 'Your RBAC Roles Were Updated',
        messageLo: `ບົດບາດໃໝ່: ${newRoles.map((r) => r.code).join(', ')}`,
        messageEn: `Assigned roles: ${newRoles.map((r) => r.code).join(', ')}`,
        severity: SecuritySeverity.MEDIUM,
        linkRoute: '/ess/security',
      })
      .catch(() => undefined);
    return this.mapUserRow(updated);
  }

  async lockUser(auth: AuthContext, userId: string, rawBody: unknown, correlationId: string) {
    if (userId === auth.userId) {
      throw new ForbiddenException({
        code: 'RBAC_SELF_ACTION_FORBIDDEN',
        message: 'Cannot lock your own account.',
      });
    }
    const dto = lockUserSchema.parse(rawBody);
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { employee: true, userRoles: { include: { role: true } } },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }
    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:manage', target);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );

    const activeSessions = await this.prisma.userSession.findMany({
      where: { userId, revokedAt: null },
      select: { id: true },
    });

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { isLocked: true, lockedReason: dto.reason },
      }),
      this.prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'ACCOUNT_LOCKED_BY_ADMIN' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'USER_LOCKED',
          entityType: 'User',
          entityId: userId,
          correlationId,
          metadataJson: { reason: dto.reason },
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId,
          usernameAttempt: target.username,
          eventType: 'ADMIN_USER_LOCKED',
          severity: SecuritySeverity.HIGH,
          correlationId,
          detailsJson: { actorUserId: auth.userId, reason: dto.reason },
        },
      }),
    ]);

    for (const s of activeSessions) {
      await this.redisService
        .getClient()
        .setex(`session:revoked:${s.id}`, 3600, '1')
        .catch(() => undefined);
    }

    this.sseService.emit({ module: 'M15', event: 'admin.user.locked' });
    this.sseService.emit({ module: 'M14', event: 'security.user.locked' });
    return { locked: true };
  }

  async unlockUser(auth: AuthContext, userId: string, correlationId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { employee: true, userRoles: { include: { role: true } } },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }
    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:manage', target);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          isLocked: false,
          lockedReason: null,
          lockedUntil: null,
          failedAttempts: 0,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'USER_UNLOCKED',
          entityType: 'User',
          entityId: userId,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId,
          usernameAttempt: target.username,
          eventType: 'ADMIN_USER_UNLOCKED',
          severity: SecuritySeverity.LOW,
          correlationId,
          detailsJson: { actorUserId: auth.userId },
        },
      }),
    ]);

    this.sseService.emit({ module: 'M15', event: 'admin.user.unlocked' });
    this.sseService.emit({ module: 'M14', event: 'security.user.unlocked' });
    await this.notificationsService
      .createForUser({
        userId,
        moduleCode: 'M15',
        titleLo: 'ບັນຊີຂອງທ່ານຖືກປົດລັອກແລ້ວ',
        titleEn: 'Your Account Was Unlocked',
        messageLo: 'ຜູ້ບໍລິຫານລະບົບໄດ້ປົດລັອກບັນຊີຂອງທ່ານແລ້ວ.',
        messageEn: 'An administrator has unlocked your account.',
        severity: SecuritySeverity.LOW,
        linkRoute: '/ess/security',
      })
      .catch(() => undefined);
    return { unlocked: true };
  }

  async issueUserToken(
    auth: AuthContext,
    userId: string,
    tokenType: AuthTokenType,
    correlationId: string,
  ) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { employee: true, userRoles: { include: { role: true } } },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }
    this.scopeAuth.assertCanAccessUserRecord(auth, 'admin:users:manage', target);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );

    const rawToken = generateOpaqueToken(24);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(
      Date.now() + (tokenType === AuthTokenType.ACTIVATION ? 24 * 3600_000 : 30 * 60_000),
    );

    await this.prisma.$transaction([
      this.prisma.authToken.create({
        data: {
          userId,
          tokenType,
          tokenHash,
          expiresAt,
          createdByUserId: auth.userId,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action:
            tokenType === AuthTokenType.ACTIVATION
              ? 'USER_ACTIVATION_TOKEN_ISSUED'
              : 'USER_RESET_TOKEN_ISSUED',
          entityType: 'User',
          entityId: userId,
          correlationId,
        },
      }),
    ]);

    return {
      token: rawToken,
      tokenType,
      expiresAtUtc: expiresAt.toISOString(),
    };
  }

  async listRoles(): Promise<RoleDto[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { code: 'asc' }],
      include: {
        _count: { select: { userRoles: true } },
        rolePermissions: {
          include: { permission: true },
        },
      },
    });

    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      nameLo: r.nameLo,
      nameEn: r.nameEn,
      defaultScope: r.defaultScope,
      isSystem: r.isSystem,
      isActive: r.isActive,
      userCount: r._count.userRoles,
      permissions: r.rolePermissions.map((rp) => ({
        permissionId: rp.permissionId,
        permissionCode: rp.permission.code,
        dataScope: rp.dataScope,
      })),
    }));
  }

  async createRole(auth: AuthContext, rawBody: unknown, correlationId: string): Promise<RoleDto> {
    const dto = createRoleSchema.parse(rawBody);
    this.scopeAuth.assertCanManageRoleCode(auth, [dto.code]);

    const existing = await this.prisma.role.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: 'Role code already exists.',
      });
    }

    const org = await this.prisma.organization.findFirstOrThrow({ where: { isActive: true } });

    const created = await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          organizationId: org.id,
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          defaultScope: dto.defaultScope,
          isSystem: false,
          isActive: dto.isActive,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'ROLE_CREATED',
          entityType: 'Role',
          entityId: role.id,
          correlationId,
          metadataJson: { code: role.code },
        },
      });

      return role;
    });

    return {
      id: created.id,
      code: created.code,
      nameLo: created.nameLo,
      nameEn: created.nameEn,
      defaultScope: created.defaultScope,
      isSystem: created.isSystem,
      isActive: created.isActive,
      userCount: 0,
      permissions: [],
    };
  }

  async updateRole(
    auth: AuthContext,
    roleId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<RoleDto> {
    const dto = updateRoleSchema.parse(rawBody);
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Role not found.' });
    }
    this.scopeAuth.assertCanManageRoleCode(auth, [role.code]);

    await this.prisma.$transaction([
      this.prisma.role.update({
        where: { id: roleId },
        data: {
          ...(dto.nameLo ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn ? { nameEn: dto.nameEn } : {}),
          ...(dto.defaultScope ? { defaultScope: dto.defaultScope } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'ROLE_UPDATED',
          entityType: 'Role',
          entityId: roleId,
          correlationId,
          metadataJson: dto as never,
        },
      }),
    ]);

    const roles = await this.listRoles();
    return roles.find((r) => r.id === roleId)!;
  }

  async listPermissions(): Promise<PermissionDto[]> {
    const perms = await this.prisma.permission.findMany({
      orderBy: [{ moduleCode: 'asc' }, { resource: 'asc' }, { action: 'asc' }],
    });
    return perms.map((p) => ({
      id: p.id,
      code: p.code,
      moduleCode: p.moduleCode,
      resource: p.resource,
      action: p.action,
      descriptionLo: p.descriptionLo,
      descriptionEn: p.descriptionEn,
    }));
  }

  async updateRolePermissions(
    auth: AuthContext,
    roleId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<RoleDto> {
    const dto = updateRolePermissionsSchema.parse(rawBody);
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Role not found.' });
    }

    this.scopeAuth.assertCanManageRoleCode(auth, [role.code]);

    const permIds = dto.grants.map((g) => g.permissionId);
    if (permIds.length > 0) {
      const count = await this.prisma.permission.count({ where: { id: { in: permIds } } });
      if (count !== new Set(permIds).size) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'One or more invalid permission IDs.',
        });
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      if (dto.grants.length > 0) {
        await tx.rolePermission.createMany({
          data: dto.grants.map((g) => ({
            roleId,
            permissionId: g.permissionId,
            dataScope: g.dataScope,
          })),
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M15',
          action: 'ROLE_PERMISSIONS_UPDATED',
          entityType: 'Role',
          entityId: roleId,
          correlationId,
          metadataJson: { roleCode: role.code, grantsCount: dto.grants.length },
        },
      });
      await tx.securityEvent.create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType: 'RBAC_MATRIX_UPDATED',
          severity: SecuritySeverity.MEDIUM,
          correlationId,
          detailsJson: { roleCode: role.code, grantsCount: dto.grants.length },
        },
      });
    });

    this.sseService.emit({ module: 'M14', event: 'security.rbac.updated' });
    const roles = await this.listRoles();
    return roles.find((r) => r.id === roleId)!;
  }

  async listDepartments(auth: AuthContext) {
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      auth.permissionMap.has('admin:users:view') ? 'admin:users:view' : 'ess:self:view',
      null,
    );

    return this.prisma.department.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
      },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true,
        code: true,
        nameLo: true,
        nameEn: true,
        sortOrder: true,
        isActive: true,
      },
    });
  }

  private applyUserTableFilters(
    baseWhere: Prisma.UserWhereInput,
    query: {
      search?: string;
      crossFilterKey?: string;
      crossFilterValue?: string;
      from?: string;
      to?: string;
    },
  ): Prisma.UserWhereInput {
    const clauses: Prisma.UserWhereInput[] = [baseWhere];

    if (query.search?.trim()) {
      const q = query.search.trim();
      clauses.push({
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
          { displayNameLo: { contains: q, mode: 'insensitive' } },
          { displayNameEn: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    if (query.crossFilterKey === 'departmentCode' && query.crossFilterValue) {
      clauses.push({
        employee: { department: { code: query.crossFilterValue } },
      });
    } else if (query.crossFilterKey === 'status' && query.crossFilterValue) {
      if (query.crossFilterValue === 'LOCKED') {
        clauses.push({
          OR: [{ isLocked: true }, { lockedUntil: { gt: new Date() } }],
        });
      } else if (query.crossFilterValue === 'ACTIVE') {
        clauses.push({ isActive: true, isLocked: false });
      } else if (query.crossFilterValue === 'INACTIVE') {
        clauses.push({ isActive: false });
      }
    }

    if (query.from) {
      clauses.push({ createdAt: { gte: new Date(`${query.from}T00:00:00+07:00`) } });
    }
    if (query.to) {
      clauses.push({ createdAt: { lte: new Date(`${query.to}T23:59:59.999+07:00`) } });
    }

    return { AND: clauses };
  }

  private buildUserOrderBy(
    sortBy?: string,
    sortDir: 'asc' | 'desc' = 'desc',
  ): Prisma.UserOrderByWithRelationInput {
    switch (sortBy) {
      case 'username':
        return { username: sortDir };
      case 'displayName':
        return { displayNameEn: sortDir };
      case 'lastLoginAt':
        return { lastLoginAt: sortDir };
      default:
        return { createdAt: sortDir };
    }
  }

  private mapUserRow(
    u: Prisma.UserGetPayload<{
      include: {
        employee: { include: { department: true } };
        userRoles: { include: { role: true; departmentScope: true } };
      };
    }>,
  ): UserRowDto {
    const locked = u.isLocked || (u.lockedUntil !== null && u.lockedUntil.getTime() > Date.now());
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      displayNameLo: u.displayNameLo,
      displayNameEn: u.displayNameEn,
      employeeId: u.employeeId,
      departmentId: u.employee?.departmentId ?? null,
      departmentCode: u.employee?.department.code ?? null,
      departmentNameLo: u.employee?.department.nameLo ?? null,
      departmentNameEn: u.employee?.department.nameEn ?? null,
      isActive: u.isActive,
      isLocked: locked,
      lockedReason: u.lockedReason,
      mfaEnabled: u.mfaEnabled,
      failedAttempts: u.failedAttempts,
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      createdAt: u.createdAt.toISOString(),
      roles: u.userRoles.map((ur) => ({
        roleId: ur.roleId,
        roleCode: ur.role.code,
        roleNameLo: ur.role.nameLo,
        roleNameEn: ur.role.nameEn,
        departmentScopeId: ur.departmentScopeId,
        departmentCode: ur.departmentScope?.code ?? null,
      })),
    };
  }

  async getMasterUserHealthSummary(allowedDeptIds: string[] | null): Promise<{
    totalActiveUsers: number;
    lockedUsers: number;
    mfaCoveragePercent: number;
  }> {
    const now = new Date();
    const deptFilter: Prisma.UserWhereInput | undefined = allowedDeptIds
      ? { employee: { departmentId: { in: allowedDeptIds } } }
      : undefined;

    const [totalActiveUsers, lockedUsers, mfaEnabledUsers] = await Promise.all([
      this.prisma.user.count({
        where: {
          deletedAt: null,
          isActive: true,
          ...(deptFilter ?? {}),
        },
      }),
      this.prisma.user.count({
        where: {
          deletedAt: null,
          OR: [{ isLocked: true }, { lockedUntil: { gt: now } }],
          ...(deptFilter ?? {}),
        },
      }),
      this.prisma.user.count({
        where: {
          deletedAt: null,
          isActive: true,
          mfaEnabled: true,
          ...(deptFilter ?? {}),
        },
      }),
    ]);

    const mfaCoveragePercent =
      totalActiveUsers > 0 ? Math.round((mfaEnabledUsers / totalActiveUsers) * 1000) / 10 : 0;

    return {
      totalActiveUsers,
      lockedUsers,
      mfaCoveragePercent,
    };
  }

  async getOperationsStatus() {
    return this.systemConfig.getOperationsStatus();
  }

  async setMaintenanceMode(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const updated = await this.systemConfig.setMaintenanceMode(auth, rawBody, correlationId);
    this.sseService.emit({ module: 'M15', event: 'admin.maintenance.updated' });
    return updated;
  }

  async runMonitorCheck(auth: AuthContext, correlationId: string) {
    const status = await this.systemConfig.getOperationsStatus();
    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M15',
        action: 'SYSTEM_MONITOR_CHECK',
        entityType: 'SystemOperations',
        correlationId,
        metadataJson: {
          deploymentEnv: status.deploymentEnv,
          productionReady: status.productionReady,
          db: status.infrastructure.databaseStatus,
          redis: status.infrastructure.redisStatus,
          storage: status.infrastructure.storageStatus,
        },
      },
    });
    return status;
  }
}

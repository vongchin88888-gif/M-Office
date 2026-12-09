import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SecuritySeverity } from '@moffice/database';
import type {
  DataScope,
  DependencyStatus,
  Locale,
  ModuleCode,
  SecurityAuditDashboardPayload,
  SecurityAuditRowDto,
  UserSessionDto,
} from '@moffice/types';
import {
  dashboardQuerySchema,
  exportRequestSchema,
  securityAuditQuerySchema,
  type ApiEnv,
} from '@moffice/validation';
import type { Queue } from 'bullmq';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CacheService } from '../../platform/redis/cache.service';
import { FOUNDATION_QUEUE_NAME } from '../../platform/redis/foundation.processor';
import { RedisService } from '../../platform/redis/redis.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { AttendanceDeviceService } from '../attendance/attendance-device.service';
import { BackupService } from './backup.service';

@Injectable()
export class SecurityService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(PrivateStorageService) private readonly storageService: PrivateStorageService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(AttendanceDeviceService)
    private readonly attendanceDeviceService: AttendanceDeviceService,
    @Inject(BackupService) private readonly backupService: BackupService,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Optional() @InjectQueue(FOUNDATION_QUEUE_NAME) private readonly foundationQueue?: Queue,
  ) {}

  async listSessions(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{
    items: UserSessionDto[];
    total: number;
    page: number;
    pageSize: number;
    appliedScope: DataScope;
  }> {
    const query = dashboardQuerySchema.parse(rawQuery);
    const { where: userScopeWhere, appliedScope } = this.scopeAuth.buildUserListWhere(
      auth,
      'security:sessions:view',
      query.departmentId,
    );

    const clauses: Prisma.UserSessionWhereInput[] = [{ user: userScopeWhere }];
    if (query.crossFilterKey === 'status' && query.crossFilterValue === 'ACTIVE') {
      clauses.push({ revokedAt: null, expiresAt: { gt: new Date() } });
    } else if (query.crossFilterKey === 'status' && query.crossFilterValue === 'REVOKED') {
      clauses.push({ OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: new Date() } }] });
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      clauses.push({
        OR: [
          { ipAddress: { contains: q, mode: 'insensitive' } },
          { userAgent: { contains: q, mode: 'insensitive' } },
          { user: { username: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const where: Prisma.UserSessionWhereInput = { AND: clauses };
    const [total, sessions] = await Promise.all([
      this.prisma.userSession.count({ where }),
      this.prisma.userSession.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          user: {
            include: {
              employee: { include: { department: true } },
            },
          },
        },
      }),
    ]);

    return {
      appliedScope,
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: sessions.map((s) => ({
        id: s.id,
        userId: s.userId,
        username: s.user.username,
        displayNameLo: s.user.displayNameLo,
        displayNameEn: s.user.displayNameEn,
        departmentId: s.user.employee?.departmentId ?? null,
        departmentCode: s.user.employee?.department.code ?? null,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        lastActiveAt: s.lastActiveAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        revokedAt: s.revokedAt ? s.revokedAt.toISOString() : null,
        revokeReason: s.revokeReason,
        createdAt: s.createdAt.toISOString(),
        isCurrent: s.id === auth.sessionId,
      })),
    };
  }

  async revokeSession(auth: AuthContext, sessionId: string, correlationId: string) {
    const session = await this.prisma.userSession.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          include: {
            employee: true,
            userRoles: { include: { role: true } },
          },
        },
      },
    });
    if (!session) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Session not found.' });
    }

    this.scopeAuth.assertCanAccessUserRecord(auth, 'security:sessions:manage', session.user);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      session.user.userRoles.map((ur) => ur.role.code),
    );

    await this.prisma.$transaction([
      this.prisma.userSession.update({
        where: { id: sessionId },
        data: { revokedAt: new Date(), revokeReason: 'ADMIN_REVOKED' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'SESSION_ADMIN_REVOKED',
          entityType: 'UserSession',
          entityId: sessionId,
          correlationId,
          metadataJson: { targetUserId: session.userId },
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: session.userId,
          usernameAttempt: session.user.username,
          eventType: 'ADMIN_SESSION_REVOKED',
          severity: SecuritySeverity.MEDIUM,
          correlationId,
          detailsJson: { actorUserId: auth.userId, sessionId },
        },
      }),
    ]);

    await this.redisService
      .getClient()
      .setex(`session:revoked:${sessionId}`, 3600, '1')
      .catch(() => undefined);

    this.sseService.emit({ module: 'M14', event: 'security.session.revoked' });
    await this.cacheService.invalidatePrefix('m14:');
    return { revoked: true };
  }

  async revokeAllUserSessions(auth: AuthContext, userId: string, correlationId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { employee: true, userRoles: { include: { role: true } } },
    });
    if (!target) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'User not found.' });
    }
    this.scopeAuth.assertCanAccessUserRecord(auth, 'security:sessions:manage', target);
    this.scopeAuth.assertCanManageRoleCode(
      auth,
      target.userRoles.map((ur) => ur.role.code),
    );

    const active = await this.prisma.userSession.findMany({
      where: { userId, revokedAt: null },
      select: { id: true },
    });

    await this.prisma.$transaction([
      this.prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'ADMIN_BULK_REVOKED' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'USER_ALL_SESSIONS_REVOKED',
          entityType: 'User',
          entityId: userId,
          correlationId,
          metadataJson: { count: active.length },
        },
      }),
    ]);

    for (const s of active) {
      await this.redisService
        .getClient()
        .setex(`session:revoked:${s.id}`, 3600, '1')
        .catch(() => undefined);
    }

    this.sseService.emit({ module: 'M14', event: 'security.session.revoked' });
    await this.cacheService.invalidatePrefix('m14:');
    return { revokedCount: active.length };
  }

  async getAuditDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: SecurityAuditDashboardPayload; appliedScope: DataScope }> {
    const query = securityAuditQuerySchema.parse(rawQuery);
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'security:audit:audit',
      query.departmentId,
    );
    const canManageBackups =
      auth.roleCodes.includes('SUPER_ADMIN') || auth.permissionMap.has('security:backup:manage');
    const deptKey = allowedDepartmentIds ? allowedDepartmentIds.join(',') : 'ALL';
    const cacheKey = [
      'm14:dash',
      appliedScope,
      deptKey,
      query.sourceFilter ?? 'ALL',
      query.from ?? '',
      query.to ?? '',
      query.sortBy ?? '',
      query.crossFilterKey ?? '',
      query.crossFilterValue ?? '',
      query.search ?? '',
      query.sortDir,
      query.page,
      query.pageSize,
      canManageBackups ? '1' : '0',
    ].join(':');

    return this.cacheService.getOrSetJson(cacheKey, 10, async () => {
      const now = new Date();
      const last24h = new Date(now.getTime() - 24 * 3600_000);
      const rangeStart = query.from
        ? new Date(`${query.from}T00:00:00+07:00`)
        : new Date(now.getTime() - 14 * 86_400_000);
      const rangeEnd = query.to ? new Date(`${query.to}T23:59:59.999+07:00`) : now;

      const deptUserFilter: Prisma.UserWhereInput | undefined = allowedDepartmentIds
        ? { employee: { departmentId: { in: allowedDepartmentIds } } }
        : undefined;

      const [
        activeSessions,
        loginSuccess24h,
        loginFailed24h,
        lockedAccounts,
        highSeverityEvents,
        auditLogs24h,
        recentAuditRows,
        scopedUsersTotal,
        scopedUsersMfa,
        departments,
        timelineEvents,
        backupStatus,
      ] = await Promise.all([
        this.prisma.userSession.count({
          where: {
            revokedAt: null,
            expiresAt: { gt: now },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            eventType: 'AUTH_LOGIN_SUCCESS',
            occurredAt: { gte: last24h },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            eventType: { in: ['AUTH_LOGIN_FAILED', 'AUTH_LOGIN_BLOCKED_LOCKED'] },
            occurredAt: { gte: last24h },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.user.count({
          where: {
            deletedAt: null,
            OR: [{ isLocked: true }, { lockedUntil: { gt: now } }],
            ...(deptUserFilter ?? {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            severity: { in: [SecuritySeverity.HIGH, SecuritySeverity.CRITICAL] },
            occurredAt: { gte: rangeStart, lte: rangeEnd },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.auditLog.count({
          where: {
            occurredAt: { gte: last24h },
            ...(deptUserFilter ? { actorUser: deptUserFilter } : {}),
          },
        }),
        this.prisma.auditLog.findMany({
          where: {
            occurredAt: { gte: rangeStart, lte: rangeEnd },
            ...(deptUserFilter ? { actorUser: deptUserFilter } : {}),
          },
          orderBy: { occurredAt: 'desc' },
          take: 12,
          include: {
            actorUser: { select: { username: true } },
          },
        }),
        this.prisma.user.count({
          where: {
            deletedAt: null,
            isActive: true,
            ...(deptUserFilter ?? {}),
          },
        }),
        this.prisma.user.count({
          where: {
            deletedAt: null,
            isActive: true,
            mfaEnabled: true,
            ...(deptUserFilter ?? {}),
          },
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
        this.prisma.securityEvent.findMany({
          where: {
            occurredAt: { gte: rangeStart, lte: rangeEnd },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
          select: {
            eventType: true,
            severity: true,
            occurredAt: true,
          },
        }),
        this.backupService.getBackupSummary(),
      ]);

      const dayBuckets = new Map<string, { success: number; failed: number }>();
      const totalPerDay = new Map<string, number>();
      const severityBuckets: Record<SecuritySeverity, number> = {
        LOW: 0,
        MEDIUM: 0,
        HIGH: 0,
        CRITICAL: 0,
      };
      const severityOrder: Record<SecuritySeverity, number> = {
        LOW: 0,
        MEDIUM: 1,
        HIGH: 2,
        CRITICAL: 3,
      };
      const hourSeverityMap = new Map<string, number>();
      const eventTypeCounts = new Map<string, number>();

      for (const evt of timelineEvents) {
        const dateStr = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Vientiane',
        }).format(evt.occurredAt);
        const bucket = dayBuckets.get(dateStr) ?? { success: 0, failed: 0 };
        if (evt.eventType === 'AUTH_LOGIN_SUCCESS') bucket.success += 1;
        if (evt.eventType.includes('FAILED') || evt.eventType.includes('LOCKED')) {
          bucket.failed += 1;
        }
        dayBuckets.set(dateStr, bucket);
        totalPerDay.set(dateStr, (totalPerDay.get(dateStr) ?? 0) + 1);

        const hourPart = Number(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Vientiane',
            hour: '2-digit',
            hour12: false,
          }).format(evt.occurredAt),
        );
        const hourSlot = Math.min(5, Math.floor((Number.isFinite(hourPart) ? hourPart : 0) / 4));
        const sevIdx = severityOrder[evt.severity];
        const hmKey = `${hourSlot}:${sevIdx}`;
        hourSeverityMap.set(hmKey, (hourSeverityMap.get(hmKey) ?? 0) + 1);

        severityBuckets[evt.severity] += 1;
        eventTypeCounts.set(evt.eventType, (eventTypeCounts.get(evt.eventType) ?? 0) + 1);
      }

      const heatmapByHourSeverity: Array<[number, number, number]> = [];
      for (let h = 0; h < 6; h += 1) {
        for (let s = 0; s < 4; s += 1) {
          heatmapByHourSeverity.push([h, s, hourSeverityMap.get(`${h}:${s}`) ?? 0]);
        }
      }
      const mfaCoveragePercent =
        scopedUsersTotal > 0 ? Math.round((scopedUsersMfa / scopedUsersTotal) * 100) : 0;

      const isSecurityFilterOnly =
        query.crossFilterKey === 'severity' ||
        query.crossFilterKey === 'eventType' ||
        query.sourceFilter === 'SECURITY_EVENT';
      const effectiveSourceFilter = isSecurityFilterOnly
        ? 'SECURITY_EVENT'
        : query.crossFilterKey === 'sourceFilter' && query.crossFilterValue === 'AUDIT_LOG'
          ? 'AUDIT_LOG'
          : query.sourceFilter;

      const eventWhere: Prisma.SecurityEventWhereInput = {
        occurredAt: { gte: rangeStart, lte: rangeEnd },
        ...(deptUserFilter ? { user: deptUserFilter } : {}),
        ...(query.crossFilterKey === 'severity' && query.crossFilterValue
          ? { severity: query.crossFilterValue as SecuritySeverity }
          : {}),
        ...(query.crossFilterKey === 'eventType' && query.crossFilterValue
          ? { eventType: query.crossFilterValue }
          : {}),
        ...(query.search?.trim()
          ? {
              OR: [
                { eventType: { contains: query.search.trim(), mode: 'insensitive' } },
                { usernameAttempt: { contains: query.search.trim(), mode: 'insensitive' } },
                { ipAddress: { contains: query.search.trim(), mode: 'insensitive' } },
                { correlationId: { contains: query.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const auditWhere: Prisma.AuditLogWhereInput = {
        occurredAt: { gte: rangeStart, lte: rangeEnd },
        ...(deptUserFilter ? { actorUser: deptUserFilter } : {}),
        ...(query.search?.trim()
          ? {
              OR: [
                { action: { contains: query.search.trim(), mode: 'insensitive' } },
                { moduleCode: { contains: query.search.trim(), mode: 'insensitive' } },
                { entityType: { contains: query.search.trim(), mode: 'insensitive' } },
                { correlationId: { contains: query.search.trim(), mode: 'insensitive' } },
                { actorUser: { username: { contains: query.search.trim(), mode: 'insensitive' } } },
              ],
            }
          : {}),
      };

      let items: SecurityAuditRowDto[] = [];
      let tableTotal = 0;

      if (effectiveSourceFilter === 'SECURITY_EVENT') {
        const [cnt, rows] = await Promise.all([
          this.prisma.securityEvent.count({ where: eventWhere }),
          this.prisma.securityEvent.findMany({
            where: eventWhere,
            orderBy: { occurredAt: query.sortDir },
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: {
              user: {
                include: {
                  employee: { include: { department: true } },
                },
              },
            },
          }),
        ]);
        tableTotal = cnt;
        items = rows.map((e) => ({
          id: e.id,
          source: 'SECURITY_EVENT',
          eventType: e.eventType,
          severity: e.severity,
          actorUserId: e.userId,
          username: e.user?.username ?? e.usernameAttempt ?? null,
          departmentCode: e.user?.employee?.department.code ?? null,
          ipAddress: e.ipAddress,
          correlationId: e.correlationId,
          occurredAt: e.occurredAt.toISOString(),
          detailsSummary: e.detailsJson ? JSON.stringify(e.detailsJson) : '-',
        }));
      } else if (effectiveSourceFilter === 'AUDIT_LOG') {
        const [cnt, rows] = await Promise.all([
          this.prisma.auditLog.count({ where: auditWhere }),
          this.prisma.auditLog.findMany({
            where: auditWhere,
            orderBy: { occurredAt: query.sortDir },
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: {
              actorUser: {
                include: {
                  employee: { include: { department: true } },
                },
              },
            },
          }),
        ]);
        tableTotal = cnt;
        items = rows.map((a) => ({
          id: a.id,
          source: 'AUDIT_LOG',
          eventType: `${a.moduleCode}:${a.action}`,
          severity: SecuritySeverity.LOW,
          actorUserId: a.actorUserId,
          username: a.actorUser?.username ?? a.actorRole ?? null,
          departmentCode: a.actorUser?.employee?.department.code ?? null,
          ipAddress: a.ipAddress,
          correlationId: a.correlationId,
          occurredAt: a.occurredAt.toISOString(),
          detailsSummary: `${a.entityType}${a.entityId ? ` (${a.entityId.slice(0, 8)}...)` : ''}`,
        }));
      } else {
        const fetchWindow = query.page * query.pageSize;
        const [secCnt, auditCnt, secRows, auditRows] = await Promise.all([
          this.prisma.securityEvent.count({ where: eventWhere }),
          this.prisma.auditLog.count({ where: auditWhere }),
          this.prisma.securityEvent.findMany({
            where: eventWhere,
            orderBy: { occurredAt: query.sortDir },
            take: fetchWindow,
            include: {
              user: { include: { employee: { include: { department: true } } } },
            },
          }),
          this.prisma.auditLog.findMany({
            where: auditWhere,
            orderBy: { occurredAt: query.sortDir },
            take: fetchWindow,
            include: {
              actorUser: { include: { employee: { include: { department: true } } } },
            },
          }),
        ]);
        tableTotal = secCnt + auditCnt;
        const merged: SecurityAuditRowDto[] = [
          ...secRows.map((e) => ({
            id: e.id,
            source: 'SECURITY_EVENT' as const,
            eventType: e.eventType,
            severity: e.severity,
            actorUserId: e.userId,
            username: e.user?.username ?? e.usernameAttempt ?? null,
            departmentCode: e.user?.employee?.department.code ?? null,
            ipAddress: e.ipAddress,
            correlationId: e.correlationId,
            occurredAt: e.occurredAt.toISOString(),
            detailsSummary: e.detailsJson ? JSON.stringify(e.detailsJson) : '-',
          })),
          ...auditRows.map((a) => ({
            id: a.id,
            source: 'AUDIT_LOG' as const,
            eventType: `${a.moduleCode}:${a.action}`,
            severity: SecuritySeverity.LOW,
            actorUserId: a.actorUserId,
            username: a.actorUser?.username ?? a.actorRole ?? null,
            departmentCode: a.actorUser?.employee?.department.code ?? null,
            ipAddress: a.ipAddress,
            correlationId: a.correlationId,
            occurredAt: a.occurredAt.toISOString(),
            detailsSummary: `${a.entityType}${a.entityId ? ` (${a.entityId.slice(0, 8)}...)` : ''}`,
          })),
        ];
        merged.sort((a, b) =>
          query.sortDir === 'asc'
            ? a.occurredAt.localeCompare(b.occurredAt)
            : b.occurredAt.localeCompare(a.occurredAt),
        );
        items = merged.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
      }

      const integrationHealth = await this.collectIntegrationHealth(allowedDepartmentIds);

      return {
        appliedScope,
        payload: {
          canManageBackups,
          kpis: [
            {
              key: 'activeSessions',
              labelKey: 'audit.kpis.activeSessions',
              value: activeSessions,
              unit: 'count',
            },
            {
              key: 'loginSuccess24h',
              labelKey: 'audit.kpis.loginSuccess24h',
              value: loginSuccess24h,
              unit: 'count',
              drillDownFilterKey: 'eventType',
              drillDownFilterValue: 'AUTH_LOGIN_SUCCESS',
            },
            {
              key: 'loginFailed24h',
              labelKey: 'audit.kpis.loginFailed24h',
              value: loginFailed24h,
              unit: 'count',
              drillDownFilterKey: 'eventType',
              drillDownFilterValue: 'AUTH_LOGIN_FAILED',
            },
            {
              key: 'lockedAccounts',
              labelKey: 'audit.kpis.lockedAccounts',
              value: lockedAccounts,
              unit: 'count',
            },
            {
              key: 'highSeverityEvents',
              labelKey: 'audit.kpis.highSeverityEvents',
              value: highSeverityEvents,
              unit: 'count',
              drillDownFilterKey: 'severity',
              drillDownFilterValue: 'HIGH',
            },
            {
              key: 'auditEvents24h',
              labelKey: 'audit.kpis.auditEvents24h',
              value: auditLogs24h,
              unit: 'count',
              drillDownFilterKey: 'sourceFilter',
              drillDownFilterValue: 'AUDIT_LOG',
            },
          ],
          charts: {
            authTimeline: Array.from(dayBuckets.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([date, counts]) => ({ date, ...counts })),
            bySeverity: (Object.keys(severityBuckets) as SecuritySeverity[]).map((sev) => ({
              key: sev,
              label: sev,
              value: severityBuckets[sev],
            })),
            byEventType: Array.from(eventTypeCounts.entries())
              .sort(([, a], [, b]) => b - a)
              .slice(0, 8)
              .map(([evt, count]) => ({
                key: evt,
                label: evt,
                value: count,
              })),
            mfaCoveragePercent,
            heatmapByHourSeverity,
            calendarDensity: Array.from(totalPerDay.entries()).sort(([a], [b]) =>
              a.localeCompare(b),
            ),
          },
          auditActivity: {
            totalAuditLogs24h: auditLogs24h,
            recentAuditLogs: recentAuditRows.map((a) => ({
              id: a.id,
              occurredAtUtc: a.occurredAt.toISOString(),
              actorUsername: a.actorUser?.username ?? a.actorRole ?? null,
              moduleCode: a.moduleCode as ModuleCode,
              action: a.action,
              entityType: a.entityType,
              entityId: a.entityId,
              correlationId: a.correlationId,
            })),
          },
          integrationHealth,
          backupStatus,
          table: {
            items,
            total: tableTotal,
            page: query.page,
            pageSize: query.pageSize,
          },
          departments,
        },
      };
    });
  }

  private async collectIntegrationHealth(allowedDeptIds: string[] | null) {
    const healthKey = `m14:health:${allowedDeptIds?.join(',') ?? 'ALL'}`;
    return this.cacheService.getOrSetJson(healthKey, 15, async () => {
      const gatewayUrl = this.configService.get('GATEWAY_URL', { infer: true });
      const [dbUp, redisUp, queueUp, storageRes, deviceSummary, gwUp] = await Promise.all([
        this.prisma
          .ping()
          .then(() => 'up' as DependencyStatus)
          .catch(() => 'down' as DependencyStatus),
        this.redisService
          .ping()
          .then(() => 'up' as DependencyStatus)
          .catch(() => 'down' as DependencyStatus),
        (async (): Promise<DependencyStatus> => {
          if (!this.foundationQueue) return 'not_configured';
          try {
            await this.foundationQueue.getJobCounts('waiting', 'active', 'failed');
            return 'up';
          } catch {
            return 'down';
          }
        })(),
        this.storageService.checkHealth().then((r) => r.status),
        this.attendanceDeviceService.getMasterDeviceHealthSummary(allowedDeptIds).catch(() => ({
          totalDevices: 0,
          onlineOrStandbyDevices: 0,
          degradedDevices: 0,
          offlineDevices: 0,
        })),
        (async (): Promise<DependencyStatus> => {
          if (!gatewayUrl) return 'not_configured';
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 800);
            const res = await fetch(`${gatewayUrl.replace(/\/$/, '')}/health`, {
              signal: controller.signal,
            });
            clearTimeout(timer);
            return res.ok ? 'up' : 'degraded';
          } catch {
            return 'degraded';
          }
        })(),
      ]);

      return {
        databaseStatus: dbUp,
        redisStatus: redisUp,
        queueStatus: queueUp,
        storageStatus: storageRes,
        zktecoGatewayStatus: gwUp,
        deviceSummary: {
          total: deviceSummary.totalDevices,
          online: deviceSummary.onlineOrStandbyDevices,
          standby: 0,
          degraded: deviceSummary.degradedDevices,
          offline: deviceSummary.offlineDevices,
        },
      };
    });
  }

  async exportAuditLogs(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = exportRequestSchema.parse(rawBody);
    const { payload } = await this.getAuditDashboard(auth, {
      ...dto,
      page: 1,
      pageSize: 100,
    });

    return this.exportService.generateExport<SecurityAuditRowDto>({
      auth,
      moduleCode: 'M14',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານບັນທຶກກວດສອບຄວາມປອດໄພ (M14)',
      titleEn: 'Security & Authentication Audit Log Report (M14)',
      filters: {
        departmentId: dto.departmentId ?? null,
        from: dto.from ?? null,
        to: dto.to ?? null,
        crossFilterKey: dto.crossFilterKey ?? null,
        crossFilterValue: dto.crossFilterValue ?? null,
      },
      rows: payload.table.items,
      correlationId,
      columns: [
        { headerLo: 'ເວລາ', headerEn: 'Occurred At', width: 24, value: (r) => r.occurredAt },
        { headerLo: 'ປະເພດເຫດການ', headerEn: 'Event Type', width: 26, value: (r) => r.eventType },
        { headerLo: 'ລະດັບ', headerEn: 'Severity', width: 12, value: (r) => r.severity },
        { headerLo: 'ຜູ້ໃຊ້', headerEn: 'User', width: 20, value: (r) => r.username ?? '-' },
        { headerLo: 'IP', headerEn: 'IP Address', width: 18, value: (r) => r.ipAddress ?? '-' },
        { headerLo: 'ລາຍລະອຽດ', headerEn: 'Details', width: 32, value: (r) => r.detailsSummary },
      ],
    });
  }

  async getMasterSecuritySummary(params: {
    allowedDeptIds: string[] | null;
    rangeStart: Date;
    rangeEnd: Date;
  }): Promise<{
    activeSessions: number;
    loginSuccess24h: number;
    loginFailed24h: number;
    highSeverityEventsInRange: number;
  }> {
    const now = new Date();
    const last24h = new Date(now.getTime() - 24 * 3600_000);
    const deptUserFilter: Prisma.UserWhereInput | undefined = params.allowedDeptIds
      ? { employee: { departmentId: { in: params.allowedDeptIds } } }
      : undefined;

    const [activeSessions, loginSuccess24h, loginFailed24h, highSeverityEventsInRange] =
      await Promise.all([
        this.prisma.userSession.count({
          where: {
            revokedAt: null,
            expiresAt: { gt: now },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            eventType: 'AUTH_LOGIN_SUCCESS',
            occurredAt: { gte: last24h },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            eventType: { in: ['AUTH_LOGIN_FAILED', 'AUTH_LOGIN_BLOCKED_LOCKED'] },
            occurredAt: { gte: last24h },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
        this.prisma.securityEvent.count({
          where: {
            severity: { in: [SecuritySeverity.HIGH, SecuritySeverity.CRITICAL] },
            occurredAt: { gte: params.rangeStart, lte: params.rangeEnd },
            ...(deptUserFilter ? { user: deptUserFilter } : {}),
          },
        }),
      ]);

    return {
      activeSessions,
      loginSuccess24h,
      loginFailed24h,
      highSeverityEventsInRange,
    };
  }

  async getReportRowsForM13(params: {
    auth: AuthContext;
    departmentId?: string;
    m13AllowedDeptIds: string[] | null;
    from?: string;
    to?: string;
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      params.auth,
      'security:audit:audit',
      params.departmentId,
    );
    const effectiveDeptIds = params.m13AllowedDeptIds ?? allowedDepartmentIds;

    const now = new Date();
    const rangeStart = params.from
      ? new Date(`${params.from}T00:00:00.000+07:00`)
      : new Date(now.getTime() - 30 * 86_400_000);
    const rangeEnd = params.to ? new Date(`${params.to}T23:59:59.999+07:00`) : now;

    const deptUserFilter: Prisma.UserWhereInput | undefined = effectiveDeptIds
      ? { employee: { departmentId: { in: effectiveDeptIds } } }
      : undefined;

    const [securityEvents, auditLogs, exportLogs] = await Promise.all([
      this.prisma.securityEvent.findMany({
        where: {
          occurredAt: { gte: rangeStart, lte: rangeEnd },
          ...(deptUserFilter ? { user: deptUserFilter } : {}),
        },
        orderBy: { occurredAt: 'desc' },
        take: 1500,
        include: {
          user: {
            select: {
              username: true,
              employee: { select: { department: { select: { code: true } } } },
            },
          },
        },
      }),
      this.prisma.auditLog.findMany({
        where: {
          occurredAt: { gte: rangeStart, lte: rangeEnd },
          ...(deptUserFilter ? { actorUser: deptUserFilter } : {}),
        },
        orderBy: { occurredAt: 'desc' },
        take: 1500,
        include: {
          actorUser: {
            select: {
              username: true,
              employee: { select: { department: { select: { code: true } } } },
            },
          },
        },
      }),
      this.prisma.exportLog.findMany({
        where: {
          createdAt: { gte: rangeStart, lte: rangeEnd },
          ...(deptUserFilter ? { user: deptUserFilter } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        include: {
          user: {
            select: {
              username: true,
              employee: { select: { department: { select: { code: true } } } },
            },
          },
        },
      }),
    ]);

    const fmtTs = (d: Date) =>
      new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Vientiane',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(d);

    const combined: Array<{
      sortMs: number;
      row: Record<string, string | number | boolean | null>;
    }> = [
      ...securityEvents.map((e) => ({
        sortMs: e.occurredAt.getTime(),
        row: {
          occurredAtLocal: fmtTs(e.occurredAt),
          source: 'SECURITY_EVENT',
          eventOrAction: e.eventType,
          moduleCode: 'M14',
          actorUsername: e.user?.username ?? e.usernameAttempt ?? '-',
          departmentCode: e.user?.employee?.department.code ?? '-',
          severity: e.severity,
          ipAddress: e.ipAddress ?? '-',
          correlationId: e.correlationId ?? '-',
        },
      })),
      ...auditLogs.map((a) => ({
        sortMs: a.occurredAt.getTime(),
        row: {
          occurredAtLocal: fmtTs(a.occurredAt),
          source: 'AUDIT_LOG',
          eventOrAction: `${a.action} (${a.entityType})`,
          moduleCode: a.moduleCode,
          actorUsername: a.actorUser?.username ?? a.actorRole ?? '-',
          departmentCode: a.actorUser?.employee?.department.code ?? '-',
          severity: 'LOW',
          ipAddress: a.ipAddress ?? '-',
          correlationId: a.correlationId ?? '-',
        },
      })),
      ...exportLogs.map((x) => ({
        sortMs: x.createdAt.getTime(),
        row: {
          occurredAtLocal: fmtTs(x.createdAt),
          source: 'EXPORT_LOG',
          eventOrAction: `EXPORT_${x.format.toUpperCase()} (${x.rowCount} rows)`,
          moduleCode: x.moduleCode,
          actorUsername: x.user.username,
          departmentCode: x.user.employee?.department.code ?? '-',
          severity: 'LOW',
          ipAddress: '-',
          correlationId: x.correlationId ?? '-',
        },
      })),
    ];

    combined.sort((a, b) => b.sortMs - a.sortMs);
    return {
      appliedScope,
      rows: combined.slice(0, 5000).map((c) => c.row),
    };
  }
}

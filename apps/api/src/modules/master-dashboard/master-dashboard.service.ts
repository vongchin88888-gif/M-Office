import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ApprovalRequestType, DataScope, SecuritySeverity } from '@moffice/database';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  AttendanceStatusDto,
  DepartmentDto,
  Locale,
  MasterChartMetaDto,
  MasterDashboardPayload,
  MasterDashboardVariantDto,
  MasterFeedRowDto,
  MasterKpiCardDto,
  MasterModuleAvailabilityDto,
  MasterQuickActionDto,
  MasterSystemHealthDto,
  ModuleCode,
  TaskStatusCategoryDto,
} from '@moffice/types';
import { masterDashboardExportSchema, masterDashboardQuerySchema } from '@moffice/validation';
import type { Queue } from 'bullmq';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { FOUNDATION_QUEUE_NAME } from '../../platform/redis/foundation.processor';
import { CacheService } from '../../platform/redis/cache.service';
import { RedisService } from '../../platform/redis/redis.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { AdminService } from '../admin/admin.service';
import { ApprovalsDashboardService } from '../approvals/approvals-dashboard.service';
import { AttendanceDeviceService } from '../attendance/attendance-device.service';
import { AttendanceService } from '../attendance/attendance.service';
import { DocumentsDashboardService } from '../documents/documents-dashboard.service';
import { HrService } from '../hr/hr.service';
import { LeaveDashboardService } from '../leave/leave-dashboard.service';
import { MeetingsDashboardService } from '../meetings/meetings-dashboard.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import { SecurityService } from '../security/security.service';
import { TasksDashboardService } from '../tasks/tasks-dashboard.service';
import { VehiclesDashboardService } from '../vehicles/vehicles-dashboard.service';
import {
  computeAttendanceRateFormula,
  computePeriodComparison,
  computeTaskCompletionFormula,
  resolveMasterDateRange,
} from './master-kpi.util';

const REQUEST_TYPE_LABELS: Record<ApprovalRequestType, { lo: string; en: string }> = {
  LEAVE_REQUEST: { lo: 'ຄຳຂໍລາພັກ (M07)', en: 'Leave Requests (M07 Workflow)' },
  ATTENDANCE_CORRECTION: { lo: 'ແກ້ໄຂເວລາ (M03)', en: 'Attendance Corrections (M03)' },
  DOCUMENT_APPROVAL: { lo: 'ອະນຸມັດເອກະສານ (M05)', en: 'Document Approvals (M05)' },
  ASSET_TRANSFER: { lo: 'ໂອນຍ້າຍຊັບສິນ (M07)', en: 'Asset Transfers (M07 Workflow)' },
  VEHICLE_BOOKING: { lo: 'ຈອງລົດ (M07)', en: 'Vehicle Bookings (M07 Workflow)' },
  INTERNAL_REQUEST: { lo: 'ຄຳຂໍພາຍໃນ (M07)', en: 'Internal Requests (M07)' },
};

function formatTimeHmVientiane(d: Date | null): string | null {
  if (!d) return null;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Vientiane',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function parseVientianeDateRangeUtc(fromStr: string, toStr: string): { start: Date; end: Date } {
  return {
    start: new Date(`${fromStr}T00:00:00.000+07:00`),
    end: new Date(`${toStr}T23:59:59.999+07:00`),
  };
}

function parseDateOnlyUtc(dateStr: string): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function buildAvailabilityMeta(params: {
  moduleCode: ModuleCode;
  implemented: boolean;
  authorized: boolean;
  pendingOpenQuestions?: string[];
}): MasterModuleAvailabilityDto {
  const pending = params.pendingOpenQuestions ?? [];
  const statusCode = !params.authorized
    ? 'PERMISSION_RESTRICTED'
    : !params.implemented
      ? 'AWAITING_DOMAIN_PHASE'
      : 'ACTIVE';
  return {
    moduleCode: params.moduleCode,
    implemented: params.implemented,
    authorized: params.authorized,
    statusCode,
    pendingOpenQuestions: pending,
  };
}

function buildMeta(params: {
  implemented: boolean;
  authorized: boolean;
  pendingOpenQuestions?: string[];
}): MasterChartMetaDto {
  const pending = params.pendingOpenQuestions ?? [];
  const statusCode = !params.authorized
    ? 'PERMISSION_RESTRICTED'
    : !params.implemented
      ? 'AWAITING_DOMAIN_PHASE'
      : 'ACTIVE';
  return {
    available: params.implemented && params.authorized,
    authorized: params.authorized,
    statusCode,
    pendingOpenQuestions: pending,
  };
}

@Injectable()
export class MasterDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Inject(PrivateStorageService) private readonly storageService: PrivateStorageService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(HrService) private readonly hrService: HrService,
    @Inject(LeaveDashboardService) private readonly leaveDashboardService: LeaveDashboardService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(AttendanceDeviceService)
    private readonly attendanceDeviceService: AttendanceDeviceService,
    @Inject(DocumentsDashboardService)
    private readonly documentsDashboardService: DocumentsDashboardService,
    @Inject(TasksDashboardService) private readonly tasksDashboardService: TasksDashboardService,
    @Inject(ApprovalsDashboardService)
    private readonly approvalsDashboardService: ApprovalsDashboardService,
    @Inject(MeetingsDashboardService)
    private readonly meetingsDashboardService: MeetingsDashboardService,
    @Inject(VehiclesDashboardService)
    private readonly vehiclesDashboardService: VehiclesDashboardService,
    @Inject(SecurityService) private readonly securityService: SecurityService,
    @Inject(AdminService) private readonly adminService: AdminService,
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
    @Optional() @InjectQueue(FOUNDATION_QUEUE_NAME) private readonly queue?: Queue,
  ) {}

  private isSuperAdmin(auth: AuthContext): boolean {
    return auth.roleCodes.includes('SUPER_ADMIN');
  }

  private getGrant(
    auth: AuthContext,
    permissionCode: string,
  ): { dataScope: DataScope; departmentScopeIds: string[] } | null {
    if (this.isSuperAdmin(auth)) {
      return { dataScope: DataScope.GLOBAL, departmentScopeIds: [] };
    }
    return auth.permissionMap.get(permissionCode) ?? null;
  }

  private hasPerm(auth: AuthContext, permissionCode: string): boolean {
    return Boolean(this.getGrant(auth, permissionCode));
  }

  private async logDeniedAttempt(params: {
    auth: AuthContext;
    eventType: string;
    correlationId: string;
    details: Record<string, unknown>;
  }): Promise<void> {
    await this.prisma.securityEvent
      .create({
        data: {
          userId: params.auth.userId,
          usernameAttempt: params.auth.username,
          eventType: params.eventType,
          severity: SecuritySeverity.MEDIUM,
          correlationId: params.correlationId,
          detailsJson: params.details as never,
        },
      })
      .catch(() => undefined);
  }

  private async resolveVariantAndScope(params: {
    auth: AuthContext;
    requestedVariant?: MasterDashboardVariantDto;
    requestedDepartmentId?: string;
    correlationId: string;
  }): Promise<{
    activeVariant: MasterDashboardVariantDto;
    allowedVariants: MasterDashboardVariantDto[];
    appliedScope: DataScope;
    ownOnly: boolean;
    allowedDeptIds: string[] | null;
    requestedDeptId?: string;
    canExportForVariant: boolean;
  }> {
    const { auth } = params;
    const superAdmin = this.isSuperAdmin(auth);
    const masterGrant = this.getGrant(auth, 'master:dashboard:view');
    const isGlobalMaster = superAdmin || masterGrant?.dataScope === DataScope.GLOBAL;
    const isDeptOrGlobalMaster = isGlobalMaster || masterGrant?.dataScope === DataScope.DEPARTMENT;

    const canExecutive =
      isGlobalMaster &&
      (superAdmin ||
        (this.getGrant(auth, 'reports:analytics:view')?.dataScope === DataScope.GLOBAL &&
          this.getGrant(auth, 'tasks:item:view')?.dataScope === DataScope.GLOBAL));
    const canHr =
      isDeptOrGlobalMaster &&
      this.hasPerm(auth, 'hr:employee:view') &&
      this.hasPerm(auth, 'attendance:record:view');
    const canDeptHead = isDeptOrGlobalMaster;
    const canItHealth =
      isGlobalMaster &&
      (superAdmin ||
        this.hasPerm(auth, 'security:audit:audit') ||
        this.hasPerm(auth, 'admin:roles:view'));
    const canPersonal = this.hasPerm(auth, 'ess:self:view') || Boolean(masterGrant);

    const allowedVariants: MasterDashboardVariantDto[] = [];
    if (masterGrant?.dataScope === DataScope.DEPARTMENT) {
      if (canDeptHead) allowedVariants.push('DEPT_HEAD');
      if (canHr) allowedVariants.push('HR');
      if (canPersonal) allowedVariants.push('PERSONAL');
    } else {
      if (canExecutive) allowedVariants.push('EXECUTIVE');
      if (canHr && (this.hasPerm(auth, 'hr:pii:read') || !canItHealth)) {
        allowedVariants.push('HR');
      }
      if (canItHealth) allowedVariants.push('IT_HEALTH');
      if (canHr && !allowedVariants.includes('HR')) {
        allowedVariants.push('HR');
      }
      if (canDeptHead) allowedVariants.push('DEPT_HEAD');
      if (canPersonal) allowedVariants.push('PERSONAL');
    }

    if (allowedVariants.length === 0) {
      await this.logDeniedAttempt({
        auth,
        eventType: 'RBAC_MASTER_DASHBOARD_DENIED',
        correlationId: params.correlationId,
        details: { reason: 'No allowed dashboard variants' },
      });
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: 'Access to Master Dashboard is denied.',
      });
    }

    let activeVariant: MasterDashboardVariantDto;
    if (params.requestedVariant) {
      if (!allowedVariants.includes(params.requestedVariant)) {
        await this.logDeniedAttempt({
          auth,
          eventType: 'RBAC_MASTER_VARIANT_DENIED',
          correlationId: params.correlationId,
          details: {
            requestedVariant: params.requestedVariant,
            allowedVariants,
          },
        });
        throw new ForbiddenException({
          code: 'RBAC_PERMISSION_DENIED',
          message: `Dashboard variant ${params.requestedVariant} is not permitted for your account.`,
        });
      }
      activeVariant = params.requestedVariant;
    } else {
      activeVariant = allowedVariants[0]!;
    }

    const canExportForVariant =
      activeVariant === 'PERSONAL'
        ? this.hasPerm(auth, 'master:dashboard:export') || this.hasPerm(auth, 'ess:report:export')
        : this.hasPerm(auth, 'master:dashboard:export');

    if (activeVariant === 'PERSONAL') {
      if (params.requestedDepartmentId) {
        await this.logDeniedAttempt({
          auth,
          eventType: 'RBAC_MASTER_SCOPE_DENIED',
          correlationId: params.correlationId,
          details: {
            variant: 'PERSONAL',
            requestedDepartmentId: params.requestedDepartmentId,
          },
        });
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          message: 'Department filter is forbidden in Personal dashboard variant.',
        });
      }

      return {
        activeVariant,
        allowedVariants,
        appliedScope: DataScope.OWN,
        ownOnly: true,
        allowedDeptIds: auth.departmentId ? [auth.departmentId] : [],
        requestedDeptId: undefined,
        canExportForVariant,
      };
    }

    if (isGlobalMaster) {
      return {
        activeVariant,
        allowedVariants,
        appliedScope: params.requestedDepartmentId ? DataScope.DEPARTMENT : DataScope.GLOBAL,
        ownOnly: false,
        allowedDeptIds: params.requestedDepartmentId ? [params.requestedDepartmentId] : null,
        requestedDeptId: params.requestedDepartmentId,
        canExportForVariant,
      };
    }

    // DEPARTMENT scoped grant (e.g., DEPT_HEAD)
    const assignedDeptIds = Array.from(
      new Set([
        ...(masterGrant?.departmentScopeIds ?? []),
        ...(auth.departmentId ? [auth.departmentId] : []),
      ]),
    );
    if (assignedDeptIds.length === 0) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'No authorized department scope assigned.',
      });
    }
    if (params.requestedDepartmentId && !assignedDeptIds.includes(params.requestedDepartmentId)) {
      await this.logDeniedAttempt({
        auth,
        eventType: 'RBAC_MASTER_SCOPE_DENIED',
        correlationId: params.correlationId,
        details: {
          variant: activeVariant,
          requestedDepartmentId: params.requestedDepartmentId,
          assignedDeptIds,
        },
      });
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Requested department is outside your authorized scope.',
      });
    }

    const effectiveDeptIds = params.requestedDepartmentId
      ? [params.requestedDepartmentId]
      : assignedDeptIds;
    return {
      activeVariant,
      allowedVariants,
      appliedScope: DataScope.DEPARTMENT,
      ownOnly: false,
      allowedDeptIds: effectiveDeptIds,
      requestedDeptId:
        params.requestedDepartmentId ??
        (assignedDeptIds.length === 1 ? assignedDeptIds[0] : undefined),
      canExportForVariant,
    };
  }

  private async buildSystemHealth(params: {
    auth: AuthContext;
    allowedDeptIds: string[] | null;
    rangeStart: Date;
    rangeEnd: Date;
    canUsers: boolean;
    canSecurity: boolean;
    canDevices: boolean;
  }): Promise<MasterSystemHealthDto> {
    const dbPromise = (async () => {
      const started = performance.now();
      try {
        await this.prisma.$queryRaw`SELECT 1`;
        return {
          status: 'up' as const,
          latencyMs: Math.round(performance.now() - started),
        };
      } catch (err) {
        return {
          status: 'down' as const,
          detail: err instanceof Error ? err.message : 'Database check failed',
        };
      }
    })();

    const redisPromise = (async () => {
      const started = performance.now();
      try {
        await this.redisService.getClient().ping();
        return {
          status: 'up' as const,
          latencyMs: Math.round(performance.now() - started),
        };
      } catch (err) {
        return {
          status: 'down' as const,
          detail: err instanceof Error ? err.message : 'Redis check failed',
        };
      }
    })();

    const queuePromise = (async () => {
      if (!this.queue) {
        return { status: 'down' as const, detail: 'Queue not initialized' };
      }
      try {
        const counts = await this.queue.getJobCounts('waiting', 'active', 'failed', 'delayed');
        return {
          status: 'up' as const,
          detail: `Queue ${FOUNDATION_QUEUE_NAME} · waiting:${counts.waiting ?? 0} active:${counts.active ?? 0} failed:${counts.failed ?? 0}`,
        };
      } catch (err) {
        return {
          status: 'down' as const,
          detail: err instanceof Error ? err.message : 'Queue unavailable',
        };
      }
    })();

    const storagePromise = this.storageService.checkHealth().then((res) => ({
      status: res.status,
      detail: `${res.driver}${res.detail ? ` · ${res.detail}` : ''}`,
    }));

    const usersPromise = params.canUsers
      ? this.adminService.getMasterUserHealthSummary(params.allowedDeptIds)
      : Promise.resolve(null);

    const securityPromise = params.canSecurity
      ? this.securityService.getMasterSecuritySummary({
          allowedDeptIds: params.allowedDeptIds,
          rangeStart: params.rangeStart,
          rangeEnd: params.rangeEnd,
        })
      : Promise.resolve(null);

    const devicesPromise = params.canDevices
      ? this.attendanceDeviceService.getMasterDeviceHealthSummary(params.allowedDeptIds)
      : Promise.resolve(null);

    const [database, redis, queue, storage, userHealth, secHealth, devHealth] = await Promise.all([
      dbPromise,
      redisPromise,
      queuePromise,
      storagePromise,
      usersPromise,
      securityPromise,
      devicesPromise,
    ]);

    const infrastructureStatus =
      database.status === 'up' &&
      redis.status === 'up' &&
      queue.status === 'up' &&
      storage.status === 'up'
        ? 'ok'
        : 'degraded';

    return {
      infrastructureStatus,
      checks: {
        database,
        redis,
        queue,
        storage,
      },
      identityAndSecurity: {
        authorized: params.canUsers || params.canSecurity,
        totalActiveUsers: userHealth?.totalActiveUsers ?? null,
        lockedUsers: userHealth?.lockedUsers ?? null,
        mfaCoveragePercent: userHealth?.mfaCoveragePercent ?? null,
        activeSessions: secHealth?.activeSessions ?? null,
        loginSuccess24h: secHealth?.loginSuccess24h ?? null,
        loginFailed24h: secHealth?.loginFailed24h ?? null,
        highSeverityEventsInRange: secHealth?.highSeverityEventsInRange ?? null,
      },
      biometricDevices: {
        authorized: params.canDevices,
        totalDevices: devHealth?.totalDevices ?? 0,
        onlineOrStandbyDevices: devHealth?.onlineOrStandbyDevices ?? 0,
        degradedDevices: devHealth?.degradedDevices ?? 0,
        offlineDevices: devHealth?.offlineDevices ?? 0,
        quarantineUnmappedCount: devHealth?.quarantineUnmappedCount ?? 0,
        failedOrRetryCount: devHealth?.failedOrRetryCount ?? 0,
      },
    };
  }

  private buildQuickActions(auth: AuthContext, ownOnly: boolean): MasterQuickActionDto[] {
    const actions: MasterQuickActionDto[] = [];
    if (ownOnly) {
      actions.push(
        {
          id: 'qa-ess-att',
          route: '/ess/attendance',
          labelKey: 'viewAttendance',
          moduleCode: 'M03',
        },
        {
          id: 'qa-ess-approvals',
          route: '/ess/approvals',
          labelKey: 'reviewApprovals',
          moduleCode: 'M07',
        },
        {
          id: 'qa-ess-docs',
          route: '/ess/documents',
          labelKey: 'openDocuments',
          moduleCode: 'M05',
        },
        { id: 'qa-ess-tasks', route: '/ess/tasks', labelKey: 'openTasks', moduleCode: 'M06' },
        {
          id: 'qa-ess-meetings',
          route: '/ess/meetings',
          labelKey: 'openMeetings',
          moduleCode: 'M10',
        },
        { id: 'qa-ess-home', route: '/ess', labelKey: 'openEss', moduleCode: 'M12' },
      );
      return actions;
    }

    if (this.hasPerm(auth, 'attendance:record:view')) {
      actions.push({
        id: 'qa-att',
        route: '/attendance',
        labelKey: 'viewAttendance',
        moduleCode: 'M03',
      });
    }
    if (this.hasPerm(auth, 'approvals:workflow:view')) {
      actions.push({
        id: 'qa-appr',
        route: '/approvals',
        labelKey: 'reviewApprovals',
        moduleCode: 'M07',
      });
    }
    if (this.hasPerm(auth, 'documents:record:view')) {
      actions.push({
        id: 'qa-docs',
        route: '/documents',
        labelKey: 'openDocuments',
        moduleCode: 'M05',
      });
    }
    if (this.hasPerm(auth, 'tasks:item:view')) {
      actions.push({ id: 'qa-tasks', route: '/tasks', labelKey: 'openTasks', moduleCode: 'M06' });
    }
    if (this.hasPerm(auth, 'vehicles:fleet:view')) {
      actions.push({
        id: 'qa-vehicles',
        route: '/vehicles',
        labelKey: 'openVehicles',
        moduleCode: 'M09',
      });
    }
    if (this.hasPerm(auth, 'meetings:room:view')) {
      actions.push({
        id: 'qa-mtgs',
        route: '/meetings',
        labelKey: 'openMeetings',
        moduleCode: 'M10',
      });
    }
    if (this.hasPerm(auth, 'hr:employee:view')) {
      actions.push({ id: 'qa-hr', route: '/hr', labelKey: 'openHr', moduleCode: 'M02' });
    }
    if (this.hasPerm(auth, 'attendance:device:view')) {
      actions.push({
        id: 'qa-dev',
        route: '/attendance/devices',
        labelKey: 'openDevices',
        moduleCode: 'M03',
      });
    }
    if (this.hasPerm(auth, 'security:audit:audit')) {
      actions.push({
        id: 'qa-sec',
        route: '/security',
        labelKey: 'openSecurity',
        moduleCode: 'M14',
      });
    }
    if (this.hasPerm(auth, 'ess:self:view')) {
      actions.push({ id: 'qa-ess', route: '/ess', labelKey: 'openEss', moduleCode: 'M12' });
    }
    return actions;
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    correlationId: string,
  ): Promise<{ appliedScope: DataScope; payload: MasterDashboardPayload }> {
    const query = masterDashboardQuerySchema.parse(rawQuery);
    let period;
    try {
      period = resolveMasterDateRange({
        preset: query.periodPreset,
        from: query.from,
        to: query.to,
      });
    } catch {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid custom date range: `to` must be on or after `from`.',
      });
    }

    const scopeInfo = await this.resolveVariantAndScope({
      auth,
      requestedVariant: query.variant,
      requestedDepartmentId: query.departmentId,
      correlationId,
    });

    const { ownOnly, allowedDeptIds, requestedDeptId, activeVariant, allowedVariants } = scopeInfo;

    const cacheKey = `m01:dash:${auth.userId}:${activeVariant}:${JSON.stringify(query)}`;
    return this.cacheService.getOrSetJson(cacheKey, 15, async () => {
      const canHr = ownOnly || this.hasPerm(auth, 'hr:employee:view');
      const canAttendance = ownOnly || this.hasPerm(auth, 'attendance:record:view');
      const canDocs = this.hasPerm(auth, 'documents:record:view');
      const canTasks = this.hasPerm(auth, 'tasks:item:view');
      const canApprovals = this.hasPerm(auth, 'approvals:workflow:view');
      const canLeave = ownOnly || this.hasPerm(auth, 'leave:request:view');
      const canVehicles = ownOnly || this.hasPerm(auth, 'vehicles:fleet:view');
      const canMeetings = this.hasPerm(auth, 'meetings:room:view');
      const canDevices = !ownOnly && this.hasPerm(auth, 'attendance:device:view');
      const canSecurity =
        !ownOnly &&
        (this.hasPerm(auth, 'security:audit:audit') ||
          this.hasPerm(auth, 'security:sessions:view'));
      const canUsers = !ownOnly && this.hasPerm(auth, 'admin:users:view');
      const canEss = this.hasPerm(auth, 'ess:self:view');

      const { start: rangeStart, end: rangeEnd } = parseVientianeDateRangeUtc(
        period.from,
        period.to,
      );
      const includeHealthTelemetry =
        !ownOnly &&
        (activeVariant === 'IT_HEALTH' ||
          activeVariant === 'EXECUTIVE' ||
          canDevices ||
          canSecurity ||
          canUsers);

      const todayStr = getTodayVientianeDateStr();

      const [
        hrSummary,
        attSummary,
        docsSummary,
        tasksSummary,
        approvalsSummary,
        vehiclesSummary,
        meetingsSummary,
        devHealthSummary,
        systemHealth,
        personalSnapshot,
        leaveSummary,
      ] = await Promise.all([
        canHr
          ? this.hrService.getMasterSummaryForDashboard({
              auth,
              allowedDeptIds,
              ownEmployeeOnly: ownOnly,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canAttendance
          ? this.attendanceService.getMasterSummaryForDashboard({
              auth,
              allowedDeptIds,
              ownEmployeeOnly: ownOnly,
              fromStr: period.from,
              toStr: period.to,
              prevFromStr: period.previousFrom,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canDocs
          ? this.documentsDashboardService.getMasterSummaryForDashboard({
              auth,
              requestedDeptId,
              ownOnly,
              fromStr: period.from,
              toStr: period.to,
              prevFromStr: period.previousFrom,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canTasks
          ? this.tasksDashboardService.getMasterSummaryForDashboard({
              auth,
              requestedDeptId,
              ownOnly,
              fromStr: period.from,
              toStr: period.to,
              prevFromStr: period.previousFrom,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canApprovals
          ? this.approvalsDashboardService.getMasterSummaryForDashboard({
              auth,
              requestedDeptId,
              ownOnly,
              fromStr: period.from,
              toStr: period.to,
              prevFromStr: period.previousFrom,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canVehicles
          ? this.vehiclesDashboardService.getMasterSummaryForDashboard({
              auth,
              requestedDeptId,
              ownOnly,
              fromStr: period.from,
              toStr: period.to,
            })
          : Promise.resolve(null),
        canMeetings
          ? this.meetingsDashboardService.getMasterSummaryForDashboard({
              auth,
              requestedDeptId,
              ownOnly,
              fromStr: period.from,
              toStr: period.to,
              prevFromStr: period.previousFrom,
              prevToStr: period.previousTo,
            })
          : Promise.resolve(null),
        canDevices
          ? this.attendanceDeviceService.getMasterDeviceHealthSummary(allowedDeptIds)
          : Promise.resolve(null),
        includeHealthTelemetry
          ? this.buildSystemHealth({
              auth,
              allowedDeptIds,
              rangeStart,
              rangeEnd,
              canUsers,
              canSecurity,
              canDevices,
            })
          : Promise.resolve(null),
        activeVariant === 'PERSONAL' || auth.employeeId
          ? (async () => {
              const [emp, daily, notifs, essAppr] = await Promise.all([
                auth.employeeId
                  ? this.prisma.employee.findFirst({
                      where: { id: auth.employeeId, deletedAt: null },
                      select: { employeeCode: true },
                    })
                  : Promise.resolve(null),
                auth.employeeId
                  ? this.prisma.attendanceDaily.findFirst({
                      where: {
                        employeeId: auth.employeeId,
                        attendanceDate: parseDateOnlyUtc(todayStr),
                      },
                      select: { status: true, firstInUtc: true, lastOutUtc: true },
                    })
                  : Promise.resolve(null),
                this.notificationsService.listForUser(auth.userId, 1),
                canEss
                  ? this.approvalsDashboardService
                      .getOwnApprovalsForEss(auth)
                      .then((r) => r.pendingInboxCount)
                      .catch(() => 0)
                  : Promise.resolve(0),
              ]);
              return {
                employeeCode: emp?.employeeCode ?? null,
                todayStatus: (daily?.status as AttendanceStatusDto) ?? null,
                firstInLocal: formatTimeHmVientiane(daily?.firstInUtc ?? null),
                lastOutLocal: formatTimeHmVientiane(daily?.lastOutUtc ?? null),
                unreadNotificationsCount: notifs.unreadCount,
                myPendingApprovalsCount: essAppr,
              };
            })()
          : Promise.resolve(null),
        canLeave
          ? this.leaveDashboardService
              .getSummaryForMasterDashboard(auth, period.from, period.to, requestedDeptId)
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      // Formulas (verified zero-denominator safe)
      const attendanceRateFormula = attSummary
        ? computeAttendanceRateFormula({
            scheduledCount: attSummary.current.scheduledCount,
            notYetDueCount: attSummary.current.notYetDueCount,
            presentCount: attSummary.current.onTimeCount,
            lateCount: attSummary.current.lateCount,
            businessTripCount: attSummary.current.businessTripCount,
          })
        : computeAttendanceRateFormula({
            scheduledCount: 0,
            notYetDueCount: 0,
            presentCount: 0,
            lateCount: 0,
            businessTripCount: 0,
          });

      const taskCompletionFormula = tasksSummary
        ? computeTaskCompletionFormula({
            completedTasks: tasksSummary.current.completed,
            totalTasks: tasksSummary.current.total,
          })
        : computeTaskCompletionFormula({ completedTasks: 0, totalTasks: 0 });

      const approvalFormula = {
        key: 'approval-avg-hours' as const,
        formulaCode: 'SUM(COMPLETED_AT - SUBMITTED_AT) / COMPLETED_COUNT',
        numerator: approvalsSummary ? approvalsSummary.current.avgProcessingHours : 0,
        denominator: approvalsSummary ? Math.max(0, approvalsSummary.current.approved) : 0,
        resultPercent: null,
        resultValue: approvalsSummary ? approvalsSummary.current.avgProcessingHours : 0,
        zeroDenominatorFallback: 0,
      };

      const roomUtilFormula = {
        key: 'room-utilization-rate' as const,
        formulaCode: 'BOOKED_MINUTES / (ACTIVE_ROOMS * BUSINESS_DAYS * 540) * 100',
        numerator: meetingsSummary ? meetingsSummary.overallUtilizationRatePct : 0,
        denominator: meetingsSummary ? meetingsSummary.totalRooms : 0,
        resultPercent: meetingsSummary ? meetingsSummary.overallUtilizationRatePct : 0,
        resultValue: meetingsSummary ? meetingsSummary.overallUtilizationRatePct : 0,
        zeroDenominatorFallback: 0,
      };

      const moduleAvailability: MasterDashboardPayload['moduleAvailability'] = {
        M02: buildAvailabilityMeta({ moduleCode: 'M02', implemented: true, authorized: canHr }),
        M03: buildAvailabilityMeta({
          moduleCode: 'M03',
          implemented: true,
          authorized: canAttendance,
        }),
        M04: buildAvailabilityMeta({
          moduleCode: 'M04',
          implemented: true,
          authorized: canLeave || canAttendance || canApprovals,
          pendingOpenQuestions: [],
        }),
        M05: buildAvailabilityMeta({ moduleCode: 'M05', implemented: true, authorized: canDocs }),
        M06: buildAvailabilityMeta({ moduleCode: 'M06', implemented: true, authorized: canTasks }),
        M07: buildAvailabilityMeta({
          moduleCode: 'M07',
          implemented: true,
          authorized: canApprovals,
        }),
        M08: buildAvailabilityMeta({
          moduleCode: 'M08',
          implemented: false,
          authorized: true,
          pendingOpenQuestions: ['OQ-AST-01'],
        }),
        M09: buildAvailabilityMeta({
          moduleCode: 'M09',
          implemented: true,
          authorized: canVehicles,
          pendingOpenQuestions: [],
        }),
        M10: buildAvailabilityMeta({
          moduleCode: 'M10',
          implemented: true,
          authorized: canMeetings,
        }),
        M12: buildAvailabilityMeta({ moduleCode: 'M12', implemented: true, authorized: canEss }),
        M14: buildAvailabilityMeta({
          moduleCode: 'M14',
          implemented: true,
          authorized: canSecurity,
        }),
        M15: buildAvailabilityMeta({ moduleCode: 'M15', implemented: true, authorized: canUsers }),
      };

      const routePrefix = ownOnly ? '/ess' : '';
      const cmp = (cur: number | null, prev: number | null) =>
        computePeriodComparison(cur, prev, period.previousFrom, period.previousTo);

      const kpis: MasterKpiCardDto[] = [
        {
          key: 'total-employees',
          moduleCode: 'M02',
          labelKey: 'total-employees',
          value: hrSummary ? hrSummary.totalEmployees : null,
          unit: 'count',
          available: Boolean(hrSummary),
          authorized: canHr,
          statusCode: canHr ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: hrSummary
            ? cmp(hrSummary.totalEmployees, hrSummary.previousTotalEmployees)
            : null,
          formula: null,
          drillDownRoute: canHr ? (ownOnly ? '/ess/profile' : '/hr') : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M02',
        },
        {
          key: 'active-departments',
          moduleCode: 'M02',
          labelKey: 'active-departments',
          value: hrSummary ? hrSummary.activeDepartmentsCount : null,
          unit: 'count',
          available: Boolean(hrSummary),
          authorized: canHr,
          statusCode: canHr ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: null,
          formula: null,
          drillDownRoute: canHr ? (ownOnly ? '/ess/profile' : '/hr/departments') : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M02',
        },
        {
          key: 'scheduled-employees',
          moduleCode: 'M03',
          labelKey: 'scheduled-employees',
          value: attSummary ? attSummary.current.scheduledCount : null,
          unit: 'count',
          available: Boolean(attSummary),
          authorized: canAttendance,
          statusCode: canAttendance ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: attSummary
            ? cmp(attSummary.current.scheduledCount, attSummary.previous.scheduledCount)
            : null,
          formula: null,
          drillDownRoute: canAttendance ? (ownOnly ? '/ess/attendance' : '/attendance') : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M03',
        },
        {
          key: 'checked-in-employees',
          moduleCode: 'M03',
          labelKey: 'checked-in-employees',
          value: attSummary ? attSummary.current.checkedInCount : null,
          unit: 'count',
          available: Boolean(attSummary),
          authorized: canAttendance,
          statusCode: canAttendance ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: attSummary
            ? cmp(attSummary.current.checkedInCount, attSummary.previous.checkedInCount)
            : null,
          formula: null,
          drillDownRoute: canAttendance ? (ownOnly ? '/ess/attendance' : '/attendance') : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M03',
        },
        {
          key: 'on-time-employees',
          moduleCode: 'M03',
          labelKey: 'on-time-employees',
          value: attSummary ? attSummary.current.onTimeCount : null,
          secondaryValue: attSummary ? attendanceRateFormula.resultPercent : null,
          secondaryLabelKey: 'attendanceRate',
          unit: 'count',
          available: Boolean(attSummary),
          authorized: canAttendance,
          statusCode: canAttendance ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: attSummary
            ? cmp(attSummary.current.onTimeCount, attSummary.previous.onTimeCount)
            : null,
          formula: attSummary ? attendanceRateFormula : null,
          drillDownRoute: canAttendance
            ? ownOnly
              ? '/ess/attendance'
              : '/attendance?status=PRESENT'
            : null,
          crossFilterKey: 'status',
          crossFilterValue: 'PRESENT',
        },
        {
          key: 'late-employees',
          moduleCode: 'M03',
          labelKey: 'late-employees',
          value: attSummary ? attSummary.current.lateCount : null,
          unit: 'count',
          available: Boolean(attSummary),
          authorized: canAttendance,
          statusCode: canAttendance ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: attSummary
            ? cmp(attSummary.current.lateCount, attSummary.previous.lateCount)
            : null,
          formula: null,
          drillDownRoute: canAttendance
            ? ownOnly
              ? '/ess/attendance'
              : '/attendance?status=LATE'
            : null,
          crossFilterKey: 'status',
          crossFilterValue: 'LATE',
        },
        {
          key: 'approved-leave',
          moduleCode: 'M04',
          labelKey: 'approved-leave',
          value: leaveSummary
            ? Math.max(leaveSummary.approvedRequestsCount, attSummary?.current.leaveCount ?? 0)
            : attSummary
              ? attSummary.current.leaveCount
              : null,
          secondaryValue:
            leaveSummary?.pendingLeaveCount ??
            (approvalsSummary ? approvalsSummary.workflowCountsByRequestType.LEAVE_REQUEST : null),
          secondaryLabelKey: 'workflowRequests',
          unit: 'count',
          available: Boolean(leaveSummary || attSummary),
          authorized: canLeave || canAttendance || canApprovals,
          statusCode:
            canLeave || canAttendance || canApprovals ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          pendingOpenQuestions: [],
          comparison: attSummary
            ? cmp(attSummary.current.leaveCount, attSummary.previous.leaveCount)
            : null,
          formula: null,
          drillDownRoute: canLeave
            ? ownOnly
              ? '/ess/leave'
              : '/leave'
            : canAttendance
              ? ownOnly
                ? '/ess/attendance'
                : '/attendance?status=LEAVE'
              : null,
          crossFilterKey: 'status',
          crossFilterValue: 'LEAVE',
        },
        {
          key: 'evaluated-absences',
          moduleCode: 'M03',
          labelKey: 'evaluated-absences',
          value: attSummary ? attSummary.current.absentCount : null,
          unit: 'count',
          available: Boolean(attSummary),
          authorized: canAttendance,
          statusCode: canAttendance ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: attSummary
            ? cmp(attSummary.current.absentCount, attSummary.previous.absentCount)
            : null,
          formula: null,
          drillDownRoute: canAttendance
            ? ownOnly
              ? '/ess/attendance'
              : '/attendance?status=ABSENT'
            : null,
          crossFilterKey: 'status',
          crossFilterValue: 'ABSENT',
        },
        {
          key: 'pending-approvals',
          moduleCode: 'M07',
          labelKey: 'pending-approvals',
          value: approvalsSummary ? approvalsSummary.current.pending : null,
          unit: 'count',
          available: Boolean(approvalsSummary),
          authorized: canApprovals,
          statusCode: canApprovals ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: approvalsSummary
            ? cmp(approvalsSummary.current.pending, approvalsSummary.previous.pending)
            : null,
          formula: null,
          drillDownRoute: canApprovals ? (ownOnly ? '/ess/approvals' : '/approvals') : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M07',
        },
        {
          key: 'incoming-outgoing-docs',
          moduleCode: 'M05',
          labelKey: 'incoming-outgoing-docs',
          value: docsSummary ? docsSummary.current.incoming : null,
          secondaryValue: docsSummary ? docsSummary.current.outgoing : null,
          secondaryLabelKey: 'outgoingDocs',
          unit: 'count',
          available: Boolean(docsSummary),
          authorized: canDocs,
          statusCode: canDocs ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: docsSummary
            ? cmp(docsSummary.current.incoming, docsSummary.previous.incoming)
            : null,
          formula: null,
          drillDownRoute: canDocs ? `${routePrefix}/documents` : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M05',
        },
        {
          key: 'open-completed-tasks',
          moduleCode: 'M06',
          labelKey: 'open-completed-tasks',
          value: tasksSummary ? tasksSummary.current.open : null,
          secondaryValue: tasksSummary ? tasksSummary.current.completed : null,
          secondaryLabelKey: 'completedTasks',
          unit: 'count',
          available: Boolean(tasksSummary),
          authorized: canTasks,
          statusCode: canTasks ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: tasksSummary
            ? cmp(tasksSummary.current.completed, tasksSummary.previous.completed)
            : null,
          formula: tasksSummary ? taskCompletionFormula : null,
          drillDownRoute: canTasks ? `${routePrefix}/tasks` : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M06',
        },
        {
          key: 'overdue-tasks',
          moduleCode: 'M06',
          labelKey: 'overdue-tasks',
          value: tasksSummary ? tasksSummary.current.overdue : null,
          unit: 'count',
          available: Boolean(tasksSummary),
          authorized: canTasks,
          statusCode: canTasks ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: tasksSummary
            ? cmp(tasksSummary.current.overdue, tasksSummary.previous.overdue)
            : null,
          formula: null,
          drillDownRoute: canTasks ? `${routePrefix}/tasks` : null,
          crossFilterKey: 'severity',
          crossFilterValue: 'CRITICAL',
        },
        {
          key: 'total-assigned-assets',
          moduleCode: 'M08',
          labelKey: 'total-assigned-assets',
          value: null,
          secondaryValue: approvalsSummary
            ? approvalsSummary.workflowCountsByRequestType.ASSET_TRANSFER
            : null,
          secondaryLabelKey: 'workflowRequests',
          unit: 'count',
          available: false,
          authorized: true,
          statusCode: 'AWAITING_DOMAIN_PHASE',
          pendingOpenQuestions: ['OQ-AST-01'],
          comparison: null,
          formula: null,
          drillDownRoute: null,
          crossFilterKey: 'module',
          crossFilterValue: 'M08',
        },
        {
          key: 'available-vehicles',
          moduleCode: 'M09',
          labelKey: 'available-vehicles',
          value: vehiclesSummary ? vehiclesSummary.availableVehicles : null,
          secondaryValue: vehiclesSummary ? vehiclesSummary.totalVehicles : null,
          secondaryLabelKey: 'fleetTotal',
          unit: 'count',
          available: Boolean(vehiclesSummary),
          authorized: canVehicles,
          statusCode: canVehicles ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          pendingOpenQuestions: [],
          comparison: null,
          formula: null,
          drillDownRoute: canVehicles ? `${routePrefix}/vehicles` : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M09',
        },
        {
          key: 'upcoming-meetings',
          moduleCode: 'M10',
          labelKey: 'upcoming-meetings',
          value: meetingsSummary ? meetingsSummary.upcomingMeetingsCount : null,
          unit: 'count',
          available: Boolean(meetingsSummary),
          authorized: canMeetings,
          statusCode: canMeetings ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: meetingsSummary
            ? cmp(meetingsSummary.upcomingMeetingsCount, meetingsSummary.previousMeetingsCount)
            : null,
          formula: null,
          drillDownRoute: canMeetings ? `${routePrefix}/meetings` : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M10',
        },
        {
          key: 'device-health',
          moduleCode: 'M03',
          labelKey: 'device-health',
          value: devHealthSummary ? devHealthSummary.onlineOrStandbyDevices : null,
          secondaryValue: devHealthSummary ? devHealthSummary.totalDevices : null,
          secondaryLabelKey: 'totalDevices',
          unit: 'ratio',
          available: Boolean(devHealthSummary),
          authorized: canDevices,
          statusCode: canDevices ? 'ACTIVE' : 'PERMISSION_RESTRICTED',
          comparison: null,
          formula: null,
          drillDownRoute: canDevices ? '/attendance/devices' : null,
          crossFilterKey: 'module',
          crossFilterValue: 'M03',
        },
      ];

      const empCountByDept = hrSummary?.employeeCountByDept ?? {};

      const leaveBuckets = [
        ...(leaveSummary?.buckets ?? []),
        {
          key: 'ATTENDANCE_LEAVE',
          labelLo: 'ບັນທຶກລາພັກປະຈຳວັນ (M03)',
          labelEn: 'Attendance Leave Days (M03)',
          count: attSummary?.leaveDailyCount ?? 0,
        },
        {
          key: 'LEAVE_WORKFLOW',
          labelLo: REQUEST_TYPE_LABELS.LEAVE_REQUEST.lo,
          labelEn: REQUEST_TYPE_LABELS.LEAVE_REQUEST.en,
          count: approvalsSummary?.workflowCountsByRequestType.LEAVE_REQUEST ?? 0,
        },
        {
          key: 'BUSINESS_TRIP',
          labelLo: 'ໄປວຽກທາງການ (M03)',
          labelEn: 'Business Trips (M03)',
          count: attSummary?.current.businessTripCount ?? 0,
        },
      ];

      const assetTransferCount = approvalsSummary?.workflowCountsByRequestType.ASSET_TRANSFER ?? 0;
      const vehicleBookingCount =
        approvalsSummary?.workflowCountsByRequestType.VEHICLE_BOOKING ?? 0;

      // Cross-module real operational feed
      const feedRows: MasterFeedRowDto[] = [];
      if (attSummary) {
        for (const r of attSummary.feedItems) {
          feedRows.push({
            id: `att-${r.id}`,
            sourceModule: 'M03',
            category: 'ATTENDANCE',
            referenceCode: r.employeeCode,
            titleLo: `${r.fullNameLo} (${r.status})`,
            titleEn: `${r.fullNameEn} (${r.status})`,
            departmentCode: r.departmentCode,
            dateLocal: r.attendanceDate,
            status: r.status,
            severity: r.status === 'ABSENT' || r.status === 'MISSING_PUNCH' ? 'WARNING' : 'NORMAL',
            route: ownOnly ? '/ess/attendance' : '/attendance',
          });
        }
      }
      if (approvalsSummary) {
        for (const a of approvalsSummary.feedItems) {
          feedRows.push({
            id: `apr-${a.id}`,
            sourceModule: a.moduleCode,
            category: a.requestType,
            referenceCode: a.instanceCode,
            titleLo: a.titleLo,
            titleEn: a.titleEn,
            departmentCode: a.departmentCode,
            dateLocal: a.submittedDateLocal,
            status: a.status,
            severity: a.isOverdue ? 'CRITICAL' : 'NORMAL',
            route: ownOnly ? '/ess/approvals' : `/approvals`,
          });
        }
      }
      if (docsSummary) {
        for (const d of docsSummary.feedItems) {
          feedRows.push({
            id: `doc-${d.id}`,
            sourceModule: 'M05',
            category: d.direction,
            referenceCode: d.registryNumber,
            titleLo: d.titleLo,
            titleEn: d.titleEn,
            departmentCode: d.departmentCode,
            dateLocal: d.documentDate,
            status: d.status,
            severity: d.isOverdue ? 'WARNING' : 'NORMAL',
            route: ownOnly ? '/ess/documents' : '/documents',
          });
        }
      }
      if (tasksSummary) {
        for (const tk of tasksSummary.feedItems) {
          feedRows.push({
            id: `tsk-${tk.id}`,
            sourceModule: 'M06',
            category: tk.statusCategory,
            referenceCode: tk.taskCode,
            titleLo: tk.titleLo,
            titleEn: tk.titleEn,
            departmentCode: tk.departmentCode,
            dateLocal: tk.dueDateLocal ?? tk.createdAtUtc.slice(0, 10),
            status: tk.statusCode,
            severity: tk.isOverdue ? 'CRITICAL' : 'NORMAL',
            route: ownOnly ? '/ess/tasks' : '/tasks',
          });
        }
      }
      if (vehiclesSummary) {
        for (const vb of vehiclesSummary.feedItems) {
          feedRows.push({
            id: `veh-${vb.id}`,
            sourceModule: 'M09',
            category: 'VEHICLE_BOOKING',
            referenceCode: vb.requestCode,
            titleLo: vb.titleLo,
            titleEn: vb.titleEn,
            departmentCode: vb.departmentCode,
            dateLocal: vb.departureDateLocal,
            status: vb.status,
            severity: 'NORMAL',
            route: ownOnly ? '/ess/vehicles' : `/vehicles?bookingId=${vb.id}`,
          });
        }
      }
      if (meetingsSummary) {
        for (const mt of meetingsSummary.feedItems) {
          feedRows.push({
            id: `mtg-${mt.id}`,
            sourceModule: 'M10',
            category: 'MEETING',
            referenceCode: mt.bookingCode,
            titleLo: `${mt.titleLo} (${mt.startTimeLocal}-${mt.endTimeLocal})`,
            titleEn: `${mt.titleEn} (${mt.startTimeLocal}-${mt.endTimeLocal})`,
            departmentCode: mt.departmentCode,
            dateLocal: mt.occurrenceDateLocal,
            status: mt.status,
            severity: 'NORMAL',
            route: `/meetings/${mt.id}`,
          });
        }
      }

      const filteredFeed = feedRows.filter((row) => {
        if (query.crossFilterKey && query.crossFilterValue) {
          const val = query.crossFilterValue.toUpperCase();
          if (query.crossFilterKey === 'module' && row.sourceModule.toUpperCase() !== val) {
            return false;
          }
          if (query.crossFilterKey === 'status' && row.status.toUpperCase() !== val) {
            return false;
          }
          if (query.crossFilterKey === 'severity' && row.severity.toUpperCase() !== val) {
            return false;
          }
          if (
            query.crossFilterKey === 'department' &&
            (row.departmentCode ?? '').toUpperCase() !== val
          ) {
            return false;
          }
          if (query.crossFilterKey === 'category' && row.category.toUpperCase() !== val) {
            return false;
          }
        }
        if (query.q) {
          const needle = query.q.toLowerCase();
          const hay =
            `${row.referenceCode} ${row.titleLo} ${row.titleEn} ${row.departmentCode ?? ''} ${row.status} ${row.sourceModule}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

      const severityOrder = { CRITICAL: 3, WARNING: 2, NORMAL: 1 };
      const dir = query.sortDir === 'asc' ? 1 : -1;
      filteredFeed.sort((a, b) => {
        if (query.sortBy === 'sourceModule')
          return a.sourceModule.localeCompare(b.sourceModule) * dir;
        if (query.sortBy === 'referenceCode')
          return a.referenceCode.localeCompare(b.referenceCode) * dir;
        if (query.sortBy === 'status') return a.status.localeCompare(b.status) * dir;
        if (query.sortBy === 'severity') {
          return (severityOrder[a.severity] - severityOrder[b.severity]) * dir;
        }
        return a.dateLocal.localeCompare(b.dateLocal) * dir;
      });

      const start = (query.page - 1) * query.pageSize;
      const pagedItems = filteredFeed.slice(start, start + query.pageSize);

      const departments: DepartmentDto[] = (hrSummary?.departments ?? []).map((d) => ({
        id: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        sortOrder: d.sortOrder,
        isPlaceholder: d.isPlaceholder,
        isActive: d.isActive,
      }));

      return {
        appliedScope: scopeInfo.appliedScope,
        payload: {
          activeVariant,
          allowedVariants,
          appliedScope: scopeInfo.appliedScope,
          canExport: scopeInfo.canExportForVariant,
          period: {
            preset: period.preset,
            from: period.from,
            to: period.to,
            previousFrom: period.previousFrom,
            previousTo: period.previousTo,
          },
          departments,
          moduleAvailability,
          kpis,
          formulas: [
            attendanceRateFormula,
            taskCompletionFormula,
            approvalFormula,
            roomUtilFormula,
          ],
          charts: {
            attendanceTrend: {
              meta: buildMeta({ implemented: true, authorized: canAttendance }),
              attendanceRatePercent: attendanceRateFormula.resultPercent ?? 0,
              previousAttendanceRatePercent: attSummary?.previous.attendanceRatePercent ?? 0,
              points: attSummary?.trendPoints ?? [],
            },
            attendanceDistribution: {
              meta: buildMeta({ implemented: true, authorized: canAttendance }),
              buckets: attSummary?.byStatus ?? [],
            },
            departmentAttendanceComparison: {
              meta: buildMeta({ implemented: true, authorized: canAttendance }),
              rows: (attSummary?.byDepartment ?? []).map((d) => ({
                ...d,
                employeeCount: empCountByDept[d.departmentId] ?? 0,
              })),
            },
            leaveDistribution: {
              meta: buildMeta({
                implemented: true,
                authorized: canLeave || canAttendance || canApprovals,
                pendingOpenQuestions: [],
              }),
              fromAttendanceDaysCount: attSummary?.leaveDailyCount ?? 0,
              fromWorkflowRequestsCount:
                approvalsSummary?.workflowCountsByRequestType.LEAVE_REQUEST ?? 0,
              fromLeaveRequestsCount: leaveSummary?.approvedRequestsCount ?? 0,
              buckets: leaveBuckets,
            },
            taskProgress: {
              meta: buildMeta({ implemented: true, authorized: canTasks }),
              summary: {
                total: tasksSummary?.current.total ?? 0,
                todo: tasksSummary?.current.todo ?? 0,
                inProgress: tasksSummary?.current.inProgress ?? 0,
                inReview: tasksSummary?.current.inReview ?? 0,
                completed: tasksSummary?.current.completed ?? 0,
                overdue: tasksSummary?.current.overdue ?? 0,
                completionRatePct: taskCompletionFormula.resultPercent ?? 0,
                previousCompletionRatePct: tasksSummary?.previous.completionRatePct ?? 0,
              },
              buckets: (tasksSummary?.buckets ?? []).map((b) => ({
                category: b.category as TaskStatusCategoryDto,
                value: b.value,
              })),
              trend: tasksSummary?.trend ?? [],
            },
            documentProcessingTrend: {
              meta: buildMeta({ implemented: true, authorized: canDocs }),
              summary: {
                total: docsSummary?.current.total ?? 0,
                incoming: docsSummary?.current.incoming ?? 0,
                outgoing: docsSummary?.current.outgoing ?? 0,
                internalMemo: docsSummary?.current.internalMemo ?? 0,
                pendingReview: docsSummary?.current.pendingReview ?? 0,
                approvedOrDispatched: docsSummary?.current.approvedOrDispatched ?? 0,
                overdue: docsSummary?.current.overdue ?? 0,
                avgProcessingHours: docsSummary?.current.avgProcessingHours ?? 0,
              },
              trend: docsSummary?.trend ?? [],
            },
            approvalProcessingTime: {
              meta: buildMeta({ implemented: true, authorized: canApprovals }),
              summary: {
                total: approvalsSummary?.current.total ?? 0,
                pending: approvalsSummary?.current.pending ?? 0,
                overdue: approvalsSummary?.current.overdue ?? 0,
                approved: approvalsSummary?.current.approved ?? 0,
                avgProcessingHours: approvalsSummary?.current.avgProcessingHours ?? 0,
                previousAvgProcessingHours: approvalsSummary?.previous.avgProcessingHours ?? 0,
              },
              byModule: approvalsSummary?.byModule ?? [],
            },
            assetDistribution: {
              meta: buildMeta({
                implemented: false,
                authorized: true,
                pendingOpenQuestions: ['OQ-AST-01'],
              }),
              workflowTransferCount: assetTransferCount,
              buckets:
                assetTransferCount > 0
                  ? [
                      {
                        key: 'ASSET_TRANSFER',
                        labelLo: REQUEST_TYPE_LABELS.ASSET_TRANSFER.lo,
                        labelEn: REQUEST_TYPE_LABELS.ASSET_TRANSFER.en,
                        count: assetTransferCount,
                      },
                    ]
                  : [],
            },
            vehicleUtilization: {
              meta: buildMeta({
                implemented: true,
                authorized: canVehicles,
                pendingOpenQuestions: [],
              }),
              workflowBookingCount: vehicleBookingCount,
              overallUtilizationRatePct: vehiclesSummary?.overallUtilizationRatePct ?? 0,
              availableVehicles: vehiclesSummary?.availableVehicles ?? 0,
              totalVehicles: vehiclesSummary?.totalVehicles ?? 0,
              inUseVehicles: vehiclesSummary?.inUseVehicles ?? 0,
              maintenanceVehicles: vehiclesSummary?.maintenanceVehicles ?? 0,
              monthlyFuelLiters: vehiclesSummary?.monthlyFuelLiters ?? 0,
              monthlyFuelCost: vehiclesSummary?.monthlyFuelCost ?? 0,
              monthlyMaintenanceCost: vehiclesSummary?.monthlyMaintenanceCost ?? 0,
              buckets: vehiclesSummary?.buckets ?? [],
            },
            meetingRoomUtilization: {
              meta: buildMeta({ implemented: true, authorized: canMeetings }),
              overallUtilizationRatePct: meetingsSummary?.overallUtilizationRatePct ?? 0,
              previousUtilizationRatePct: meetingsSummary?.previousUtilizationRatePct ?? 0,
              availableRooms: meetingsSummary?.availableRooms ?? 0,
              totalRooms: meetingsSummary?.totalRooms ?? 0,
              upcomingMeetingsCount: meetingsSummary?.upcomingMeetingsCount ?? 0,
              rooms: meetingsSummary?.rooms ?? [],
            },
          },
          systemHealth,
          personalSnapshot,
          quickActions: this.buildQuickActions(auth, ownOnly),
          feedTable: {
            items: pagedItems,
            total: filteredFeed.length,
            page: query.page,
            pageSize: query.pageSize,
          },
        },
      };
    });
  }

  async exportSummary(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const dto = masterDashboardExportSchema.parse(rawBody ?? {});
    const { payload } = await this.getDashboard(
      auth,
      {
        variant: dto.variant,
        periodPreset: dto.periodPreset,
        from: dto.from,
        to: dto.to,
        departmentId: dto.departmentId,
        crossFilterKey: dto.crossFilterKey,
        crossFilterValue: dto.crossFilterValue,
        q: dto.q,
        page: 1,
        pageSize: 100,
      },
      correlationId,
    );

    if (!payload.canExport) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: 'Export permission denied for this dashboard variant.',
      });
    }

    const locale = dto.locale as Locale;
    return this.exportService.generateExport<MasterFeedRowDto>({
      auth,
      moduleCode: 'M01' as ModuleCode,
      format: dto.format,
      locale,
      titleLo: 'ລາຍງານສັງລວມແດຊບອດຫຼັກອົງກອນ M-Office (M01)',
      titleEn: 'M-Office Enterprise Master Dashboard Report (M01)',
      filters: {
        variant: payload.activeVariant,
        periodPreset: payload.period.preset,
        from: payload.period.from,
        to: payload.period.to,
        departmentId: dto.departmentId ?? null,
        crossFilterKey: dto.crossFilterKey ?? null,
        crossFilterValue: dto.crossFilterValue ?? null,
        q: dto.q ?? null,
        kpiSnapshotCount: payload.kpis.length,
        generatedAtLocal: formatVientianeTimestamp(new Date().toISOString(), locale),
      },
      rows: payload.feedTable.items,
      correlationId,
      columns: [
        { headerLo: 'ໂມດູນ', headerEn: 'Module', width: 10, value: (r) => r.sourceModule },
        { headerLo: 'ລະຫັດອ້າງອີງ', headerEn: 'Reference', width: 18, value: (r) => r.referenceCode },
        {
          headerLo: 'ຫົວຂໍ້',
          headerEn: 'Title',
          width: 40,
          value: (r) => (locale === 'lo' ? r.titleLo : r.titleEn),
        },
        {
          headerLo: 'ພະແນກ',
          headerEn: 'Department',
          width: 14,
          value: (r) => r.departmentCode ?? '-',
        },
        { headerLo: 'ວັນທີ', headerEn: 'Date', width: 14, value: (r) => r.dateLocal },
        { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 18, value: (r) => r.status },
        { headerLo: 'ລະດັບ', headerEn: 'Severity', width: 12, value: (r) => r.severity },
      ],
    });
  }
}

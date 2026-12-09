import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalRequestType,
  DataScope,
  SecuritySeverity,
  type ReportTemplate,
} from '@moffice/database';
import type {
  EffectivePermissionGrant,
  Locale,
  ModuleCode,
  ReportColumnDefDto,
  ReportPreviewPayload,
  ReportTemplateDto,
} from '@moffice/types';
import { reportPreviewQuerySchema } from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { ApprovalsDashboardService } from '../approvals/approvals-dashboard.service';
import { AttendanceService } from '../attendance/attendance.service';
import { OvertimeService } from '../attendance/overtime.service';
import { DocumentsDashboardService } from '../documents/documents-dashboard.service';
import { HrKpiService } from '../hr/hr-kpi.service';
import { HrService } from '../hr/hr.service';
import { LeaveDashboardService } from '../leave/leave-dashboard.service';
import { MeetingsDashboardService } from '../meetings/meetings-dashboard.service';
import { SecurityService } from '../security/security.service';
import { TasksDashboardService } from '../tasks/tasks-dashboard.service';
import { VehiclesDashboardService } from '../vehicles/vehicles-dashboard.service';
import { applyGroupingSortingAndTotals, resolvePermittedColumns } from './report-catalog.util';

const SCOPE_RANK: Record<DataScope, number> = {
  OWN: 1,
  ASSIGNED: 2,
  DEPARTMENT: 3,
  GLOBAL: 4,
};

@Injectable()
export class ReportsDataService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(HrService) private readonly hrService: HrService,
    @Inject(HrKpiService) private readonly hrKpiService: HrKpiService,
    @Inject(LeaveDashboardService) private readonly leaveDashboardService: LeaveDashboardService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(OvertimeService) private readonly overtimeService: OvertimeService,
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
  ) {}

  isSuperAdmin(auth: AuthContext): boolean {
    return auth.roleCodes.includes('SUPER_ADMIN');
  }

  hasPerm(auth: AuthContext, code: string): boolean {
    return this.isSuperAdmin(auth) || auth.permissionMap.has(code);
  }

  canAccessTemplate(auth: AuthContext, tpl: ReportTemplate): boolean {
    if (!this.hasPerm(auth, 'reports:analytics:view')) return false;
    if (this.hasPerm(auth, tpl.requiredPermission)) return true;
    if (tpl.secondaryPermission && this.hasPerm(auth, tpl.secondaryPermission)) return true;
    return false;
  }

  toTemplateDto(auth: AuthContext, tpl: ReportTemplate): ReportTemplateDto {
    const allCols = (tpl.availableColumnsJson as unknown as ReportColumnDefDto[]) ?? [];
    const defaultCols = (tpl.defaultColumnsJson as unknown as string[]) ?? [];
    const authorized = this.canAccessTemplate(auth, tpl);
    const { permittedColumns } = resolvePermittedColumns({
      allColumns: allCols,
      defaultColumns: defaultCols,
      auth,
      isSuperAdmin: this.isSuperAdmin(auth),
    });

    return {
      id: tpl.id,
      code: tpl.code,
      moduleCode: tpl.moduleCode as ModuleCode,
      nameLo: tpl.nameLo,
      nameEn: tpl.nameEn,
      descriptionLo: tpl.descriptionLo,
      descriptionEn: tpl.descriptionEn,
      requiredPermission: tpl.requiredPermission,
      secondaryPermission: tpl.secondaryPermission,
      authorized,
      isImplemented: tpl.isImplemented,
      pendingOpenQuestions: (tpl.pendingOpenQuestionsJson as unknown as string[]) ?? [],
      availableColumns: authorized ? allCols : [],
      permittedColumns: authorized ? permittedColumns : [],
      defaultColumns: authorized
        ? defaultCols.filter((id) => permittedColumns.some((c) => c.id === id))
        : [],
      defaultSortBy: tpl.defaultSortBy,
      defaultSortDir: tpl.defaultSortDir === 'asc' ? 'asc' : 'desc',
      defaultGroupBy: tpl.defaultGroupBy,
      runCount: tpl.runCount,
      lastRunAtUtc: tpl.lastRunAtUtc ? tpl.lastRunAtUtc.toISOString() : null,
    };
  }

  private async logDeniedAttempt(
    auth: AuthContext,
    eventType: string,
    correlationId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.securityEvent
      .create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType,
          severity: SecuritySeverity.MEDIUM,
          correlationId,
          detailsJson: details as never,
        },
      })
      .catch(() => undefined);
  }

  async resolveTemplateAccess(params: {
    auth: AuthContext;
    templateCode: string;
    m13Action: 'view' | 'export' | 'schedule';
    requestedDeptId?: string | null;
    correlationId: string;
  }): Promise<{
    template: ReportTemplate;
    appliedScope: DataScope;
    allowedDeptIds: string[] | null;
    departmentCode: string | null;
  }> {
    const m13Perm = `reports:analytics:${params.m13Action}`;
    let m13Scope: { appliedScope: DataScope; allowedDepartmentIds: string[] | null };
    try {
      m13Scope = this.scopeAuth.assertDepartmentFilterAllowed(
        params.auth,
        m13Perm,
        params.requestedDeptId,
      );
    } catch (err) {
      await this.logDeniedAttempt(params.auth, 'RBAC_REPORT_SCOPE_DENIED', params.correlationId, {
        m13Perm,
        templateCode: params.templateCode,
        requestedDeptId: params.requestedDeptId ?? null,
      });
      throw err;
    }

    const template = await this.prisma.reportTemplate.findFirst({
      where: { code: params.templateCode, isActive: true },
    });
    if (!template) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: `Report template ${params.templateCode} not found.`,
      });
    }

    if (!this.canAccessTemplate(params.auth, template)) {
      await this.logDeniedAttempt(
        params.auth,
        'RBAC_REPORT_PERMISSION_DENIED',
        params.correlationId,
        {
          templateCode: template.code,
          requiredPermission: template.requiredPermission,
        },
      );
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: `Missing permission ${template.requiredPermission} for report ${template.code}.`,
      });
    }

    const allowedDeptIds =
      m13Scope.appliedScope === 'GLOBAL'
        ? params.requestedDeptId
          ? [params.requestedDeptId]
          : null
        : (m13Scope.allowedDepartmentIds ?? []);

    let departmentCode: string | null = null;
    if (params.requestedDeptId) {
      const dept = await this.prisma.department.findUnique({
        where: { id: params.requestedDeptId },
        select: { code: true },
      });
      departmentCode = dept?.code ?? null;
    }

    return {
      template,
      appliedScope: m13Scope.appliedScope,
      allowedDeptIds,
      departmentCode,
    };
  }

  /**
   * Reconstructs live RBAC AuthContext directly from PostgreSQL for async BullMQ workers
   * and scheduled deliveries so revoked/locked users and revoked roles never run stale jobs.
   */
  async buildLiveAuthContextForUser(userId: string): Promise<AuthContext> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        employee: { include: { department: true } },
        userRoles: {
          include: {
            departmentScope: true,
            role: {
              include: {
                rolePermissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
    if (!user || !user.isActive) {
      throw new ForbiddenException({
        code: 'AUTH_ACCOUNT_DISABLED',
        message: 'Report job owner account is missing or inactive.',
      });
    }
    if (user.isLocked || (user.lockedUntil && user.lockedUntil.getTime() > Date.now())) {
      throw new ForbiddenException({
        code: 'AUTH_ACCOUNT_LOCKED',
        message: 'Report job owner account is locked.',
      });
    }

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
          if (rp.dataScope === 'DEPARTMENT' && fallbackDeptId) deptSet.add(fallbackDeptId);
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

    return {
      userId: user.id,
      sessionId: 'bullmq-worker',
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
      authMethod: 'bearer',
    };
  }

  async executeReport(params: {
    auth: AuthContext;
    rawParams: unknown;
    m13Action: 'view' | 'export' | 'schedule';
    locale: Locale;
    correlationId: string;
    fullRows?: boolean;
  }): Promise<{
    preview: ReportPreviewPayload;
    allFilteredRows: Array<Record<string, string | number | boolean | null>>;
    templateEntity: ReportTemplate;
  }> {
    const query = reportPreviewQuerySchema.parse(params.rawParams ?? {});
    if (query.from && query.to && query.to < query.from) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'End date `to` must be on or after `from`.',
      });
    }

    const { template, appliedScope, allowedDeptIds, departmentCode } =
      await this.resolveTemplateAccess({
        auth: params.auth,
        templateCode: query.templateCode,
        m13Action: params.m13Action,
        requestedDeptId: query.departmentId,
        correlationId: params.correlationId,
      });

    const allCols = (template.availableColumnsJson as unknown as ReportColumnDefDto[]) ?? [];
    const defaultCols = (template.defaultColumnsJson as unknown as string[]) ?? [];

    let colResolution;
    try {
      colResolution = resolvePermittedColumns({
        allColumns: allCols,
        defaultColumns: defaultCols,
        requestedColumnIds: query.columns,
        auth: params.auth,
        isSuperAdmin: this.isSuperAdmin(params.auth),
      });
    } catch (err) {
      if (err instanceof ForbiddenException) {
        await this.logDeniedAttempt(
          params.auth,
          'RBAC_REPORT_COLUMN_DENIED',
          params.correlationId,
          {
            templateCode: template.code,
            requestedColumns: query.columns ?? [],
          },
        );
      }
      throw err;
    }

    const rawFetch = await this.fetchTemplateRows({
      auth: params.auth,
      templateCode: template.code,
      departmentId: query.departmentId,
      m13AllowedDeptIds: allowedDeptIds,
      from: query.from,
      to: query.to,
      locale: params.locale,
    });

    const effectiveScope =
      SCOPE_RANK[rawFetch.appliedScope] < SCOPE_RANK[appliedScope]
        ? rawFetch.appliedScope
        : appliedScope;

    const processed = applyGroupingSortingAndTotals({
      rows: rawFetch.rows,
      columns: colResolution.selectedColumns,
      q: query.q,
      groupBy: query.groupBy === undefined ? template.defaultGroupBy : query.groupBy,
      sortBy: query.sortBy ?? template.defaultSortBy,
      sortDir: query.sortDir ?? (template.defaultSortDir === 'asc' ? 'asc' : 'desc'),
      page: params.fullRows ? 1 : query.page,
      pageSize: params.fullRows ? Math.max(1, rawFetch.rows.length) : query.pageSize,
    });

    const preview: ReportPreviewPayload = {
      template: this.toTemplateDto(params.auth, template),
      appliedScope: effectiveScope,
      filters: {
        from: query.from ?? null,
        to: query.to ?? null,
        departmentId: query.departmentId ?? null,
        departmentCode,
        q: query.q ?? null,
        groupBy: processed.resolvedGroupBy,
        sortBy: processed.resolvedSortBy,
        sortDir: query.sortDir ?? (template.defaultSortDir === 'asc' ? 'asc' : 'desc'),
      },
      columns: colResolution.selectedColumns,
      rows: params.fullRows ? processed.filteredRows : processed.pagedRows,
      totalRows: processed.totals.rowCount,
      page: params.fullRows ? 1 : query.page,
      pageSize: params.fullRows ? processed.totals.rowCount : query.pageSize,
      totals: processed.totals,
      groupedSummary: processed.groupedSummary,
      availability: {
        implemented: template.isImplemented,
        statusCode: template.isImplemented ? 'ACTIVE' : 'AWAITING_DOMAIN_PHASE',
        pendingOpenQuestions: (template.pendingOpenQuestionsJson as unknown as string[]) ?? [],
      },
    };

    return {
      preview,
      allFilteredRows: processed.filteredRows,
      templateEntity: template,
    };
  }

  private async fetchTemplateRows(params: {
    auth: AuthContext;
    templateCode: string;
    departmentId?: string;
    m13AllowedDeptIds: string[] | null;
    from?: string;
    to?: string;
    locale: 'lo' | 'en';
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    switch (params.templateCode) {
      case 'RPT-HR-DIRECTORY':
        return this.hrService.getReportRowsForM13(params);

      case 'RPT-ATT-DAILY':
        return this.attendanceService.getReportRowsForM13({ ...params, mode: 'DAILY' });

      case 'RPT-ATT-TIMESHEET':
        return this.attendanceService.getReportRowsForM13({ ...params, mode: 'TIMESHEET' });

      case 'RPT-ATT-LATE-MISSING':
        return this.attendanceService.getReportRowsForM13({ ...params, mode: 'LATE_MISSING' });

      case 'RPT-LEAVE-SUMMARY': {
        if (this.hasPerm(params.auth, 'leave:request:view')) {
          return this.leaveDashboardService.getReportRowsForM13(params);
        }
        const parts: Array<Record<string, string | number | boolean | null>> = [];
        let scope: DataScope = DataScope.OWN;
        if (this.hasPerm(params.auth, 'attendance:record:view')) {
          const attRes = await this.attendanceService.getReportRowsForM13({
            ...params,
            mode: 'LEAVE_DAILY',
          });
          scope = attRes.appliedScope;
          parts.push(...attRes.rows);
        }
        if (this.hasPerm(params.auth, 'approvals:workflow:view')) {
          const aprRes = await this.approvalsDashboardService.getReportRowsForM13({
            ...params,
            requestTypeFilter: ApprovalRequestType.LEAVE_REQUEST,
          });
          if (SCOPE_RANK[aprRes.appliedScope] > SCOPE_RANK[scope]) {
            scope = aprRes.appliedScope;
          }
          parts.push(...aprRes.rows);
        }
        return { appliedScope: scope, rows: parts };
      }

      case 'RPT-HR-KPI':
        return this.hrKpiService.getReportRowsForM13(params);

      case 'RPT-DOC-REGISTER':
        return this.documentsDashboardService.getReportRowsForM13(params);

      case 'RPT-TASK-PROGRESS':
        return this.tasksDashboardService.getReportRowsForM13(params);

      case 'RPT-APPROVAL-SLA':
        return this.approvalsDashboardService.getReportRowsForM13(params);

      case 'RPT-ASSET-INVENTORY': {
        if (!this.hasPerm(params.auth, 'approvals:workflow:view')) {
          return { appliedScope: DataScope.GLOBAL, rows: [] };
        }
        return this.approvalsDashboardService.getReportRowsForM13({
          ...params,
          requestTypeFilter: ApprovalRequestType.ASSET_TRANSFER,
        });
      }

      case 'RPT-VEHICLE-USAGE':
        return this.vehiclesDashboardService.getReportRowsForM13(params);

      case 'RPT-MEETING-ROOM':
        return this.meetingsDashboardService.getReportRowsForM13(params);

      case 'RPT-AUDIT-SECURITY':
        return this.securityService.getReportRowsForM13(params);

      case 'RPT-LEAVE-BALANCE':
        return this.leaveDashboardService.getBalanceReportRowsForM13(params);

      case 'RPT-LEAVE-PENDING':
        return this.leaveDashboardService.getPendingReportRowsForM13(params);

      case 'RPT-OVERTIME-SUMMARY':
        return this.overtimeService.getReportRowsForM13(params);

      default:
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: `Unsupported report template: ${params.templateCode}`,
        });
    }
  }
}

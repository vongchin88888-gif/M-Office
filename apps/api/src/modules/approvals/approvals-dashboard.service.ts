import { Inject, Injectable } from '@nestjs/common';
import {
  ApprovalRequestType,
  Prisma,
  WorkflowInstanceStatus,
  WorkflowTaskStatus,
} from '@moffice/database';
import type {
  ApprovalDashboardPayload,
  ApprovalRequestTypeDto,
  DataScope,
  DepartmentDto,
  ModuleCode,
  WorkflowInstanceDto,
  WorkflowInstanceStatusDto,
} from '@moffice/types';
import { approvalDashboardQuerySchema, approvalExportSchema } from '@moffice/validation';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { ApprovalEngineService } from './approval-engine.service';
import { WorkflowManagementService } from './workflow-management.service';

const REQUEST_TO_MODULE: Record<ApprovalRequestType, ModuleCode> = {
  ATTENDANCE_CORRECTION: 'M03',
  LEAVE_REQUEST: 'M04',
  DOCUMENT_APPROVAL: 'M05',
  ASSET_TRANSFER: 'M08',
  VEHICLE_BOOKING: 'M09',
  INTERNAL_REQUEST: 'M07',
};

@Injectable()
export class ApprovalsDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ApprovalEngineService) private readonly engine: ApprovalEngineService,
    @Inject(WorkflowManagementService) private readonly management: WorkflowManagementService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: ApprovalDashboardPayload; appliedScope: DataScope }> {
    const query = approvalDashboardQuerySchema.parse(rawQuery);
    const now = new Date();
    const { appliedScope, whereClause } = await this.buildScopedWhere(auth, query);

    const [rawInstances, departments, roles, usersForSelect, definitions, delegations, activeDel] =
      await Promise.all([
        this.prisma.workflowInstance.findMany({
          where: whereClause,
          orderBy: { submittedAtUtc: 'desc' },
          include: {
            definition: true,
            workflowVersion: true,
            department: { select: { code: true, nameLo: true, nameEn: true } },
            requesterUser: { select: { displayNameLo: true, displayNameEn: true } },
            tasks: {
              include: {
                assignedApprover: { select: { displayNameLo: true, displayNameEn: true } },
                assignedRole: { select: { code: true } },
                completedByUser: { select: { displayNameLo: true, displayNameEn: true } },
              },
            },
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
            parentId: true,
            sortOrder: true,
            isPlaceholder: true,
            isActive: true,
          },
        }),
        this.prisma.role.findMany({
          where: { isActive: true },
          orderBy: { code: 'asc' },
          select: { id: true, code: true, nameLo: true, nameEn: true },
        }),
        this.prisma.user.findMany({
          where: { isActive: true, deletedAt: null },
          orderBy: { displayNameEn: 'asc' },
          take: 150,
          select: { id: true, displayNameLo: true, displayNameEn: true, username: true },
        }),
        auth.permissionMap.has('approvals:workflow:manage')
          ? this.management.listDefinitions()
          : this.management.listDefinitions().then((defs) => defs.filter((d) => d.isActive)),
        this.management.listDelegations(auth),
        this.engine.findActiveDelegationsForDelegate(
          this.prisma,
          auth.userId,
          undefined,
          undefined,
          now,
        ),
      ]);

    const dtos: WorkflowInstanceDto[] = [];
    for (const inst of rawInstances) {
      dtos.push(await this.engine.toInstanceSummaryDto(inst, auth, activeDel, now));
    }

    // Apply overdueOnly filter cleanly if requested after computing exact SLA state
    const filteredDtos = query.overdueOnly ? dtos.filter((d) => d.isOverdue) : dtos;

    const myPendingInbox = filteredDtos.filter((d) => d.canCallerAct);
    const mySubmittedRequests = filteredDtos.filter(
      (d) =>
        d.requesterUserId === auth.userId ||
        Boolean(auth.employeeId && d.requesterEmployeeId === auth.employeeId),
    );
    const overdueInstances = filteredDtos.filter((d) => d.isOverdue);

    const completedWithHours = filteredDtos.filter((d) => d.processingHours !== null);
    const avgProcessingHours =
      completedWithHours.length > 0
        ? Number(
            (
              completedWithHours.reduce((sum, item) => sum + (item.processingHours ?? 0), 0) /
              completedWithHours.length
            ).toFixed(2),
          )
        : 0;

    const approvedCount = filteredDtos.filter((d) => d.status === 'APPROVED').length;
    const rejectedOrReturnedCount = filteredDtos.filter(
      (d) => d.status === 'REJECTED' || d.status === 'RETURNED',
    ).length;

    const volumeByModule: ApprovalDashboardPayload['charts']['volumeByModule'] = (
      Object.keys(REQUEST_TO_MODULE) as ApprovalRequestType[]
    ).map((reqType) => {
      const items = filteredDtos.filter((d) => d.requestType === reqType);
      return {
        requestType: reqType as ApprovalRequestTypeDto,
        moduleCode: REQUEST_TO_MODULE[reqType],
        total: items.length,
        pending: items.filter((i) => i.status === 'PENDING' || i.status === 'IN_REVIEW').length,
        approved: items.filter((i) => i.status === 'APPROVED').length,
        rejectedOrReturned: items.filter((i) => i.status === 'REJECTED' || i.status === 'RETURNED')
          .length,
      };
    });

    const statusesOrder: WorkflowInstanceStatusDto[] = [
      'PENDING',
      'IN_REVIEW',
      'RETURNED',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
    ];
    const statusBreakdown = statusesOrder.map((st) => ({
      status: st,
      value: filteredDtos.filter((d) => d.status === st).length,
    }));

    // Stage bottlenecks based on pending/in-review tasks
    const bottleneckMap = new Map<
      string,
      {
        stageKey: string;
        stepNameLo: string;
        stepNameEn: string;
        pendingCount: number;
        overdueCount: number;
        waitHoursSum: number;
      }
    >();
    for (const inst of rawInstances) {
      if (
        inst.status !== WorkflowInstanceStatus.PENDING &&
        inst.status !== WorkflowInstanceStatus.IN_REVIEW
      ) {
        continue;
      }
      for (const task of inst.tasks) {
        if (
          task.submissionRound !== inst.submissionRound ||
          task.status !== WorkflowTaskStatus.PENDING
        ) {
          continue;
        }
        const key = `${inst.requestType}:${task.stageOrder}:${task.stepNameEn}`;
        const existing = bottleneckMap.get(key) ?? {
          stageKey: key,
          stepNameLo: task.stepNameLo,
          stepNameEn: task.stepNameEn,
          pendingCount: 0,
          overdueCount: 0,
          waitHoursSum: 0,
        };
        existing.pendingCount += 1;
        if (task.dueAtUtc && task.dueAtUtc <= now) existing.overdueCount += 1;
        existing.waitHoursSum += (now.getTime() - task.createdAt.getTime()) / 3_600_000;
        bottleneckMap.set(key, existing);
      }
    }
    const bottlenecks = Array.from(bottleneckMap.values())
      .map((b) => ({
        stageKey: b.stageKey,
        stepNameLo: b.stepNameLo,
        stepNameEn: b.stepNameEn,
        pendingCount: b.pendingCount,
        overdueCount: b.overdueCount,
        avgWaitHours: b.pendingCount > 0 ? Number((b.waitHoursSum / b.pendingCount).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.overdueCount - a.overdueCount || b.pendingCount - a.pendingCount)
      .slice(0, 8);

    // Daily trend (UTC day in Asia/Vientiane formatting)
    const trendMap = new Map<
      string,
      { submitted: number; completed: number; totalHours: number; completedWithHours: number }
    >();
    for (const d of filteredDtos) {
      const subDate = d.submittedAtUtc.slice(0, 10);
      const bucket = trendMap.get(subDate) ?? {
        submitted: 0,
        completed: 0,
        totalHours: 0,
        completedWithHours: 0,
      };
      bucket.submitted += 1;
      if (d.completedAtUtc) {
        bucket.completed += 1;
        if (d.processingHours !== null) {
          bucket.totalHours += d.processingHours;
          bucket.completedWithHours += 1;
        }
      }
      trendMap.set(subDate, bucket);
    }
    const processingTrend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([date, val]) => ({
        date,
        submitted: val.submitted,
        completed: val.completed,
        avgHours:
          val.completedWithHours > 0
            ? Number((val.totalHours / val.completedWithHours).toFixed(1))
            : 0,
      }));

    const start = (query.page - 1) * query.pageSize;
    const pagedItems = filteredDtos.slice(start, start + query.pageSize);
    const activeDelegationsCount = delegations.filter((d) => d.isCurrentlyEffective).length;

    const kpis: ApprovalDashboardPayload['kpis'] = [
      {
        key: 'my-pending',
        labelKey: 'approvals.kpis.myPending',
        value: myPendingInbox.length,
        unit: 'count',
      },
      {
        key: 'my-submitted',
        labelKey: 'approvals.kpis.mySubmitted',
        value: mySubmittedRequests.length,
        unit: 'count',
      },
      {
        key: 'overdue',
        labelKey: 'approvals.kpis.overdue',
        value: overdueInstances.length,
        unit: 'count',
      },
      {
        key: 'avg-processing-hours',
        labelKey: 'approvals.kpis.avgProcessingHours',
        value: avgProcessingHours,
        unit: 'count',
      },
    ];

    return {
      appliedScope,
      payload: {
        kpis,
        summary: {
          myPendingCount: myPendingInbox.length,
          mySubmittedCount: mySubmittedRequests.length,
          overdueCount: overdueInstances.length,
          avgProcessingHours,
          totalInstancesCount: filteredDtos.length,
          approvedCount,
          rejectedOrReturnedCount,
          activeDelegationsCount,
        },
        charts: {
          volumeByModule,
          statusBreakdown,
          bottlenecks,
          processingTrend,
        },
        myPendingInbox,
        mySubmittedRequests,
        overdueInstances,
        allInstances: {
          items: pagedItems,
          total: filteredDtos.length,
          page: query.page,
          pageSize: query.pageSize,
        },
        definitions,
        delegations,
        departments: departments as DepartmentDto[],
        roles,
        usersForSelect,
        nonLegalSignatureNotice: this.engine.getNonLegalSignatureNotice(),
      },
    };
  }

  async exportApprovals(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const body = approvalExportSchema.parse(rawBody ?? {});
    const { payload } = await this.getDashboard(auth, {
      ...(body.from ? { from: body.from } : {}),
      ...(body.to ? { to: body.to } : {}),
      ...(body.departmentId ? { departmentId: body.departmentId } : {}),
      ...(body.requestType ? { requestType: body.requestType } : {}),
      ...(body.status ? { status: body.status } : {}),
      page: 1,
      pageSize: 100,
    });

    return this.exportService.generateExport<WorkflowInstanceDto>({
      auth,
      moduleCode: 'M07',
      format: body.format,
      locale: body.locale,
      titleLo: 'ລາຍງານສູນອະນຸມັດດິຈິຕອນ (M07)',
      titleEn: 'Digital Approval Center Ledger (M07)',
      filters: body as Record<string, unknown>,
      rows: payload.allInstances.items,
      columns: [
        {
          headerLo: 'ລະຫັດອະນຸມັດ',
          headerEn: 'Approval Code',
          width: 20,
          value: (r) => r.instanceCode,
        },
        { headerLo: 'ປະເພດ', headerEn: 'Request Type', width: 22, value: (r) => r.requestType },
        {
          headerLo: 'ຫົວຂໍ້',
          headerEn: 'Title',
          width: 32,
          value: (r) => (body.locale === 'lo' ? r.titleLo : r.titleEn),
        },
        {
          headerLo: 'ພະແນກ',
          headerEn: 'Department',
          width: 16,
          value: (r) => r.departmentCode ?? '-',
        },
        {
          headerLo: 'ຜູ້ຮ້ອງຂໍ',
          headerEn: 'Requester',
          width: 22,
          value: (r) => (body.locale === 'lo' ? r.requesterNameLo : r.requesterNameEn),
        },
        { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 14, value: (r) => r.status },
        {
          headerLo: 'ຂັ້ນຕອນ',
          headerEn: 'Stage',
          width: 10,
          value: (r) => `${r.currentStageOrder} (v${r.versionNumber})`,
        },
        {
          headerLo: 'ຊົ່ວໂມງປະມວນຜົນ',
          headerEn: 'Hours',
          width: 14,
          value: (r) => r.processingHours ?? '-',
        },
      ],
      correlationId,
    });
  }

  private async buildScopedWhere(
    auth: AuthContext,
    query: ReturnType<typeof approvalDashboardQuerySchema.parse>,
  ): Promise<{ appliedScope: DataScope; whereClause: Prisma.WorkflowInstanceWhereInput }> {
    const scopeCheck = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'approvals:workflow:view',
      query.departmentId,
    );

    const andFilters: Prisma.WorkflowInstanceWhereInput[] = [];

    if (query.requestType) {
      andFilters.push({ requestType: query.requestType as ApprovalRequestType });
    }
    if (query.status) {
      andFilters.push({ status: query.status as WorkflowInstanceStatus });
    }
    if (query.from || query.to) {
      andFilters.push({
        submittedAtUtc: {
          ...(query.from ? { gte: new Date(`${query.from}T00:00:00+07:00`) } : {}),
          ...(query.to ? { lte: new Date(`${query.to}T23:59:59+07:00`) } : {}),
        },
      });
    }
    if (query.q) {
      andFilters.push({
        OR: [
          { instanceCode: { contains: query.q, mode: 'insensitive' } },
          { subjectCode: { contains: query.q, mode: 'insensitive' } },
          { titleLo: { contains: query.q, mode: 'insensitive' } },
          { titleEn: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }

    if (scopeCheck.appliedScope === 'GLOBAL') {
      if (query.departmentId) {
        andFilters.push({ departmentId: query.departmentId });
      }
    } else if (scopeCheck.appliedScope === 'DEPARTMENT') {
      const deptIds = scopeCheck.allowedDepartmentIds ?? [];
      andFilters.push({
        OR: [
          { departmentId: { in: deptIds } },
          { requesterUserId: auth.userId },
          { tasks: { some: { assignedApproverUserId: auth.userId } } },
        ],
      });
    } else {
      // ASSIGNED / OWN -> strict ownership + assignee + active delegator match
      const activeDel = await this.engine.findActiveDelegationsForDelegate(
        this.prisma,
        auth.userId,
        undefined,
        undefined,
        new Date(),
      );
      const delegatorIds = activeDel.map((d) => d.delegatorUserId);
      const delegatorRoleIds = Array.from(
        new Set(activeDel.flatMap((d) => d.delegator.userRoles.map((ur) => ur.roleId))),
      );
      const callerRoleIds = await this.prisma.userRole.findMany({
        where: { userId: auth.userId },
        select: { roleId: true },
      });
      const roleIds = Array.from(
        new Set([...callerRoleIds.map((r) => r.roleId), ...delegatorRoleIds]),
      );

      andFilters.push({
        OR: [
          { requesterUserId: auth.userId },
          ...(auth.employeeId ? [{ requesterEmployeeId: auth.employeeId }] : []),
          { actions: { some: { actorUserId: auth.userId } } },
          { tasks: { some: { assignedApproverUserId: { in: [auth.userId, ...delegatorIds] } } } },
          ...(roleIds.length > 0 ? [{ tasks: { some: { assignedRoleId: { in: roleIds } } } }] : []),
        ],
      });
    }

    return {
      appliedScope: scopeCheck.appliedScope,
      whereClause: andFilters.length > 0 ? { AND: andFilters } : {},
    };
  }

  async getOwnApprovalsForEss(auth: AuthContext): Promise<{
    authorized: boolean;
    pendingInboxCount: number;
    submittedCount: number;
    pendingInboxItems: WorkflowInstanceDto[];
    ownSubmittedItems: WorkflowInstanceDto[];
  }> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const now = new Date();
    const authorized =
      auth.permissionMap.has('approvals:workflow:approve') ||
      auth.permissionMap.has('approvals:workflow:view');

    const ownRaw = await this.prisma.workflowInstance.findMany({
      where: {
        OR: [
          { requesterUserId: auth.userId },
          ...(auth.employeeId ? [{ requesterEmployeeId: auth.employeeId }] : []),
        ],
      },
      orderBy: { submittedAtUtc: 'desc' },
      take: 50,
      include: {
        definition: true,
        workflowVersion: true,
        department: { select: { code: true, nameLo: true, nameEn: true } },
        requesterUser: { select: { displayNameLo: true, displayNameEn: true } },
        tasks: {
          include: {
            assignedApprover: { select: { displayNameLo: true, displayNameEn: true } },
            assignedRole: { select: { code: true } },
            completedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          },
        },
      },
    });

    const activeDel = await this.engine.findActiveDelegationsForDelegate(
      this.prisma,
      auth.userId,
      undefined,
      undefined,
      now,
    );
    const ownSubmittedItems: WorkflowInstanceDto[] = [];
    for (const inst of ownRaw) {
      ownSubmittedItems.push(await this.engine.toInstanceSummaryDto(inst, auth, activeDel, now));
    }

    if (!authorized) {
      return {
        authorized: false,
        pendingInboxCount: 0,
        submittedCount: ownSubmittedItems.length,
        pendingInboxItems: [],
        ownSubmittedItems,
      };
    }

    const { payload } = await this.getDashboard(auth, { scopeView: 'MY_INBOX', pageSize: 20 });
    return {
      authorized: true,
      pendingInboxCount: payload.myPendingInbox.length,
      submittedCount: ownSubmittedItems.length,
      pendingInboxItems: payload.myPendingInbox,
      ownSubmittedItems,
    };
  }

  async getMasterSummaryForDashboard(params: {
    auth: AuthContext;
    requestedDeptId?: string;
    ownOnly: boolean;
    fromStr: string;
    toStr: string;
    prevFromStr: string;
    prevToStr: string;
  }): Promise<{
    current: {
      total: number;
      pending: number;
      overdue: number;
      approved: number;
      avgProcessingHours: number;
    };
    previous: {
      total: number;
      pending: number;
      avgProcessingHours: number;
    };
    byModule: Array<{
      moduleCode: ModuleCode;
      requestType: ApprovalRequestType;
      total: number;
      pending: number;
      avgHours: number;
    }>;
    workflowCountsByRequestType: Record<ApprovalRequestType, number>;
    feedItems: Array<{
      id: string;
      instanceCode: string;
      moduleCode: ModuleCode;
      requestType: ApprovalRequestType;
      titleLo: string;
      titleEn: string;
      departmentCode: string | null;
      submittedDateLocal: string;
      status: WorkflowInstanceStatus;
      isOverdue: boolean;
    }>;
  }> {
    const now = new Date();
    const buildQuery = (f: string, t: string) =>
      approvalDashboardQuerySchema.parse({
        ...(params.requestedDeptId ? { departmentId: params.requestedDeptId } : {}),
        from: f,
        to: t,
        page: 1,
        pageSize: 20,
      });

    const [curScoped, prevScoped] = await Promise.all([
      this.buildScopedWhere(params.auth, buildQuery(params.fromStr, params.toStr)),
      this.buildScopedWhere(params.auth, buildQuery(params.prevFromStr, params.prevToStr)),
    ]);

    const ownClause: Prisma.WorkflowInstanceWhereInput | undefined = params.ownOnly
      ? {
          OR: [
            { requesterUserId: params.auth.userId },
            ...(params.auth.employeeId ? [{ requesterEmployeeId: params.auth.employeeId }] : []),
            { tasks: { some: { assignedApproverUserId: params.auth.userId } } },
          ],
        }
      : undefined;

    const [curRows, prevRows] = await Promise.all([
      this.prisma.workflowInstance.findMany({
        where: ownClause ? { AND: [curScoped.whereClause, ownClause] } : curScoped.whereClause,
        orderBy: { submittedAtUtc: 'desc' },
        select: {
          id: true,
          instanceCode: true,
          requestType: true,
          moduleCode: true,
          titleLo: true,
          titleEn: true,
          status: true,
          dueAtUtc: true,
          submittedAtUtc: true,
          completedAtUtc: true,
          department: { select: { code: true } },
        },
      }),
      this.prisma.workflowInstance.findMany({
        where: ownClause ? { AND: [prevScoped.whereClause, ownClause] } : prevScoped.whereClause,
        select: {
          status: true,
          submittedAtUtc: true,
          completedAtUtc: true,
        },
      }),
    ]);

    let pending = 0;
    let overdue = 0;
    let approved = 0;
    let hoursSum = 0;
    let hoursCount = 0;

    const moduleAgg = new Map<
      ApprovalRequestType,
      { total: number; pending: number; hoursSum: number; hoursCount: number }
    >();
    const workflowCountsByRequestType: Record<ApprovalRequestType, number> = {
      ATTENDANCE_CORRECTION: 0,
      LEAVE_REQUEST: 0,
      DOCUMENT_APPROVAL: 0,
      ASSET_TRANSFER: 0,
      VEHICLE_BOOKING: 0,
      INTERNAL_REQUEST: 0,
    };

    const feedItems: Array<{
      id: string;
      instanceCode: string;
      moduleCode: ModuleCode;
      requestType: ApprovalRequestType;
      titleLo: string;
      titleEn: string;
      departmentCode: string | null;
      submittedDateLocal: string;
      status: WorkflowInstanceStatus;
      isOverdue: boolean;
    }> = [];

    for (const r of curRows) {
      workflowCountsByRequestType[r.requestType] =
        (workflowCountsByRequestType[r.requestType] ?? 0) + 1;
      const isPending =
        r.status === WorkflowInstanceStatus.PENDING ||
        r.status === WorkflowInstanceStatus.IN_REVIEW;
      const isOverdue = Boolean(isPending && r.dueAtUtc && r.dueAtUtc < now);
      if (isPending) pending += 1;
      if (isOverdue) overdue += 1;
      if (r.status === WorkflowInstanceStatus.APPROVED) approved += 1;

      const hrs = r.completedAtUtc
        ? Math.max(0, (r.completedAtUtc.getTime() - r.submittedAtUtc.getTime()) / 3_600_000)
        : null;
      if (hrs !== null) {
        hoursSum += hrs;
        hoursCount += 1;
      }

      const mEntry = moduleAgg.get(r.requestType) ?? {
        total: 0,
        pending: 0,
        hoursSum: 0,
        hoursCount: 0,
      };
      mEntry.total += 1;
      if (isPending) mEntry.pending += 1;
      if (hrs !== null) {
        mEntry.hoursSum += hrs;
        mEntry.hoursCount += 1;
      }
      moduleAgg.set(r.requestType, mEntry);

      if (feedItems.length < 25) {
        feedItems.push({
          id: r.id,
          instanceCode: r.instanceCode,
          moduleCode: (r.moduleCode as ModuleCode) || REQUEST_TO_MODULE[r.requestType],
          requestType: r.requestType,
          titleLo: r.titleLo,
          titleEn: r.titleEn,
          departmentCode: r.department?.code ?? null,
          submittedDateLocal: new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Vientiane',
          }).format(r.submittedAtUtc),
          status: r.status,
          isOverdue,
        });
      }
    }

    let prevPending = 0;
    let prevHoursSum = 0;
    let prevHoursCount = 0;
    for (const p of prevRows) {
      if (
        p.status === WorkflowInstanceStatus.PENDING ||
        p.status === WorkflowInstanceStatus.IN_REVIEW
      ) {
        prevPending += 1;
      }
      if (p.completedAtUtc) {
        prevHoursSum += Math.max(
          0,
          (p.completedAtUtc.getTime() - p.submittedAtUtc.getTime()) / 3_600_000,
        );
        prevHoursCount += 1;
      }
    }

    const byModule = (Object.keys(REQUEST_TO_MODULE) as ApprovalRequestType[]).map((rt) => {
      const m = moduleAgg.get(rt) ?? { total: 0, pending: 0, hoursSum: 0, hoursCount: 0 };
      return {
        moduleCode: REQUEST_TO_MODULE[rt],
        requestType: rt,
        total: m.total,
        pending: m.pending,
        avgHours: m.hoursCount > 0 ? Number((m.hoursSum / m.hoursCount).toFixed(2)) : 0,
      };
    });

    return {
      current: {
        total: curRows.length,
        pending,
        overdue,
        approved,
        avgProcessingHours: hoursCount > 0 ? Number((hoursSum / hoursCount).toFixed(2)) : 0,
      },
      previous: {
        total: prevRows.length,
        pending: prevPending,
        avgProcessingHours:
          prevHoursCount > 0 ? Number((prevHoursSum / prevHoursCount).toFixed(2)) : 0,
      },
      byModule,
      workflowCountsByRequestType,
      feedItems,
    };
  }

  async getReportRowsForM13(params: {
    auth: AuthContext;
    requestTypeFilter?: ApprovalRequestType;
    departmentId?: string;
    m13AllowedDeptIds: string[] | null;
    from?: string;
    to?: string;
    locale: 'lo' | 'en';
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const query = approvalDashboardQuerySchema.parse({
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.from ? { from: params.from } : {}),
      ...(params.to ? { to: params.to } : {}),
      page: 1,
      pageSize: 100,
    });
    const scoped = await this.buildScopedWhere(params.auth, query);
    const clauses: Prisma.WorkflowInstanceWhereInput[] = [scoped.whereClause];
    if (params.requestTypeFilter) {
      clauses.push({ requestType: params.requestTypeFilter });
    }
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({
        OR: [
          { departmentId: { in: params.m13AllowedDeptIds } },
          { requesterUserId: params.auth.userId },
        ],
      });
    }

    const now = new Date();
    const instances = await this.prisma.workflowInstance.findMany({
      where: { AND: clauses },
      orderBy: { submittedAtUtc: 'desc' },
      take: 5000,
      select: {
        instanceCode: true,
        moduleCode: true,
        requestType: true,
        titleLo: true,
        titleEn: true,
        status: true,
        submittedAtUtc: true,
        completedAtUtc: true,
        dueAtUtc: true,
        department: { select: { code: true } },
        requesterUser: { select: { displayNameLo: true, displayNameEn: true } },
      },
    });

    return {
      appliedScope: scoped.appliedScope,
      rows: instances.map((r) => {
        const refEnd = r.completedAtUtc ?? now;
        const processingHours =
          Math.round(
            Math.max(0, (refEnd.getTime() - r.submittedAtUtc.getTime()) / 3_600_000) * 100,
          ) / 100;
        const isPending =
          r.status === WorkflowInstanceStatus.PENDING ||
          r.status === WorkflowInstanceStatus.IN_REVIEW;
        const isOverdue = Boolean(isPending && r.dueAtUtc && r.dueAtUtc <= now);
        return {
          instanceCode: r.instanceCode,
          moduleCode: (r.moduleCode as ModuleCode) || REQUEST_TO_MODULE[r.requestType],
          requestType: r.requestType,
          title: params.locale === 'lo' ? r.titleLo : r.titleEn,
          departmentCode: r.department?.code ?? '-',
          requesterName:
            params.locale === 'lo' ? r.requesterUser.displayNameLo : r.requesterUser.displayNameEn,
          submittedDateLocal: new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Vientiane',
          }).format(r.submittedAtUtc),
          processingHours,
          status: r.status,
          isOverdue: isOverdue ? 'YES' : 'NO',
          referenceCode: r.instanceCode,
          recordSource: 'M07_WORKFLOW',
          employeeOrRequester:
            params.locale === 'lo' ? r.requesterUser.displayNameLo : r.requesterUser.displayNameEn,
          dateLocal: new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Vientiane',
          }).format(r.submittedAtUtc),
          notes: r.titleEn,
        };
      }),
    };
  }
}

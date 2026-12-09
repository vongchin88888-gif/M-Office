import { Inject, Injectable } from '@nestjs/common';
import { getTodayVientianeDateStr } from '@moffice/config';
import { DataScope, LeaveRequestStatus, Prisma } from '@moffice/database';
import type {
  LeaveCalendarEntryDto,
  LeaveDashboardPayload,
  LeavePortionDto,
  LeaveRequestRowDto,
  Locale,
} from '@moffice/types';
import {
  leaveCalendarQuerySchema,
  leaveDashboardQuerySchema,
  leaveExportSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { LeaveService } from './leave.service';

const DASHBOARD_REQUEST_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      fullNameLo: true,
      fullNameEn: true,
    },
  },
  department: {
    select: {
      id: true,
      code: true,
      nameLo: true,
      nameEn: true,
    },
  },
  leaveType: {
    select: {
      id: true,
      code: true,
      nameLo: true,
      nameEn: true,
      isPaid: true,
      allowHalfDay: true,
      isDeductible: true,
      defaultAnnualQuotaDays: true,
      requiresAttachment: true,
      attachmentRequiredAfterDays: true,
    },
  },
  delegateEmployee: {
    select: {
      id: true,
      fullNameLo: true,
      fullNameEn: true,
    },
  },
  attachments: {
    include: {
      fileObject: {
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          objectKey: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.LeaveRequestInclude;

@Injectable()
export class LeaveDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(LeaveService) private readonly leaveService: LeaveService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  private buildScopeClause(params: {
    auth: AuthContext;
    appliedScope: DataScope;
    allowedDepartmentIds: string[] | null;
    scopeView: 'ALL' | 'MY' | 'DEPARTMENT';
    requestedDepartmentId?: string;
  }): Prisma.LeaveRequestWhereInput {
    const isSuperAdmin = params.auth.roleCodes.includes('SUPER_ADMIN');
    const ownClause: Prisma.LeaveRequestWhereInput = {
      OR: [
        { requesterUserId: params.auth.userId },
        ...(params.auth.employeeId ? [{ employeeId: params.auth.employeeId }] : []),
      ],
    };

    if (params.scopeView === 'MY') {
      return ownClause;
    }

    if (params.requestedDepartmentId) {
      return { departmentId: params.requestedDepartmentId };
    }

    if (isSuperAdmin || params.appliedScope === 'GLOBAL') {
      if (params.scopeView === 'DEPARTMENT' && params.auth.departmentId) {
        return { departmentId: params.auth.departmentId };
      }
      return {};
    }

    if (params.appliedScope === 'DEPARTMENT') {
      const deptIds = params.allowedDepartmentIds ?? [];
      return {
        OR: [{ departmentId: { in: deptIds } }, ...(ownClause.OR ?? [])],
      };
    }

    return ownClause;
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: LeaveDashboardPayload; appliedScope: DataScope }> {
    const query = leaveDashboardQuerySchema.parse(rawQuery);
    const todayStr = getTodayVientianeDateStr();
    const year = query.year ?? Number(todayStr.slice(0, 4));
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      query.departmentId,
    );

    const scopeClause = this.buildScopeClause({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: query.scopeView,
      requestedDepartmentId: query.departmentId,
    });

    const baseWhere: Prisma.LeaveRequestWhereInput = {
      deletedAt: null,
      ...scopeClause,
      ...(query.from ? { endDateLocal: { gte: query.from } } : {}),
      ...(query.to ? { startDateLocal: { lte: query.to } } : {}),
      ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
    };

    const [
      allScopedRows,
      leaveTypes,
      policies,
      allBalancesInScope,
      myBalances,
      entitlements,
      recentTransactions,
      holidayCalendars,
      departments,
    ] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: baseWhere,
        include: DASHBOARD_REQUEST_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
      this.leaveService.listLeaveTypes(false),
      this.leaveService.listPolicies(),
      this.leaveService.listBalances(auth, { year, departmentId: query.departmentId }),
      auth.employeeId
        ? this.leaveService.listBalances(auth, { year, employeeId: auth.employeeId })
        : Promise.resolve([]),
      this.leaveService.listEntitlements(auth, { year, departmentId: query.departmentId }),
      this.leaveService.listTransactions(auth, { departmentId: query.departmentId, limit: 40 }),
      this.leaveService.listHolidayCalendars(year),
      this.prisma.department.findMany({
        where: {
          isActive: true,
          ...(appliedScope === 'DEPARTMENT' &&
          allowedDepartmentIds &&
          !auth.roleCodes.includes('SUPER_ADMIN')
            ? { id: { in: allowedDepartmentIds } }
            : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      }),
    ]);

    let totalRequests = 0;
    let pendingApprovalCount = 0;
    let approvedCount = 0;
    let approvedDaysTotal = 0;
    let onLeaveTodayCount = 0;
    let rejectedOrCancelledCount = 0;

    const byTypeMap = new Map<
      string,
      {
        leaveTypeId: string;
        code: string;
        labelLo: string;
        labelEn: string;
        requestsCount: number;
        daysTotal: number;
      }
    >();
    const byStatusMap = new Map<string, number>();
    const byDeptMap = new Map<
      string,
      {
        departmentId: string;
        code: string;
        labelLo: string;
        labelEn: string;
        requestsCount: number;
        daysTotal: number;
      }
    >();
    const monthlyMap = new Map<string, { requestsCount: number; daysTotal: number }>();

    for (const row of allScopedRows) {
      totalRequests += 1;
      const days = Number(row.totalDays);

      if (row.status === LeaveRequestStatus.PENDING_APPROVAL) pendingApprovalCount += 1;
      if (row.status === LeaveRequestStatus.APPROVED) {
        approvedCount += 1;
        approvedDaysTotal = Number((approvedDaysTotal + days).toFixed(2));
        if (row.startDateLocal <= todayStr && row.endDateLocal >= todayStr) {
          onLeaveTodayCount += 1;
        }
      }
      if (
        row.status === LeaveRequestStatus.REJECTED ||
        row.status === LeaveRequestStatus.CANCELLED
      ) {
        rejectedOrCancelledCount += 1;
      }

      byStatusMap.set(row.status, (byStatusMap.get(row.status) ?? 0) + 1);

      const typeBucket = byTypeMap.get(row.leaveTypeId) ?? {
        leaveTypeId: row.leaveType.id,
        code: row.leaveType.code,
        labelLo: row.leaveType.nameLo,
        labelEn: row.leaveType.nameEn,
        requestsCount: 0,
        daysTotal: 0,
      };
      typeBucket.requestsCount += 1;
      typeBucket.daysTotal = Number((typeBucket.daysTotal + days).toFixed(2));
      byTypeMap.set(row.leaveTypeId, typeBucket);

      const deptBucket = byDeptMap.get(row.departmentId) ?? {
        departmentId: row.department.id,
        code: row.department.code,
        labelLo: row.department.nameLo,
        labelEn: row.department.nameEn,
        requestsCount: 0,
        daysTotal: 0,
      };
      deptBucket.requestsCount += 1;
      deptBucket.daysTotal = Number((deptBucket.daysTotal + days).toFixed(2));
      byDeptMap.set(row.departmentId, deptBucket);

      const month = row.startDateLocal.slice(0, 7);
      const mBucket = monthlyMap.get(month) ?? { requestsCount: 0, daysTotal: 0 };
      mBucket.requestsCount += 1;
      mBucket.daysTotal = Number((mBucket.daysTotal + days).toFixed(2));
      monthlyMap.set(month, mBucket);
    }

    const totalEntitledDays = allBalancesInScope
      .filter((b) => b.isDeductible)
      .reduce((acc, b) => acc + b.entitledDays + b.carriedOverDays + b.adjustedDays, 0);
    const totalUsedDays = allBalancesInScope
      .filter((b) => b.isDeductible)
      .reduce((acc, b) => acc + b.usedDays, 0);
    const utilizationRatePct =
      totalEntitledDays > 0 ? Number(((totalUsedDays / totalEntitledDays) * 100).toFixed(1)) : 0;

    // Filter table rows cleanly with status, cross-filter, search & sort
    let filtered = [...allScopedRows];
    if (query.status) {
      filtered = filtered.filter((r) => r.status === query.status);
    }
    if (query.crossFilterKey && query.crossFilterValue) {
      const cfVal = query.crossFilterValue;
      if (query.crossFilterKey === 'status') {
        filtered = filtered.filter((r) => r.status === cfVal);
      } else if (query.crossFilterKey === 'leaveTypeCode') {
        filtered = filtered.filter((r) => r.leaveType.code === cfVal);
      } else if (query.crossFilterKey === 'departmentCode') {
        filtered = filtered.filter((r) => r.department.code === cfVal);
      } else if (query.crossFilterKey === 'month') {
        filtered = filtered.filter((r) => r.startDateLocal.startsWith(cfVal));
      }
    }
    if (query.search) {
      const needle = query.search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.requestCode.toLowerCase().includes(needle) ||
          r.employee.employeeCode.toLowerCase().includes(needle) ||
          r.employee.fullNameLo.toLowerCase().includes(needle) ||
          r.employee.fullNameEn.toLowerCase().includes(needle) ||
          r.leaveType.code.toLowerCase().includes(needle) ||
          r.reasonLo.toLowerCase().includes(needle) ||
          r.reasonEn.toLowerCase().includes(needle),
      );
    }

    const dir = query.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (query.sortBy === 'startDateLocal') {
        return a.startDateLocal.localeCompare(b.startDateLocal) * dir;
      }
      if (query.sortBy === 'requestCode') {
        return a.requestCode.localeCompare(b.requestCode) * dir;
      }
      if (query.sortBy === 'totalDays') {
        return (Number(a.totalDays) - Number(b.totalDays)) * dir;
      }
      if (query.sortBy === 'status') {
        return a.status.localeCompare(b.status) * dir;
      }
      return (a.createdAt.getTime() - b.createdAt.getTime()) * dir;
    });

    const total = filtered.length;
    const startIdx = (query.page - 1) * query.pageSize;
    const pagedRows: LeaveRequestRowDto[] = filtered
      .slice(startIdx, startIdx + query.pageSize)
      .map((r) => this.leaveService.toLeaveRequestRowDto(auth, r));

    const calendarEntries: LeaveCalendarEntryDto[] = allScopedRows
      .filter(
        (r) =>
          r.status === LeaveRequestStatus.APPROVED ||
          r.status === LeaveRequestStatus.PENDING_APPROVAL,
      )
      .slice(0, 120)
      .map((r) => ({
        id: r.id,
        requestCode: r.requestCode,
        employeeId: r.employee.id,
        employeeCode: r.employee.employeeCode,
        employeeNameLo: r.employee.fullNameLo,
        employeeNameEn: r.employee.fullNameEn,
        departmentId: r.department.id,
        departmentCode: r.department.code,
        departmentNameLo: r.department.nameLo,
        departmentNameEn: r.department.nameEn,
        leaveTypeCode: r.leaveType.code,
        leaveTypeNameLo: r.leaveType.nameLo,
        leaveTypeNameEn: r.leaveType.nameEn,
        startDateLocal: r.startDateLocal,
        endDateLocal: r.endDateLocal,
        startPortion: r.startPortion as LeavePortionDto,
        endPortion: r.endPortion as LeavePortionDto,
        totalDays: Number(r.totalDays),
        status: r.status as LeaveCalendarEntryDto['status'],
      }));

    const payload: LeaveDashboardPayload = {
      policyNotice: {
        configurablePolicies: true,
        messageLo: 'ໂຄງສ້າງປະເພດການລາພັກ ແລະ ໂຄຕ້າເລີ່ມຕົ້ນສາມາດປັບແຕ່ງໄດ້ຕາມນະໂຍບາຍ HR ຂອງ LHSE.',
        messageEn:
          'Baseline leave types & quotas are configurable directly by HR Administration to match LHSE policy.',
      },
      kpis: {
        totalRequests,
        pendingApprovalCount,
        approvedCount,
        approvedDaysTotal,
        onLeaveTodayCount,
        utilizationRatePct,
        rejectedOrCancelledCount,
        activeLeaveTypesCount: leaveTypes.length,
      },
      charts: {
        byLeaveType: Array.from(byTypeMap.values()),
        byStatus: Array.from(byStatusMap.entries()).map(([label, value]) => ({
          key: label,
          label,
          value,
        })),
        byDepartment: Array.from(byDeptMap.values()),
        monthlyTrend: Array.from(monthlyMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, v]) => ({ month, ...v })),
      },
      leaveTypes,
      policies,
      entitlements,
      recentTransactions,
      holidayCalendars,
      myBalances,
      teamBalances: {
        items: allBalancesInScope.slice(0, 100),
        total: allBalancesInScope.length,
      },
      requests: {
        items: pagedRows,
        total,
        page: query.page,
        pageSize: query.pageSize,
      },
      calendarEntries,
      departments: departments.map((d) => ({
        id: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        sortOrder: d.sortOrder,
        isActive: d.isActive,
      })),
    };

    return { payload, appliedScope };
  }

  async getCalendar(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ entries: LeaveCalendarEntryDto[]; appliedScope: DataScope }> {
    const query = leaveCalendarQuerySchema.parse(rawQuery);
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      query.departmentId,
    );
    const scopeClause = this.buildScopeClause({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: 'ALL',
      requestedDepartmentId: query.departmentId,
    });

    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        ...scopeClause,
        ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
        status: {
          in: [LeaveRequestStatus.APPROVED, LeaveRequestStatus.PENDING_APPROVAL],
        },
        startDateLocal: { lte: query.to },
        endDateLocal: { gte: query.from },
      },
      include: DASHBOARD_REQUEST_INCLUDE,
      orderBy: [{ startDateLocal: 'asc' }, { requestCode: 'asc' }],
    });

    const entries: LeaveCalendarEntryDto[] = rows.map((r) => ({
      id: r.id,
      requestCode: r.requestCode,
      employeeId: r.employee.id,
      employeeCode: r.employee.employeeCode,
      employeeNameLo: r.employee.fullNameLo,
      employeeNameEn: r.employee.fullNameEn,
      departmentId: r.department.id,
      departmentCode: r.department.code,
      departmentNameLo: r.department.nameLo,
      departmentNameEn: r.department.nameEn,
      leaveTypeCode: r.leaveType.code,
      leaveTypeNameLo: r.leaveType.nameLo,
      leaveTypeNameEn: r.leaveType.nameEn,
      startDateLocal: r.startDateLocal,
      endDateLocal: r.endDateLocal,
      startPortion: r.startPortion as LeavePortionDto,
      endPortion: r.endPortion as LeavePortionDto,
      totalDays: Number(r.totalDays),
      status: r.status as LeaveCalendarEntryDto['status'],
    }));

    return { entries, appliedScope };
  }

  async exportLeave(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = leaveExportSchema.parse(rawBody);
    const { payload } = await this.getDashboard(auth, {
      from: dto.from,
      to: dto.to,
      departmentId: dto.departmentId,
      leaveTypeId: dto.leaveTypeId,
      status: dto.status,
      scopeView: dto.scopeView,
      search: dto.search,
      page: 1,
      pageSize: 100,
    });

    const columns: Array<ExportColumnDef<LeaveRequestRowDto>> = [
      { headerLo: 'ລະຫັດຄຳຂໍ', headerEn: 'Request Code', width: 16, value: (r) => r.requestCode },
      { headerLo: 'ລະຫັດພະນັກງານ', headerEn: 'Emp Code', width: 14, value: (r) => r.employeeCode },
      {
        headerLo: 'ພະນັກງານ',
        headerEn: 'Employee',
        width: 24,
        value: (r) => (dto.locale === 'lo' ? r.employeeNameLo : r.employeeNameEn),
      },
      { headerLo: 'ພະແນກ', headerEn: 'Department', width: 14, value: (r) => r.departmentCode },
      {
        headerLo: 'ປະເພດການລາ',
        headerEn: 'Leave Type',
        width: 20,
        value: (r) => (dto.locale === 'lo' ? r.leaveTypeNameLo : r.leaveTypeNameEn),
      },
      { headerLo: 'ວັນເລີ່ມ', headerEn: 'Start Date', width: 14, value: (r) => r.startDateLocal },
      { headerLo: 'ວັນສິ້ນສຸດ', headerEn: 'End Date', width: 14, value: (r) => r.endDateLocal },
      { headerLo: 'ຈຳນວນວັນ', headerEn: 'Days', width: 10, value: (r) => r.totalDays },
      { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 18, value: (r) => r.status },
      {
        headerLo: 'ເຫດຜົນ',
        headerEn: 'Reason',
        width: 28,
        value: (r) => (dto.locale === 'lo' ? r.reasonLo : r.reasonEn),
      },
    ];

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M04',
      format: dto.format,
      locale: dto.locale,
      titleLo: 'ລາຍງານຄຳຂໍລາພັກ ແລະ ຍອດມື້ລາພັກ (LHSE · M04)',
      titleEn: 'LHSE Leave Requests & Utilization Report (M04)',
      filters: dto as Record<string, unknown>,
      rows: payload.requests.items,
      columns,
      correlationId,
    });
  }

  async getReportRowsForM13(params: {
    auth: AuthContext;
    from?: string;
    to?: string;
    departmentId?: string;
    locale: Locale;
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const fromDate = params.from ?? '2000-01-01';
    const toDate = params.to ?? '2099-12-31';
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      params.auth,
      'leave:request:view',
      params.departmentId,
    );
    const scopeClause = this.buildScopeClause({
      auth: params.auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: 'ALL',
      requestedDepartmentId: params.departmentId,
    });

    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        ...scopeClause,
        startDateLocal: { lte: toDate },
        endDateLocal: { gte: fromDate },
      },
      include: {
        employee: { select: { fullNameLo: true, fullNameEn: true } },
        department: { select: { code: true } },
        leaveType: { select: { nameLo: true, nameEn: true } },
      },
      orderBy: [{ startDateLocal: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });

    return {
      appliedScope,
      rows: rows.map((r) => ({
        requestCode: r.requestCode,
        employeeName: params.locale === 'lo' ? r.employee.fullNameLo : r.employee.fullNameEn,
        departmentCode: r.department.code,
        leaveTypeName: params.locale === 'lo' ? r.leaveType.nameLo : r.leaveType.nameEn,
        startDateLocal: r.startDateLocal,
        endDateLocal: r.endDateLocal,
        totalDays: Number(r.totalDays),
        status: r.status,
      })),
    };
  }

  async getBalanceReportRowsForM13(params: {
    auth: AuthContext;
    from?: string;
    departmentId?: string;
    locale: Locale;
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const year = params.from
      ? Number(params.from.slice(0, 4))
      : Number(getTodayVientianeDateStr().slice(0, 4));
    const { appliedScope } = this.scopeAuth.assertDepartmentFilterAllowed(
      params.auth,
      'leave:request:view',
      params.departmentId,
    );
    const balances = await this.leaveService.listBalances(params.auth, {
      year,
      departmentId: params.departmentId,
    });
    return {
      appliedScope,
      rows: balances.map((b) => ({
        employeeCode: b.employeeCode,
        employeeName: params.locale === 'lo' ? b.employeeNameLo : b.employeeNameEn,
        departmentCode: b.departmentCode,
        leaveTypeCode: b.leaveTypeCode,
        year: b.year,
        entitledDays: b.entitledDays,
        carriedOverDays: b.carriedOverDays,
        pendingDays: b.pendingDays,
        usedDays: b.usedDays,
        expiredDays: b.expiredDays,
        availableDays: b.availableDays,
      })),
    };
  }

  async getPendingReportRowsForM13(params: {
    auth: AuthContext;
    from?: string;
    to?: string;
    departmentId?: string;
    locale: Locale;
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const base = await this.getReportRowsForM13(params);
    return {
      appliedScope: base.appliedScope,
      rows: base.rows.filter(
        (r) => r.status === 'PENDING_APPROVAL' || r.status === 'CANCELLATION_PENDING',
      ),
    };
  }

  async getSummaryForMasterDashboard(
    auth: AuthContext,
    fromStr: string,
    toStr: string,
    departmentId?: string,
  ): Promise<{
    approvedDaysCount: number;
    approvedRequestsCount: number;
    pendingLeaveCount: number;
    buckets: Array<{ key: string; labelLo: string; labelEn: string; count: number }>;
  }> {
    const hasLeavePerm =
      auth.roleCodes.includes('SUPER_ADMIN') || auth.permissionMap.has('leave:request:view');
    if (!hasLeavePerm) {
      return {
        approvedDaysCount: 0,
        approvedRequestsCount: 0,
        pendingLeaveCount: 0,
        buckets: [],
      };
    }

    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      departmentId,
    );
    const scopeClause = this.buildScopeClause({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: 'ALL',
      requestedDepartmentId: departmentId,
    });

    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        ...scopeClause,
        startDateLocal: { lte: toStr },
        endDateLocal: { gte: fromStr },
        status: { in: [LeaveRequestStatus.APPROVED, LeaveRequestStatus.PENDING_APPROVAL] },
      },
      include: {
        leaveType: { select: { code: true, nameLo: true, nameEn: true } },
      },
    });

    let approvedDaysCount = 0;
    let approvedRequestsCount = 0;
    let pendingLeaveCount = 0;
    const typeBuckets = new Map<
      string,
      { key: string; labelLo: string; labelEn: string; count: number }
    >();

    for (const r of rows) {
      if (r.status === LeaveRequestStatus.APPROVED) {
        approvedRequestsCount += 1;
        approvedDaysCount = Number((approvedDaysCount + Number(r.totalDays)).toFixed(2));
        const b = typeBuckets.get(r.leaveType.code) ?? {
          key: r.leaveType.code,
          labelLo: r.leaveType.nameLo,
          labelEn: r.leaveType.nameEn,
          count: 0,
        };
        b.count += 1;
        typeBuckets.set(r.leaveType.code, b);
      } else {
        pendingLeaveCount += 1;
      }
    }

    return {
      approvedDaysCount,
      approvedRequestsCount,
      pendingLeaveCount,
      buckets: Array.from(typeBuckets.values()),
    };
  }
}

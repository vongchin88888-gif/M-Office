import { Inject, Injectable } from '@nestjs/common';
import {
  DocumentAccessType,
  DocumentConfidentiality,
  DocumentDirection,
  DocumentStatus,
  Prisma,
  type DataScope,
} from '@moffice/database';
import type {
  DepartmentDto,
  DocumentDashboardPayload,
  DocumentRowDto,
  ModuleCode,
} from '@moffice/types';
import { documentDashboardQuerySchema, documentExportSchema } from '@moffice/validation';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';

@Injectable()
export class DocumentsDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: DocumentDashboardPayload; appliedScope: DataScope }> {
    const query = documentDashboardQuerySchema.parse(rawQuery);
    const now = new Date();
    const { appliedScope, whereClause } = this.buildScopedWhere(auth, query);

    const [rawDocs, categories, registries, departments, employees] = await Promise.all([
      this.prisma.document.findMany({
        where: whereClause,
        orderBy: this.buildOrderBy(query.sortBy, query.sortDir),
        include: {
          category: true,
          ownerDepartment: { select: { code: true, nameLo: true, nameEn: true } },
          createdByUser: { select: { displayNameLo: true, displayNameEn: true } },
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            include: { fileObject: { select: { mimeType: true } } },
          },
          recipients: { select: { isAcknowledged: true } },
        },
      }),
      this.prisma.documentCategory.findMany({
        where: { isActive: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.documentRegistry.findMany({
        where: { isActive: true },
        orderBy: [{ fiscalYear: 'desc' }, { direction: 'asc' }],
        include: { department: { select: { code: true } } },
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
      this.prisma.employee.findMany({
        where: { deletedAt: null, employmentStatus: { not: 'TERMINATED' } },
        orderBy: { employeeCode: 'asc' },
        take: 200,
        select: {
          id: true,
          employeeCode: true,
          fullNameLo: true,
          fullNameEn: true,
          departmentId: true,
          department: { select: { code: true } },
        },
      }),
    ]);

    const mapped: DocumentRowDto[] = rawDocs.map((d) => {
      const completedAt = d.dispatchedAtUtc ?? d.approvedAtUtc;
      const processingHours =
        d.submittedAtUtc && completedAt
          ? Number(((completedAt.getTime() - d.submittedAtUtc.getTime()) / 3_600_000).toFixed(2))
          : null;

      return {
        id: d.id,
        registryNumber: d.registryNumber,
        direction: d.direction,
        categoryId: d.categoryId,
        categoryCode: d.category.code,
        categoryNameLo: d.category.nameLo,
        categoryNameEn: d.category.nameEn,
        confidentiality: d.confidentiality,
        titleLo: d.titleLo,
        titleEn: d.titleEn,
        summaryLo: d.summaryLo,
        summaryEn: d.summaryEn,
        externalRefNumber: d.externalRefNumber,
        externalParty: d.externalParty,
        documentDate: d.documentDate.toISOString().slice(0, 10),
        dueAtUtc: d.dueAtUtc ? d.dueAtUtc.toISOString() : null,
        isOverdue: Boolean(
          d.dueAtUtc &&
          d.dueAtUtc <= now &&
          d.status !== 'APPROVED' &&
          d.status !== 'DISPATCHED' &&
          d.status !== 'ARCHIVED' &&
          d.status !== 'REJECTED',
        ),
        ownerDepartmentId: d.ownerDepartmentId,
        ownerDepartmentCode: d.ownerDepartment.code,
        ownerDepartmentNameLo: d.ownerDepartment.nameLo,
        ownerDepartmentNameEn: d.ownerDepartment.nameEn,
        createdByUserId: d.createdByUserId,
        createdByNameLo: d.createdByUser.displayNameLo,
        createdByNameEn: d.createdByUser.displayNameEn,
        workflowInstanceId: d.workflowInstanceId,
        currentVersionNo: d.currentVersionNo,
        primaryMimeType: d.versions[0]?.fileObject.mimeType ?? null,
        status: d.status,
        malwareScanStatus: d.malwareScanStatus,
        processingHours,
        recipientCount: d.recipients.length,
        acknowledgedCount: d.recipients.filter((r) => r.isAcknowledged).length,
        createdAtUtc: d.createdAt.toISOString(),
      };
    });

    const filtered = query.overdueOnly ? mapped.filter((d) => d.isOverdue) : mapped;

    const incomingCount = filtered.filter((d) => d.direction === 'INCOMING').length;
    const outgoingCount = filtered.filter((d) => d.direction === 'OUTGOING').length;
    const internalMemoCount = filtered.filter((d) => d.direction === 'INTERNAL_MEMO').length;
    const pendingReviewCount = filtered.filter(
      (d) => d.status === 'SUBMITTED' || d.status === 'REVIEWING' || d.status === 'RETURNED',
    ).length;
    const approvedCount = filtered.filter(
      (d) => d.status === 'APPROVED' || d.status === 'DISPATCHED',
    ).length;
    const dispatchedCount = filtered.filter((d) => d.status === 'DISPATCHED').length;
    const overdueCount = filtered.filter((d) => d.isOverdue).length;
    const archivedCount = filtered.filter((d) => d.status === 'ARCHIVED').length;

    const withHours = filtered.filter((d) => d.processingHours !== null);
    const avgProcessingHours =
      withHours.length > 0
        ? Number(
            (
              withHours.reduce((acc, d) => acc + (d.processingHours ?? 0), 0) / withHours.length
            ).toFixed(2),
          )
        : 0;

    // Document volume by month
    const monthMap = new Map<
      string,
      { incoming: number; outgoing: number; internalMemo: number }
    >();
    for (const d of filtered) {
      const m = d.documentDate.slice(0, 7);
      const bucket = monthMap.get(m) ?? { incoming: 0, outgoing: 0, internalMemo: 0 };
      if (d.direction === 'INCOMING') bucket.incoming += 1;
      else if (d.direction === 'OUTGOING') bucket.outgoing += 1;
      else bucket.internalMemo += 1;
      monthMap.set(m, bucket);
    }
    const volumeByMonth = Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([month, counts]) => ({ month, ...counts }));

    // Document categories + Processing time by category
    const byCategory = categories.map((c) => ({
      categoryCode: c.code,
      nameLo: c.nameLo,
      nameEn: c.nameEn,
      value: filtered.filter((d) => d.categoryId === c.id).length,
    }));

    const processingTimeByCategory = categories.map((c) => {
      const matching = filtered.filter((d) => d.categoryId === c.id && d.processingHours !== null);
      const avg =
        matching.length > 0
          ? Number(
              (
                matching.reduce((s, d) => s + (d.processingHours ?? 0), 0) / matching.length
              ).toFixed(2),
            )
          : 0;
      return {
        categoryCode: c.code,
        nameLo: c.nameLo,
        nameEn: c.nameEn,
        avgHours: avg,
      };
    });

    // Department distribution
    const byDepartment = departments.map((dept) => {
      const deptDocs = filtered.filter((d) => d.ownerDepartmentId === dept.id);
      return {
        departmentId: dept.id,
        code: dept.code,
        nameLo: dept.nameLo,
        nameEn: dept.nameEn,
        value: deptDocs.length,
        overdue: deptDocs.filter((d) => d.isOverdue).length,
      };
    });

    const start = (query.page - 1) * query.pageSize;
    const pagedItems = filtered.slice(start, start + query.pageSize);

    const kpis: DocumentDashboardPayload['kpis'] = [
      {
        key: 'total-documents',
        labelKey: 'documents.kpis.total',
        value: filtered.length,
        unit: 'count',
      },
      {
        key: 'incoming-outgoing',
        labelKey: 'documents.kpis.incoming',
        value: incomingCount + outgoingCount,
        unit: 'count',
      },
      {
        key: 'pending-review',
        labelKey: 'documents.kpis.pendingReview',
        value: pendingReviewCount,
        unit: 'count',
      },
      {
        key: 'approved',
        labelKey: 'documents.kpis.approved',
        value: approvedCount,
        unit: 'count',
      },
      {
        key: 'overdue',
        labelKey: 'documents.kpis.overdue',
        value: overdueCount,
        unit: 'count',
      },
    ];

    return {
      appliedScope,
      payload: {
        kpis,
        summary: {
          totalDocumentsCount: filtered.length,
          incomingCount,
          outgoingCount,
          internalMemoCount,
          pendingReviewCount,
          approvedCount,
          dispatchedCount,
          overdueCount,
          archivedCount,
          avgProcessingHours,
        },
        charts: {
          volumeByMonth,
          byCategory,
          byDepartment,
          processingTimeByCategory,
        },
        table: {
          items: pagedItems,
          total: filtered.length,
          page: query.page,
          pageSize: query.pageSize,
        },
        categories,
        registries: registries.map((r) => ({
          id: r.id,
          code: r.code,
          direction: r.direction,
          nameLo: r.nameLo,
          nameEn: r.nameEn,
          prefixPattern: r.prefixPattern,
          fiscalYear: r.fiscalYear,
          padLength: r.padLength,
          nextSeq: r.nextSeq,
          departmentId: r.departmentId,
          departmentCode: r.department?.code ?? null,
          isActive: r.isActive,
        })),
        departments: departments as DepartmentDto[],
        employeesForRouting: employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullNameLo: e.fullNameLo,
          fullNameEn: e.fullNameEn,
          departmentId: e.departmentId,
          departmentCode: e.department.code,
        })),
      },
    };
  }

  async exportDocuments(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const body = documentExportSchema.parse(rawBody ?? {});
    const { payload } = await this.getDashboard(auth, {
      ...(body.from ? { from: body.from } : {}),
      ...(body.to ? { to: body.to } : {}),
      ...(body.departmentId ? { departmentId: body.departmentId } : {}),
      ...(body.direction ? { direction: body.direction } : {}),
      ...(body.categoryId ? { categoryId: body.categoryId } : {}),
      ...(body.confidentiality ? { confidentiality: body.confidentiality } : {}),
      ...(body.status ? { status: body.status } : {}),
      ...(body.q ? { q: body.q } : {}),
      page: 1,
      pageSize: 100,
    });

    if (payload.table.items.length > 0) {
      await this.prisma.documentAccessLog.create({
        data: {
          documentId: payload.table.items[0]!.id,
          userId: auth.userId,
          accessType: DocumentAccessType.EXPORT,
          granted: true,
          reason: `Exported ${payload.table.items.length} documents (${body.format})`,
          correlationId,
        },
      });
    }

    return this.exportService.generateExport<DocumentRowDto>({
      auth,
      moduleCode: 'M05' as ModuleCode,
      format: body.format,
      locale: body.locale,
      titleLo: 'ທະບຽນເອກະສານທາງການ M-Office (M05)',
      titleEn: 'M-Office Document Register Report (M05)',
      filters: body as Record<string, unknown>,
      rows: payload.table.items,
      columns: [
        {
          headerLo: 'ເລກທີທະບຽນ',
          headerEn: 'Registry No.',
          width: 20,
          value: (r) => r.registryNumber,
        },
        { headerLo: 'ທິດທາງ', headerEn: 'Direction', width: 15, value: (r) => r.direction },
        {
          headerLo: 'ປະເພດ',
          headerEn: 'Category',
          width: 18,
          value: (r) => (body.locale === 'lo' ? r.categoryNameLo : r.categoryNameEn),
        },
        {
          headerLo: 'ຄວາມລັບ',
          headerEn: 'Confidentiality',
          width: 20,
          value: (r) => r.confidentiality,
        },
        {
          headerLo: 'ຫົວຂໍ້',
          headerEn: 'Title',
          width: 32,
          value: (r) => (body.locale === 'lo' ? r.titleLo : r.titleEn),
        },
        { headerLo: 'ພະແນກ', headerEn: 'Dept', width: 12, value: (r) => r.ownerDepartmentCode },
        { headerLo: 'ວັນທີ', headerEn: 'Date', width: 14, value: (r) => r.documentDate },
        { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 14, value: (r) => r.status },
      ],
      correlationId,
    });
  }

  private buildScopedWhere(
    auth: AuthContext,
    query: ReturnType<typeof documentDashboardQuerySchema.parse>,
  ): { appliedScope: DataScope; whereClause: Prisma.DocumentWhereInput } {
    const scopeCheck = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'documents:record:view',
      query.departmentId,
    );

    const andFilters: Prisma.DocumentWhereInput[] = [{ deletedAt: null }];

    if (query.direction) andFilters.push({ direction: query.direction as DocumentDirection });
    if (query.categoryId) andFilters.push({ categoryId: query.categoryId });
    if (query.categoryCode) andFilters.push({ category: { code: query.categoryCode } });
    if (query.confidentiality) {
      andFilters.push({ confidentiality: query.confidentiality as DocumentConfidentiality });
    }
    if (query.status) andFilters.push({ status: query.status as DocumentStatus });
    if (query.from || query.to) {
      andFilters.push({
        documentDate: {
          ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
          ...(query.to ? { lte: new Date(`${query.to}T00:00:00.000Z`) } : {}),
        },
      });
    }
    if (query.q) {
      andFilters.push({
        OR: [
          { registryNumber: { contains: query.q, mode: 'insensitive' } },
          { titleLo: { contains: query.q, mode: 'insensitive' } },
          { titleEn: { contains: query.q, mode: 'insensitive' } },
          { summaryLo: { contains: query.q, mode: 'insensitive' } },
          { summaryEn: { contains: query.q, mode: 'insensitive' } },
          { externalParty: { contains: query.q, mode: 'insensitive' } },
          { externalRefNumber: { contains: query.q, mode: 'insensitive' } },
          { metadataKeywords: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }

    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const confGrant = auth.permissionMap.get('documents:confidential:view');
    const hasGlobalConf = isSuperAdmin || confGrant?.dataScope === 'GLOBAL';
    const confDeptIds = confGrant?.dataScope === 'DEPARTMENT' ? confGrant.departmentScopeIds : [];

    // 1. Structural access scope filter (Global vs Department vs Assigned/Own)
    if (scopeCheck.appliedScope === 'GLOBAL') {
      if (query.departmentId) andFilters.push({ ownerDepartmentId: query.departmentId });
    } else if (scopeCheck.appliedScope === 'DEPARTMENT') {
      const deptIds = scopeCheck.allowedDepartmentIds ?? [];
      andFilters.push({
        OR: [
          { confidentiality: DocumentConfidentiality.PUBLIC },
          { ownerDepartmentId: { in: deptIds } },
          { createdByUserId: auth.userId },
          { recipients: { some: { recipientDepartmentId: { in: deptIds } } } },
          { recipients: { some: { recipientUserId: auth.userId } } },
          ...(auth.employeeId
            ? [{ recipients: { some: { recipientEmployeeId: auth.employeeId } } }]
            : []),
        ],
      });
    } else {
      andFilters.push({
        OR: [
          { confidentiality: DocumentConfidentiality.PUBLIC },
          { createdByUserId: auth.userId },
          { recipients: { some: { recipientUserId: auth.userId } } },
          ...(auth.employeeId
            ? [
                { recipients: { some: { recipientEmployeeId: auth.employeeId } } },
                { routings: { some: { toEmployeeId: auth.employeeId } } },
              ]
            : []),
          ...(auth.departmentId
            ? [
                {
                  AND: [
                    {
                      confidentiality: {
                        in: [
                          DocumentConfidentiality.INTERNAL,
                          DocumentConfidentiality.DEPARTMENT_RESTRICTED,
                        ],
                      },
                    },
                    {
                      OR: [
                        { ownerDepartmentId: auth.departmentId },
                        { recipients: { some: { recipientDepartmentId: auth.departmentId } } },
                      ],
                    },
                  ],
                },
              ]
            : []),
        ],
      });
    }

    // 2. Confidentiality clearance barrier for CONFIDENTIAL / SECRET documents
    if (!hasGlobalConf) {
      andFilters.push({
        OR: [
          {
            confidentiality: {
              notIn: [DocumentConfidentiality.CONFIDENTIAL, DocumentConfidentiality.SECRET],
            },
          },
          { createdByUserId: auth.userId },
          { recipients: { some: { recipientUserId: auth.userId } } },
          ...(auth.employeeId
            ? [
                { recipients: { some: { recipientEmployeeId: auth.employeeId } } },
                { routings: { some: { toEmployeeId: auth.employeeId } } },
              ]
            : []),
          ...(confDeptIds.length > 0 ? [{ ownerDepartmentId: { in: confDeptIds } }] : []),
        ],
      });
    }

    return {
      appliedScope: scopeCheck.appliedScope,
      whereClause: { AND: andFilters },
    };
  }

  private buildOrderBy(
    sortBy: string,
    sortDir: 'asc' | 'desc',
  ): Prisma.DocumentOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'documentDate':
        return [{ documentDate: sortDir }, { createdAt: 'desc' }];
      case 'registryNumber':
        return [{ registryNumber: sortDir }];
      case 'status':
        return [{ status: sortDir }, { createdAt: 'desc' }];
      default:
        return [{ createdAt: sortDir }];
    }
  }

  async getOwnDocumentsSummaryForEss(auth: AuthContext): Promise<{
    totalMyDocs: number;
    unreadRoutedCount: number;
    items: DocumentRowDto[];
  }> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const now = new Date();
    const hasGlobalConf =
      auth.permissionMap.get('documents:confidential:view')?.dataScope === 'GLOBAL';
    const rawDocs = await this.prisma.document.findMany({
      where: {
        deletedAt: null,
        AND: [
          {
            OR: [
              { createdByUserId: auth.userId },
              { recipients: { some: { recipientUserId: auth.userId } } },
              ...(auth.employeeId
                ? [
                    { recipients: { some: { recipientEmployeeId: auth.employeeId } } },
                    { routings: { some: { toEmployeeId: auth.employeeId } } },
                  ]
                : []),
            ],
          },
          ...(hasGlobalConf
            ? []
            : [
                {
                  OR: [
                    {
                      confidentiality: {
                        notIn: [
                          DocumentConfidentiality.CONFIDENTIAL,
                          DocumentConfidentiality.SECRET,
                        ],
                      },
                    },
                    { createdByUserId: auth.userId },
                    { recipients: { some: { recipientUserId: auth.userId } } },
                    ...(auth.employeeId
                      ? [
                          { recipients: { some: { recipientEmployeeId: auth.employeeId } } },
                          { routings: { some: { toEmployeeId: auth.employeeId } } },
                        ]
                      : []),
                  ],
                },
              ]),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        category: true,
        ownerDepartment: { select: { code: true, nameLo: true, nameEn: true } },
        createdByUser: { select: { displayNameLo: true, displayNameEn: true } },
        versions: {
          orderBy: { versionNo: 'desc' },
          take: 1,
          include: { fileObject: { select: { mimeType: true } } },
        },
        recipients: {
          select: { isAcknowledged: true, recipientUserId: true, recipientEmployeeId: true },
        },
      },
    });

    let unreadRoutedCount = 0;
    const items: DocumentRowDto[] = rawDocs.map((d) => {
      const completedAt = d.dispatchedAtUtc ?? d.approvedAtUtc;
      const processingHours =
        d.submittedAtUtc && completedAt
          ? Number(((completedAt.getTime() - d.submittedAtUtc.getTime()) / 3_600_000).toFixed(2))
          : null;
      const myUnread = d.recipients.some(
        (r) =>
          !r.isAcknowledged &&
          (r.recipientUserId === auth.userId ||
            (auth.employeeId && r.recipientEmployeeId === auth.employeeId)),
      );
      if (myUnread) unreadRoutedCount += 1;

      return {
        id: d.id,
        registryNumber: d.registryNumber,
        direction: d.direction,
        categoryId: d.categoryId,
        categoryCode: d.category.code,
        categoryNameLo: d.category.nameLo,
        categoryNameEn: d.category.nameEn,
        confidentiality: d.confidentiality,
        titleLo: d.titleLo,
        titleEn: d.titleEn,
        summaryLo: d.summaryLo,
        summaryEn: d.summaryEn,
        externalRefNumber: d.externalRefNumber,
        externalParty: d.externalParty,
        documentDate: d.documentDate.toISOString().slice(0, 10),
        dueAtUtc: d.dueAtUtc ? d.dueAtUtc.toISOString() : null,
        isOverdue: Boolean(
          d.dueAtUtc &&
          d.dueAtUtc <= now &&
          d.status !== 'APPROVED' &&
          d.status !== 'DISPATCHED' &&
          d.status !== 'ARCHIVED' &&
          d.status !== 'REJECTED',
        ),
        ownerDepartmentId: d.ownerDepartmentId,
        ownerDepartmentCode: d.ownerDepartment.code,
        ownerDepartmentNameLo: d.ownerDepartment.nameLo,
        ownerDepartmentNameEn: d.ownerDepartment.nameEn,
        createdByUserId: d.createdByUserId,
        createdByNameLo: d.createdByUser.displayNameLo,
        createdByNameEn: d.createdByUser.displayNameEn,
        workflowInstanceId: d.workflowInstanceId,
        currentVersionNo: d.currentVersionNo,
        primaryMimeType: d.versions[0]?.fileObject.mimeType ?? null,
        status: d.status,
        malwareScanStatus: d.malwareScanStatus,
        processingHours,
        recipientCount: d.recipients.length,
        acknowledgedCount: d.recipients.filter((r) => r.isAcknowledged).length,
        createdAtUtc: d.createdAt.toISOString(),
      };
    });

    return {
      totalMyDocs: items.length,
      unreadRoutedCount,
      items,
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
      incoming: number;
      outgoing: number;
      internalMemo: number;
      pendingReview: number;
      approvedOrDispatched: number;
      overdue: number;
      avgProcessingHours: number;
    };
    previous: {
      total: number;
      incoming: number;
      outgoing: number;
    };
    trend: Array<{ bucket: string; incoming: number; outgoing: number; internalMemo: number }>;
    feedItems: Array<{
      id: string;
      registryNumber: string;
      direction: DocumentDirection;
      titleLo: string;
      titleEn: string;
      departmentCode: string;
      documentDate: string;
      status: DocumentStatus;
      isOverdue: boolean;
    }>;
  }> {
    const now = new Date();
    const buildQuery = (f: string, t: string) =>
      documentDashboardQuerySchema.parse({
        ...(params.requestedDeptId ? { departmentId: params.requestedDeptId } : {}),
        from: f,
        to: t,
        page: 1,
        pageSize: 20,
      });

    const curScoped = this.buildScopedWhere(params.auth, buildQuery(params.fromStr, params.toStr));
    const prevScoped = this.buildScopedWhere(
      params.auth,
      buildQuery(params.prevFromStr, params.prevToStr),
    );

    const ownClause: Prisma.DocumentWhereInput | undefined = params.ownOnly
      ? {
          OR: [
            { createdByUserId: params.auth.userId },
            { recipients: { some: { recipientUserId: params.auth.userId } } },
            ...(params.auth.employeeId
              ? [
                  { recipients: { some: { recipientEmployeeId: params.auth.employeeId } } },
                  { routings: { some: { toEmployeeId: params.auth.employeeId } } },
                ]
              : []),
          ],
        }
      : undefined;

    const [curDocs, prevDocs] = await Promise.all([
      this.prisma.document.findMany({
        where: ownClause ? { AND: [curScoped.whereClause, ownClause] } : curScoped.whereClause,
        orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          registryNumber: true,
          direction: true,
          titleLo: true,
          titleEn: true,
          documentDate: true,
          dueAtUtc: true,
          status: true,
          submittedAtUtc: true,
          approvedAtUtc: true,
          dispatchedAtUtc: true,
          ownerDepartment: { select: { code: true } },
        },
      }),
      this.prisma.document.findMany({
        where: ownClause ? { AND: [prevScoped.whereClause, ownClause] } : prevScoped.whereClause,
        select: { direction: true },
      }),
    ]);

    const spanDays =
      Math.round(
        (new Date(`${params.toStr}T00:00:00Z`).getTime() -
          new Date(`${params.fromStr}T00:00:00Z`).getTime()) /
          86_400_000,
      ) + 1;
    const useMonthly = spanDays > 45;

    let incoming = 0;
    let outgoing = 0;
    let internalMemo = 0;
    let pendingReview = 0;
    let approvedOrDispatched = 0;
    let overdue = 0;
    let procHoursSum = 0;
    let procHoursCount = 0;

    const trendMap = new Map<
      string,
      { bucket: string; incoming: number; outgoing: number; internalMemo: number }
    >();
    const feedItems: Array<{
      id: string;
      registryNumber: string;
      direction: DocumentDirection;
      titleLo: string;
      titleEn: string;
      departmentCode: string;
      documentDate: string;
      status: DocumentStatus;
      isOverdue: boolean;
    }> = [];

    for (const d of curDocs) {
      if (d.direction === DocumentDirection.INCOMING) incoming += 1;
      else if (d.direction === DocumentDirection.OUTGOING) outgoing += 1;
      else internalMemo += 1;

      if (d.status === DocumentStatus.SUBMITTED || d.status === DocumentStatus.REVIEWING) {
        pendingReview += 1;
      }
      if (d.status === DocumentStatus.APPROVED || d.status === DocumentStatus.DISPATCHED) {
        approvedOrDispatched += 1;
      }
      const isOverdue = Boolean(
        d.dueAtUtc &&
        d.dueAtUtc <= now &&
        d.status !== DocumentStatus.APPROVED &&
        d.status !== DocumentStatus.DISPATCHED &&
        d.status !== DocumentStatus.ARCHIVED &&
        d.status !== DocumentStatus.REJECTED,
      );
      if (isOverdue) overdue += 1;

      const completedAt = d.dispatchedAtUtc ?? d.approvedAtUtc;
      if (d.submittedAtUtc && completedAt) {
        const hrs = Math.max(0, (completedAt.getTime() - d.submittedAtUtc.getTime()) / 3_600_000);
        procHoursSum += hrs;
        procHoursCount += 1;
      }

      const dateIso = d.documentDate.toISOString().slice(0, 10);
      const bKey = useMonthly ? dateIso.slice(0, 7) : dateIso;
      const bEntry = trendMap.get(bKey) ?? {
        bucket: bKey,
        incoming: 0,
        outgoing: 0,
        internalMemo: 0,
      };
      if (d.direction === DocumentDirection.INCOMING) bEntry.incoming += 1;
      else if (d.direction === DocumentDirection.OUTGOING) bEntry.outgoing += 1;
      else bEntry.internalMemo += 1;
      trendMap.set(bKey, bEntry);

      if (feedItems.length < 25) {
        feedItems.push({
          id: d.id,
          registryNumber: d.registryNumber,
          direction: d.direction,
          titleLo: d.titleLo,
          titleEn: d.titleEn,
          departmentCode: d.ownerDepartment.code,
          documentDate: dateIso,
          status: d.status,
          isOverdue,
        });
      }
    }

    let prevIncoming = 0;
    let prevOutgoing = 0;
    for (const p of prevDocs) {
      if (p.direction === DocumentDirection.INCOMING) prevIncoming += 1;
      else if (p.direction === DocumentDirection.OUTGOING) prevOutgoing += 1;
    }

    return {
      current: {
        total: curDocs.length,
        incoming,
        outgoing,
        internalMemo,
        pendingReview,
        approvedOrDispatched,
        overdue,
        avgProcessingHours:
          procHoursCount > 0 ? Number((procHoursSum / procHoursCount).toFixed(2)) : 0,
      },
      previous: {
        total: prevDocs.length,
        incoming: prevIncoming,
        outgoing: prevOutgoing,
      },
      trend: Array.from(trendMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)),
      feedItems,
    };
  }

  async getReportRowsForM13(params: {
    auth: AuthContext;
    departmentId?: string;
    m13AllowedDeptIds: string[] | null;
    from?: string;
    to?: string;
    locale: 'lo' | 'en';
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const query = documentDashboardQuerySchema.parse({
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.from ? { from: params.from } : {}),
      ...(params.to ? { to: params.to } : {}),
      page: 1,
      pageSize: 100,
    });
    const scoped = this.buildScopedWhere(params.auth, query);
    const extraClauses: Prisma.DocumentWhereInput[] = [scoped.whereClause];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      extraClauses.push({
        OR: [
          { ownerDepartmentId: { in: params.m13AllowedDeptIds } },
          { createdByUserId: params.auth.userId },
          { recipients: { some: { recipientDepartmentId: { in: params.m13AllowedDeptIds } } } },
        ],
      });
    }

    const now = new Date();
    const docs = await this.prisma.document.findMany({
      where: { AND: extraClauses },
      orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
      take: 5000,
      include: {
        category: { select: { nameLo: true, nameEn: true } },
        ownerDepartment: { select: { code: true } },
      },
    });

    return {
      appliedScope: scoped.appliedScope,
      rows: docs.map((d) => {
        const completedAt = d.dispatchedAtUtc ?? d.approvedAtUtc;
        const processingHours =
          d.submittedAtUtc && completedAt
            ? Math.round(
                Math.max(0, (completedAt.getTime() - d.submittedAtUtc.getTime()) / 3_600_000) * 100,
              ) / 100
            : 0;
        const isOverdue = Boolean(
          d.dueAtUtc &&
          d.dueAtUtc <= now &&
          d.status !== DocumentStatus.APPROVED &&
          d.status !== DocumentStatus.DISPATCHED &&
          d.status !== DocumentStatus.ARCHIVED &&
          d.status !== DocumentStatus.REJECTED,
        );
        return {
          registryNumber: d.registryNumber,
          documentDate: d.documentDate.toISOString().slice(0, 10),
          direction: d.direction,
          categoryName: params.locale === 'lo' ? d.category.nameLo : d.category.nameEn,
          confidentiality: d.confidentiality,
          title: params.locale === 'lo' ? d.titleLo : d.titleEn,
          departmentCode: d.ownerDepartment.code,
          status: d.status,
          processingHours,
          isOverdue: isOverdue ? 'YES' : 'NO',
        };
      }),
    };
  }
}

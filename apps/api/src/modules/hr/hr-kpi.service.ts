import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApprovalRequestType,
  DataScope,
  EmployeeKpiReviewStatus,
  KpiCycleStatus,
  KpiMetricCategory,
  Prisma,
} from '@moffice/database';
import type {
  EmployeeKpiReviewStatusDto,
  KpiCycleDto,
  KpiCycleStatusDto,
  KpiDashboardPayload,
  KpiEvaluationDetailDto,
  KpiEvaluationRowDto,
  KpiMetricCategoryDto,
  KpiMetricTemplateDto,
  Locale,
} from '@moffice/types';
import {
  createKpiCycleSchema,
  createKpiEvaluationSchema,
  createKpiMetricTemplateSchema,
  kpiDashboardQuerySchema,
  kpiExportSchema,
  submitKpiManagerReviewSchema,
  submitKpiSelfAssessmentSchema,
  updateKpiCycleSchema,
  updateKpiMetricTemplateSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
  ApprovalWorkflowPostCommitContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import { NotificationsService } from '../platform-ui/notifications.service';
import { SseService } from '../../platform/sse/sse.service';
import { computeWeightedKpiScore, resolveKpiRatingBand } from './kpi-scoring.util';

const EVAL_INCLUDE = {
  cycle: {
    select: {
      id: true,
      cycleCode: true,
      nameLo: true,
      nameEn: true,
      year: true,
    },
  },
  employee: {
    select: {
      id: true,
      employeeCode: true,
      fullNameLo: true,
      fullNameEn: true,
      managerId: true,
      user: { select: { id: true } },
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
  reviewerEmployee: {
    select: {
      id: true,
      fullNameLo: true,
      fullNameEn: true,
    },
  },
  items: {
    orderBy: [{ sortOrder: 'asc' as const }, { titleEn: 'asc' as const }],
  },
} satisfies Prisma.KpiEvaluationInclude;

type EvalWithRelations = Prisma.KpiEvaluationGetPayload<{
  include: typeof EVAL_INCLUDE;
}>;

@Injectable()
export class HrKpiService implements ApprovalSubjectHandler, OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('KpiEvaluation', this);
  }

  private async nextEvaluationCodeInTx(
    tx: Prisma.TransactionClient,
    year: number,
  ): Promise<string> {
    const prefix = `KPI-${year}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m02-kpi-seq:${prefix}`}))`;
    const latest = await tx.kpiEvaluation.findFirst({
      where: { evaluationCode: { startsWith: prefix } },
      orderBy: { evaluationCode: 'desc' },
      select: { evaluationCode: true },
    });
    const seq = latest ? Number.parseInt(latest.evaluationCode.slice(prefix.length), 10) + 1 : 1;
    const safeSeq = Number.isFinite(seq) && seq > 0 ? seq : 1;
    return `${prefix}${String(safeSeq).padStart(5, '0')}`;
  }

  private buildScopeWhere(params: {
    auth: AuthContext;
    appliedScope: DataScope;
    allowedDepartmentIds: string[] | null;
    scopeView: 'ALL' | 'MY' | 'DEPARTMENT';
    requestedDepartmentId?: string;
  }): Prisma.KpiEvaluationWhereInput {
    const isSuperAdmin = params.auth.roleCodes.includes('SUPER_ADMIN');
    const ownClause: Prisma.KpiEvaluationWhereInput = params.auth.employeeId
      ? {
          OR: [
            { employeeId: params.auth.employeeId },
            { reviewerEmployeeId: params.auth.employeeId },
          ],
        }
      : { id: '00000000-0000-0000-0000-000000000000' };

    if (params.scopeView === 'MY') return ownClause;
    if (params.requestedDepartmentId) return { departmentId: params.requestedDepartmentId };

    if (isSuperAdmin || params.appliedScope === 'GLOBAL') {
      if (params.scopeView === 'DEPARTMENT' && params.auth.departmentId) {
        return { departmentId: params.auth.departmentId };
      }
      return {};
    }

    if (params.appliedScope === 'DEPARTMENT') {
      const deptIds = params.allowedDepartmentIds ?? [];
      return {
        OR: [
          { departmentId: { in: deptIds } },
          ...(params.auth.employeeId ? [{ employeeId: params.auth.employeeId }] : []),
        ],
      };
    }

    return ownClause;
  }

  private assertCanReadOrReview(
    auth: AuthContext,
    row: { employeeId: string; departmentId: string; reviewerEmployeeId: string | null },
    permCode: string,
  ): void {
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    if (isSuperAdmin) return;
    if (
      auth.employeeId &&
      (row.employeeId === auth.employeeId || row.reviewerEmployeeId === auth.employeeId)
    ) {
      return;
    }

    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permCode,
    );
    if (appliedScope === 'GLOBAL') return;
    if (
      appliedScope === 'DEPARTMENT' &&
      allowedDepartmentIds &&
      allowedDepartmentIds.includes(row.departmentId)
    ) {
      return;
    }

    throw new ForbiddenException({
      code: 'RBAC_SCOPE_DENIED',
      messageKey: 'errors.rbac.ownScopeDenied',
      message: 'Access denied to KPI evaluation outside your authorized scope.',
    });
  }

  async listCycles(auth: AuthContext): Promise<KpiCycleDto[]> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:view',
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

    const cycles = await this.prisma.kpiCycle.findMany({
      where:
        isSuperAdmin || appliedScope === 'GLOBAL' || appliedScope === 'OWN'
          ? {}
          : {
              OR: [
                { departmentId: null },
                ...(allowedDepartmentIds ? [{ departmentId: { in: allowedDepartmentIds } }] : []),
              ],
            },
      include: {
        department: { select: { code: true, nameLo: true, nameEn: true } },
        templates: {
          where: { isActive: true },
          include: { department: { select: { code: true } } },
          orderBy: [{ code: 'asc' }],
        },
        _count: { select: { evaluations: true } },
        evaluations: {
          where: { status: EmployeeKpiReviewStatus.COMPLETED, deletedAt: null },
          select: { id: true },
        },
      },
      orderBy: [{ year: 'desc' }, { startDateLocal: 'desc' }],
    });

    return cycles.map((c) => ({
      id: c.id,
      cycleCode: c.cycleCode,
      year: c.year,
      nameLo: c.nameLo,
      nameEn: c.nameEn,
      startDateLocal: c.startDateLocal,
      endDateLocal: c.endDateLocal,
      status: c.status as KpiCycleStatusDto,
      departmentId: c.departmentId,
      departmentCode: c.department?.code ?? null,
      departmentNameLo: c.department?.nameLo ?? null,
      departmentNameEn: c.department?.nameEn ?? null,
      templatesCount: c.templates.length,
      evaluationsCount: c._count.evaluations,
      completedCount: c.evaluations.length,
      templates: c.templates.map((t) => this.toTemplateDto(t)),
    }));
  }

  async createCycle(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiCycleDto> {
    const dto = createKpiCycleSchema.parse(rawBody);
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:manage',
      dto.departmentId ?? undefined,
    );

    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.kpiCycle.findUnique({ where: { cycleCode: dto.cycleCode } });
      if (existing) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: `KPI cycle code "${dto.cycleCode}" already exists.`,
        });
      }
      const created = await tx.kpiCycle.create({
        data: {
          cycleCode: dto.cycleCode,
          year: dto.year,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          startDateLocal: dto.startDateLocal,
          endDateLocal: dto.endDateLocal,
          status: dto.status as KpiCycleStatus,
          departmentId: dto.departmentId ?? null,
          createdByUserId: auth.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_CYCLE_CREATED',
          entityType: 'KpiCycle',
          entityId: created.id,
          correlationId,
          metadataJson: { cycleCode: created.cycleCode, year: created.year },
        },
      });
      return created;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.kpi.updated' });
    const all = await this.listCycles(auth);
    const match = all.find((c) => c.id === saved.id);
    if (!match) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Created cycle missing.',
      });
    }
    return match;
  }

  async updateCycle(
    auth: AuthContext,
    cycleId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiCycleDto> {
    const dto = updateKpiCycleSchema.parse(rawBody);
    const current = await this.prisma.kpiCycle.findUnique({ where: { id: cycleId } });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'KPI cycle not found.' });
    }
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:manage',
      current.departmentId ?? undefined,
    );

    const startDateLocal = dto.startDateLocal ?? current.startDateLocal;
    const endDateLocal = dto.endDateLocal ?? current.endDateLocal;
    if (endDateLocal < startDateLocal) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'End date must be on or after start date.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.kpiCycle.update({
        where: { id: cycleId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          startDateLocal,
          endDateLocal,
          ...(dto.status !== undefined ? { status: dto.status as KpiCycleStatus } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_CYCLE_UPDATED',
          entityType: 'KpiCycle',
          entityId: cycleId,
          correlationId,
        },
      });
    });

    this.sseService.emit({ module: 'M02', event: 'hr.kpi.updated' });
    const all = await this.listCycles(auth);
    return all.find((c) => c.id === cycleId)!;
  }

  async addMetricTemplate(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiMetricTemplateDto> {
    const dto = createKpiMetricTemplateSchema.parse(rawBody);
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:manage',
      dto.departmentId ?? undefined,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const cycle = await tx.kpiCycle.findUnique({
        where: { id: dto.cycleId },
        include: { templates: { where: { isActive: true } } },
      });
      if (!cycle) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'KPI cycle not found.',
        });
      }
      const existingWeight = cycle.templates
        .filter(
          (t) =>
            !dto.departmentId || t.departmentId === dto.departmentId || t.departmentId === null,
        )
        .reduce((acc, t) => acc + Number(t.weightPct), 0);
      if (existingWeight + dto.weightPct > 100.01) {
        throw new UnprocessableEntityException({
          code: 'KPI_WEIGHT_EXCEEDED',
          message: `Adding ${dto.weightPct}% exceeds 100% max weight for cycle (current: ${existingWeight}%).`,
        });
      }

      const duplicate = await tx.kpiMetricTemplate.findUnique({
        where: { cycleId_code: { cycleId: dto.cycleId, code: dto.code } },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: `Metric template "${dto.code}" already exists in cycle.`,
        });
      }

      const tpl = await tx.kpiMetricTemplate.create({
        data: {
          cycleId: dto.cycleId,
          code: dto.code,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          category: dto.category as KpiMetricCategory,
          weightPct: dto.weightPct,
          targetValue: dto.targetValue,
          unitLabel: dto.unitLabel,
          departmentId: dto.departmentId ?? null,
          isActive: true,
        },
        include: { department: { select: { code: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_TEMPLATE_CREATED',
          entityType: 'KpiMetricTemplate',
          entityId: tpl.id,
          correlationId,
          metadataJson: { cycleId: dto.cycleId, code: tpl.code, weightPct: dto.weightPct },
        },
      });
      return tpl;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.kpi.updated' });
    return this.toTemplateDto(created);
  }

  async updateMetricTemplate(
    auth: AuthContext,
    templateId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiMetricTemplateDto> {
    const dto = updateKpiMetricTemplateSchema.parse(rawBody);
    const current = await this.prisma.kpiMetricTemplate.findUnique({ where: { id: templateId } });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'KPI metric template not found.',
      });
    }
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:manage',
      current.departmentId ?? undefined,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const tpl = await tx.kpiMetricTemplate.update({
        where: { id: templateId },
        data: {
          ...(dto.titleLo !== undefined ? { titleLo: dto.titleLo } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.category !== undefined ? { category: dto.category as KpiMetricCategory } : {}),
          ...(dto.weightPct !== undefined ? { weightPct: dto.weightPct } : {}),
          ...(dto.targetValue !== undefined ? { targetValue: dto.targetValue } : {}),
          ...(dto.unitLabel !== undefined ? { unitLabel: dto.unitLabel } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
        },
        include: { department: { select: { code: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_TEMPLATE_UPDATED',
          entityType: 'KpiMetricTemplate',
          entityId: tpl.id,
          correlationId,
        },
      });
      return tpl;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.kpi.updated' });
    return this.toTemplateDto(updated);
  }

  async createEvaluation(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiEvaluationDetailDto> {
    const dto = createKpiEvaluationSchema.parse(rawBody);
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:create',
    );
    if (!isSuperAdmin && appliedScope === 'OWN' && dto.employeeId !== auth.employeeId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Under OWN scope, you may only open your own KPI evaluation.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const cycle = await tx.kpiCycle.findUnique({
        where: { id: dto.cycleId },
        include: {
          templates: {
            where: { isActive: true },
            orderBy: [{ code: 'asc' }],
          },
        },
      });
      if (
        !cycle ||
        cycle.status === KpiCycleStatus.CLOSED ||
        cycle.status === KpiCycleStatus.ARCHIVED
      ) {
        throw new UnprocessableEntityException({
          code: 'CYCLE_NOT_OPEN',
          message: 'Target KPI cycle is missing or closed.',
        });
      }

      const emp = await tx.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true, departmentId: true, managerId: true },
      });
      if (!emp) {
        throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
      }
      if (
        !isSuperAdmin &&
        appliedScope === 'DEPARTMENT' &&
        allowedDepartmentIds &&
        !allowedDepartmentIds.includes(emp.departmentId)
      ) {
        throw new ForbiddenException({
          code: 'RBAC_DEPARTMENT_DENIED',
          messageKey: 'errors.rbac.departmentScopeDenied',
          message: 'Employee is outside your permitted department scope.',
        });
      }

      const duplicate = await tx.kpiEvaluation.findUnique({
        where: { cycleId_employeeId: { cycleId: cycle.id, employeeId: emp.id } },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: 'Employee already has a KPI evaluation for this cycle.',
        });
      }

      let itemRows = dto.items ?? [];
      if (itemRows.length === 0) {
        const matchingTemplates = cycle.templates.filter(
          (t) => t.departmentId === null || t.departmentId === emp.departmentId,
        );
        if (matchingTemplates.length === 0) {
          throw new UnprocessableEntityException({
            code: 'NO_KPI_TEMPLATES',
            message: 'No metric templates exist for this cycle; provide custom KPI items.',
          });
        }
        itemRows = matchingTemplates.map((t) => ({
          templateId: t.id,
          titleLo: t.titleLo,
          titleEn: t.titleEn,
          category: t.category as KpiMetricCategoryDto,
          weightPct: Number(t.weightPct),
          targetValue: Number(t.targetValue),
          unitLabel: t.unitLabel,
          notes: t.descriptionEn ?? null,
        }));
      }

      const evaluationCode = await this.nextEvaluationCodeInTx(tx, cycle.year);
      const saved = await tx.kpiEvaluation.create({
        data: {
          evaluationCode,
          cycleId: cycle.id,
          employeeId: emp.id,
          departmentId: emp.departmentId,
          reviewerEmployeeId: dto.reviewerEmployeeId ?? emp.managerId ?? null,
          status: EmployeeKpiReviewStatus.DRAFT,
          items: {
            create: itemRows.map((item, idx) => ({
              templateId: item.templateId ?? null,
              titleLo: item.titleLo,
              titleEn: item.titleEn,
              category: item.category as KpiMetricCategory,
              weightPct: item.weightPct,
              targetValue: item.targetValue,
              unitLabel: item.unitLabel,
              notes: item.notes ?? null,
              sortOrder: idx + 1,
            })),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_EVALUATION_CREATED',
          entityType: 'KpiEvaluation',
          entityId: saved.id,
          correlationId,
          metadataJson: {
            evaluationCode: saved.evaluationCode,
            cycleId: cycle.id,
            employeeId: emp.id,
          },
        },
      });

      return saved;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.kpi.updated',
      departmentId: created.departmentId,
    });
    return this.getEvaluationDetail(auth, created.id);
  }

  async submitSelfAssessment(
    auth: AuthContext,
    evaluationId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiEvaluationDetailDto> {
    const dto = submitKpiSelfAssessmentSchema.parse(rawBody);
    const current = await this.prisma.kpiEvaluation.findFirst({
      where: { id: evaluationId, deletedAt: null },
      include: EVAL_INCLUDE,
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'KPI evaluation not found.',
      });
    }

    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const isHrManage = auth.permissionMap.has('hr:kpi:manage');
    const isOwner = Boolean(auth.employeeId && current.employeeId === auth.employeeId);
    if (!isOwner && !isSuperAdmin && !isHrManage) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Only the evaluated employee or HR Manager may submit self-assessment scores.',
      });
    }
    if (
      current.status !== EmployeeKpiReviewStatus.DRAFT &&
      current.status !== EmployeeKpiReviewStatus.SELF_SUBMITTED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Self-assessment cannot be edited in status ${current.status}.`,
      });
    }

    const itemMap = new Map(dto.items.map((i) => [i.id, i]));
    const updatedWeights: Array<{ weightPct: number; score: number | null }> = current.items.map(
      (item) => {
        const incoming = itemMap.get(item.id);
        return {
          weightPct: Number(item.weightPct),
          score: incoming
            ? incoming.selfScore
            : item.selfScore !== null
              ? Number(item.selfScore)
              : null,
        };
      },
    );
    const selfTotalScore = computeWeightedKpiScore(updatedWeights);

    await this.prisma.$transaction(async (tx) => {
      for (const incoming of dto.items) {
        const belongs = current.items.some((it) => it.id === incoming.id);
        if (!belongs) {
          throw new BadRequestException({
            code: 'VALIDATION_FAILED',
            message: `Item "${incoming.id}" does not belong to this KPI evaluation.`,
          });
        }
        await tx.kpiEvaluationItem.update({
          where: { id: incoming.id },
          data: {
            selfActualValue: incoming.selfActualValue ?? null,
            selfScore: incoming.selfScore,
            ...(incoming.notes !== undefined ? { notes: incoming.notes } : {}),
          },
        });
      }

      await tx.kpiEvaluation.update({
        where: { id: current.id },
        data: {
          employeeComment:
            dto.employeeComment !== undefined ? dto.employeeComment : current.employeeComment,
          selfTotalScore,
          status: dto.submitForReview
            ? EmployeeKpiReviewStatus.SELF_SUBMITTED
            : EmployeeKpiReviewStatus.DRAFT,
          submittedAtUtc: dto.submitForReview ? new Date() : current.submittedAtUtc,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'KPI_SELF_ASSESSED',
          entityType: 'KpiEvaluation',
          entityId: current.id,
          correlationId,
          metadataJson: { selfTotalScore, submitForReview: dto.submitForReview },
        },
      });
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.kpi.updated',
      departmentId: current.departmentId,
    });
    return this.getEvaluationDetail(auth, current.id);
  }

  async submitManagerReview(
    auth: AuthContext,
    evaluationId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<KpiEvaluationDetailDto> {
    const dto = submitKpiManagerReviewSchema.parse(rawBody);
    const current = await this.prisma.kpiEvaluation.findFirst({
      where: { id: evaluationId, deletedAt: null },
      include: EVAL_INCLUDE,
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'KPI evaluation not found.',
      });
    }

    this.assertCanReadOrReview(auth, current, 'hr:kpi:manage');
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    if (
      auth.employeeId &&
      current.employeeId === auth.employeeId &&
      !isSuperAdmin &&
      !auth.permissionMap.has('hr:kpi:approve')
    ) {
      throw new ForbiddenException({
        code: 'SELF_REVIEW_FORBIDDEN',
        message: 'Employees cannot perform manager KPI scoring on their own evaluation.',
      });
    }

    if (
      current.status === EmployeeKpiReviewStatus.COMPLETED ||
      current.status === EmployeeKpiReviewStatus.CANCELLED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot review KPI evaluation in status ${current.status}.`,
      });
    }

    const itemMap = new Map(dto.items.map((i) => [i.id, i]));
    const updatedWeights = current.items.map((item) => {
      const incoming = itemMap.get(item.id);
      return {
        weightPct: Number(item.weightPct),
        score: incoming
          ? incoming.managerScore
          : item.managerScore !== null
            ? Number(item.managerScore)
            : null,
      };
    });
    const finalTotalScore = computeWeightedKpiScore(updatedWeights);
    const ratingBand = resolveKpiRatingBand(finalTotalScore);

    const outcome = await this.prisma.$transaction(async (tx) => {
      for (const incoming of dto.items) {
        const belongs = current.items.some((it) => it.id === incoming.id);
        if (!belongs) {
          throw new BadRequestException({
            code: 'VALIDATION_FAILED',
            message: `Item "${incoming.id}" does not belong to this KPI evaluation.`,
          });
        }
        await tx.kpiEvaluationItem.update({
          where: { id: incoming.id },
          data: {
            managerActualValue: incoming.managerActualValue ?? null,
            managerScore: incoming.managerScore,
            ...(incoming.notes !== undefined ? { notes: incoming.notes } : {}),
          },
        });
      }

      let workflowInstanceId = current.workflowInstanceId;
      if (dto.submitForApproval && !workflowInstanceId) {
        const started = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.INTERNAL_REQUEST,
          definitionCode: 'WF_KPI_EVALUATION_DEFAULT',
          subjectType: 'KpiEvaluation',
          subjectId: current.id,
          subjectCode: current.evaluationCode,
          titleLo: `ປະເມີນ KPI ${current.evaluationCode} · ${current.employee.fullNameLo}`,
          titleEn: `KPI Evaluation ${current.evaluationCode} · ${current.employee.fullNameEn}`,
          summaryLo: `${current.cycle.cycleCode}: ຄະແນນ ${finalTotalScore ?? 0} (${ratingBand ?? '-'})`,
          summaryEn: `${current.cycle.cycleCode}: Score ${finalTotalScore ?? 0} (${ratingBand ?? '-'})`,
          departmentId: current.departmentId,
          requesterUserId: current.employee.user?.id ?? auth.userId,
          requesterEmployeeId: current.employeeId,
          contextJson: {
            cycleCode: current.cycle.cycleCode,
            finalTotalScore: finalTotalScore ?? 0,
            ratingBand: ratingBand ?? 'UNRATED',
          },
          correlationId,
        });
        workflowInstanceId = started.instance.id;
      }

      await tx.kpiEvaluation.update({
        where: { id: current.id },
        data: {
          reviewerEmployeeId: auth.employeeId ?? current.reviewerEmployeeId,
          managerComment:
            dto.managerComment !== undefined ? dto.managerComment : current.managerComment,
          hrComment: dto.hrComment !== undefined ? dto.hrComment : current.hrComment,
          finalTotalScore,
          ratingBand,
          reviewedAtUtc: new Date(),
          workflowInstanceId,
          status: dto.submitForApproval
            ? EmployeeKpiReviewStatus.PENDING_APPROVAL
            : EmployeeKpiReviewStatus.MANAGER_REVIEWED,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: dto.submitForApproval ? 'KPI_SUBMITTED_FOR_APPROVAL' : 'KPI_MANAGER_REVIEWED',
          entityType: 'KpiEvaluation',
          entityId: current.id,
          correlationId,
          metadataJson: { finalTotalScore, ratingBand, submitForApproval: dto.submitForApproval },
        },
      });

      return { workflowInstanceId, wasExisting: Boolean(current.workflowInstanceId) };
    });

    if (dto.submitForApproval && outcome.wasExisting && outcome.workflowInstanceId) {
      await this.approvalEngine.resubmitInstance(
        auth,
        outcome.workflowInstanceId,
        {},
        correlationId,
      );
    }

    this.sseService.emit({
      module: 'M02',
      event: 'hr.kpi.updated',
      departmentId: current.departmentId,
    });
    return this.getEvaluationDetail(auth, current.id);
  }

  async onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    if (ctx.subjectType !== 'KpiEvaluation') return;
    const evalRow = await ctx.tx.kpiEvaluation.findUnique({ where: { id: ctx.subjectId } });
    if (!evalRow) return;

    if (ctx.status === 'APPROVED') {
      await ctx.tx.kpiEvaluation.update({
        where: { id: evalRow.id },
        data: {
          status: EmployeeKpiReviewStatus.COMPLETED,
          completedAtUtc: new Date(),
          ...(ctx.comment ? { hrComment: ctx.comment } : {}),
        },
      });
    } else if (ctx.status === 'RETURNED') {
      await ctx.tx.kpiEvaluation.update({
        where: { id: evalRow.id },
        data: {
          status: EmployeeKpiReviewStatus.SELF_SUBMITTED,
          ...(ctx.comment ? { hrComment: ctx.comment } : {}),
        },
      });
    } else if (ctx.status === 'REJECTED' || ctx.status === 'CANCELLED') {
      await ctx.tx.kpiEvaluation.update({
        where: { id: evalRow.id },
        data: {
          status: EmployeeKpiReviewStatus.CANCELLED,
          ...(ctx.comment ? { hrComment: ctx.comment } : {}),
        },
      });
    }

    await ctx.tx.auditLog.create({
      data: {
        actorUserId: ctx.actorUserId,
        moduleCode: 'M02',
        action: `KPI_EVALUATION_${ctx.status}`,
        entityType: 'KpiEvaluation',
        entityId: evalRow.id,
        correlationId: ctx.correlationId,
        metadataJson: { evaluationCode: evalRow.evaluationCode, outcome: ctx.status },
      },
    });
  }

  async onAfterCommit(ctx: ApprovalWorkflowPostCommitContext): Promise<void> {
    if (ctx.subjectType !== 'KpiEvaluation') return;
    const evalRow = await this.prisma.kpiEvaluation.findUnique({
      where: { id: ctx.subjectId },
      select: {
        evaluationCode: true,
        departmentId: true,
        employee: { select: { user: { select: { id: true } } } },
      },
    });
    if (!evalRow) return;
    this.sseService.emit({
      module: 'M02',
      event: `hr.kpi.${ctx.status.toLowerCase()}`,
      departmentId: evalRow.departmentId,
    });
    if (evalRow.employee.user?.id) {
      await this.notifications.createForUser({
        userId: evalRow.employee.user.id,
        moduleCode: 'M02',
        titleLo: `ການປະເມີນ KPI ${evalRow.evaluationCode}: ${ctx.status}`,
        titleEn: `KPI Evaluation ${evalRow.evaluationCode}: ${ctx.status}`,
        messageLo: `ສະຖານະແບບປະເມີນ KPI ປ່ຽນເປັນ ${ctx.status}`,
        messageEn: `KPI evaluation status updated to ${ctx.status}`,
        linkRoute: '/hr/kpi',
      });
    }
  }

  async getEvaluationDetail(
    auth: AuthContext,
    evaluationId: string,
  ): Promise<KpiEvaluationDetailDto> {
    const row = await this.prisma.kpiEvaluation.findFirst({
      where: { id: evaluationId, deletedAt: null },
      include: {
        ...EVAL_INCLUDE,
        workflowInstance: { select: { status: true } },
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'KPI evaluation not found.',
      });
    }
    this.assertCanReadOrReview(auth, row, 'hr:kpi:view');
    const base = this.toEvaluationRowDto(auth, row);
    return {
      ...base,
      employeeComment: row.employeeComment ?? null,
      managerComment: row.managerComment ?? null,
      hrComment: row.hrComment ?? null,
      workflowStatus: row.workflowInstance?.status ?? null,
      items: row.items.map((it) => ({
        id: it.id,
        templateId: it.templateId ?? null,
        titleLo: it.titleLo,
        titleEn: it.titleEn,
        category: it.category as KpiMetricCategoryDto,
        weightPct: Number(it.weightPct),
        targetValue: Number(it.targetValue),
        unitLabel: it.unitLabel,
        selfActualValue: it.selfActualValue !== null ? Number(it.selfActualValue) : null,
        selfScore: it.selfScore !== null ? Number(it.selfScore) : null,
        managerActualValue: it.managerActualValue !== null ? Number(it.managerActualValue) : null,
        managerScore: it.managerScore !== null ? Number(it.managerScore) : null,
        notes: it.notes ?? null,
        sortOrder: it.sortOrder,
      })),
    };
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: KpiDashboardPayload; appliedScope: DataScope }> {
    const query = kpiDashboardQuerySchema.parse(rawQuery);
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:kpi:view',
      query.departmentId,
    );
    const scopeWhere = this.buildScopeWhere({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: query.scopeView,
      requestedDepartmentId: query.departmentId,
    });

    const [allRows, cycles, departments] = await Promise.all([
      this.prisma.kpiEvaluation.findMany({
        where: {
          deletedAt: null,
          ...scopeWhere,
          ...(query.cycleId ? { cycleId: query.cycleId } : {}),
        },
        include: EVAL_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
      this.listCycles(auth),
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

    const totalEvaluations = allRows.length;
    let completedEvaluations = 0;
    let scoreSum = 0;
    let scoreCount = 0;
    let pendingSelfCount = 0;
    let pendingReviewOrApprovalCount = 0;

    const byStatusMap = new Map<string, number>();
    const byBandMap = new Map<string, number>();
    const deptAggMap = new Map<
      string,
      {
        departmentId: string;
        code: string;
        labelLo: string;
        labelEn: string;
        sumScore: number;
        scoredCount: number;
        evaluationsCount: number;
      }
    >();

    for (const r of allRows) {
      if (r.status === EmployeeKpiReviewStatus.COMPLETED) completedEvaluations += 1;
      if (r.status === EmployeeKpiReviewStatus.DRAFT) pendingSelfCount += 1;
      if (
        r.status === EmployeeKpiReviewStatus.SELF_SUBMITTED ||
        r.status === EmployeeKpiReviewStatus.MANAGER_REVIEWED ||
        r.status === EmployeeKpiReviewStatus.PENDING_APPROVAL
      ) {
        pendingReviewOrApprovalCount += 1;
      }

      byStatusMap.set(r.status, (byStatusMap.get(r.status) ?? 0) + 1);
      if (r.ratingBand) {
        byBandMap.set(r.ratingBand, (byBandMap.get(r.ratingBand) ?? 0) + 1);
      }

      const finalNum = r.finalTotalScore !== null ? Number(r.finalTotalScore) : null;
      if (finalNum !== null) {
        scoreSum += finalNum;
        scoreCount += 1;
      }

      const deptBucket = deptAggMap.get(r.departmentId) ?? {
        departmentId: r.department.id,
        code: r.department.code,
        labelLo: r.department.nameLo,
        labelEn: r.department.nameEn,
        sumScore: 0,
        scoredCount: 0,
        evaluationsCount: 0,
      };
      deptBucket.evaluationsCount += 1;
      if (finalNum !== null) {
        deptBucket.sumScore += finalNum;
        deptBucket.scoredCount += 1;
      }
      deptAggMap.set(r.departmentId, deptBucket);
    }

    const completionRatePct =
      totalEvaluations > 0
        ? Number(((completedEvaluations / totalEvaluations) * 100).toFixed(1))
        : 0;
    const averageFinalScore = scoreCount > 0 ? Number((scoreSum / scoreCount).toFixed(1)) : 0;

    let filtered = [...allRows];
    if (query.status) {
      filtered = filtered.filter((r) => r.status === query.status);
    }
    if (query.crossFilterKey && query.crossFilterValue) {
      const val = query.crossFilterValue;
      if (query.crossFilterKey === 'status') {
        filtered = filtered.filter((r) => r.status === val);
      } else if (query.crossFilterKey === 'ratingBand') {
        filtered = filtered.filter((r) => r.ratingBand === val);
      } else if (query.crossFilterKey === 'departmentCode') {
        filtered = filtered.filter((r) => r.department.code === val);
      }
    }
    if (query.search) {
      const needle = query.search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.evaluationCode.toLowerCase().includes(needle) ||
          r.employee.employeeCode.toLowerCase().includes(needle) ||
          r.employee.fullNameLo.toLowerCase().includes(needle) ||
          r.employee.fullNameEn.toLowerCase().includes(needle) ||
          r.cycle.cycleCode.toLowerCase().includes(needle),
      );
    }

    const dir = query.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (query.sortBy === 'evaluationCode') {
        return a.evaluationCode.localeCompare(b.evaluationCode) * dir;
      }
      if (query.sortBy === 'finalTotalScore') {
        return (Number(a.finalTotalScore ?? 0) - Number(b.finalTotalScore ?? 0)) * dir;
      }
      if (query.sortBy === 'status') {
        return a.status.localeCompare(b.status) * dir;
      }
      return (a.createdAt.getTime() - b.createdAt.getTime()) * dir;
    });

    const total = filtered.length;
    const startIdx = (query.page - 1) * query.pageSize;
    const items = filtered
      .slice(startIdx, startIdx + query.pageSize)
      .map((r) => this.toEvaluationRowDto(auth, r));

    const payload: KpiDashboardPayload = {
      kpis: {
        activeCyclesCount: cycles.filter((c) => c.status === 'OPEN' || c.status === 'REVIEWING')
          .length,
        totalEvaluations,
        completedEvaluations,
        completionRatePct,
        averageFinalScore,
        pendingSelfCount,
        pendingReviewOrApprovalCount,
      },
      charts: {
        byStatus: Array.from(byStatusMap.entries()).map(([label, value]) => ({
          key: label,
          label,
          value,
        })),
        byRatingBand: Array.from(byBandMap.entries()).map(([band, count]) => ({ band, count })),
        byDepartmentScore: Array.from(deptAggMap.values()).map((d) => ({
          departmentId: d.departmentId,
          code: d.code,
          labelLo: d.labelLo,
          labelEn: d.labelEn,
          averageScore: d.scoredCount > 0 ? Number((d.sumScore / d.scoredCount).toFixed(1)) : 0,
          evaluationsCount: d.evaluationsCount,
        })),
      },
      cycles,
      evaluations: {
        items,
        total,
        page: query.page,
        pageSize: query.pageSize,
      },
      departments: departments.map((d) => ({
        id: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        sortOrder: d.sortOrder,
        isActive: d.isActive,
      })),
      advisoryNotice: {
        employmentDecisionAutomation: false,
        messageLo:
          'ການວັດຜົນ KPI ເປັນຂໍ້ມູນປະກອບການປະເມີນຜົນ — ລະບົບບໍ່ຕັດສິນໃຈດ້ານບຸກຄະລາກອນ ຫຼື ລົງໂທດໂດຍອັດຕະໂນມັດຈາກ AI/KPI.',
        messageEn:
          'KPI scores are advisory evaluation analytics separated from automated HR/employment/AI decisions.',
      },
    };

    return { payload, appliedScope };
  }

  async getPerformanceHistory(auth: AuthContext, employeeId: string) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: { id: true, departmentId: true },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.assertCanReadOrReview(
      auth,
      { employeeId: emp.id, departmentId: emp.departmentId, reviewerEmployeeId: null },
      'hr:kpi:view',
    );
    const rows = await this.prisma.kpiEvaluation.findMany({
      where: { employeeId: emp.id, deletedAt: null },
      include: EVAL_INCLUDE,
      orderBy: [{ cycle: { year: 'desc' } }, { createdAt: 'desc' }],
    });
    return rows.map((r) => this.toEvaluationRowDto(auth, r));
  }

  async exportKpis(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = kpiExportSchema.parse(rawBody);
    const { payload } = await this.getDashboard(auth, {
      cycleId: dto.cycleId,
      departmentId: dto.departmentId,
      status: dto.status,
      scopeView: dto.scopeView,
      search: dto.search,
      page: 1,
      pageSize: 100,
    });

    const columns: Array<ExportColumnDef<KpiEvaluationRowDto>> = [
      { headerLo: 'ລະຫັດປະເມີນ', headerEn: 'Eval Code', width: 16, value: (r) => r.evaluationCode },
      { headerLo: 'ຮອບ KPI', headerEn: 'Cycle', width: 16, value: (r) => r.cycleCode },
      { headerLo: 'ລະຫັດພະນັກງານ', headerEn: 'Emp Code', width: 14, value: (r) => r.employeeCode },
      {
        headerLo: 'ພະນັກງານ',
        headerEn: 'Employee',
        width: 24,
        value: (r) => (dto.locale === 'lo' ? r.employeeNameLo : r.employeeNameEn),
      },
      { headerLo: 'ພະແນກ', headerEn: 'Department', width: 12, value: (r) => r.departmentCode },
      {
        headerLo: 'ຄະແນນຕົນເອງ',
        headerEn: 'Self Score',
        width: 14,
        value: (r) => r.selfTotalScore ?? '-',
      },
      {
        headerLo: 'ຄະແນນສຸດທ້າຍ',
        headerEn: 'Final Score',
        width: 14,
        value: (r) => r.finalTotalScore ?? '-',
      },
      {
        headerLo: 'ລະດັບຜົນງານ',
        headerEn: 'Rating Band',
        width: 18,
        value: (r) => r.ratingBand ?? '-',
      },
      { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 18, value: (r) => r.status },
    ];

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M02',
      format: dto.format,
      locale: dto.locale,
      titleLo: 'ລາຍງານຜົນການປະເມີນ KPI ພະນັກງານ (LHSE · M02)',
      titleEn: 'LHSE Employee KPI Performance Report (M02)',
      filters: dto as Record<string, unknown>,
      rows: payload.evaluations.items,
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
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      params.auth,
      'hr:kpi:view',
      params.departmentId,
    );
    const scopeWhere = this.buildScopeWhere({
      auth: params.auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: 'ALL',
      requestedDepartmentId: params.departmentId,
    });

    const rows = await this.prisma.kpiEvaluation.findMany({
      where: {
        deletedAt: null,
        ...scopeWhere,
      },
      include: EVAL_INCLUDE,
      orderBy: [{ createdAt: 'desc' }],
      take: 1000,
    });

    return {
      appliedScope,
      rows: rows.map((r) => ({
        evaluationCode: r.evaluationCode,
        cycleCode: r.cycle.cycleCode,
        employeeName: params.locale === 'lo' ? r.employee.fullNameLo : r.employee.fullNameEn,
        departmentCode: r.department.code,
        selfTotalScore: r.selfTotalScore !== null ? Number(r.selfTotalScore) : null,
        finalTotalScore: r.finalTotalScore !== null ? Number(r.finalTotalScore) : null,
        ratingBand: r.ratingBand,
        status: r.status,
      })),
    };
  }

  private toTemplateDto(row: {
    id: string;
    cycleId: string;
    code: string;
    titleLo: string;
    titleEn: string;
    descriptionLo: string | null;
    descriptionEn: string | null;
    category: KpiMetricCategory;
    weightPct: Prisma.Decimal;
    targetValue: Prisma.Decimal;
    unitLabel: string;
    departmentId: string | null;
    isActive: boolean;
    department?: { code: string } | null;
  }): KpiMetricTemplateDto {
    return {
      id: row.id,
      cycleId: row.cycleId,
      code: row.code,
      titleLo: row.titleLo,
      titleEn: row.titleEn,
      descriptionLo: row.descriptionLo,
      descriptionEn: row.descriptionEn,
      category: row.category as KpiMetricCategoryDto,
      weightPct: Number(row.weightPct),
      targetValue: Number(row.targetValue),
      unitLabel: row.unitLabel,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      isActive: row.isActive,
    };
  }

  private toEvaluationRowDto(auth: AuthContext, row: EvalWithRelations): KpiEvaluationRowDto {
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const isOwner = Boolean(auth.employeeId && row.employeeId === auth.employeeId);
    const canSelfSubmit =
      (row.status === EmployeeKpiReviewStatus.DRAFT ||
        row.status === EmployeeKpiReviewStatus.SELF_SUBMITTED) &&
      (isOwner || isSuperAdmin || auth.permissionMap.has('hr:kpi:manage'));

    const manageGrant = auth.permissionMap.get('hr:kpi:manage');
    const canScopeManage =
      isSuperAdmin ||
      manageGrant?.dataScope === 'GLOBAL' ||
      (manageGrant?.dataScope === 'DEPARTMENT' &&
        manageGrant.departmentScopeIds.includes(row.departmentId)) ||
      Boolean(auth.employeeId && row.reviewerEmployeeId === auth.employeeId);

    const canManagerReview =
      row.status !== EmployeeKpiReviewStatus.COMPLETED &&
      row.status !== EmployeeKpiReviewStatus.CANCELLED &&
      canScopeManage &&
      (!isOwner || isSuperAdmin || auth.permissionMap.has('hr:kpi:approve'));

    return {
      id: row.id,
      evaluationCode: row.evaluationCode,
      cycleId: row.cycle.id,
      cycleCode: row.cycle.cycleCode,
      cycleNameLo: row.cycle.nameLo,
      cycleNameEn: row.cycle.nameEn,
      year: row.cycle.year,
      employeeId: row.employee.id,
      employeeCode: row.employee.employeeCode,
      employeeNameLo: row.employee.fullNameLo,
      employeeNameEn: row.employee.fullNameEn,
      departmentId: row.department.id,
      departmentCode: row.department.code,
      departmentNameLo: row.department.nameLo,
      departmentNameEn: row.department.nameEn,
      reviewerEmployeeId: row.reviewerEmployeeId,
      reviewerNameLo: row.reviewerEmployee?.fullNameLo ?? null,
      reviewerNameEn: row.reviewerEmployee?.fullNameEn ?? null,
      status: row.status as EmployeeKpiReviewStatusDto,
      selfTotalScore: row.selfTotalScore !== null ? Number(row.selfTotalScore) : null,
      finalTotalScore: row.finalTotalScore !== null ? Number(row.finalTotalScore) : null,
      ratingBand: row.ratingBand ?? null,
      workflowInstanceId: row.workflowInstanceId ?? null,
      submittedAtUtc: row.submittedAtUtc ? row.submittedAtUtc.toISOString() : null,
      reviewedAtUtc: row.reviewedAtUtc ? row.reviewedAtUtc.toISOString() : null,
      completedAtUtc: row.completedAtUtc ? row.completedAtUtc.toISOString() : null,
      itemsCount: row.items.length,
      canSelfSubmit,
      canManagerReview,
    };
  }
}

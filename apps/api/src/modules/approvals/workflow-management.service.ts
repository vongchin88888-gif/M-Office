import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApprovalRequestType,
  Prisma,
  WorkflowApproverType,
  WorkflowStepExecutionMode,
} from '@moffice/database';
import type {
  DelegationDto,
  ModuleCode,
  WorkflowDefinitionDto,
  WorkflowStepConditionDto,
} from '@moffice/types';
import {
  createDelegationSchema,
  createWorkflowDefinitionSchema,
  publishWorkflowVersionSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { SseService } from '../../platform/sse/sse.service';
import { NotificationsService } from '../platform-ui/notifications.service';

@Injectable()
export class WorkflowManagementService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  async listDefinitions(): Promise<WorkflowDefinitionDto[]> {
    const defs = await this.prisma.workflowDefinition.findMany({
      orderBy: [{ requestType: 'asc' }, { code: 'asc' }],
      include: {
        activeVersion: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            steps: {
              orderBy: [{ stageOrder: 'asc' }, { stepOrder: 'asc' }],
              include: {
                approverRole: { select: { code: true } },
                approverUser: { select: { displayNameLo: true, displayNameEn: true } },
                department: { select: { code: true } },
                escalationRole: { select: { code: true } },
              },
            },
          },
        },
      },
    });
    return defs.map((d) => this.toDefinitionDto(d));
  }

  async createDefinition(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkflowDefinitionDto> {
    const dto = createWorkflowDefinitionSchema.parse(rawBody);
    const existing = await this.prisma.workflowDefinition.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_RESOURCE',
        message: `Workflow definition code ${dto.code} already exists.`,
      });
    }

    this.assertUniqueStepOrders(dto.steps);

    const createdId = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const def = await tx.workflowDefinition.create({
        data: {
          code: dto.code,
          requestType: dto.requestType as ApprovalRequestType,
          moduleCode: dto.moduleCode,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          allowSelfApproval: dto.allowSelfApproval,
          isSystem: false,
          isActive: true,
          createdByUserId: auth.userId,
        },
      });

      const version = await tx.workflowVersion.create({
        data: {
          definitionId: def.id,
          versionNumber: 1,
          isPublished: true,
          changeSummary: dto.changeSummary ?? 'Initial custom workflow version',
          publishedByUserId: auth.userId,
          publishedAtUtc: now,
        },
      });

      await this.createStepsInTx(tx, version.id, dto.steps);

      await tx.workflowDefinition.update({
        where: { id: def.id },
        data: { activeVersionId: version.id },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M07',
          action: 'CREATE',
          entityType: 'WorkflowDefinition',
          entityId: def.id,
          correlationId,
          metadataJson: { code: def.code, versionNumber: 1, stepCount: dto.steps.length },
        },
      });

      return def.id;
    });

    const saved = await this.prisma.workflowDefinition.findUniqueOrThrow({
      where: { id: createdId },
      include: {
        activeVersion: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            steps: {
              orderBy: [{ stageOrder: 'asc' }, { stepOrder: 'asc' }],
              include: {
                approverRole: { select: { code: true } },
                approverUser: { select: { displayNameLo: true, displayNameEn: true } },
                department: { select: { code: true } },
                escalationRole: { select: { code: true } },
              },
            },
          },
        },
      },
    });
    return this.toDefinitionDto(saved);
  }

  /**
   * Publishes a new immutable WorkflowVersion without mutating active or completed WorkflowInstances.
   * Existing in-flight instances continue executing their pinned workflowVersionId.
   */
  async publishNewVersion(
    auth: AuthContext,
    definitionId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkflowDefinitionDto> {
    const dto = publishWorkflowVersionSchema.parse(rawBody);
    this.assertUniqueStepOrders(dto.steps);

    await this.prisma.$transaction(async (tx) => {
      const def = await tx.workflowDefinition.findUnique({
        where: { id: definitionId },
        include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
      });
      if (!def) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Workflow definition not found.',
        });
      }

      const nextVersionNo = (def.versions[0]?.versionNumber ?? 0) + 1;
      const now = new Date();

      const version = await tx.workflowVersion.create({
        data: {
          definitionId: def.id,
          versionNumber: nextVersionNo,
          isPublished: true,
          changeSummary: dto.changeSummary,
          publishedByUserId: auth.userId,
          publishedAtUtc: now,
        },
      });

      await this.createStepsInTx(tx, version.id, dto.steps);

      await tx.workflowDefinition.update({
        where: { id: def.id },
        data: {
          activeVersionId: version.id,
          nameLo: dto.nameLo ?? def.nameLo,
          nameEn: dto.nameEn ?? def.nameEn,
          descriptionLo: dto.descriptionLo !== undefined ? dto.descriptionLo : def.descriptionLo,
          descriptionEn: dto.descriptionEn !== undefined ? dto.descriptionEn : def.descriptionEn,
          allowSelfApproval:
            dto.allowSelfApproval !== undefined ? dto.allowSelfApproval : def.allowSelfApproval,
          isActive: dto.isActive !== undefined ? dto.isActive : def.isActive,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M07',
          action: 'UPDATE',
          entityType: 'WorkflowDefinition',
          entityId: def.id,
          correlationId,
          metadataJson: {
            code: def.code,
            publishedVersionNumber: nextVersionNo,
            changeSummary: dto.changeSummary,
            stepCount: dto.steps.length,
          },
        },
      });
    });

    const refreshed = await this.prisma.workflowDefinition.findUniqueOrThrow({
      where: { id: definitionId },
      include: {
        activeVersion: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            steps: {
              orderBy: [{ stageOrder: 'asc' }, { stepOrder: 'asc' }],
              include: {
                approverRole: { select: { code: true } },
                approverUser: { select: { displayNameLo: true, displayNameEn: true } },
                department: { select: { code: true } },
                escalationRole: { select: { code: true } },
              },
            },
          },
        },
      },
    });
    return this.toDefinitionDto(refreshed);
  }

  async listDelegations(auth: AuthContext): Promise<DelegationDto[]> {
    const isGlobal =
      auth.permissionMap.get('approvals:workflow:manage')?.dataScope === 'GLOBAL' ||
      auth.permissionMap.get('approvals:workflow:view')?.dataScope === 'GLOBAL';
    const rows = await this.prisma.delegation.findMany({
      where: isGlobal
        ? {}
        : {
            OR: [{ delegatorUserId: auth.userId }, { delegateUserId: auth.userId }],
          },
      orderBy: [{ isActive: 'desc' }, { validFromUtc: 'desc' }],
      include: {
        delegator: { select: { displayNameLo: true, displayNameEn: true } },
        delegate: { select: { displayNameLo: true, displayNameEn: true } },
        department: { select: { code: true } },
      },
    });
    const now = new Date();
    return rows.map((d) => ({
      id: d.id,
      delegatorUserId: d.delegatorUserId,
      delegatorNameLo: d.delegator.displayNameLo,
      delegatorNameEn: d.delegator.displayNameEn,
      delegateUserId: d.delegateUserId,
      delegateNameLo: d.delegate.displayNameLo,
      delegateNameEn: d.delegate.displayNameEn,
      requestType: d.requestType,
      departmentId: d.departmentId,
      departmentCode: d.department?.code ?? null,
      reason: d.reason,
      validFromUtc: d.validFromUtc.toISOString(),
      validToUtc: d.validToUtc.toISOString(),
      isActive: d.isActive,
      isCurrentlyEffective:
        d.isActive && !d.revokedAtUtc && d.validFromUtc <= now && d.validToUtc >= now,
      revokedAtUtc: d.revokedAtUtc ? d.revokedAtUtc.toISOString() : null,
      createdAtUtc: d.createdAt.toISOString(),
    }));
  }

  async createDelegation(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DelegationDto> {
    const dto = createDelegationSchema.parse(rawBody);
    const isAdmin = auth.permissionMap.get('approvals:workflow:manage')?.dataScope === 'GLOBAL';
    const delegatorUserId = dto.delegatorUserId && isAdmin ? dto.delegatorUserId : auth.userId;

    if (delegatorUserId !== auth.userId && !isAdmin) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Only admins can create delegations on behalf of another user.',
      });
    }
    if (dto.delegateUserId === delegatorUserId) {
      throw new UnprocessableEntityException({
        code: 'POLICY_VIOLATION',
        message: 'Cannot delegate approvals to yourself.',
      });
    }

    const delegate = await this.prisma.user.findFirst({
      where: { id: dto.delegateUserId, isActive: true, deletedAt: null },
      select: { id: true, displayNameLo: true, displayNameEn: true },
    });
    if (!delegate) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Selected delegate user was not found or is inactive.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.delegation.create({
        data: {
          delegatorUserId,
          delegateUserId: dto.delegateUserId,
          requestType: (dto.requestType as ApprovalRequestType | null) ?? null,
          departmentId: dto.departmentId ?? null,
          reason: dto.reason,
          validFromUtc: new Date(dto.validFromUtc),
          validToUtc: new Date(dto.validToUtc),
          isActive: true,
        },
        include: {
          delegator: { select: { displayNameLo: true, displayNameEn: true } },
          delegate: { select: { displayNameLo: true, displayNameEn: true } },
          department: { select: { code: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M07',
          action: 'ASSIGN',
          entityType: 'Delegation',
          entityId: row.id,
          correlationId,
          metadataJson: {
            delegatorUserId,
            delegateUserId: dto.delegateUserId,
            requestType: dto.requestType ?? 'ALL',
            validFromUtc: dto.validFromUtc,
            validToUtc: dto.validToUtc,
          },
        },
      });
      return row;
    });

    await this.notifications.createForUser({
      userId: created.delegateUserId,
      moduleCode: 'M07',
      titleLo: 'ໄດ້ຮັບການມອບສິດອະນຸມັດຊົ່ວຄາວ',
      titleEn: 'Temporary Approval Delegation Granted',
      messageLo: `${created.delegator.displayNameLo} ໄດ້ມອບສິດໃຫ້ທ່ານອະນຸມັດແທນ.`,
      messageEn: `${created.delegator.displayNameEn} delegated approval authority to you.`,
      linkRoute: '/approvals',
    });

    this.sseService.emit({ module: 'M07', event: 'approvals.delegation.created' });

    const now = new Date();
    return {
      id: created.id,
      delegatorUserId: created.delegatorUserId,
      delegatorNameLo: created.delegator.displayNameLo,
      delegatorNameEn: created.delegator.displayNameEn,
      delegateUserId: created.delegateUserId,
      delegateNameLo: created.delegate.displayNameLo,
      delegateNameEn: created.delegate.displayNameEn,
      requestType: created.requestType,
      departmentId: created.departmentId,
      departmentCode: created.department?.code ?? null,
      reason: created.reason,
      validFromUtc: created.validFromUtc.toISOString(),
      validToUtc: created.validToUtc.toISOString(),
      isActive: created.isActive,
      isCurrentlyEffective:
        created.isActive && created.validFromUtc <= now && created.validToUtc >= now,
      revokedAtUtc: null,
      createdAtUtc: created.createdAt.toISOString(),
    };
  }

  async revokeDelegation(
    auth: AuthContext,
    delegationId: string,
    correlationId: string,
  ): Promise<DelegationDto> {
    const existing = await this.prisma.delegation.findUnique({ where: { id: delegationId } });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Delegation not found.',
      });
    }
    const isAdmin = auth.permissionMap.get('approvals:workflow:manage')?.dataScope === 'GLOBAL';
    if (existing.delegatorUserId !== auth.userId && !isAdmin) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Only the delegator or workflow admin may revoke this delegation.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.delegation.update({
        where: { id: delegationId },
        data: {
          isActive: false,
          revokedAtUtc: new Date(),
          revokedByUserId: auth.userId,
        },
        include: {
          delegator: { select: { displayNameLo: true, displayNameEn: true } },
          delegate: { select: { displayNameLo: true, displayNameEn: true } },
          department: { select: { code: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M07',
          action: 'DELETE',
          entityType: 'Delegation',
          entityId: row.id,
          correlationId,
        },
      });
      return row;
    });

    return {
      id: updated.id,
      delegatorUserId: updated.delegatorUserId,
      delegatorNameLo: updated.delegator.displayNameLo,
      delegatorNameEn: updated.delegator.displayNameEn,
      delegateUserId: updated.delegateUserId,
      delegateNameLo: updated.delegate.displayNameLo,
      delegateNameEn: updated.delegate.displayNameEn,
      requestType: updated.requestType,
      departmentId: updated.departmentId,
      departmentCode: updated.department?.code ?? null,
      reason: updated.reason,
      validFromUtc: updated.validFromUtc.toISOString(),
      validToUtc: updated.validToUtc.toISOString(),
      isActive: updated.isActive,
      isCurrentlyEffective: false,
      revokedAtUtc: updated.revokedAtUtc ? updated.revokedAtUtc.toISOString() : null,
      createdAtUtc: updated.createdAt.toISOString(),
    };
  }

  private assertUniqueStepOrders(steps: Array<{ stepOrder: number }>): void {
    const seen = new Set<number>();
    for (const s of steps) {
      if (seen.has(s.stepOrder)) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Duplicate stepOrder ${s.stepOrder} in workflow version.`,
        });
      }
      seen.add(s.stepOrder);
    }
  }

  private async createStepsInTx(
    tx: Prisma.TransactionClient,
    versionId: string,
    steps: ReturnType<typeof createWorkflowDefinitionSchema.parse>['steps'],
  ): Promise<void> {
    for (const step of steps) {
      await tx.workflowStep.create({
        data: {
          workflowVersionId: versionId,
          stageOrder: step.stageOrder,
          stepOrder: step.stepOrder,
          stageKey: step.stageKey,
          executionMode: step.executionMode as WorkflowStepExecutionMode,
          nameLo: step.nameLo,
          nameEn: step.nameEn,
          approverType: step.approverType as WorkflowApproverType,
          approverRoleId: step.approverRoleId ?? null,
          approverUserId: step.approverUserId ?? null,
          departmentId: step.departmentId ?? null,
          conditionJson: step.conditionJson
            ? (step.conditionJson as unknown as Prisma.InputJsonValue)
            : undefined,
          slaHours: step.slaHours,
          reminderHoursBeforeSla: step.reminderHoursBeforeSla,
          escalationTargetType: (step.escalationTargetType as WorkflowApproverType | null) ?? null,
          escalationRoleId: step.escalationRoleId ?? null,
          escalationUserId: step.escalationUserId ?? null,
          allowDelegation: step.allowDelegation,
          requireCommentOnApprove: step.requireCommentOnApprove,
        },
      });
    }
  }

  private toDefinitionDto(
    d: Prisma.WorkflowDefinitionGetPayload<{
      include: {
        activeVersion: true;
        versions: {
          include: {
            steps: {
              include: {
                approverRole: { select: { code: true } };
                approverUser: { select: { displayNameLo: true; displayNameEn: true } };
                department: { select: { code: true } };
                escalationRole: { select: { code: true } };
              };
            };
          };
        };
      };
    }>,
  ): WorkflowDefinitionDto {
    return {
      id: d.id,
      code: d.code,
      requestType: d.requestType,
      moduleCode: d.moduleCode as ModuleCode,
      nameLo: d.nameLo,
      nameEn: d.nameEn,
      descriptionLo: d.descriptionLo,
      descriptionEn: d.descriptionEn,
      allowSelfApproval: d.allowSelfApproval,
      isSystem: d.isSystem,
      isActive: d.isActive,
      activeVersionId: d.activeVersionId,
      activeVersionNumber: d.activeVersion?.versionNumber ?? 0,
      versions: d.versions.map((v) => ({
        id: v.id,
        definitionId: v.definitionId,
        versionNumber: v.versionNumber,
        isPublished: v.isPublished,
        changeSummary: v.changeSummary,
        publishedAtUtc: v.publishedAtUtc ? v.publishedAtUtc.toISOString() : null,
        steps: v.steps.map((s) => ({
          id: s.id,
          stageOrder: s.stageOrder,
          stepOrder: s.stepOrder,
          stageKey: s.stageKey,
          executionMode: s.executionMode,
          nameLo: s.nameLo,
          nameEn: s.nameEn,
          approverType: s.approverType,
          approverRoleId: s.approverRoleId,
          approverRoleCode: s.approverRole?.code ?? null,
          approverUserId: s.approverUserId,
          approverUserNameLo: s.approverUser?.displayNameLo ?? null,
          approverUserNameEn: s.approverUser?.displayNameEn ?? null,
          departmentId: s.departmentId,
          departmentCode: s.department?.code ?? null,
          conditionJson: (s.conditionJson as WorkflowStepConditionDto | null) ?? null,
          slaHours: s.slaHours,
          reminderHoursBeforeSla: s.reminderHoursBeforeSla,
          escalationTargetType: s.escalationTargetType,
          escalationRoleId: s.escalationRoleId,
          escalationRoleCode: s.escalationRole?.code ?? null,
          escalationUserId: s.escalationUserId,
          allowDelegation: s.allowDelegation,
          requireCommentOnApprove: s.requireCommentOnApprove,
        })),
      })),
      createdAtUtc: d.createdAt.toISOString(),
      updatedAtUtc: d.updatedAt.toISOString(),
    };
  }
}

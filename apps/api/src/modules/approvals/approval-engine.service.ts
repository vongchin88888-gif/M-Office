import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApprovalActionType,
  ApprovalRequestType,
  Prisma,
  SecuritySeverity,
  WorkflowApproverType,
  WorkflowInstanceStatus,
  WorkflowStepExecutionMode,
  WorkflowTaskStatus,
} from '@moffice/database';
import type {
  ApprovalActionDto,
  FileObjectDto,
  ModuleCode,
  WorkflowInstanceDetailDto,
  WorkflowInstanceDto,
  WorkflowInstanceTaskDto,
  WorkflowStepConditionDto,
  WorkflowStepDto,
} from '@moffice/types';
import {
  actApprovalInstanceSchema,
  cancelApprovalInstanceSchema,
  resubmitApprovalInstanceSchema,
  submitInternalApprovalSchema,
} from '@moffice/validation';
import crypto from 'node:crypto';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import { evaluateWorkflowCondition } from './condition-evaluator';
import type {
  ApprovalSubjectHandler,
  LeaveWorkflowIntegrationPort,
} from './interfaces/approval-subject-handler.interface';

const NON_LEGAL_NOTICE_LO =
  'ການອະນຸມັດດິຈິຕອນໃນລະບົບ M-Office ເປັນການຢັ້ງຢືນຂັ້ນຕອນວຽກພາຍໃນເທົ່ານັ້ນ — ບໍ່ແມ່ນລາຍເຊັນເອເລັກໂຕຣນິກທີ່ມີຜົນຜູກພັນທາງກົດໝາຍ.';
const NON_LEGAL_NOTICE_EN =
  'M-Office digital approvals serve as internal workflow attestations only and are not legally binding cryptographic e-signatures.';

const MODULE_ROUTE_BY_REQUEST_TYPE: Record<
  ApprovalRequestType,
  { moduleCode: ModuleCode; route: string }
> = {
  ATTENDANCE_CORRECTION: { moduleCode: 'M03', route: '/attendance/corrections' },
  LEAVE_REQUEST: { moduleCode: 'M04', route: '/approvals' },
  DOCUMENT_APPROVAL: { moduleCode: 'M05', route: '/documents' },
  ASSET_TRANSFER: { moduleCode: 'M08', route: '/approvals' },
  VEHICLE_BOOKING: { moduleCode: 'M09', route: '/approvals' },
  INTERNAL_REQUEST: { moduleCode: 'M07', route: '/approvals' },
};

export interface StartWorkflowInput {
  requestType: ApprovalRequestType;
  definitionCode?: string;
  subjectType: string;
  subjectId: string;
  subjectCode: string;
  titleLo: string;
  titleEn: string;
  summaryLo?: string | null;
  summaryEn?: string | null;
  departmentId?: string | null;
  requesterUserId: string;
  requesterEmployeeId?: string | null;
  contextJson?: Record<string, unknown>;
  attachmentFileIds?: string[];
  correlationId: string;
}

@Injectable()
export class ApprovalEngineService implements LeaveWorkflowIntegrationPort {
  private readonly logger = new Logger(ApprovalEngineService.name);
  private readonly subjectHandlers = new Map<string, ApprovalSubjectHandler>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
  ) {}

  registerSubjectHandler(subjectType: string, handler: ApprovalSubjectHandler): void {
    this.subjectHandlers.set(subjectType, handler);
  }

  getNonLegalSignatureNotice(): {
    isLegallyBindingESignature: false;
    noticeLo: string;
    noticeEn: string;
  } {
    return {
      isLegallyBindingESignature: false,
      noticeLo: NON_LEGAL_NOTICE_LO,
      noticeEn: NON_LEGAL_NOTICE_EN,
    };
  }

  // LeaveWorkflowIntegrationPort hook ready for Phase 08 (M04)
  isLeaveModuleReady(): boolean {
    return this.subjectHandlers.has('LeaveRequest');
  }

  async startLeaveApprovalWorkflow(params: {
    leaveRequestId: string;
    requestCode: string;
    employeeId: string;
    requesterUserId: string;
    departmentId: string | null;
    totalDays: number;
    leaveTypeCode: string;
    summaryLo?: string | null;
    summaryEn?: string | null;
    attachmentFileIds?: string[];
  }): Promise<{ workflowInstanceId: string; instanceCode: string }> {
    const started = await this.startWorkflowInTx(this.prisma, {
      requestType: ApprovalRequestType.LEAVE_REQUEST,
      subjectType: 'LeaveRequest',
      subjectId: params.leaveRequestId,
      subjectCode: params.requestCode,
      titleLo: `ຄຳຂໍລາພັກ ${params.requestCode}`,
      titleEn: `Leave Request ${params.requestCode}`,
      summaryLo: params.summaryLo ?? null,
      summaryEn: params.summaryEn ?? null,
      departmentId: params.departmentId,
      requesterUserId: params.requesterUserId,
      requesterEmployeeId: params.employeeId,
      contextJson: {
        totalDays: params.totalDays,
        leaveTypeCode: params.leaveTypeCode,
      },
      attachmentFileIds: params.attachmentFileIds ?? [],
      correlationId: `leave-${params.leaveRequestId}`,
    });
    return { workflowInstanceId: started.instance.id, instanceCode: started.instance.instanceCode };
  }

  async submitInternalRequest(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkflowInstanceDetailDto> {
    const dto = submitInternalApprovalSchema.parse(rawBody);
    const deptId = dto.departmentId ?? auth.departmentId ?? null;
    const attachmentIds = await this.assertActiveAttachments(
      this.prisma,
      dto.attachmentFileIds ?? [],
    );

    const subjectId = crypto.randomUUID();
    const subjectCode = `INT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${subjectId.slice(0, 6).toUpperCase()}`;

    const started = await this.prisma.$transaction((tx) =>
      this.startWorkflowInTx(tx, {
        requestType: dto.requestType as ApprovalRequestType,
        definitionCode: dto.definitionCode,
        subjectType: 'InternalRequest',
        subjectId,
        subjectCode,
        titleLo: dto.titleLo,
        titleEn: dto.titleEn,
        summaryLo: dto.summaryLo ?? null,
        summaryEn: dto.summaryEn ?? null,
        departmentId: deptId,
        requesterUserId: auth.userId,
        requesterEmployeeId: auth.employeeId,
        contextJson: dto.contextJson ?? {},
        attachmentFileIds: attachmentIds,
        correlationId,
      }),
    );

    await this.notifyUsers(started.notifyUserIds, {
      moduleCode: MODULE_ROUTE_BY_REQUEST_TYPE[started.instance.requestType].moduleCode,
      titleLo: `ມີຄຳຂໍອະນຸມັດໃໝ່ ${started.instance.instanceCode}`,
      titleEn: `New Approval Task ${started.instance.instanceCode}`,
      messageLo: `${started.instance.titleLo}`,
      messageEn: `${started.instance.titleEn}`,
      linkRoute: '/approvals',
    });

    this.sseService.emit({
      module: 'M07',
      event: 'approvals.instance.submitted',
      departmentId: started.instance.departmentId ?? undefined,
    });

    return this.getInstanceDetail(auth, started.instance.id);
  }

  async startWorkflowInTx(
    db: PrismaService | Prisma.TransactionClient,
    input: StartWorkflowInput,
  ): Promise<{
    instance: {
      id: string;
      instanceCode: string;
      requestType: ApprovalRequestType;
      departmentId: string | null;
      titleLo: string;
      titleEn: string;
      status: WorkflowInstanceStatus;
    };
    notifyUserIds: string[];
  }> {
    const definition = input.definitionCode
      ? await db.workflowDefinition.findUnique({
          where: { code: input.definitionCode },
          include: { activeVersion: { include: { steps: { orderBy: { stepOrder: 'asc' } } } } },
        })
      : await db.workflowDefinition.findFirst({
          where: { requestType: input.requestType, isActive: true },
          orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
          include: { activeVersion: { include: { steps: { orderBy: { stepOrder: 'asc' } } } } },
        });

    if (!definition || !definition.isActive || !definition.activeVersion) {
      throw new UnprocessableEntityException({
        code: 'WORKFLOW_NOT_CONFIGURED',
        message: `No active published workflow definition found for ${input.requestType}.`,
      });
    }

    const version = definition.activeVersion;
    if (version.steps.length === 0) {
      throw new UnprocessableEntityException({
        code: 'WORKFLOW_NOT_CONFIGURED',
        message: `Published workflow version v${version.versionNumber} has zero steps.`,
      });
    }

    const now = new Date();
    const instanceCode = `APR-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const instance = await db.workflowInstance.create({
      data: {
        instanceCode,
        definitionId: definition.id,
        workflowVersionId: version.id,
        requestType: definition.requestType,
        moduleCode: definition.moduleCode,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        subjectCode: input.subjectCode,
        titleLo: input.titleLo,
        titleEn: input.titleEn,
        summaryLo: input.summaryLo ?? null,
        summaryEn: input.summaryEn ?? null,
        departmentId: input.departmentId ?? null,
        requesterUserId: input.requesterUserId,
        requesterEmployeeId: input.requesterEmployeeId ?? null,
        contextJson: (input.contextJson ?? {}) as Prisma.InputJsonValue,
        attachmentFileIdsJson: (input.attachmentFileIds ?? []) as Prisma.InputJsonValue,
        status: WorkflowInstanceStatus.PENDING,
        currentStageOrder: 1,
        submissionRound: 1,
        submittedAtUtc: now,
        isLegallyBindingESignature: false,
      },
    });

    await db.approvalAction.create({
      data: {
        instanceId: instance.id,
        submissionRound: 1,
        stageOrder: 0,
        stepNameLo: 'ສົ່ງຄຳຂໍເຂົ້າສູ່ຂັ້ນຕອນອະນຸມັດ',
        stepNameEn: 'Workflow Submitted',
        actionType: ApprovalActionType.SUBMITTED,
        actorUserId: input.requesterUserId,
        comment: input.summaryEn ?? input.summaryLo ?? null,
        attachmentFileIdsJson: (input.attachmentFileIds ?? []) as Prisma.InputJsonValue,
        correlationId: input.correlationId,
        actedAtUtc: now,
      },
    });

    const activation = await this.activateNextApplicableStageInTx(
      db,
      {
        instanceId: instance.id,
        workflowVersionId: version.id,
        submissionRound: 1,
        startFromStageOrder: 1,
        departmentId: instance.departmentId,
        requesterUserId: instance.requesterUserId,
        requesterEmployeeId: instance.requesterEmployeeId,
        contextJson: input.contextJson ?? {},
        correlationId: input.correlationId,
        actorUserId: input.requesterUserId,
      },
      now,
    );

    const updatedInstance = await db.workflowInstance.update({
      where: { id: instance.id },
      data: {
        status: activation.completedAll
          ? WorkflowInstanceStatus.APPROVED
          : WorkflowInstanceStatus.PENDING,
        currentStageOrder: activation.activeStageOrder,
        dueAtUtc: activation.earliestDueAtUtc,
        completedAtUtc: activation.completedAll ? now : null,
        completedByUserId: activation.completedAll ? input.requesterUserId : null,
      },
    });

    if (activation.completedAll) {
      const handler = this.subjectHandlers.get(input.subjectType);
      if (handler) {
        await handler.onOutcomeInTx({
          instanceId: updatedInstance.id,
          instanceCode: updatedInstance.instanceCode,
          requestType: updatedInstance.requestType,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          subjectCode: input.subjectCode,
          actorUserId: input.requesterUserId,
          comment: 'All workflow steps skipped by conditional policy.',
          status: 'APPROVED',
          tx: db as Prisma.TransactionClient,
          correlationId: input.correlationId,
        });
      }
    }

    return {
      instance: updatedInstance,
      notifyUserIds: activation.notifyUserIds,
    };
  }

  async actOnInstance(
    auth: AuthContext,
    instanceId: string,
    rawBody: unknown,
    correlationId: string,
    options?: {
      bypassModulePermCheck?: boolean;
      overrideAction?: 'APPROVE' | 'REJECT' | 'RETURN_FOR_CORRECTION';
      allowScopedAdminFallback?: boolean;
    },
  ): Promise<WorkflowInstanceDetailDto> {
    const dto = actApprovalInstanceSchema.parse(
      options?.overrideAction
        ? { ...(rawBody as object), action: options.overrideAction }
        : rawBody,
    );

    if (!options?.bypassModulePermCheck) {
      if (dto.action === 'APPROVE' && !auth.permissionMap.has('approvals:workflow:approve')) {
        throw new ForbiddenException({
          code: 'RBAC_PERMISSION_DENIED',
          messageKey: 'errors.rbac.denied',
          message: 'Missing permission approvals:workflow:approve',
        });
      }
      if (
        (dto.action === 'REJECT' || dto.action === 'RETURN_FOR_CORRECTION') &&
        !auth.permissionMap.has('approvals:workflow:reject')
      ) {
        throw new ForbiddenException({
          code: 'RBAC_PERMISSION_DENIED',
          messageKey: 'errors.rbac.denied',
          message: 'Missing permission approvals:workflow:reject',
        });
      }
    }

    const attachmentIds = await this.assertActiveAttachments(
      this.prisma,
      dto.attachmentFileIds ?? [],
    );

    const outcome = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const instance = await tx.workflowInstance.findUnique({
        where: { id: instanceId },
        include: {
          definition: true,
          tasks: {
            where: { status: WorkflowTaskStatus.PENDING },
            orderBy: { stepOrder: 'asc' },
          },
        },
      });
      if (!instance) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Approval workflow instance not found.',
        });
      }

      if (
        instance.status !== WorkflowInstanceStatus.PENDING &&
        instance.status !== WorkflowInstanceStatus.IN_REVIEW
      ) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_STATE',
          message: `Cannot act on approval instance in status ${instance.status}.`,
        });
      }

      // Self-approval guard unless explicitly permitted on workflow definition
      const isSelfActor =
        instance.requesterUserId === auth.userId ||
        Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);
      if (isSelfActor && !instance.definition.allowSelfApproval) {
        await tx.securityEvent.create({
          data: {
            userId: auth.userId,
            eventType: 'SELF_APPROVAL_BLOCKED',
            severity: SecuritySeverity.MEDIUM,
            correlationId,
            detailsJson: {
              instanceId: instance.id,
              instanceCode: instance.instanceCode,
              action: dto.action,
            },
          },
        });
        throw new UnprocessableEntityException({
          code: 'POLICY_VIOLATION',
          message: 'Self-approval is disabled for this workflow policy (allowSelfApproval=false).',
        });
      }

      if (dto.action === 'APPROVE') {
        const priorActorActionInStage = await tx.approvalAction.findFirst({
          where: {
            instanceId: instance.id,
            submissionRound: instance.submissionRound,
            stageOrder: instance.currentStageOrder,
            actorUserId: auth.userId,
            actionType: { in: [ApprovalActionType.APPROVED, ApprovalActionType.DELEGATED] },
          },
        });
        if (priorActorActionInStage) {
          throw new ConflictException({
            code: 'DUPLICATE_APPROVAL',
            message: 'You have already recorded an approval decision on this stage.',
          });
        }
      }

      const candidateTasks = dto.taskId
        ? instance.tasks.filter((t) => t.id === dto.taskId)
        : instance.tasks;
      if (candidateTasks.length === 0) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_STATE',
          message: 'No pending approval task matched this action.',
        });
      }

      const delegationsByActor = await this.findActiveDelegationsForDelegate(
        tx,
        auth.userId,
        instance.requestType,
        instance.departmentId,
        now,
      );

      let chosenTask: (typeof candidateTasks)[number] | null = null;
      let matchedDelegation: { id: string; delegatorUserId: string } | null = null;

      for (const task of candidateTasks) {
        if (task.submissionRound !== instance.submissionRound) continue;
        const match = await this.evaluateCallerTaskEligibility(
          tx,
          auth,
          task,
          delegationsByActor,
          options?.allowScopedAdminFallback ?? false,
        );
        if (match.eligible) {
          chosenTask = task;
          matchedDelegation = match.delegation;
          break;
        }
      }

      if (!chosenTask) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.scopeDenied',
          message:
            'You are not assigned (or actively delegated) to approve any current step on this request.',
        });
      }

      const stepDef = await tx.workflowStep.findUnique({
        where: { id: chosenTask.workflowStepId },
      });
      if (
        dto.action === 'APPROVE' &&
        stepDef?.requireCommentOnApprove &&
        (!dto.comment || dto.comment.trim().length === 0)
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'A comment is required to approve this step.',
        });
      }

      const targetTaskStatus =
        dto.action === 'APPROVE'
          ? WorkflowTaskStatus.APPROVED
          : dto.action === 'REJECT'
            ? WorkflowTaskStatus.REJECTED
            : WorkflowTaskStatus.RETURNED;

      // Atomic compare-and-set to prevent concurrent duplicate approvals
      const claimed = await tx.workflowInstanceTask.updateMany({
        where: {
          id: chosenTask.id,
          status: WorkflowTaskStatus.PENDING,
          submissionRound: instance.submissionRound,
        },
        data: {
          status: targetTaskStatus,
          completedByUserId: auth.userId,
          completedAtUtc: now,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'CONFLICT_STATE',
          message: 'This approval step has already been completed by another actor.',
        });
      }

      const actionType =
        dto.action === 'APPROVE'
          ? matchedDelegation
            ? ApprovalActionType.DELEGATED
            : ApprovalActionType.APPROVED
          : dto.action === 'REJECT'
            ? ApprovalActionType.REJECTED
            : ApprovalActionType.RETURNED_FOR_CORRECTION;

      await tx.approvalAction.create({
        data: {
          instanceId: instance.id,
          taskId: chosenTask.id,
          workflowStepId: chosenTask.workflowStepId,
          submissionRound: instance.submissionRound,
          stageOrder: chosenTask.stageOrder,
          stepNameLo: chosenTask.stepNameLo,
          stepNameEn: chosenTask.stepNameEn,
          actionType,
          actorUserId: auth.userId,
          assignedApproverUserId: chosenTask.assignedApproverUserId,
          delegatedFromUserId: matchedDelegation?.delegatorUserId ?? null,
          delegationId: matchedDelegation?.id ?? null,
          comment: dto.comment ?? null,
          attachmentFileIdsJson: attachmentIds as Prisma.InputJsonValue,
          metadataJson: {
            requestedAction: dto.action,
            executionMode: chosenTask.executionMode,
          },
          correlationId,
          actedAtUtc: now,
        },
      });

      const notifyUserIds: string[] = [];
      let nextStatus: WorkflowInstanceStatus = instance.status;
      let nextStageOrder = instance.currentStageOrder;
      let nextDueAtUtc: Date | null = instance.dueAtUtc;
      let completedAtUtc: Date | null = null;
      let completedByUserId: string | null = null;

      if (dto.action === 'REJECT') {
        await tx.workflowInstanceTask.updateMany({
          where: {
            instanceId: instance.id,
            submissionRound: instance.submissionRound,
            status: WorkflowTaskStatus.PENDING,
          },
          data: { status: WorkflowTaskStatus.CANCELLED, completedAtUtc: now },
        });
        nextStatus = WorkflowInstanceStatus.REJECTED;
        completedAtUtc = now;
        completedByUserId = auth.userId;
        notifyUserIds.push(instance.requesterUserId);
      } else if (dto.action === 'RETURN_FOR_CORRECTION') {
        await tx.workflowInstanceTask.updateMany({
          where: {
            instanceId: instance.id,
            submissionRound: instance.submissionRound,
            status: WorkflowTaskStatus.PENDING,
          },
          data: { status: WorkflowTaskStatus.CANCELLED, completedAtUtc: now },
        });
        nextStatus = WorkflowInstanceStatus.RETURNED;
        nextDueAtUtc = null;
        notifyUserIds.push(instance.requesterUserId);
      } else {
        // APPROVE path
        if (chosenTask.executionMode === WorkflowStepExecutionMode.PARALLEL_ANY) {
          const cancelledSiblings = await tx.workflowInstanceTask.updateMany({
            where: {
              instanceId: instance.id,
              submissionRound: instance.submissionRound,
              stageOrder: chosenTask.stageOrder,
              status: WorkflowTaskStatus.PENDING,
            },
            data: { status: WorkflowTaskStatus.SKIPPED, completedAtUtc: now },
          });
          if (cancelledSiblings.count > 0) {
            await tx.approvalAction.create({
              data: {
                instanceId: instance.id,
                submissionRound: instance.submissionRound,
                stageOrder: chosenTask.stageOrder,
                stepNameLo: chosenTask.stepNameLo,
                stepNameEn: chosenTask.stepNameEn,
                actionType: ApprovalActionType.SKIPPED,
                actorUserId: auth.userId,
                comment: 'Resolved by PARALLEL_ANY peer approval.',
                correlationId,
                actedAtUtc: now,
              },
            });
          }
        }

        const remainingInStage = await tx.workflowInstanceTask.count({
          where: {
            instanceId: instance.id,
            submissionRound: instance.submissionRound,
            stageOrder: chosenTask.stageOrder,
            status: WorkflowTaskStatus.PENDING,
          },
        });

        if (remainingInStage > 0) {
          // Sequential sibling inside same stage OR remaining PARALLEL_ALL branches
          if (chosenTask.executionMode === WorkflowStepExecutionMode.SEQUENTIAL) {
            // Ensure only next lowest pending sequential task needs wait; others stay PENDING
          }
          nextStatus = WorkflowInstanceStatus.IN_REVIEW;
        } else {
          // Stage complete -> evaluate subsequent stages
          const nextActivation = await this.activateNextApplicableStageInTx(
            tx,
            {
              instanceId: instance.id,
              workflowVersionId: instance.workflowVersionId,
              submissionRound: instance.submissionRound,
              startFromStageOrder: chosenTask.stageOrder + 1,
              departmentId: instance.departmentId,
              requesterUserId: instance.requesterUserId,
              requesterEmployeeId: instance.requesterEmployeeId,
              contextJson: instance.contextJson,
              correlationId,
              actorUserId: auth.userId,
            },
            now,
          );

          if (nextActivation.completedAll) {
            nextStatus = WorkflowInstanceStatus.APPROVED;
            nextStageOrder = chosenTask.stageOrder;
            nextDueAtUtc = null;
            completedAtUtc = now;
            completedByUserId = auth.userId;
            notifyUserIds.push(instance.requesterUserId);
          } else {
            nextStatus = WorkflowInstanceStatus.IN_REVIEW;
            nextStageOrder = nextActivation.activeStageOrder;
            nextDueAtUtc = nextActivation.earliestDueAtUtc;
            notifyUserIds.push(...nextActivation.notifyUserIds);
          }
        }
      }

      const updated = await tx.workflowInstance.update({
        where: { id: instance.id },
        data: {
          status: nextStatus,
          currentStageOrder: nextStageOrder,
          dueAtUtc: nextDueAtUtc,
          completedAtUtc,
          completedByUserId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: updated.moduleCode,
          action: dto.action,
          entityType: 'WorkflowInstance',
          entityId: updated.id,
          correlationId,
          metadataJson: {
            instanceCode: updated.instanceCode,
            subjectType: updated.subjectType,
            subjectId: updated.subjectId,
            stageOrder: chosenTask.stageOrder,
            nextStatus: updated.status,
            delegationId: matchedDelegation?.id ?? null,
          },
        },
      });

      const handler = this.subjectHandlers.get(updated.subjectType);
      if (
        handler &&
        (updated.status === WorkflowInstanceStatus.APPROVED ||
          updated.status === WorkflowInstanceStatus.REJECTED ||
          updated.status === WorkflowInstanceStatus.RETURNED)
      ) {
        await handler.onOutcomeInTx({
          instanceId: updated.id,
          instanceCode: updated.instanceCode,
          requestType: updated.requestType,
          subjectType: updated.subjectType,
          subjectId: updated.subjectId,
          subjectCode: updated.subjectCode,
          actorUserId: auth.userId,
          comment: dto.comment ?? null,
          status: updated.status,
          tx,
          correlationId,
        });
      }

      return { updated, notifyUserIds };
    });

    const routeInfo = MODULE_ROUTE_BY_REQUEST_TYPE[outcome.updated.requestType];
    if (
      outcome.updated.status === WorkflowInstanceStatus.APPROVED ||
      outcome.updated.status === WorkflowInstanceStatus.REJECTED ||
      outcome.updated.status === WorkflowInstanceStatus.RETURNED
    ) {
      const handler = this.subjectHandlers.get(outcome.updated.subjectType);
      if (handler?.onAfterCommit) {
        await handler.onAfterCommit({
          instanceId: outcome.updated.id,
          instanceCode: outcome.updated.instanceCode,
          requestType: outcome.updated.requestType,
          subjectType: outcome.updated.subjectType,
          subjectId: outcome.updated.subjectId,
          actorUserId: auth.userId,
          status: outcome.updated.status,
        });
      }

      await this.notifyUsers(outcome.notifyUserIds, {
        moduleCode: routeInfo.moduleCode,
        titleLo: `ຄຳຂໍ ${outcome.updated.instanceCode}: ${outcome.updated.status}`,
        titleEn: `Request ${outcome.updated.instanceCode}: ${outcome.updated.status}`,
        messageLo: `${outcome.updated.titleLo} — ສະຖານະ ${outcome.updated.status}.`,
        messageEn: `${outcome.updated.titleEn} — transitioned to ${outcome.updated.status}.`,
        severity:
          outcome.updated.status === WorkflowInstanceStatus.REJECTED
            ? SecuritySeverity.MEDIUM
            : SecuritySeverity.LOW,
        linkRoute: routeInfo.route,
      });
    } else if (outcome.notifyUserIds.length > 0) {
      await this.notifyUsers(outcome.notifyUserIds, {
        moduleCode: routeInfo.moduleCode,
        titleLo: `ມີຂັ້ນຕອນຖັດໄປສຳລັບ ${outcome.updated.instanceCode}`,
        titleEn: `Next Approval Step Ready: ${outcome.updated.instanceCode}`,
        messageLo: outcome.updated.titleLo,
        messageEn: outcome.updated.titleEn,
        linkRoute: '/approvals',
      });
    }

    this.sseService.emit({
      module: 'M07',
      event: `approvals.instance.${outcome.updated.status.toLowerCase()}`,
      departmentId: outcome.updated.departmentId ?? undefined,
    });

    return this.getInstanceDetail(auth, outcome.updated.id);
  }

  async resubmitInstance(
    auth: AuthContext,
    instanceId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkflowInstanceDetailDto> {
    const dto = resubmitApprovalInstanceSchema.parse(rawBody ?? {});
    const attachmentIds = dto.attachmentFileIds
      ? await this.assertActiveAttachments(this.prisma, dto.attachmentFileIds)
      : null;

    const result = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const instance = await tx.workflowInstance.findUnique({ where: { id: instanceId } });
      if (!instance) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Approval workflow instance not found.',
        });
      }

      const isRequester =
        instance.requesterUserId === auth.userId ||
        Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);
      if (!isRequester && !auth.roleCodes.includes('SUPER_ADMIN')) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.ownScopeDenied',
          message: 'Only the original requester may resubmit a returned request.',
        });
      }

      if (instance.status !== WorkflowInstanceStatus.RETURNED) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_STATE',
          message: 'Only RETURNED workflow instances may be resubmitted.',
        });
      }

      const nextRound = instance.submissionRound + 1;
      const mergedContext = dto.contextJson
        ? {
            ...((instance.contextJson as Record<string, unknown> | null) ?? {}),
            ...dto.contextJson,
          }
        : ((instance.contextJson as Record<string, unknown> | null) ?? {});
      const existingAttachments = Array.isArray(instance.attachmentFileIdsJson)
        ? (instance.attachmentFileIdsJson as string[])
        : [];
      const nextAttachments = attachmentIds ?? existingAttachments;

      await tx.approvalAction.create({
        data: {
          instanceId: instance.id,
          submissionRound: nextRound,
          stageOrder: 0,
          stepNameLo: 'ແກ້ໄຂ ແລະ ສົ່ງຄຳຂໍຄືນໃໝ່',
          stepNameEn: 'Resubmitted after Correction',
          actionType: ApprovalActionType.RESUBMITTED,
          actorUserId: auth.userId,
          comment: dto.comment ?? null,
          attachmentFileIdsJson: (attachmentIds ?? []) as Prisma.InputJsonValue,
          correlationId,
          actedAtUtc: now,
        },
      });

      const activation = await this.activateNextApplicableStageInTx(
        tx,
        {
          instanceId: instance.id,
          workflowVersionId: instance.workflowVersionId,
          submissionRound: nextRound,
          startFromStageOrder: 1,
          departmentId: instance.departmentId,
          requesterUserId: instance.requesterUserId,
          requesterEmployeeId: instance.requesterEmployeeId,
          contextJson: mergedContext,
          correlationId,
          actorUserId: auth.userId,
        },
        now,
      );

      const updated = await tx.workflowInstance.update({
        where: { id: instance.id },
        data: {
          titleLo: dto.titleLo ?? instance.titleLo,
          titleEn: dto.titleEn ?? instance.titleEn,
          summaryLo: dto.summaryLo !== undefined ? dto.summaryLo : instance.summaryLo,
          summaryEn: dto.summaryEn !== undefined ? dto.summaryEn : instance.summaryEn,
          contextJson: mergedContext as Prisma.InputJsonValue,
          attachmentFileIdsJson: nextAttachments as Prisma.InputJsonValue,
          submissionRound: nextRound,
          status: activation.completedAll
            ? WorkflowInstanceStatus.APPROVED
            : WorkflowInstanceStatus.PENDING,
          currentStageOrder: activation.activeStageOrder,
          dueAtUtc: activation.earliestDueAtUtc,
          completedAtUtc: activation.completedAll ? now : null,
          completedByUserId: activation.completedAll ? auth.userId : null,
        },
      });

      const handler = this.subjectHandlers.get(updated.subjectType);
      if (handler) {
        await handler.onOutcomeInTx({
          instanceId: updated.id,
          instanceCode: updated.instanceCode,
          requestType: updated.requestType,
          subjectType: updated.subjectType,
          subjectId: updated.subjectId,
          subjectCode: updated.subjectCode,
          actorUserId: auth.userId,
          comment: dto.comment ?? null,
          status: updated.status,
          tx,
          correlationId,
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: updated.moduleCode,
          action: 'RESUBMIT',
          entityType: 'WorkflowInstance',
          entityId: updated.id,
          correlationId,
          metadataJson: { instanceCode: updated.instanceCode, submissionRound: nextRound },
        },
      });

      return { updated, notifyUserIds: activation.notifyUserIds };
    });

    await this.notifyUsers(result.notifyUserIds, {
      moduleCode: MODULE_ROUTE_BY_REQUEST_TYPE[result.updated.requestType].moduleCode,
      titleLo: `ມີຄຳຂໍທີ່ສົ່ງຄືນໃໝ່ ${result.updated.instanceCode}`,
      titleEn: `Resubmitted Request ${result.updated.instanceCode}`,
      messageLo: result.updated.titleLo,
      messageEn: result.updated.titleEn,
      linkRoute: '/approvals',
    });

    this.sseService.emit({
      module: 'M07',
      event: 'approvals.instance.resubmitted',
      departmentId: result.updated.departmentId ?? undefined,
    });

    return this.getInstanceDetail(auth, result.updated.id);
  }

  async cancelInstance(
    auth: AuthContext,
    instanceId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkflowInstanceDetailDto> {
    const dto = cancelApprovalInstanceSchema.parse(rawBody ?? {});

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const instance = await tx.workflowInstance.findUnique({ where: { id: instanceId } });
      if (!instance) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Approval workflow instance not found.',
        });
      }

      const isRequester =
        instance.requesterUserId === auth.userId ||
        Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);
      if (!isRequester && !auth.roleCodes.includes('SUPER_ADMIN')) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.ownScopeDenied',
          message: 'Only the requester or Super Admin may cancel this workflow request.',
        });
      }

      if (
        instance.status !== WorkflowInstanceStatus.PENDING &&
        instance.status !== WorkflowInstanceStatus.IN_REVIEW &&
        instance.status !== WorkflowInstanceStatus.RETURNED
      ) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_STATE',
          message: `Cannot cancel workflow in terminal status ${instance.status}.`,
        });
      }

      await tx.workflowInstanceTask.updateMany({
        where: {
          instanceId: instance.id,
          status: WorkflowTaskStatus.PENDING,
        },
        data: { status: WorkflowTaskStatus.CANCELLED, completedAtUtc: now },
      });

      const updated = await tx.workflowInstance.update({
        where: { id: instance.id },
        data: {
          status: WorkflowInstanceStatus.CANCELLED,
          dueAtUtc: null,
          completedAtUtc: now,
          completedByUserId: auth.userId,
        },
      });

      await tx.approvalAction.create({
        data: {
          instanceId: updated.id,
          submissionRound: updated.submissionRound,
          stageOrder: updated.currentStageOrder,
          stepNameLo: 'ຍົກເລີກຄຳຂໍ',
          stepNameEn: 'Request Cancelled',
          actionType: ApprovalActionType.CANCELLED,
          actorUserId: auth.userId,
          comment: dto.comment ?? null,
          correlationId,
          actedAtUtc: now,
        },
      });

      const handler = this.subjectHandlers.get(updated.subjectType);
      if (handler) {
        await handler.onOutcomeInTx({
          instanceId: updated.id,
          instanceCode: updated.instanceCode,
          requestType: updated.requestType,
          subjectType: updated.subjectType,
          subjectId: updated.subjectId,
          subjectCode: updated.subjectCode,
          actorUserId: auth.userId,
          comment: dto.comment ?? null,
          status: 'CANCELLED',
          tx,
          correlationId,
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: updated.moduleCode,
          action: 'CANCEL',
          entityType: 'WorkflowInstance',
          entityId: updated.id,
          correlationId,
          metadataJson: { instanceCode: updated.instanceCode },
        },
      });

      return updated;
    });

    this.sseService.emit({
      module: 'M07',
      event: 'approvals.instance.cancelled',
      departmentId: cancelled.departmentId ?? undefined,
    });

    return this.getInstanceDetail(auth, cancelled.id);
  }

  async getInstanceDetail(
    auth: AuthContext,
    instanceId: string,
  ): Promise<WorkflowInstanceDetailDto> {
    const instance = await this.prisma.workflowInstance.findUnique({
      where: { id: instanceId },
      include: {
        definition: true,
        workflowVersion: {
          include: {
            steps: {
              orderBy: { stepOrder: 'asc' },
              include: {
                approverRole: { select: { code: true } },
                approverUser: { select: { displayNameLo: true, displayNameEn: true } },
                department: { select: { code: true } },
                escalationRole: { select: { code: true } },
              },
            },
          },
        },
        department: { select: { code: true, nameLo: true, nameEn: true } },
        requesterUser: { select: { displayNameLo: true, displayNameEn: true } },
        tasks: {
          orderBy: [{ submissionRound: 'desc' }, { stageOrder: 'asc' }, { stepOrder: 'asc' }],
          include: {
            assignedApprover: { select: { displayNameLo: true, displayNameEn: true } },
            assignedRole: { select: { code: true } },
            completedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          },
        },
        actions: {
          orderBy: { actedAtUtc: 'asc' },
          include: {
            actorUser: { select: { displayNameLo: true, displayNameEn: true } },
            delegatedFrom: { select: { displayNameLo: true, displayNameEn: true } },
          },
        },
      },
    });
    if (!instance) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Approval workflow instance not found.',
      });
    }

    const now = new Date();
    const activeDelegations = await this.findActiveDelegationsForDelegate(
      this.prisma,
      auth.userId,
      instance.requestType,
      instance.departmentId,
      now,
    );

    const canAccess = await this.canCallerViewInstance(auth, instance, activeDelegations);
    if (!canAccess) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.scopeDenied',
        message: 'You do not have permission to view this approval instance.',
      });
    }

    const fileIds = new Set<string>();
    const collectIds = (val: unknown) => {
      if (Array.isArray(val)) {
        for (const id of val) if (typeof id === 'string') fileIds.add(id);
      }
    };
    collectIds(instance.attachmentFileIdsJson);
    for (const act of instance.actions) collectIds(act.attachmentFileIdsJson);

    const files =
      fileIds.size > 0
        ? await this.prisma.fileObject.findMany({
            where: { id: { in: Array.from(fileIds) }, status: 'ACTIVE' },
          })
        : [];
    const fileMap = new Map<string, FileObjectDto>();
    for (const f of files) {
      fileMap.set(f.id, {
        id: f.id,
        originalName: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        moduleCode: f.moduleCode as ModuleCode,
        status: f.status,
        sha256: f.sha256,
        createdAt: f.createdAt.toISOString(),
      });
    }

    const mapAttachments = (val: unknown): FileObjectDto[] =>
      Array.isArray(val)
        ? val
            .map((id) => (typeof id === 'string' ? fileMap.get(id) : undefined))
            .filter((x): x is FileObjectDto => Boolean(x))
        : [];

    const allTasks: WorkflowInstanceTaskDto[] = [];
    for (const task of instance.tasks) {
      const eligibility =
        task.status === WorkflowTaskStatus.PENDING &&
        task.submissionRound === instance.submissionRound
          ? await this.evaluateCallerTaskEligibility(
              this.prisma,
              auth,
              task,
              activeDelegations,
              false,
            )
          : { eligible: false, delegation: null };
      const delDetail = eligibility.delegation
        ? activeDelegations.find((d) => d.id === eligibility.delegation?.id)
        : null;
      allTasks.push({
        id: task.id,
        instanceId: task.instanceId,
        workflowStepId: task.workflowStepId,
        submissionRound: task.submissionRound,
        stageOrder: task.stageOrder,
        stepOrder: task.stepOrder,
        executionMode: task.executionMode,
        stepNameLo: task.stepNameLo,
        stepNameEn: task.stepNameEn,
        assignedApproverUserId: task.assignedApproverUserId,
        assignedApproverNameLo: task.assignedApprover?.displayNameLo ?? null,
        assignedApproverNameEn: task.assignedApprover?.displayNameEn ?? null,
        assignedRoleId: task.assignedRoleId,
        assignedRoleCode: task.assignedRole?.code ?? null,
        assignedDepartmentId: task.assignedDepartmentId,
        escalatedToUserId: task.escalatedToUserId,
        status: task.status,
        dueAtUtc: task.dueAtUtc ? task.dueAtUtc.toISOString() : null,
        isOverdue: Boolean(task.status === 'PENDING' && task.dueAtUtc && task.dueAtUtc <= now),
        escalatedAtUtc: task.escalatedAtUtc ? task.escalatedAtUtc.toISOString() : null,
        completedByNameLo: task.completedByUser?.displayNameLo ?? null,
        completedByNameEn: task.completedByUser?.displayNameEn ?? null,
        completedAtUtc: task.completedAtUtc ? task.completedAtUtc.toISOString() : null,
        canActAsCaller:
          eligibility.eligible &&
          !(
            (instance.requesterUserId === auth.userId ||
              (auth.employeeId && instance.requesterEmployeeId === auth.employeeId)) &&
            !instance.definition.allowSelfApproval
          ),
        viaDelegationId: delDetail?.id ?? null,
        viaDelegatorNameLo: delDetail?.delegator.displayNameLo ?? null,
        viaDelegatorNameEn: delDetail?.delegator.displayNameEn ?? null,
      });
    }

    const currentTasks = allTasks.filter(
      (t) => t.submissionRound === instance.submissionRound && t.status === 'PENDING',
    );
    const isRequester =
      instance.requesterUserId === auth.userId ||
      Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);

    const actionsDto: ApprovalActionDto[] = instance.actions.map((act) => ({
      id: act.id,
      instanceId: act.instanceId,
      taskId: act.taskId,
      workflowStepId: act.workflowStepId,
      submissionRound: act.submissionRound,
      stageOrder: act.stageOrder,
      stepNameLo: act.stepNameLo,
      stepNameEn: act.stepNameEn,
      actionType: act.actionType,
      actorUserId: act.actorUserId,
      actorNameLo: act.actorUser?.displayNameLo ?? null,
      actorNameEn: act.actorUser?.displayNameEn ?? null,
      assignedApproverUserId: act.assignedApproverUserId,
      delegatedFromUserId: act.delegatedFromUserId,
      delegatedFromNameLo: act.delegatedFrom?.displayNameLo ?? null,
      delegatedFromNameEn: act.delegatedFrom?.displayNameEn ?? null,
      delegationId: act.delegationId,
      comment: act.comment,
      attachments: mapAttachments(act.attachmentFileIdsJson),
      isLegallyBindingESignature: act.isLegallyBindingESignature,
      nonLegalNoticeCode: act.nonLegalNoticeCode,
      actedAtUtc: act.actedAtUtc.toISOString(),
    }));

    const versionSteps: WorkflowStepDto[] = instance.workflowVersion.steps.map((s) => ({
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
    }));

    const processingHours = instance.completedAtUtc
      ? Number(
          (
            (instance.completedAtUtc.getTime() - instance.submittedAtUtc.getTime()) /
            3_600_000
          ).toFixed(2),
        )
      : null;

    return {
      id: instance.id,
      instanceCode: instance.instanceCode,
      definitionId: instance.definitionId,
      definitionCode: instance.definition.code,
      workflowVersionId: instance.workflowVersionId,
      versionNumber: instance.workflowVersion.versionNumber,
      requestType: instance.requestType,
      moduleCode: instance.moduleCode as ModuleCode,
      subjectType: instance.subjectType,
      subjectId: instance.subjectId,
      subjectCode: instance.subjectCode,
      titleLo: instance.titleLo,
      titleEn: instance.titleEn,
      summaryLo: instance.summaryLo,
      summaryEn: instance.summaryEn,
      departmentId: instance.departmentId,
      departmentCode: instance.department?.code ?? null,
      departmentNameLo: instance.department?.nameLo ?? null,
      departmentNameEn: instance.department?.nameEn ?? null,
      requesterUserId: instance.requesterUserId,
      requesterNameLo: instance.requesterUser.displayNameLo,
      requesterNameEn: instance.requesterUser.displayNameEn,
      requesterEmployeeId: instance.requesterEmployeeId,
      status: instance.status,
      currentStageOrder: instance.currentStageOrder,
      submissionRound: instance.submissionRound,
      dueAtUtc: instance.dueAtUtc ? instance.dueAtUtc.toISOString() : null,
      isOverdue: Boolean(
        (instance.status === 'PENDING' || instance.status === 'IN_REVIEW') &&
        instance.dueAtUtc &&
        instance.dueAtUtc <= now,
      ),
      submittedAtUtc: instance.submittedAtUtc.toISOString(),
      completedAtUtc: instance.completedAtUtc ? instance.completedAtUtc.toISOString() : null,
      processingHours,
      allowSelfApproval: instance.definition.allowSelfApproval,
      isLegallyBindingESignature: instance.isLegallyBindingESignature,
      currentTasks,
      canCallerAct: currentTasks.some((t) => t.canActAsCaller),
      canCallerResubmit:
        instance.status === WorkflowInstanceStatus.RETURNED &&
        (isRequester || auth.roleCodes.includes('SUPER_ADMIN')),
      canCallerCancel:
        (instance.status === WorkflowInstanceStatus.PENDING ||
          instance.status === WorkflowInstanceStatus.IN_REVIEW ||
          instance.status === WorkflowInstanceStatus.RETURNED) &&
        (isRequester || auth.roleCodes.includes('SUPER_ADMIN')),
      attachments: mapAttachments(instance.attachmentFileIdsJson),
      contextJson: (instance.contextJson as Record<string, unknown> | null) ?? null,
      versionSteps,
      allTasks,
      actions: actionsDto,
      signatureDisclaimerLo: NON_LEGAL_NOTICE_LO,
      signatureDisclaimerEn: NON_LEGAL_NOTICE_EN,
    };
  }

  async downloadInstanceAttachment(auth: AuthContext, instanceId: string, fileId: string) {
    const detail = await this.getInstanceDetail(auth, instanceId);
    const matchesTop = detail.attachments.some((f) => f.id === fileId);
    const matchesAction = detail.actions.some((a) => a.attachments.some((f) => f.id === fileId));
    if (!matchesTop && !matchesAction) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Attachment is not linked to this workflow instance.',
      });
    }
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, status: 'ACTIVE' },
    });
    if (!file) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'File not found.' });
    }
    const presign = await this.storage.createPresignedDownload(file.objectKey, 300);
    return {
      fileObject: {
        id: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        moduleCode: file.moduleCode as ModuleCode,
        status: file.status,
        sha256: file.sha256,
        createdAt: file.createdAt.toISOString(),
      } satisfies FileObjectDto,
      ...presign,
    };
  }

  async runSlaEscalationSweep(
    correlationId: string,
    actorUserId?: string,
    nowUtc: Date = new Date(),
  ): Promise<{ remindedCount: number; escalatedCount: number }> {
    let remindedCount = 0;
    let escalatedCount = 0;

    const pendingTasks = await this.prisma.workflowInstanceTask.findMany({
      where: {
        status: WorkflowTaskStatus.PENDING,
        dueAtUtc: { not: null },
        instance: {
          status: { in: [WorkflowInstanceStatus.PENDING, WorkflowInstanceStatus.IN_REVIEW] },
        },
      },
      include: {
        instance: true,
        workflowStep: true,
      },
    });

    for (const task of pendingTasks) {
      if (!task.dueAtUtc) continue;
      const reminderMs = (task.workflowStep.reminderHoursBeforeSla ?? 4) * 3_600_000;
      const reminderCutoff = new Date(task.dueAtUtc.getTime() - reminderMs);

      if (task.dueAtUtc <= nowUtc && !task.escalatedAtUtc) {
        const escalationTarget = await this.resolveApproverTargetInTx(this.prisma, {
          approverType: task.workflowStep.escalationTargetType ?? WorkflowApproverType.ROLE,
          approverRoleId: task.workflowStep.escalationRoleId,
          approverUserId: task.workflowStep.escalationUserId,
          stepDepartmentId: task.workflowStep.departmentId,
          instanceDepartmentId: task.instance.departmentId,
          requesterEmployeeId: task.instance.requesterEmployeeId,
          requesterUserId: task.instance.requesterUserId,
        });

        await this.prisma.$transaction(async (tx) => {
          await tx.workflowInstanceTask.update({
            where: { id: task.id },
            data: {
              escalatedAtUtc: nowUtc,
              escalatedToUserId: escalationTarget.assignedApproverUserId,
              ...(escalationTarget.assignedRoleId
                ? { assignedRoleId: escalationTarget.assignedRoleId }
                : {}),
            },
          });
          await tx.workflowInstance.update({
            where: { id: task.instanceId },
            data: { lastEscalatedAtUtc: nowUtc },
          });
          await tx.approvalAction.create({
            data: {
              instanceId: task.instanceId,
              taskId: task.id,
              workflowStepId: task.workflowStepId,
              submissionRound: task.submissionRound,
              stageOrder: task.stageOrder,
              stepNameLo: task.stepNameLo,
              stepNameEn: task.stepNameEn,
              actionType: ApprovalActionType.ESCALATED,
              actorUserId: actorUserId ?? null,
              assignedApproverUserId: escalationTarget.assignedApproverUserId,
              comment: `SLA overdue escalation triggered after dueAtUtc ${task.dueAtUtc?.toISOString()}.`,
              correlationId,
              actedAtUtc: nowUtc,
            },
          });
        });

        await this.notifyUsers(escalationTarget.notifyUserIds, {
          moduleCode: 'M07',
          titleLo: `ແຈ້ງເຕືອນ Escalation ເກີນກຳນົດ SLA: ${task.instance.instanceCode}`,
          titleEn: `SLA Overdue Escalation: ${task.instance.instanceCode}`,
          messageLo: `${task.instance.titleLo} (${task.stepNameLo})`,
          messageEn: `${task.instance.titleEn} (${task.stepNameEn})`,
          severity: SecuritySeverity.HIGH,
          linkRoute: '/approvals',
        });
        escalatedCount += 1;
      } else if (reminderCutoff <= nowUtc && nowUtc < task.dueAtUtc && !task.reminderSentAtUtc) {
        await this.prisma.$transaction(async (tx) => {
          await tx.workflowInstanceTask.update({
            where: { id: task.id },
            data: { reminderSentAtUtc: nowUtc },
          });
          await tx.workflowInstance.update({
            where: { id: task.instanceId },
            data: { lastReminderSentAtUtc: nowUtc },
          });
          await tx.approvalAction.create({
            data: {
              instanceId: task.instanceId,
              taskId: task.id,
              workflowStepId: task.workflowStepId,
              submissionRound: task.submissionRound,
              stageOrder: task.stageOrder,
              stepNameLo: task.stepNameLo,
              stepNameEn: task.stepNameEn,
              actionType: ApprovalActionType.REMINDER_SENT,
              actorUserId: actorUserId ?? null,
              assignedApproverUserId: task.assignedApproverUserId,
              comment: `SLA deadline reminder issued prior to ${task.dueAtUtc?.toISOString()}.`,
              correlationId,
              actedAtUtc: nowUtc,
            },
          });
        });

        const notifyIds: string[] = [];
        if (task.assignedApproverUserId) notifyIds.push(task.assignedApproverUserId);
        await this.notifyUsers(notifyIds, {
          moduleCode: 'M07',
          titleLo: `ເຕືອນໃກ້ຮອດກຳນົດ SLA: ${task.instance.instanceCode}`,
          titleEn: `Approval SLA Reminder: ${task.instance.instanceCode}`,
          messageLo: task.instance.titleLo,
          messageEn: task.instance.titleEn,
          severity: SecuritySeverity.MEDIUM,
          linkRoute: '/approvals',
        });
        remindedCount += 1;
      }
    }

    return { remindedCount, escalatedCount };
  }

  // Helper: converts Prisma instance into lightweight summary row DTO (used by dashboard)
  async toInstanceSummaryDto(
    instance: Prisma.WorkflowInstanceGetPayload<{
      include: {
        definition: true;
        workflowVersion: true;
        department: { select: { code: true; nameLo: true; nameEn: true } };
        requesterUser: { select: { displayNameLo: true; displayNameEn: true } };
        tasks: {
          include: {
            assignedApprover: { select: { displayNameLo: true; displayNameEn: true } };
            assignedRole: { select: { code: true } };
            completedByUser: { select: { displayNameLo: true; displayNameEn: true } };
          };
        };
      };
    }>,
    auth: AuthContext,
    activeDelegationsForCaller: Awaited<
      ReturnType<ApprovalEngineService['findActiveDelegationsForDelegate']>
    >,
    now: Date,
  ): Promise<WorkflowInstanceDto> {
    const activeTasks = instance.tasks.filter(
      (t) =>
        t.submissionRound === instance.submissionRound && t.status === WorkflowTaskStatus.PENDING,
    );

    const mappedTasks: WorkflowInstanceTaskDto[] = [];
    for (const task of activeTasks) {
      const eligibility = await this.evaluateCallerTaskEligibility(
        this.prisma,
        auth,
        task,
        activeDelegationsForCaller.filter(
          (d) =>
            (!d.requestType || d.requestType === instance.requestType) &&
            (!d.departmentId || d.departmentId === instance.departmentId),
        ),
        false,
      );
      const delDetail = eligibility.delegation
        ? activeDelegationsForCaller.find((d) => d.id === eligibility.delegation?.id)
        : null;
      const isSelf =
        instance.requesterUserId === auth.userId ||
        Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);
      mappedTasks.push({
        id: task.id,
        instanceId: task.instanceId,
        workflowStepId: task.workflowStepId,
        submissionRound: task.submissionRound,
        stageOrder: task.stageOrder,
        stepOrder: task.stepOrder,
        executionMode: task.executionMode,
        stepNameLo: task.stepNameLo,
        stepNameEn: task.stepNameEn,
        assignedApproverUserId: task.assignedApproverUserId,
        assignedApproverNameLo: task.assignedApprover?.displayNameLo ?? null,
        assignedApproverNameEn: task.assignedApprover?.displayNameEn ?? null,
        assignedRoleId: task.assignedRoleId,
        assignedRoleCode: task.assignedRole?.code ?? null,
        assignedDepartmentId: task.assignedDepartmentId,
        escalatedToUserId: task.escalatedToUserId,
        status: task.status,
        dueAtUtc: task.dueAtUtc ? task.dueAtUtc.toISOString() : null,
        isOverdue: Boolean(task.dueAtUtc && task.dueAtUtc <= now),
        escalatedAtUtc: task.escalatedAtUtc ? task.escalatedAtUtc.toISOString() : null,
        completedByNameLo: task.completedByUser?.displayNameLo ?? null,
        completedByNameEn: task.completedByUser?.displayNameEn ?? null,
        completedAtUtc: task.completedAtUtc ? task.completedAtUtc.toISOString() : null,
        canActAsCaller: eligibility.eligible && !(isSelf && !instance.definition.allowSelfApproval),
        viaDelegationId: delDetail?.id ?? null,
        viaDelegatorNameLo: delDetail?.delegator.displayNameLo ?? null,
        viaDelegatorNameEn: delDetail?.delegator.displayNameEn ?? null,
      });
    }

    const isRequester =
      instance.requesterUserId === auth.userId ||
      Boolean(auth.employeeId && instance.requesterEmployeeId === auth.employeeId);

    const processingHours = instance.completedAtUtc
      ? Number(
          (
            (instance.completedAtUtc.getTime() - instance.submittedAtUtc.getTime()) /
            3_600_000
          ).toFixed(2),
        )
      : null;

    return {
      id: instance.id,
      instanceCode: instance.instanceCode,
      definitionId: instance.definitionId,
      definitionCode: instance.definition.code,
      workflowVersionId: instance.workflowVersionId,
      versionNumber: instance.workflowVersion.versionNumber,
      requestType: instance.requestType,
      moduleCode: instance.moduleCode as ModuleCode,
      subjectType: instance.subjectType,
      subjectId: instance.subjectId,
      subjectCode: instance.subjectCode,
      titleLo: instance.titleLo,
      titleEn: instance.titleEn,
      summaryLo: instance.summaryLo,
      summaryEn: instance.summaryEn,
      departmentId: instance.departmentId,
      departmentCode: instance.department?.code ?? null,
      departmentNameLo: instance.department?.nameLo ?? null,
      departmentNameEn: instance.department?.nameEn ?? null,
      requesterUserId: instance.requesterUserId,
      requesterNameLo: instance.requesterUser.displayNameLo,
      requesterNameEn: instance.requesterUser.displayNameEn,
      requesterEmployeeId: instance.requesterEmployeeId,
      status: instance.status,
      currentStageOrder: instance.currentStageOrder,
      submissionRound: instance.submissionRound,
      dueAtUtc: instance.dueAtUtc ? instance.dueAtUtc.toISOString() : null,
      isOverdue: Boolean(
        (instance.status === 'PENDING' || instance.status === 'IN_REVIEW') &&
        instance.dueAtUtc &&
        instance.dueAtUtc <= now,
      ),
      submittedAtUtc: instance.submittedAtUtc.toISOString(),
      completedAtUtc: instance.completedAtUtc ? instance.completedAtUtc.toISOString() : null,
      processingHours,
      allowSelfApproval: instance.definition.allowSelfApproval,
      isLegallyBindingESignature: instance.isLegallyBindingESignature,
      currentTasks: mappedTasks,
      canCallerAct: mappedTasks.some((t) => t.canActAsCaller),
      canCallerResubmit:
        instance.status === WorkflowInstanceStatus.RETURNED &&
        (isRequester || auth.roleCodes.includes('SUPER_ADMIN')),
      canCallerCancel:
        (instance.status === WorkflowInstanceStatus.PENDING ||
          instance.status === WorkflowInstanceStatus.IN_REVIEW ||
          instance.status === WorkflowInstanceStatus.RETURNED) &&
        (isRequester || auth.roleCodes.includes('SUPER_ADMIN')),
      attachments: [],
    };
  }

  async findActiveDelegationsForDelegate(
    db: PrismaService | Prisma.TransactionClient,
    delegateUserId: string,
    requestType?: ApprovalRequestType,
    departmentId?: string | null,
    now: Date = new Date(),
  ) {
    return db.delegation.findMany({
      where: {
        delegateUserId,
        isActive: true,
        revokedAtUtc: null,
        validFromUtc: { lte: now },
        validToUtc: { gte: now },
        ...(requestType ? { OR: [{ requestType: null }, { requestType }] } : {}),
        ...(departmentId ? { AND: [{ OR: [{ departmentId: null }, { departmentId }] }] } : {}),
      },
      include: {
        delegator: {
          select: {
            id: true,
            displayNameLo: true,
            displayNameEn: true,
            userRoles: { select: { roleId: true, departmentScopeId: true } },
          },
        },
      },
    });
  }

  private async activateNextApplicableStageInTx(
    db: PrismaService | Prisma.TransactionClient,
    params: {
      instanceId: string;
      workflowVersionId: string;
      submissionRound: number;
      startFromStageOrder: number;
      departmentId: string | null;
      requesterUserId: string;
      requesterEmployeeId: string | null;
      contextJson: unknown;
      correlationId: string;
      actorUserId: string;
    },
    now: Date,
  ): Promise<{
    completedAll: boolean;
    activeStageOrder: number;
    earliestDueAtUtc: Date | null;
    notifyUserIds: string[];
  }> {
    const allSteps = await db.workflowStep.findMany({
      where: { workflowVersionId: params.workflowVersionId },
      orderBy: [{ stageOrder: 'asc' }, { stepOrder: 'asc' }],
    });

    const stageNumbers = Array.from(
      new Set(
        allSteps.filter((s) => s.stageOrder >= params.startFromStageOrder).map((s) => s.stageOrder),
      ),
    ).sort((a, b) => a - b);

    for (const stageOrder of stageNumbers) {
      const stageSteps = allSteps.filter((s) => s.stageOrder === stageOrder);
      const matchedSteps = [];

      for (const step of stageSteps) {
        if (evaluateWorkflowCondition(step.conditionJson, params.contextJson)) {
          matchedSteps.push(step);
        } else {
          await db.approvalAction.create({
            data: {
              instanceId: params.instanceId,
              workflowStepId: step.id,
              submissionRound: params.submissionRound,
              stageOrder: step.stageOrder,
              stepNameLo: step.nameLo,
              stepNameEn: step.nameEn,
              actionType: ApprovalActionType.SKIPPED,
              actorUserId: params.actorUserId,
              comment: 'Step condition evaluated to false.',
              correlationId: params.correlationId,
              actedAtUtc: now,
            },
          });
        }
      }

      if (matchedSteps.length === 0) {
        continue;
      }

      const notifyUserIds = new Set<string>();
      let earliestDueAtUtc: Date | null = null;

      for (const step of matchedSteps) {
        const target = await this.resolveApproverTargetInTx(db, {
          approverType: step.approverType,
          approverRoleId: step.approverRoleId,
          approverUserId: step.approverUserId,
          stepDepartmentId: step.departmentId,
          instanceDepartmentId: params.departmentId,
          requesterEmployeeId: params.requesterEmployeeId,
          requesterUserId: params.requesterUserId,
        });

        const dueAtUtc = new Date(now.getTime() + step.slaHours * 3_600_000);
        if (!earliestDueAtUtc || dueAtUtc < earliestDueAtUtc) {
          earliestDueAtUtc = dueAtUtc;
        }

        await db.workflowInstanceTask.create({
          data: {
            instanceId: params.instanceId,
            workflowStepId: step.id,
            submissionRound: params.submissionRound,
            stageOrder: step.stageOrder,
            stepOrder: step.stepOrder,
            executionMode: step.executionMode,
            stepNameLo: step.nameLo,
            stepNameEn: step.nameEn,
            assignedApproverUserId: target.assignedApproverUserId,
            assignedRoleId: target.assignedRoleId,
            assignedDepartmentId: target.assignedDepartmentId,
            status: WorkflowTaskStatus.PENDING,
            dueAtUtc,
          },
        });

        for (const uid of target.notifyUserIds) {
          if (uid !== params.requesterUserId) notifyUserIds.add(uid);
        }
      }

      return {
        completedAll: false,
        activeStageOrder: stageOrder,
        earliestDueAtUtc,
        notifyUserIds: Array.from(notifyUserIds),
      };
    }

    return {
      completedAll: true,
      activeStageOrder: stageNumbers[stageNumbers.length - 1] ?? params.startFromStageOrder,
      earliestDueAtUtc: null,
      notifyUserIds: [],
    };
  }

  private async resolveApproverTargetInTx(
    db: PrismaService | Prisma.TransactionClient,
    params: {
      approverType: WorkflowApproverType;
      approverRoleId: string | null;
      approverUserId: string | null;
      stepDepartmentId: string | null;
      instanceDepartmentId: string | null;
      requesterEmployeeId: string | null;
      requesterUserId: string;
    },
  ): Promise<{
    assignedApproverUserId: string | null;
    assignedRoleId: string | null;
    assignedDepartmentId: string | null;
    notifyUserIds: string[];
  }> {
    const targetDeptId = params.stepDepartmentId ?? params.instanceDepartmentId;

    if (params.approverType === WorkflowApproverType.NAMED_USER && params.approverUserId) {
      return {
        assignedApproverUserId: params.approverUserId,
        assignedRoleId: null,
        assignedDepartmentId: targetDeptId,
        notifyUserIds: [params.approverUserId],
      };
    }

    if (params.approverType === WorkflowApproverType.DIRECT_MANAGER && params.requesterEmployeeId) {
      const emp = await db.employee.findUnique({
        where: { id: params.requesterEmployeeId },
        include: {
          manager: { include: { user: { select: { id: true, isActive: true } } } },
        },
      });
      if (emp?.manager?.user?.isActive && emp.manager.user.id !== params.requesterUserId) {
        return {
          assignedApproverUserId: emp.manager.user.id,
          assignedRoleId: null,
          assignedDepartmentId: targetDeptId,
          notifyUserIds: [emp.manager.user.id],
        };
      }
      // Fall through cleanly to DEPARTMENT_HEAD if direct manager is not configured or has no active login
    }

    if (
      params.approverType === WorkflowApproverType.DEPARTMENT_HEAD ||
      params.approverType === WorkflowApproverType.DIRECT_MANAGER
    ) {
      if (targetDeptId) {
        const dept = await db.department.findUnique({
          where: { id: targetDeptId },
          include: {
            headEmployee: { include: { user: { select: { id: true, isActive: true } } } },
          },
        });
        if (
          dept?.headEmployee?.user?.isActive &&
          dept.headEmployee.user.id !== params.requesterUserId
        ) {
          return {
            assignedApproverUserId: dept.headEmployee.user.id,
            assignedRoleId: null,
            assignedDepartmentId: targetDeptId,
            notifyUserIds: [dept.headEmployee.user.id],
          };
        }

        const deptHeadRole = await db.role.findUnique({ where: { code: 'DEPT_HEAD' } });
        if (deptHeadRole) {
          const scopedHeads = await db.userRole.findMany({
            where: {
              roleId: deptHeadRole.id,
              departmentScopeId: targetDeptId,
              user: { isActive: true, deletedAt: null },
            },
            select: { userId: true },
          });
          const eligibleHeads = scopedHeads.filter((u) => u.userId !== params.requesterUserId);
          if (eligibleHeads.length > 0) {
            return {
              assignedApproverUserId: eligibleHeads[0]?.userId ?? null,
              assignedRoleId: deptHeadRole.id,
              assignedDepartmentId: targetDeptId,
              notifyUserIds: eligibleHeads.map((u) => u.userId),
            };
          }
        }
      }

      // Fallback when requester IS the department head or department has no head assigned -> route to HR_MANAGER
      const fallbackRole = await db.role.findFirst({
        where: { code: { in: ['HR_MANAGER', 'EXECUTIVE', 'SUPER_ADMIN'] } },
        orderBy: { code: 'asc' },
      });
      if (fallbackRole) {
        const holders = await db.userRole.findMany({
          where: { roleId: fallbackRole.id, user: { isActive: true, deletedAt: null } },
          select: { userId: true },
        });
        return {
          assignedApproverUserId: null,
          assignedRoleId: fallbackRole.id,
          assignedDepartmentId: null,
          notifyUserIds: holders.map((h) => h.userId),
        };
      }
    }

    if (
      (params.approverType === WorkflowApproverType.ROLE ||
        params.approverType === WorkflowApproverType.REQUESTER_DEPARTMENT_ROLE) &&
      params.approverRoleId
    ) {
      const assignedDepartmentId =
        params.approverType === WorkflowApproverType.REQUESTER_DEPARTMENT_ROLE
          ? targetDeptId
          : params.stepDepartmentId;
      const roleHolders = await db.userRole.findMany({
        where: {
          roleId: params.approverRoleId,
          user: { isActive: true, deletedAt: null },
          ...(assignedDepartmentId
            ? { OR: [{ departmentScopeId: null }, { departmentScopeId: assignedDepartmentId }] }
            : {}),
        },
        select: { userId: true },
      });
      return {
        assignedApproverUserId: null,
        assignedRoleId: params.approverRoleId,
        assignedDepartmentId: assignedDepartmentId ?? null,
        notifyUserIds: roleHolders.map((h) => h.userId),
      };
    }

    return {
      assignedApproverUserId: null,
      assignedRoleId: params.approverRoleId,
      assignedDepartmentId: targetDeptId,
      notifyUserIds: [],
    };
  }

  private async evaluateCallerTaskEligibility(
    db: PrismaService | Prisma.TransactionClient,
    auth: AuthContext,
    task: {
      workflowStepId: string;
      assignedApproverUserId: string | null;
      assignedRoleId: string | null;
      assignedDepartmentId: string | null;
      escalatedToUserId: string | null;
    },
    activeDelegationsForCaller: Awaited<
      ReturnType<ApprovalEngineService['findActiveDelegationsForDelegate']>
    >,
    allowScopedAdminFallback: boolean,
  ): Promise<{ eligible: boolean; delegation: { id: string; delegatorUserId: string } | null }> {
    // 1. Direct assigned approver or escalation recipient
    if (task.assignedApproverUserId === auth.userId || task.escalatedToUserId === auth.userId) {
      return { eligible: true, delegation: null };
    }

    // 2. Role-based assignment (matching optional department restriction)
    if (task.assignedRoleId) {
      const callerRoles = await db.userRole.findMany({
        where: { userId: auth.userId, roleId: task.assignedRoleId },
      });
      const roleMatchesDept = callerRoles.some(
        (ur) =>
          !task.assignedDepartmentId ||
          !ur.departmentScopeId ||
          ur.departmentScopeId === task.assignedDepartmentId,
      );
      if (roleMatchesDept) {
        return { eligible: true, delegation: null };
      }
    }

    // 3. Time-limited delegation check (only if workflowStep.allowDelegation is true)
    const step = await db.workflowStep.findUnique({
      where: { id: task.workflowStepId },
      select: { allowDelegation: true },
    });
    if (step?.allowDelegation !== false) {
      for (const del of activeDelegationsForCaller) {
        if (task.assignedApproverUserId && del.delegatorUserId === task.assignedApproverUserId) {
          return {
            eligible: true,
            delegation: { id: del.id, delegatorUserId: del.delegatorUserId },
          };
        }
        if (
          task.assignedRoleId &&
          del.delegator.userRoles.some(
            (ur) =>
              ur.roleId === task.assignedRoleId &&
              (!task.assignedDepartmentId ||
                !ur.departmentScopeId ||
                ur.departmentScopeId === task.assignedDepartmentId),
          )
        ) {
          return {
            eligible: true,
            delegation: { id: del.id, delegatorUserId: del.delegatorUserId },
          };
        }
      }
    }

    // 4. Domain controller pre-authorized fallback (caller already passed domain RBAC + ScopeAuthorization)
    if (allowScopedAdminFallback) {
      return { eligible: true, delegation: null };
    }

    return { eligible: false, delegation: null };
  }

  private async canCallerViewInstance(
    auth: AuthContext,
    instance: {
      requesterUserId: string;
      requesterEmployeeId: string | null;
      departmentId: string | null;
      tasks: Array<{
        workflowStepId: string;
        assignedApproverUserId: string | null;
        assignedRoleId: string | null;
        assignedDepartmentId: string | null;
        escalatedToUserId: string | null;
      }>;
      actions: Array<{ actorUserId: string | null; delegatedFromUserId: string | null }>;
    },
    activeDelegationsForCaller: Awaited<
      ReturnType<ApprovalEngineService['findActiveDelegationsForDelegate']>
    >,
  ): Promise<boolean> {
    const viewGrant = auth.permissionMap.get('approvals:workflow:view');
    if (viewGrant?.dataScope === 'GLOBAL') return true;
    if (
      viewGrant?.dataScope === 'DEPARTMENT' &&
      instance.departmentId &&
      viewGrant.departmentScopeIds.includes(instance.departmentId)
    ) {
      return true;
    }

    if (
      instance.requesterUserId === auth.userId ||
      (auth.employeeId && instance.requesterEmployeeId === auth.employeeId)
    ) {
      return true;
    }

    if (
      instance.actions.some(
        (a) => a.actorUserId === auth.userId || a.delegatedFromUserId === auth.userId,
      )
    ) {
      return true;
    }

    for (const task of instance.tasks) {
      const m = await this.evaluateCallerTaskEligibility(
        this.prisma,
        auth,
        task,
        activeDelegationsForCaller,
        false,
      );
      if (m.eligible) return true;
    }

    // Allow attendance / doc scoped viewers if caller holds M03/M05 department/global view permission on subject
    if (
      auth.permissionMap.get('attendance:record:view')?.dataScope === 'GLOBAL' ||
      (instance.departmentId &&
        auth.permissionMap
          .get('attendance:record:view')
          ?.departmentScopeIds.includes(instance.departmentId))
    ) {
      return true;
    }

    return false;
  }

  private async assertActiveAttachments(
    db: PrismaService | Prisma.TransactionClient,
    fileIds: string[],
  ): Promise<string[]> {
    if (fileIds.length === 0) return [];
    const unique = Array.from(new Set(fileIds));
    const found = await db.fileObject.findMany({
      where: { id: { in: unique }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (found.length !== unique.length) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'All attachment fileObjectIds must exist and have ACTIVE status.',
      });
    }
    return unique;
  }

  private async notifyUsers(
    userIds: string[],
    payload: {
      moduleCode: ModuleCode;
      titleLo: string;
      titleEn: string;
      messageLo: string;
      messageEn: string;
      severity?: SecuritySeverity;
      linkRoute?: string | null;
    },
  ): Promise<void> {
    const unique = Array.from(new Set(userIds)).filter(Boolean);
    for (const userId of unique) {
      try {
        await this.notifications.createForUser({ userId, ...payload });
      } catch (err) {
        this.logger.warn({ err, userId }, 'Failed to emit approval notification');
      }
    }
  }
}

import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApprovalRequestType,
  DocumentAccessType,
  DocumentConfidentiality,
  DocumentDirection,
  DocumentRoutingDirective,
  DocumentStatus,
  MalwareScanStatus,
  Prisma,
  SecuritySeverity,
  WorkflowTaskStatus,
} from '@moffice/database';
import type {
  DocumentCategoryDto,
  DocumentDetailDto,
  DocumentQrTokenIssueDto,
  DocumentQrVerifyResultDto,
  DocumentRegistryDto,
} from '@moffice/types';
import {
  acknowledgeDocumentSchema,
  addDocumentAttachmentSchema,
  addDocumentVersionSchema,
  archiveDocumentSchema,
  createDocumentCategorySchema,
  createDocumentQrTokenSchema,
  createDocumentSchema,
  routeDocumentSchema,
  updateDocumentSchema,
  upsertDocumentRegistrySchema,
  verifyDocumentQrTokenSchema,
} from '@moffice/validation';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import { DocumentNumberingService } from './document-numbering.service';
import {
  MALWARE_SCANNER_PORT,
  type MalwareScanResult,
  type MalwareScannerPort,
} from './interfaces/malware-scanner.port';

@Injectable()
export class DocumentsService implements OnModuleInit {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
    @Inject(DocumentNumberingService) private readonly numbering: DocumentNumberingService,
    @Inject(MALWARE_SCANNER_PORT) private readonly malwareScanner: MalwareScannerPort,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('Document', {
      onOutcomeInTx: async (ctx) => {
        const doc = await ctx.tx.document.findUnique({ where: { id: ctx.subjectId } });
        if (!doc) return;

        let nextStatus: DocumentStatus = doc.status;
        const now = new Date();
        let approvedAtUtc = doc.approvedAtUtc;

        if (ctx.status === 'APPROVED') {
          nextStatus = DocumentStatus.APPROVED;
          approvedAtUtc = approvedAtUtc ?? now;
        } else if (ctx.status === 'REJECTED') {
          nextStatus = DocumentStatus.REJECTED;
        } else if (ctx.status === 'RETURNED') {
          nextStatus = DocumentStatus.RETURNED;
        } else if (ctx.status === 'IN_REVIEW') {
          nextStatus = DocumentStatus.REVIEWING;
        } else if (ctx.status === 'PENDING') {
          nextStatus = DocumentStatus.SUBMITTED;
        } else if (ctx.status === 'CANCELLED') {
          nextStatus = DocumentStatus.DRAFT;
        }

        await ctx.tx.document.update({
          where: { id: doc.id },
          data: { status: nextStatus, approvedAtUtc },
        });
        await ctx.tx.auditLog.create({
          data: {
            actorUserId: ctx.actorUserId,
            moduleCode: 'M05',
            action: ctx.status,
            entityType: 'Document',
            entityId: doc.id,
            correlationId: ctx.correlationId,
            metadataJson: {
              registryNumber: doc.registryNumber,
              workflowInstanceId: ctx.instanceId,
              nextStatus,
            },
          },
        });
      },
      onAfterCommit: async (ctx) => {
        const doc = await this.prisma.document.findUnique({
          where: { id: ctx.subjectId },
          select: { ownerDepartmentId: true, status: true },
        });
        if (!doc) return;
        this.sseService.emit({
          module: 'M05',
          event: `documents.status.${doc.status.toLowerCase()}`,
          departmentId: doc.ownerDepartmentId,
        });
      },
    });
  }

  async createCategory(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentCategoryDto> {
    const dto = createDocumentCategorySchema.parse(rawBody);
    const saved = await this.prisma.documentCategory.create({
      data: {
        code: dto.code,
        nameLo: dto.nameLo,
        nameEn: dto.nameEn,
        defaultConfidentiality: dto.defaultConfidentiality as DocumentConfidentiality,
        retentionYears: dto.retentionYears,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        moduleCode: 'M05',
        action: 'CREATE',
        entityType: 'DocumentCategory',
        entityId: saved.id,
        correlationId,
        metadataJson: { code: saved.code },
      },
    });
    return saved;
  }

  async upsertRegistry(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentRegistryDto> {
    const dto = upsertDocumentRegistrySchema.parse(rawBody);
    const saved = await this.prisma.documentRegistry.upsert({
      where: { code: dto.code },
      update: {
        direction: dto.direction as DocumentDirection,
        nameLo: dto.nameLo,
        nameEn: dto.nameEn,
        prefixPattern: dto.prefixPattern,
        fiscalYear: dto.fiscalYear,
        padLength: dto.padLength,
        ...(dto.nextSeq !== undefined ? { nextSeq: dto.nextSeq } : {}),
        departmentId: dto.departmentId ?? null,
        isActive: dto.isActive,
      },
      create: {
        code: dto.code,
        direction: dto.direction as DocumentDirection,
        nameLo: dto.nameLo,
        nameEn: dto.nameEn,
        prefixPattern: dto.prefixPattern,
        fiscalYear: dto.fiscalYear,
        padLength: dto.padLength,
        nextSeq: dto.nextSeq ?? 1,
        departmentId: dto.departmentId ?? null,
        isActive: dto.isActive,
      },
      include: { department: { select: { code: true } } },
    });
    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        moduleCode: 'M05',
        action: 'UPDATE',
        entityType: 'DocumentRegistry',
        entityId: saved.id,
        correlationId,
        metadataJson: { code: saved.code, prefixPattern: saved.prefixPattern },
      },
    });
    return {
      id: saved.id,
      code: saved.code,
      direction: saved.direction,
      nameLo: saved.nameLo,
      nameEn: saved.nameEn,
      prefixPattern: saved.prefixPattern,
      fiscalYear: saved.fiscalYear,
      padLength: saved.padLength,
      nextSeq: saved.nextSeq,
      departmentId: saved.departmentId,
      departmentCode: saved.department?.code ?? null,
      isActive: saved.isActive,
    };
  }

  async createDocument(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = createDocumentSchema.parse(rawBody);
    const ownerDepartmentId = dto.ownerDepartmentId ?? auth.departmentId;
    if (!ownerDepartmentId) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'ownerDepartmentId is required.',
      });
    }

    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'documents:record:create',
      ownerDepartmentId,
    );

    const [dept, category] = await Promise.all([
      this.prisma.department.findFirst({ where: { id: ownerDepartmentId, deletedAt: null } }),
      this.prisma.documentCategory.findFirst({ where: { id: dto.categoryId, isActive: true } }),
    ]);
    if (!dept) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Department not found.' });
    }
    if (!category) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Document category not found.',
      });
    }

    // Malware-scan uploaded primary file and supplemental attachments BEFORE creating document
    let primaryScan: { fileId: string; scan: MalwareScanResult } | null = null;
    if (dto.primaryFileObjectId) {
      primaryScan = {
        fileId: dto.primaryFileObjectId,
        scan: await this.scanUploadedFileOrThrow(auth, dto.primaryFileObjectId, correlationId),
      };
    }

    const attachmentScans: Array<{
      fileId: string;
      originalName: string;
      scan: MalwareScanResult;
    }> = [];
    for (const attId of dto.attachmentFileIds ?? []) {
      const f = await this.prisma.fileObject.findFirst({
        where: { id: attId, status: 'ACTIVE' },
      });
      if (!f) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Attachment file ${attId} must exist and be ACTIVE.`,
        });
      }
      const scan = await this.scanUploadedFileOrThrow(auth, attId, correlationId);
      attachmentScans.push({ fileId: attId, originalName: f.originalName, scan });
    }

    const docDate = new Date(`${dto.documentDate}T00:00:00.000Z`);

    const created = await this.prisma.$transaction(async (tx) => {
      const allocated = await this.numbering.allocateNextNumberInTx(tx, {
        direction: dto.direction as DocumentDirection,
        documentDate: docDate,
        departmentId: dept.id,
        departmentCode: dept.code,
        preferredRegistryId: dto.registryId ?? null,
      });

      const doc = await tx.document.create({
        data: {
          registryNumber: allocated.registryNumber,
          registryId: allocated.registryId,
          direction: dto.direction as DocumentDirection,
          categoryId: category.id,
          confidentiality: dto.confidentiality as DocumentConfidentiality,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          summaryLo: dto.summaryLo ?? null,
          summaryEn: dto.summaryEn ?? null,
          externalRefNumber: dto.externalRefNumber ?? null,
          externalParty: dto.externalParty ?? null,
          documentDate: docDate,
          dueAtUtc: dto.dueAtUtc ? new Date(dto.dueAtUtc) : null,
          ownerDepartmentId: dept.id,
          createdByUserId: auth.userId,
          createdByEmployeeId: auth.employeeId ?? null,
          currentVersionNo: primaryScan ? 1 : 0,
          status: DocumentStatus.DRAFT,
          malwareScanStatus: primaryScan ? MalwareScanStatus.CLEAN : MalwareScanStatus.PENDING,
          metadataKeywords: dto.metadataKeywords ?? null,
        },
      });

      if (primaryScan) {
        await tx.documentVersion.create({
          data: {
            documentId: doc.id,
            versionNo: 1,
            fileObjectId: primaryScan.fileId,
            changeNote: dto.changeNote ?? 'Initial uploaded version',
            malwareScanStatus: MalwareScanStatus.CLEAN,
            malwareScannerEngine: primaryScan.scan.engine,
            malwareScanDetail: primaryScan.scan.detail,
            malwareScanAtUtc: new Date(primaryScan.scan.scannedAtUtc),
            createdByUserId: auth.userId,
          },
        });
      }

      for (const att of attachmentScans) {
        await tx.documentAttachment.create({
          data: {
            documentId: doc.id,
            fileObjectId: att.fileId,
            label: att.originalName,
            malwareScanStatus: MalwareScanStatus.CLEAN,
            uploadedByUserId: auth.userId,
          },
        });
      }

      let notifyUserIds: string[] = [];
      if (dto.submitForApproval) {
        const wf = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.DOCUMENT_APPROVAL,
          subjectType: 'Document',
          subjectId: doc.id,
          subjectCode: doc.registryNumber,
          titleLo: `${doc.registryNumber} · ${doc.titleLo}`,
          titleEn: `${doc.registryNumber} · ${doc.titleEn}`,
          summaryLo: doc.summaryLo,
          summaryEn: doc.summaryEn,
          departmentId: doc.ownerDepartmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: auth.employeeId,
          contextJson: {
            direction: doc.direction,
            confidentiality: doc.confidentiality,
            categoryCode: category.code,
            departmentId: doc.ownerDepartmentId,
          },
          attachmentFileIds: primaryScan ? [primaryScan.fileId] : [],
          correlationId,
        });
        notifyUserIds = wf.notifyUserIds;
        await tx.document.update({
          where: { id: doc.id },
          data: {
            workflowInstanceId: wf.instance.id,
            status:
              wf.instance.status === 'APPROVED'
                ? DocumentStatus.APPROVED
                : DocumentStatus.SUBMITTED,
            submittedAtUtc: new Date(),
            ...(wf.instance.status === 'APPROVED' ? { approvedAtUtc: new Date() } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'CREATE',
          entityType: 'Document',
          entityId: doc.id,
          correlationId,
          metadataJson: {
            registryNumber: doc.registryNumber,
            direction: doc.direction,
            confidentiality: doc.confidentiality,
            submitForApproval: dto.submitForApproval,
          },
        },
      });

      return { doc, notifyUserIds };
    });

    for (const uid of created.notifyUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M05',
          titleLo: `ມີເອກະສານໃໝ່ລໍຖ້າອະນຸມັດ: ${created.doc.registryNumber}`,
          titleEn: `Document Pending Approval: ${created.doc.registryNumber}`,
          messageLo: created.doc.titleLo,
          messageEn: created.doc.titleEn,
          linkRoute: '/approvals',
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M05',
      event: 'documents.created',
      departmentId: dept.id,
    });

    return this.getDocumentDetail(auth, created.doc.id, undefined, correlationId);
  }

  async updateDocument(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = updateDocumentSchema.parse(rawBody);
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:update', 'EDIT');
    if (doc.status === DocumentStatus.ARCHIVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Archived documents cannot be edited.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.document.update({
        where: { id: doc.id },
        data: {
          ...(dto.titleLo !== undefined ? { titleLo: dto.titleLo } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.summaryLo !== undefined ? { summaryLo: dto.summaryLo } : {}),
          ...(dto.summaryEn !== undefined ? { summaryEn: dto.summaryEn } : {}),
          ...(dto.confidentiality !== undefined
            ? { confidentiality: dto.confidentiality as DocumentConfidentiality }
            : {}),
          ...(dto.externalRefNumber !== undefined
            ? { externalRefNumber: dto.externalRefNumber }
            : {}),
          ...(dto.externalParty !== undefined ? { externalParty: dto.externalParty } : {}),
          ...(dto.dueAtUtc !== undefined
            ? { dueAtUtc: dto.dueAtUtc ? new Date(dto.dueAtUtc) : null }
            : {}),
          ...(dto.metadataKeywords !== undefined ? { metadataKeywords: dto.metadataKeywords } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'UPDATE',
          entityType: 'Document',
          entityId: doc.id,
          correlationId,
          metadataJson: { registryNumber: doc.registryNumber },
        },
      });
    });

    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async addVersion(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = addDocumentVersionSchema.parse(rawBody);
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:update', 'EDIT');
    if (doc.status === DocumentStatus.ARCHIVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Cannot add versions to an archived document.',
      });
    }

    const scan = await this.scanUploadedFileOrThrow(auth, dto.fileObjectId, correlationId);

    await this.prisma.$transaction(async (tx) => {
      const nextVersion = doc.currentVersionNo + 1;
      await tx.documentVersion.create({
        data: {
          documentId: doc.id,
          versionNo: nextVersion,
          fileObjectId: dto.fileObjectId,
          changeNote: dto.changeNote,
          malwareScanStatus: MalwareScanStatus.CLEAN,
          malwareScannerEngine: scan.engine,
          malwareScanDetail: scan.detail,
          malwareScanAtUtc: new Date(scan.scannedAtUtc),
          createdByUserId: auth.userId,
        },
      });
      await tx.document.update({
        where: { id: doc.id },
        data: {
          currentVersionNo: nextVersion,
          malwareScanStatus: MalwareScanStatus.CLEAN,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'UPDATE',
          entityType: 'DocumentVersion',
          entityId: doc.id,
          correlationId,
          metadataJson: { registryNumber: doc.registryNumber, versionNo: nextVersion },
        },
      });
    });

    this.sseService.emit({
      module: 'M05',
      event: 'documents.version.added',
      departmentId: doc.ownerDepartmentId,
    });
    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async addAttachment(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = addDocumentAttachmentSchema.parse(rawBody);
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:update', 'EDIT');
    if (doc.status === DocumentStatus.ARCHIVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Cannot attach files to an archived document.',
      });
    }
    await this.scanUploadedFileOrThrow(auth, dto.fileObjectId, correlationId);

    await this.prisma.documentAttachment.create({
      data: {
        documentId: doc.id,
        fileObjectId: dto.fileObjectId,
        label: dto.label,
        malwareScanStatus: MalwareScanStatus.CLEAN,
        uploadedByUserId: auth.userId,
      },
    });
    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async submitForApproval(
    auth: AuthContext,
    documentId: string,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:create', 'EDIT');
    if (doc.status !== DocumentStatus.DRAFT && doc.status !== DocumentStatus.RETURNED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: `Only DRAFT or RETURNED documents may be submitted for approval (current status ${doc.status}).`,
      });
    }
    if (doc.malwareScanStatus === MalwareScanStatus.INFECTED) {
      throw new UnprocessableEntityException({
        code: 'MALWARE_DETECTED',
        message: 'Document contains blocked/infected file payload and cannot be submitted.',
      });
    }

    if (doc.status === DocumentStatus.RETURNED && doc.workflowInstanceId) {
      const latestVersion = await this.prisma.documentVersion.findFirst({
        where: { documentId: doc.id },
        orderBy: { versionNo: 'desc' },
      });
      await this.approvalEngine.resubmitInstance(
        auth,
        doc.workflowInstanceId,
        {
          titleLo: `${doc.registryNumber} · ${doc.titleLo}`,
          titleEn: `${doc.registryNumber} · ${doc.titleEn}`,
          summaryLo: doc.summaryLo,
          summaryEn: doc.summaryEn,
          contextJson: {
            direction: doc.direction,
            confidentiality: doc.confidentiality,
            categoryCode: doc.category.code,
            departmentId: doc.ownerDepartmentId,
          },
          ...(latestVersion ? { attachmentFileIds: [latestVersion.fileObjectId] } : {}),
        },
        correlationId,
      );
      await this.prisma.document.update({
        where: { id: doc.id },
        data: { status: DocumentStatus.SUBMITTED, submittedAtUtc: new Date() },
      });
      return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
    }

    const latestVersion = await this.prisma.documentVersion.findFirst({
      where: { documentId: doc.id },
      orderBy: { versionNo: 'desc' },
    });

    const wfRes = await this.prisma.$transaction(async (tx) => {
      const wf = await this.approvalEngine.startWorkflowInTx(tx, {
        requestType: ApprovalRequestType.DOCUMENT_APPROVAL,
        subjectType: 'Document',
        subjectId: doc.id,
        subjectCode: doc.registryNumber,
        titleLo: `${doc.registryNumber} · ${doc.titleLo}`,
        titleEn: `${doc.registryNumber} · ${doc.titleEn}`,
        summaryLo: doc.summaryLo,
        summaryEn: doc.summaryEn,
        departmentId: doc.ownerDepartmentId,
        requesterUserId: doc.createdByUserId,
        requesterEmployeeId: doc.createdByEmployeeId,
        contextJson: {
          direction: doc.direction,
          confidentiality: doc.confidentiality,
          categoryCode: doc.category.code,
          departmentId: doc.ownerDepartmentId,
        },
        attachmentFileIds: latestVersion ? [latestVersion.fileObjectId] : [],
        correlationId,
      });

      await tx.document.update({
        where: { id: doc.id },
        data: {
          workflowInstanceId: wf.instance.id,
          status:
            wf.instance.status === 'APPROVED' ? DocumentStatus.APPROVED : DocumentStatus.SUBMITTED,
          submittedAtUtc: new Date(),
          ...(wf.instance.status === 'APPROVED' ? { approvedAtUtc: new Date() } : {}),
        },
      });
      return wf;
    });

    for (const uid of wfRes.notifyUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M05',
          titleLo: `ມີເອກະສານໃໝ່ລໍຖ້າອະນຸມັດ: ${doc.registryNumber}`,
          titleEn: `Document Pending Approval: ${doc.registryNumber}`,
          messageLo: doc.titleLo,
          messageEn: doc.titleEn,
          linkRoute: '/approvals',
        })
        .catch(() => undefined);
    }

    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async routeDocument(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = routeDocumentSchema.parse(rawBody);
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:update', 'EDIT');
    if (doc.status === DocumentStatus.ARCHIVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Archived documents cannot be routed.',
      });
    }

    const notifyUserIds = await this.prisma.$transaction(async (tx) => {
      const maxStep = await tx.documentRouting.aggregate({
        where: { documentId: doc.id },
        _max: { stepNo: true },
      });
      let stepCounter = (maxStep._max.stepNo ?? 0) + 1;
      const notifyIds = new Set<string>();
      const dueDate = dto.dueAtUtc ? new Date(dto.dueAtUtc) : null;

      for (const toDeptId of dto.toDepartmentIds) {
        const routing = await tx.documentRouting.create({
          data: {
            documentId: doc.id,
            stepNo: stepCounter++,
            fromUserId: auth.userId,
            fromDepartmentId: auth.departmentId ?? doc.ownerDepartmentId,
            toDepartmentId: toDeptId,
            directive: dto.directive as DocumentRoutingDirective,
            note: dto.note ?? null,
            dueAtUtc: dueDate,
          },
        });
        await tx.documentRecipient.create({
          data: {
            documentId: doc.id,
            routingId: routing.id,
            recipientDepartmentId: toDeptId,
          },
        });
        const deptHead = await tx.department.findUnique({
          where: { id: toDeptId },
          include: { headEmployee: { include: { user: { select: { id: true } } } } },
        });
        if (deptHead?.headEmployee?.user?.id) {
          notifyIds.add(deptHead.headEmployee.user.id);
        }
      }

      for (const toEmpId of dto.toEmployeeIds) {
        const emp = await tx.employee.findUnique({
          where: { id: toEmpId },
          include: { user: { select: { id: true } } },
        });
        if (!emp) continue;
        const routing = await tx.documentRouting.create({
          data: {
            documentId: doc.id,
            stepNo: stepCounter++,
            fromUserId: auth.userId,
            fromDepartmentId: auth.departmentId ?? doc.ownerDepartmentId,
            toEmployeeId: emp.id,
            directive: dto.directive as DocumentRoutingDirective,
            note: dto.note ?? null,
            dueAtUtc: dueDate,
          },
        });
        await tx.documentRecipient.create({
          data: {
            documentId: doc.id,
            routingId: routing.id,
            recipientDepartmentId: emp.departmentId,
            recipientEmployeeId: emp.id,
            recipientUserId: emp.user?.id ?? null,
          },
        });
        if (emp.user?.id) notifyIds.add(emp.user.id);
      }

      await tx.documentAccessLog.create({
        data: {
          documentId: doc.id,
          userId: auth.userId,
          accessType: DocumentAccessType.ROUTED,
          granted: true,
          reason: `Routed (${dto.directive}) to ${dto.toDepartmentIds.length} depts / ${dto.toEmployeeIds.length} staff.`,
          correlationId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'ASSIGN',
          entityType: 'DocumentRouting',
          entityId: doc.id,
          correlationId,
          metadataJson: {
            registryNumber: doc.registryNumber,
            toDepartmentIds: dto.toDepartmentIds,
            toEmployeeIds: dto.toEmployeeIds,
          },
        },
      });

      return Array.from(notifyIds);
    });

    for (const uid of notifyUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M05',
          titleLo: `ໄດ້ຮັບການສົ່ງຕໍ່ເອກະສານ: ${doc.registryNumber}`,
          titleEn: `Document Routed to You: ${doc.registryNumber}`,
          messageLo: doc.titleLo,
          messageEn: doc.titleEn,
          linkRoute: '/documents',
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M05',
      event: 'documents.routed',
      departmentId: doc.ownerDepartmentId,
    });
    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async markReadAndAcknowledge(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    ipAddress: string | undefined,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = acknowledgeDocumentSchema.parse(rawBody ?? {});
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const matchingConditions: Prisma.DocumentRecipientWhereInput[] = [
        { recipientUserId: auth.userId },
      ];
      if (auth.employeeId) matchingConditions.push({ recipientEmployeeId: auth.employeeId });
      if (auth.departmentId) matchingConditions.push({ recipientDepartmentId: auth.departmentId });

      await tx.documentRecipient.updateMany({
        where: {
          documentId: doc.id,
          OR: matchingConditions,
        },
        data: {
          isRead: true,
          readAtUtc: now,
          isAcknowledged: true,
          acknowledgedAtUtc: now,
          acknowledgmentNote: dto.note ?? null,
        },
      });

      await tx.documentAccessLog.create({
        data: {
          documentId: doc.id,
          userId: auth.userId,
          accessType: DocumentAccessType.ACKNOWLEDGED,
          granted: true,
          reason: dto.note ?? 'Recipient read & acknowledged document.',
          ipAddress: ipAddress ?? null,
          correlationId,
        },
      });
    });

    return this.getDocumentDetail(auth, doc.id, ipAddress, correlationId);
  }

  async dispatchDocument(
    auth: AuthContext,
    documentId: string,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const doc = await this.loadDocumentWithAcl(
      auth,
      documentId,
      'documents:record:approve',
      'MANAGE',
    );
    if (doc.status !== DocumentStatus.APPROVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Only APPROVED documents may be dispatched.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.document.update({
        where: { id: doc.id },
        data: {
          status: DocumentStatus.DISPATCHED,
          dispatchedAtUtc: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'UPDATE',
          entityType: 'Document',
          entityId: doc.id,
          correlationId,
          metadataJson: { registryNumber: doc.registryNumber, action: 'DISPATCHED' },
        },
      });
    });

    this.sseService.emit({
      module: 'M05',
      event: 'documents.dispatched',
      departmentId: doc.ownerDepartmentId,
    });
    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async archiveDocument(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const dto = archiveDocumentSchema.parse(rawBody ?? {});
    const doc = await this.loadDocumentWithAcl(
      auth,
      documentId,
      'documents:record:manage',
      'MANAGE',
    );
    if (doc.status === DocumentStatus.ARCHIVED) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Document is already archived.',
      });
    }

    const now = new Date();
    const retentionYears = dto.retentionYears ?? doc.category.retentionYears;
    const retentionUntil = new Date(
      Date.UTC(now.getUTCFullYear() + retentionYears, now.getUTCMonth(), now.getUTCDate()),
    );
    const archiveCode =
      dto.archiveCode?.trim() ||
      `ARC-${now.getUTCFullYear()}-${doc.registryNumber.replace(/[^A-Z0-9-]/gi, '')}`;

    await this.prisma.$transaction(async (tx) => {
      await tx.document.update({
        where: { id: doc.id },
        data: {
          status: DocumentStatus.ARCHIVED,
          archivedAtUtc: now,
          archiveCode,
          retentionUntil,
          physicalLocation: dto.physicalLocation ?? null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M05',
          action: 'UPDATE',
          entityType: 'Document',
          entityId: doc.id,
          correlationId,
          metadataJson: { registryNumber: doc.registryNumber, archiveCode, status: 'ARCHIVED' },
        },
      });
    });

    this.sseService.emit({
      module: 'M05',
      event: 'documents.archived',
      departmentId: doc.ownerDepartmentId,
    });
    return this.getDocumentDetail(auth, doc.id, undefined, correlationId);
  }

  async verifyReadableDocumentForLink(
    auth: AuthContext,
    documentId: string,
  ): Promise<{ id: string; registryNumber: string }> {
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');
    return { id: doc.id, registryNumber: doc.registryNumber };
  }

  async getDocumentDetail(
    auth: AuthContext,
    documentId: string,
    ipAddress: string | undefined,
    correlationId: string,
  ): Promise<DocumentDetailDto> {
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');

    await this.prisma.documentAccessLog.create({
      data: {
        documentId: doc.id,
        userId: auth.userId,
        accessType: DocumentAccessType.VIEW_METADATA,
        granted: true,
        ipAddress: ipAddress ?? null,
        correlationId,
      },
    });

    const full = await this.prisma.document.findUniqueOrThrow({
      where: { id: doc.id },
      include: {
        category: true,
        ownerDepartment: { select: { code: true, nameLo: true, nameEn: true } },
        createdByUser: { select: { displayNameLo: true, displayNameEn: true } },
        versions: {
          orderBy: { versionNo: 'desc' },
          include: {
            fileObject: true,
            createdByUser: { select: { displayNameLo: true, displayNameEn: true } },
          },
        },
        attachments: {
          orderBy: { createdAt: 'desc' },
          include: { fileObject: true },
        },
        routings: {
          orderBy: { stepNo: 'asc' },
          include: {
            fromUser: { select: { displayNameLo: true, displayNameEn: true } },
            fromDepartment: { select: { code: true } },
            toDepartment: { select: { code: true } },
            toEmployee: { select: { fullNameLo: true, fullNameEn: true } },
          },
        },
        recipients: {
          orderBy: { createdAt: 'asc' },
          include: {
            recipientDepartment: { select: { code: true, nameLo: true, nameEn: true } },
            recipientUser: { select: { displayNameLo: true, displayNameEn: true } },
            recipientEmployee: { select: { fullNameLo: true, fullNameEn: true } },
          },
        },
        accessLogs: {
          orderBy: { accessedAtUtc: 'desc' },
          take: 50,
          include: { user: { select: { displayNameLo: true, displayNameEn: true } } },
        },
      },
    });

    const now = new Date();
    const isCreator = full.createdByUserId === auth.userId;
    const isAdmin =
      auth.permissionMap.get('documents:record:manage')?.dataScope === 'GLOBAL' ||
      auth.roleCodes.includes('SUPER_ADMIN');
    const latestPrimary = full.versions[0];

    const completedAt = full.dispatchedAtUtc ?? full.approvedAtUtc;
    const processingHours =
      full.submittedAtUtc && completedAt
        ? Number(((completedAt.getTime() - full.submittedAtUtc.getTime()) / 3_600_000).toFixed(2))
        : null;

    return {
      id: full.id,
      registryNumber: full.registryNumber,
      direction: full.direction,
      categoryId: full.categoryId,
      categoryCode: full.category.code,
      categoryNameLo: full.category.nameLo,
      categoryNameEn: full.category.nameEn,
      confidentiality: full.confidentiality,
      titleLo: full.titleLo,
      titleEn: full.titleEn,
      summaryLo: full.summaryLo,
      summaryEn: full.summaryEn,
      externalRefNumber: full.externalRefNumber,
      externalParty: full.externalParty,
      documentDate: full.documentDate.toISOString().slice(0, 10),
      dueAtUtc: full.dueAtUtc ? full.dueAtUtc.toISOString() : null,
      isOverdue: Boolean(
        full.dueAtUtc &&
        full.dueAtUtc <= now &&
        full.status !== 'APPROVED' &&
        full.status !== 'DISPATCHED' &&
        full.status !== 'ARCHIVED' &&
        full.status !== 'REJECTED',
      ),
      ownerDepartmentId: full.ownerDepartmentId,
      ownerDepartmentCode: full.ownerDepartment.code,
      ownerDepartmentNameLo: full.ownerDepartment.nameLo,
      ownerDepartmentNameEn: full.ownerDepartment.nameEn,
      createdByUserId: full.createdByUserId,
      createdByNameLo: full.createdByUser.displayNameLo,
      createdByNameEn: full.createdByUser.displayNameEn,
      workflowInstanceId: full.workflowInstanceId,
      currentVersionNo: full.currentVersionNo,
      primaryMimeType: latestPrimary?.fileObject.mimeType ?? null,
      status: full.status,
      malwareScanStatus: full.malwareScanStatus,
      processingHours,
      recipientCount: full.recipients.length,
      acknowledgedCount: full.recipients.filter((r) => r.isAcknowledged).length,
      createdAtUtc: full.createdAt.toISOString(),
      archiveCode: full.archiveCode,
      retentionUntil: full.retentionUntil ? full.retentionUntil.toISOString().slice(0, 10) : null,
      physicalLocation: full.physicalLocation,
      metadataKeywords: full.metadataKeywords,
      submittedAtUtc: full.submittedAtUtc ? full.submittedAtUtc.toISOString() : null,
      approvedAtUtc: full.approvedAtUtc ? full.approvedAtUtc.toISOString() : null,
      dispatchedAtUtc: full.dispatchedAtUtc ? full.dispatchedAtUtc.toISOString() : null,
      archivedAtUtc: full.archivedAtUtc ? full.archivedAtUtc.toISOString() : null,
      versions: full.versions.map((v) => ({
        id: v.id,
        versionNo: v.versionNo,
        fileObjectId: v.fileObjectId,
        fileName: v.fileObject.originalName,
        mimeType: v.fileObject.mimeType,
        sizeBytes: v.fileObject.sizeBytes,
        sha256: v.fileObject.sha256,
        changeNote: v.changeNote,
        malwareScanStatus: v.malwareScanStatus,
        malwareScannerEngine: v.malwareScannerEngine,
        malwareScanDetail: v.malwareScanDetail,
        malwareScanAtUtc: v.malwareScanAtUtc ? v.malwareScanAtUtc.toISOString() : null,
        createdByNameLo: v.createdByUser.displayNameLo,
        createdByNameEn: v.createdByUser.displayNameEn,
        createdAtUtc: v.createdAt.toISOString(),
      })),
      attachments: full.attachments.map((a) => ({
        id: a.id,
        fileObjectId: a.fileObjectId,
        fileName: a.fileObject.originalName,
        mimeType: a.fileObject.mimeType,
        sizeBytes: a.fileObject.sizeBytes,
        label: a.label,
        malwareScanStatus: a.malwareScanStatus,
        createdAtUtc: a.createdAt.toISOString(),
      })),
      routings: full.routings.map((r) => ({
        id: r.id,
        stepNo: r.stepNo,
        fromUserNameLo: r.fromUser.displayNameLo,
        fromUserNameEn: r.fromUser.displayNameEn,
        fromDepartmentCode: r.fromDepartment?.code ?? null,
        toDepartmentCode: r.toDepartment?.code ?? null,
        toEmployeeNameLo: r.toEmployee?.fullNameLo ?? null,
        toEmployeeNameEn: r.toEmployee?.fullNameEn ?? null,
        directive: r.directive,
        note: r.note,
        dueAtUtc: r.dueAtUtc ? r.dueAtUtc.toISOString() : null,
        status: r.status,
        createdAtUtc: r.createdAt.toISOString(),
      })),
      recipients: full.recipients.map((rec) => ({
        id: rec.id,
        recipientDepartmentId: rec.recipientDepartmentId,
        recipientDepartmentCode: rec.recipientDepartment?.code ?? null,
        recipientDepartmentNameLo: rec.recipientDepartment?.nameLo ?? null,
        recipientDepartmentNameEn: rec.recipientDepartment?.nameEn ?? null,
        recipientUserId: rec.recipientUserId,
        recipientNameLo:
          rec.recipientUser?.displayNameLo ?? rec.recipientEmployee?.fullNameLo ?? null,
        recipientNameEn:
          rec.recipientUser?.displayNameEn ?? rec.recipientEmployee?.fullNameEn ?? null,
        isRead: rec.isRead,
        readAtUtc: rec.readAtUtc ? rec.readAtUtc.toISOString() : null,
        isAcknowledged: rec.isAcknowledged,
        acknowledgedAtUtc: rec.acknowledgedAtUtc ? rec.acknowledgedAtUtc.toISOString() : null,
        acknowledgmentNote: rec.acknowledgmentNote,
      })),
      accessLogs: full.accessLogs.map((log) => ({
        id: log.id,
        userId: log.userId,
        userNameLo: log.user?.displayNameLo ?? null,
        userNameEn: log.user?.displayNameEn ?? null,
        accessType: log.accessType,
        granted: log.granted,
        reason: log.reason,
        accessedAtUtc: log.accessedAtUtc.toISOString(),
      })),
      canCallerEdit:
        full.status !== 'ARCHIVED' &&
        (isCreator || isAdmin || auth.permissionMap.has('documents:record:update')),
      canCallerSubmit:
        (full.status === 'DRAFT' || full.status === 'RETURNED') &&
        (isCreator || isAdmin || auth.permissionMap.has('documents:record:create')),
      canCallerDispatch:
        full.status === 'APPROVED' && auth.permissionMap.has('documents:record:approve'),
      canCallerArchive:
        full.status !== 'ARCHIVED' && auth.permissionMap.has('documents:record:manage'),
      canCallerDownload: Boolean(latestPrimary && latestPrimary.malwareScanStatus === 'CLEAN'),
      canCallerGenerateQr:
        isCreator || isAdmin || auth.permissionMap.has('documents:record:manage'),
    };
  }

  async previewPdfBuffer(
    auth: AuthContext,
    documentId: string,
    versionNo: number | undefined,
    ipAddress: string | undefined,
    correlationId: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');
    const version = await this.prisma.documentVersion.findFirst({
      where: {
        documentId: doc.id,
        ...(versionNo ? { versionNo } : {}),
      },
      orderBy: { versionNo: 'desc' },
      include: { fileObject: true },
    });
    if (!version) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'No uploaded file version exists for preview.',
      });
    }
    if (version.malwareScanStatus !== MalwareScanStatus.CLEAN) {
      throw new UnprocessableEntityException({
        code: 'MALWARE_DETECTED',
        message: 'File preview blocked until malware scan verdict is CLEAN.',
      });
    }
    if (version.fileObject.mimeType !== 'application/pdf') {
      throw new BadRequestException({
        code: 'UNSUPPORTED_PREVIEW_FORMAT',
        message: `Inline preview only supports application/pdf (found ${version.fileObject.mimeType}).`,
      });
    }

    const buffer = await this.storage.readObjectBuffer(version.fileObject.objectKey);
    await this.prisma.documentAccessLog.create({
      data: {
        documentId: doc.id,
        userId: auth.userId,
        accessType: DocumentAccessType.PREVIEW_PDF,
        granted: true,
        reason: `v${version.versionNo}`,
        ipAddress: ipAddress ?? null,
        correlationId,
      },
    });

    return {
      buffer,
      fileName: version.fileObject.originalName,
      mimeType: version.fileObject.mimeType,
    };
  }

  async presignDownload(
    auth: AuthContext,
    documentId: string,
    versionNo: number | undefined,
    ipAddress: string | undefined,
    correlationId: string,
  ) {
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');
    const version = await this.prisma.documentVersion.findFirst({
      where: {
        documentId: doc.id,
        ...(versionNo ? { versionNo } : {}),
      },
      orderBy: { versionNo: 'desc' },
      include: { fileObject: true },
    });
    if (!version) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'No uploaded document version found for download.',
      });
    }
    if (version.malwareScanStatus !== MalwareScanStatus.CLEAN) {
      throw new UnprocessableEntityException({
        code: 'MALWARE_DETECTED',
        message: 'Download blocked because file failed or has not completed malware scanning.',
      });
    }

    // Strict confidentiality safeguard: shorter presign window (<= 120s) for CONFIDENTIAL/SECRET
    const ttlSeconds =
      doc.confidentiality === DocumentConfidentiality.CONFIDENTIAL ||
      doc.confidentiality === DocumentConfidentiality.SECRET
        ? 90
        : 180;
    const presign = await this.storage.createPresignedDownload(
      version.fileObject.objectKey,
      ttlSeconds,
    );

    await this.prisma.$transaction([
      this.prisma.documentAccessLog.create({
        data: {
          documentId: doc.id,
          userId: auth.userId,
          accessType: DocumentAccessType.DOWNLOAD,
          granted: true,
          reason: `v${version.versionNo} (${doc.confidentiality})`,
          ipAddress: ipAddress ?? null,
          correlationId,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          moduleCode: 'M05',
          action: 'EXPORT',
          entityType: 'DocumentDownload',
          entityId: doc.id,
          correlationId,
          metadataJson: {
            registryNumber: doc.registryNumber,
            confidentiality: doc.confidentiality,
            versionNo: version.versionNo,
          },
        },
      }),
    ]);

    return {
      fileName: version.fileObject.originalName,
      mimeType: version.fileObject.mimeType,
      confidentiality: doc.confidentiality,
      isPublicLinkAllowed: false,
      ...presign,
    };
  }

  async issueQrToken(
    auth: AuthContext,
    documentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DocumentQrTokenIssueDto> {
    const dto = createDocumentQrTokenSchema.parse(rawBody ?? {});
    const doc = await this.loadDocumentWithAcl(auth, documentId, 'documents:record:view', 'READ');

    const rawToken = `MDOQ.${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const tokenPrefix = rawToken.slice(0, 10);
    const expiresAtUtc = new Date(Date.now() + dto.ttlHours * 3_600_000);

    const saved = await this.prisma.documentQrToken.create({
      data: {
        documentId: doc.id,
        tokenHash,
        tokenPrefix,
        expiresAtUtc,
        createdByUserId: auth.userId,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        moduleCode: 'M05',
        action: 'CREATE',
        entityType: 'DocumentQrToken',
        entityId: saved.id,
        correlationId,
        metadataJson: {
          documentId: doc.id,
          registryNumber: doc.registryNumber,
          confidentiality: doc.confidentiality,
          accessControlled: true,
        },
      },
    });

    const verifyRoute = `/documents?verifyToken=${encodeURIComponent(rawToken)}`;
    const svg = await QRCode.toString(verifyRoute, { type: 'svg', margin: 1, width: 220 });
    const qrSvgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}`;

    return {
      tokenId: saved.id,
      documentId: doc.id,
      registryNumber: doc.registryNumber,
      token: rawToken,
      tokenPrefix,
      expiresAtUtc: saved.expiresAtUtc.toISOString(),
      verifyRoute,
      qrSvgDataUrl,
    };
  }

  /**
   * Access-controlled QR verification: requires authenticated caller + valid unexpired/unrevoked
   * hashed token + strict confidentiality/department ACL clearance on target document.
   */
  async verifyQrToken(
    auth: AuthContext,
    rawBody: unknown,
    ipAddress: string | undefined,
    correlationId: string,
  ): Promise<DocumentQrVerifyResultDto> {
    const dto = verifyDocumentQrTokenSchema.parse(rawBody);
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');

    const record = await this.prisma.documentQrToken.findUnique({
      where: { tokenHash },
      include: {
        document: {
          include: { ownerDepartment: { select: { code: true } } },
        },
      },
    });
    if (!record || record.revokedAtUtc || record.expiresAtUtc <= new Date()) {
      throw new NotFoundException({
        code: 'TOKEN_INVALID_OR_EXPIRED',
        message: 'QR verification token is invalid, revoked, or expired.',
      });
    }

    // Strict ACL verification — prevents unprivileged callers from probing CONFIDENTIAL/SECRET docs via QR
    await this.loadDocumentWithAcl(
      auth,
      record.documentId,
      'documents:record:view',
      'VERIFY_QR',
      ipAddress,
      correlationId,
    );

    const now = new Date();
    const updated = await this.prisma.documentQrToken.update({
      where: { id: record.id },
      data: {
        lastVerifiedAtUtc: now,
        verifyCount: { increment: 1 },
      },
    });

    await this.prisma.documentAccessLog.create({
      data: {
        documentId: record.documentId,
        userId: auth.userId,
        accessType: DocumentAccessType.VERIFY_QR,
        granted: true,
        reason: `token=${record.tokenPrefix}`,
        ipAddress: ipAddress ?? null,
        correlationId,
      },
    });

    return {
      valid: true,
      documentId: record.document.id,
      registryNumber: record.document.registryNumber,
      direction: record.document.direction,
      status: record.document.status,
      confidentiality: record.document.confidentiality,
      titleLo: record.document.titleLo,
      titleEn: record.document.titleEn,
      ownerDepartmentCode: record.document.ownerDepartment.code,
      documentDate: record.document.documentDate.toISOString().slice(0, 10),
      verifyCount: updated.verifyCount,
      verifiedAtUtc: now.toISOString(),
      expiresAtUtc: record.expiresAtUtc.toISOString(),
    };
  }

  /**
   * Central Document ACL & Confidentiality Gate:
   * - Enforces PUBLIC / INTERNAL / DEPARTMENT_RESTRICTED / CONFIDENTIAL / SECRET clearance.
   * - Grants access to explicit recipients, creators, and active linked approval workflow reviewers.
   * - Logs denied confidential access attempts in document_access_logs & security_events.
   */
  private async loadDocumentWithAcl(
    auth: AuthContext,
    documentId: string,
    permissionCode: string,
    accessMode: 'READ' | 'EDIT' | 'MANAGE' | 'VERIFY_QR',
    ipAddress?: string,
    correlationId?: string,
  ) {
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      include: {
        category: true,
        recipients: {
          select: {
            recipientDepartmentId: true,
            recipientUserId: true,
            recipientEmployeeId: true,
          },
        },
        routings: {
          select: { toDepartmentId: true, toEmployeeId: true },
        },
      },
    });
    if (!doc) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Document not found.',
      });
    }

    const grant = this.scopeAuth.getGrant(auth, permissionCode);
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    if (isSuperAdmin) return doc;

    const isCreator = doc.createdByUserId === auth.userId;
    const isDirectUserRecipient = doc.recipients.some(
      (r) =>
        r.recipientUserId === auth.userId ||
        Boolean(auth.employeeId && r.recipientEmployeeId === auth.employeeId),
    );
    const isRoutedUser = doc.routings.some((r) =>
      Boolean(auth.employeeId && r.toEmployeeId === auth.employeeId),
    );
    const isDeptRecipient = doc.recipients.some(
      (r) => auth.departmentId && r.recipientDepartmentId === auth.departmentId,
    );

    const hasWorkflowReviewerAccess = doc.workflowInstanceId
      ? await this.isCallerWorkflowReviewer(auth, doc.workflowInstanceId)
      : false;

    const isSameDepartment =
      grant.departmentScopeIds.includes(doc.ownerDepartmentId) ||
      doc.ownerDepartmentId === auth.departmentId;

    let allowed = false;

    if (doc.confidentiality === DocumentConfidentiality.PUBLIC) {
      allowed = true;
    } else if (doc.confidentiality === DocumentConfidentiality.INTERNAL) {
      if (accessMode === 'EDIT' || accessMode === 'MANAGE') {
        allowed =
          grant.dataScope === 'GLOBAL' ||
          isCreator ||
          (grant.dataScope === 'DEPARTMENT' && isSameDepartment);
      } else {
        allowed =
          grant.dataScope === 'GLOBAL' ||
          isCreator ||
          isSameDepartment ||
          isDirectUserRecipient ||
          isRoutedUser ||
          isDeptRecipient ||
          hasWorkflowReviewerAccess;
      }
    } else if (doc.confidentiality === DocumentConfidentiality.DEPARTMENT_RESTRICTED) {
      allowed =
        grant.dataScope === 'GLOBAL' ||
        isCreator ||
        (grant.dataScope === 'DEPARTMENT' && isSameDepartment) ||
        isDirectUserRecipient ||
        isRoutedUser ||
        isDeptRecipient ||
        hasWorkflowReviewerAccess;
    } else {
      // CONFIDENTIAL or SECRET -> require explicit confidential clearance OR direct involvement
      const confGrant = auth.permissionMap.get('documents:confidential:view');
      const hasConfClearance =
        confGrant?.dataScope === 'GLOBAL' ||
        Boolean(confGrant?.dataScope === 'DEPARTMENT' && isSameDepartment);

      allowed =
        hasConfClearance ||
        isCreator ||
        isDirectUserRecipient ||
        isRoutedUser ||
        hasWorkflowReviewerAccess;
    }

    if (!allowed) {
      await this.prisma.$transaction([
        this.prisma.documentAccessLog.create({
          data: {
            documentId: doc.id,
            userId: auth.userId,
            accessType:
              accessMode === 'VERIFY_QR'
                ? DocumentAccessType.VERIFY_QR
                : DocumentAccessType.VIEW_METADATA,
            granted: false,
            reason: `DENIED confidentiality=${doc.confidentiality} mode=${accessMode}`,
            ipAddress: ipAddress ?? null,
            correlationId: correlationId ?? null,
          },
        }),
        this.prisma.securityEvent.create({
          data: {
            userId: auth.userId,
            eventType: 'DOCUMENT_ACL_DENIED',
            severity: SecuritySeverity.MEDIUM,
            ipAddress: ipAddress ?? null,
            correlationId: correlationId ?? null,
            detailsJson: {
              documentId: doc.id,
              registryNumber: doc.registryNumber,
              confidentiality: doc.confidentiality,
              accessMode,
            },
          },
        }),
      ]);

      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.scopeDenied',
        message: `Access denied for ${doc.confidentiality} document ${doc.registryNumber}.`,
      });
    }

    return doc;
  }

  private async isCallerWorkflowReviewer(
    auth: AuthContext,
    workflowInstanceId: string,
  ): Promise<boolean> {
    const tasks = await this.prisma.workflowInstanceTask.findMany({
      where: {
        instanceId: workflowInstanceId,
        status: {
          in: [
            WorkflowTaskStatus.PENDING,
            WorkflowTaskStatus.APPROVED,
            WorkflowTaskStatus.REJECTED,
            WorkflowTaskStatus.RETURNED,
          ],
        },
      },
      select: {
        assignedApproverUserId: true,
        assignedRoleId: true,
        assignedDepartmentId: true,
        escalatedToUserId: true,
        completedByUserId: true,
      },
    });
    if (tasks.length === 0) return false;

    const callerRoles = await this.prisma.userRole.findMany({
      where: { userId: auth.userId },
      select: { roleId: true, departmentScopeId: true },
    });
    const activeDelegations = await this.approvalEngine.findActiveDelegationsForDelegate(
      this.prisma,
      auth.userId,
      ApprovalRequestType.DOCUMENT_APPROVAL,
    );
    const delegatorIds = new Set(activeDelegations.map((d) => d.delegatorUserId));

    return tasks.some((t) => {
      if (
        t.assignedApproverUserId === auth.userId ||
        t.escalatedToUserId === auth.userId ||
        t.completedByUserId === auth.userId
      ) {
        return true;
      }
      if (t.assignedApproverUserId && delegatorIds.has(t.assignedApproverUserId)) {
        return true;
      }
      if (
        t.assignedRoleId &&
        callerRoles.some(
          (cr) =>
            cr.roleId === t.assignedRoleId &&
            (!t.assignedDepartmentId ||
              !cr.departmentScopeId ||
              cr.departmentScopeId === t.assignedDepartmentId),
        )
      ) {
        return true;
      }
      return false;
    });
  }

  private async scanUploadedFileOrThrow(
    auth: AuthContext,
    fileObjectId: string,
    correlationId: string,
  ): Promise<MalwareScanResult> {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileObjectId, status: 'ACTIVE' },
    });
    if (!file) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Uploaded file must be confirmed ACTIVE in private storage before linking.',
      });
    }

    const buffer = await this.storage.readObjectBuffer(file.objectKey);
    const result = await this.malwareScanner.scanBuffer({
      buffer,
      mimeType: file.mimeType,
      fileName: file.originalName,
    });

    if (result.status !== 'CLEAN') {
      await this.prisma.securityEvent.create({
        data: {
          userId: auth.userId,
          eventType: 'MALWARE_OR_INVALID_FILE_BLOCKED',
          severity:
            result.status === 'INFECTED' ? SecuritySeverity.CRITICAL : SecuritySeverity.HIGH,
          correlationId,
          detailsJson: {
            fileObjectId: file.id,
            fileName: file.originalName,
            mimeType: file.mimeType,
            verdict: result.status,
            engine: result.engine,
            detail: result.detail,
          },
        },
      });
      throw new UnprocessableEntityException({
        code: 'MALWARE_DETECTED',
        message: `${result.status}: ${result.detail}`,
      });
    }

    return result;
  }
}

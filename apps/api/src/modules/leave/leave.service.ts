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
import { getTodayVientianeDateStr } from '@moffice/config';
import {
  ApprovalRequestType,
  Employee,
  FileObjectStatus,
  LeaveAccrualMode,
  LeaveLedgerTxType,
  LeavePortion,
  LeaveRequestStatus,
  Prisma,
  WorkflowInstanceStatus,
} from '@moffice/database';
import type {
  HolidayCalendarDto,
  LeaveBalanceDto,
  LeaveBalanceLedgerDto,
  LeaveEntitlementDto,
  LeavePolicyDto,
  LeavePortionDto,
  LeaveRequestDetailDto,
  LeaveRequestRowDto,
  LeaveTypeDto,
  PayrollLeaveIntegrationRecordDto,
} from '@moffice/types';
import {
  adjustLeaveBalanceSchema,
  cancelLeaveRequestSchema,
  createHolidayCalendarSchema,
  createLeaveEntitlementSchema,
  createLeavePolicySchema,
  createLeaveRequestSchema,
  createLeaveTypeSchema,
  expireLeaveEntitlementsSchema,
  initLeaveBalancesSchema,
  leaveDecisionSchema,
  updateLeavePolicySchema,
  updateLeaveRequestSchema,
  updateLeaveTypeSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CacheService } from '../../platform/redis/cache.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
  ApprovalWorkflowPostCommitContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import {
  buildLeaveLookupKey,
  type ApprovedLeaveDayRecord,
  type ApprovedLeaveIntegrationPort,
} from '../attendance/interfaces/approved-leave.port';
import { NotificationsService } from '../platform-ui/notifications.service';
import { SseService } from '../../platform/sse/sse.service';
import {
  calculateLeaveDays,
  computeAvailableBalanceDays,
  doLeavePortionMapsOverlap,
  formatUtcDateAsIso,
} from './leave-calculator.util';

const REQUEST_ROW_INCLUDE = {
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
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.LeaveRequestInclude;

type RequestWithRelations = Prisma.LeaveRequestGetPayload<{
  include: typeof REQUEST_ROW_INCLUDE;
}>;

@Injectable()
export class LeaveService
  implements ApprovalSubjectHandler, OnModuleInit, ApprovedLeaveIntegrationPort
{
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('LeaveRequest', this);
    this.approvalEngine.registerSubjectHandler('LeaveCancellationRequest', this);
  }

  private async nextRequestCodeInTx(tx: Prisma.TransactionClient): Promise<string> {
    const year = getTodayVientianeDateStr().slice(0, 4);
    const prefix = `LV-${year}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-seq:${prefix}`}))`;
    const latest = await tx.leaveRequest.findFirst({
      where: { requestCode: { startsWith: prefix } },
      orderBy: { requestCode: 'desc' },
      select: { requestCode: true },
    });
    const seq = latest ? Number.parseInt(latest.requestCode.slice(prefix.length), 10) + 1 : 1;
    const safeSeq = Number.isFinite(seq) && seq > 0 ? seq : 1;
    return `${prefix}${String(safeSeq).padStart(5, '0')}`;
  }

  private async getHolidayDatesSet(
    db: PrismaService | Prisma.TransactionClient,
    fromDateStr: string,
    toDateStr: string,
    departmentId?: string | null,
  ): Promise<Set<string>> {
    const rows = await db.holiday.findMany({
      where: {
        isActive: true,
        holidayDate: {
          gte: new Date(`${fromDateStr}T00:00:00.000Z`),
          lte: new Date(`${toDateStr}T00:00:00.000Z`),
        },
        OR: [{ departmentId: null }, ...(departmentId ? [{ departmentId }] : [])],
      },
      select: { holidayDate: true },
    });
    return new Set(rows.map((r) => formatUtcDateAsIso(r.holidayDate)));
  }

  private async assertActiveAttachmentIds(
    db: PrismaService | Prisma.TransactionClient,
    fileIds: string[],
  ): Promise<string[]> {
    const uniqueIds = Array.from(new Set(fileIds));
    if (uniqueIds.length === 0) return [];
    const found = await db.fileObject.findMany({
      where: {
        id: { in: uniqueIds },
        status: FileObjectStatus.ACTIVE,
      },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestException({
        code: 'INVALID_ATTACHMENT',
        message: 'One or more uploaded attachment files are missing or inactive.',
      });
    }
    return uniqueIds;
  }

  private async ensureBalanceInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      departmentId: string;
      leaveType: {
        id: string;
        code: string;
        defaultAnnualQuotaDays: Prisma.Decimal;
        isDeductible: boolean;
      };
      year: number;
      actorUserId?: string;
    },
  ) {
    const existing = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: params.employeeId,
          leaveTypeId: params.leaveType.id,
          year: params.year,
        },
      },
    });
    if (existing) return existing;

    const deptPolicy = await tx.leavePolicy.findFirst({
      where: {
        leaveTypeId: params.leaveType.id,
        departmentId: params.departmentId,
        effectiveFromYear: { lte: params.year },
        isApprovedPolicy: true,
        isActive: true,
      },
      orderBy: { effectiveFromYear: 'desc' },
    });
    const globalPolicy =
      deptPolicy ??
      (await tx.leavePolicy.findFirst({
        where: {
          leaveTypeId: params.leaveType.id,
          departmentId: null,
          effectiveFromYear: { lte: params.year },
          isApprovedPolicy: true,
          isActive: true,
        },
        orderBy: { effectiveFromYear: 'desc' },
      }));

    const entitled = globalPolicy
      ? Number(globalPolicy.annualQuotaDays)
      : Number(params.leaveType.defaultAnnualQuotaDays);

    const created = await tx.leaveBalance.create({
      data: {
        employeeId: params.employeeId,
        leaveTypeId: params.leaveType.id,
        year: params.year,
        entitledDays: entitled,
        carriedOverDays: 0,
        accruedDays: 0,
        adjustedDays: 0,
        expiredDays: 0,
        pendingDays: 0,
        usedDays: 0,
        expiresAtLocal: globalPolicy?.entitlementExpiresOn ?? `${params.year}-12-31`,
        carryoverExpiresAtLocal:
          globalPolicy?.carryoverExpiryMonth && globalPolicy?.carryoverExpiryDay
            ? `${params.year + 1}-${String(globalPolicy.carryoverExpiryMonth).padStart(2, '0')}-${String(globalPolicy.carryoverExpiryDay).padStart(2, '0')}`
            : null,
      },
    });
    if (params.leaveType.isDeductible || entitled > 0) {
      await tx.leaveBalanceLedger.create({
        data: {
          leaveBalanceId: created.id,
          txType: LeaveLedgerTxType.GRANT,
          deltaDays: entitled,
          balanceAfterDays: entitled,
          reason: `Auto-initialized ${params.year} entitlement (${params.leaveType.code})`,
          actorUserId: params.actorUserId ?? null,
        },
      });
    }
    return created;
  }

  private async reserveBalanceInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      departmentId: string;
      leaveRequestId: string;
      requestCode: string;
      leaveType: {
        id: string;
        code: string;
        defaultAnnualQuotaDays: Prisma.Decimal;
        isDeductible: boolean;
      };
      year: number;
      days: number;
      actorUserId: string;
      reason: string;
    },
  ): Promise<void> {
    if (!params.leaveType.isDeductible || params.days <= 0) return;

    const bal = await this.ensureBalanceInTx(tx, {
      employeeId: params.employeeId,
      departmentId: params.departmentId,
      leaveType: params.leaveType,
      year: params.year,
      actorUserId: params.actorUserId,
    });

    const availableBefore = computeAvailableBalanceDays({
      entitledDays: Number(bal.entitledDays),
      carriedOverDays: Number(bal.carriedOverDays),
      accruedDays: Number(bal.accruedDays),
      adjustedDays: Number(bal.adjustedDays),
      expiredDays: Number(bal.expiredDays),
      pendingDays: Number(bal.pendingDays),
      usedDays: Number(bal.usedDays),
    });

    if (availableBefore + 0.0001 < params.days) {
      throw new UnprocessableEntityException({
        code: 'INSUFFICIENT_LEAVE_BALANCE',
        message: `Insufficient ${params.leaveType.code} leave balance (${availableBefore} available, ${params.days} requested).`,
      });
    }

    const updatedPending = Number((Number(bal.pendingDays) + params.days).toFixed(2));
    const availableAfter = Number((availableBefore - params.days).toFixed(2));
    await tx.leaveBalance.update({
      where: { id: bal.id },
      data: { pendingDays: updatedPending },
    });
    await tx.leaveBalanceLedger.create({
      data: {
        leaveBalanceId: bal.id,
        leaveRequestId: params.leaveRequestId,
        txType: LeaveLedgerTxType.RESERVE,
        deltaDays: -params.days,
        balanceAfterDays: availableAfter,
        reason: `${params.requestCode}: ${params.reason}`,
        actorUserId: params.actorUserId,
      },
    });
  }

  private async releaseOrDeductInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      departmentId: string;
      leaveRequestId: string;
      requestCode: string;
      leaveType: {
        id: string;
        code: string;
        defaultAnnualQuotaDays: Prisma.Decimal;
        isDeductible: boolean;
      };
      year: number;
      days: number;
      mode: 'DEDUCT_RESERVED' | 'RELEASE_RESERVED' | 'REVERSE_USED';
      actorUserId: string | null;
      reason: string;
    },
  ): Promise<void> {
    if (!params.leaveType.isDeductible || params.days <= 0) return;

    const bal = await this.ensureBalanceInTx(tx, {
      employeeId: params.employeeId,
      departmentId: params.departmentId,
      leaveType: params.leaveType,
      year: params.year,
      actorUserId: params.actorUserId ?? undefined,
    });

    // Idempotency guard against duplicate deductions or duplicate cancellation refunds
    const latestLedgerForReq = await tx.leaveBalanceLedger.findFirst({
      where: { leaveRequestId: params.leaveRequestId },
      orderBy: { createdAt: 'desc' },
      select: { txType: true },
    });
    if (
      params.mode === 'DEDUCT_RESERVED' &&
      latestLedgerForReq?.txType === LeaveLedgerTxType.DEDUCT
    ) {
      return;
    }
    if (
      params.mode === 'REVERSE_USED' &&
      latestLedgerForReq?.txType === LeaveLedgerTxType.REVERSAL
    ) {
      return;
    }
    if (
      params.mode === 'RELEASE_RESERVED' &&
      latestLedgerForReq?.txType === LeaveLedgerTxType.RELEASE_RESERVE
    ) {
      return;
    }

    let pendingDays = Number(bal.pendingDays);
    let usedDays = Number(bal.usedDays);
    let txType: LeaveLedgerTxType;
    let deltaDays = 0;

    if (params.mode === 'DEDUCT_RESERVED') {
      pendingDays = Math.max(0, Number((pendingDays - params.days).toFixed(2)));
      usedDays = Number((usedDays + params.days).toFixed(2));
      txType = LeaveLedgerTxType.DEDUCT;
      deltaDays = 0; // balance already reduced during RESERVE; ledger records final deduction
    } else if (params.mode === 'RELEASE_RESERVED') {
      pendingDays = Math.max(0, Number((pendingDays - params.days).toFixed(2)));
      txType = LeaveLedgerTxType.RELEASE_RESERVE;
      deltaDays = params.days;
    } else {
      usedDays = Math.max(0, Number((usedDays - params.days).toFixed(2)));
      txType = LeaveLedgerTxType.REVERSAL;
      deltaDays = params.days;
    }

    await tx.leaveBalance.update({
      where: { id: bal.id },
      data: { pendingDays, usedDays },
    });

    const availableAfter = computeAvailableBalanceDays({
      entitledDays: Number(bal.entitledDays),
      carriedOverDays: Number(bal.carriedOverDays),
      accruedDays: Number(bal.accruedDays),
      adjustedDays: Number(bal.adjustedDays),
      expiredDays: Number(bal.expiredDays),
      pendingDays,
      usedDays,
    });

    await tx.leaveBalanceLedger.create({
      data: {
        leaveBalanceId: bal.id,
        leaveRequestId: params.leaveRequestId,
        txType,
        deltaDays,
        balanceAfterDays: availableAfter,
        reason: `${params.requestCode}: ${params.reason}`,
        actorUserId: params.actorUserId,
      },
    });
  }

  private async assertNoOverlapInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      departmentId: string;
      excludeRequestId?: string;
      startDateLocal: string;
      endDateLocal: string;
      requestedPortions: Map<string, LeavePortionDto>;
    },
  ): Promise<void> {
    const existing = await tx.leaveRequest.findMany({
      where: {
        employeeId: params.employeeId,
        deletedAt: null,
        id: params.excludeRequestId ? { not: params.excludeRequestId } : undefined,
        status: {
          in: [
            LeaveRequestStatus.PENDING_APPROVAL,
            LeaveRequestStatus.RETURNED,
            LeaveRequestStatus.APPROVED,
          ],
        },
        startDateLocal: { lte: params.endDateLocal },
        endDateLocal: { gte: params.startDateLocal },
      },
      select: {
        id: true,
        requestCode: true,
        startDateLocal: true,
        endDateLocal: true,
        startPortion: true,
        endPortion: true,
        leaveType: { select: { allowHalfDay: true } },
      },
    });

    if (existing.length === 0) return;

    const minStart = existing.reduce(
      (min, r) => (r.startDateLocal < min ? r.startDateLocal : min),
      params.startDateLocal,
    );
    const maxEnd = existing.reduce(
      (max, r) => (r.endDateLocal > max ? r.endDateLocal : max),
      params.endDateLocal,
    );
    const holidays = await this.getHolidayDatesSet(tx, minStart, maxEnd, params.departmentId);

    for (const item of existing) {
      const calc = calculateLeaveDays({
        startDateLocal: item.startDateLocal,
        endDateLocal: item.endDateLocal,
        startPortion: item.startPortion as LeavePortionDto,
        endPortion: item.endPortion as LeavePortionDto,
        holidayDates: holidays,
        allowHalfDay: item.leaveType.allowHalfDay,
        includeNonWorkingDays: false,
      });
      const conflictDate = doLeavePortionMapsOverlap(params.requestedPortions, calc.portionByDate);
      if (conflictDate) {
        throw new ConflictException({
          code: 'LEAVE_OVERLAP_CONFLICT',
          message: `Leave request overlaps existing ${item.requestCode} on ${conflictDate}.`,
        });
      }
    }
  }

  private async resolveTargetEmployee(
    auth: AuthContext,
    requestedEmployeeId?: string,
  ): Promise<{ id: string; departmentId: string; fullNameLo: string; fullNameEn: string }> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:create',
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const isHrManager = auth.permissionMap.has('leave:policy:manage');

    const targetEmployeeId = requestedEmployeeId ?? auth.employeeId;
    if (!targetEmployeeId) {
      throw new UnprocessableEntityException({
        code: 'NO_EMPLOYEE_LINKED',
        message: 'Current user account is not linked to an active M02 employee profile.',
      });
    }

    if (
      requestedEmployeeId &&
      requestedEmployeeId !== auth.employeeId &&
      !isSuperAdmin &&
      !isHrManager &&
      appliedScope === 'OWN'
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'You can only submit leave requests for your own employee record.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: targetEmployeeId, deletedAt: null },
      select: {
        id: true,
        departmentId: true,
        fullNameLo: true,
        fullNameEn: true,
      },
    });
    if (!emp) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Target employee record not found.',
      });
    }

    if (
      emp.id !== auth.employeeId &&
      !isSuperAdmin &&
      !isHrManager &&
      appliedScope === 'DEPARTMENT' &&
      allowedDepartmentIds &&
      !allowedDepartmentIds.includes(emp.departmentId)
    ) {
      throw new ForbiddenException({
        code: 'RBAC_DEPARTMENT_DENIED',
        messageKey: 'errors.rbac.departmentScopeDenied',
        message: 'Target employee is outside your authorized department scope.',
      });
    }

    return emp;
  }

  async listLeaveTypes(includeInactive = false): Promise<LeaveTypeDto[]> {
    const rows = await this.prisma.leaveType.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    return rows.map((r) => this.toLeaveTypeDto(r));
  }

  async createLeaveType(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveTypeDto> {
    const dto = createLeaveTypeSchema.parse(rawBody);
    const created = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.leaveType.findUnique({ where: { code: dto.code } });
      if (existing) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: `Leave type code "${dto.code}" already exists.`,
        });
      }
      const saved = await tx.leaveType.create({
        data: {
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          isPaid: dto.isPaid,
          allowHalfDay: dto.allowHalfDay,
          isDeductible: dto.isDeductible,
          requiresAttachment: dto.requiresAttachment,
          attachmentRequiredAfterDays: dto.attachmentRequiredAfterDays ?? null,
          defaultAnnualQuotaDays: dto.defaultAnnualQuotaDays,
          maxCarryoverDays: dto.maxCarryoverDays,
          accrualMode: dto.accrualMode as LeaveAccrualMode,
          minAdvanceDays: dto.minAdvanceDays,
          sortOrder: dto.sortOrder,
          isPlaceholder: dto.isPlaceholder,
          isActive: dto.isActive,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_TYPE_CREATED',
          entityType: 'LeaveType',
          entityId: saved.id,
          correlationId,
          metadataJson: { code: saved.code },
        },
      });
      return saved;
    });
    this.sseService.emit({ module: 'M04', event: 'leave.policy.updated' });
    return this.toLeaveTypeDto(created);
  }

  async updateLeaveType(
    auth: AuthContext,
    leaveTypeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveTypeDto> {
    const dto = updateLeaveTypeSchema.parse(rawBody);
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.leaveType.findUnique({ where: { id: leaveTypeId } });
      if (!current) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave type not found.',
        });
      }
      const saved = await tx.leaveType.update({
        where: { id: leaveTypeId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
          ...(dto.allowHalfDay !== undefined ? { allowHalfDay: dto.allowHalfDay } : {}),
          ...(dto.isDeductible !== undefined ? { isDeductible: dto.isDeductible } : {}),
          ...(dto.requiresAttachment !== undefined
            ? { requiresAttachment: dto.requiresAttachment }
            : {}),
          ...(dto.attachmentRequiredAfterDays !== undefined
            ? { attachmentRequiredAfterDays: dto.attachmentRequiredAfterDays }
            : {}),
          ...(dto.defaultAnnualQuotaDays !== undefined
            ? { defaultAnnualQuotaDays: dto.defaultAnnualQuotaDays }
            : {}),
          ...(dto.maxCarryoverDays !== undefined ? { maxCarryoverDays: dto.maxCarryoverDays } : {}),
          ...(dto.accrualMode !== undefined
            ? { accrualMode: dto.accrualMode as LeaveAccrualMode }
            : {}),
          ...(dto.minAdvanceDays !== undefined ? { minAdvanceDays: dto.minAdvanceDays } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isPlaceholder !== undefined ? { isPlaceholder: dto.isPlaceholder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_TYPE_UPDATED',
          entityType: 'LeaveType',
          entityId: saved.id,
          correlationId,
          metadataJson: { code: saved.code },
        },
      });
      return saved;
    });
    this.sseService.emit({ module: 'M04', event: 'leave.policy.updated' });
    return this.toLeaveTypeDto(updated);
  }

  async listPolicies(): Promise<LeavePolicyDto[]> {
    const rows = await this.prisma.leavePolicy.findMany({
      include: {
        leaveType: { select: { code: true, nameLo: true, nameEn: true } },
        department: { select: { code: true, nameLo: true, nameEn: true } },
      },
      orderBy: [{ effectiveFromYear: 'desc' }, { code: 'asc' }],
    });
    return rows.map((r) => this.toLeavePolicyDto(r));
  }

  async createPolicy(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeavePolicyDto> {
    const dto = createLeavePolicySchema.parse(rawBody);
    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.leavePolicy.findUnique({ where: { code: dto.code } });
      if (existing) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: `Leave policy code "${dto.code}" already exists.`,
        });
      }
      // Enforce B3: unapproved policies remain inactive until explicitly approved
      const approved = Boolean(dto.isApprovedPolicy);
      const effectiveActive = approved ? dto.isActive : false;
      const created = await tx.leavePolicy.create({
        data: {
          code: dto.code,
          leaveTypeId: dto.leaveTypeId,
          departmentId: dto.departmentId ?? null,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          annualQuotaDays: dto.annualQuotaDays,
          accrualMode: dto.accrualMode as LeaveAccrualMode,
          maxCarryoverDays: dto.maxCarryoverDays,
          minTenureMonths: dto.minTenureMonths,
          requiresAttachmentAfterDays: dto.requiresAttachmentAfterDays ?? null,
          effectiveFromYear: dto.effectiveFromYear,
          carryoverExpiryMonth: dto.carryoverExpiryMonth ?? null,
          carryoverExpiryDay: dto.carryoverExpiryDay ?? null,
          entitlementExpiresOn: dto.entitlementExpiresOn ?? null,
          isPlaceholder: approved ? dto.isPlaceholder : true,
          isApprovedPolicy: approved,
          approvedByUserId: approved ? auth.userId : null,
          approvedAtUtc: approved ? new Date() : null,
          isActive: effectiveActive,
        },
        include: {
          leaveType: { select: { code: true, nameLo: true, nameEn: true } },
          department: { select: { code: true, nameLo: true, nameEn: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_POLICY_CREATED',
          entityType: 'LeavePolicy',
          entityId: created.id,
          correlationId,
          metadataJson: { code: created.code },
        },
      });
      return created;
    });
    this.sseService.emit({ module: 'M04', event: 'leave.policy.updated' });
    return this.toLeavePolicyDto(saved);
  }

  async updatePolicy(
    auth: AuthContext,
    policyId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeavePolicyDto> {
    const dto = updateLeavePolicySchema.parse(rawBody);
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.leavePolicy.findUnique({ where: { id: policyId } });
      if (!current) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave policy not found.',
        });
      }
      const nextApproved =
        dto.isApprovedPolicy !== undefined ? dto.isApprovedPolicy : current.isApprovedPolicy;
      if (dto.isActive === true && !nextApproved) {
        throw new UnprocessableEntityException({
          code: 'UNAPPROVED_POLICY_INACTIVE',
          message: 'Unapproved leave policies must remain inactive until HR policy approval.',
        });
      }
      const saved = await tx.leavePolicy.update({
        where: { id: policyId },
        data: {
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.annualQuotaDays !== undefined ? { annualQuotaDays: dto.annualQuotaDays } : {}),
          ...(dto.accrualMode !== undefined
            ? { accrualMode: dto.accrualMode as LeaveAccrualMode }
            : {}),
          ...(dto.maxCarryoverDays !== undefined ? { maxCarryoverDays: dto.maxCarryoverDays } : {}),
          ...(dto.minTenureMonths !== undefined ? { minTenureMonths: dto.minTenureMonths } : {}),
          ...(dto.requiresAttachmentAfterDays !== undefined
            ? { requiresAttachmentAfterDays: dto.requiresAttachmentAfterDays }
            : {}),
          ...(dto.effectiveFromYear !== undefined
            ? { effectiveFromYear: dto.effectiveFromYear }
            : {}),
          ...(dto.carryoverExpiryMonth !== undefined
            ? { carryoverExpiryMonth: dto.carryoverExpiryMonth }
            : {}),
          ...(dto.carryoverExpiryDay !== undefined
            ? { carryoverExpiryDay: dto.carryoverExpiryDay }
            : {}),
          ...(dto.entitlementExpiresOn !== undefined
            ? { entitlementExpiresOn: dto.entitlementExpiresOn }
            : {}),
          ...(dto.isPlaceholder !== undefined ? { isPlaceholder: dto.isPlaceholder } : {}),
          ...(dto.isApprovedPolicy !== undefined
            ? {
                isApprovedPolicy: dto.isApprovedPolicy,
                approvedByUserId: dto.isApprovedPolicy ? auth.userId : null,
                approvedAtUtc: dto.isApprovedPolicy ? new Date() : null,
              }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: {
          leaveType: { select: { code: true, nameLo: true, nameEn: true } },
          department: { select: { code: true, nameLo: true, nameEn: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_POLICY_UPDATED',
          entityType: 'LeavePolicy',
          entityId: saved.id,
          correlationId,
          metadataJson: { code: saved.code },
        },
      });
      return saved;
    });
    this.sseService.emit({ module: 'M04', event: 'leave.policy.updated' });
    return this.toLeavePolicyDto(updated);
  }

  async listBalances(
    auth: AuthContext,
    params: { year?: number; employeeId?: string; departmentId?: string } = {},
  ): Promise<LeaveBalanceDto[]> {
    const year = params.year ?? Number(getTodayVientianeDateStr().slice(0, 4));
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      params.departmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

    let employeeWhere: Prisma.EmployeeWhereInput = { deletedAt: null };
    if (params.employeeId) {
      if (params.employeeId !== auth.employeeId && !isSuperAdmin && appliedScope === 'OWN') {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.ownScopeDenied',
          message: 'Cannot access another employee leave balances under OWN scope.',
        });
      }
      employeeWhere = { ...employeeWhere, id: params.employeeId };
    } else if (!isSuperAdmin) {
      if (appliedScope === 'DEPARTMENT') {
        employeeWhere = {
          ...employeeWhere,
          departmentId: allowedDepartmentIds ? { in: allowedDepartmentIds } : undefined,
        };
      } else if (appliedScope === 'OWN') {
        if (!auth.employeeId) return [];
        employeeWhere = { ...employeeWhere, id: auth.employeeId };
      }
    }
    if (params.departmentId) {
      employeeWhere = { ...employeeWhere, departmentId: params.departmentId };
    }

    const rows = await this.prisma.leaveBalance.findMany({
      where: {
        year,
        employee: employeeWhere,
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            department: {
              select: { id: true, code: true, nameLo: true, nameEn: true },
            },
          },
        },
        leaveType: {
          select: {
            id: true,
            code: true,
            nameLo: true,
            nameEn: true,
            isDeductible: true,
            allowHalfDay: true,
            requiresAttachment: true,
            attachmentRequiredAfterDays: true,
            sortOrder: true,
          },
        },
      },
      orderBy: [{ employee: { employeeCode: 'asc' } }, { leaveType: { sortOrder: 'asc' } }],
    });

    return rows.map((r) => this.toLeaveBalanceDto(r));
  }

  async initializeYearBalances(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ createdCount: number; year: number }> {
    const dto = initLeaveBalancesSchema.parse(rawBody ?? {});
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:policy:manage',
      dto.departmentId ?? undefined,
    );

    const createdCount = await this.prisma.$transaction(async (tx) => {
      const employees = await tx.employee.findMany({
        where: {
          deletedAt: null,
          employmentStatus: { in: ['ACTIVE', 'PROBATION', 'ON_LEAVE'] },
          ...(dto.departmentId
            ? { departmentId: dto.departmentId }
            : allowedDepartmentIds
              ? { departmentId: { in: allowedDepartmentIds } }
              : {}),
        },
        select: { id: true, departmentId: true },
      });
      const leaveTypes = await tx.leaveType.findMany({
        where: { isActive: true, isDeductible: true },
      });
      let created = 0;
      for (const emp of employees) {
        for (const lt of leaveTypes) {
          const exists = await tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId: lt.id,
                year: dto.year,
              },
            },
            select: { id: true },
          });
          if (!exists) {
            await this.ensureBalanceInTx(tx, {
              employeeId: emp.id,
              departmentId: emp.departmentId,
              leaveType: lt,
              year: dto.year,
              actorUserId: auth.userId,
            });
            created += 1;
          }
        }
      }
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_BALANCES_INITIALIZED',
          entityType: 'LeaveBalance',
          correlationId,
          metadataJson: { year: dto.year, createdCount: created },
        },
      });
      return created;
    });

    this.sseService.emit({ module: 'M04', event: 'leave.balance.updated' });
    return { createdCount, year: dto.year };
  }

  async adjustBalance(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveBalanceDto> {
    const dto = adjustLeaveBalanceSchema.parse(rawBody);
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:policy:manage',
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${dto.employeeId}`}))`;
      const emp = await tx.employee.findFirst({
        where: { id: dto.employeeId, deletedAt: null },
        select: { id: true, departmentId: true },
      });
      if (!emp) {
        throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
      }
      if (allowedDepartmentIds && !allowedDepartmentIds.includes(emp.departmentId)) {
        throw new ForbiddenException({
          code: 'RBAC_DEPARTMENT_DENIED',
          messageKey: 'errors.rbac.departmentScopeDenied',
          message: 'Employee is outside your permitted department scope.',
        });
      }
      const lt = await tx.leaveType.findUnique({ where: { id: dto.leaveTypeId } });
      if (!lt) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave type not found.',
        });
      }
      const bal = await this.ensureBalanceInTx(tx, {
        employeeId: emp.id,
        departmentId: emp.departmentId,
        leaveType: lt,
        year: dto.year,
        actorUserId: auth.userId,
      });

      const nextAdjusted = Number((Number(bal.adjustedDays) + dto.deltaDays).toFixed(2));
      const nextAvailable = computeAvailableBalanceDays({
        entitledDays: Number(bal.entitledDays),
        carriedOverDays: Number(bal.carriedOverDays),
        accruedDays: Number(bal.accruedDays),
        adjustedDays: nextAdjusted,
        expiredDays: Number(bal.expiredDays),
        pendingDays: Number(bal.pendingDays),
        usedDays: Number(bal.usedDays),
      });
      if (nextAvailable < 0) {
        throw new UnprocessableEntityException({
          code: 'INVALID_BALANCE_ADJUSTMENT',
          message: `Adjustment would result in negative available days (${nextAvailable}).`,
        });
      }

      await tx.leaveBalance.update({
        where: { id: bal.id },
        data: { adjustedDays: nextAdjusted },
      });
      await tx.leaveBalanceLedger.create({
        data: {
          leaveBalanceId: bal.id,
          txType: LeaveLedgerTxType.ADJUSTMENT,
          deltaDays: dto.deltaDays,
          balanceAfterDays: nextAvailable,
          reason: dto.reason,
          actorUserId: auth.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_BALANCE_ADJUSTED',
          entityType: 'LeaveBalance',
          entityId: bal.id,
          correlationId,
          metadataJson: {
            employeeId: emp.id,
            leaveTypeCode: lt.code,
            year: dto.year,
            deltaDays: dto.deltaDays,
            reason: dto.reason,
          },
        },
      });

      return tx.leaveBalance.findUniqueOrThrow({
        where: { id: bal.id },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              department: { select: { id: true, code: true, nameLo: true, nameEn: true } },
            },
          },
          leaveType: {
            select: {
              id: true,
              code: true,
              nameLo: true,
              nameEn: true,
              isDeductible: true,
              allowHalfDay: true,
              requiresAttachment: true,
              attachmentRequiredAfterDays: true,
            },
          },
        },
      });
    });

    this.sseService.emit({ module: 'M04', event: 'leave.balance.updated' });
    return this.toLeaveBalanceDto(updated);
  }

  async createLeaveRequest(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveRequestDetailDto> {
    const dto = createLeaveRequestSchema.parse(rawBody);
    const targetEmp = await this.resolveTargetEmployee(auth, dto.employeeId);

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${targetEmp.id}`}))`;

      const leaveType = await tx.leaveType.findFirst({
        where: { id: dto.leaveTypeId, isActive: true },
      });
      if (!leaveType) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Active leave type not found.',
        });
      }

      const attachmentIds = await this.assertActiveAttachmentIds(tx, dto.attachmentFileIds ?? []);
      const holidays = await this.getHolidayDatesSet(
        tx,
        dto.startDateLocal,
        dto.endDateLocal,
        targetEmp.departmentId,
      );
      const calc = calculateLeaveDays({
        startDateLocal: dto.startDateLocal,
        endDateLocal: dto.endDateLocal,
        startPortion: dto.startPortion as LeavePortionDto,
        endPortion: dto.endPortion as LeavePortionDto,
        holidayDates: holidays,
        allowHalfDay: leaveType.allowHalfDay,
      });

      const needsAttachment =
        leaveType.requiresAttachment ||
        (leaveType.attachmentRequiredAfterDays !== null &&
          calc.totalDays >= leaveType.attachmentRequiredAfterDays);
      if (dto.submitNow && needsAttachment && attachmentIds.length === 0) {
        throw new UnprocessableEntityException({
          code: 'ATTACHMENT_REQUIRED',
          message: `${leaveType.code} requires a supporting attachment for ${calc.totalDays} day(s).`,
        });
      }

      await this.assertNoOverlapInTx(tx, {
        employeeId: targetEmp.id,
        departmentId: targetEmp.departmentId,
        startDateLocal: dto.startDateLocal,
        endDateLocal: dto.endDateLocal,
        requestedPortions: calc.portionByDate,
      });

      const requestCode = await this.nextRequestCodeInTx(tx);
      const reasonEn = dto.reasonEn?.trim() || dto.reasonLo.trim();

      const saved = await tx.leaveRequest.create({
        data: {
          requestCode,
          employeeId: targetEmp.id,
          requesterUserId: auth.userId,
          departmentId: targetEmp.departmentId,
          leaveTypeId: leaveType.id,
          startDateLocal: dto.startDateLocal,
          endDateLocal: dto.endDateLocal,
          startPortion: dto.startPortion as LeavePortion,
          endPortion: dto.endPortion as LeavePortion,
          totalDays: calc.totalDays,
          reasonLo: dto.reasonLo.trim(),
          reasonEn,
          delegateEmployeeId: dto.delegateEmployeeId ?? null,
          handoverNotes: dto.handoverNotes ?? null,
          status: dto.submitNow ? LeaveRequestStatus.PENDING_APPROVAL : LeaveRequestStatus.DRAFT,
          submittedAtUtc: dto.submitNow ? new Date() : null,
        },
      });

      if (attachmentIds.length > 0) {
        await tx.leaveRequestAttachment.createMany({
          data: attachmentIds.map((fileObjectId) => ({
            leaveRequestId: saved.id,
            fileObjectId,
          })),
        });
      }

      if (dto.submitNow) {
        const leaveYear = Number(dto.startDateLocal.slice(0, 4));
        await this.reserveBalanceInTx(tx, {
          employeeId: targetEmp.id,
          departmentId: targetEmp.departmentId,
          leaveRequestId: saved.id,
          requestCode: saved.requestCode,
          leaveType,
          year: leaveYear,
          days: calc.totalDays,
          actorUserId: auth.userId,
          reason: 'Balance reserved on leave submission',
        });

        const started = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.LEAVE_REQUEST,
          definitionCode: 'WF_LEAVE_REQUEST_DEFAULT',
          subjectType: 'LeaveRequest',
          subjectId: saved.id,
          subjectCode: saved.requestCode,
          titleLo: `ຂໍລາພັກ ${saved.requestCode} (${leaveType.nameLo}) · ${targetEmp.fullNameLo}`,
          titleEn: `Leave Request ${saved.requestCode} (${leaveType.nameEn}) · ${targetEmp.fullNameEn}`,
          summaryLo: `${dto.startDateLocal} – ${dto.endDateLocal} (${calc.totalDays} ວັນ)`,
          summaryEn: `${dto.startDateLocal} – ${dto.endDateLocal} (${calc.totalDays} day(s))`,
          departmentId: targetEmp.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: targetEmp.id,
          contextJson: {
            totalDays: calc.totalDays,
            leaveTypeCode: leaveType.code,
          },
          attachmentFileIds: attachmentIds,
          correlationId,
        });

        await tx.leaveRequest.update({
          where: { id: saved.id },
          data: { workflowInstanceId: started.instance.id },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: dto.submitNow ? 'LEAVE_REQUEST_SUBMITTED' : 'LEAVE_REQUEST_DRAFTED',
          entityType: 'LeaveRequest',
          entityId: saved.id,
          correlationId,
          metadataJson: {
            requestCode: saved.requestCode,
            leaveTypeCode: leaveType.code,
            startDateLocal: dto.startDateLocal,
            endDateLocal: dto.endDateLocal,
            totalDays: calc.totalDays,
          },
        },
      });

      return saved;
    });

    await this.cacheService.invalidatePrefix('master-dashboard:');
    this.sseService.emit({
      module: 'M04',
      event: dto.submitNow ? 'leave.request.submitted' : 'leave.request.created',
      departmentId: targetEmp.departmentId,
    });
    return this.getRequestDetail(auth, created.id);
  }

  async updateOrResubmitRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
    forceSubmit = false,
  ): Promise<LeaveRequestDetailDto> {
    const dto = updateLeaveRequestSchema.parse(rawBody ?? {});
    const submitNow = forceSubmit || Boolean(dto.submitNow);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const current = await tx.leaveRequest.findFirst({
        where: { id: requestId, deletedAt: null },
        include: REQUEST_ROW_INCLUDE,
      });
      if (!current) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave request not found.',
        });
      }

      this.assertCanReadOrMutateRequest(auth, current, 'leave:request:create');
      if (
        current.status !== LeaveRequestStatus.DRAFT &&
        current.status !== LeaveRequestStatus.RETURNED
      ) {
        throw new UnprocessableEntityException({
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot edit leave request in status ${current.status}.`,
        });
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${current.employeeId}`}))`;

      const leaveTypeId = dto.leaveTypeId ?? current.leaveTypeId;
      const leaveType = await tx.leaveType.findFirst({
        where: { id: leaveTypeId, isActive: true },
      });
      if (!leaveType) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave type not found.',
        });
      }

      const startDateLocal = dto.startDateLocal ?? current.startDateLocal;
      const endDateLocal = dto.endDateLocal ?? current.endDateLocal;
      const startPortion = (dto.startPortion ?? current.startPortion) as LeavePortionDto;
      const endPortion = (dto.endPortion ?? current.endPortion) as LeavePortionDto;

      const holidays = await this.getHolidayDatesSet(
        tx,
        startDateLocal,
        endDateLocal,
        current.departmentId,
      );
      const calc = calculateLeaveDays({
        startDateLocal,
        endDateLocal,
        startPortion,
        endPortion,
        holidayDates: holidays,
        allowHalfDay: leaveType.allowHalfDay,
      });

      const attachmentIds =
        dto.attachmentFileIds !== undefined
          ? await this.assertActiveAttachmentIds(tx, dto.attachmentFileIds)
          : current.attachments.map((a) => a.fileObjectId);

      const needsAttachment =
        leaveType.requiresAttachment ||
        (leaveType.attachmentRequiredAfterDays !== null &&
          calc.totalDays >= leaveType.attachmentRequiredAfterDays);
      if (submitNow && needsAttachment && attachmentIds.length === 0) {
        throw new UnprocessableEntityException({
          code: 'ATTACHMENT_REQUIRED',
          message: `${leaveType.code} requires a supporting attachment for ${calc.totalDays} day(s).`,
        });
      }

      await this.assertNoOverlapInTx(tx, {
        employeeId: current.employeeId,
        departmentId: current.departmentId,
        excludeRequestId: current.id,
        startDateLocal,
        endDateLocal,
        requestedPortions: calc.portionByDate,
      });

      // If RETURNED, release old reservation before applying new reservation cleanly
      if (current.status === LeaveRequestStatus.RETURNED) {
        await this.releaseOrDeductInTx(tx, {
          employeeId: current.employeeId,
          departmentId: current.departmentId,
          leaveRequestId: current.id,
          requestCode: current.requestCode,
          leaveType: current.leaveType as unknown as {
            id: string;
            code: string;
            defaultAnnualQuotaDays: Prisma.Decimal;
            isDeductible: boolean;
          },
          year: Number(current.startDateLocal.slice(0, 4)),
          days: Number(current.totalDays),
          mode: 'RELEASE_RESERVED',
          actorUserId: auth.userId,
          reason: 'Released prior reservation on returned leave edit',
        });
      }

      if (dto.attachmentFileIds !== undefined) {
        await tx.leaveRequestAttachment.deleteMany({ where: { leaveRequestId: current.id } });
        if (attachmentIds.length > 0) {
          await tx.leaveRequestAttachment.createMany({
            data: attachmentIds.map((fileObjectId) => ({
              leaveRequestId: current.id,
              fileObjectId,
            })),
          });
        }
      }

      const nextStatus =
        submitNow || current.status === LeaveRequestStatus.RETURNED
          ? LeaveRequestStatus.PENDING_APPROVAL
          : LeaveRequestStatus.DRAFT;

      if (nextStatus === LeaveRequestStatus.PENDING_APPROVAL) {
        await this.reserveBalanceInTx(tx, {
          employeeId: current.employeeId,
          departmentId: current.departmentId,
          leaveRequestId: current.id,
          requestCode: current.requestCode,
          leaveType,
          year: Number(startDateLocal.slice(0, 4)),
          days: calc.totalDays,
          actorUserId: auth.userId,
          reason: 'Reserved on leave submission/resubmission',
        });
      }

      let workflowInstanceId = current.workflowInstanceId;
      if (submitNow && !workflowInstanceId) {
        const started = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.LEAVE_REQUEST,
          definitionCode: 'WF_LEAVE_REQUEST_DEFAULT',
          subjectType: 'LeaveRequest',
          subjectId: current.id,
          subjectCode: current.requestCode,
          titleLo: `ຂໍລາພັກ ${current.requestCode} (${leaveType.nameLo}) · ${current.employee.fullNameLo}`,
          titleEn: `Leave Request ${current.requestCode} (${leaveType.nameEn}) · ${current.employee.fullNameEn}`,
          summaryLo: `${startDateLocal} – ${endDateLocal} (${calc.totalDays} ວັນ)`,
          summaryEn: `${startDateLocal} – ${endDateLocal} (${calc.totalDays} day(s))`,
          departmentId: current.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: current.employeeId,
          contextJson: { totalDays: calc.totalDays, leaveTypeCode: leaveType.code },
          attachmentFileIds: attachmentIds,
          correlationId,
        });
        workflowInstanceId = started.instance.id;
      }

      await tx.leaveRequest.update({
        where: { id: current.id },
        data: {
          leaveTypeId,
          startDateLocal,
          endDateLocal,
          startPortion: startPortion as LeavePortion,
          endPortion: endPortion as LeavePortion,
          totalDays: calc.totalDays,
          reasonLo: dto.reasonLo ?? current.reasonLo,
          reasonEn: dto.reasonEn ?? current.reasonEn,
          delegateEmployeeId:
            dto.delegateEmployeeId !== undefined
              ? dto.delegateEmployeeId
              : current.delegateEmployeeId,
          handoverNotes:
            dto.handoverNotes !== undefined ? dto.handoverNotes : current.handoverNotes,
          status: nextStatus,
          workflowInstanceId,
          submittedAtUtc: submitNow
            ? (current.submittedAtUtc ?? new Date())
            : current.submittedAtUtc,
        },
      });

      return {
        id: current.id,
        departmentId: current.departmentId,
        hadWorkflow: Boolean(current.workflowInstanceId),
        workflowInstanceId,
        wasReturned: current.status === LeaveRequestStatus.RETURNED,
      };
    });

    if (submitNow && outcome.wasReturned && outcome.hadWorkflow && outcome.workflowInstanceId) {
      await this.approvalEngine.resubmitInstance(
        auth,
        outcome.workflowInstanceId,
        {},
        correlationId,
      );
    }

    await this.cacheService.invalidatePrefix('master-dashboard:');
    this.sseService.emit({
      module: 'M04',
      event: 'leave.request.updated',
      departmentId: outcome.departmentId,
    });
    return this.getRequestDetail(auth, outcome.id);
  }

  async decideRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveRequestDetailDto> {
    const dto = leaveDecisionSchema.parse(rawBody);
    const current = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Leave request not found.',
      });
    }
    if (dto.decision === 'APPROVE') {
      this.scopeAuth.assertDepartmentFilterAllowed(
        auth,
        'leave:request:approve',
        current.departmentId,
      );
    } else {
      this.scopeAuth.assertDepartmentFilterAllowed(
        auth,
        'leave:request:reject',
        current.departmentId,
      );
    }

    if (current.status !== LeaveRequestStatus.PENDING_APPROVAL) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Leave request must be PENDING_APPROVAL to decide (current: ${current.status}).`,
      });
    }
    if (!current.workflowInstanceId) {
      throw new UnprocessableEntityException({
        code: 'WORKFLOW_MISSING',
        message: 'Leave request has no active M07 workflow instance.',
      });
    }

    const overrideAction =
      dto.decision === 'APPROVE'
        ? 'APPROVE'
        : dto.decision === 'REJECT'
          ? 'REJECT'
          : 'RETURN_FOR_CORRECTION';

    if (auth.employeeId && current.employeeId === auth.employeeId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'Employees cannot approve or decide their own leave request.',
      });
    }

    await this.approvalEngine.actOnInstance(
      auth,
      current.workflowInstanceId,
      { comment: dto.comment ?? undefined },
      correlationId,
      {
        bypassModulePermCheck: true,
        overrideAction,
        allowScopedAdminFallback: auth.roleCodes.includes('SUPER_ADMIN'),
      },
    );

    await this.cacheService.invalidatePrefix('master-dashboard:');
    this.sseService.emit({
      module: 'M04',
      event: 'leave.request.decided',
      departmentId: current.departmentId,
    });
    return this.getRequestDetail(auth, current.id);
  }

  async cancelRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveRequestDetailDto> {
    const dto = cancelLeaveRequestSchema.parse(rawBody);
    const current = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: {
        leaveType: true,
      },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Leave request not found.',
      });
    }
    const perm = auth.permissionMap.has('leave:request:cancel')
      ? 'leave:request:cancel'
      : 'leave:request:create';
    this.assertCanReadOrMutateRequest(auth, current, perm);

    if (
      current.status === LeaveRequestStatus.CANCELLED ||
      current.status === LeaveRequestStatus.REJECTED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Leave request is already ${current.status}.`,
      });
    }

    // Check workflow cancellation outside transaction if PENDING_APPROVAL/RETURNED via workflow
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${current.employeeId}`}))`;
      const fresh = await tx.leaveRequest.findUniqueOrThrow({
        where: { id: current.id },
        include: { leaveType: true },
      });

      if (
        fresh.status === LeaveRequestStatus.CANCELLED ||
        fresh.status === LeaveRequestStatus.REJECTED
      ) {
        throw new UnprocessableEntityException({
          code: 'INVALID_STATE_TRANSITION',
          message: `Leave request is already ${fresh.status}.`,
        });
      }

      const leaveYear = Number(fresh.startDateLocal.slice(0, 4));
      if (
        fresh.status === LeaveRequestStatus.PENDING_APPROVAL ||
        fresh.status === LeaveRequestStatus.RETURNED
      ) {
        await this.releaseOrDeductInTx(tx, {
          employeeId: fresh.employeeId,
          departmentId: fresh.departmentId,
          leaveRequestId: fresh.id,
          requestCode: fresh.requestCode,
          leaveType: fresh.leaveType,
          year: leaveYear,
          days: Number(fresh.totalDays),
          mode: 'RELEASE_RESERVED',
          actorUserId: auth.userId,
          reason: `Cancelled: ${dto.reason}`,
        });
      } else if (
        fresh.status === LeaveRequestStatus.APPROVED ||
        fresh.status === LeaveRequestStatus.CANCELLATION_PENDING
      ) {
        await this.releaseOrDeductInTx(tx, {
          employeeId: fresh.employeeId,
          departmentId: fresh.departmentId,
          leaveRequestId: fresh.id,
          requestCode: fresh.requestCode,
          leaveType: fresh.leaveType,
          year: leaveYear,
          days: Number(fresh.totalDays),
          mode: 'REVERSE_USED',
          actorUserId: auth.userId,
          reason: `Approved leave cancelled: ${dto.reason}`,
        });
      }

      await tx.leaveRequest.update({
        where: { id: fresh.id },
        data: {
          status: LeaveRequestStatus.CANCELLED,
          cancelledAtUtc: new Date(),
          cancelledByUserId: auth.userId,
          cancellationReason: dto.reason,
        },
      });

      const wfIds = [fresh.workflowInstanceId, fresh.cancellationWorkflowInstanceId].filter(
        (x): x is string => Boolean(x),
      );
      if (wfIds.length > 0) {
        await tx.workflowInstance.updateMany({
          where: {
            id: { in: wfIds },
            status: {
              in: [
                WorkflowInstanceStatus.PENDING,
                WorkflowInstanceStatus.IN_REVIEW,
                WorkflowInstanceStatus.RETURNED,
              ],
            },
          },
          data: {
            status: WorkflowInstanceStatus.CANCELLED,
            completedAtUtc: new Date(),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_REQUEST_CANCELLED',
          entityType: 'LeaveRequest',
          entityId: fresh.id,
          correlationId,
          metadataJson: { requestCode: fresh.requestCode, reason: dto.reason },
        },
      });
    });

    await this.cacheService.invalidatePrefix('master-dashboard:');
    this.sseService.emit({
      module: 'M04',
      event: 'leave.request.cancelled',
      departmentId: current.departmentId,
    });
    return this.getRequestDetail(auth, current.id);
  }

  async onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    if (ctx.subjectType === 'LeaveCancellationRequest') {
      const req = await ctx.tx.leaveRequest.findUnique({
        where: { id: ctx.subjectId },
        include: { leaveType: true },
      });
      if (!req || req.status !== LeaveRequestStatus.CANCELLATION_PENDING) return;
      await ctx.tx
        .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${req.employeeId}`}))`;
      if (ctx.status === 'APPROVED') {
        await this.releaseOrDeductInTx(ctx.tx, {
          employeeId: req.employeeId,
          departmentId: req.departmentId,
          leaveRequestId: req.id,
          requestCode: req.requestCode,
          leaveType: req.leaveType,
          year: Number(req.startDateLocal.slice(0, 4)),
          days: Number(req.totalDays),
          mode: 'REVERSE_USED',
          actorUserId: ctx.actorUserId,
          reason: ctx.comment ?? 'Approved leave cancellation confirmed via M07 workflow',
        });
        await ctx.tx.leaveRequest.update({
          where: { id: req.id },
          data: {
            status: LeaveRequestStatus.CANCELLED,
            cancelledAtUtc: new Date(),
            cancelledByUserId: ctx.actorUserId,
            cancellationReason:
              ctx.comment ?? req.cancellationReason ?? 'Cancelled via approval workflow',
          },
        });
      } else if (
        ctx.status === 'REJECTED' ||
        ctx.status === 'RETURNED' ||
        ctx.status === 'CANCELLED'
      ) {
        await ctx.tx.leaveRequest.update({
          where: { id: req.id },
          data: { status: LeaveRequestStatus.APPROVED },
        });
      }
      await ctx.tx.auditLog.create({
        data: {
          actorUserId: ctx.actorUserId,
          moduleCode: 'M04',
          action: `LEAVE_CANCELLATION_${ctx.status}`,
          entityType: 'LeaveRequest',
          entityId: req.id,
          correlationId: ctx.correlationId,
          metadataJson: { requestCode: req.requestCode, outcome: ctx.status },
        },
      });
      return;
    }

    if (ctx.subjectType !== 'LeaveRequest') return;
    const req = await ctx.tx.leaveRequest.findUnique({
      where: { id: ctx.subjectId },
      include: { leaveType: true },
    });
    if (!req || req.status === LeaveRequestStatus.CANCELLED) return;

    await ctx.tx
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${req.employeeId}`}))`;
    const leaveYear = Number(req.startDateLocal.slice(0, 4));
    const days = Number(req.totalDays);

    if (ctx.status === 'APPROVED') {
      await this.releaseOrDeductInTx(ctx.tx, {
        employeeId: req.employeeId,
        departmentId: req.departmentId,
        leaveRequestId: req.id,
        requestCode: req.requestCode,
        leaveType: req.leaveType,
        year: leaveYear,
        days,
        mode: 'DEDUCT_RESERVED',
        actorUserId: ctx.actorUserId,
        reason: 'Final approval granted via M07 workflow',
      });
      await ctx.tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: LeaveRequestStatus.APPROVED,
          decidedAtUtc: new Date(),
        },
      });
    } else if (ctx.status === 'REJECTED') {
      await this.releaseOrDeductInTx(ctx.tx, {
        employeeId: req.employeeId,
        departmentId: req.departmentId,
        leaveRequestId: req.id,
        requestCode: req.requestCode,
        leaveType: req.leaveType,
        year: leaveYear,
        days,
        mode: 'RELEASE_RESERVED',
        actorUserId: ctx.actorUserId,
        reason: ctx.comment ?? 'Rejected via M07 workflow',
      });
      await ctx.tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: LeaveRequestStatus.REJECTED,
          decidedAtUtc: new Date(),
        },
      });
    } else if (ctx.status === 'RETURNED') {
      await ctx.tx.leaveRequest.update({
        where: { id: req.id },
        data: { status: LeaveRequestStatus.RETURNED },
      });
    } else if (ctx.status === 'CANCELLED') {
      await this.releaseOrDeductInTx(ctx.tx, {
        employeeId: req.employeeId,
        departmentId: req.departmentId,
        leaveRequestId: req.id,
        requestCode: req.requestCode,
        leaveType: req.leaveType,
        year: leaveYear,
        days,
        mode: 'RELEASE_RESERVED',
        actorUserId: ctx.actorUserId,
        reason: ctx.comment ?? 'Cancelled via M07 workflow',
      });
      await ctx.tx.leaveRequest.update({
        where: { id: req.id },
        data: {
          status: LeaveRequestStatus.CANCELLED,
          cancelledAtUtc: new Date(),
          cancelledByUserId: ctx.actorUserId,
          cancellationReason: ctx.comment ?? 'Cancelled via M07 workflow',
        },
      });
    }

    await ctx.tx.auditLog.create({
      data: {
        actorUserId: ctx.actorUserId,
        moduleCode: 'M04',
        action: `LEAVE_REQUEST_${ctx.status}`,
        entityType: 'LeaveRequest',
        entityId: req.id,
        correlationId: ctx.correlationId,
        metadataJson: {
          requestCode: req.requestCode,
          workflowOutcome: ctx.status,
          totalDays: days,
        },
      },
    });
  }

  async onAfterCommit(ctx: ApprovalWorkflowPostCommitContext): Promise<void> {
    if (ctx.subjectType !== 'LeaveRequest' && ctx.subjectType !== 'LeaveCancellationRequest')
      return;
    const req = await this.prisma.leaveRequest.findUnique({
      where: { id: ctx.subjectId },
      select: { requestCode: true, requesterUserId: true, departmentId: true },
    });
    if (!req) return;
    await this.cacheService.invalidatePrefix('master-dashboard:');
    this.sseService.emit({
      module: 'M04',
      event: `leave.request.${ctx.status.toLowerCase()}`,
      departmentId: req.departmentId,
    });
    await this.notifications.createForUser({
      userId: req.requesterUserId,
      moduleCode: 'M04',
      titleLo: `ຄຳຂໍລາພັກ ${req.requestCode}: ${ctx.status}`,
      titleEn: `Leave Request ${req.requestCode}: ${ctx.status}`,
      messageLo: `ສະຖານະຄຳຂໍລາພັກປ່ຽນເປັນ ${ctx.status}`,
      messageEn: `Leave request status updated to ${ctx.status}`,
      linkRoute: '/leave',
    });
  }

  async getRequestDetail(auth: AuthContext, requestId: string): Promise<LeaveRequestDetailDto> {
    const row = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: {
        ...REQUEST_ROW_INCLUDE,
        ledgerEntries: {
          include: { actorUser: { select: { displayNameLo: true, displayNameEn: true } } },
          orderBy: { createdAt: 'desc' },
        },
        workflowInstance: {
          include: {
            tasks: {
              include: {
                assignedApprover: { select: { displayNameLo: true, displayNameEn: true } },
              },
              orderBy: [{ submissionRound: 'desc' }, { stageOrder: 'asc' }],
            },
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Leave request not found.',
      });
    }
    this.assertCanReadOrMutateRequest(auth, row, 'leave:request:view');

    const base = this.toLeaveRequestRowDto(auth, row);
    const ledgerEntries: LeaveBalanceLedgerDto[] = row.ledgerEntries.map((l) => ({
      id: l.id,
      leaveBalanceId: l.leaveBalanceId,
      leaveRequestId: l.leaveRequestId,
      requestCode: row.requestCode,
      txType: l.txType as LeaveBalanceLedgerDto['txType'],
      deltaDays: Number(l.deltaDays),
      balanceAfterDays: Number(l.balanceAfterDays),
      reason: l.reason,
      actorDisplayName: l.actorUser ? l.actorUser.displayNameEn || l.actorUser.displayNameLo : null,
      createdAtUtc: l.createdAt.toISOString(),
    }));

    return {
      ...base,
      attachments: row.attachments.map((att) => ({
        id: att.id,
        fileObjectId: att.fileObject.id,
        originalName: att.fileObject.originalName,
        mimeType: att.fileObject.mimeType,
        sizeBytes: att.fileObject.sizeBytes,
        createdAtUtc: att.createdAt.toISOString(),
      })),
      ledgerEntries,
      workflowStatus: row.workflowInstance?.status ?? null,
      workflowTasks: (row.workflowInstance?.tasks ?? []).map((t) => ({
        id: t.id,
        stageKey: t.stepNameEn,
        stageOrder: t.stageOrder,
        status: t.status,
        assigneeDisplayName: t.assignedApprover
          ? t.assignedApprover.displayNameEn || t.assignedApprover.displayNameLo
          : null,
        decidedAtUtc: t.completedAtUtc ? t.completedAtUtc.toISOString() : null,
        comment: null,
      })),
    };
  }

  async downloadAttachment(
    auth: AuthContext,
    requestId: string,
    fileId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const reqRow = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      select: {
        id: true,
        employeeId: true,
        requesterUserId: true,
        departmentId: true,
      },
    });
    if (!reqRow) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Leave request not found.',
      });
    }
    this.assertCanReadOrMutateRequest(auth, reqRow, 'leave:request:view');

    const att = await this.prisma.leaveRequestAttachment.findFirst({
      where: { leaveRequestId: requestId, fileObjectId: fileId },
      include: { fileObject: true },
    });
    if (!att || att.fileObject.status !== FileObjectStatus.ACTIVE) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Attachment not found on this leave request.',
      });
    }
    const buffer = await this.storage.readObjectBuffer(att.fileObject.objectKey);
    return {
      buffer,
      mimeType: att.fileObject.mimeType,
      fileName: att.fileObject.originalName,
    };
  }

  async getApprovedLeavesForRange(
    employees: Pick<Employee, 'id' | 'employmentStatus'>[],
    fromDateStr: string,
    toDateStr: string,
  ): Promise<Map<string, ApprovedLeaveDayRecord>> {
    const map = new Map<string, ApprovedLeaveDayRecord>();
    if (employees.length === 0) return map;

    const empIds = employees.map((e) => e.id);
    const approvedRows = await this.prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        status: LeaveRequestStatus.APPROVED,
        employeeId: { in: empIds },
        startDateLocal: { lte: toDateStr },
        endDateLocal: { gte: fromDateStr },
      },
      include: {
        leaveType: {
          select: { code: true, nameLo: true, nameEn: true, allowHalfDay: true },
        },
      },
    });

    if (approvedRows.length === 0) return map;

    const holidays = await this.getHolidayDatesSet(this.prisma, fromDateStr, toDateStr, null);

    for (const req of approvedRows) {
      const calc = calculateLeaveDays({
        startDateLocal: req.startDateLocal,
        endDateLocal: req.endDateLocal,
        startPortion: req.startPortion as LeavePortionDto,
        endPortion: req.endPortion as LeavePortionDto,
        holidayDates: holidays,
        allowHalfDay: req.leaveType.allowHalfDay,
        includeNonWorkingDays: false,
      });

      for (const [dateStr, portion] of calc.portionByDate.entries()) {
        if (dateStr < fromDateStr || dateStr > toDateStr) continue;
        map.set(buildLeaveLookupKey(req.employeeId, dateStr), {
          employeeId: req.employeeId,
          leaveDate: dateStr,
          leaveTypeCode: req.leaveType.code,
          leaveTypeNameLo: req.leaveType.nameLo,
          leaveTypeNameEn: req.leaveType.nameEn,
          portion,
          sourceReferenceId: req.id,
        });
      }
    }

    return map;
  }

  assertCanReadOrMutateRequest(
    auth: AuthContext,
    row: { employeeId: string; requesterUserId: string; departmentId: string },
    permissionCode: string,
  ): void {
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    if (isSuperAdmin) return;
    if (
      row.requesterUserId === auth.userId ||
      (auth.employeeId && row.employeeId === auth.employeeId)
    ) {
      return;
    }

    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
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
      message: 'Access denied to leave request outside your authorized scope.',
    });
  }

  toLeaveRequestRowDto(auth: AuthContext, row: RequestWithRelations): LeaveRequestRowDto {
    const isOwn =
      row.requesterUserId === auth.userId ||
      Boolean(auth.employeeId && row.employeeId === auth.employeeId);
    const isPending = row.status === LeaveRequestStatus.PENDING_APPROVAL;
    const approveGrant = auth.permissionMap.get('leave:request:approve');
    const isApprovePerm = auth.roleCodes.includes('SUPER_ADMIN') || Boolean(approveGrant);
    const canDeptApprove =
      auth.roleCodes.includes('SUPER_ADMIN') ||
      approveGrant?.dataScope === 'GLOBAL' ||
      (approveGrant?.dataScope === 'DEPARTMENT' &&
        approveGrant.departmentScopeIds.includes(row.departmentId));

    return {
      id: row.id,
      requestCode: row.requestCode,
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      employeeNameLo: row.employee.fullNameLo,
      employeeNameEn: row.employee.fullNameEn,
      departmentId: row.department.id,
      departmentCode: row.department.code,
      departmentNameLo: row.department.nameLo,
      departmentNameEn: row.department.nameEn,
      leaveTypeId: row.leaveType.id,
      leaveTypeCode: row.leaveType.code,
      leaveTypeNameLo: row.leaveType.nameLo,
      leaveTypeNameEn: row.leaveType.nameEn,
      isPaid: row.leaveType.isPaid,
      startDateLocal: row.startDateLocal,
      endDateLocal: row.endDateLocal,
      startPortion: row.startPortion as LeavePortionDto,
      endPortion: row.endPortion as LeavePortionDto,
      totalDays: Number(row.totalDays),
      reasonLo: row.reasonLo,
      reasonEn: row.reasonEn,
      delegateEmployeeId: row.delegateEmployeeId,
      delegateEmployeeNameLo: row.delegateEmployee?.fullNameLo ?? null,
      delegateEmployeeNameEn: row.delegateEmployee?.fullNameEn ?? null,
      handoverNotes: row.handoverNotes ?? null,
      status: row.status as LeaveRequestRowDto['status'],
      workflowInstanceId: row.workflowInstanceId ?? null,
      cancellationWorkflowInstanceId: row.cancellationWorkflowInstanceId ?? null,
      submittedAtUtc: row.submittedAtUtc ? row.submittedAtUtc.toISOString() : null,
      decidedAtUtc: row.decidedAtUtc ? row.decidedAtUtc.toISOString() : null,
      cancelledAtUtc: row.cancelledAtUtc ? row.cancelledAtUtc.toISOString() : null,
      cancellationReason: row.cancellationReason ?? null,
      attachmentsCount: row.attachments.length,
      createdAtUtc: row.createdAt.toISOString(),
      canApprove: isPending && isApprovePerm && canDeptApprove && !isOwn,
      canCancel:
        (row.status === LeaveRequestStatus.DRAFT ||
          row.status === LeaveRequestStatus.RETURNED ||
          row.status === LeaveRequestStatus.PENDING_APPROVAL ||
          row.status === LeaveRequestStatus.APPROVED) &&
        (isOwn ||
          auth.roleCodes.includes('SUPER_ADMIN') ||
          auth.permissionMap.has('leave:policy:manage')),
    };
  }

  toLeaveTypeDto(row: {
    id: string;
    code: string;
    nameLo: string;
    nameEn: string;
    descriptionLo: string | null;
    descriptionEn: string | null;
    isPaid: boolean;
    allowHalfDay: boolean;
    isDeductible: boolean;
    requiresAttachment: boolean;
    attachmentRequiredAfterDays: number | null;
    defaultAnnualQuotaDays: Prisma.Decimal;
    maxCarryoverDays: Prisma.Decimal;
    accrualMode: LeaveAccrualMode;
    minAdvanceDays: number;
    sortOrder: number;
    isPlaceholder: boolean;
    isActive: boolean;
  }): LeaveTypeDto {
    return {
      id: row.id,
      code: row.code,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      descriptionLo: row.descriptionLo,
      descriptionEn: row.descriptionEn,
      isPaid: row.isPaid,
      allowHalfDay: row.allowHalfDay,
      isDeductible: row.isDeductible,
      requiresAttachment: row.requiresAttachment,
      attachmentRequiredAfterDays: row.attachmentRequiredAfterDays,
      defaultAnnualQuotaDays: Number(row.defaultAnnualQuotaDays),
      maxCarryoverDays: Number(row.maxCarryoverDays),
      accrualMode: row.accrualMode as LeaveTypeDto['accrualMode'],
      minAdvanceDays: row.minAdvanceDays,
      sortOrder: row.sortOrder,
      isPlaceholder: row.isPlaceholder,
      isActive: row.isActive,
    };
  }

  toLeavePolicyDto(row: {
    id: string;
    code: string;
    leaveTypeId: string;
    departmentId: string | null;
    nameLo: string;
    nameEn: string;
    annualQuotaDays: Prisma.Decimal;
    accrualMode: LeaveAccrualMode;
    maxCarryoverDays: Prisma.Decimal;
    minTenureMonths: number;
    requiresAttachmentAfterDays: number | null;
    effectiveFromYear: number;
    carryoverExpiryMonth: number | null;
    carryoverExpiryDay: number | null;
    entitlementExpiresOn: string | null;
    isPlaceholder: boolean;
    isApprovedPolicy: boolean;
    approvedAtUtc: Date | null;
    isActive: boolean;
    leaveType: { code: string; nameLo: string; nameEn: string };
    department: { code: string; nameLo: string; nameEn: string } | null;
  }): LeavePolicyDto {
    return {
      id: row.id,
      code: row.code,
      leaveTypeId: row.leaveTypeId,
      leaveTypeCode: row.leaveType.code,
      leaveTypeNameLo: row.leaveType.nameLo,
      leaveTypeNameEn: row.leaveType.nameEn,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      departmentNameLo: row.department?.nameLo ?? null,
      departmentNameEn: row.department?.nameEn ?? null,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      annualQuotaDays: Number(row.annualQuotaDays),
      accrualMode: row.accrualMode as LeavePolicyDto['accrualMode'],
      maxCarryoverDays: Number(row.maxCarryoverDays),
      minTenureMonths: row.minTenureMonths,
      requiresAttachmentAfterDays: row.requiresAttachmentAfterDays,
      effectiveFromYear: row.effectiveFromYear,
      carryoverExpiryMonth: row.carryoverExpiryMonth ?? null,
      carryoverExpiryDay: row.carryoverExpiryDay ?? null,
      entitlementExpiresOn: row.entitlementExpiresOn ?? null,
      isPlaceholder: row.isPlaceholder,
      isApprovedPolicy: row.isApprovedPolicy,
      approvedAtUtc: row.approvedAtUtc ? row.approvedAtUtc.toISOString() : null,
      isActive: row.isActive,
    };
  }

  toLeaveBalanceDto(row: {
    id: string;
    employeeId: string;
    year: number;
    entitledDays: Prisma.Decimal;
    carriedOverDays: Prisma.Decimal;
    accruedDays: Prisma.Decimal;
    adjustedDays: Prisma.Decimal;
    expiredDays: Prisma.Decimal;
    pendingDays: Prisma.Decimal;
    usedDays: Prisma.Decimal;
    expiresAtLocal: string | null;
    carryoverExpiresAtLocal: string | null;
    updatedAt: Date;
    employee: {
      id: string;
      employeeCode: string;
      fullNameLo: string;
      fullNameEn: string;
      department: { id: string; code: string; nameLo: string; nameEn: string };
    };
    leaveType: {
      id: string;
      code: string;
      nameLo: string;
      nameEn: string;
      isDeductible: boolean;
      allowHalfDay: boolean;
      requiresAttachment: boolean;
      attachmentRequiredAfterDays: number | null;
    };
  }): LeaveBalanceDto {
    const entitledDays = Number(row.entitledDays);
    const carriedOverDays = Number(row.carriedOverDays);
    const accruedDays = Number(row.accruedDays);
    const adjustedDays = Number(row.adjustedDays);
    const expiredDays = Number(row.expiredDays);
    const pendingDays = Number(row.pendingDays);
    const usedDays = Number(row.usedDays);
    return {
      id: row.id,
      employeeId: row.employee.id,
      employeeCode: row.employee.employeeCode,
      employeeNameLo: row.employee.fullNameLo,
      employeeNameEn: row.employee.fullNameEn,
      departmentId: row.employee.department.id,
      departmentCode: row.employee.department.code,
      departmentNameLo: row.employee.department.nameLo,
      departmentNameEn: row.employee.department.nameEn,
      leaveTypeId: row.leaveType.id,
      leaveTypeCode: row.leaveType.code,
      leaveTypeNameLo: row.leaveType.nameLo,
      leaveTypeNameEn: row.leaveType.nameEn,
      isDeductible: row.leaveType.isDeductible,
      allowHalfDay: row.leaveType.allowHalfDay,
      requiresAttachment: row.leaveType.requiresAttachment,
      attachmentRequiredAfterDays: row.leaveType.attachmentRequiredAfterDays,
      year: row.year,
      entitledDays,
      carriedOverDays,
      accruedDays,
      adjustedDays,
      expiredDays,
      pendingDays,
      usedDays,
      availableDays: computeAvailableBalanceDays({
        entitledDays,
        carriedOverDays,
        accruedDays,
        adjustedDays,
        expiredDays,
        pendingDays,
        usedDays,
      }),
      expiresAtLocal: row.expiresAtLocal ?? null,
      carryoverExpiresAtLocal: row.carryoverExpiresAtLocal ?? null,
      updatedAtUtc: row.updatedAt.toISOString(),
    };
  }

  async approvePolicy(
    auth: AuthContext,
    policyId: string,
    correlationId: string,
  ): Promise<LeavePolicyDto> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const current = await tx.leavePolicy.findUnique({ where: { id: policyId } });
      if (!current) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Leave policy not found.',
        });
      }
      const updated = await tx.leavePolicy.update({
        where: { id: policyId },
        data: {
          isApprovedPolicy: true,
          isPlaceholder: false,
          approvedByUserId: auth.userId,
          approvedAtUtc: new Date(),
          isActive: true,
        },
        include: {
          leaveType: { select: { code: true, nameLo: true, nameEn: true } },
          department: { select: { code: true, nameLo: true, nameEn: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_POLICY_APPROVED',
          entityType: 'LeavePolicy',
          entityId: updated.id,
          correlationId,
          metadataJson: { code: updated.code },
        },
      });
      return updated;
    });
    this.sseService.emit({ module: 'M04', event: 'leave.policy.updated' });
    return this.toLeavePolicyDto(saved);
  }

  async requestCancellation(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveRequestDetailDto> {
    const dto = cancelLeaveRequestSchema.parse(rawBody);
    const current = await this.prisma.leaveRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: REQUEST_ROW_INCLUDE,
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Leave request not found.',
      });
    }
    this.assertCanReadOrMutateRequest(
      auth,
      current,
      auth.permissionMap.has('leave:request:cancel')
        ? 'leave:request:cancel'
        : 'leave:request:create',
    );
    if (current.status !== LeaveRequestStatus.APPROVED) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message:
          'Cancellation workflow applies only to APPROVED requests; use cancel directly otherwise.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${current.employeeId}`}))`;
      const fresh = await tx.leaveRequest.findUniqueOrThrow({ where: { id: current.id } });
      if (fresh.status !== LeaveRequestStatus.APPROVED) {
        throw new ConflictException({
          code: 'CONFLICT_STATE',
          message: `Leave request is already in status ${fresh.status}.`,
        });
      }
      const wf = await this.approvalEngine.startWorkflowInTx(tx, {
        requestType: ApprovalRequestType.LEAVE_REQUEST,
        definitionCode: 'WF_LEAVE_CANCELLATION_DEFAULT',
        subjectType: 'LeaveCancellationRequest',
        subjectId: current.id,
        subjectCode: `${current.requestCode}-CANCEL`,
        titleLo: `ຂໍຍົກເລີກການລາ ${current.requestCode}`,
        titleEn: `Leave Cancellation Request ${current.requestCode}`,
        summaryLo: dto.reason,
        summaryEn: dto.reason,
        departmentId: current.departmentId,
        requesterUserId: auth.userId,
        requesterEmployeeId: current.employeeId,
        contextJson: { totalDays: Number(current.totalDays), reason: dto.reason },
        correlationId,
      });
      await tx.leaveRequest.update({
        where: { id: current.id },
        data: {
          status: LeaveRequestStatus.CANCELLATION_PENDING,
          cancellationReason: dto.reason,
          cancellationWorkflowInstanceId: wf.instance.id,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_CANCELLATION_REQUESTED',
          entityType: 'LeaveRequest',
          entityId: current.id,
          correlationId,
          metadataJson: { requestCode: current.requestCode, reason: dto.reason },
        },
      });
    });

    this.sseService.emit({
      module: 'M04',
      event: 'leave.request.updated',
      departmentId: current.departmentId,
    });
    return this.getRequestDetail(auth, current.id);
  }

  async listEntitlements(
    auth: AuthContext,
    params: { year?: number; employeeId?: string; departmentId?: string } = {},
  ): Promise<LeaveEntitlementDto[]> {
    const year = params.year ?? Number(getTodayVientianeDateStr().slice(0, 4));
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      params.departmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

    let employeeWhere: Prisma.EmployeeWhereInput = { deletedAt: null };
    if (params.employeeId) {
      if (params.employeeId !== auth.employeeId && !isSuperAdmin && appliedScope === 'OWN') {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.ownScopeDenied',
          message: 'Cannot read another employee leave entitlements under OWN scope.',
        });
      }
      employeeWhere = { ...employeeWhere, id: params.employeeId };
    } else if (!isSuperAdmin) {
      if (appliedScope === 'DEPARTMENT') {
        employeeWhere = {
          ...employeeWhere,
          departmentId: allowedDepartmentIds ? { in: allowedDepartmentIds } : undefined,
        };
      } else if (appliedScope === 'OWN') {
        if (!auth.employeeId) return [];
        employeeWhere = { ...employeeWhere, id: auth.employeeId };
      }
    }
    if (params.departmentId) {
      employeeWhere = { ...employeeWhere, departmentId: params.departmentId };
    }

    const rows = await this.prisma.leaveEntitlement.findMany({
      where: { year, employee: employeeWhere },
      include: {
        employee: {
          select: {
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            department: { select: { code: true } },
          },
        },
        leaveType: { select: { code: true, nameLo: true, nameEn: true } },
      },
      orderBy: [{ employee: { employeeCode: 'asc' } }, { year: 'desc' }],
    });

    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      employeeNameLo: r.employee.fullNameLo,
      employeeNameEn: r.employee.fullNameEn,
      departmentCode: r.employee.department.code,
      leaveTypeId: r.leaveTypeId,
      leaveTypeCode: r.leaveType.code,
      leaveTypeNameLo: r.leaveType.nameLo,
      leaveTypeNameEn: r.leaveType.nameEn,
      leavePolicyId: r.leavePolicyId,
      year: r.year,
      entitledDays: Number(r.entitledDays),
      carriedOverDays: Number(r.carriedOverDays),
      expiredDays: Number(r.expiredDays),
      validFromLocal: r.validFromLocal,
      expiresAtLocal: r.expiresAtLocal,
      status: r.status,
      note: r.note,
      createdAtUtc: r.createdAt.toISOString(),
    }));
  }

  async createEntitlement(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<LeaveEntitlementDto> {
    const dto = createLeaveEntitlementSchema.parse(rawBody);
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:policy:manage',
    );
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      include: { department: { select: { code: true } } },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    if (allowedDepartmentIds && !allowedDepartmentIds.includes(emp.departmentId)) {
      throw new ForbiddenException({
        code: 'RBAC_DEPARTMENT_DENIED',
        messageKey: 'errors.rbac.departmentScopeDenied',
        message: 'Employee outside authorized department scope.',
      });
    }
    const lt = await this.prisma.leaveType.findUnique({ where: { id: dto.leaveTypeId } });
    if (!lt) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Leave type not found.' });
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${emp.id}`}))`;
      const ent = await tx.leaveEntitlement.upsert({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year: dto.year,
          },
        },
        update: {
          leavePolicyId: dto.leavePolicyId ?? null,
          entitledDays: dto.entitledDays,
          carriedOverDays: dto.carriedOverDays,
          validFromLocal: dto.validFromLocal,
          expiresAtLocal: dto.expiresAtLocal ?? null,
          grantedByUserId: auth.userId,
          status: 'ACTIVE',
          note: dto.note ?? null,
        },
        create: {
          employeeId: emp.id,
          leaveTypeId: lt.id,
          leavePolicyId: dto.leavePolicyId ?? null,
          year: dto.year,
          entitledDays: dto.entitledDays,
          carriedOverDays: dto.carriedOverDays,
          expiredDays: 0,
          validFromLocal: dto.validFromLocal,
          expiresAtLocal: dto.expiresAtLocal ?? null,
          grantedByUserId: auth.userId,
          status: 'ACTIVE',
          note: dto.note ?? null,
        },
      });

      const existingBal = await tx.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year: dto.year,
          },
        },
      });
      if (existingBal) {
        const nextAvail = computeAvailableBalanceDays({
          entitledDays: dto.entitledDays,
          carriedOverDays: dto.carriedOverDays,
          accruedDays: Number(existingBal.accruedDays),
          adjustedDays: Number(existingBal.adjustedDays),
          expiredDays: Number(existingBal.expiredDays),
          pendingDays: Number(existingBal.pendingDays),
          usedDays: Number(existingBal.usedDays),
        });
        await tx.leaveBalance.update({
          where: { id: existingBal.id },
          data: {
            entitledDays: dto.entitledDays,
            carriedOverDays: dto.carriedOverDays,
            expiresAtLocal: dto.expiresAtLocal ?? existingBal.expiresAtLocal,
          },
        });
        await tx.leaveBalanceLedger.create({
          data: {
            leaveBalanceId: existingBal.id,
            txType: LeaveLedgerTxType.GRANT,
            deltaDays:
              dto.entitledDays +
              dto.carriedOverDays -
              Number(existingBal.entitledDays) -
              Number(existingBal.carriedOverDays),
            balanceAfterDays: nextAvail,
            reason: dto.note ?? `Updated ${dto.year} entitlement`,
            actorUserId: auth.userId,
          },
        });
      } else {
        const createdBal = await tx.leaveBalance.create({
          data: {
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year: dto.year,
            entitledDays: dto.entitledDays,
            carriedOverDays: dto.carriedOverDays,
            accruedDays: 0,
            adjustedDays: 0,
            expiredDays: 0,
            pendingDays: 0,
            usedDays: 0,
            expiresAtLocal: dto.expiresAtLocal ?? `${dto.year}-12-31`,
          },
        });
        await tx.leaveBalanceLedger.create({
          data: {
            leaveBalanceId: createdBal.id,
            txType: LeaveLedgerTxType.GRANT,
            deltaDays: dto.entitledDays + dto.carriedOverDays,
            balanceAfterDays: dto.entitledDays + dto.carriedOverDays,
            reason: dto.note ?? `Granted ${dto.year} entitlement (${lt.code})`,
            actorUserId: auth.userId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'LEAVE_ENTITLEMENT_GRANTED',
          entityType: 'LeaveEntitlement',
          entityId: ent.id,
          correlationId,
          metadataJson: { employeeId: emp.id, year: dto.year, entitledDays: dto.entitledDays },
        },
      });
      return ent;
    });

    this.sseService.emit({ module: 'M04', event: 'leave.balance.updated' });
    return {
      id: saved.id,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeNameLo: emp.fullNameLo,
      employeeNameEn: emp.fullNameEn,
      departmentCode: emp.department.code,
      leaveTypeId: lt.id,
      leaveTypeCode: lt.code,
      leaveTypeNameLo: lt.nameLo,
      leaveTypeNameEn: lt.nameEn,
      leavePolicyId: saved.leavePolicyId,
      year: saved.year,
      entitledDays: Number(saved.entitledDays),
      carriedOverDays: Number(saved.carriedOverDays),
      expiredDays: Number(saved.expiredDays),
      validFromLocal: saved.validFromLocal,
      expiresAtLocal: saved.expiresAtLocal,
      status: saved.status,
      note: saved.note,
      createdAtUtc: saved.createdAt.toISOString(),
    };
  }

  async expireEntitlementsSweep(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ expiredCount: number; asOfDateLocal: string }> {
    const dto = expireLeaveEntitlementsSchema.parse(rawBody ?? {});
    const asOfDateLocal = dto.asOfDateLocal ?? getTodayVientianeDateStr();
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:policy:manage',
    );

    const dueRows = await this.prisma.leaveEntitlement.findMany({
      where: {
        status: 'ACTIVE',
        expiresAtLocal: { lt: asOfDateLocal },
        ...(dto.year ? { year: dto.year } : {}),
        ...(allowedDepartmentIds
          ? { employee: { departmentId: { in: allowedDepartmentIds } } }
          : {}),
      },
    });

    let expiredCount = 0;
    for (const ent of dueRows) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m04-leave:${ent.employeeId}`}))`;
        const fresh = await tx.leaveEntitlement.findUnique({ where: { id: ent.id } });
        if (!fresh || fresh.status !== 'ACTIVE') return;

        const bal = await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: fresh.employeeId,
              leaveTypeId: fresh.leaveTypeId,
              year: fresh.year,
            },
          },
        });
        let expirableDays = 0;
        if (bal) {
          const avail = computeAvailableBalanceDays({
            entitledDays: Number(bal.entitledDays),
            carriedOverDays: Number(bal.carriedOverDays),
            accruedDays: Number(bal.accruedDays),
            adjustedDays: Number(bal.adjustedDays),
            expiredDays: Number(bal.expiredDays),
            pendingDays: Number(bal.pendingDays),
            usedDays: Number(bal.usedDays),
          });
          expirableDays = Math.max(0, Number(avail.toFixed(2)));
          const nextExpired = Number((Number(bal.expiredDays) + expirableDays).toFixed(2));
          await tx.leaveBalance.update({
            where: { id: bal.id },
            data: { expiredDays: nextExpired },
          });
          if (expirableDays > 0) {
            await tx.leaveBalanceLedger.create({
              data: {
                leaveBalanceId: bal.id,
                txType: LeaveLedgerTxType.EXPIRE,
                deltaDays: -expirableDays,
                balanceAfterDays: 0,
                reason: `Entitlement expired as of ${asOfDateLocal} (expiresAtLocal=${fresh.expiresAtLocal})`,
                actorUserId: auth.userId,
              },
            });
          }
        }
        await tx.leaveEntitlement.update({
          where: { id: fresh.id },
          data: { status: 'EXPIRED', expiredDays: expirableDays },
        });
        await tx.auditLog.create({
          data: {
            actorUserId: auth.userId,
            actorRole: auth.roleCodes[0] ?? null,
            moduleCode: 'M04',
            action: 'LEAVE_ENTITLEMENT_EXPIRED',
            entityType: 'LeaveEntitlement',
            entityId: fresh.id,
            correlationId,
            metadataJson: { asOfDateLocal, expiredDays: expirableDays },
          },
        });
        expiredCount += 1;
      });
    }

    this.sseService.emit({ module: 'M04', event: 'leave.balance.updated' });
    return { expiredCount, asOfDateLocal };
  }

  async listTransactions(
    auth: AuthContext,
    params: { employeeId?: string; departmentId?: string; limit?: number } = {},
  ): Promise<LeaveBalanceLedgerDto[]> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      params.departmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    let empWhere: Prisma.EmployeeWhereInput = { deletedAt: null };
    if (params.employeeId) {
      if (params.employeeId !== auth.employeeId && !isSuperAdmin && appliedScope === 'OWN') {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          messageKey: 'errors.rbac.ownScopeDenied',
          message: 'Cannot access another employee ledger under OWN scope.',
        });
      }
      empWhere = { ...empWhere, id: params.employeeId };
    } else if (!isSuperAdmin) {
      if (appliedScope === 'DEPARTMENT') {
        empWhere = {
          ...empWhere,
          departmentId: allowedDepartmentIds ? { in: allowedDepartmentIds } : undefined,
        };
      } else if (appliedScope === 'OWN') {
        if (!auth.employeeId) return [];
        empWhere = { ...empWhere, id: auth.employeeId };
      }
    }
    if (params.departmentId) {
      empWhere = { ...empWhere, departmentId: params.departmentId };
    }

    const rows = await this.prisma.leaveBalanceLedger.findMany({
      where: { leaveBalance: { employee: empWhere } },
      include: {
        leaveRequest: { select: { requestCode: true } },
        actorUser: { select: { displayNameLo: true, displayNameEn: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(200, params.limit ?? 50),
    });
    return rows.map((l) => ({
      id: l.id,
      leaveBalanceId: l.leaveBalanceId,
      leaveRequestId: l.leaveRequestId,
      requestCode: l.leaveRequest?.requestCode ?? null,
      txType: l.txType as LeaveBalanceLedgerDto['txType'],
      deltaDays: Number(l.deltaDays),
      balanceAfterDays: Number(l.balanceAfterDays),
      reason: l.reason,
      actorDisplayName: l.actorUser ? l.actorUser.displayNameEn || l.actorUser.displayNameLo : null,
      createdAtUtc: l.createdAt.toISOString(),
    }));
  }

  async listHolidayCalendars(year?: number): Promise<HolidayCalendarDto[]> {
    const rows = await this.prisma.holidayCalendar.findMany({
      where: year ? { year } : undefined,
      include: {
        department: { select: { code: true } },
        _count: { select: { holidays: true } },
      },
      orderBy: [{ year: 'desc' }, { code: 'asc' }],
    });
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      year: c.year,
      nameLo: c.nameLo,
      nameEn: c.nameEn,
      departmentId: c.departmentId,
      departmentCode: c.department?.code ?? null,
      timezone: c.timezone,
      isDefault: c.isDefault,
      isActive: c.isActive,
      holidaysCount: c._count.holidays,
    }));
  }

  async createHolidayCalendar(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HolidayCalendarDto> {
    const dto = createHolidayCalendarSchema.parse(rawBody);
    const saved = await this.prisma.$transaction(async (tx) => {
      const dup = await tx.holidayCalendar.findUnique({ where: { code: dto.code } });
      if (dup) {
        throw new ConflictException({
          code: 'DUPLICATE_RESOURCE',
          message: `Holiday calendar "${dto.code}" already exists.`,
        });
      }
      const created = await tx.holidayCalendar.create({
        data: {
          code: dto.code,
          year: dto.year,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          departmentId: dto.departmentId ?? null,
          timezone: 'Asia/Vientiane',
          isDefault: dto.isDefault,
          isActive: dto.isActive,
        },
        include: {
          department: { select: { code: true } },
          _count: { select: { holidays: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M04',
          action: 'HOLIDAY_CALENDAR_CREATED',
          entityType: 'HolidayCalendar',
          entityId: created.id,
          correlationId,
          metadataJson: { code: created.code, year: created.year },
        },
      });
      return created;
    });
    return {
      id: saved.id,
      code: saved.code,
      year: saved.year,
      nameLo: saved.nameLo,
      nameEn: saved.nameEn,
      departmentId: saved.departmentId,
      departmentCode: saved.department?.code ?? null,
      timezone: saved.timezone,
      isDefault: saved.isDefault,
      isActive: saved.isActive,
      holidaysCount: saved._count.holidays,
    };
  }

  async getPayrollIntegrationRecords(
    auth: AuthContext,
    params: { from: string; to: string; departmentId?: string },
  ): Promise<PayrollLeaveIntegrationRecordDto[]> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'leave:request:view',
      params.departmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    let deptWhere: Prisma.LeaveRequestWhereInput = {};
    if (params.departmentId) {
      deptWhere = { departmentId: params.departmentId };
    } else if (!isSuperAdmin && appliedScope === 'DEPARTMENT') {
      deptWhere = { departmentId: { in: allowedDepartmentIds ?? [] } };
    } else if (!isSuperAdmin && appliedScope === 'OWN') {
      deptWhere = { employeeId: auth.employeeId ?? '00000000-0000-0000-0000-000000000000' };
    }

    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        deletedAt: null,
        status: LeaveRequestStatus.APPROVED,
        ...deptWhere,
        startDateLocal: { lte: params.to },
        endDateLocal: { gte: params.from },
      },
      include: {
        employee: { select: { employeeCode: true } },
        department: { select: { code: true } },
        leaveType: { select: { code: true, isPaid: true } },
      },
      orderBy: [{ startDateLocal: 'asc' }, { requestCode: 'asc' }],
    });

    return rows.map((r) => ({
      requestId: r.id,
      requestCode: r.requestCode,
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      departmentCode: r.department.code,
      leaveTypeCode: r.leaveType.code,
      isPaid: r.leaveType.isPaid,
      startDateLocal: r.startDateLocal,
      endDateLocal: r.endDateLocal,
      totalDays: Number(r.totalDays),
      ratePolicyStatus: 'CONFIGURED_BY_LEAVE_TYPE',
    }));
  }
}

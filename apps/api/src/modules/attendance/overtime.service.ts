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
  DataScope,
  OvertimeCategory,
  OvertimeRequestStatus,
  Prisma,
  WorkflowInstanceStatus,
} from '@moffice/database';
import type {
  Locale,
  OvertimeCategoryDto,
  OvertimeDashboardPayload,
  OvertimePayrollIntegrationRecordDto,
  OvertimeRequestRowDto,
} from '@moffice/types';
import {
  cancelLeaveRequestSchema,
  createOvertimeRequestSchema,
  overtimeDashboardQuerySchema,
  overtimeDecisionSchema,
  overtimeExportSchema,
  updateOvertimeRequestSchema,
  verifyOvertimeSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
  ApprovalWorkflowPostCommitContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import { NotificationsService } from '../platform-ui/notifications.service';
import {
  doesHolidayMatchDate,
  getIsoWeekday,
  parseDateOnlyUtc,
  vientianeLocalToUtc,
} from './attendance-calculator';

const OVERTIME_INCLUDE = {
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
} satisfies Prisma.OvertimeRequestInclude;

type OvertimeWithRelations = Prisma.OvertimeRequestGetPayload<{
  include: typeof OVERTIME_INCLUDE;
}>;

export function parseHhMmMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export function doMinutesRangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

@Injectable()
export class OvertimeService implements ApprovalSubjectHandler, OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('OvertimeRequest', this);
  }

  private async nextRequestCodeInTx(tx: Prisma.TransactionClient, year: string): Promise<string> {
    const prefix = `OT-${year}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m03-ot-seq:${prefix}`}))`;
    const latest = await tx.overtimeRequest.findFirst({
      where: { requestCode: { startsWith: prefix } },
      orderBy: { requestCode: 'desc' },
      select: { requestCode: true },
    });
    const seq = latest ? Number.parseInt(latest.requestCode.slice(prefix.length), 10) + 1 : 1;
    const safeSeq = Number.isFinite(seq) && seq > 0 ? seq : 1;
    return `${prefix}${String(safeSeq).padStart(5, '0')}`;
  }

  private buildScopeClause(params: {
    auth: AuthContext;
    appliedScope: DataScope;
    allowedDepartmentIds: string[] | null;
    scopeView: 'ALL' | 'MY' | 'DEPARTMENT';
    requestedDepartmentId?: string;
  }): Prisma.OvertimeRequestWhereInput {
    const isSuperAdmin = params.auth.roleCodes.includes('SUPER_ADMIN');
    const ownClause: Prisma.OvertimeRequestWhereInput = {
      OR: [
        { requesterUserId: params.auth.userId },
        ...(params.auth.employeeId ? [{ employeeId: params.auth.employeeId }] : []),
      ],
    };

    if (params.scopeView === 'MY') return ownClause;
    if (params.requestedDepartmentId) return { departmentId: params.requestedDepartmentId };

    if (isSuperAdmin || params.appliedScope === 'GLOBAL') {
      if (params.scopeView === 'DEPARTMENT' && params.auth.departmentId) {
        return { departmentId: params.auth.departmentId };
      }
      return {};
    }

    if (params.appliedScope === 'DEPARTMENT') {
      return {
        OR: [{ departmentId: { in: params.allowedDepartmentIds ?? [] } }, ...(ownClause.OR ?? [])],
      };
    }

    return ownClause;
  }

  private assertCanReadOrMutate(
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
      message: 'Access denied to overtime request outside your authorized scope.',
    });
  }

  private async resolveTargetEmployee(
    auth: AuthContext,
    requestedEmployeeId?: string,
  ): Promise<{ id: string; departmentId: string; fullNameLo: string; fullNameEn: string }> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'overtime:request:create',
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const targetEmpId = requestedEmployeeId ?? auth.employeeId;
    if (!targetEmpId) {
      throw new UnprocessableEntityException({
        code: 'NO_EMPLOYEE_LINKED',
        message: 'Current user account is not linked to an employee profile.',
      });
    }
    if (
      requestedEmployeeId &&
      requestedEmployeeId !== auth.employeeId &&
      !isSuperAdmin &&
      appliedScope === 'OWN'
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'You can only create overtime requests for your own employee record.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: targetEmpId, deletedAt: null },
      select: { id: true, departmentId: true, fullNameLo: true, fullNameEn: true },
    });
    if (!emp) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Target employee not found.',
      });
    }

    if (
      emp.id !== auth.employeeId &&
      !isSuperAdmin &&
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

  private async validateScheduleAndOverlapInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      departmentId: string;
      overtimeDateLocal: string;
      startTimeLocal: string;
      endTimeLocal: string;
      requestedMinutes: number;
      requestedCategory: OvertimeCategory;
      excludeRequestId?: string;
    },
  ): Promise<OvertimeCategory> {
    const startMins = parseHhMmMinutes(params.startTimeLocal);
    const endMins = parseHhMmMinutes(params.endTimeLocal);
    if (endMins <= startMins || params.requestedMinutes <= 0 || params.requestedMinutes > 960) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Overtime end time must be after start time and duration within 1..960 minutes.',
      });
    }

    // 1. Overlapping OT check on same date
    const existing = await tx.overtimeRequest.findMany({
      where: {
        employeeId: params.employeeId,
        deletedAt: null,
        overtimeDateLocal: params.overtimeDateLocal,
        id: params.excludeRequestId ? { not: params.excludeRequestId } : undefined,
        status: {
          in: [
            OvertimeRequestStatus.PENDING_APPROVAL,
            OvertimeRequestStatus.RETURNED,
            OvertimeRequestStatus.APPROVED,
          ],
        },
      },
      select: {
        requestCode: true,
        startTimeLocal: true,
        endTimeLocal: true,
      },
    });

    for (const item of existing) {
      const exStart = parseHhMmMinutes(item.startTimeLocal);
      const exEnd = parseHhMmMinutes(item.endTimeLocal);
      if (doMinutesRangesOverlap(startMins, endMins, exStart, exEnd)) {
        throw new ConflictException({
          code: 'OVERTIME_OVERLAP_CONFLICT',
          message: `Overtime window overlaps existing ${item.requestCode} (${item.startTimeLocal}–${item.endTimeLocal}).`,
        });
      }
    }

    // 2. Check Holiday & WorkSchedule shift conflict
    const targetDate = parseDateOnlyUtc(params.overtimeDateLocal);
    const holidays = await tx.holiday.findMany({
      where: { isActive: true },
      select: {
        holidayDate: true,
        scope: true,
        departmentId: true,
        isPaid: true,
        isRecurring: true,
        isActive: true,
      },
    });
    const isHoliday = holidays.some((h) =>
      doesHolidayMatchDate(h, params.overtimeDateLocal, params.departmentId),
    );

    const empShift = await tx.employeeShift.findFirst({
      where: {
        employeeId: params.employeeId,
        effectiveFrom: { lte: targetDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: targetDate } }],
      },
      orderBy: { effectiveFrom: 'desc' },
      include: { workSchedule: true, shift: true },
    });

    const schedule =
      empShift?.workSchedule ??
      (await tx.workSchedule.findFirst({
        where: {
          deletedAt: null,
          isActive: true,
          OR: [{ departmentId: params.departmentId }, { isDefault: true }],
        },
        orderBy: { isDefault: 'asc' },
      }));
    const shift =
      empShift?.shift ??
      (schedule
        ? await tx.shift.findFirst({
            where: { workScheduleId: schedule.id, deletedAt: null, isActive: true },
            orderBy: { createdAt: 'asc' },
          })
        : null);

    const workingDays = Array.isArray(schedule?.workingDaysJson)
      ? (schedule!.workingDaysJson as number[])
      : [1, 2, 3, 4, 5];
    const dow = getIsoWeekday(params.overtimeDateLocal);
    const isScheduledDay = workingDays.includes(dow);

    if (!isHoliday && isScheduledDay && shift && !shift.isOvernight) {
      if (!shift.overtimeEnabled) {
        throw new UnprocessableEntityException({
          code: 'OVERTIME_DISABLED_FOR_SHIFT',
          message: 'Overtime is disabled on your assigned shift policy.',
        });
      }
      const shiftStart = parseHhMmMinutes(shift.startTimeLocal);
      const shiftEnd = parseHhMmMinutes(shift.endTimeLocal);
      if (doMinutesRangesOverlap(startMins, endMins, shiftStart, shiftEnd)) {
        throw new UnprocessableEntityException({
          code: 'OVERTIME_OVERLAPS_SCHEDULED_SHIFT',
          message: `Requested overtime (${params.startTimeLocal}–${params.endTimeLocal}) overlaps scheduled regular shift (${shift.startTimeLocal}–${shift.endTimeLocal}).`,
        });
      }
    }

    if (params.requestedCategory !== OvertimeCategory.UNSPECIFIED) {
      return params.requestedCategory;
    }
    if (isHoliday) return OvertimeCategory.PUBLIC_HOLIDAY;
    if (!isScheduledDay) return OvertimeCategory.WEEKEND_OFF_DAY;
    return OvertimeCategory.WEEKDAY_AFTER_SHIFT;
  }

  async createOvertimeRequest(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<OvertimeRequestRowDto> {
    const dto = createOvertimeRequestSchema.parse(rawBody);
    const targetEmp = await this.resolveTargetEmployee(auth, dto.employeeId);
    const requestedMinutes =
      parseHhMmMinutes(dto.endTimeLocal) - parseHhMmMinutes(dto.startTimeLocal);

    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m03-overtime:${targetEmp.id}`}))`;

      const category = await this.validateScheduleAndOverlapInTx(tx, {
        employeeId: targetEmp.id,
        departmentId: targetEmp.departmentId,
        overtimeDateLocal: dto.overtimeDateLocal,
        startTimeLocal: dto.startTimeLocal,
        endTimeLocal: dto.endTimeLocal,
        requestedMinutes,
        requestedCategory: dto.category as OvertimeCategory,
      });

      const requestCode = await this.nextRequestCodeInTx(tx, dto.overtimeDateLocal.slice(0, 4));
      const reasonEn = dto.reasonEn?.trim() || dto.reasonLo.trim();

      const created = await tx.overtimeRequest.create({
        data: {
          requestCode,
          employeeId: targetEmp.id,
          requesterUserId: auth.userId,
          departmentId: targetEmp.departmentId,
          overtimeDateLocal: dto.overtimeDateLocal,
          startTimeLocal: dto.startTimeLocal,
          endTimeLocal: dto.endTimeLocal,
          requestedMinutes,
          category,
          reasonLo: dto.reasonLo.trim(),
          reasonEn,
          status: dto.submitNow
            ? OvertimeRequestStatus.PENDING_APPROVAL
            : OvertimeRequestStatus.DRAFT,
          submittedAtUtc: dto.submitNow ? new Date() : null,
          payrollPolicyNote: 'MULTIPLIER_PENDING_LHSE_PAYROLL_POLICY',
        },
        include: OVERTIME_INCLUDE,
      });

      if (dto.submitNow) {
        const wf = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.ATTENDANCE_CORRECTION,
          definitionCode: 'WF_OVERTIME_REQUEST_DEFAULT',
          subjectType: 'OvertimeRequest',
          subjectId: created.id,
          subjectCode: created.requestCode,
          titleLo: `ຄຳຂໍໂອທີ ${created.requestCode} · ${targetEmp.fullNameLo}`,
          titleEn: `Overtime Request ${created.requestCode} · ${targetEmp.fullNameEn}`,
          summaryLo: `${dto.overtimeDateLocal} ${dto.startTimeLocal}–${dto.endTimeLocal} (${requestedMinutes} ນາທີ)`,
          summaryEn: `${dto.overtimeDateLocal} ${dto.startTimeLocal}–${dto.endTimeLocal} (${requestedMinutes} mins)`,
          departmentId: targetEmp.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: targetEmp.id,
          contextJson: { requestedMinutes, category },
          correlationId,
        });
        await tx.overtimeRequest.update({
          where: { id: created.id },
          data: { workflowInstanceId: wf.instance.id },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: dto.submitNow ? 'OVERTIME_REQUEST_SUBMITTED' : 'OVERTIME_REQUEST_DRAFTED',
          entityType: 'OvertimeRequest',
          entityId: created.id,
          correlationId,
          metadataJson: {
            requestCode: created.requestCode,
            overtimeDateLocal: dto.overtimeDateLocal,
            requestedMinutes,
            category,
          },
        },
      });

      return tx.overtimeRequest.findUniqueOrThrow({
        where: { id: created.id },
        include: OVERTIME_INCLUDE,
      });
    });

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.overtime.updated',
      departmentId: targetEmp.departmentId,
    });
    return this.toRowDto(auth, saved);
  }

  async updateOrResubmit(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
    forceSubmit = false,
  ): Promise<OvertimeRequestRowDto> {
    const dto = updateOvertimeRequestSchema.parse(rawBody ?? {});
    const submitNow = forceSubmit || Boolean(dto.submitNow);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const current = await tx.overtimeRequest.findFirst({
        where: { id: requestId, deletedAt: null },
        include: OVERTIME_INCLUDE,
      });
      if (!current) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Overtime request not found.',
        });
      }
      this.assertCanReadOrMutate(auth, current, 'overtime:request:create');
      if (
        current.status !== OvertimeRequestStatus.DRAFT &&
        current.status !== OvertimeRequestStatus.RETURNED
      ) {
        throw new UnprocessableEntityException({
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot edit overtime request in status ${current.status}.`,
        });
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m03-overtime:${current.employeeId}`}))`;

      const overtimeDateLocal = dto.overtimeDateLocal ?? current.overtimeDateLocal;
      const startTimeLocal = dto.startTimeLocal ?? current.startTimeLocal;
      const endTimeLocal = dto.endTimeLocal ?? current.endTimeLocal;
      const requestedMinutes = parseHhMmMinutes(endTimeLocal) - parseHhMmMinutes(startTimeLocal);

      const category = await this.validateScheduleAndOverlapInTx(tx, {
        employeeId: current.employeeId,
        departmentId: current.departmentId,
        overtimeDateLocal,
        startTimeLocal,
        endTimeLocal,
        requestedMinutes,
        requestedCategory: (dto.category ?? current.category) as OvertimeCategory,
        excludeRequestId: current.id,
      });

      let workflowInstanceId = current.workflowInstanceId;
      if (submitNow && !workflowInstanceId) {
        const wf = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.ATTENDANCE_CORRECTION,
          definitionCode: 'WF_OVERTIME_REQUEST_DEFAULT',
          subjectType: 'OvertimeRequest',
          subjectId: current.id,
          subjectCode: current.requestCode,
          titleLo: `ຄຳຂໍໂອທີ ${current.requestCode} · ${current.employee.fullNameLo}`,
          titleEn: `Overtime Request ${current.requestCode} · ${current.employee.fullNameEn}`,
          summaryLo: `${overtimeDateLocal} ${startTimeLocal}–${endTimeLocal} (${requestedMinutes} ນາທີ)`,
          summaryEn: `${overtimeDateLocal} ${startTimeLocal}–${endTimeLocal} (${requestedMinutes} mins)`,
          departmentId: current.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: current.employeeId,
          contextJson: { requestedMinutes, category },
          correlationId,
        });
        workflowInstanceId = wf.instance.id;
      }

      const nextStatus =
        submitNow || current.status === OvertimeRequestStatus.RETURNED
          ? OvertimeRequestStatus.PENDING_APPROVAL
          : OvertimeRequestStatus.DRAFT;

      await tx.overtimeRequest.update({
        where: { id: current.id },
        data: {
          overtimeDateLocal,
          startTimeLocal,
          endTimeLocal,
          requestedMinutes,
          category,
          reasonLo: dto.reasonLo ?? current.reasonLo,
          reasonEn: dto.reasonEn ?? current.reasonEn,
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
        wasReturned: current.status === OvertimeRequestStatus.RETURNED,
        hadWorkflow: Boolean(current.workflowInstanceId),
        workflowInstanceId,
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

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.overtime.updated',
      departmentId: outcome.departmentId,
    });
    return this.getRequestDetail(auth, outcome.id);
  }

  async decideRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<OvertimeRequestRowDto> {
    const dto = overtimeDecisionSchema.parse(rawBody);
    const current = await this.prisma.overtimeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Overtime request not found.',
      });
    }
    if (auth.employeeId && current.employeeId === auth.employeeId) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: 'Employees cannot approve their own overtime request.',
      });
    }
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      dto.decision === 'APPROVE' ? 'overtime:request:approve' : 'overtime:request:reject',
      current.departmentId,
    );
    if (current.status !== OvertimeRequestStatus.PENDING_APPROVAL || !current.workflowInstanceId) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Overtime request must be PENDING_APPROVAL to decide (current: ${current.status}).`,
      });
    }

    const overrideAction =
      dto.decision === 'APPROVE'
        ? 'APPROVE'
        : dto.decision === 'REJECT'
          ? 'REJECT'
          : 'RETURN_FOR_CORRECTION';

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

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.overtime.decided',
      departmentId: current.departmentId,
    });
    return this.getRequestDetail(auth, current.id);
  }

  async verifyActualOvertime(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<OvertimeRequestRowDto> {
    const dto = verifyOvertimeSchema.parse(rawBody ?? {});
    const current = await this.prisma.overtimeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: OVERTIME_INCLUDE,
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Overtime request not found.',
      });
    }
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'overtime:request:approve',
      current.departmentId,
    );
    if (current.status !== OvertimeRequestStatus.APPROVED) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Only APPROVED overtime requests can undergo punch evidence verification.',
      });
    }

    let verifiedMinutes = dto.actualVerifiedMinutes;
    if (verifiedMinutes === undefined) {
      const otStartUtc = vientianeLocalToUtc(current.overtimeDateLocal, current.startTimeLocal);
      const otEndUtc = vientianeLocalToUtc(current.overtimeDateLocal, current.endTimeLocal);

      const daily = await this.prisma.attendanceDaily.findUnique({
        where: {
          employeeId_attendanceDate: {
            employeeId: current.employeeId,
            attendanceDate: parseDateOnlyUtc(current.overtimeDateLocal),
          },
        },
      });
      if (daily?.firstInUtc && daily.lastOutUtc) {
        const overlapStart = Math.max(daily.firstInUtc.getTime(), otStartUtc.getTime());
        const overlapEnd = Math.min(daily.lastOutUtc.getTime(), otEndUtc.getTime());
        const punchOverlapMins = Math.max(0, Math.floor((overlapEnd - overlapStart) / 60_000));
        verifiedMinutes = Math.min(current.requestedMinutes, punchOverlapMins);
      } else {
        verifiedMinutes = daily?.overtimeMinutes ?? 0;
      }
    }

    const payableMinutes = Math.min(
      current.requestedMinutes,
      dto.approvedPayableMinutes ?? verifiedMinutes,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.overtimeRequest.update({
        where: { id: current.id },
        data: {
          actualVerifiedMinutes: verifiedMinutes,
          approvedPayableMinutes: payableMinutes,
          verifiedByUserId: auth.userId,
          verifiedAtUtc: new Date(),
          payrollPolicyNote: 'MULTIPLIER_PENDING_LHSE_PAYROLL_POLICY',
        },
        include: OVERTIME_INCLUDE,
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'OVERTIME_VERIFIED',
          entityType: 'OvertimeRequest',
          entityId: saved.id,
          correlationId,
          metadataJson: {
            requestCode: saved.requestCode,
            actualVerifiedMinutes: verifiedMinutes,
            approvedPayableMinutes: payableMinutes,
          },
        },
      });
      return saved;
    });

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.overtime.verified',
      departmentId: current.departmentId,
    });
    return this.toRowDto(auth, updated);
  }

  async cancelRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<OvertimeRequestRowDto> {
    const dto = cancelLeaveRequestSchema.parse(rawBody);
    const current = await this.prisma.overtimeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Overtime request not found.',
      });
    }
    this.assertCanReadOrMutate(auth, current, 'overtime:request:create');
    if (
      current.status === OvertimeRequestStatus.CANCELLED ||
      current.status === OvertimeRequestStatus.REJECTED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Overtime request is already ${current.status}.`,
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.overtimeRequest.update({
        where: { id: current.id },
        data: {
          status: OvertimeRequestStatus.CANCELLED,
          cancelledAtUtc: new Date(),
          cancellationReason: dto.reason,
        },
        include: OVERTIME_INCLUDE,
      });
      if (current.workflowInstanceId) {
        await tx.workflowInstance.updateMany({
          where: {
            id: current.workflowInstanceId,
            status: {
              in: [
                WorkflowInstanceStatus.PENDING,
                WorkflowInstanceStatus.IN_REVIEW,
                WorkflowInstanceStatus.RETURNED,
              ],
            },
          },
          data: { status: WorkflowInstanceStatus.CANCELLED, completedAtUtc: new Date() },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'OVERTIME_REQUEST_CANCELLED',
          entityType: 'OvertimeRequest',
          entityId: current.id,
          correlationId,
          metadataJson: { requestCode: current.requestCode, reason: dto.reason },
        },
      });
      return saved;
    });

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.overtime.cancelled',
      departmentId: current.departmentId,
    });
    return this.toRowDto(auth, updated);
  }

  async onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    if (ctx.subjectType !== 'OvertimeRequest') return;
    const req = await ctx.tx.overtimeRequest.findUnique({ where: { id: ctx.subjectId } });
    if (!req || req.status === OvertimeRequestStatus.CANCELLED) return;

    if (ctx.status === 'APPROVED') {
      await ctx.tx.overtimeRequest.update({
        where: { id: req.id },
        data: {
          status: OvertimeRequestStatus.APPROVED,
          decidedAtUtc: new Date(),
          approvedPayableMinutes: req.approvedPayableMinutes ?? req.requestedMinutes,
        },
      });
    } else if (ctx.status === 'REJECTED') {
      await ctx.tx.overtimeRequest.update({
        where: { id: req.id },
        data: { status: OvertimeRequestStatus.REJECTED, decidedAtUtc: new Date() },
      });
    } else if (ctx.status === 'RETURNED') {
      await ctx.tx.overtimeRequest.update({
        where: { id: req.id },
        data: { status: OvertimeRequestStatus.RETURNED },
      });
    } else if (ctx.status === 'CANCELLED') {
      await ctx.tx.overtimeRequest.update({
        where: { id: req.id },
        data: {
          status: OvertimeRequestStatus.CANCELLED,
          cancelledAtUtc: new Date(),
          cancellationReason: ctx.comment ?? 'Cancelled via M07 workflow',
        },
      });
    }

    await ctx.tx.auditLog.create({
      data: {
        actorUserId: ctx.actorUserId,
        moduleCode: 'M03',
        action: `OVERTIME_REQUEST_${ctx.status}`,
        entityType: 'OvertimeRequest',
        entityId: req.id,
        correlationId: ctx.correlationId,
        metadataJson: { requestCode: req.requestCode, outcome: ctx.status },
      },
    });
  }

  async onAfterCommit(ctx: ApprovalWorkflowPostCommitContext): Promise<void> {
    if (ctx.subjectType !== 'OvertimeRequest') return;
    const req = await this.prisma.overtimeRequest.findUnique({
      where: { id: ctx.subjectId },
      select: { requestCode: true, requesterUserId: true, departmentId: true },
    });
    if (!req) return;
    this.sseService.emit({
      module: 'M03',
      event: `attendance.overtime.${ctx.status.toLowerCase()}`,
      departmentId: req.departmentId,
    });
    await this.notifications.createForUser({
      userId: req.requesterUserId,
      moduleCode: 'M03',
      titleLo: `ຄຳຂໍໂອທີ ${req.requestCode}: ${ctx.status}`,
      titleEn: `Overtime Request ${req.requestCode}: ${ctx.status}`,
      messageLo: `ສະຖານະຄຳຂໍໂອທີປ່ຽນເປັນ ${ctx.status}`,
      messageEn: `Overtime request status updated to ${ctx.status}`,
      linkRoute: '/overtime',
    });
  }

  async getRequestDetail(auth: AuthContext, requestId: string): Promise<OvertimeRequestRowDto> {
    const row = await this.prisma.overtimeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: OVERTIME_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Overtime request not found.',
      });
    }
    this.assertCanReadOrMutate(auth, row, 'overtime:request:view');
    return this.toRowDto(auth, row);
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: OvertimeDashboardPayload; appliedScope: DataScope }> {
    const query = overtimeDashboardQuerySchema.parse(rawQuery);
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'overtime:request:view',
      query.departmentId,
    );
    const scopeWhere = this.buildScopeClause({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: query.scopeView,
      requestedDepartmentId: query.departmentId,
    });

    const [allRows, departments] = await Promise.all([
      this.prisma.overtimeRequest.findMany({
        where: {
          deletedAt: null,
          ...scopeWhere,
          ...(query.from ? { overtimeDateLocal: { gte: query.from } } : {}),
          ...(query.to ? { overtimeDateLocal: { lte: query.to } } : {}),
        },
        include: OVERTIME_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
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

    let pendingApprovalCount = 0;
    let approvedCount = 0;
    let requestedMinutesTotal = 0;
    let verifiedMinutesTotal = 0;
    let approvedPayableMinutesTotal = 0;

    const byStatusMap = new Map<string, number>();
    const byCatMap = new Map<OvertimeCategoryDto, { count: number; minutes: number }>();
    const byDeptMap = new Map<
      string,
      {
        departmentId: string;
        code: string;
        labelLo: string;
        labelEn: string;
        requestsCount: number;
        minutesTotal: number;
      }
    >();

    for (const r of allRows) {
      if (r.status === OvertimeRequestStatus.PENDING_APPROVAL) pendingApprovalCount += 1;
      if (r.status === OvertimeRequestStatus.APPROVED) approvedCount += 1;
      requestedMinutesTotal += r.requestedMinutes;
      verifiedMinutesTotal += r.actualVerifiedMinutes ?? 0;
      if (r.status === OvertimeRequestStatus.APPROVED) {
        approvedPayableMinutesTotal += r.approvedPayableMinutes ?? r.requestedMinutes;
      }
      byStatusMap.set(r.status, (byStatusMap.get(r.status) ?? 0) + 1);

      const cat = r.category as OvertimeCategoryDto;
      const cBucket = byCatMap.get(cat) ?? { count: 0, minutes: 0 };
      cBucket.count += 1;
      cBucket.minutes += r.requestedMinutes;
      byCatMap.set(cat, cBucket);

      const dBucket = byDeptMap.get(r.departmentId) ?? {
        departmentId: r.department.id,
        code: r.department.code,
        labelLo: r.department.nameLo,
        labelEn: r.department.nameEn,
        requestsCount: 0,
        minutesTotal: 0,
      };
      dBucket.requestsCount += 1;
      dBucket.minutesTotal += r.requestedMinutes;
      byDeptMap.set(r.departmentId, dBucket);
    }

    let filtered = [...allRows];
    if (query.status) filtered = filtered.filter((r) => r.status === query.status);
    if (query.category) filtered = filtered.filter((r) => r.category === query.category);
    if (query.crossFilterKey && query.crossFilterValue) {
      const val = query.crossFilterValue;
      if (query.crossFilterKey === 'status') filtered = filtered.filter((r) => r.status === val);
      else if (query.crossFilterKey === 'category')
        filtered = filtered.filter((r) => r.category === val);
      else if (query.crossFilterKey === 'departmentCode')
        filtered = filtered.filter((r) => r.department.code === val);
    }
    if (query.search) {
      const needle = query.search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.requestCode.toLowerCase().includes(needle) ||
          r.employee.employeeCode.toLowerCase().includes(needle) ||
          r.employee.fullNameLo.toLowerCase().includes(needle) ||
          r.employee.fullNameEn.toLowerCase().includes(needle),
      );
    }

    const dir = query.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (query.sortBy === 'overtimeDateLocal') {
        return a.overtimeDateLocal.localeCompare(b.overtimeDateLocal) * dir;
      }
      if (query.sortBy === 'requestCode') return a.requestCode.localeCompare(b.requestCode) * dir;
      if (query.sortBy === 'requestedMinutes')
        return (a.requestedMinutes - b.requestedMinutes) * dir;
      if (query.sortBy === 'status') return a.status.localeCompare(b.status) * dir;
      return (a.createdAt.getTime() - b.createdAt.getTime()) * dir;
    });

    const total = filtered.length;
    const startIdx = (query.page - 1) * query.pageSize;
    const items = filtered
      .slice(startIdx, startIdx + query.pageSize)
      .map((r) => this.toRowDto(auth, r));

    return {
      appliedScope,
      payload: {
        policyNotice: {
          multipliersHardcoded: false,
          ratePolicyStatus: 'PENDING_LHSE_PAYROLL_POLICY',
          messageLo:
            'ອັດຕາຄ່າຕອບແທນ OT (multipliers) ບໍ່ໄດ້ກຳນົດຕາຍຕົວ — ຂຶ້ນກັບນະໂຍບາຍເງິນເດືອນ LHSE ທີ່ອະນຸມັດແລ້ວ.',
          messageEn:
            'Overtime pay multipliers are not hardcoded — payable calculations await approved LHSE Payroll policies.',
        },
        kpis: {
          totalRequests: allRows.length,
          pendingApprovalCount,
          approvedCount,
          requestedHoursTotal: Number((requestedMinutesTotal / 60).toFixed(2)),
          verifiedHoursTotal: Number((verifiedMinutesTotal / 60).toFixed(2)),
          approvedPayableHoursTotal: Number((approvedPayableMinutesTotal / 60).toFixed(2)),
        },
        charts: {
          byStatus: Array.from(byStatusMap.entries()).map(([label, value]) => ({
            key: label,
            label,
            value,
          })),
          byCategory: Array.from(byCatMap.entries()).map(([category, v]) => ({
            category,
            count: v.count,
            hours: Number((v.minutes / 60).toFixed(2)),
          })),
          byDepartment: Array.from(byDeptMap.values()).map((d) => ({
            departmentId: d.departmentId,
            code: d.code,
            labelLo: d.labelLo,
            labelEn: d.labelEn,
            requestsCount: d.requestsCount,
            hoursTotal: Number((d.minutesTotal / 60).toFixed(2)),
          })),
        },
        requests: {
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
      },
    };
  }

  async exportOvertime(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = overtimeExportSchema.parse(rawBody);
    const { payload } = await this.getDashboard(auth, {
      from: dto.from,
      to: dto.to,
      departmentId: dto.departmentId,
      status: dto.status,
      category: dto.category,
      scopeView: dto.scopeView,
      search: dto.search,
      page: 1,
      pageSize: 100,
    });

    const columns: Array<ExportColumnDef<OvertimeRequestRowDto>> = [
      { headerLo: 'ລະຫັດ OT', headerEn: 'OT Code', width: 16, value: (r) => r.requestCode },
      {
        headerLo: 'ພະນັກງານ',
        headerEn: 'Employee',
        width: 22,
        value: (r) => (dto.locale === 'lo' ? r.employeeNameLo : r.employeeNameEn),
      },
      { headerLo: 'ພະແນກ', headerEn: 'Department', width: 12, value: (r) => r.departmentCode },
      { headerLo: 'ວັນທີ', headerEn: 'Date', width: 14, value: (r) => r.overtimeDateLocal },
      {
        headerLo: 'ເວລາ',
        headerEn: 'Window',
        width: 14,
        value: (r) => `${r.startTimeLocal}-${r.endTimeLocal}`,
      },
      { headerLo: 'ນາທີຂໍ', headerEn: 'Requested (m)', width: 14, value: (r) => r.requestedMinutes },
      {
        headerLo: 'ນາທີຈິງ',
        headerEn: 'Verified (m)',
        width: 14,
        value: (r) => r.actualVerifiedMinutes ?? '-',
      },
      {
        headerLo: 'ນາທີອະນຸມັດ',
        headerEn: 'Approved (m)',
        width: 14,
        value: (r) => r.approvedPayableMinutes ?? '-',
      },
      { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 16, value: (r) => r.status },
    ];

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M03',
      format: dto.format,
      locale: dto.locale,
      titleLo: 'ລາຍງານວຽກລ່ວງເວລາ / ໂອທີ (LHSE · M03)',
      titleEn: 'LHSE Overtime Requests & Verified Hours Report (M03)',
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
    const { payload, appliedScope } = await this.getDashboard(params.auth, {
      from: params.from,
      to: params.to,
      departmentId: params.departmentId,
      page: 1,
      pageSize: 100,
    });
    return {
      appliedScope,
      rows: payload.requests.items.map((r) => ({
        requestCode: r.requestCode,
        employeeName: params.locale === 'lo' ? r.employeeNameLo : r.employeeNameEn,
        departmentCode: r.departmentCode,
        overtimeDateLocal: r.overtimeDateLocal,
        category: r.category,
        requestedMinutes: r.requestedMinutes,
        actualVerifiedMinutes: r.actualVerifiedMinutes,
        approvedPayableMinutes: r.approvedPayableMinutes,
        status: r.status,
      })),
    };
  }

  async getPayrollIntegrationRecords(
    auth: AuthContext,
    params: { from?: string; to?: string; departmentId?: string },
  ): Promise<OvertimePayrollIntegrationRecordDto[]> {
    const fromDate = params.from ?? `${getTodayVientianeDateStr().slice(0, 4)}-01-01`;
    const toDate = params.to ?? `${getTodayVientianeDateStr().slice(0, 4)}-12-31`;
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'overtime:request:view',
      params.departmentId,
    );
    const scopeWhere = this.buildScopeClause({
      auth,
      appliedScope,
      allowedDepartmentIds,
      scopeView: 'ALL',
      requestedDepartmentId: params.departmentId,
    });

    const rows = await this.prisma.overtimeRequest.findMany({
      where: {
        deletedAt: null,
        status: OvertimeRequestStatus.APPROVED,
        ...scopeWhere,
        overtimeDateLocal: { gte: fromDate, lte: toDate },
      },
      include: OVERTIME_INCLUDE,
      orderBy: [{ overtimeDateLocal: 'asc' }, { requestCode: 'asc' }],
    });

    return rows.map((r) => ({
      overtimeRequestId: r.id,
      requestCode: r.requestCode,
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      departmentCode: r.department.code,
      overtimeDateLocal: r.overtimeDateLocal,
      category: r.category as OvertimeCategoryDto,
      requestedMinutes: r.requestedMinutes,
      actualVerifiedMinutes: r.actualVerifiedMinutes,
      approvedPayableMinutes: r.approvedPayableMinutes ?? r.requestedMinutes,
      hourlyMultiplier: null,
      ratePolicyStatus: 'PENDING_LHSE_PAYROLL_POLICY',
    }));
  }

  private toRowDto(auth: AuthContext, row: OvertimeWithRelations): OvertimeRequestRowDto {
    const isOwn =
      row.requesterUserId === auth.userId ||
      Boolean(auth.employeeId && row.employeeId === auth.employeeId);
    const isPending = row.status === OvertimeRequestStatus.PENDING_APPROVAL;
    const approveGrant = auth.permissionMap.get('overtime:request:approve');
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
    const canApproveScope =
      isSuperAdmin ||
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
      overtimeDateLocal: row.overtimeDateLocal,
      startTimeLocal: row.startTimeLocal,
      endTimeLocal: row.endTimeLocal,
      requestedMinutes: row.requestedMinutes,
      actualVerifiedMinutes: row.actualVerifiedMinutes,
      approvedPayableMinutes: row.approvedPayableMinutes,
      category: row.category as OvertimeCategoryDto,
      reasonLo: row.reasonLo,
      reasonEn: row.reasonEn,
      status: row.status as OvertimeRequestRowDto['status'],
      workflowInstanceId: row.workflowInstanceId,
      payrollPolicyNote: row.payrollPolicyNote,
      submittedAtUtc: row.submittedAtUtc ? row.submittedAtUtc.toISOString() : null,
      decidedAtUtc: row.decidedAtUtc ? row.decidedAtUtc.toISOString() : null,
      verifiedAtUtc: row.verifiedAtUtc ? row.verifiedAtUtc.toISOString() : null,
      cancelledAtUtc: row.cancelledAtUtc ? row.cancelledAtUtc.toISOString() : null,
      cancellationReason: row.cancellationReason,
      createdAtUtc: row.createdAt.toISOString(),
      canApprove: isPending && canApproveScope && !isOwn,
      canCancel:
        (row.status === OvertimeRequestStatus.DRAFT ||
          row.status === OvertimeRequestStatus.RETURNED ||
          row.status === OvertimeRequestStatus.PENDING_APPROVAL ||
          row.status === OvertimeRequestStatus.APPROVED) &&
        (isOwn || isSuperAdmin || auth.permissionMap.has('overtime:request:approve')),
    };
  }
}

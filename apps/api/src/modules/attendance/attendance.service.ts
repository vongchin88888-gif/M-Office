import crypto from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApprovalRequestType,
  AttendanceInOutState,
  AttendancePunchSource,
  AttendanceStatus,
  AttendanceVerifyMode,
  CorrectionApprovalStatus,
  SecuritySeverity,
  type DataScope,
  type Employee,
  type Holiday,
  type Prisma,
  type Shift,
  type WorkSchedule,
} from '@moffice/database';
import type {
  AttendanceCorrectionDto,
  AttendanceDailyRowDto,
  AttendanceDashboardPayload,
  AttendanceRawLogDto,
  AttendanceStatusDto,
  EmployeeTimesheetPayload,
  Locale,
} from '@moffice/types';
import {
  attendanceTimesheetQuerySchema,
  createAttendanceCorrectionSchema,
  dashboardQuerySchema,
  exportRequestSchema,
  processAttendanceSchema,
  recordPunchSchema,
  reviewAttendanceCorrectionSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import {
  addDaysIsoDate,
  calculateDailyAttendance,
  computeShiftBoundaries,
  enumerateDateRange,
  formatDateOnlyIso,
  parseDateOnlyUtc,
  selectWindowPunchesForDate,
  toVientianeDateStr,
  vientianeLocalToUtc,
} from './attendance-calculator';
import { AttendanceScheduleService } from './attendance-schedule.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import {
  APPROVED_LEAVE_INTEGRATION,
  buildLeaveLookupKey,
  type ApprovedLeaveIntegrationPort,
} from './interfaces/approved-leave.port';

const STATUS_DISPLAY: Record<AttendanceStatus, { lo: string; en: string }> = {
  PRESENT: { lo: 'ມາວຽກປົກກະຕິ', en: 'Present' },
  LATE: { lo: 'ມາຊ້າ', en: 'Late' },
  LEAVE: { lo: 'ລາພັກ', en: 'Leave' },
  ABSENT: { lo: 'ຂາດວຽກ', en: 'Absent' },
  HOLIDAY: { lo: 'ວັນພັກລັດຖະການ', en: 'Holiday' },
  BUSINESS_TRIP: { lo: 'ໄປວຽກທາງການ', en: 'Business Trip' },
  MISSING_PUNCH: { lo: 'ບໍ່ຄົບການສະແກນ', en: 'Missing Punch' },
  NOT_YET_DUE: { lo: 'ຍັງບໍ່ເຖິງເວລາກວດສອບ', en: 'Not Yet Due' },
};

const ALL_STATUSES: AttendanceStatus[] = [
  'PRESENT',
  'LATE',
  'LEAVE',
  'ABSENT',
  'HOLIDAY',
  'BUSINESS_TRIP',
  'MISSING_PUNCH',
  'NOT_YET_DUE',
];

function formatTimeVientiane(dateUtc: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(dateUtc);
}

@Injectable()
export class AttendanceService implements OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(AttendanceScheduleService) private readonly scheduleService: AttendanceScheduleService,
    @Inject(APPROVED_LEAVE_INTEGRATION)
    private readonly leavePort: ApprovedLeaveIntegrationPort,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('AttendanceCorrection', {
      onOutcomeInTx: async (ctx) => {
        const existing = await ctx.tx.attendanceCorrection.findUnique({
          where: { id: ctx.subjectId },
          include: { employee: { select: { employeeCode: true, departmentId: true } } },
        });
        if (!existing) return;

        if (ctx.status === 'APPROVED') {
          const row = await ctx.tx.attendanceCorrection.update({
            where: { id: existing.id },
            data: {
              status: CorrectionApprovalStatus.APPROVED,
              reviewedByUserId: ctx.actorUserId,
              reviewedAtUtc: new Date(),
              reviewNote: ctx.comment ?? null,
            },
          });
          const rawInserts: Array<{ time: Date; punchType: AttendanceInOutState }> = [];
          if (row.requestedCheckInUtc) {
            rawInserts.push({
              time: row.requestedCheckInUtc,
              punchType: AttendanceInOutState.CHECK_IN,
            });
          }
          if (row.requestedCheckOutUtc) {
            rawInserts.push({
              time: row.requestedCheckOutUtc,
              punchType: AttendanceInOutState.CHECK_OUT,
            });
          }
          if (rawInserts.length > 0) {
            await ctx.tx.attendanceRawLog.createMany({
              data: rawInserts.map((ins) => ({
                employeeId: row.employeeId,
                employeeCodeRaw: existing.employee.employeeCode,
                punchTimeUtc: ins.time,
                punchType: ins.punchType,
                verifyMode: AttendanceVerifyMode.MANUAL,
                source: AttendancePunchSource.CORRECTION,
                sourceRef: row.requestCode,
                dedupeKey: `${row.employeeId}::${ins.time.toISOString()}::${ins.punchType}`,
                createdByUserId: ctx.actorUserId,
              })),
              skipDuplicates: true,
            });
          }
          await ctx.tx.auditLog.create({
            data: {
              actorUserId: ctx.actorUserId,
              moduleCode: 'M03',
              action: 'APPROVE',
              entityType: 'AttendanceCorrection',
              entityId: row.id,
              correlationId: ctx.correlationId,
              metadataJson: {
                requestCode: row.requestCode,
                workflowInstanceId: ctx.instanceId,
                reviewNote: ctx.comment ?? null,
              },
            },
          });
        } else if (ctx.status === 'REJECTED') {
          await ctx.tx.attendanceCorrection.update({
            where: { id: existing.id },
            data: {
              status: CorrectionApprovalStatus.REJECTED,
              reviewedByUserId: ctx.actorUserId,
              reviewedAtUtc: new Date(),
              reviewNote: ctx.comment ?? null,
            },
          });
          await ctx.tx.auditLog.create({
            data: {
              actorUserId: ctx.actorUserId,
              moduleCode: 'M03',
              action: 'REJECT',
              entityType: 'AttendanceCorrection',
              entityId: existing.id,
              correlationId: ctx.correlationId,
              metadataJson: {
                requestCode: existing.requestCode,
                workflowInstanceId: ctx.instanceId,
              },
            },
          });
        } else if (ctx.status === 'RETURNED') {
          await ctx.tx.attendanceCorrection.update({
            where: { id: existing.id },
            data: {
              status: CorrectionApprovalStatus.RETURNED,
              reviewedByUserId: ctx.actorUserId,
              reviewedAtUtc: new Date(),
              reviewNote: ctx.comment ?? null,
            },
          });
        } else if (ctx.status === 'PENDING' || ctx.status === 'IN_REVIEW') {
          await ctx.tx.attendanceCorrection.update({
            where: { id: existing.id },
            data: {
              status: CorrectionApprovalStatus.PENDING,
              reviewNote: ctx.comment ?? null,
            },
          });
        } else if (ctx.status === 'CANCELLED') {
          await ctx.tx.attendanceCorrection.update({
            where: { id: existing.id },
            data: { status: CorrectionApprovalStatus.CANCELLED },
          });
        }
      },
      onAfterCommit: async (ctx) => {
        const row = await this.prisma.attendanceCorrection.findUnique({
          where: { id: ctx.subjectId },
          include: { employee: { select: { departmentId: true } } },
        });
        if (!row) return;
        if (ctx.status === 'APPROVED') {
          const dateIso = formatDateOnlyIso(row.attendanceDate);
          await this.processRangeInternal({
            from: dateIso,
            to: dateIso,
            employeeIds: [row.employeeId],
            nowUtc: new Date(),
          });
          this.sseService.emit({
            module: 'M03',
            event: 'attendance.correction.approved',
            departmentId: row.employee.departmentId,
          });
        } else if (ctx.status === 'REJECTED') {
          this.sseService.emit({
            module: 'M03',
            event: 'attendance.correction.rejected',
            departmentId: row.employee.departmentId,
          });
        }
      },
    });
  }

  private buildDailyScopeWhere(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string | null,
  ): {
    where: Prisma.AttendanceDailyWhereInput;
    appliedScope: DataScope;
    allowedDepartmentIds: string[] | null;
  } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );

    if (appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        allowedDepartmentIds,
        where: allowedDepartmentIds ? { departmentIdSnapshot: { in: allowedDepartmentIds } } : {},
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        allowedDepartmentIds,
        where: { departmentIdSnapshot: { in: allowedDepartmentIds ?? [] } },
      };
    }

    if (appliedScope === 'ASSIGNED') {
      return {
        appliedScope,
        allowedDepartmentIds,
        where: {
          OR: [
            ...(auth.employeeId ? [{ employeeId: auth.employeeId }] : []),
            ...(auth.employeeId ? [{ employee: { managerId: auth.employeeId } }] : []),
          ],
        },
      };
    }

    return {
      appliedScope: 'OWN',
      allowedDepartmentIds,
      where: { employeeId: auth.employeeId ?? '00000000-0000-0000-0000-000000000000' },
    };
  }

  private toDailyRowDto(
    row: Prisma.AttendanceDailyGetPayload<{
      include: {
        employee: { select: { employeeCode: true; fullNameLo: true; fullNameEn: true } };
        departmentSnapshot: { select: { code: true; nameLo: true; nameEn: true } };
        shift: { select: { code: true; nameLo: true; nameEn: true; isOvernight: true } };
      };
    }>,
  ): AttendanceDailyRowDto {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      fullNameLo: row.employee.fullNameLo,
      fullNameEn: row.employee.fullNameEn,
      departmentId: row.departmentIdSnapshot,
      departmentCode: row.departmentSnapshot.code,
      departmentNameLo: row.departmentSnapshot.nameLo,
      departmentNameEn: row.departmentSnapshot.nameEn,
      attendanceDate: formatDateOnlyIso(row.attendanceDate),
      workScheduleId: row.workScheduleId,
      shiftId: row.shiftId,
      shiftCode: row.shift?.code ?? null,
      shiftNameLo: row.shift?.nameLo ?? null,
      shiftNameEn: row.shift?.nameEn ?? null,
      isOvernight: row.shift?.isOvernight ?? false,
      scheduledStartUtc: row.scheduledStartUtc ? row.scheduledStartUtc.toISOString() : null,
      scheduledEndUtc: row.scheduledEndUtc ? row.scheduledEndUtc.toISOString() : null,
      firstInUtc: row.firstInUtc ? row.firstInUtc.toISOString() : null,
      lastOutUtc: row.lastOutUtc ? row.lastOutUtc.toISOString() : null,
      breakMinutes: row.breakMinutes,
      workedMinutes: row.workedMinutes,
      regularMinutes: row.regularMinutes,
      lateMinutes: row.lateMinutes,
      earlyLeaveMinutes: row.earlyLeaveMinutes,
      overtimeMinutes: row.overtimeMinutes,
      rawPunchCount: row.rawPunchCount,
      dedupedPunchCount: row.dedupedPunchCount,
      status: row.status as AttendanceStatusDto,
      isScheduled: row.isScheduled,
      hasApprovedLeave: row.hasApprovedLeave,
      isHoliday: row.isHoliday,
      isBusinessTrip: row.isBusinessTrip,
      isCorrected: row.isCorrected,
      notes: row.notes,
      processedAtUtc: row.processedAtUtc.toISOString(),
    };
  }

  private toRawLogDto(
    row: Prisma.AttendanceRawLogGetPayload<{
      include: { employee: { select: { employeeCode: true; fullNameLo: true; fullNameEn: true } } };
    }>,
  ): AttendanceRawLogDto {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee?.employeeCode ?? row.employeeCodeRaw ?? null,
      employeeNameLo: row.employee?.fullNameLo ?? null,
      employeeNameEn: row.employee?.fullNameEn ?? null,
      punchTimeUtc: row.punchTimeUtc.toISOString(),
      punchTimeLocal: formatTimeVientiane(row.punchTimeUtc),
      punchType: row.punchType,
      verifyMode: row.verifyMode,
      source: row.source,
      sourceRef: row.sourceRef,
      createdAtUtc: row.createdAt.toISOString(),
    };
  }

  private toCorrectionDto(
    row: Prisma.AttendanceCorrectionGetPayload<{
      include: {
        employee: {
          select: {
            employeeCode: true;
            fullNameLo: true;
            fullNameEn: true;
            departmentId: true;
            department: { select: { code: true } };
          };
        };
        reviewedByUser: { select: { displayNameLo: true; displayNameEn: true } };
        attachmentFile: { select: { originalName: true } };
      };
    }>,
  ): AttendanceCorrectionDto {
    return {
      id: row.id,
      requestCode: row.requestCode,
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      fullNameLo: row.employee.fullNameLo,
      fullNameEn: row.employee.fullNameEn,
      departmentId: row.employee.departmentId,
      departmentCode: row.employee.department.code,
      attendanceDate: formatDateOnlyIso(row.attendanceDate),
      correctionType: row.correctionType,
      requestedCheckInUtc: row.requestedCheckInUtc ? row.requestedCheckInUtc.toISOString() : null,
      requestedCheckOutUtc: row.requestedCheckOutUtc
        ? row.requestedCheckOutUtc.toISOString()
        : null,
      reason: row.reason,
      destination: row.destination,
      attachmentFileId: row.attachmentFileId,
      attachmentFileName: row.attachmentFile?.originalName ?? null,
      workflowInstanceId: row.workflowInstanceId ?? null,
      status: row.status,
      submittedByUserId: row.submittedByUserId,
      reviewedByUserId: row.reviewedByUserId,
      reviewedByNameLo: row.reviewedByUser?.displayNameLo ?? null,
      reviewedByNameEn: row.reviewedByUser?.displayNameEn ?? null,
      reviewedAtUtc: row.reviewedAtUtc ? row.reviewedAtUtc.toISOString() : null,
      reviewNote: row.reviewNote,
      createdAtUtc: row.createdAt.toISOString(),
    };
  }

  async recordPunch(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = recordPunchSchema.parse(rawBody);
    const targetEmployeeId = dto.employeeId ?? auth.employeeId;
    if (!targetEmployeeId) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Target employeeId is required.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: targetEmployeeId, deletedAt: null },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }

    if (
      targetEmployeeId !== auth.employeeId &&
      !auth.permissionMap.has('attendance:schedule:manage')
    ) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: 'Only attendance administrators may record manual punches for another employee.',
      });
    }

    let punchTimeUtc: Date;
    if (dto.punchTimeUtc) {
      punchTimeUtc = new Date(dto.punchTimeUtc);
    } else if (dto.punchDate && dto.punchTimeLocal) {
      punchTimeUtc = vientianeLocalToUtc(dto.punchDate, dto.punchTimeLocal);
    } else {
      punchTimeUtc = new Date();
    }

    const dedupeKey = `${emp.id}::${punchTimeUtc.toISOString()}::${dto.punchType}`;
    const existingRaw = await this.prisma.attendanceRawLog.findUnique({
      where: { dedupeKey },
      include: { employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } } },
    });
    if (existingRaw) {
      return { rawLog: this.toRawLogDto(existingRaw), deduplicated: true };
    }

    const source: AttendancePunchSource =
      dto.employeeId && dto.employeeId !== auth.employeeId
        ? AttendancePunchSource.MANUAL_ENTRY
        : AttendancePunchSource.WEB_CHECK;

    const created = await this.prisma.$transaction(async (tx) => {
      const log = await tx.attendanceRawLog.create({
        data: {
          employeeId: emp.id,
          employeeCodeRaw: emp.employeeCode,
          punchTimeUtc,
          punchType: dto.punchType as AttendanceInOutState,
          verifyMode: AttendanceVerifyMode.MANUAL,
          source,
          sourceRef: dto.note ?? correlationId,
          dedupeKey,
          rawPayloadJson: {
            note: dto.note ?? null,
            recordedByUserId: auth.userId,
          },
          createdByUserId: auth.userId,
        },
        include: {
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'AttendanceRawLog',
          entityId: log.id,
          correlationId,
          metadataJson: {
            employeeCode: emp.employeeCode,
            punchTimeUtc: punchTimeUtc.toISOString(),
            punchType: dto.punchType,
          },
        },
      });
      return log;
    });

    const localDate = toVientianeDateStr(punchTimeUtc);
    const prevDate = addDaysIsoDate(localDate, -1);
    await this.processRangeInternal({
      from: prevDate,
      to: localDate,
      employeeIds: [emp.id],
      nowUtc: new Date(),
    });

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.punch.recorded',
      departmentId: emp.departmentId,
    });
    return { rawLog: this.toRawLogDto(created), deduplicated: false };
  }

  async processDailyEndpoint(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = processAttendanceSchema.parse(rawBody);
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'attendance:schedule:manage',
      dto.departmentId,
    );

    const empWhere: Prisma.EmployeeWhereInput = {
      deletedAt: null,
      employmentStatus: { not: 'TERMINATED' },
      ...(dto.employeeId ? { id: dto.employeeId } : {}),
      ...(allowedDepartmentIds ? { departmentId: { in: allowedDepartmentIds } } : {}),
    };
    const employees = await this.prisma.employee.findMany({
      where: empWhere,
      select: { id: true },
    });

    const res = await this.processRangeInternal({
      from: dto.from,
      to: dto.to,
      employeeIds: employees.map((e) => e.id),
      nowUtc: new Date(),
    });

    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M03',
        action: 'UPDATE',
        entityType: 'AttendanceDailyBatch',
        correlationId,
        metadataJson: res,
      },
    });
    this.sseService.emit({ module: 'M03', event: 'attendance.daily.processed' });
    return res;
  }

  async processRangeInternal(params: {
    from: string;
    to: string;
    employeeIds?: string[];
    nowUtc?: Date;
    onlyMissing?: boolean;
  }): Promise<{ from: string; to: string; employeesCount: number; processedCount: number }> {
    const { from, to, employeeIds, nowUtc = new Date(), onlyMissing = false } = params;
    const dates = enumerateDateRange(from, to);
    if (dates.length === 0) {
      return { from, to, employeesCount: 0, processedCount: 0 };
    }

    const fromDate = parseDateOnlyUtc(from);
    const toDate = parseDateOnlyUtc(to);
    const punchQueryStart = vientianeLocalToUtc(addDaysIsoDate(from, -2), '00:00');
    const punchQueryEnd = vientianeLocalToUtc(addDaysIsoDate(to, 2), '23:59:59');

    const [employees, schedules, shifts, holidays] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          deletedAt: null,
          employmentStatus: { not: 'TERMINATED' },
          ...(employeeIds ? { id: { in: employeeIds } } : {}),
        },
        select: { id: true, departmentId: true, employmentStatus: true },
      }),
      this.prisma.workSchedule.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.shift.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.holiday.findMany({ where: { isActive: true } }),
    ]);

    if (employees.length === 0 || schedules.length === 0 || shifts.length === 0) {
      return { from, to, employeesCount: employees.length, processedCount: 0 };
    }

    const empIdList = employees.map((e) => e.id);
    const [empShifts, rawLogs, corrections, leaveMap, existingDaily] = await Promise.all([
      this.prisma.employeeShift.findMany({
        where: {
          employeeId: { in: empIdList },
          effectiveFrom: { lte: toDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }],
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.attendanceRawLog.findMany({
        where: {
          employeeId: { in: empIdList },
          punchTimeUtc: { gte: punchQueryStart, lte: punchQueryEnd },
        },
        orderBy: { punchTimeUtc: 'asc' },
      }),
      this.prisma.attendanceCorrection.findMany({
        where: {
          employeeId: { in: empIdList },
          status: CorrectionApprovalStatus.APPROVED,
          attendanceDate: { gte: fromDate, lte: toDate },
        },
      }),
      this.leavePort.getApprovedLeavesForRange(employees, from, to),
      onlyMissing
        ? this.prisma.attendanceDaily.findMany({
            where: {
              employeeId: { in: empIdList },
              attendanceDate: { gte: fromDate, lte: toDate },
            },
            select: { employeeId: true, attendanceDate: true },
          })
        : Promise.resolve([]),
    ]);

    const scheduleMap = new Map<string, WorkSchedule>(schedules.map((s) => [s.id, s]));
    const shiftMap = new Map<string, Shift>(shifts.map((s) => [s.id, s]));
    const defaultSchedule = schedules.find((s) => s.isDefault) ?? schedules[0]!;
    const shiftsBySchedule = new Map<string, Shift[]>();
    for (const s of shifts) {
      const list = shiftsBySchedule.get(s.workScheduleId) ?? [];
      list.push(s);
      shiftsBySchedule.set(s.workScheduleId, list);
    }

    const rawByEmp = new Map<string, typeof rawLogs>();
    for (const log of rawLogs) {
      if (!log.employeeId) continue;
      const list = rawByEmp.get(log.employeeId) ?? [];
      list.push(log);
      rawByEmp.set(log.employeeId, list);
    }

    const empShiftByEmp = new Map<string, typeof empShifts>();
    for (const es of empShifts) {
      const list = empShiftByEmp.get(es.employeeId) ?? [];
      list.push(es);
      empShiftByEmp.set(es.employeeId, list);
    }

    const corrByEmpDate = new Map<string, typeof corrections>();
    for (const cor of corrections) {
      const key = `${cor.employeeId}::${formatDateOnlyIso(cor.attendanceDate)}`;
      const list = corrByEmpDate.get(key) ?? [];
      list.push(cor);
      corrByEmpDate.set(key, list);
    }

    const existingSet = new Set(
      existingDaily.map((d) => `${d.employeeId}::${formatDateOnlyIso(d.attendanceDate)}`),
    );

    const resolveEffective = (emp: Pick<Employee, 'id' | 'departmentId'>, dateStr: string) => {
      const dUtc = parseDateOnlyUtc(dateStr).getTime();
      const assignments = empShiftByEmp.get(emp.id) ?? [];
      for (const a of assignments) {
        const fromMs = a.effectiveFrom.getTime();
        const toMs = a.effectiveTo ? a.effectiveTo.getTime() : Number.MAX_SAFE_INTEGER;
        if (dUtc >= fromMs && dUtc <= toMs) {
          const sched = scheduleMap.get(a.workScheduleId);
          const sh = shiftMap.get(a.shiftId);
          if (sched && sh) return { schedule: sched, shift: sh };
        }
      }
      const deptSched = schedules.find(
        (s) => s.departmentId === emp.departmentId && (shiftsBySchedule.get(s.id)?.length ?? 0) > 0,
      );
      const chosenSched = deptSched ?? defaultSchedule;
      const chosenShift = (shiftsBySchedule.get(chosenSched.id) ?? shifts)[0]!;
      return { schedule: chosenSched, shift: chosenShift };
    };

    const upserts: Array<{
      employeeId: string;
      attendanceDate: Date;
      departmentIdSnapshot: string;
      workScheduleId: string;
      shiftId: string;
      result: ReturnType<typeof calculateDailyAttendance>;
    }> = [];

    for (const emp of employees) {
      const allEmpRaw = rawByEmp.get(emp.id) ?? [];
      for (const dateStr of dates) {
        if (onlyMissing && existingSet.has(`${emp.id}::${dateStr}`)) {
          continue;
        }
        const { schedule, shift } = resolveEffective(emp, dateStr);
        const scheduleRule = this.scheduleService.toScheduleRule(schedule);
        const shiftRule = this.scheduleService.toShiftRule(shift);

        const prevDateStr = addDaysIsoDate(dateStr, -1);
        const prevEffective = resolveEffective(emp, prevDateStr);
        const prevShiftRule = this.scheduleService.toShiftRule(prevEffective.shift);
        const prevBounds = computeShiftBoundaries(
          prevDateStr,
          this.scheduleService.toScheduleRule(prevEffective.schedule),
          prevShiftRule,
        );

        const windowPunches = selectWindowPunchesForDate({
          workDateStr: dateStr,
          allEmployeePunches: allEmpRaw,
          schedule: scheduleRule,
          shift: shiftRule,
          prevDayWasOvernight: prevBounds.isOvernight,
          prevShift: prevShiftRule,
        });

        const approvedLeave = leaveMap.get(buildLeaveLookupKey(emp.id, dateStr)) ?? null;
        const dayCorrections = corrByEmpDate.get(`${emp.id}::${dateStr}`) ?? [];

        const calc = calculateDailyAttendance({
          workDateStr: dateStr,
          employeeId: emp.id,
          employeeDepartmentId: emp.departmentId,
          schedule: scheduleRule,
          shift: shiftRule,
          windowPunches,
          holidays: holidays as Holiday[],
          approvedLeave,
          approvedCorrections: dayCorrections.map((c) => ({
            correctionType: c.correctionType,
            requestedCheckInUtc: c.requestedCheckInUtc,
            requestedCheckOutUtc: c.requestedCheckOutUtc,
          })),
          nowUtc,
        });

        if (calc.skipPersistIfEmpty) {
          continue;
        }

        upserts.push({
          employeeId: emp.id,
          attendanceDate: parseDateOnlyUtc(dateStr),
          departmentIdSnapshot: emp.departmentId,
          workScheduleId: schedule.id,
          shiftId: shift.id,
          result: calc,
        });
      }
    }

    if (upserts.length > 0) {
      await this.prisma.$transaction(
        upserts.map((u) =>
          this.prisma.attendanceDaily.upsert({
            where: {
              employeeId_attendanceDate: {
                employeeId: u.employeeId,
                attendanceDate: u.attendanceDate,
              },
            },
            update: {
              departmentIdSnapshot: u.departmentIdSnapshot,
              workScheduleId: u.workScheduleId,
              shiftId: u.shiftId,
              scheduledStartUtc: u.result.scheduledStartUtc,
              scheduledEndUtc: u.result.scheduledEndUtc,
              evaluationCutoffUtc: u.result.evaluationCutoffUtc,
              firstInUtc: u.result.firstInUtc,
              lastOutUtc: u.result.lastOutUtc,
              breakMinutes: u.result.breakMinutes,
              workedMinutes: u.result.workedMinutes,
              regularMinutes: u.result.regularMinutes,
              lateMinutes: u.result.lateMinutes,
              earlyLeaveMinutes: u.result.earlyLeaveMinutes,
              overtimeMinutes: u.result.overtimeMinutes,
              rawPunchCount: u.result.rawPunchCount,
              dedupedPunchCount: u.result.dedupedPunchCount,
              status: u.result.status,
              isScheduled: u.result.isScheduled,
              hasApprovedLeave: u.result.hasApprovedLeave,
              isHoliday: u.result.isHoliday,
              isBusinessTrip: u.result.isBusinessTrip,
              isCorrected: u.result.isCorrected,
              notes: u.result.notes,
              processedAtUtc: nowUtc,
            },
            create: {
              employeeId: u.employeeId,
              attendanceDate: u.attendanceDate,
              departmentIdSnapshot: u.departmentIdSnapshot,
              workScheduleId: u.workScheduleId,
              shiftId: u.shiftId,
              scheduledStartUtc: u.result.scheduledStartUtc,
              scheduledEndUtc: u.result.scheduledEndUtc,
              evaluationCutoffUtc: u.result.evaluationCutoffUtc,
              firstInUtc: u.result.firstInUtc,
              lastOutUtc: u.result.lastOutUtc,
              breakMinutes: u.result.breakMinutes,
              workedMinutes: u.result.workedMinutes,
              regularMinutes: u.result.regularMinutes,
              lateMinutes: u.result.lateMinutes,
              earlyLeaveMinutes: u.result.earlyLeaveMinutes,
              overtimeMinutes: u.result.overtimeMinutes,
              rawPunchCount: u.result.rawPunchCount,
              dedupedPunchCount: u.result.dedupedPunchCount,
              status: u.result.status,
              isScheduled: u.result.isScheduled,
              hasApprovedLeave: u.result.hasApprovedLeave,
              isHoliday: u.result.isHoliday,
              isBusinessTrip: u.result.isBusinessTrip,
              isCorrected: u.result.isCorrected,
              notes: u.result.notes,
              processedAtUtc: nowUtc,
            },
          }),
        ),
      );
    }

    return {
      from,
      to,
      employeesCount: employees.length,
      processedCount: upserts.length,
    };
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    options: { includeAllRows?: boolean } = {},
  ): Promise<{ payload: AttendanceDashboardPayload; appliedScope: DataScope }> {
    const query = dashboardQuerySchema.parse(rawQuery);
    const {
      where: scopeWhere,
      appliedScope,
      allowedDepartmentIds,
    } = this.buildDailyScopeWhere(auth, 'attendance:record:view', query.departmentId);

    const todayStr = toVientianeDateStr(new Date());
    const fromStr = query.from ?? todayStr;
    const toStr = query.to ?? fromStr;
    if (toStr < fromStr) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'End date must be on or after start date.',
      });
    }

    // Auto-materialize missing attendance records only for today / current window cleanly if omitted
    if (!options.includeAllRows && fromStr <= todayStr && toStr <= todayStr) {
      const requestedDays = enumerateDateRange(fromStr, toStr);
      if (requestedDays.length <= 7) {
        const scopeEmps = await this.prisma.employee.findMany({
          where: {
            deletedAt: null,
            employmentStatus: { not: 'TERMINATED' },
            ...(appliedScope === 'OWN' ? { id: auth.employeeId ?? '' } : {}),
            ...(allowedDepartmentIds ? { departmentId: { in: allowedDepartmentIds } } : {}),
          },
          select: { id: true },
        });
        if (scopeEmps.length > 0 && scopeEmps.length <= 150) {
          await this.processRangeInternal({
            from: fromStr,
            to: toStr,
            employeeIds: scopeEmps.map((e) => e.id),
            onlyMissing: true,
          });
        }
      }
    }

    const fromDate = parseDateOnlyUtc(fromStr);
    const toDate = parseDateOnlyUtc(toStr);

    const filterClauses: Prisma.AttendanceDailyWhereInput[] = [
      scopeWhere,
      { attendanceDate: { gte: fromDate, lte: toDate } },
    ];
    if (query.search?.trim()) {
      const q = query.search.trim();
      filterClauses.push({
        employee: {
          OR: [
            { employeeCode: { contains: q, mode: 'insensitive' } },
            { fullNameLo: { contains: q, mode: 'insensitive' } },
            { fullNameEn: { contains: q, mode: 'insensitive' } },
          ],
        },
      });
    }

    const baseWhere: Prisma.AttendanceDailyWhereInput = { AND: filterClauses };
    const monthStartStr = `${toStr.slice(0, 7)}-01`;
    const monthEndDate = new Date(
      Date.UTC(Number(toStr.slice(0, 4)), Number(toStr.slice(5, 7)), 0),
    );
    const monthEndStr = formatDateOnlyIso(monthEndDate);

    const [departments, matchedRecords, heatmapRecords] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
        },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          code: true,
          nameLo: true,
          nameEn: true,
          sortOrder: true,
          isActive: true,
        },
      }),
      this.prisma.attendanceDaily.findMany({
        where: baseWhere,
        include: {
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
          departmentSnapshot: { select: { code: true, nameLo: true, nameEn: true } },
          shift: { select: { code: true, nameLo: true, nameEn: true, isOvernight: true } },
        },
        orderBy: this.buildOrderBy(query.sortBy, query.sortDir),
      }),
      this.prisma.attendanceDaily.findMany({
        where: {
          AND: [
            scopeWhere,
            {
              attendanceDate: {
                gte: parseDateOnlyUtc(monthStartStr),
                lte: parseDateOnlyUtc(monthEndStr),
              },
            },
          ],
        },
        select: { attendanceDate: true, status: true, isScheduled: true },
      }),
    ]);

    const statusCounts = new Map<AttendanceStatus, number>(ALL_STATUSES.map((s) => [s, 0]));
    let scheduledCount = 0;
    let checkedInCount = 0;

    const deptAgg = new Map<
      string,
      {
        code: string;
        nameLo: string;
        nameEn: string;
        present: number;
        late: number;
        leaveOrTrip: number;
        missingOrAbsent: number;
        scheduled: number;
      }
    >();
    for (const d of departments) {
      deptAgg.set(d.code, {
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        missingOrAbsent: 0,
        scheduled: 0,
      });
    }

    const dailyAgg = new Map<
      string,
      {
        date: string;
        present: number;
        late: number;
        leaveOrTrip: number;
        missingOrAbsent: number;
        scheduled: number;
      }
    >();

    for (const rec of matchedRecords) {
      statusCounts.set(rec.status, (statusCounts.get(rec.status) ?? 0) + 1);
      if (rec.isScheduled) scheduledCount += 1;
      if (rec.firstInUtc !== null) checkedInCount += 1;

      const deptCode = rec.departmentSnapshot.code;
      const dBucket = deptAgg.get(deptCode) ?? {
        code: deptCode,
        nameLo: rec.departmentSnapshot.nameLo,
        nameEn: rec.departmentSnapshot.nameEn,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        missingOrAbsent: 0,
        scheduled: 0,
      };
      if (rec.isScheduled) dBucket.scheduled += 1;
      if (rec.status === 'PRESENT') dBucket.present += 1;
      else if (rec.status === 'LATE') dBucket.late += 1;
      else if (rec.status === 'LEAVE' || rec.status === 'BUSINESS_TRIP') dBucket.leaveOrTrip += 1;
      else if (rec.status === 'MISSING_PUNCH' || rec.status === 'ABSENT')
        dBucket.missingOrAbsent += 1;
      deptAgg.set(deptCode, dBucket);

      const dKey = formatDateOnlyIso(rec.attendanceDate);
      const dayBucket = dailyAgg.get(dKey) ?? {
        date: dKey,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        missingOrAbsent: 0,
        scheduled: 0,
      };
      if (rec.isScheduled) dayBucket.scheduled += 1;
      if (rec.status === 'PRESENT') dayBucket.present += 1;
      else if (rec.status === 'LATE') dayBucket.late += 1;
      else if (rec.status === 'LEAVE' || rec.status === 'BUSINESS_TRIP') dayBucket.leaveOrTrip += 1;
      else if (rec.status === 'MISSING_PUNCH' || rec.status === 'ABSENT')
        dayBucket.missingOrAbsent += 1;
      dailyAgg.set(dKey, dayBucket);
    }

    const onTimeCount = statusCounts.get('PRESENT') ?? 0;
    const lateCount = statusCounts.get('LATE') ?? 0;
    const leaveCount = statusCounts.get('LEAVE') ?? 0;
    const missingPunchCount = statusCounts.get('MISSING_PUNCH') ?? 0;
    const absentCount = statusCounts.get('ABSENT') ?? 0;
    const holidayCount = statusCounts.get('HOLIDAY') ?? 0;
    const businessTripCount = statusCounts.get('BUSINESS_TRIP') ?? 0;
    const notYetDueCount = statusCounts.get('NOT_YET_DUE') ?? 0;

    const effectiveScheduled = Math.max(0, scheduledCount - notYetDueCount);
    const attendedEffective = onTimeCount + lateCount + businessTripCount;
    const attendanceRatePercent =
      effectiveScheduled > 0 ? Math.round((attendedEffective / effectiveScheduled) * 1000) / 10 : 0;

    const heatAgg = new Map<string, { attended: number; total: number }>();
    for (const h of heatmapRecords) {
      if (!h.isScheduled && h.status === 'HOLIDAY') continue;
      const dStr = formatDateOnlyIso(h.attendanceDate);
      const entry = heatAgg.get(dStr) ?? { attended: 0, total: 0 };
      if (h.status !== 'NOT_YET_DUE') {
        entry.total += 1;
        if (h.status === 'PRESENT' || h.status === 'LATE' || h.status === 'BUSINESS_TRIP') {
          entry.attended += 1;
        }
      }
      heatAgg.set(dStr, entry);
    }
    const calendarHeatmap: Array<[string, number]> = Array.from(heatAgg.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([dStr, v]) => [dStr, v.total > 0 ? Math.round((v.attended / v.total) * 100) : 0]);

    const mappedRows = matchedRecords.map((r) => this.toDailyRowDto(r));
    const crossFiltered = mappedRows.filter((row) => {
      if (!query.crossFilterKey || !query.crossFilterValue) return true;
      switch (query.crossFilterKey) {
        case 'status':
          return row.status === query.crossFilterValue;
        case 'departmentCode':
          return row.departmentCode === query.crossFilterValue;
        case 'date':
          return row.attendanceDate === query.crossFilterValue;
        case 'checkedIn':
          return row.firstInUtc !== null;
        default:
          return true;
      }
    });

    const startIdx = (query.page - 1) * query.pageSize;
    const pagedItems = options.includeAllRows
      ? crossFiltered
      : crossFiltered.slice(startIdx, startIdx + query.pageSize);

    return {
      appliedScope,
      payload: {
        kpis: [
          {
            key: 'scheduled',
            labelKey: 'attendance.kpis.scheduled',
            value: scheduledCount,
            unit: 'count',
          },
          {
            key: 'checkedIn',
            labelKey: 'attendance.kpis.checkedIn',
            value: checkedInCount,
            unit: 'count',
            drillDownFilterKey: 'checkedIn',
            drillDownFilterValue: 'true',
          },
          {
            key: 'onTime',
            labelKey: 'attendance.kpis.onTime',
            value: onTimeCount,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'PRESENT',
          },
          {
            key: 'late',
            labelKey: 'attendance.kpis.late',
            value: lateCount,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'LATE',
          },
          {
            key: 'approvedLeave',
            labelKey: 'attendance.kpis.approvedLeave',
            value: leaveCount,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'LEAVE',
          },
          {
            key: 'missingPunch',
            labelKey: 'attendance.kpis.missingPunch',
            value: missingPunchCount,
            unit: 'count',
            drillDownFilterKey: 'status',
            drillDownFilterValue: 'MISSING_PUNCH',
          },
          {
            key: 'attendanceRate',
            labelKey: 'attendance.kpis.attendanceRate',
            value: attendanceRatePercent,
            unit: 'percent',
          },
        ],
        summary: {
          scheduledCount,
          checkedInCount,
          onTimeCount,
          lateCount,
          leaveCount,
          missingPunchCount,
          absentCount,
          holidayCount,
          businessTripCount,
          notYetDueCount,
          attendanceRatePercent,
        },
        charts: {
          byStatus: ALL_STATUSES.map((st) => ({
            name: st,
            status: st as AttendanceStatusDto,
            value: statusCounts.get(st) ?? 0,
          })).filter((item) => item.value > 0),
          dailyTrend: Array.from(dailyAgg.values())
            .sort((a, b) => a.date.localeCompare(b.date))
            .map((d) => ({
              date: d.date,
              present: d.present,
              late: d.late,
              leaveOrTrip: d.leaveOrTrip,
              missingOrAbsent: d.missingOrAbsent,
              rate:
                d.scheduled > 0 ? Math.round(((d.present + d.late) / d.scheduled) * 1000) / 10 : 0,
            })),
          byDepartment: Array.from(deptAgg.values()).map((d) => ({
            code: d.code,
            nameLo: d.nameLo,
            nameEn: d.nameEn,
            present: d.present,
            late: d.late,
            leaveOrTrip: d.leaveOrTrip,
            missingOrAbsent: d.missingOrAbsent,
            attendanceRate:
              d.scheduled > 0 ? Math.round(((d.present + d.late) / d.scheduled) * 1000) / 10 : 0,
          })),
          calendarHeatmap,
          heatmapRange: [monthStartStr, monthEndStr],
        },
        table: {
          items: pagedItems,
          total: crossFiltered.length,
          page: query.page,
          pageSize: query.pageSize,
        },
        departments,
        activeRange: { from: fromStr, to: toStr },
      },
    };
  }

  async getTimesheet(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<EmployeeTimesheetPayload> {
    const query = attendanceTimesheetQuerySchema.parse(rawQuery);
    const targetEmployeeId = query.employeeId ?? auth.employeeId;
    if (!targetEmployeeId) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'employeeId is required.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: targetEmployeeId, deletedAt: null },
      include: {
        department: { select: { code: true, nameLo: true, nameEn: true } },
        position: { select: { titleLo: true, titleEn: true } },
      },
    });
    if (!emp)
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });

    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'attendance:record:view', emp);

    const anchorStr = query.anchorDate ?? toVientianeDateStr(new Date());
    let fromStr = anchorStr;
    let toStr = anchorStr;

    if (query.period === 'weekly') {
      const dt = parseDateOnlyUtc(anchorStr);
      const utcDay = dt.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
      fromStr = addDaysIsoDate(anchorStr, diffToMonday);
      toStr = addDaysIsoDate(fromStr, 6);
    } else if (query.period === 'monthly') {
      fromStr = `${anchorStr.slice(0, 7)}-01`;
      const endDt = new Date(
        Date.UTC(Number(anchorStr.slice(0, 4)), Number(anchorStr.slice(5, 7)), 0),
      );
      toStr = formatDateOnlyIso(endDt);
    }

    const fromDate = parseDateOnlyUtc(fromStr);
    const toDate = parseDateOnlyUtc(toStr);

    const [dailyRows, rawLogs, corrections] = await Promise.all([
      this.prisma.attendanceDaily.findMany({
        where: { employeeId: emp.id, attendanceDate: { gte: fromDate, lte: toDate } },
        orderBy: { attendanceDate: 'asc' },
        include: {
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
          departmentSnapshot: { select: { code: true, nameLo: true, nameEn: true } },
          shift: { select: { code: true, nameLo: true, nameEn: true, isOvernight: true } },
        },
      }),
      this.prisma.attendanceRawLog.findMany({
        where: {
          employeeId: emp.id,
          punchTimeUtc: {
            gte: vientianeLocalToUtc(fromStr, '00:00'),
            lte: vientianeLocalToUtc(addDaysIsoDate(toStr, 1), '12:00'),
          },
        },
        orderBy: { punchTimeUtc: 'asc' },
        include: {
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
        },
      }),
      this.prisma.attendanceCorrection.findMany({
        where: { employeeId: emp.id, attendanceDate: { gte: fromDate, lte: toDate } },
        orderBy: { attendanceDate: 'asc' },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      }),
    ]);

    const totals = {
      scheduledDays: 0,
      presentDays: 0,
      lateDays: 0,
      leaveDays: 0,
      absentDays: 0,
      holidayDays: 0,
      businessTripDays: 0,
      missingPunchDays: 0,
      notYetDueDays: 0,
      totalWorkedMinutes: 0,
      totalRegularMinutes: 0,
      totalLateMinutes: 0,
      totalEarlyLeaveMinutes: 0,
      totalOvertimeMinutes: 0,
      attendanceRatePercent: 0,
    };

    for (const r of dailyRows) {
      if (r.isScheduled) totals.scheduledDays += 1;
      if (r.status === 'PRESENT') totals.presentDays += 1;
      else if (r.status === 'LATE') totals.lateDays += 1;
      else if (r.status === 'LEAVE') totals.leaveDays += 1;
      else if (r.status === 'ABSENT') totals.absentDays += 1;
      else if (r.status === 'HOLIDAY') totals.holidayDays += 1;
      else if (r.status === 'BUSINESS_TRIP') totals.businessTripDays += 1;
      else if (r.status === 'MISSING_PUNCH') totals.missingPunchDays += 1;
      else if (r.status === 'NOT_YET_DUE') totals.notYetDueDays += 1;

      totals.totalWorkedMinutes += r.workedMinutes;
      totals.totalRegularMinutes += r.regularMinutes;
      totals.totalLateMinutes += r.lateMinutes;
      totals.totalEarlyLeaveMinutes += r.earlyLeaveMinutes;
      totals.totalOvertimeMinutes += r.overtimeMinutes;
    }

    const effSched = Math.max(0, totals.scheduledDays - totals.notYetDueDays);
    const effAttended = totals.presentDays + totals.lateDays + totals.businessTripDays;
    totals.attendanceRatePercent =
      effSched > 0 ? Math.round((effAttended / effSched) * 1000) / 10 : 0;

    return {
      period: query.period,
      from: fromStr,
      to: toStr,
      employee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullNameLo: emp.fullNameLo,
        fullNameEn: emp.fullNameEn,
        departmentCode: emp.department.code,
        departmentNameLo: emp.department.nameLo,
        departmentNameEn: emp.department.nameEn,
        positionTitleLo: emp.position?.titleLo ?? null,
        positionTitleEn: emp.position?.titleEn ?? null,
      },
      totals,
      days: dailyRows.map((d) => this.toDailyRowDto(d)),
      rawLogs: rawLogs.map((l) => this.toRawLogDto(l)),
      corrections: corrections.map((c) => this.toCorrectionDto(c)),
    };
  }

  async listCorrections(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<AttendanceCorrectionDto[]> {
    const grant = this.scopeAuth.getGrant(auth, 'attendance:record:view');
    const deptFilter =
      typeof rawQuery.departmentId === 'string' && rawQuery.departmentId
        ? rawQuery.departmentId
        : null;
    const statusFilter =
      typeof rawQuery.status === 'string' &&
      ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(rawQuery.status)
        ? (rawQuery.status as CorrectionApprovalStatus)
        : undefined;

    let empWhere: Prisma.EmployeeWhereInput = {};
    if (grant.dataScope === 'GLOBAL') {
      if (deptFilter) empWhere = { departmentId: deptFilter };
    } else if (grant.dataScope === 'DEPARTMENT') {
      if (deptFilter && !grant.departmentScopeIds.includes(deptFilter)) {
        throw new ForbiddenException({
          code: 'RBAC_SCOPE_DENIED',
          message: 'Cross-department access denied.',
        });
      }
      empWhere = { departmentId: { in: deptFilter ? [deptFilter] : grant.departmentScopeIds } };
    } else if (grant.dataScope === 'ASSIGNED') {
      empWhere = {
        OR: [
          ...(auth.employeeId ? [{ id: auth.employeeId }] : []),
          ...(auth.employeeId ? [{ managerId: auth.employeeId }] : []),
        ],
      };
    } else {
      empWhere = { id: auth.employeeId ?? '00000000-0000-0000-0000-000000000000' };
    }

    const rows = await this.prisma.attendanceCorrection.findMany({
      where: {
        employee: empWhere,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 200,
      include: {
        employee: {
          select: {
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            departmentId: true,
            department: { select: { code: true } },
          },
        },
        reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
        attachmentFile: { select: { originalName: true } },
      },
    });
    return rows.map((r) => this.toCorrectionDto(r));
  }

  async createCorrection(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<AttendanceCorrectionDto> {
    const dto = createAttendanceCorrectionSchema.parse(rawBody);
    const targetEmployeeId = dto.employeeId ?? auth.employeeId;
    if (!targetEmployeeId) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'employeeId is required.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: targetEmployeeId, deletedAt: null },
      include: { department: { select: { code: true } } },
    });
    if (!emp)
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });

    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'attendance:correction:create', emp);

    if (dto.attachmentFileId) {
      const f = await this.prisma.fileObject.findFirst({
        where: { id: dto.attachmentFileId, status: 'ACTIVE' },
      });
      if (!f)
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'Attachment file must be ACTIVE.',
        });
    }

    const requestedCheckInUtc = dto.requestedCheckInLocal
      ? vientianeLocalToUtc(dto.attendanceDate, dto.requestedCheckInLocal, 0)
      : null;
    const requestedCheckOutUtc = dto.requestedCheckOutLocal
      ? vientianeLocalToUtc(
          dto.attendanceDate,
          dto.requestedCheckOutLocal,
          dto.requestedCheckOutNextDay ? 1 : 0,
        )
      : null;

    if (dto.correctionType !== 'BUSINESS_TRIP' && !requestedCheckInUtc && !requestedCheckOutUtc) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'At least one requested check-in or check-out timestamp is required.',
      });
    }

    if (
      requestedCheckInUtc &&
      requestedCheckOutUtc &&
      requestedCheckOutUtc <= requestedCheckInUtc
    ) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'Check-out timestamp must be after check-in timestamp.',
      });
    }

    const reqCode = `ATT-COR-${dto.attendanceDate.replace(/-/g, '')}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    const created = await this.prisma.$transaction(async (tx) => {
      const initialRow = await tx.attendanceCorrection.create({
        data: {
          requestCode: reqCode,
          employeeId: emp.id,
          attendanceDate: parseDateOnlyUtc(dto.attendanceDate),
          correctionType: dto.correctionType,
          requestedCheckInUtc,
          requestedCheckOutUtc,
          reason: dto.reason,
          destination: dto.destination ?? null,
          attachmentFileId: dto.attachmentFileId ?? null,
          status: CorrectionApprovalStatus.PENDING,
          submittedByUserId: auth.userId,
        },
      });

      const wf = await this.approvalEngine.startWorkflowInTx(tx, {
        requestType: ApprovalRequestType.ATTENDANCE_CORRECTION,
        subjectType: 'AttendanceCorrection',
        subjectId: initialRow.id,
        subjectCode: initialRow.requestCode,
        titleLo: `ຄຳຂໍແກ້ໄຂເວລາ/ໄປວຽກ ${initialRow.requestCode} (${emp.fullNameLo})`,
        titleEn: `Attendance Request ${initialRow.requestCode} (${emp.fullNameEn})`,
        summaryLo: dto.reason,
        summaryEn: dto.reason,
        departmentId: emp.departmentId,
        requesterUserId: auth.userId,
        requesterEmployeeId: emp.id,
        contextJson: {
          correctionType: dto.correctionType,
          attendanceDate: dto.attendanceDate,
          destination: dto.destination ?? null,
          departmentId: emp.departmentId,
        },
        attachmentFileIds: dto.attachmentFileId ? [dto.attachmentFileId] : [],
        correlationId,
      });

      const row = await tx.attendanceCorrection.update({
        where: { id: initialRow.id },
        data: { workflowInstanceId: wf.instance.id },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'AttendanceCorrection',
          entityId: row.id,
          correlationId,
          metadataJson: {
            requestCode: row.requestCode,
            correctionType: row.correctionType,
            workflowInstanceId: wf.instance.id,
          },
        },
      });
      return { row, notifyUserIds: wf.notifyUserIds };
    });

    for (const uid of created.notifyUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M03',
          titleLo: `ມີຄຳຂໍແກ້ໄຂເວລາໃໝ່ ${created.row.requestCode}`,
          titleEn: `New Attendance Approval ${created.row.requestCode}`,
          messageLo: `${created.row.employee.fullNameLo} — ${created.row.reason}`,
          messageEn: `${created.row.employee.fullNameEn} — ${created.row.reason}`,
          linkRoute: '/approvals',
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.correction.created',
      departmentId: emp.departmentId,
    });
    return this.toCorrectionDto(created.row);
  }

  async approveCorrection(
    auth: AuthContext,
    correctionId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<AttendanceCorrectionDto> {
    const dto = reviewAttendanceCorrectionSchema.parse(rawBody ?? {});
    const existing = await this.prisma.attendanceCorrection.findUnique({
      where: { id: correctionId },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            departmentId: true,
            managerId: true,
            user: { select: { id: true } },
          },
        },
      },
    });
    if (!existing)
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Correction request not found.',
      });

    this.scopeAuth.assertCanAccessEmployeeRecord(
      auth,
      'attendance:correction:approve',
      existing.employee,
    );

    if (
      auth.employeeId &&
      existing.employeeId === auth.employeeId &&
      !auth.roleCodes.includes('SUPER_ADMIN')
    ) {
      throw new UnprocessableEntityException({
        code: 'POLICY_VIOLATION',
        message: 'Self-approval of attendance corrections is not permitted.',
      });
    }
    if (existing.status !== CorrectionApprovalStatus.PENDING) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Only PENDING correction requests may be approved.',
      });
    }

    if (existing.workflowInstanceId) {
      await this.approvalEngine.actOnInstance(
        auth,
        existing.workflowInstanceId,
        { action: 'APPROVE', comment: dto.reviewNote ?? 'Approved from M03 Attendance module' },
        correlationId,
        { bypassModulePermCheck: true, overrideAction: 'APPROVE', allowScopedAdminFallback: true },
      );

      const refreshed = await this.prisma.attendanceCorrection.findUniqueOrThrow({
        where: { id: correctionId },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      return this.toCorrectionDto(refreshed);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.attendanceCorrection.update({
        where: { id: correctionId },
        data: {
          status: CorrectionApprovalStatus.APPROVED,
          reviewedByUserId: auth.userId,
          reviewedAtUtc: new Date(),
          reviewNote: dto.reviewNote ?? null,
        },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });

      const rawInserts: Array<{ time: Date; punchType: AttendanceInOutState }> = [];
      if (row.requestedCheckInUtc)
        rawInserts.push({
          time: row.requestedCheckInUtc,
          punchType: AttendanceInOutState.CHECK_IN,
        });
      if (row.requestedCheckOutUtc)
        rawInserts.push({
          time: row.requestedCheckOutUtc,
          punchType: AttendanceInOutState.CHECK_OUT,
        });

      if (rawInserts.length > 0) {
        await tx.attendanceRawLog.createMany({
          data: rawInserts.map((ins) => ({
            employeeId: row.employeeId,
            employeeCodeRaw: row.employee.employeeCode,
            punchTimeUtc: ins.time,
            punchType: ins.punchType,
            verifyMode: AttendanceVerifyMode.MANUAL,
            source: AttendancePunchSource.CORRECTION,
            sourceRef: row.requestCode,
            dedupeKey: `${row.employeeId}::${ins.time.toISOString()}::${ins.punchType}`,
            createdByUserId: auth.userId,
          })),
          skipDuplicates: true,
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'APPROVE',
          entityType: 'AttendanceCorrection',
          entityId: row.id,
          correlationId,
          metadataJson: { requestCode: row.requestCode, reviewNote: dto.reviewNote ?? null },
        },
      });
      return row;
    });

    const dateIso = formatDateOnlyIso(updated.attendanceDate);
    await this.processRangeInternal({
      from: dateIso,
      to: dateIso,
      employeeIds: [updated.employeeId],
      nowUtc: new Date(),
    });

    if (existing.employee.user?.id) {
      await this.notifications.createForUser({
        userId: existing.employee.user.id,
        moduleCode: 'M03',
        titleLo: `ຄຳຂໍ ${updated.requestCode} ໄດ້ຮັບການອະນຸມັດ`,
        titleEn: `Request ${updated.requestCode} Approved`,
        messageLo: `ຄຳຂໍແກ້ໄຂເວລາວັນທີ ${dateIso} ໄດ້ຮັບການອະນຸມັດ ແລະ ປັບປຸງຍອດແລ້ວ.`,
        messageEn: `Your attendance request for ${dateIso} has been approved and processed.`,
        severity: SecuritySeverity.LOW,
        linkRoute: '/attendance/corrections',
      });
    }

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.correction.approved',
      departmentId: updated.employee.departmentId,
    });
    return this.toCorrectionDto(updated);
  }

  async rejectCorrection(
    auth: AuthContext,
    correctionId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<AttendanceCorrectionDto> {
    const dto = reviewAttendanceCorrectionSchema.parse(rawBody ?? {});
    const existing = await this.prisma.attendanceCorrection.findUnique({
      where: { id: correctionId },
      include: {
        employee: {
          select: { id: true, departmentId: true, managerId: true, user: { select: { id: true } } },
        },
      },
    });
    if (!existing)
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Correction request not found.',
      });

    this.scopeAuth.assertCanAccessEmployeeRecord(
      auth,
      'attendance:correction:reject',
      existing.employee,
    );
    if (existing.status !== CorrectionApprovalStatus.PENDING) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Only PENDING correction requests may be rejected.',
      });
    }

    if (existing.workflowInstanceId) {
      await this.approvalEngine.actOnInstance(
        auth,
        existing.workflowInstanceId,
        { action: 'REJECT', comment: dto.reviewNote ?? 'Rejected from M03 Attendance module' },
        correlationId,
        { bypassModulePermCheck: true, overrideAction: 'REJECT', allowScopedAdminFallback: true },
      );

      const refreshed = await this.prisma.attendanceCorrection.findUniqueOrThrow({
        where: { id: correctionId },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      return this.toCorrectionDto(refreshed);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.attendanceCorrection.update({
        where: { id: correctionId },
        data: {
          status: CorrectionApprovalStatus.REJECTED,
          reviewedByUserId: auth.userId,
          reviewedAtUtc: new Date(),
          reviewNote: dto.reviewNote ?? null,
        },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'REJECT',
          entityType: 'AttendanceCorrection',
          entityId: row.id,
          correlationId,
          metadataJson: { requestCode: row.requestCode, reviewNote: dto.reviewNote ?? null },
        },
      });
      return row;
    });

    if (existing.employee.user?.id) {
      await this.notifications.createForUser({
        userId: existing.employee.user.id,
        moduleCode: 'M03',
        titleLo: `ຄຳຂໍ ${updated.requestCode} ຖືກປະຕິເສດ`,
        titleEn: `Request ${updated.requestCode} Rejected`,
        messageLo: dto.reviewNote ?? 'ຄຳຂໍແກ້ໄຂເວລາບໍ່ໄດ້ຮັບການອະນຸມັດ.',
        messageEn: dto.reviewNote ?? 'Your attendance request was rejected.',
        severity: SecuritySeverity.MEDIUM,
        linkRoute: '/attendance/corrections',
      });
    }

    this.sseService.emit({
      module: 'M03',
      event: 'attendance.correction.rejected',
      departmentId: updated.employee.departmentId,
    });
    return this.toCorrectionDto(updated);
  }

  async cancelCorrection(
    auth: AuthContext,
    correctionId: string,
    correlationId: string,
  ): Promise<AttendanceCorrectionDto> {
    const existing = await this.prisma.attendanceCorrection.findUnique({
      where: { id: correctionId },
    });
    if (!existing)
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Correction request not found.',
      });

    if (
      existing.submittedByUserId !== auth.userId &&
      existing.employeeId !== auth.employeeId &&
      !auth.roleCodes.includes('SUPER_ADMIN')
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Only the requester may cancel this pending correction request.',
      });
    }
    if (
      existing.status !== CorrectionApprovalStatus.PENDING &&
      existing.status !== CorrectionApprovalStatus.RETURNED
    ) {
      throw new UnprocessableEntityException({
        code: 'CONFLICT_STATE',
        message: 'Only PENDING or RETURNED correction requests may be cancelled.',
      });
    }

    if (existing.workflowInstanceId) {
      await this.approvalEngine.cancelInstance(
        auth,
        existing.workflowInstanceId,
        { comment: 'Cancelled from M03 Attendance module' },
        correlationId,
      );

      const refreshed = await this.prisma.attendanceCorrection.findUniqueOrThrow({
        where: { id: correctionId },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      return this.toCorrectionDto(refreshed);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.attendanceCorrection.update({
        where: { id: correctionId },
        data: { status: CorrectionApprovalStatus.CANCELLED },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'AttendanceCorrection',
          entityId: row.id,
          correlationId,
          metadataJson: { action: 'CANCELLED' },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.correction.cancelled' });
    return this.toCorrectionDto(updated);
  }

  async exportAttendance(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = exportRequestSchema.parse(rawBody);
    const { payload } = await this.getDashboard(
      auth,
      { ...dto, page: 1, pageSize: 100 },
      { includeAllRows: true },
    );

    const columns: Array<ExportColumnDef<AttendanceDailyRowDto>> = [
      { headerLo: 'ວັນທີ (ICT)', headerEn: 'Date (ICT)', value: (r) => r.attendanceDate, width: 14 },
      { headerLo: 'ລະຫັດພະນັກງານ', headerEn: 'Emp Code', value: (r) => r.employeeCode, width: 16 },
      {
        headerLo: 'ຊື່ພະນັກງານ',
        headerEn: 'Employee',
        value: (r) => (dto.locale === 'lo' ? r.fullNameLo : r.fullNameEn),
        width: 24,
      },
      { headerLo: 'ພະແນກ', headerEn: 'Department', value: (r) => r.departmentCode, width: 12 },
      { headerLo: 'ກະເຮັດວຽກ', headerEn: 'Shift', value: (r) => r.shiftCode ?? '-', width: 16 },
      {
        headerLo: 'ເຂົ້າວຽກ (ICT)',
        headerEn: 'Check-In (ICT)',
        value: (r) => (r.firstInUtc ? formatTimeVientiane(new Date(r.firstInUtc)) : '-'),
        width: 20,
      },
      {
        headerLo: 'ອອກວຽກ (ICT)',
        headerEn: 'Check-Out (ICT)',
        value: (r) => (r.lastOutUtc ? formatTimeVientiane(new Date(r.lastOutUtc)) : '-'),
        width: 20,
      },
      { headerLo: 'ນາທີເຮັດວຽກ', headerEn: 'Worked (m)', value: (r) => r.workedMinutes, width: 12 },
      { headerLo: 'ມາຊ້າ (m)', headerEn: 'Late (m)', value: (r) => r.lateMinutes, width: 12 },
      { headerLo: 'OT (m)', headerEn: 'OT (m)', value: (r) => r.overtimeMinutes, width: 12 },
      {
        headerLo: 'ສະຖານະ',
        headerEn: 'Status',
        value: (r) =>
          STATUS_DISPLAY[r.status as AttendanceStatus][dto.locale as 'lo' | 'en'] ?? r.status,
        width: 18,
      },
    ];

    return this.exportService.generateExport<AttendanceDailyRowDto>({
      auth,
      moduleCode: 'M03',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານການເຂົ້າ-ອອກວຽກປະຈຳວັນ M-Office (M03)',
      titleEn: 'M-Office Daily Attendance Report (M03)',
      filters: {
        from: payload.activeRange.from,
        to: payload.activeRange.to,
        departmentId: dto.departmentId ?? null,
        crossFilterKey: dto.crossFilterKey ?? null,
        crossFilterValue: dto.crossFilterValue ?? null,
      },
      rows: payload.table.items,
      columns,
      correlationId,
    });
  }

  private buildOrderBy(
    sortBy?: string,
    sortDir: 'asc' | 'desc' = 'desc',
  ): Prisma.AttendanceDailyOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'employeeCode':
        return [{ employee: { employeeCode: sortDir } }, { attendanceDate: 'desc' }];
      case 'status':
        return [{ status: sortDir }, { attendanceDate: 'desc' }];
      case 'workedMinutes':
        return [{ workedMinutes: sortDir }, { attendanceDate: 'desc' }];
      case 'lateMinutes':
        return [{ lateMinutes: sortDir }, { attendanceDate: 'desc' }];
      default:
        return [{ attendanceDate: sortDir }, { employee: { employeeCode: 'asc' } }];
    }
  }

  async getOwnMonthlySnapshotForEss(
    auth: AuthContext,
    fromStr: string,
    toStr: string,
    todayStr: string,
  ) {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    if (!auth.employeeId) {
      return {
        todayAttendance: {
          dateLocal: todayStr,
          status: null as AttendanceStatusDto | null,
          firstInLocal: null,
          lastOutLocal: null,
          firstInUtc: null,
          lastOutUtc: null,
          rawPunchCount: 0,
          shiftCode: null,
          shiftNameLo: null,
          shiftNameEn: null,
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          workedMinutes: 0,
          lateMinutes: 0,
        },
        monthlyAttendance: {
          monthLabel: todayStr.slice(0, 7),
          scheduledDays: 0,
          presentDays: 0,
          lateDays: 0,
          leaveDays: 0,
          absentDays: 0,
          holidayDays: 0,
          businessTripDays: 0,
          missingPunchDays: 0,
          attendanceRatePct: 0,
          totalWorkedMinutes: 0,
          totalOvertimeMinutes: 0,
          dailySeries: [] as Array<{
            date: string;
            status: AttendanceStatusDto;
            workedHours: number;
            lateMinutes: number;
          }>,
          statusBreakdown: [] as Array<{ status: AttendanceStatusDto; count: number }>,
        },
        dailyRows: [] as AttendanceDailyRowDto[],
        recentLeaveDays: [] as Array<{ dateLocal: string; notes: string | null }>,
        pendingCorrections: [] as AttendanceCorrectionDto[],
      };
    }

    const empId = auth.employeeId;
    if (fromStr <= todayStr && toStr <= todayStr) {
      await this.processRangeInternal({
        from: todayStr,
        to: todayStr,
        employeeIds: [empId],
        onlyMissing: true,
      }).catch(() => undefined);
    }

    const fromDate = parseDateOnlyUtc(fromStr);
    const toDate = parseDateOnlyUtc(toStr);

    const [dailyRows, todayPunches, corrections, leaveRows] = await Promise.all([
      this.prisma.attendanceDaily.findMany({
        where: { employeeId: empId, attendanceDate: { gte: fromDate, lte: toDate } },
        orderBy: { attendanceDate: 'asc' },
        include: {
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
          departmentSnapshot: { select: { code: true, nameLo: true, nameEn: true } },
          shift: { select: { code: true, nameLo: true, nameEn: true, isOvernight: true } },
        },
      }),
      this.prisma.attendanceRawLog.findMany({
        where: {
          employeeId: empId,
          punchTimeUtc: {
            gte: vientianeLocalToUtc(todayStr, '00:00'),
            lte: vientianeLocalToUtc(addDaysIsoDate(todayStr, 1), '06:00'),
          },
        },
        orderBy: { punchTimeUtc: 'asc' },
      }),
      this.prisma.attendanceCorrection.findMany({
        where: {
          employeeId: empId,
          status: { in: [CorrectionApprovalStatus.PENDING, CorrectionApprovalStatus.RETURNED] },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              departmentId: true,
              department: { select: { code: true } },
            },
          },
          reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
          attachmentFile: { select: { originalName: true } },
        },
      }),
      this.prisma.attendanceDaily.findMany({
        where: {
          employeeId: empId,
          OR: [{ hasApprovedLeave: true }, { status: AttendanceStatus.LEAVE }],
        },
        orderBy: { attendanceDate: 'desc' },
        take: 20,
        select: { attendanceDate: true, notes: true },
      }),
    ]);

    const mappedDaily = dailyRows.map((d) => this.toDailyRowDto(d));
    const todayRow = mappedDaily.find((d) => d.attendanceDate === todayStr) ?? null;

    let scheduledDays = 0;
    let presentDays = 0;
    let lateDays = 0;
    let leaveDays = 0;
    let absentDays = 0;
    let holidayDays = 0;
    let businessTripDays = 0;
    let missingPunchDays = 0;
    let notYetDueDays = 0;
    let totalWorkedMinutes = 0;
    let totalOvertimeMinutes = 0;

    const statusCounts = new Map<AttendanceStatusDto, number>();
    for (const row of mappedDaily) {
      if (row.isScheduled) scheduledDays += 1;
      if (row.status === 'PRESENT') presentDays += 1;
      else if (row.status === 'LATE') lateDays += 1;
      else if (row.status === 'LEAVE') leaveDays += 1;
      else if (row.status === 'ABSENT') absentDays += 1;
      else if (row.status === 'HOLIDAY') holidayDays += 1;
      else if (row.status === 'BUSINESS_TRIP') businessTripDays += 1;
      else if (row.status === 'MISSING_PUNCH') missingPunchDays += 1;
      else if (row.status === 'NOT_YET_DUE') notYetDueDays += 1;

      totalWorkedMinutes += row.workedMinutes;
      totalOvertimeMinutes += row.overtimeMinutes;
      statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1);
    }

    const effSched = Math.max(0, scheduledDays - notYetDueDays);
    const effAttended = presentDays + lateDays + businessTripDays;
    const attendanceRatePct = effSched > 0 ? Math.round((effAttended / effSched) * 1000) / 10 : 0;

    const firstPunch = todayPunches[0] ?? null;
    const lastPunch = todayPunches.length > 1 ? todayPunches[todayPunches.length - 1] : null;
    const firstInUtc =
      todayRow?.firstInUtc ?? (firstPunch ? firstPunch.punchTimeUtc.toISOString() : null);
    const lastOutUtc =
      todayRow?.lastOutUtc ?? (lastPunch ? lastPunch.punchTimeUtc.toISOString() : null);

    return {
      todayAttendance: {
        dateLocal: todayStr,
        status: todayRow?.status ?? null,
        firstInLocal: firstInUtc ? formatTimeVientiane(new Date(firstInUtc)) : null,
        lastOutLocal: lastOutUtc ? formatTimeVientiane(new Date(lastOutUtc)) : null,
        firstInUtc,
        lastOutUtc,
        rawPunchCount: Math.max(todayRow?.rawPunchCount ?? 0, todayPunches.length),
        shiftCode: todayRow?.shiftCode ?? null,
        shiftNameLo: todayRow?.shiftNameLo ?? null,
        shiftNameEn: todayRow?.shiftNameEn ?? null,
        scheduledStartLocal: todayRow?.scheduledStartUtc
          ? formatTimeVientiane(new Date(todayRow.scheduledStartUtc))
          : null,
        scheduledEndLocal: todayRow?.scheduledEndUtc
          ? formatTimeVientiane(new Date(todayRow.scheduledEndUtc))
          : null,
        workedMinutes: todayRow?.workedMinutes ?? 0,
        lateMinutes: todayRow?.lateMinutes ?? 0,
      },
      monthlyAttendance: {
        monthLabel: todayStr.slice(0, 7),
        scheduledDays,
        presentDays,
        lateDays,
        leaveDays,
        absentDays,
        holidayDays,
        businessTripDays,
        missingPunchDays,
        attendanceRatePct,
        totalWorkedMinutes,
        totalOvertimeMinutes,
        dailySeries: mappedDaily.map((d) => ({
          date: d.attendanceDate,
          status: d.status,
          workedHours: Math.round((d.workedMinutes / 60) * 100) / 100,
          lateMinutes: d.lateMinutes,
        })),
        statusBreakdown: Array.from(statusCounts.entries()).map(([status, count]) => ({
          status,
          count,
        })),
      },
      dailyRows: mappedDaily,
      recentLeaveDays: leaveRows.map((l) => ({
        dateLocal: formatDateOnlyIso(l.attendanceDate),
        notes: l.notes,
      })),
      pendingCorrections: corrections.map((c) => this.toCorrectionDto(c)),
    };
  }

  async getMasterSummaryForDashboard(params: {
    auth: AuthContext;
    allowedDeptIds: string[] | null;
    ownEmployeeOnly: boolean;
    fromStr: string;
    toStr: string;
    prevFromStr: string;
    prevToStr: string;
  }): Promise<{
    current: {
      scheduledCount: number;
      checkedInCount: number;
      onTimeCount: number;
      lateCount: number;
      leaveCount: number;
      absentCount: number;
      missingPunchCount: number;
      holidayCount: number;
      businessTripCount: number;
      notYetDueCount: number;
      attendanceRatePercent: number;
    };
    previous: {
      scheduledCount: number;
      checkedInCount: number;
      onTimeCount: number;
      lateCount: number;
      leaveCount: number;
      absentCount: number;
      attendanceRatePercent: number;
    };
    byStatus: Array<{ status: AttendanceStatusDto; count: number }>;
    trendPoints: Array<{
      date: string;
      present: number;
      late: number;
      leaveOrTrip: number;
      absentOrMissing: number;
      scheduled: number;
      attendanceRatePct: number;
    }>;
    byDepartment: Array<{
      departmentId: string;
      code: string;
      nameLo: string;
      nameEn: string;
      present: number;
      late: number;
      leaveOrTrip: number;
      absentOrMissing: number;
      scheduled: number;
      attendanceRatePct: number;
    }>;
    leaveDailyCount: number;
    feedItems: Array<{
      id: string;
      employeeCode: string;
      fullNameLo: string;
      fullNameEn: string;
      departmentCode: string;
      attendanceDate: string;
      status: AttendanceStatusDto;
    }>;
  }> {
    const todayStr = toVientianeDateStr(new Date());
    if (params.fromStr <= todayStr && params.toStr <= todayStr) {
      const days = enumerateDateRange(params.fromStr, params.toStr);
      if (days.length <= 7) {
        const emps = await this.prisma.employee.findMany({
          where: {
            deletedAt: null,
            employmentStatus: { not: 'TERMINATED' },
            ...(params.ownEmployeeOnly ? { id: params.auth.employeeId ?? '' } : {}),
            ...(params.allowedDeptIds ? { departmentId: { in: params.allowedDeptIds } } : {}),
          },
          select: { id: true },
        });
        if (emps.length > 0 && emps.length <= 150) {
          await this.processRangeInternal({
            from: params.fromStr,
            to: params.toStr,
            employeeIds: emps.map((e) => e.id),
            onlyMissing: true,
          });
        }
      }
    }

    const baseScopeWhere: Prisma.AttendanceDailyWhereInput = params.ownEmployeeOnly
      ? { employeeId: params.auth.employeeId ?? '' }
      : params.allowedDeptIds
        ? { departmentIdSnapshot: { in: params.allowedDeptIds } }
        : {};

    const fromDate = parseDateOnlyUtc(params.fromStr);
    const toDate = parseDateOnlyUtc(params.toStr);
    const prevFromDate = parseDateOnlyUtc(params.prevFromStr);
    const prevToDate = parseDateOnlyUtc(params.prevToStr);

    const [departments, currentRows, previousRows] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(params.allowedDeptIds ? { id: { in: params.allowedDeptIds } } : {}),
        },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, nameLo: true, nameEn: true },
      }),
      this.prisma.attendanceDaily.findMany({
        where: {
          AND: [baseScopeWhere, { attendanceDate: { gte: fromDate, lte: toDate } }],
        },
        orderBy: [{ attendanceDate: 'desc' }, { updatedAt: 'desc' }],
        select: {
          id: true,
          attendanceDate: true,
          status: true,
          firstInUtc: true,
          isScheduled: true,
          departmentIdSnapshot: true,
          departmentSnapshot: { select: { id: true, code: true, nameLo: true, nameEn: true } },
          employee: { select: { employeeCode: true, fullNameLo: true, fullNameEn: true } },
        },
      }),
      this.prisma.attendanceDaily.findMany({
        where: {
          AND: [baseScopeWhere, { attendanceDate: { gte: prevFromDate, lte: prevToDate } }],
        },
        select: { status: true, firstInUtc: true, isScheduled: true },
      }),
    ]);

    const curCounts = new Map<AttendanceStatus, number>(ALL_STATUSES.map((s) => [s, 0]));
    let curScheduled = 0;
    let curCheckedIn = 0;

    const deptAgg = new Map<
      string,
      {
        departmentId: string;
        code: string;
        nameLo: string;
        nameEn: string;
        present: number;
        late: number;
        leaveOrTrip: number;
        absentOrMissing: number;
        scheduled: number;
        notYetDue: number;
        businessTrip: number;
      }
    >();
    for (const d of departments) {
      deptAgg.set(d.id, {
        departmentId: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        absentOrMissing: 0,
        scheduled: 0,
        notYetDue: 0,
        businessTrip: 0,
      });
    }

    const spanDays = enumerateDateRange(params.fromStr, params.toStr).length;
    const useMonthlyBuckets = spanDays > 45;
    const trendAgg = new Map<
      string,
      {
        date: string;
        present: number;
        late: number;
        leaveOrTrip: number;
        absentOrMissing: number;
        scheduled: number;
        notYetDue: number;
        businessTrip: number;
      }
    >();

    for (const rec of currentRows) {
      curCounts.set(rec.status, (curCounts.get(rec.status) ?? 0) + 1);
      if (rec.isScheduled) curScheduled += 1;
      if (rec.firstInUtc !== null) curCheckedIn += 1;

      const dBucket = deptAgg.get(rec.departmentIdSnapshot) ?? {
        departmentId: rec.departmentIdSnapshot,
        code: rec.departmentSnapshot.code,
        nameLo: rec.departmentSnapshot.nameLo,
        nameEn: rec.departmentSnapshot.nameEn,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        absentOrMissing: 0,
        scheduled: 0,
        notYetDue: 0,
        businessTrip: 0,
      };
      if (rec.isScheduled) dBucket.scheduled += 1;
      if (rec.status === 'PRESENT') dBucket.present += 1;
      else if (rec.status === 'LATE') dBucket.late += 1;
      else if (rec.status === 'BUSINESS_TRIP') {
        dBucket.businessTrip += 1;
        dBucket.leaveOrTrip += 1;
      } else if (rec.status === 'LEAVE') dBucket.leaveOrTrip += 1;
      else if (rec.status === 'MISSING_PUNCH' || rec.status === 'ABSENT')
        dBucket.absentOrMissing += 1;
      else if (rec.status === 'NOT_YET_DUE') dBucket.notYetDue += 1;
      deptAgg.set(rec.departmentIdSnapshot, dBucket);

      const dateIso = formatDateOnlyIso(rec.attendanceDate);
      const tKey = useMonthlyBuckets ? dateIso.slice(0, 7) : dateIso;
      const tBucket = trendAgg.get(tKey) ?? {
        date: tKey,
        present: 0,
        late: 0,
        leaveOrTrip: 0,
        absentOrMissing: 0,
        scheduled: 0,
        notYetDue: 0,
        businessTrip: 0,
      };
      if (rec.isScheduled) tBucket.scheduled += 1;
      if (rec.status === 'PRESENT') tBucket.present += 1;
      else if (rec.status === 'LATE') tBucket.late += 1;
      else if (rec.status === 'BUSINESS_TRIP') {
        tBucket.businessTrip += 1;
        tBucket.leaveOrTrip += 1;
      } else if (rec.status === 'LEAVE') tBucket.leaveOrTrip += 1;
      else if (rec.status === 'MISSING_PUNCH' || rec.status === 'ABSENT')
        tBucket.absentOrMissing += 1;
      else if (rec.status === 'NOT_YET_DUE') tBucket.notYetDue += 1;
      trendAgg.set(tKey, tBucket);
    }

    const onTimeCount = curCounts.get('PRESENT') ?? 0;
    const lateCount = curCounts.get('LATE') ?? 0;
    const leaveCount = curCounts.get('LEAVE') ?? 0;
    const absentCount = curCounts.get('ABSENT') ?? 0;
    const missingPunchCount = curCounts.get('MISSING_PUNCH') ?? 0;
    const holidayCount = curCounts.get('HOLIDAY') ?? 0;
    const businessTripCount = curCounts.get('BUSINESS_TRIP') ?? 0;
    const notYetDueCount = curCounts.get('NOT_YET_DUE') ?? 0;
    const curEligible = Math.max(0, curScheduled - notYetDueCount);
    const curAttended = onTimeCount + lateCount + businessTripCount;
    const curRate = curEligible > 0 ? Math.round((curAttended / curEligible) * 1000) / 10 : 0;

    let prevScheduled = 0;
    let prevCheckedIn = 0;
    let prevOnTime = 0;
    let prevLate = 0;
    let prevLeave = 0;
    let prevAbsent = 0;
    let prevTrip = 0;
    let prevNotDue = 0;
    for (const r of previousRows) {
      if (r.isScheduled) prevScheduled += 1;
      if (r.firstInUtc !== null) prevCheckedIn += 1;
      if (r.status === 'PRESENT') prevOnTime += 1;
      else if (r.status === 'LATE') prevLate += 1;
      else if (r.status === 'LEAVE') prevLeave += 1;
      else if (r.status === 'ABSENT') prevAbsent += 1;
      else if (r.status === 'BUSINESS_TRIP') prevTrip += 1;
      else if (r.status === 'NOT_YET_DUE') prevNotDue += 1;
    }
    const prevEligible = Math.max(0, prevScheduled - prevNotDue);
    const prevAttended = prevOnTime + prevLate + prevTrip;
    const prevRate = prevEligible > 0 ? Math.round((prevAttended / prevEligible) * 1000) / 10 : 0;

    const ratePct = (att: number, elig: number) =>
      elig > 0 ? Math.round((att / elig) * 1000) / 10 : 0;

    const trendPoints = Array.from(trendAgg.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((p) => {
        const elig = Math.max(0, p.scheduled - p.notYetDue);
        return {
          date: p.date,
          present: p.present,
          late: p.late,
          leaveOrTrip: p.leaveOrTrip,
          absentOrMissing: p.absentOrMissing,
          scheduled: p.scheduled,
          attendanceRatePct: ratePct(p.present + p.late + p.businessTrip, elig),
        };
      });

    const byDepartment = Array.from(deptAgg.values()).map((d) => {
      const elig = Math.max(0, d.scheduled - d.notYetDue);
      return {
        departmentId: d.departmentId,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        present: d.present,
        late: d.late,
        leaveOrTrip: d.leaveOrTrip,
        absentOrMissing: d.absentOrMissing,
        scheduled: d.scheduled,
        attendanceRatePct: ratePct(d.present + d.late + d.businessTrip, elig),
      };
    });

    const feedItems = currentRows
      .filter((r) => ['LATE', 'ABSENT', 'MISSING_PUNCH', 'LEAVE'].includes(r.status))
      .slice(0, 30)
      .map((r) => ({
        id: r.id,
        employeeCode: r.employee.employeeCode,
        fullNameLo: r.employee.fullNameLo,
        fullNameEn: r.employee.fullNameEn,
        departmentCode: r.departmentSnapshot.code,
        attendanceDate: formatDateOnlyIso(r.attendanceDate),
        status: r.status as AttendanceStatusDto,
      }));

    return {
      current: {
        scheduledCount: curScheduled,
        checkedInCount: curCheckedIn,
        onTimeCount,
        lateCount,
        leaveCount,
        absentCount,
        missingPunchCount,
        holidayCount,
        businessTripCount,
        notYetDueCount,
        attendanceRatePercent: curRate,
      },
      previous: {
        scheduledCount: prevScheduled,
        checkedInCount: prevCheckedIn,
        onTimeCount: prevOnTime,
        lateCount: prevLate,
        leaveCount: prevLeave,
        absentCount: prevAbsent,
        attendanceRatePercent: prevRate,
      },
      byStatus: ALL_STATUSES.map((s) => ({
        status: s as AttendanceStatusDto,
        count: curCounts.get(s) ?? 0,
      })),
      trendPoints,
      byDepartment,
      leaveDailyCount: leaveCount,
      feedItems,
    };
  }

  async getReportRowsForM13(params: {
    auth: AuthContext;
    mode: 'DAILY' | 'TIMESHEET' | 'LATE_MISSING' | 'LEAVE_DAILY';
    departmentId?: string;
    m13AllowedDeptIds: string[] | null;
    from?: string;
    to?: string;
    locale: 'lo' | 'en';
  }): Promise<{
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const { where: scopeWhere, appliedScope } = this.buildDailyScopeWhere(
      params.auth,
      'attendance:record:view',
      params.departmentId,
    );

    const todayStr = toVientianeDateStr(new Date());
    let fromStr = params.from ?? '';
    let toStr = params.to ?? '';
    if (!fromStr || !toStr) {
      if (params.mode === 'TIMESHEET') {
        fromStr = fromStr || `${todayStr.slice(0, 7)}-01`;
        const [yy = 2026, mm = 1] = fromStr.split('-').map(Number);
        toStr = toStr || formatDateOnlyIso(new Date(Date.UTC(yy, mm, 0)));
      } else {
        toStr = toStr || todayStr;
        fromStr = fromStr || addDaysIsoDate(toStr, -30);
      }
    }

    const clauses: Prisma.AttendanceDailyWhereInput[] = [
      scopeWhere,
      {
        attendanceDate: {
          gte: parseDateOnlyUtc(fromStr),
          lte: parseDateOnlyUtc(toStr),
        },
      },
    ];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({ departmentIdSnapshot: { in: params.m13AllowedDeptIds } });
    }
    if (params.mode === 'LATE_MISSING') {
      clauses.push({
        OR: [{ status: { in: ['LATE', 'MISSING_PUNCH', 'ABSENT'] } }, { lateMinutes: { gt: 0 } }],
      });
    } else if (params.mode === 'LEAVE_DAILY') {
      clauses.push({
        status: { in: ['LEAVE', 'BUSINESS_TRIP'] },
      });
    }

    const fmtHm = (d: Date | null) =>
      d
        ? new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Vientiane',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(d)
        : null;

    const rawRows = await this.prisma.attendanceDaily.findMany({
      where: { AND: clauses },
      orderBy: [{ attendanceDate: 'desc' }, { employee: { employeeCode: 'asc' } }],
      take: 5000,
      include: {
        employee: { select: { id: true, employeeCode: true, fullNameLo: true, fullNameEn: true } },
        departmentSnapshot: { select: { code: true } },
        shift: { select: { code: true } },
      },
    });

    if (params.mode === 'TIMESHEET') {
      const aggMap = new Map<
        string,
        {
          month: string;
          employeeCode: string;
          fullName: string;
          departmentCode: string;
          scheduledDays: number;
          presentDays: number;
          lateDays: number;
          leaveDays: number;
          absentDays: number;
          missingPunchDays: number;
          workedMins: number;
          otMins: number;
        }
      >();
      for (const r of rawRows) {
        const month = formatDateOnlyIso(r.attendanceDate).slice(0, 7);
        const key = `${r.employee.id}:${month}`;
        const cur = aggMap.get(key) ?? {
          month,
          employeeCode: r.employee.employeeCode,
          fullName: params.locale === 'lo' ? r.employee.fullNameLo : r.employee.fullNameEn,
          departmentCode: r.departmentSnapshot.code,
          scheduledDays: 0,
          presentDays: 0,
          lateDays: 0,
          leaveDays: 0,
          absentDays: 0,
          missingPunchDays: 0,
          workedMins: 0,
          otMins: 0,
        };
        if (r.isScheduled) cur.scheduledDays += 1;
        if (r.status === 'PRESENT') cur.presentDays += 1;
        else if (r.status === 'LATE') cur.lateDays += 1;
        else if (r.status === 'LEAVE') cur.leaveDays += 1;
        else if (r.status === 'ABSENT') cur.absentDays += 1;
        else if (r.status === 'MISSING_PUNCH') cur.missingPunchDays += 1;
        cur.workedMins += r.workedMinutes;
        cur.otMins += r.overtimeMinutes;
        aggMap.set(key, cur);
      }
      return {
        appliedScope,
        rows: Array.from(aggMap.values()).map((a) => ({
          month: a.month,
          employeeCode: a.employeeCode,
          fullName: a.fullName,
          departmentCode: a.departmentCode,
          scheduledDays: a.scheduledDays,
          presentDays: a.presentDays,
          lateDays: a.lateDays,
          leaveDays: a.leaveDays,
          absentDays: a.absentDays,
          missingPunchDays: a.missingPunchDays,
          totalWorkedHours: Math.round((a.workedMins / 60) * 100) / 100,
          totalOvertimeHours: Math.round((a.otMins / 60) * 100) / 100,
        })),
      };
    }

    if (params.mode === 'LEAVE_DAILY') {
      return {
        appliedScope,
        rows: rawRows.map((r) => ({
          recordSource: 'M03_ATTENDANCE_LEAVE',
          referenceCode: r.employee.employeeCode,
          employeeOrRequester:
            params.locale === 'lo' ? r.employee.fullNameLo : r.employee.fullNameEn,
          departmentCode: r.departmentSnapshot.code,
          dateLocal: formatDateOnlyIso(r.attendanceDate),
          status: r.status,
          notes: r.notes,
        })),
      };
    }

    return {
      appliedScope,
      rows: rawRows.map((r) => ({
        attendanceDate: formatDateOnlyIso(r.attendanceDate),
        employeeCode: r.employee.employeeCode,
        fullName: params.locale === 'lo' ? r.employee.fullNameLo : r.employee.fullNameEn,
        departmentCode: r.departmentSnapshot.code,
        shiftCode: r.shift?.code ?? '-',
        firstInLocal: fmtHm(r.firstInUtc),
        lastOutLocal: fmtHm(r.lastOutUtc),
        workedHours: Math.round((r.workedMinutes / 60) * 100) / 100,
        lateMinutes: r.lateMinutes,
        overtimeMinutes: r.overtimeMinutes,
        status: r.status,
        notes: r.notes,
      })),
    };
  }
}

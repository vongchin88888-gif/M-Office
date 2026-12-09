import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Holiday, Shift, WorkSchedule } from '@moffice/database';
import type { EmployeeShiftDto, HolidayDto, ShiftDto, WorkScheduleDto } from '@moffice/types';
import {
  assignEmployeeShiftSchema,
  bulkAssignDepartmentShiftSchema,
  createHolidaySchema,
  createShiftSchema,
  createWorkScheduleSchema,
  updateHolidaySchema,
  updateShiftSchema,
  updateWorkScheduleSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { SseService } from '../../platform/sse/sse.service';
import {
  formatDateOnlyIso,
  parseDateOnlyUtc,
  type ScheduleRuleInput,
  type ShiftRuleInput,
} from './attendance-calculator';

@Injectable()
export class AttendanceScheduleService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  toWorkScheduleDto(
    row: WorkSchedule & { department?: { code: string } | null; _count?: { shifts: number } },
  ): WorkScheduleDto {
    const workingDays = Array.isArray(row.workingDaysJson)
      ? row.workingDaysJson.map((d) => Number(d)).filter((n) => n >= 1 && n <= 7)
      : [1, 2, 3, 4, 5];
    return {
      id: row.id,
      code: row.code,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      timezone: row.timezone,
      workingDays,
      evaluationCutoffLocal: row.evaluationCutoffLocal,
      duplicateDebounceSeconds: row.duplicateDebounceSeconds,
      overtimeMinMinutes: row.overtimeMinMinutes,
      overtimeMaxDailyMinutes: row.overtimeMaxDailyMinutes,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      isPlaceholder: row.isPlaceholder,
      isDefault: row.isDefault,
      isActive: row.isActive,
      shiftCount: row._count?.shifts,
    };
  }

  toShiftDto(row: Shift & { workSchedule?: { code: string } | null }): ShiftDto {
    return {
      id: row.id,
      workScheduleId: row.workScheduleId,
      workScheduleCode: row.workSchedule?.code,
      code: row.code,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      startTimeLocal: row.startTimeLocal,
      endTimeLocal: row.endTimeLocal,
      isOvernight: row.isOvernight,
      breakStartLocal: row.breakStartLocal,
      breakEndLocal: row.breakEndLocal,
      breakMinutes: row.breakMinutes,
      graceLateMinutes: row.graceLateMinutes,
      graceEarlyLeaveMinutes: row.graceEarlyLeaveMinutes,
      missingCheckoutCutoffMinutes: row.missingCheckoutCutoffMinutes,
      standardWorkMinutes: row.standardWorkMinutes,
      overtimeEnabled: row.overtimeEnabled,
      isPlaceholder: row.isPlaceholder,
      isActive: row.isActive,
    };
  }

  toHolidayDto(row: Holiday & { department?: { code: string } | null }): HolidayDto {
    return {
      id: row.id,
      holidayDate: formatDateOnlyIso(row.holidayDate),
      year: row.year,
      nameLo: row.nameLo,
      nameEn: row.nameEn,
      scope: row.scope,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      isPaid: row.isPaid,
      isRecurring: row.isRecurring,
      isActive: row.isActive,
    };
  }

  async listSchedules(): Promise<WorkScheduleDto[]> {
    const rows = await this.prisma.workSchedule.findMany({
      where: { deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
      include: {
        department: { select: { code: true } },
        _count: { select: { shifts: { where: { deletedAt: null } } } },
      },
    });
    return rows.map((r) => this.toWorkScheduleDto(r));
  }

  async createSchedule(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkScheduleDto> {
    const dto = createWorkScheduleSchema.parse(rawBody);
    const existing = await this.prisma.workSchedule.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Work schedule code ${dto.code} already exists.`,
      });
    }
    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, deletedAt: null },
      });
      if (!dept)
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Department not found.',
        });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.workSchedule.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }
      const row = await tx.workSchedule.create({
        data: {
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          timezone: dto.timezone,
          workingDaysJson: dto.workingDays,
          evaluationCutoffLocal: dto.evaluationCutoffLocal,
          duplicateDebounceSeconds: dto.duplicateDebounceSeconds,
          overtimeMinMinutes: dto.overtimeMinMinutes,
          overtimeMaxDailyMinutes: dto.overtimeMaxDailyMinutes,
          departmentId: dto.departmentId ?? null,
          isPlaceholder: dto.isPlaceholder,
          isDefault: dto.isDefault,
          isActive: dto.isActive,
        },
        include: { department: { select: { code: true } }, _count: { select: { shifts: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'WorkSchedule',
          entityId: row.id,
          correlationId,
          metadataJson: { code: row.code, evaluationCutoffLocal: row.evaluationCutoffLocal },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return this.toWorkScheduleDto(created);
  }

  async updateSchedule(
    auth: AuthContext,
    id: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<WorkScheduleDto> {
    const dto = updateWorkScheduleSchema.parse(rawBody);
    const existing = await this.prisma.workSchedule.findFirst({ where: { id, deletedAt: null } });
    if (!existing)
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Work schedule not found.',
      });

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.workSchedule.updateMany({
          where: { isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      const row = await tx.workSchedule.update({
        where: { id },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
          ...(dto.workingDays !== undefined ? { workingDaysJson: dto.workingDays } : {}),
          ...(dto.evaluationCutoffLocal !== undefined
            ? { evaluationCutoffLocal: dto.evaluationCutoffLocal }
            : {}),
          ...(dto.duplicateDebounceSeconds !== undefined
            ? { duplicateDebounceSeconds: dto.duplicateDebounceSeconds }
            : {}),
          ...(dto.overtimeMinMinutes !== undefined
            ? { overtimeMinMinutes: dto.overtimeMinMinutes }
            : {}),
          ...(dto.overtimeMaxDailyMinutes !== undefined
            ? { overtimeMaxDailyMinutes: dto.overtimeMaxDailyMinutes }
            : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.isPlaceholder !== undefined ? { isPlaceholder: dto.isPlaceholder } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: { department: { select: { code: true } }, _count: { select: { shifts: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'WorkSchedule',
          entityId: row.id,
          correlationId,
          metadataJson: { code: row.code },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return this.toWorkScheduleDto(updated);
  }

  async listShifts(): Promise<ShiftDto[]> {
    const rows = await this.prisma.shift.findMany({
      where: { deletedAt: null },
      orderBy: [{ code: 'asc' }],
      include: { workSchedule: { select: { code: true } } },
    });
    return rows.map((r) => this.toShiftDto(r));
  }

  async createShift(auth: AuthContext, rawBody: unknown, correlationId: string): Promise<ShiftDto> {
    const dto = createShiftSchema.parse(rawBody);
    const dup = await this.prisma.shift.findUnique({ where: { code: dto.code } });
    if (dup) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Shift code ${dto.code} already exists.`,
      });
    }
    const sched = await this.prisma.workSchedule.findFirst({
      where: { id: dto.workScheduleId, deletedAt: null },
    });
    if (!sched)
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Work schedule not found.',
      });

    const isOvernight = dto.isOvernight || dto.endTimeLocal <= dto.startTimeLocal;
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.shift.create({
        data: {
          workScheduleId: dto.workScheduleId,
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          startTimeLocal: dto.startTimeLocal,
          endTimeLocal: dto.endTimeLocal,
          isOvernight,
          breakStartLocal: dto.breakStartLocal ?? null,
          breakEndLocal: dto.breakEndLocal ?? null,
          breakMinutes: dto.breakMinutes,
          graceLateMinutes: dto.graceLateMinutes,
          graceEarlyLeaveMinutes: dto.graceEarlyLeaveMinutes,
          missingCheckoutCutoffMinutes: dto.missingCheckoutCutoffMinutes,
          standardWorkMinutes: dto.standardWorkMinutes,
          overtimeEnabled: dto.overtimeEnabled,
          isPlaceholder: dto.isPlaceholder,
          isActive: dto.isActive,
        },
        include: { workSchedule: { select: { code: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'Shift',
          entityId: row.id,
          correlationId,
          metadataJson: {
            code: row.code,
            startTimeLocal: row.startTimeLocal,
            endTimeLocal: row.endTimeLocal,
            isOvernight,
          },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return this.toShiftDto(created);
  }

  async updateShift(
    auth: AuthContext,
    id: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ShiftDto> {
    const dto = updateShiftSchema.parse(rawBody);
    const existing = await this.prisma.shift.findFirst({ where: { id, deletedAt: null } });
    if (!existing)
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Shift not found.' });

    const nextStart = dto.startTimeLocal ?? existing.startTimeLocal;
    const nextEnd = dto.endTimeLocal ?? existing.endTimeLocal;
    const isOvernight = dto.isOvernight ?? nextEnd <= nextStart;

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.shift.update({
        where: { id },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.startTimeLocal !== undefined ? { startTimeLocal: dto.startTimeLocal } : {}),
          ...(dto.endTimeLocal !== undefined ? { endTimeLocal: dto.endTimeLocal } : {}),
          isOvernight,
          ...(dto.breakStartLocal !== undefined ? { breakStartLocal: dto.breakStartLocal } : {}),
          ...(dto.breakEndLocal !== undefined ? { breakEndLocal: dto.breakEndLocal } : {}),
          ...(dto.breakMinutes !== undefined ? { breakMinutes: dto.breakMinutes } : {}),
          ...(dto.graceLateMinutes !== undefined ? { graceLateMinutes: dto.graceLateMinutes } : {}),
          ...(dto.graceEarlyLeaveMinutes !== undefined
            ? { graceEarlyLeaveMinutes: dto.graceEarlyLeaveMinutes }
            : {}),
          ...(dto.missingCheckoutCutoffMinutes !== undefined
            ? { missingCheckoutCutoffMinutes: dto.missingCheckoutCutoffMinutes }
            : {}),
          ...(dto.standardWorkMinutes !== undefined
            ? { standardWorkMinutes: dto.standardWorkMinutes }
            : {}),
          ...(dto.overtimeEnabled !== undefined ? { overtimeEnabled: dto.overtimeEnabled } : {}),
          ...(dto.isPlaceholder !== undefined ? { isPlaceholder: dto.isPlaceholder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: { workSchedule: { select: { code: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'Shift',
          entityId: row.id,
          correlationId,
          metadataJson: { code: row.code },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return this.toShiftDto(updated);
  }

  async listEmployeeShifts(employeeId?: string): Promise<EmployeeShiftDto[]> {
    const rows = await this.prisma.employeeShift.findMany({
      where: employeeId ? { employeeId } : undefined,
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      take: 250,
      include: {
        employee: {
          select: {
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            department: { select: { code: true } },
          },
        },
        workSchedule: { select: { code: true } },
        shift: {
          select: {
            code: true,
            nameLo: true,
            nameEn: true,
            isOvernight: true,
            startTimeLocal: true,
            endTimeLocal: true,
          },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeCode: r.employee.employeeCode,
      fullNameLo: r.employee.fullNameLo,
      fullNameEn: r.employee.fullNameEn,
      departmentCode: r.employee.department.code,
      workScheduleId: r.workScheduleId,
      workScheduleCode: r.workSchedule.code,
      shiftId: r.shiftId,
      shiftCode: r.shift.code,
      shiftNameLo: r.shift.nameLo,
      shiftNameEn: r.shift.nameEn,
      isOvernight: r.shift.isOvernight,
      startTimeLocal: r.shift.startTimeLocal,
      endTimeLocal: r.shift.endTimeLocal,
      effectiveFrom: formatDateOnlyIso(r.effectiveFrom),
      effectiveTo: r.effectiveTo ? formatDateOnlyIso(r.effectiveTo) : null,
      note: r.note,
    }));
  }

  async assignEmployeeShift(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeShiftDto> {
    const dto = assignEmployeeShiftSchema.parse(rawBody);
    const [emp, shift] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: dto.employeeId, deletedAt: null } }),
      this.prisma.shift.findFirst({
        where: { id: dto.shiftId, workScheduleId: dto.workScheduleId, deletedAt: null },
      }),
    ]);
    if (!emp)
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    if (!shift) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Shift does not belong to the selected work schedule.',
      });
    }

    const fromDate = parseDateOnlyUtc(dto.effectiveFrom);
    const toDate = dto.effectiveTo ? parseDateOnlyUtc(dto.effectiveTo) : null;

    const created = await this.prisma.$transaction(async (tx) => {
      // Close any prior open-ended shift assignment cleanly just before new effectiveFrom
      const dayBefore = new Date(fromDate.getTime() - 86_400_000);
      await tx.employeeShift.updateMany({
        where: {
          employeeId: dto.employeeId,
          effectiveTo: null,
          effectiveFrom: { lt: fromDate },
        },
        data: { effectiveTo: dayBefore },
      });

      const row = await tx.employeeShift.create({
        data: {
          employeeId: dto.employeeId,
          workScheduleId: dto.workScheduleId,
          shiftId: dto.shiftId,
          effectiveFrom: fromDate,
          effectiveTo: toDate,
          note: dto.note ?? null,
          assignedByUserId: auth.userId,
        },
        include: {
          employee: {
            select: {
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
              department: { select: { code: true } },
            },
          },
          workSchedule: { select: { code: true } },
          shift: {
            select: {
              code: true,
              nameLo: true,
              nameEn: true,
              isOvernight: true,
              startTimeLocal: true,
              endTimeLocal: true,
            },
          },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'ASSIGN',
          entityType: 'EmployeeShift',
          entityId: row.id,
          correlationId,
          metadataJson: {
            employeeCode: row.employee.employeeCode,
            shiftCode: row.shift.code,
            effectiveFrom: dto.effectiveFrom,
          },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return {
      id: created.id,
      employeeId: created.employeeId,
      employeeCode: created.employee.employeeCode,
      fullNameLo: created.employee.fullNameLo,
      fullNameEn: created.employee.fullNameEn,
      departmentCode: created.employee.department.code,
      workScheduleId: created.workScheduleId,
      workScheduleCode: created.workSchedule.code,
      shiftId: created.shiftId,
      shiftCode: created.shift.code,
      shiftNameLo: created.shift.nameLo,
      shiftNameEn: created.shift.nameEn,
      isOvernight: created.shift.isOvernight,
      startTimeLocal: created.shift.startTimeLocal,
      endTimeLocal: created.shift.endTimeLocal,
      effectiveFrom: formatDateOnlyIso(created.effectiveFrom),
      effectiveTo: created.effectiveTo ? formatDateOnlyIso(created.effectiveTo) : null,
      note: created.note,
    };
  }

  async bulkAssignDepartmentShift(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = bulkAssignDepartmentShiftSchema.parse(rawBody);
    const shift = await this.prisma.shift.findFirst({
      where: { id: dto.shiftId, workScheduleId: dto.workScheduleId, deletedAt: null },
    });
    if (!shift) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Shift and schedule mismatch.',
      });
    }
    const employees = await this.prisma.employee.findMany({
      where: {
        departmentId: dto.departmentId,
        deletedAt: null,
        employmentStatus: { not: 'TERMINATED' },
      },
      select: { id: true },
    });
    if (employees.length === 0) {
      return { assignedCount: 0 };
    }

    const fromDate = parseDateOnlyUtc(dto.effectiveFrom);
    const toDate = dto.effectiveTo ? parseDateOnlyUtc(dto.effectiveTo) : null;
    const dayBefore = new Date(fromDate.getTime() - 86_400_000);

    await this.prisma.$transaction(async (tx) => {
      await tx.employeeShift.updateMany({
        where: {
          employeeId: { in: employees.map((e) => e.id) },
          effectiveTo: null,
          effectiveFrom: { lt: fromDate },
        },
        data: { effectiveTo: dayBefore },
      });
      await tx.employeeShift.createMany({
        data: employees.map((e) => ({
          employeeId: e.id,
          workScheduleId: dto.workScheduleId,
          shiftId: dto.shiftId,
          effectiveFrom: fromDate,
          effectiveTo: toDate,
          note: dto.note ?? null,
          assignedByUserId: auth.userId,
        })),
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'ASSIGN',
          entityType: 'DepartmentBulkShift',
          entityId: dto.departmentId,
          correlationId,
          metadataJson: {
            shiftId: dto.shiftId,
            assignedCount: employees.length,
            effectiveFrom: dto.effectiveFrom,
          },
        },
      });
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.schedule.updated' });
    return { assignedCount: employees.length };
  }

  async listHolidays(year?: number): Promise<HolidayDto[]> {
    const rows = await this.prisma.holiday.findMany({
      where: year ? { year } : undefined,
      orderBy: [{ holidayDate: 'asc' }],
      include: { department: { select: { code: true } } },
    });
    return rows.map((r) => this.toHolidayDto(r));
  }

  async createHoliday(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HolidayDto> {
    const dto = createHolidaySchema.parse(rawBody);
    if (dto.scope === 'DEPARTMENT' && !dto.departmentId) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_FAILED',
        message: 'departmentId is required when holiday scope is DEPARTMENT.',
      });
    }
    const holidayDate = parseDateOnlyUtc(dto.holidayDate);
    const year = Number(dto.holidayDate.slice(0, 4));
    const dup = await this.prisma.holiday.findFirst({
      where: {
        holidayDate,
        scope: dto.scope,
        departmentId: dto.departmentId ?? null,
      },
    });
    if (dup) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: 'A holiday already exists for this date and scope.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.holiday.create({
        data: {
          holidayDate,
          year,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          scope: dto.scope,
          departmentId: dto.departmentId ?? null,
          isPaid: dto.isPaid,
          isRecurring: dto.isRecurring,
          isActive: dto.isActive,
        },
        include: { department: { select: { code: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'Holiday',
          entityId: row.id,
          correlationId,
          metadataJson: { holidayDate: dto.holidayDate, scope: row.scope },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.holiday.updated' });
    return this.toHolidayDto(created);
  }

  async updateHoliday(
    auth: AuthContext,
    id: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HolidayDto> {
    const dto = updateHolidaySchema.parse(rawBody);
    const existing = await this.prisma.holiday.findUnique({ where: { id } });
    if (!existing)
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Holiday not found.' });

    const holidayDate = dto.holidayDate ? parseDateOnlyUtc(dto.holidayDate) : undefined;
    const year = dto.holidayDate ? Number(dto.holidayDate.slice(0, 4)) : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.holiday.update({
        where: { id },
        data: {
          ...(holidayDate ? { holidayDate, year } : {}),
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.scope !== undefined ? { scope: dto.scope } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
          ...(dto.isRecurring !== undefined ? { isRecurring: dto.isRecurring } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: { department: { select: { code: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'UPDATE',
          entityType: 'Holiday',
          entityId: row.id,
          correlationId,
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.holiday.updated' });
    return this.toHolidayDto(updated);
  }

  toScheduleRule(row: WorkSchedule): ScheduleRuleInput {
    const workingDays = Array.isArray(row.workingDaysJson)
      ? row.workingDaysJson.map((d) => Number(d)).filter((n) => n >= 1 && n <= 7)
      : [1, 2, 3, 4, 5];
    return {
      id: row.id,
      workingDays,
      evaluationCutoffLocal: row.evaluationCutoffLocal,
      duplicateDebounceSeconds: row.duplicateDebounceSeconds,
      overtimeMinMinutes: row.overtimeMinMinutes,
      overtimeMaxDailyMinutes: row.overtimeMaxDailyMinutes,
    };
  }

  toShiftRule(row: Shift): ShiftRuleInput {
    return {
      id: row.id,
      startTimeLocal: row.startTimeLocal,
      endTimeLocal: row.endTimeLocal,
      isOvernight: row.isOvernight,
      breakStartLocal: row.breakStartLocal,
      breakEndLocal: row.breakEndLocal,
      breakMinutes: row.breakMinutes,
      graceLateMinutes: row.graceLateMinutes,
      graceEarlyLeaveMinutes: row.graceEarlyLeaveMinutes,
      missingCheckoutCutoffMinutes: row.missingCheckoutCutoffMinutes,
      standardWorkMinutes: row.standardWorkMinutes,
      overtimeEnabled: row.overtimeEnabled,
    };
  }
}

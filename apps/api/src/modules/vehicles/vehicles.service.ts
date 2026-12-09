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
  FileObjectStatus,
  Prisma,
  SecuritySeverity,
  VehicleBookingStatus,
  VehicleMaintenanceStatus,
  VehicleStatus,
} from '@moffice/database';
import type {
  DriverDto,
  VehicleAvailabilitySlotDto,
  VehicleBookingRowDto,
  VehicleDto,
  VehicleFuelLogDto,
  VehicleMaintenanceLogDto,
  VehicleReminderDto,
} from '@moffice/types';
import {
  assignVehicleBookingSchema,
  cancelVehicleBookingSchema,
  createDriverSchema,
  createFuelLogSchema,
  createMaintenanceLogSchema,
  createVehicleBookingSchema,
  createVehicleSchema,
  dispatchVehicleBookingSchema,
  returnVehicleBookingSchema,
  updateDriverSchema,
  updateMaintenanceLogSchema,
  updateVehicleBookingSchema,
  updateVehicleSchema,
  vehicleAvailabilityQuerySchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import { NotificationsService } from '../platform-ui/notifications.service';
import {
  daysBetweenLocalDates,
  maskDriverLicense,
  toVientianeDateString,
  validateTripOdometer,
  vientianeDateEndToUtc,
  vientianeDateStartToUtc,
} from './vehicle-schedule.util';

export const VEHICLE_OCCUPANCY_STATUSES: VehicleBookingStatus[] = [
  VehicleBookingStatus.PENDING_APPROVAL,
  VehicleBookingStatus.APPROVED,
  VehicleBookingStatus.DISPATCHED,
];

export const BOOKING_ROW_INCLUDE = {
  requesterUser: { select: { id: true, displayNameLo: true, displayNameEn: true } },
  department: { select: { id: true, code: true, nameLo: true, nameEn: true } },
  vehicle: {
    select: {
      id: true,
      vehicleCode: true,
      plateNumber: true,
      make: true,
      model: true,
      capacitySeats: true,
      odometerKm: true,
      status: true,
    },
  },
  driver: {
    select: {
      id: true,
      driverCode: true,
      employee: { select: { fullNameLo: true, fullNameEn: true } },
    },
  },
  tripLog: {
    select: {
      id: true,
      tripCode: true,
      vehicleRequestId: true,
      vehicleId: true,
      driverId: true,
      startOdometerKm: true,
      endOdometerKm: true,
      distanceKm: true,
      actualDepartureAtUtc: true,
      actualReturnAtUtc: true,
      conditionNotes: true,
    },
  },
} satisfies Prisma.VehicleRequestInclude;

type BookingWithRowInclude = Prisma.VehicleRequestGetPayload<{
  include: typeof BOOKING_ROW_INCLUDE;
}>;

@Injectable()
export class VehiclesService implements ApprovalSubjectHandler, OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('VehicleBookingRequest', this);
  }

  private async nextCodeInTx(
    tx: Prisma.TransactionClient,
    table:
      | 'vehicle'
      | 'driver'
      | 'vehicleRequest'
      | 'vehicleTripLog'
      | 'vehicleFuelLog'
      | 'vehicleMaintenanceLog',
    prefix: string,
    padLength = 5,
    withYear = true,
  ): Promise<string> {
    const year = toVientianeDateString(new Date()).slice(0, 4);
    const fullPrefix = withYear ? `${prefix}-${year}-` : `${prefix}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m09-seq:${fullPrefix}`}))`;

    let latestCode: string | null = null;
    if (table === 'vehicle') {
      const row = await tx.vehicle.findFirst({
        where: { vehicleCode: { startsWith: fullPrefix } },
        orderBy: { vehicleCode: 'desc' },
        select: { vehicleCode: true },
      });
      latestCode = row?.vehicleCode ?? null;
    } else if (table === 'driver') {
      const row = await tx.driver.findFirst({
        where: { driverCode: { startsWith: fullPrefix } },
        orderBy: { driverCode: 'desc' },
        select: { driverCode: true },
      });
      latestCode = row?.driverCode ?? null;
    } else if (table === 'vehicleRequest') {
      const row = await tx.vehicleRequest.findFirst({
        where: { requestCode: { startsWith: fullPrefix } },
        orderBy: { requestCode: 'desc' },
        select: { requestCode: true },
      });
      latestCode = row?.requestCode ?? null;
    } else if (table === 'vehicleTripLog') {
      const row = await tx.vehicleTripLog.findFirst({
        where: { tripCode: { startsWith: fullPrefix } },
        orderBy: { tripCode: 'desc' },
        select: { tripCode: true },
      });
      latestCode = row?.tripCode ?? null;
    } else if (table === 'vehicleFuelLog') {
      const row = await tx.vehicleFuelLog.findFirst({
        where: { fuelCode: { startsWith: fullPrefix } },
        orderBy: { fuelCode: 'desc' },
        select: { fuelCode: true },
      });
      latestCode = row?.fuelCode ?? null;
    } else {
      const row = await tx.vehicleMaintenanceLog.findFirst({
        where: { maintenanceCode: { startsWith: fullPrefix } },
        orderBy: { maintenanceCode: 'desc' },
        select: { maintenanceCode: true },
      });
      latestCode = row?.maintenanceCode ?? null;
    }

    const seq = latestCode ? Number.parseInt(latestCode.slice(fullPrefix.length), 10) + 1 : 1;
    const safeSeq = Number.isFinite(seq) && seq > 0 ? seq : 1;
    return `${fullPrefix}${String(safeSeq).padStart(padLength, '0')}`;
  }

  private async acquireResourceLocksInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string | null | undefined,
    driverId: string | null | undefined,
  ): Promise<void> {
    const keys: string[] = [];
    if (vehicleId) keys.push(`m09-veh:${vehicleId}`);
    if (driverId) keys.push(`m09-drv:${driverId}`);
    keys.sort();
    for (const k of keys) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${k}))`;
    }
  }

  private async assertNoConflictsInTx(
    tx: Prisma.TransactionClient,
    params: {
      excludeBookingId?: string;
      vehicleId?: string | null;
      driverId?: string | null;
      departureAtUtc: Date;
      returnAtUtc: Date;
      passengerCount: number;
    },
  ): Promise<void> {
    if (params.returnAtUtc <= params.departureAtUtc) {
      throw new BadRequestException({
        code: 'INVALID_BOOKING_WINDOW',
        message: 'Return timestamp must be strictly after departure timestamp.',
      });
    }

    if (params.vehicleId) {
      const vehicle = await tx.vehicle.findFirst({
        where: { id: params.vehicleId, deletedAt: null },
      });
      if (!vehicle) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Vehicle not found.',
        });
      }
      if (vehicle.status === VehicleStatus.INACTIVE) {
        throw new UnprocessableEntityException({
          code: 'VEHICLE_INACTIVE',
          message: 'Inactive vehicle cannot be booked or dispatched.',
        });
      }
      if (vehicle.status === VehicleStatus.MAINTENANCE) {
        throw new UnprocessableEntityException({
          code: 'VEHICLE_UNDER_MAINTENANCE',
          message: 'Vehicle is currently under maintenance and cannot be reserved.',
        });
      }
      if (params.passengerCount > vehicle.capacitySeats) {
        throw new UnprocessableEntityException({
          code: 'VEHICLE_CAPACITY_EXCEEDED',
          message: `Passenger count (${params.passengerCount}) exceeds vehicle capacity (${vehicle.capacitySeats}).`,
        });
      }

      const conflictingBooking = await tx.vehicleRequest.findFirst({
        where: {
          deletedAt: null,
          vehicleId: vehicle.id,
          ...(params.excludeBookingId ? { id: { not: params.excludeBookingId } } : {}),
          status: { in: VEHICLE_OCCUPANCY_STATUSES },
          departureAtUtc: { lt: params.returnAtUtc },
          returnAtUtc: { gt: params.departureAtUtc },
        },
        select: { id: true, requestCode: true, departureAtUtc: true, returnAtUtc: true },
      });
      if (conflictingBooking) {
        throw new ConflictException({
          code: 'VEHICLE_BOOKING_CONFLICT',
          message: `Vehicle ${vehicle.plateNumber} is already reserved (${conflictingBooking.requestCode}) during this window.`,
          details: { conflictingRequestCode: conflictingBooking.requestCode },
        });
      }
    }

    if (params.driverId) {
      const driver = await tx.driver.findFirst({
        where: { id: params.driverId, deletedAt: null },
        include: { employee: { select: { fullNameEn: true } } },
      });
      if (!driver) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Driver not found.',
        });
      }
      if (!driver.isAvailable) {
        throw new UnprocessableEntityException({
          code: 'DRIVER_UNAVAILABLE',
          message: 'Selected driver is currently marked unavailable.',
        });
      }
      const returnDateStr = toVientianeDateString(params.returnAtUtc);
      const licenseExpiryStr = toVientianeDateString(driver.licenseExpiryDate);
      if (licenseExpiryStr < returnDateStr) {
        throw new UnprocessableEntityException({
          code: 'DRIVER_LICENSE_EXPIRED',
          message: `Driver license expires (${licenseExpiryStr}) prior to planned return (${returnDateStr}).`,
        });
      }

      const driverConflict = await tx.vehicleRequest.findFirst({
        where: {
          deletedAt: null,
          driverId: driver.id,
          ...(params.excludeBookingId ? { id: { not: params.excludeBookingId } } : {}),
          status: { in: VEHICLE_OCCUPANCY_STATUSES },
          departureAtUtc: { lt: params.returnAtUtc },
          returnAtUtc: { gt: params.departureAtUtc },
        },
        select: { id: true, requestCode: true },
      });
      if (driverConflict) {
        throw new ConflictException({
          code: 'DRIVER_BOOKING_CONFLICT',
          message: `Driver ${driver.employee.fullNameEn} is already scheduled (${driverConflict.requestCode}) during this window.`,
          details: { conflictingRequestCode: driverConflict.requestCode },
        });
      }
    }
  }

  toVehicleDto(row: {
    id: string;
    vehicleCode: string;
    plateNumber: string;
    make: string;
    model: string;
    year: number | null;
    colorLo: string | null;
    colorEn: string | null;
    vehicleType: VehicleDto['vehicleType'];
    fuelType: VehicleDto['fuelType'];
    capacitySeats: number;
    departmentId: string | null;
    department?: { code: string; nameLo: string; nameEn: string } | null;
    odometerKm: number;
    registrationExpiryDate: Date | null;
    insuranceExpiryDate: Date | null;
    inspectionExpiryDate: Date | null;
    nextMaintenanceDate: Date | null;
    nextMaintenanceKm: number | null;
    status: VehicleDto['status'];
    gpsTrackingEnabled: boolean;
    notes: string | null;
    createdAt: Date;
  }): VehicleDto {
    const fmtDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    return {
      id: row.id,
      vehicleCode: row.vehicleCode,
      plateNumber: row.plateNumber,
      make: row.make,
      model: row.model,
      year: row.year,
      colorLo: row.colorLo,
      colorEn: row.colorEn,
      vehicleType: row.vehicleType,
      fuelType: row.fuelType,
      capacitySeats: row.capacitySeats,
      departmentId: row.departmentId,
      departmentCode: row.department?.code ?? null,
      departmentNameLo: row.department?.nameLo ?? null,
      departmentNameEn: row.department?.nameEn ?? null,
      odometerKm: row.odometerKm,
      registrationExpiryDate: fmtDate(row.registrationExpiryDate),
      insuranceExpiryDate: fmtDate(row.insuranceExpiryDate),
      inspectionExpiryDate: fmtDate(row.inspectionExpiryDate),
      nextMaintenanceDate: fmtDate(row.nextMaintenanceDate),
      nextMaintenanceKm: row.nextMaintenanceKm,
      status: row.status,
      gpsTrackingEnabled: row.gpsTrackingEnabled,
      notes: row.notes,
      createdAtUtc: row.createdAt.toISOString(),
    };
  }

  toBookingRowDto(row: BookingWithRowInclude): VehicleBookingRowDto {
    return {
      id: row.id,
      requestCode: row.requestCode,
      requesterUserId: row.requesterUserId,
      requesterEmployeeId: row.requesterEmployeeId,
      requesterNameLo: row.requesterUser.displayNameLo,
      requesterNameEn: row.requesterUser.displayNameEn,
      departmentId: row.departmentId,
      departmentCode: row.department.code,
      departmentNameLo: row.department.nameLo,
      departmentNameEn: row.department.nameEn,
      vehicleId: row.vehicleId,
      vehicleCode: row.vehicle?.vehicleCode ?? null,
      plateNumber: row.vehicle?.plateNumber ?? null,
      vehicleMakeModel: row.vehicle ? `${row.vehicle.make} ${row.vehicle.model}` : null,
      driverId: row.driverId,
      driverCode: row.driver?.driverCode ?? null,
      driverNameLo: row.driver?.employee.fullNameLo ?? null,
      driverNameEn: row.driver?.employee.fullNameEn ?? null,
      purposeLo: row.purposeLo,
      purposeEn: row.purposeEn,
      destinationLo: row.destinationLo,
      destinationEn: row.destinationEn,
      passengerCount: row.passengerCount,
      requiresDriver: row.requiresDriver,
      departureAtUtc: row.departureAtUtc.toISOString(),
      returnAtUtc: row.returnAtUtc.toISOString(),
      departureDateLocal: row.departureDateLocal,
      returnDateLocal: row.returnDateLocal,
      status: row.status,
      workflowInstanceId: row.workflowInstanceId,
      cancellationReason: row.cancellationReason,
      dispatchedAtUtc: row.dispatchedAtUtc ? row.dispatchedAtUtc.toISOString() : null,
      returnedAtUtc: row.returnedAtUtc ? row.returnedAtUtc.toISOString() : null,
      notes: row.notes,
      tripLog: row.tripLog
        ? {
            id: row.tripLog.id,
            tripCode: row.tripLog.tripCode,
            vehicleRequestId: row.tripLog.vehicleRequestId,
            requestCode: row.requestCode,
            vehicleId: row.tripLog.vehicleId,
            vehicleCode: row.vehicle?.vehicleCode ?? '',
            plateNumber: row.vehicle?.plateNumber ?? '',
            driverId: row.tripLog.driverId,
            driverCode: row.driver?.driverCode ?? null,
            driverNameLo: row.driver?.employee.fullNameLo ?? null,
            driverNameEn: row.driver?.employee.fullNameEn ?? null,
            destinationLo: row.destinationLo,
            destinationEn: row.destinationEn,
            startOdometerKm: row.tripLog.startOdometerKm,
            endOdometerKm: row.tripLog.endOdometerKm,
            distanceKm: row.tripLog.distanceKm,
            actualDepartureAtUtc: row.tripLog.actualDepartureAtUtc.toISOString(),
            actualReturnAtUtc: row.tripLog.actualReturnAtUtc
              ? row.tripLog.actualReturnAtUtc.toISOString()
              : null,
            conditionNotes: row.tripLog.conditionNotes,
          }
        : null,
      createdAtUtc: row.createdAt.toISOString(),
    };
  }

  async onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    if (ctx.subjectType !== 'VehicleBookingRequest') return;
    const booking = await ctx.tx.vehicleRequest.findUnique({ where: { id: ctx.subjectId } });
    if (!booking) return;

    if (
      booking.status === VehicleBookingStatus.DISPATCHED ||
      booking.status === VehicleBookingStatus.COMPLETED ||
      booking.status === VehicleBookingStatus.CANCELLED
    ) {
      return;
    }

    if (ctx.status === 'APPROVED') {
      await this.acquireResourceLocksInTx(ctx.tx, booking.vehicleId, booking.driverId);
      await this.assertNoConflictsInTx(ctx.tx, {
        excludeBookingId: booking.id,
        vehicleId: booking.vehicleId,
        driverId: booking.driverId,
        departureAtUtc: booking.departureAtUtc,
        returnAtUtc: booking.returnAtUtc,
        passengerCount: booking.passengerCount,
      });
      await ctx.tx.vehicleRequest.update({
        where: { id: booking.id },
        data: { status: VehicleBookingStatus.APPROVED },
      });
    } else if (ctx.status === 'RETURNED') {
      await ctx.tx.vehicleRequest.update({
        where: { id: booking.id },
        data: { status: VehicleBookingStatus.RETURNED },
      });
    } else if (ctx.status === 'REJECTED') {
      await ctx.tx.vehicleRequest.update({
        where: { id: booking.id },
        data: {
          status: VehicleBookingStatus.REJECTED,
          cancellationReason: ctx.comment ?? 'Rejected via M07 approval workflow',
          cancelledAtUtc: new Date(),
          cancelledByUserId: ctx.actorUserId,
        },
      });
    } else if (ctx.status === 'CANCELLED') {
      await ctx.tx.vehicleRequest.update({
        where: { id: booking.id },
        data: {
          status: VehicleBookingStatus.CANCELLED,
          cancellationReason: ctx.comment ?? 'Cancelled via M07 approval workflow',
          cancelledAtUtc: new Date(),
          cancelledByUserId: ctx.actorUserId,
        },
      });
    }

    await ctx.tx.auditLog.create({
      data: {
        actorUserId: ctx.actorUserId,
        moduleCode: 'M09',
        action: `VEHICLE_BOOKING_${ctx.status}`,
        entityType: 'VehicleRequest',
        entityId: booking.id,
        correlationId: ctx.correlationId,
        metadataJson: {
          requestCode: booking.requestCode,
          workflowOutcome: ctx.status,
        },
      },
    });
  }

  async listVehicles(): Promise<VehicleDto[]> {
    const rows = await this.prisma.vehicle.findMany({
      where: { deletedAt: null },
      include: {
        department: { select: { code: true, nameLo: true, nameEn: true } },
      },
      orderBy: [{ vehicleCode: 'asc' }],
    });
    return rows.map((r) => this.toVehicleDto(r));
  }

  async createVehicle(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleDto> {
    const dto = createVehicleSchema.parse(rawBody ?? {});
    const existing = await this.prisma.vehicle.findFirst({
      where: {
        OR: [{ vehicleCode: dto.vehicleCode }, { plateNumber: dto.plateNumber }],
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_VEHICLE',
        message: 'A vehicle with this vehicleCode or plateNumber already exists.',
      });
    }

    const toDateOrNull = (s: string | null | undefined) =>
      s ? new Date(`${s}T00:00:00.000Z`) : null;

    const created = await this.prisma.$transaction(async (tx) => {
      const v = await tx.vehicle.create({
        data: {
          vehicleCode: dto.vehicleCode,
          plateNumber: dto.plateNumber,
          make: dto.make,
          model: dto.model,
          year: dto.year ?? null,
          colorLo: dto.colorLo ?? null,
          colorEn: dto.colorEn ?? null,
          vehicleType: dto.vehicleType,
          fuelType: dto.fuelType,
          capacitySeats: dto.capacitySeats,
          departmentId: dto.departmentId ?? null,
          odometerKm: dto.odometerKm,
          registrationExpiryDate: toDateOrNull(dto.registrationExpiryDate),
          insuranceExpiryDate: toDateOrNull(dto.insuranceExpiryDate),
          inspectionExpiryDate: toDateOrNull(dto.inspectionExpiryDate),
          nextMaintenanceDate: toDateOrNull(dto.nextMaintenanceDate),
          nextMaintenanceKm: dto.nextMaintenanceKm ?? null,
          status: dto.status,
          gpsTrackingEnabled: false,
          notes: dto.notes ?? null,
          createdByUserId: auth.userId,
        },
        include: { department: { select: { code: true, nameLo: true, nameEn: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_CREATED',
          entityType: 'Vehicle',
          entityId: v.id,
          correlationId,
          metadataJson: { vehicleCode: v.vehicleCode, plateNumber: v.plateNumber },
        },
      });
      return v;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.fleet.updated' });
    return this.toVehicleDto(created);
  }

  async updateVehicle(
    auth: AuthContext,
    vehicleId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleDto> {
    const dto = updateVehicleSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Vehicle not found.' });
    }
    if (dto.odometerKm !== undefined && dto.odometerKm < current.odometerKm) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: `Updated odometer (${dto.odometerKm} km) cannot be lower than recorded odometer (${current.odometerKm} km).`,
      });
    }

    const toDatePatch = (s: string | null | undefined) =>
      s === undefined ? undefined : s === null ? null : new Date(`${s}T00:00:00.000Z`);

    const updated = await this.prisma.$transaction(async (tx) => {
      const v = await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          ...(dto.vehicleCode ? { vehicleCode: dto.vehicleCode } : {}),
          ...(dto.plateNumber ? { plateNumber: dto.plateNumber } : {}),
          ...(dto.make ? { make: dto.make } : {}),
          ...(dto.model ? { model: dto.model } : {}),
          ...(dto.year !== undefined ? { year: dto.year } : {}),
          ...(dto.colorLo !== undefined ? { colorLo: dto.colorLo } : {}),
          ...(dto.colorEn !== undefined ? { colorEn: dto.colorEn } : {}),
          ...(dto.vehicleType ? { vehicleType: dto.vehicleType } : {}),
          ...(dto.fuelType ? { fuelType: dto.fuelType } : {}),
          ...(dto.capacitySeats !== undefined ? { capacitySeats: dto.capacitySeats } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.odometerKm !== undefined ? { odometerKm: dto.odometerKm } : {}),
          ...(dto.registrationExpiryDate !== undefined
            ? { registrationExpiryDate: toDatePatch(dto.registrationExpiryDate) }
            : {}),
          ...(dto.insuranceExpiryDate !== undefined
            ? { insuranceExpiryDate: toDatePatch(dto.insuranceExpiryDate) }
            : {}),
          ...(dto.inspectionExpiryDate !== undefined
            ? { inspectionExpiryDate: toDatePatch(dto.inspectionExpiryDate) }
            : {}),
          ...(dto.nextMaintenanceDate !== undefined
            ? { nextMaintenanceDate: toDatePatch(dto.nextMaintenanceDate) }
            : {}),
          ...(dto.nextMaintenanceKm !== undefined
            ? { nextMaintenanceKm: dto.nextMaintenanceKm }
            : {}),
          ...(dto.status ? { status: dto.status } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        },
        include: { department: { select: { code: true, nameLo: true, nameEn: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_UPDATED',
          entityType: 'Vehicle',
          entityId: v.id,
          correlationId,
          metadataJson: { vehicleCode: v.vehicleCode, status: v.status },
        },
      });
      return v;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.fleet.updated' });
    return this.toVehicleDto(updated);
  }

  async listDrivers(auth: AuthContext): Promise<DriverDto[]> {
    const allowFullLicense =
      auth.permissionMap.has('vehicles:fleet:manage') || auth.permissionMap.has('hr:pii:read');
    const rows = await this.prisma.driver.findMany({
      where: { deletedAt: null },
      include: {
        employee: {
          select: {
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            department: { select: { code: true } },
          },
        },
      },
      orderBy: [{ driverCode: 'asc' }],
    });

    return rows.map((d) => ({
      id: d.id,
      driverCode: d.driverCode,
      employeeId: d.employeeId,
      employeeCode: d.employee.employeeCode,
      fullNameLo: d.employee.fullNameLo,
      fullNameEn: d.employee.fullNameEn,
      departmentCode: d.employee.department.code,
      licenseNumber: maskDriverLicense(d.licenseNumber, allowFullLicense),
      licenseCategory: d.licenseCategory,
      licenseExpiryDate: d.licenseExpiryDate.toISOString().slice(0, 10),
      isAvailable: d.isAvailable,
      notes: d.notes,
    }));
  }

  async createDriver(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DriverDto> {
    const dto = createDriverSchema.parse(rawBody ?? {});
    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, deletedAt: null },
      include: { department: { select: { code: true } } },
    });
    if (!employee) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    const dup = await this.prisma.driver.findFirst({
      where: {
        OR: [
          { driverCode: dto.driverCode },
          { employeeId: dto.employeeId },
          { licenseNumber: dto.licenseNumber },
        ],
      },
      select: { id: true },
    });
    if (dup) {
      throw new ConflictException({
        code: 'DUPLICATE_DRIVER',
        message: 'Driver code, employee profile, or license number is already registered.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.driver.create({
        data: {
          driverCode: dto.driverCode,
          employeeId: dto.employeeId,
          licenseNumber: dto.licenseNumber,
          licenseCategory: dto.licenseCategory,
          licenseExpiryDate: new Date(`${dto.licenseExpiryDate}T00:00:00.000Z`),
          isAvailable: dto.isAvailable,
          notes: dto.notes ?? null,
          createdByUserId: auth.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'DRIVER_CREATED',
          entityType: 'Driver',
          entityId: row.id,
          correlationId,
          metadataJson: { driverCode: row.driverCode, employeeCode: employee.employeeCode },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.fleet.updated' });
    return {
      id: created.id,
      driverCode: created.driverCode,
      employeeId: created.employeeId,
      employeeCode: employee.employeeCode,
      fullNameLo: employee.fullNameLo,
      fullNameEn: employee.fullNameEn,
      departmentCode: employee.department.code,
      licenseNumber: created.licenseNumber,
      licenseCategory: created.licenseCategory,
      licenseExpiryDate: created.licenseExpiryDate.toISOString().slice(0, 10),
      isAvailable: created.isAvailable,
      notes: created.notes,
    };
  }

  async updateDriver(
    auth: AuthContext,
    driverId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<DriverDto> {
    const dto = updateDriverSchema.parse(rawBody ?? {});
    const current = await this.prisma.driver.findFirst({
      where: { id: driverId, deletedAt: null },
      include: {
        employee: {
          select: {
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
            department: { select: { code: true } },
          },
        },
      },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Driver not found.' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.driver.update({
        where: { id: driverId },
        data: {
          ...(dto.licenseNumber ? { licenseNumber: dto.licenseNumber } : {}),
          ...(dto.licenseCategory ? { licenseCategory: dto.licenseCategory } : {}),
          ...(dto.licenseExpiryDate
            ? { licenseExpiryDate: new Date(`${dto.licenseExpiryDate}T00:00:00.000Z`) }
            : {}),
          ...(dto.isAvailable !== undefined ? { isAvailable: dto.isAvailable } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'DRIVER_UPDATED',
          entityType: 'Driver',
          entityId: row.id,
          correlationId,
          metadataJson: { driverCode: row.driverCode, isAvailable: row.isAvailable },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.fleet.updated' });
    return {
      id: updated.id,
      driverCode: updated.driverCode,
      employeeId: updated.employeeId,
      employeeCode: current.employee.employeeCode,
      fullNameLo: current.employee.fullNameLo,
      fullNameEn: current.employee.fullNameEn,
      departmentCode: current.employee.department.code,
      licenseNumber: updated.licenseNumber,
      licenseCategory: updated.licenseCategory,
      licenseExpiryDate: updated.licenseExpiryDate.toISOString().slice(0, 10),
      isAvailable: updated.isAvailable,
      notes: updated.notes,
    };
  }

  async getAvailability(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{
    vehicles: VehicleDto[];
    drivers: DriverDto[];
    slots: VehicleAvailabilitySlotDto[];
  }> {
    const query = vehicleAvailabilityQuerySchema.parse(rawQuery);
    const startUtc = vientianeDateStartToUtc(query.from);
    const endUtc = vientianeDateEndToUtc(query.to);

    const isSuper = auth.roleCodes.includes('SUPER_ADMIN');
    const fleetGrant = auth.permissionMap.get('vehicles:fleet:view');
    const isGlobal = isSuper || fleetGrant?.dataScope === 'GLOBAL';
    const isDept = fleetGrant?.dataScope === 'DEPARTMENT';

    const [vehicles, drivers, occupiedRequests] = await Promise.all([
      this.listVehicles(),
      this.listDrivers(auth),
      this.prisma.vehicleRequest.findMany({
        where: {
          deletedAt: null,
          status: { in: VEHICLE_OCCUPANCY_STATUSES },
          ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
          departureAtUtc: { lt: endUtc },
          returnAtUtc: { gt: startUtc },
        },
        include: {
          vehicle: { select: { plateNumber: true } },
          department: { select: { code: true } },
        },
        orderBy: [{ departureAtUtc: 'asc' }],
      }),
    ]);

    return {
      vehicles,
      drivers,
      slots: occupiedRequests.map((r) => {
        const canSeeDetail =
          isGlobal ||
          r.requesterUserId === auth.userId ||
          (isDept &&
            (fleetGrant && fleetGrant.departmentScopeIds.length > 0
              ? fleetGrant.departmentScopeIds.includes(r.departmentId)
              : auth.departmentId === r.departmentId));
        return {
          requestId: r.id,
          requestCode: canSeeDetail ? r.requestCode : 'RESERVED',
          vehicleId: r.vehicleId,
          plateNumber: r.vehicle?.plateNumber ?? null,
          driverId: r.driverId,
          departmentCode: canSeeDetail ? r.department.code : '-',
          purposeLo: canSeeDetail ? r.purposeLo : 'ມີການຈອງແລ້ວ',
          purposeEn: canSeeDetail ? r.purposeEn : 'Reserved slot',
          destinationLo: canSeeDetail ? r.destinationLo : 'ຊ່ວງເວລາບໍ່ວ່າງ',
          destinationEn: canSeeDetail ? r.destinationEn : 'Occupied interval',
          departureAtUtc: r.departureAtUtc.toISOString(),
          returnAtUtc: r.returnAtUtc.toISOString(),
          departureDateLocal: r.departureDateLocal,
          returnDateLocal: r.returnDateLocal,
          status: r.status,
        };
      }),
    };
  }

  async createBooking(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = createVehicleBookingSchema.parse(rawBody ?? {});
    const targetDepartmentId = dto.departmentId ?? auth.departmentId;
    if (!targetDepartmentId) {
      throw new BadRequestException({
        code: 'DEPARTMENT_REQUIRED',
        message: 'A valid departmentId is required to submit a vehicle booking request.',
      });
    }

    // Enforce department scope on creation
    this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'vehicles:booking:create',
      targetDepartmentId,
    );

    const departureAtUtc = new Date(dto.departureAtUtc);
    const returnAtUtc = new Date(dto.returnAtUtc);
    const departureDateLocal = toVientianeDateString(departureAtUtc);
    const returnDateLocal = toVientianeDateString(returnAtUtc);

    const saved = await this.prisma.$transaction(async (tx) => {
      await this.acquireResourceLocksInTx(tx, dto.vehicleId, dto.driverId);
      await this.assertNoConflictsInTx(tx, {
        vehicleId: dto.vehicleId ?? null,
        driverId: dto.driverId ?? null,
        departureAtUtc,
        returnAtUtc,
        passengerCount: dto.passengerCount,
      });

      const requestCode = await this.nextCodeInTx(tx, 'vehicleRequest', 'VREQ', 5, true);
      const created = await tx.vehicleRequest.create({
        data: {
          requestCode,
          requesterUserId: auth.userId,
          requesterEmployeeId: auth.employeeId,
          departmentId: targetDepartmentId,
          vehicleId: dto.vehicleId ?? null,
          driverId: dto.driverId ?? null,
          purposeLo: dto.purposeLo,
          purposeEn: dto.purposeEn,
          destinationLo: dto.destinationLo,
          destinationEn: dto.destinationEn,
          passengerCount: dto.passengerCount,
          requiresDriver: dto.requiresDriver,
          departureAtUtc,
          returnAtUtc,
          departureDateLocal,
          returnDateLocal,
          status: dto.submitForApproval
            ? VehicleBookingStatus.PENDING_APPROVAL
            : VehicleBookingStatus.DRAFT,
          notes: dto.notes ?? null,
        },
      });

      if (dto.submitForApproval) {
        const started = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.VEHICLE_BOOKING,
          subjectType: 'VehicleBookingRequest',
          subjectId: created.id,
          subjectCode: created.requestCode,
          titleLo: `ຂໍຈອງພາຫະນະ ${created.requestCode} — ${created.destinationLo}`,
          titleEn: `Vehicle Booking ${created.requestCode} — ${created.destinationEn}`,
          summaryLo: created.purposeLo,
          summaryEn: created.purposeEn,
          departmentId: created.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: auth.employeeId,
          contextJson: {
            vehicleId: created.vehicleId,
            driverId: created.driverId,
            passengerCount: created.passengerCount,
            departureDateLocal,
            returnDateLocal,
          },
          correlationId,
        });
        await tx.vehicleRequest.update({
          where: { id: created.id },
          data: { workflowInstanceId: started.instance.id },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: dto.submitForApproval ? 'VEHICLE_BOOKING_SUBMITTED' : 'VEHICLE_BOOKING_DRAFTED',
          entityType: 'VehicleRequest',
          entityId: created.id,
          correlationId,
          metadataJson: {
            requestCode: created.requestCode,
            vehicleId: created.vehicleId,
            departureDateLocal,
            returnDateLocal,
          },
        },
      });

      return tx.vehicleRequest.findUniqueOrThrow({
        where: { id: created.id },
        include: BOOKING_ROW_INCLUDE,
      });
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.created' });
    return this.toBookingRowDto(saved);
  }

  private assertCanReadOrEditBooking(
    auth: AuthContext,
    booking: { requesterUserId: string; departmentId: string },
    permissionCode: string,
  ): void {
    const isSuper = auth.roleCodes.includes('SUPER_ADMIN');
    if (isSuper) return;
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
    );
    if (appliedScope === 'GLOBAL') return;
    if (appliedScope === 'DEPARTMENT') {
      const deptSet = new Set(
        allowedDepartmentIds ?? (auth.departmentId ? [auth.departmentId] : []),
      );
      if (deptSet.has(booking.departmentId) || booking.requesterUserId === auth.userId) return;
    }
    if (booking.requesterUserId === auth.userId) return;

    throw new ForbiddenException({
      code: 'RBAC_SCOPE_DENIED',
      message: 'You are not authorized to access or modify this vehicle booking request.',
    });
  }

  async updateBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = updateVehicleBookingSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Booking not found.' });
    }
    this.assertCanReadOrEditBooking(auth, current, 'vehicles:booking:update');

    if (
      current.status !== VehicleBookingStatus.DRAFT &&
      current.status !== VehicleBookingStatus.RETURNED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Only DRAFT or RETURNED bookings may be edited.',
      });
    }

    const nextVehicleId = dto.vehicleId !== undefined ? dto.vehicleId : current.vehicleId;
    const nextDriverId = dto.driverId !== undefined ? dto.driverId : current.driverId;
    const nextDep = dto.departureAtUtc ? new Date(dto.departureAtUtc) : current.departureAtUtc;
    const nextRet = dto.returnAtUtc ? new Date(dto.returnAtUtc) : current.returnAtUtc;
    const nextPassengers = dto.passengerCount ?? current.passengerCount;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquireResourceLocksInTx(tx, nextVehicleId, nextDriverId);
      await this.assertNoConflictsInTx(tx, {
        excludeBookingId: current.id,
        vehicleId: nextVehicleId,
        driverId: nextDriverId,
        departureAtUtc: nextDep,
        returnAtUtc: nextRet,
        passengerCount: nextPassengers,
      });

      const saved = await tx.vehicleRequest.update({
        where: { id: current.id },
        data: {
          vehicleId: nextVehicleId,
          driverId: nextDriverId,
          ...(dto.purposeLo ? { purposeLo: dto.purposeLo } : {}),
          ...(dto.purposeEn ? { purposeEn: dto.purposeEn } : {}),
          ...(dto.destinationLo ? { destinationLo: dto.destinationLo } : {}),
          ...(dto.destinationEn ? { destinationEn: dto.destinationEn } : {}),
          passengerCount: nextPassengers,
          ...(dto.requiresDriver !== undefined ? { requiresDriver: dto.requiresDriver } : {}),
          departureAtUtc: nextDep,
          returnAtUtc: nextRet,
          departureDateLocal: toVientianeDateString(nextDep),
          returnDateLocal: toVientianeDateString(nextRet),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        },
        include: BOOKING_ROW_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_BOOKING_UPDATED',
          entityType: 'VehicleRequest',
          entityId: current.id,
          correlationId,
          metadataJson: { requestCode: current.requestCode },
        },
      });
      return saved;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.updated' });
    return this.toBookingRowDto(updated);
  }

  async resubmitBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Booking not found.' });
    }
    this.assertCanReadOrEditBooking(auth, current, 'vehicles:booking:update');
    if (
      current.status !== VehicleBookingStatus.RETURNED &&
      current.status !== VehicleBookingStatus.DRAFT
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Only DRAFT or RETURNED bookings may be submitted or resubmitted.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await this.acquireResourceLocksInTx(tx, current.vehicleId, current.driverId);
      await this.assertNoConflictsInTx(tx, {
        excludeBookingId: current.id,
        vehicleId: current.vehicleId,
        driverId: current.driverId,
        departureAtUtc: current.departureAtUtc,
        returnAtUtc: current.returnAtUtc,
        passengerCount: current.passengerCount,
      });

      if (!current.workflowInstanceId) {
        const started = await this.approvalEngine.startWorkflowInTx(tx, {
          requestType: ApprovalRequestType.VEHICLE_BOOKING,
          subjectType: 'VehicleBookingRequest',
          subjectId: current.id,
          subjectCode: current.requestCode,
          titleLo: `ຂໍຈອງພາຫະນະ ${current.requestCode} — ${current.destinationLo}`,
          titleEn: `Vehicle Booking ${current.requestCode} — ${current.destinationEn}`,
          summaryLo: current.purposeLo,
          summaryEn: current.purposeEn,
          departmentId: current.departmentId,
          requesterUserId: auth.userId,
          requesterEmployeeId: auth.employeeId,
          correlationId,
        });
        await tx.vehicleRequest.update({
          where: { id: current.id },
          data: {
            workflowInstanceId: started.instance.id,
            status: VehicleBookingStatus.PENDING_APPROVAL,
          },
        });
      } else {
        await tx.vehicleRequest.update({
          where: { id: current.id },
          data: { status: VehicleBookingStatus.PENDING_APPROVAL },
        });
      }
    });

    if (current.workflowInstanceId) {
      await this.approvalEngine.resubmitInstance(
        auth,
        current.workflowInstanceId,
        rawBody ?? {},
        correlationId,
      );
    }

    const refreshed = await this.prisma.vehicleRequest.findUniqueOrThrow({
      where: { id: current.id },
      include: BOOKING_ROW_INCLUDE,
    });
    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.resubmitted' });
    return this.toBookingRowDto(refreshed);
  }

  async assignBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = assignVehicleBookingSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Booking not found.' });
    }
    const permToCheck = auth.permissionMap.has('vehicles:fleet:assign')
      ? 'vehicles:fleet:assign'
      : 'vehicles:fleet:manage';
    this.scopeAuth.assertDepartmentFilterAllowed(auth, permToCheck, current.departmentId);

    if (
      current.status === VehicleBookingStatus.COMPLETED ||
      current.status === VehicleBookingStatus.CANCELLED ||
      current.status === VehicleBookingStatus.REJECTED ||
      current.status === VehicleBookingStatus.DISPATCHED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Cannot reassign vehicle/driver after dispatch, completion, or cancellation.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquireResourceLocksInTx(tx, dto.vehicleId, dto.driverId);
      await this.assertNoConflictsInTx(tx, {
        excludeBookingId: current.id,
        vehicleId: dto.vehicleId,
        driverId: dto.driverId ?? null,
        departureAtUtc: current.departureAtUtc,
        returnAtUtc: current.returnAtUtc,
        passengerCount: current.passengerCount,
      });
      const saved = await tx.vehicleRequest.update({
        where: { id: current.id },
        data: {
          vehicleId: dto.vehicleId,
          driverId: dto.driverId ?? null,
        },
        include: BOOKING_ROW_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_DRIVER_ASSIGNED',
          entityType: 'VehicleRequest',
          entityId: current.id,
          correlationId,
          metadataJson: {
            requestCode: current.requestCode,
            vehicleId: dto.vehicleId,
            driverId: dto.driverId ?? null,
          },
        },
      });
      return saved;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.updated' });
    return this.toBookingRowDto(updated);
  }

  async cancelBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = cancelVehicleBookingSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Booking not found.' });
    }
    this.assertCanReadOrEditBooking(auth, current, 'vehicles:booking:cancel');

    if (
      current.status === VehicleBookingStatus.DISPATCHED ||
      current.status === VehicleBookingStatus.COMPLETED ||
      current.status === VehicleBookingStatus.CANCELLED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Dispatched, completed, or already cancelled bookings cannot be cancelled.',
      });
    }

    if (current.workflowInstanceId) {
      await this.approvalEngine.cancelInstance(
        auth,
        current.workflowInstanceId,
        { comment: dto.reason },
        correlationId,
      );
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.vehicleRequest.update({
        where: { id: current.id },
        data: {
          status: VehicleBookingStatus.CANCELLED,
          cancellationReason: dto.reason,
          cancelledAtUtc: new Date(),
          cancelledByUserId: auth.userId,
        },
        include: BOOKING_ROW_INCLUDE,
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_BOOKING_CANCELLED',
          entityType: 'VehicleRequest',
          entityId: current.id,
          correlationId,
          metadataJson: { requestCode: current.requestCode, reason: dto.reason },
        },
      });
      return saved;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.cancelled' });
    return this.toBookingRowDto(cancelled);
  }

  async dispatchBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = dispatchVehicleBookingSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
      include: { tripLog: true },
    });
    if (!current) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Booking not found.' });
    }
    const permToCheck = auth.permissionMap.has('vehicles:fleet:assign')
      ? 'vehicles:fleet:assign'
      : 'vehicles:fleet:manage';
    this.scopeAuth.assertDepartmentFilterAllowed(auth, permToCheck, current.departmentId);

    if (current.status !== VehicleBookingStatus.APPROVED) {
      throw new UnprocessableEntityException({
        code: 'BOOKING_NOT_APPROVED',
        message: 'Only APPROVED vehicle bookings can be dispatched.',
      });
    }
    if (current.tripLog) {
      throw new ConflictException({
        code: 'ALREADY_DISPATCHED',
        message: 'This vehicle booking has already been dispatched.',
      });
    }

    const vehicleId = dto.vehicleId ?? current.vehicleId;
    const driverId = dto.driverId !== undefined ? dto.driverId : current.driverId;
    if (!vehicleId) {
      throw new BadRequestException({
        code: 'VEHICLE_REQUIRED',
        message: 'Assign a vehicle before dispatching.',
      });
    }
    const departureAt = dto.actualDepartureAtUtc ? new Date(dto.actualDepartureAtUtc) : new Date();

    const dispatched = await this.prisma.$transaction(async (tx) => {
      await this.acquireResourceLocksInTx(tx, vehicleId, driverId);
      await this.assertNoConflictsInTx(tx, {
        excludeBookingId: current.id,
        vehicleId,
        driverId,
        departureAtUtc: current.departureAtUtc,
        returnAtUtc: current.returnAtUtc,
        passengerCount: current.passengerCount,
      });

      const vehicle = await tx.vehicle.findUniqueOrThrow({ where: { id: vehicleId } });
      if (vehicle.status === VehicleStatus.IN_USE) {
        throw new ConflictException({
          code: 'VEHICLE_ALREADY_IN_USE',
          message: `Vehicle ${vehicle.plateNumber} is currently marked IN_USE.`,
        });
      }

      const odoCheck = validateTripOdometer({
        vehicleOdometerKm: vehicle.odometerKm,
        startOdometerKm: dto.startOdometerKm,
      });
      if (!odoCheck.valid) {
        throw new UnprocessableEntityException({
          code: 'INVALID_ODOMETER_READING',
          message: odoCheck.reason ?? 'Invalid start odometer reading.',
        });
      }

      const tripCode = await this.nextCodeInTx(tx, 'vehicleTripLog', 'VTRP', 5, true);
      await tx.vehicleTripLog.create({
        data: {
          tripCode,
          vehicleRequestId: current.id,
          vehicleId,
          driverId: driverId ?? null,
          startOdometerKm: dto.startOdometerKm,
          distanceKm: 0,
          actualDepartureAtUtc: departureAt,
          conditionNotes: dto.notes ?? null,
          loggedByUserId: auth.userId,
        },
      });

      await tx.vehicle.update({
        where: { id: vehicleId },
        data: {
          status: VehicleStatus.IN_USE,
          odometerKm: Math.max(vehicle.odometerKm, dto.startOdometerKm),
        },
      });

      const saved = await tx.vehicleRequest.update({
        where: { id: current.id },
        data: {
          vehicleId,
          driverId: driverId ?? null,
          status: VehicleBookingStatus.DISPATCHED,
          dispatchedAtUtc: departureAt,
          dispatchedByUserId: auth.userId,
        },
        include: BOOKING_ROW_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_DISPATCHED',
          entityType: 'VehicleRequest',
          entityId: current.id,
          correlationId,
          metadataJson: {
            requestCode: current.requestCode,
            tripCode,
            vehicleId,
            startOdometerKm: dto.startOdometerKm,
          },
        },
      });

      return saved;
    });

    await this.notifications
      .createForUser({
        userId: dispatched.requesterUserId,
        moduleCode: 'M09',
        titleLo: `ພາຫະນະອອກເດີນທາງ: ${dispatched.requestCode}`,
        titleEn: `Vehicle Dispatched: ${dispatched.requestCode}`,
        messageLo: `ລົດທະບຽນ ${dispatched.vehicle?.plateNumber ?? ''} ໄດ້ຈັດສົ່ງແລ້ວ (${dispatched.destinationLo})`,
        messageEn: `Vehicle ${dispatched.vehicle?.plateNumber ?? ''} dispatched for ${dispatched.destinationEn}`,
        severity: SecuritySeverity.LOW,
        linkRoute: `/vehicles?bookingId=${dispatched.id}`,
      })
      .catch(() => undefined);

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.dispatched' });
    return this.toBookingRowDto(dispatched);
  }

  async returnBooking(
    auth: AuthContext,
    bookingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleBookingRowDto> {
    const dto = returnVehicleBookingSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleRequest.findFirst({
      where: { id: bookingId, deletedAt: null },
      include: { tripLog: true, vehicle: true },
    });
    if (!current || !current.tripLog || !current.vehicleId || !current.vehicle) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Dispatched vehicle booking and trip log not found.',
      });
    }
    const permToCheck = auth.permissionMap.has('vehicles:fleet:assign')
      ? 'vehicles:fleet:assign'
      : 'vehicles:fleet:manage';
    this.scopeAuth.assertDepartmentFilterAllowed(auth, permToCheck, current.departmentId);

    if (current.status !== VehicleBookingStatus.DISPATCHED) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE_TRANSITION',
        message: 'Only DISPATCHED bookings can record vehicle return.',
      });
    }

    const odoCheck = validateTripOdometer({
      vehicleOdometerKm: current.vehicle.odometerKm,
      startOdometerKm: current.tripLog.startOdometerKm,
      endOdometerKm: dto.endOdometerKm,
    });
    if (!odoCheck.valid) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: odoCheck.reason ?? 'End odometer must be >= start odometer.',
      });
    }
    if (
      dto.fuelRefill &&
      (dto.fuelRefill.odometerKm < current.tripLog.startOdometerKm ||
        dto.fuelRefill.odometerKm > dto.endOdometerKm)
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: 'Fuel refill odometer must be within the trip start and end odometer readings.',
      });
    }

    const returnAt = dto.actualReturnAtUtc ? new Date(dto.actualReturnAtUtc) : new Date();

    const completed = await this.prisma.$transaction(async (tx) => {
      await tx.vehicleTripLog.update({
        where: { id: current.tripLog!.id },
        data: {
          endOdometerKm: dto.endOdometerKm,
          distanceKm: odoCheck.distanceKm,
          actualReturnAtUtc: returnAt,
          conditionNotes: dto.conditionNotes ?? current.tripLog!.conditionNotes,
        },
      });

      if (dto.fuelRefill) {
        const fuelCode = await this.nextCodeInTx(tx, 'vehicleFuelLog', 'VFUE', 5, true);
        const totalCost = Math.round(dto.fuelRefill.liters * dto.fuelRefill.unitPrice * 100) / 100;
        await tx.vehicleFuelLog.create({
          data: {
            fuelCode,
            vehicleId: current.vehicleId!,
            vehicleRequestId: current.id,
            tripLogId: current.tripLog!.id,
            driverId: current.driverId,
            fueledAtUtc: returnAt,
            fueledDateLocal: toVientianeDateString(returnAt),
            odometerKm: dto.fuelRefill.odometerKm,
            liters: dto.fuelRefill.liters,
            unitPrice: dto.fuelRefill.unitPrice,
            totalCost,
            fuelType: current.vehicle!.fuelType,
            stationName: dto.fuelRefill.stationName ?? null,
            receiptFileId: dto.fuelRefill.receiptFileId ?? null,
            loggedByUserId: auth.userId,
          },
        });
      }

      const activeMaintCount = await tx.vehicleMaintenanceLog.count({
        where: {
          vehicleId: current.vehicleId!,
          status: VehicleMaintenanceStatus.IN_PROGRESS,
        },
      });

      await tx.vehicle.update({
        where: { id: current.vehicleId! },
        data: {
          odometerKm: Math.max(current.vehicle!.odometerKm, dto.endOdometerKm),
          status:
            dto.flagForMaintenance || activeMaintCount > 0
              ? VehicleStatus.MAINTENANCE
              : VehicleStatus.AVAILABLE,
        },
      });

      const saved = await tx.vehicleRequest.update({
        where: { id: current.id },
        data: {
          status: VehicleBookingStatus.COMPLETED,
          returnedAtUtc: returnAt,
          returnedByUserId: auth.userId,
        },
        include: BOOKING_ROW_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_RETURNED',
          entityType: 'VehicleRequest',
          entityId: current.id,
          correlationId,
          metadataJson: {
            requestCode: current.requestCode,
            startOdometerKm: current.tripLog!.startOdometerKm,
            endOdometerKm: dto.endOdometerKm,
            distanceKm: odoCheck.distanceKm,
          },
        },
      });
      return saved;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.booking.returned' });
    return this.toBookingRowDto(completed);
  }

  async createFuelLog(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleFuelLogDto> {
    const dto = createFuelLogSchema.parse(rawBody ?? {});
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: dto.vehicleId, deletedAt: null },
    });
    if (!vehicle) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Vehicle not found.' });
    }
    if (dto.vehicleRequestId) {
      const linkedReq = await this.prisma.vehicleRequest.findFirst({
        where: { id: dto.vehicleRequestId, deletedAt: null },
        select: { id: true, vehicleId: true },
      });
      if (!linkedReq || (linkedReq.vehicleId && linkedReq.vehicleId !== vehicle.id)) {
        throw new UnprocessableEntityException({
          code: 'INVALID_FUEL_BOOKING_LINK',
          message: 'Linked booking request was not found or belongs to a different vehicle.',
        });
      }
    }
    if (dto.tripLogId) {
      const linkedTrip = await this.prisma.vehicleTripLog.findUnique({
        where: { id: dto.tripLogId },
        select: { id: true, vehicleId: true, startOdometerKm: true },
      });
      if (!linkedTrip || linkedTrip.vehicleId !== vehicle.id) {
        throw new UnprocessableEntityException({
          code: 'INVALID_FUEL_TRIP_LINK',
          message: 'Linked trip log was not found or belongs to a different vehicle.',
        });
      }
      if (dto.odometerKm < linkedTrip.startOdometerKm) {
        throw new UnprocessableEntityException({
          code: 'INVALID_ODOMETER_READING',
          message: `Fuel odometer (${dto.odometerKm} km) cannot be below trip start odometer (${linkedTrip.startOdometerKm} km).`,
        });
      }
    } else if (dto.odometerKm < vehicle.odometerKm) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: `Fuel odometer (${dto.odometerKm} km) cannot be below current vehicle odometer (${vehicle.odometerKm} km).`,
      });
    }
    if (dto.receiptFileId) {
      const f = await this.prisma.fileObject.findFirst({
        where: { id: dto.receiptFileId, status: FileObjectStatus.ACTIVE },
      });
      if (!f) {
        throw new BadRequestException({
          code: 'INVALID_ATTACHMENT',
          message: 'Receipt file object is missing or unconfirmed.',
        });
      }
    }

    const fueledAtUtc = dto.fueledAtUtc ? new Date(dto.fueledAtUtc) : new Date();
    const totalCost = Math.round(dto.liters * dto.unitPrice * 100) / 100;

    const created = await this.prisma.$transaction(async (tx) => {
      const fuelCode = await this.nextCodeInTx(tx, 'vehicleFuelLog', 'VFUE', 5, true);
      const row = await tx.vehicleFuelLog.create({
        data: {
          fuelCode,
          vehicleId: vehicle.id,
          vehicleRequestId: dto.vehicleRequestId ?? null,
          tripLogId: dto.tripLogId ?? null,
          driverId: dto.driverId ?? null,
          fueledAtUtc,
          fueledDateLocal: toVientianeDateString(fueledAtUtc),
          odometerKm: dto.odometerKm,
          liters: dto.liters,
          unitPrice: dto.unitPrice,
          totalCost,
          fuelType: dto.fuelType ?? vehicle.fuelType,
          stationName: dto.stationName ?? null,
          receiptFileId: dto.receiptFileId ?? null,
          loggedByUserId: auth.userId,
          notes: dto.notes ?? null,
        },
      });

      if (dto.odometerKm > vehicle.odometerKm) {
        await tx.vehicle.update({
          where: { id: vehicle.id },
          data: { odometerKm: dto.odometerKm },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_FUEL_LOGGED',
          entityType: 'VehicleFuelLog',
          entityId: row.id,
          correlationId,
          metadataJson: {
            fuelCode,
            vehicleCode: vehicle.vehicleCode,
            liters: dto.liters,
            totalCost,
          },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.fuel.logged' });
    return {
      id: created.id,
      fuelCode: created.fuelCode,
      vehicleId: created.vehicleId,
      vehicleCode: vehicle.vehicleCode,
      plateNumber: vehicle.plateNumber,
      vehicleModel: `${vehicle.make} ${vehicle.model}`,
      vehicleRequestId: created.vehicleRequestId,
      tripLogId: created.tripLogId,
      driverId: created.driverId,
      fueledAtUtc: created.fueledAtUtc.toISOString(),
      fueledDateLocal: created.fueledDateLocal,
      odometerKm: created.odometerKm,
      liters: Number(created.liters),
      unitPrice: Number(created.unitPrice),
      totalCost: Number(created.totalCost),
      fuelType: created.fuelType,
      stationName: created.stationName,
      receiptFileId: created.receiptFileId,
      notes: created.notes,
    };
  }

  async createMaintenanceLog(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleMaintenanceLogDto> {
    const dto = createMaintenanceLogSchema.parse(rawBody ?? {});
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: dto.vehicleId, deletedAt: null },
    });
    if (!vehicle) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Vehicle not found.' });
    }

    const effectiveOdo = Math.max(dto.odometerKm, vehicle.odometerKm);
    if (
      dto.nextServiceKm !== undefined &&
      dto.nextServiceKm !== null &&
      dto.nextServiceKm < effectiveOdo
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: 'Next service odometer must be >= current odometer reading.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const maintenanceCode = await this.nextCodeInTx(tx, 'vehicleMaintenanceLog', 'VMNT', 5, true);
      const row = await tx.vehicleMaintenanceLog.create({
        data: {
          maintenanceCode,
          vehicleId: vehicle.id,
          maintenanceType: dto.maintenanceType,
          status: dto.status,
          scheduledDateLocal: dto.scheduledDateLocal,
          completedDateLocal:
            dto.status === VehicleMaintenanceStatus.COMPLETED
              ? (dto.completedDateLocal ?? toVientianeDateString(new Date()))
              : (dto.completedDateLocal ?? null),
          vendorName: dto.vendorName ?? null,
          descriptionLo: dto.descriptionLo,
          descriptionEn: dto.descriptionEn,
          odometerKm: dto.odometerKm,
          nextServiceKm: dto.nextServiceKm ?? null,
          nextServiceDateLocal: dto.nextServiceDateLocal ?? null,
          costAmount: dto.costAmount,
          receiptFileId: dto.receiptFileId ?? null,
          createdByUserId: auth.userId,
        },
      });

      const vehicleUpdate: Prisma.VehicleUpdateInput = {};
      if (
        (dto.status === VehicleMaintenanceStatus.IN_PROGRESS || dto.putVehicleInMaintenance) &&
        vehicle.status !== VehicleStatus.IN_USE
      ) {
        vehicleUpdate.status = VehicleStatus.MAINTENANCE;
      }
      if (dto.status === VehicleMaintenanceStatus.COMPLETED) {
        if (dto.nextServiceKm) vehicleUpdate.nextMaintenanceKm = dto.nextServiceKm;
        if (dto.nextServiceDateLocal) {
          vehicleUpdate.nextMaintenanceDate = new Date(`${dto.nextServiceDateLocal}T00:00:00.000Z`);
        }
      }
      if (Object.keys(vehicleUpdate).length > 0) {
        await tx.vehicle.update({ where: { id: vehicle.id }, data: vehicleUpdate });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_MAINTENANCE_LOGGED',
          entityType: 'VehicleMaintenanceLog',
          entityId: row.id,
          correlationId,
          metadataJson: {
            maintenanceCode,
            vehicleCode: vehicle.vehicleCode,
            status: row.status,
            costAmount: dto.costAmount,
          },
        },
      });

      return row;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.maintenance.updated' });
    return {
      id: created.id,
      maintenanceCode: created.maintenanceCode,
      vehicleId: created.vehicleId,
      vehicleCode: vehicle.vehicleCode,
      plateNumber: vehicle.plateNumber,
      vehicleModel: `${vehicle.make} ${vehicle.model}`,
      maintenanceType: created.maintenanceType,
      status: created.status,
      scheduledDateLocal: created.scheduledDateLocal,
      completedDateLocal: created.completedDateLocal,
      vendorName: created.vendorName,
      descriptionLo: created.descriptionLo,
      descriptionEn: created.descriptionEn,
      odometerKm: created.odometerKm,
      nextServiceKm: created.nextServiceKm,
      nextServiceDateLocal: created.nextServiceDateLocal,
      costAmount: Number(created.costAmount),
      receiptFileId: created.receiptFileId,
    };
  }

  async updateMaintenanceLog(
    auth: AuthContext,
    maintenanceId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<VehicleMaintenanceLogDto> {
    const dto = updateMaintenanceLogSchema.parse(rawBody ?? {});
    const current = await this.prisma.vehicleMaintenanceLog.findUnique({
      where: { id: maintenanceId },
      include: { vehicle: true },
    });
    if (!current) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Maintenance log not found.',
      });
    }
    const nextMaintOdo = dto.odometerKm ?? current.odometerKm;
    const nextServiceTargetKm =
      dto.nextServiceKm !== undefined ? dto.nextServiceKm : current.nextServiceKm;
    if (
      nextServiceTargetKm !== null &&
      nextServiceTargetKm !== undefined &&
      nextServiceTargetKm < nextMaintOdo
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_ODOMETER_READING',
        message: 'Next service odometer must be >= maintenance odometer reading.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextStatus = dto.status ?? current.status;
      const row = await tx.vehicleMaintenanceLog.update({
        where: { id: current.id },
        data: {
          status: nextStatus,
          ...(dto.completedDateLocal !== undefined
            ? { completedDateLocal: dto.completedDateLocal }
            : nextStatus === VehicleMaintenanceStatus.COMPLETED && !current.completedDateLocal
              ? { completedDateLocal: toVientianeDateString(new Date()) }
              : {}),
          ...(dto.vendorName !== undefined ? { vendorName: dto.vendorName } : {}),
          ...(dto.descriptionLo ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.odometerKm !== undefined ? { odometerKm: dto.odometerKm } : {}),
          ...(dto.nextServiceKm !== undefined ? { nextServiceKm: dto.nextServiceKm } : {}),
          ...(dto.nextServiceDateLocal !== undefined
            ? { nextServiceDateLocal: dto.nextServiceDateLocal }
            : {}),
          ...(dto.costAmount !== undefined ? { costAmount: dto.costAmount } : {}),
          ...(dto.receiptFileId !== undefined ? { receiptFileId: dto.receiptFileId } : {}),
        },
      });

      if (
        nextStatus === VehicleMaintenanceStatus.IN_PROGRESS &&
        current.vehicle.status !== VehicleStatus.IN_USE
      ) {
        await tx.vehicle.update({
          where: { id: current.vehicleId },
          data: { status: VehicleStatus.MAINTENANCE },
        });
      } else if (
        nextStatus === VehicleMaintenanceStatus.COMPLETED ||
        nextStatus === VehicleMaintenanceStatus.CANCELLED
      ) {
        const remainingInProgress = await tx.vehicleMaintenanceLog.count({
          where: {
            vehicleId: current.vehicleId,
            id: { not: current.id },
            status: VehicleMaintenanceStatus.IN_PROGRESS,
          },
        });
        const vehiclePatch: Prisma.VehicleUpdateInput = {};
        if (nextStatus === VehicleMaintenanceStatus.COMPLETED) {
          const nsKm = dto.nextServiceKm ?? current.nextServiceKm;
          const nsDate = dto.nextServiceDateLocal ?? current.nextServiceDateLocal;
          if (nsKm) vehiclePatch.nextMaintenanceKm = nsKm;
          if (nsDate) vehiclePatch.nextMaintenanceDate = new Date(`${nsDate}T00:00:00.000Z`);
        }
        if (remainingInProgress === 0 && current.vehicle.status === VehicleStatus.MAINTENANCE) {
          vehiclePatch.status = VehicleStatus.AVAILABLE;
        }
        if (Object.keys(vehiclePatch).length > 0) {
          await tx.vehicle.update({ where: { id: current.vehicleId }, data: vehiclePatch });
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M09',
          action: 'VEHICLE_MAINTENANCE_UPDATED',
          entityType: 'VehicleMaintenanceLog',
          entityId: row.id,
          correlationId,
          metadataJson: { maintenanceCode: row.maintenanceCode, status: row.status },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M09', event: 'vehicles.maintenance.updated' });
    return {
      id: updated.id,
      maintenanceCode: updated.maintenanceCode,
      vehicleId: updated.vehicleId,
      vehicleCode: current.vehicle.vehicleCode,
      plateNumber: current.vehicle.plateNumber,
      vehicleModel: `${current.vehicle.make} ${current.vehicle.model}`,
      maintenanceType: updated.maintenanceType,
      status: updated.status,
      scheduledDateLocal: updated.scheduledDateLocal,
      completedDateLocal: updated.completedDateLocal,
      vendorName: updated.vendorName,
      descriptionLo: updated.descriptionLo,
      descriptionEn: updated.descriptionEn,
      odometerKm: updated.odometerKm,
      nextServiceKm: updated.nextServiceKm,
      nextServiceDateLocal: updated.nextServiceDateLocal,
      costAmount: Number(updated.costAmount),
      receiptFileId: updated.receiptFileId,
    };
  }

  async computeReminders(): Promise<VehicleReminderDto[]> {
    const todayLocal = toVientianeDateString(new Date());
    const [vehicles, drivers] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: { deletedAt: null, status: { not: VehicleStatus.INACTIVE } },
        orderBy: { vehicleCode: 'asc' },
      }),
      this.prisma.driver.findMany({
        where: { deletedAt: null },
        include: { employee: { select: { fullNameLo: true, fullNameEn: true } } },
        orderBy: { driverCode: 'asc' },
      }),
    ]);

    const reminders: VehicleReminderDto[] = [];
    const evalDateAlert = (
      dateVal: Date | null,
      entityType: VehicleReminderDto['entityType'],
      entityId: string,
      code: string,
      labelLo: string,
      labelEn: string,
    ) => {
      if (!dateVal) return;
      const dueStr = dateVal.toISOString().slice(0, 10);
      const delta = daysBetweenLocalDates(todayLocal, dueStr);
      if (delta <= 30) {
        const severity: SecuritySeverity =
          delta < 0
            ? SecuritySeverity.CRITICAL
            : delta <= 7
              ? SecuritySeverity.HIGH
              : SecuritySeverity.MEDIUM;
        reminders.push({
          id: `${entityType}:${entityId}`,
          entityType,
          severity,
          entityId,
          code,
          labelLo,
          labelEn,
          dueDateLocal: dueStr,
          daysRemaining: delta,
          odometerKm: null,
          nextServiceKm: null,
        });
      }
    };

    for (const v of vehicles) {
      evalDateAlert(
        v.registrationExpiryDate,
        'VEHICLE_REGISTRATION',
        v.id,
        v.vehicleCode,
        `ທະບຽນລົດ ${v.plateNumber} ໃກ້ໝົດອາຍຸ`,
        `Vehicle ${v.plateNumber} registration expiry`,
      );
      evalDateAlert(
        v.insuranceExpiryDate,
        'VEHICLE_INSURANCE',
        v.id,
        v.vehicleCode,
        `ປະກັນໄພລົດ ${v.plateNumber} ໃກ້ໝົດອາຍຸ`,
        `Vehicle ${v.plateNumber} insurance expiry`,
      );
      evalDateAlert(
        v.inspectionExpiryDate,
        'VEHICLE_INSPECTION',
        v.id,
        v.vehicleCode,
        `ກວດເຕັກນິກລົດ ${v.plateNumber} ໃກ້ໝົດອາຍຸ`,
        `Vehicle ${v.plateNumber} technical inspection expiry`,
      );
      evalDateAlert(
        v.nextMaintenanceDate,
        'VEHICLE_MAINTENANCE',
        v.id,
        v.vehicleCode,
        `ກຳນົດບຳລຸງຮັກສາລົດ ${v.plateNumber}`,
        `Vehicle ${v.plateNumber} scheduled maintenance due`,
      );
      if (v.nextMaintenanceKm !== null && v.nextMaintenanceKm - v.odometerKm <= 500) {
        reminders.push({
          id: `VEHICLE_MAINTENANCE_KM:${v.id}`,
          entityType: 'VEHICLE_MAINTENANCE',
          severity:
            v.odometerKm >= v.nextMaintenanceKm ? SecuritySeverity.CRITICAL : SecuritySeverity.HIGH,
          entityId: v.id,
          code: v.vehicleCode,
          labelLo: `ລົດ ${v.plateNumber} ໃກ້ຄົບໄລຍະກິໂລບຳລຸງຮັກສາ (${v.odometerKm}/${v.nextMaintenanceKm} km)`,
          labelEn: `Vehicle ${v.plateNumber} approaching maintenance mileage (${v.odometerKm}/${v.nextMaintenanceKm} km)`,
          dueDateLocal: v.nextMaintenanceDate
            ? v.nextMaintenanceDate.toISOString().slice(0, 10)
            : null,
          daysRemaining: null,
          odometerKm: v.odometerKm,
          nextServiceKm: v.nextMaintenanceKm,
        });
      }
    }

    for (const d of drivers) {
      evalDateAlert(
        d.licenseExpiryDate,
        'DRIVER_LICENSE',
        d.id,
        d.driverCode,
        `ໃບຂັບຂີ່ ${d.employee.fullNameLo} ໃກ້ໝົດອາຍຸ`,
        `Driver license expiry for ${d.employee.fullNameEn}`,
      );
    }

    return reminders;
  }

  async runReminderSweep(
    correlationId: string,
    actorUserId?: string,
  ): Promise<{ remindersCount: number; notificationsCreated: number }> {
    const reminders = await this.computeReminders();
    const urgent = reminders.filter(
      (r) =>
        r.severity === SecuritySeverity.CRITICAL ||
        r.severity === SecuritySeverity.HIGH ||
        r.severity === SecuritySeverity.MEDIUM,
    );
    let notificationsCreated = 0;

    if (urgent.length > 0) {
      const officers = await this.prisma.user.findMany({
        where: {
          isActive: true,
          isLocked: false,
          deletedAt: null,
          userRoles: {
            some: {
              role: { code: { in: ['VEHICLE_OFFICER', 'SUPER_ADMIN'] } },
            },
          },
        },
        select: { id: true },
      });

      const dayStart = new Date(`${toVientianeDateString(new Date())}T00:00:00.000+07:00`);
      for (const officer of officers) {
        const alreadySentToday = await this.prisma.notification.findFirst({
          where: {
            userId: officer.id,
            moduleCode: 'M09',
            linkRoute: '/vehicles?tab=maintenance',
            createdAt: { gte: dayStart },
          },
          select: { id: true },
        });
        if (!alreadySentToday) {
          await this.notifications.createForUser({
            userId: officer.id,
            moduleCode: 'M09',
            titleLo: `ແຈ້ງເຕືອນທະບຽນ/ປະກັນ/ບຳລຸງຮັກສາພາຫະນະ (${urgent.length})`,
            titleEn: `Vehicle Expiry & Maintenance Alerts (${urgent.length})`,
            messageLo: urgent
              .slice(0, 3)
              .map((u) => u.labelLo)
              .join('; '),
            messageEn: urgent
              .slice(0, 3)
              .map((u) => u.labelEn)
              .join('; '),
            severity: urgent.some((u) => u.severity === SecuritySeverity.CRITICAL)
              ? SecuritySeverity.HIGH
              : SecuritySeverity.MEDIUM,
            linkRoute: '/vehicles?tab=maintenance',
          });
          notificationsCreated += 1;
        }
      }
    }

    await this.prisma.auditLog.create({
      data: {
        actorUserId: actorUserId ?? null,
        moduleCode: 'M09',
        action: 'VEHICLE_REMINDER_SWEEP',
        entityType: 'Vehicle',
        correlationId,
        metadataJson: { remindersCount: reminders.length, notificationsCreated },
      },
    });

    return { remindersCount: reminders.length, notificationsCreated };
  }
}

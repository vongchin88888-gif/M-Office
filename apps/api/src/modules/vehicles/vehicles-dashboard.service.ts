import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehicleBookingStatus,
  VehicleMaintenanceStatus,
  VehicleStatus,
} from '@moffice/database';
import type {
  DepartmentDto,
  VehicleDashboardPayload,
  VehicleDetailPayload,
  VehicleFuelLogDto,
  VehicleMaintenanceLogDto,
  VehicleTripLogDto,
} from '@moffice/types';
import { vehicleDashboardQuerySchema, vehicleExportSchema } from '@moffice/validation';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import {
  computeVehicleUtilizationRatePct,
  toVientianeDateString,
  toVientianeMonthString,
  vientianeDateEndToUtc,
  vientianeDateStartToUtc,
} from './vehicle-schedule.util';
import { BOOKING_ROW_INCLUDE, VehiclesService } from './vehicles.service';

@Injectable()
export class VehiclesDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(VehiclesService) private readonly vehiclesService: VehiclesService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  private buildBookingVisibilityWhere(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string,
    scopeView: 'ALL' | 'MY' | 'DEPARTMENT' = 'ALL',
  ): {
    appliedScope: 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
    where: Prisma.VehicleRequestWhereInput;
  } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

    const ownOr: Prisma.VehicleRequestWhereInput[] = [
      { requesterUserId: auth.userId },
      ...(auth.employeeId ? [{ requesterEmployeeId: auth.employeeId }] : []),
    ];

    if (scopeView === 'MY') {
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            ...(requestedDepartmentId ? [{ departmentId: requestedDepartmentId }] : []),
            { OR: ownOr },
          ],
        },
      };
    }

    if (scopeView === 'DEPARTMENT') {
      const targetDeptIds = requestedDepartmentId
        ? [requestedDepartmentId]
        : (allowedDepartmentIds ?? (auth.departmentId ? [auth.departmentId] : []));
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            ...(targetDeptIds.length > 0 ? [{ departmentId: { in: targetDeptIds } }] : []),
          ],
        },
      };
    }

    if (isSuperAdmin || appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            ...(allowedDepartmentIds ? [{ departmentId: { in: allowedDepartmentIds } }] : []),
          ],
        },
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      const targetDeptIds = allowedDepartmentIds ?? (auth.departmentId ? [auth.departmentId] : []);
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            ...(requestedDepartmentId ? [{ departmentId: requestedDepartmentId }] : []),
            {
              OR: [
                ...(targetDeptIds.length > 0 ? [{ departmentId: { in: targetDeptIds } }] : []),
                ...ownOr,
              ],
            },
          ],
        },
      };
    }

    return {
      appliedScope,
      where: {
        AND: [{ deletedAt: null }, { OR: ownOr }],
      },
    };
  }

  private buildBookingFilterClauses(
    baseWhere: Prisma.VehicleRequestWhereInput,
    params: {
      from?: string;
      to?: string;
      vehicleId?: string;
      status?: VehicleBookingStatus;
      search?: string;
      crossFilterKey?: string;
      crossFilterValue?: string;
    },
  ): Prisma.VehicleRequestWhereInput[] {
    const clauses: Prisma.VehicleRequestWhereInput[] = [baseWhere];
    if (params.from) {
      clauses.push({ returnAtUtc: { gte: vientianeDateStartToUtc(params.from) } });
    }
    if (params.to) {
      clauses.push({ departureAtUtc: { lte: vientianeDateEndToUtc(params.to) } });
    }
    if (params.vehicleId) {
      clauses.push({ vehicleId: params.vehicleId });
    }
    if (params.status) {
      clauses.push({ status: params.status });
    }
    if (params.crossFilterKey === 'status' && params.crossFilterValue) {
      clauses.push({ status: params.crossFilterValue as VehicleBookingStatus });
    }
    if (params.crossFilterKey === 'vehicleId' && params.crossFilterValue) {
      clauses.push({ vehicleId: params.crossFilterValue });
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      clauses.push({
        OR: [
          { requestCode: { contains: q, mode: 'insensitive' } },
          { purposeLo: { contains: q, mode: 'insensitive' } },
          { purposeEn: { contains: q, mode: 'insensitive' } },
          { destinationLo: { contains: q, mode: 'insensitive' } },
          { destinationEn: { contains: q, mode: 'insensitive' } },
          { vehicle: { plateNumber: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    return clauses;
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{
    appliedScope: 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
    payload: VehicleDashboardPayload;
  }> {
    const query = vehicleDashboardQuerySchema.parse(rawQuery);
    const { appliedScope, where: visibilityWhere } = this.buildBookingVisibilityWhere(
      auth,
      'vehicles:fleet:view',
      query.departmentId,
      query.scopeView,
    );

    const todayLocal = toVientianeDateString(new Date());
    const currentMonthPrefix = todayLocal.slice(0, 7);
    const defaultFrom = query.from ?? `${currentMonthPrefix}-01`;
    const defaultTo = query.to ?? todayLocal;
    const windowStartUtc = vientianeDateStartToUtc(defaultFrom);
    const windowEndUtc = vientianeDateEndToUtc(defaultTo);

    const filterClauses = this.buildBookingFilterClauses(visibilityWhere, {
      from: query.from,
      to: query.to,
      vehicleId: query.vehicleId,
      status: query.status,
      search: query.search,
      crossFilterKey: query.crossFilterKey,
      crossFilterValue: query.crossFilterValue,
    });
    const combinedWhere: Prisma.VehicleRequestWhereInput = { AND: filterClauses };

    const canSeeAllFleetTelemetry =
      auth.roleCodes.includes('SUPER_ADMIN') || appliedScope === 'GLOBAL';

    const orderBy: Prisma.VehicleRequestOrderByWithRelationInput =
      query.sortBy === 'requestCode'
        ? { requestCode: query.sortDir }
        : query.sortBy === 'status'
          ? { status: query.sortDir }
          : query.sortBy === 'createdAt'
            ? { createdAt: query.sortDir }
            : { departureAtUtc: query.sortDir };

    const [
      vehicles,
      drivers,
      departmentsRaw,
      totalBookings,
      pagedBookings,
      scopedBookingsForStats,
      allOccupancySlots,
      fuelLogsRaw,
      maintenanceLogsRaw,
      reminders,
    ] = await Promise.all([
      this.vehiclesService.listVehicles(),
      this.vehiclesService.listDrivers(auth),
      this.prisma.department.findMany({
        where: { isActive: true, deletedAt: null },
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
      this.prisma.vehicleRequest.count({ where: combinedWhere }),
      this.prisma.vehicleRequest.findMany({
        where: combinedWhere,
        include: BOOKING_ROW_INCLUDE,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.vehicleRequest.findMany({
        where: combinedWhere,
        include: BOOKING_ROW_INCLUDE,
        orderBy: { departureAtUtc: 'desc' },
        take: 1000,
      }),
      this.prisma.vehicleRequest.findMany({
        where: {
          deletedAt: null,
          status: {
            in: [
              VehicleBookingStatus.PENDING_APPROVAL,
              VehicleBookingStatus.APPROVED,
              VehicleBookingStatus.DISPATCHED,
            ],
          },
          returnAtUtc: { gte: vientianeDateStartToUtc(defaultFrom) },
          departureAtUtc: { lte: vientianeDateEndToUtc(defaultTo) },
        },
        select: {
          id: true,
          requestCode: true,
          requesterUserId: true,
          departmentId: true,
          vehicleId: true,
          driverId: true,
          purposeLo: true,
          purposeEn: true,
          destinationLo: true,
          destinationEn: true,
          departureAtUtc: true,
          returnAtUtc: true,
          departureDateLocal: true,
          returnDateLocal: true,
          status: true,
          vehicle: { select: { plateNumber: true } },
          department: { select: { code: true } },
        },
        orderBy: { departureAtUtc: 'asc' },
      }),
      this.prisma.vehicleFuelLog.findMany({
        where: {
          ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
          ...(query.from ? { fueledDateLocal: { gte: query.from } } : {}),
          ...(query.to ? { fueledDateLocal: { lte: query.to } } : {}),
          ...(!canSeeAllFleetTelemetry
            ? {
                OR: [
                  { loggedByUserId: auth.userId },
                  {
                    vehicleRequest: visibilityWhere,
                  },
                ],
              }
            : {}),
        },
        include: {
          vehicle: { select: { vehicleCode: true, plateNumber: true, make: true, model: true } },
        },
        orderBy: [{ fueledAtUtc: 'desc' }],
        take: 200,
      }),
      this.prisma.vehicleMaintenanceLog.findMany({
        where: {
          ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
          ...(query.from ? { scheduledDateLocal: { gte: query.from } } : {}),
          ...(query.to ? { scheduledDateLocal: { lte: query.to } } : {}),
        },
        include: {
          vehicle: { select: { vehicleCode: true, plateNumber: true, make: true, model: true } },
        },
        orderBy: [{ scheduledDateLocal: 'desc' }],
        take: 200,
      }),
      this.vehiclesService.computeReminders(),
    ]);

    const activeVehicles = vehicles.filter((v) => v.status !== VehicleStatus.INACTIVE);
    const availableVehicles = activeVehicles.filter(
      (v) => v.status === VehicleStatus.AVAILABLE,
    ).length;
    const inUseVehicles = activeVehicles.filter((v) => v.status === VehicleStatus.IN_USE).length;
    const underMaintenanceVehicles = activeVehicles.filter(
      (v) => v.status === VehicleStatus.MAINTENANCE,
    ).length;

    const pendingBookingsCount = scopedBookingsForStats.filter(
      (b) => b.status === VehicleBookingStatus.PENDING_APPROVAL,
    ).length;

    const activeUtilBookings = scopedBookingsForStats.filter(
      (b) =>
        b.status === VehicleBookingStatus.APPROVED ||
        b.status === VehicleBookingStatus.DISPATCHED ||
        b.status === VehicleBookingStatus.COMPLETED,
    );

    const utilizationRatePct = computeVehicleUtilizationRatePct({
      bookings: activeUtilBookings.map((b) => ({
        departureAtUtc: b.departureAtUtc,
        returnAtUtc: b.returnAtUtc,
      })),
      windowStartUtc,
      windowEndUtc,
      vehicleCount: activeVehicles.length,
    });

    const monthlyFuelLogs = fuelLogsRaw.filter((f) =>
      f.fueledDateLocal.startsWith(currentMonthPrefix),
    );
    const monthlyFuelLiters =
      Math.round(monthlyFuelLogs.reduce((acc, f) => acc + Number(f.liters), 0) * 100) / 100;
    const monthlyFuelCost =
      Math.round(monthlyFuelLogs.reduce((acc, f) => acc + Number(f.totalCost), 0) * 100) / 100;

    const maintenanceExpenses = canSeeAllFleetTelemetry
      ? Math.round(
          maintenanceLogsRaw
            .filter((m) => m.status !== VehicleMaintenanceStatus.CANCELLED)
            .reduce((acc, m) => acc + Number(m.costAmount), 0) * 100,
        ) / 100
      : 0;

    const upcomingMaintenanceCount = maintenanceLogsRaw.filter(
      (m) =>
        m.status === VehicleMaintenanceStatus.SCHEDULED ||
        m.status === VehicleMaintenanceStatus.IN_PROGRESS,
    ).length;

    const utilizationByVehicle = activeVehicles.map((v) => {
      const vBookings = activeUtilBookings.filter((b) => b.vehicleId === v.id);
      const dist = vBookings.reduce((sum, b) => sum + (b.tripLog?.distanceKm ?? 0), 0);
      return {
        vehicleId: v.id,
        plateNumber: v.plateNumber,
        label: `${v.plateNumber} · ${v.model}`,
        utilizationRatePct: computeVehicleUtilizationRatePct({
          bookings: vBookings.map((b) => ({
            departureAtUtc: b.departureAtUtc,
            returnAtUtc: b.returnAtUtc,
          })),
          windowStartUtc,
          windowEndUtc,
          vehicleCount: 1,
        }),
        tripsCount: vBookings.length,
        distanceKm: dist,
      };
    });

    const fuelTrendMap = new Map<string, { liters: number; cost: number }>();
    for (const f of fuelLogsRaw) {
      const month = toVientianeMonthString(f.fueledAtUtc);
      const cur = fuelTrendMap.get(month) ?? { liters: 0, cost: 0 };
      cur.liters = Math.round((cur.liters + Number(f.liters)) * 100) / 100;
      cur.cost = Math.round((cur.cost + Number(f.totalCost)) * 100) / 100;
      fuelTrendMap.set(month, cur);
    }
    const monthlyFuelTrend = Array.from(fuelTrendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, liters: v.liters, cost: v.cost }));

    const maintCostMap = new Map<string, { plateNumber: string; cost: number }>();
    if (canSeeAllFleetTelemetry) {
      for (const m of maintenanceLogsRaw) {
        if (m.status === VehicleMaintenanceStatus.CANCELLED) continue;
        const cur = maintCostMap.get(m.vehicleId) ?? {
          plateNumber: m.vehicle.plateNumber,
          cost: 0,
        };
        cur.cost = Math.round((cur.cost + Number(m.costAmount)) * 100) / 100;
        maintCostMap.set(m.vehicleId, cur);
      }
    }
    const maintenanceExpensesByVehicle = Array.from(maintCostMap.entries()).map(
      ([vehicleId, v]) => ({
        vehicleId,
        plateNumber: v.plateNumber,
        cost: v.cost,
      }),
    );

    const statusCountMap = new Map<VehicleBookingStatus, number>();
    for (const b of scopedBookingsForStats) {
      statusCountMap.set(b.status, (statusCountMap.get(b.status) ?? 0) + 1);
    }
    const byBookingStatus = Array.from(statusCountMap.entries()).map(([key, value]) => ({
      key,
      label: key,
      labelLo: key,
      labelEn: key,
      value,
    }));

    const tripLogs: VehicleTripLogDto[] = scopedBookingsForStats
      .filter((b) => Boolean(b.tripLog))
      .map((b) => this.vehiclesService.toBookingRowDto(b).tripLog!)
      .slice(0, 200);

    const fuelLogs: VehicleFuelLogDto[] = fuelLogsRaw.map((f) => ({
      id: f.id,
      fuelCode: f.fuelCode,
      vehicleId: f.vehicleId,
      vehicleCode: f.vehicle.vehicleCode,
      plateNumber: f.vehicle.plateNumber,
      vehicleModel: `${f.vehicle.make} ${f.vehicle.model}`,
      vehicleRequestId: f.vehicleRequestId,
      tripLogId: f.tripLogId,
      driverId: f.driverId,
      fueledAtUtc: f.fueledAtUtc.toISOString(),
      fueledDateLocal: f.fueledDateLocal,
      odometerKm: f.odometerKm,
      liters: Number(f.liters),
      unitPrice: Number(f.unitPrice),
      totalCost: Number(f.totalCost),
      fuelType: f.fuelType,
      stationName: f.stationName,
      receiptFileId: f.receiptFileId,
      notes: f.notes,
    }));

    const maintenanceLogs: VehicleMaintenanceLogDto[] = canSeeAllFleetTelemetry
      ? maintenanceLogsRaw.map((m) => ({
          id: m.id,
          maintenanceCode: m.maintenanceCode,
          vehicleId: m.vehicleId,
          vehicleCode: m.vehicle.vehicleCode,
          plateNumber: m.vehicle.plateNumber,
          vehicleModel: `${m.vehicle.make} ${m.vehicle.model}`,
          maintenanceType: m.maintenanceType,
          status: m.status,
          scheduledDateLocal: m.scheduledDateLocal,
          completedDateLocal: m.completedDateLocal,
          vendorName: m.vendorName,
          descriptionLo: m.descriptionLo,
          descriptionEn: m.descriptionEn,
          odometerKm: m.odometerKm,
          nextServiceKm: m.nextServiceKm,
          nextServiceDateLocal: m.nextServiceDateLocal,
          costAmount: Number(m.costAmount),
          receiptFileId: m.receiptFileId,
        }))
      : [];

    const visibleReminders = canSeeAllFleetTelemetry ? reminders : [];

    const departments: DepartmentDto[] = departmentsRaw.map((d) => ({
      id: d.id,
      code: d.code,
      nameLo: d.nameLo,
      nameEn: d.nameEn,
      sortOrder: d.sortOrder,
      isActive: d.isActive,
    }));

    return {
      appliedScope,
      payload: {
        privacyNotice: {
          gpsCollectionDisabled: true,
          messageLo: 'ລະບົບບໍ່ເກັບກຳພິກັດ GPS ສ່ວນຕົວຂອງພະນັກງານໂດຍອັດຕະໂນມັດ',
          messageEn: 'Employee live GPS coordinates are NOT collected by default.',
        },
        kpis: {
          totalVehicles: activeVehicles.length,
          availableVehicles,
          inUseVehicles,
          underMaintenanceVehicles,
          pendingBookingsCount,
          utilizationRatePct,
          monthlyFuelLiters,
          monthlyFuelCost,
          maintenanceExpenses,
          upcomingMaintenanceCount,
          expiringAlertsCount: visibleReminders.length,
        },
        charts: {
          utilizationByVehicle,
          monthlyFuelTrend,
          maintenanceExpensesByVehicle,
          byBookingStatus,
        },
        vehicles,
        drivers,
        bookings: {
          items: pagedBookings.map((b) => this.vehiclesService.toBookingRowDto(b)),
          total: totalBookings,
          page: query.page,
          pageSize: query.pageSize,
        },
        calendarSlots: allOccupancySlots.map((s) => {
          const canSeeSlot =
            canSeeAllFleetTelemetry ||
            s.requesterUserId === auth.userId ||
            (appliedScope === 'DEPARTMENT' && auth.departmentId === s.departmentId);
          return {
            requestId: s.id,
            requestCode: canSeeSlot ? s.requestCode : 'RESERVED',
            vehicleId: s.vehicleId,
            plateNumber: s.vehicle?.plateNumber ?? null,
            driverId: s.driverId,
            departmentCode: canSeeSlot ? s.department.code : '-',
            purposeLo: canSeeSlot ? s.purposeLo : 'ມີການຈອງແລ້ວ',
            purposeEn: canSeeSlot ? s.purposeEn : 'Reserved slot',
            destinationLo: canSeeSlot ? s.destinationLo : 'ຊ່ວງເວລາບໍ່ວ່າງ',
            destinationEn: canSeeSlot ? s.destinationEn : 'Occupied interval',
            departureAtUtc: s.departureAtUtc.toISOString(),
            returnAtUtc: s.returnAtUtc.toISOString(),
            departureDateLocal: s.departureDateLocal,
            returnDateLocal: s.returnDateLocal,
            status: s.status,
          };
        }),
        tripLogs,
        fuelLogs,
        maintenanceLogs,
        reminders: visibleReminders,
        departments,
      },
    };
  }

  async getVehicleDetail(auth: AuthContext, vehicleId: string): Promise<VehicleDetailPayload> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, deletedAt: null },
      include: { department: { select: { code: true, nameLo: true, nameEn: true } } },
    });
    if (!vehicle) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Vehicle not found.' });
    }

    const { appliedScope, where: visibilityWhere } = this.buildBookingVisibilityWhere(
      auth,
      'vehicles:fleet:view',
      undefined,
      'ALL',
    );
    const canSeeAllFleet = auth.roleCodes.includes('SUPER_ADMIN') || appliedScope === 'GLOBAL';

    const [requestsRaw, fuelRaw, maintRaw, allReminders] = await Promise.all([
      this.prisma.vehicleRequest.findMany({
        where: { AND: [visibilityWhere, { vehicleId: vehicle.id }] },
        include: BOOKING_ROW_INCLUDE,
        orderBy: { departureAtUtc: 'desc' },
        take: 100,
      }),
      this.prisma.vehicleFuelLog.findMany({
        where: {
          vehicleId: vehicle.id,
          ...(!canSeeAllFleet
            ? {
                OR: [{ loggedByUserId: auth.userId }, { vehicleRequest: visibilityWhere }],
              }
            : {}),
        },
        orderBy: { fueledAtUtc: 'desc' },
        take: 100,
      }),
      canSeeAllFleet
        ? this.prisma.vehicleMaintenanceLog.findMany({
            where: { vehicleId: vehicle.id },
            orderBy: { scheduledDateLocal: 'desc' },
            take: 100,
          })
        : Promise.resolve([]),
      canSeeAllFleet ? this.vehiclesService.computeReminders() : Promise.resolve([]),
    ]);

    const requests = requestsRaw.map((r) => this.vehiclesService.toBookingRowDto(r));
    const tripLogs = requests.filter((r) => Boolean(r.tripLog)).map((r) => r.tripLog!);

    const totalDistanceKm = tripLogs.reduce((acc, t) => acc + t.distanceKm, 0);
    const totalFuelLiters =
      Math.round(fuelRaw.reduce((acc, f) => acc + Number(f.liters), 0) * 100) / 100;
    const totalFuelCost =
      Math.round(fuelRaw.reduce((acc, f) => acc + Number(f.totalCost), 0) * 100) / 100;
    const totalMaintenanceCost =
      Math.round(
        maintRaw
          .filter((m) => m.status !== VehicleMaintenanceStatus.CANCELLED)
          .reduce((acc, m) => acc + Number(m.costAmount), 0) * 100,
      ) / 100;

    return {
      vehicle: this.vehiclesService.toVehicleDto(vehicle),
      privacyNotice: {
        gpsCollectionDisabled: true,
        messageLo: 'ລະບົບບໍ່ເກັບກຳພິກັດ GPS ສ່ວນຕົວຂອງພະນັກງານໂດຍອັດຕະໂນມັດ',
        messageEn: 'Employee live GPS coordinates are NOT collected by default.',
      },
      summary: {
        totalBookingsCount: requests.length,
        completedTripsCount: tripLogs.filter((t) => Boolean(t.actualReturnAtUtc)).length,
        totalDistanceKm,
        totalFuelLiters,
        totalFuelCost,
        totalMaintenanceCost,
      },
      requests,
      tripLogs,
      fuelLogs: fuelRaw.map((f) => ({
        id: f.id,
        fuelCode: f.fuelCode,
        vehicleId: f.vehicleId,
        vehicleCode: vehicle.vehicleCode,
        plateNumber: vehicle.plateNumber,
        vehicleModel: `${vehicle.make} ${vehicle.model}`,
        vehicleRequestId: f.vehicleRequestId,
        tripLogId: f.tripLogId,
        driverId: f.driverId,
        fueledAtUtc: f.fueledAtUtc.toISOString(),
        fueledDateLocal: f.fueledDateLocal,
        odometerKm: f.odometerKm,
        liters: Number(f.liters),
        unitPrice: Number(f.unitPrice),
        totalCost: Number(f.totalCost),
        fuelType: f.fuelType,
        stationName: f.stationName,
        receiptFileId: f.receiptFileId,
        notes: f.notes,
      })),
      maintenanceLogs: maintRaw.map((m) => ({
        id: m.id,
        maintenanceCode: m.maintenanceCode,
        vehicleId: m.vehicleId,
        vehicleCode: vehicle.vehicleCode,
        plateNumber: vehicle.plateNumber,
        vehicleModel: `${vehicle.make} ${vehicle.model}`,
        maintenanceType: m.maintenanceType,
        status: m.status,
        scheduledDateLocal: m.scheduledDateLocal,
        completedDateLocal: m.completedDateLocal,
        vendorName: m.vendorName,
        descriptionLo: m.descriptionLo,
        descriptionEn: m.descriptionEn,
        odometerKm: m.odometerKm,
        nextServiceKm: m.nextServiceKm,
        nextServiceDateLocal: m.nextServiceDateLocal,
        costAmount: Number(m.costAmount),
        receiptFileId: m.receiptFileId,
      })),
      reminders: allReminders.filter((r) => r.entityId === vehicle.id),
    };
  }

  async exportVehicles(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const dto = vehicleExportSchema.parse(rawBody ?? {});
    const { payload } = await this.getDashboard(auth, {
      from: dto.from,
      to: dto.to,
      departmentId: dto.departmentId,
      vehicleId: dto.vehicleId,
      status: dto.status,
      scopeView: dto.scopeView,
      search: dto.search,
      page: 1,
      pageSize: 100,
    });

    const fuelByReq = new Map<string, { liters: number; cost: number }>();
    for (const f of payload.fuelLogs) {
      if (!f.vehicleRequestId) continue;
      const cur = fuelByReq.get(f.vehicleRequestId) ?? { liters: 0, cost: 0 };
      cur.liters = Math.round((cur.liters + f.liters) * 100) / 100;
      cur.cost = Math.round((cur.cost + f.totalCost) * 100) / 100;
      fuelByReq.set(f.vehicleRequestId, cur);
    }

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M09',
      format: dto.format,
      locale: dto.locale,
      titleLo: 'ລາຍງານການນຳໃຊ້ພາຫະນະ, ການເດີນທາງ ແລະ ນ້ຳມັນ (M09)',
      titleEn: 'Vehicle Fleet Bookings, Trips & Fuel Usage Report (M09)',
      filters: dto,
      rows: payload.bookings.items,
      columns: [
        { headerLo: 'ລະຫັດຄຳຂໍ', headerEn: 'Booking Code', width: 18, value: (r) => r.requestCode },
        {
          headerLo: 'ປ້າຍທະບຽນ',
          headerEn: 'Vehicle Plate',
          width: 18,
          value: (r) => r.plateNumber ?? '-',
        },
        {
          headerLo: 'ຄົນຂັບ',
          headerEn: 'Driver',
          width: 22,
          value: (r) => (dto.locale === 'lo' ? r.driverNameLo : r.driverNameEn) ?? '-',
        },
        {
          headerLo: 'ພະແນກ',
          headerEn: 'Department',
          width: 14,
          value: (r) => r.departmentCode,
        },
        {
          headerLo: 'ປາຍທາງ',
          headerEn: 'Destination',
          width: 28,
          value: (r) => (dto.locale === 'lo' ? r.destinationLo : r.destinationEn),
        },
        {
          headerLo: 'ວັນທີເດີນທາງ (ICT)',
          headerEn: 'Departure Date (ICT)',
          width: 18,
          value: (r) => r.departureDateLocal,
        },
        {
          headerLo: 'ໄລຍະທາງ (km)',
          headerEn: 'Distance (km)',
          width: 16,
          value: (r) => String(r.tripLog?.distanceKm ?? 0),
        },
        {
          headerLo: 'ນ້ຳມັນ (ລິດ)',
          headerEn: 'Fuel (L)',
          width: 14,
          value: (r) => String(fuelByReq.get(r.id)?.liters ?? 0),
        },
        {
          headerLo: 'ສະຖານະ',
          headerEn: 'Status',
          width: 16,
          value: (r) => r.status,
        },
      ],
      correlationId,
    });
  }

  async getOwnVehicleBookingsForEss(auth: AuthContext) {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const rows = await this.prisma.vehicleRequest.findMany({
      where: {
        deletedAt: null,
        OR: [
          { requesterUserId: auth.userId },
          ...(auth.employeeId ? [{ requesterEmployeeId: auth.employeeId }] : []),
        ],
      },
      include: BOOKING_ROW_INCLUDE,
      orderBy: { departureAtUtc: 'desc' },
      take: 30,
    });
    return rows.map((r) => this.vehiclesService.toBookingRowDto(r));
  }

  async getMasterSummaryForDashboard(params: {
    auth: AuthContext;
    requestedDeptId?: string;
    ownOnly: boolean;
    fromStr: string;
    toStr: string;
  }): Promise<{
    totalVehicles: number;
    availableVehicles: number;
    inUseVehicles: number;
    maintenanceVehicles: number;
    overallUtilizationRatePct: number;
    monthlyFuelLiters: number;
    monthlyFuelCost: number;
    monthlyMaintenanceCost: number;
    buckets: Array<{ key: string; labelLo: string; labelEn: string; count: number }>;
    feedItems: Array<{
      id: string;
      requestCode: string;
      titleLo: string;
      titleEn: string;
      departmentCode: string;
      departureDateLocal: string;
      status: VehicleBookingStatus;
    }>;
  }> {
    const scopeView = params.ownOnly ? 'MY' : params.requestedDeptId ? 'DEPARTMENT' : 'ALL';
    const { where: visWhere } = this.buildBookingVisibilityWhere(
      params.auth,
      'vehicles:fleet:view',
      params.requestedDeptId,
      scopeView,
    );
    const startUtc = vientianeDateStartToUtc(params.fromStr);
    const endUtc = vientianeDateEndToUtc(params.toStr);
    const monthPrefix = params.toStr.slice(0, 7);

    const [vehicles, bookings, fuelLogs, maintLogs] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: { deletedAt: null, status: { not: VehicleStatus.INACTIVE } },
      }),
      this.prisma.vehicleRequest.findMany({
        where: {
          AND: [visWhere, { returnAtUtc: { gte: startUtc }, departureAtUtc: { lte: endUtc } }],
        },
        include: {
          department: { select: { code: true } },
          vehicle: { select: { plateNumber: true } },
        },
        orderBy: { departureAtUtc: 'desc' },
        take: 300,
      }),
      this.prisma.vehicleFuelLog.findMany({
        where: { fueledDateLocal: { startsWith: monthPrefix } },
        select: { liters: true, totalCost: true },
      }),
      this.prisma.vehicleMaintenanceLog.findMany({
        where: {
          scheduledDateLocal: { startsWith: monthPrefix },
          status: { not: VehicleMaintenanceStatus.CANCELLED },
        },
        select: { costAmount: true },
      }),
    ]);

    const availableVehicles = vehicles.filter((v) => v.status === VehicleStatus.AVAILABLE).length;
    const inUseVehicles = vehicles.filter((v) => v.status === VehicleStatus.IN_USE).length;
    const maintenanceVehicles = vehicles.filter(
      (v) => v.status === VehicleStatus.MAINTENANCE,
    ).length;

    const activeUtilBookings = bookings.filter(
      (b) =>
        b.status === VehicleBookingStatus.APPROVED ||
        b.status === VehicleBookingStatus.DISPATCHED ||
        b.status === VehicleBookingStatus.COMPLETED,
    );

    const overallUtilizationRatePct = computeVehicleUtilizationRatePct({
      bookings: activeUtilBookings,
      windowStartUtc: startUtc,
      windowEndUtc: endUtc,
      vehicleCount: vehicles.length,
    });

    const monthlyFuelLiters =
      Math.round(fuelLogs.reduce((acc, f) => acc + Number(f.liters), 0) * 100) / 100;
    const monthlyFuelCost =
      Math.round(fuelLogs.reduce((acc, f) => acc + Number(f.totalCost), 0) * 100) / 100;
    const monthlyMaintenanceCost =
      Math.round(maintLogs.reduce((acc, m) => acc + Number(m.costAmount), 0) * 100) / 100;

    const statusCounts = new Map<VehicleStatus, number>([
      [VehicleStatus.AVAILABLE, availableVehicles],
      [VehicleStatus.IN_USE, inUseVehicles],
      [VehicleStatus.MAINTENANCE, maintenanceVehicles],
    ]);

    return {
      totalVehicles: vehicles.length,
      availableVehicles,
      inUseVehicles,
      maintenanceVehicles,
      overallUtilizationRatePct,
      monthlyFuelLiters,
      monthlyFuelCost,
      monthlyMaintenanceCost,
      buckets: Array.from(statusCounts.entries()).map(([k, count]) => ({
        key: k,
        labelLo: k,
        labelEn: k,
        count,
      })),
      feedItems: bookings.slice(0, 25).map((b) => ({
        id: b.id,
        requestCode: b.requestCode,
        titleLo: `${b.destinationLo}${b.vehicle ? ` (${b.vehicle.plateNumber})` : ''}`,
        titleEn: `${b.destinationEn}${b.vehicle ? ` (${b.vehicle.plateNumber})` : ''}`,
        departmentCode: b.department.code,
        departureDateLocal: b.departureDateLocal,
        status: b.status,
      })),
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
    appliedScope: 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const scopeView = params.departmentId ? 'DEPARTMENT' : 'ALL';
    const { appliedScope, where } = this.buildBookingVisibilityWhere(
      params.auth,
      'vehicles:fleet:view',
      params.departmentId,
      scopeView,
    );
    const clauses: Prisma.VehicleRequestWhereInput[] = [where];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({ departmentId: { in: params.m13AllowedDeptIds } });
    }
    if (params.from) {
      clauses.push({ returnDateLocal: { gte: params.from } });
    }
    if (params.to) {
      clauses.push({ departureDateLocal: { lte: params.to } });
    }

    const bookings = await this.prisma.vehicleRequest.findMany({
      where: { AND: clauses },
      include: {
        ...BOOKING_ROW_INCLUDE,
        fuelLogs: { select: { liters: true, totalCost: true } },
      },
      orderBy: [{ departureAtUtc: 'desc' }],
      take: 5000,
    });

    const vehicleIds = Array.from(
      new Set(bookings.map((b) => b.vehicleId).filter((id): id is string => Boolean(id))),
    );
    const maintTotalsByVehicle = new Map<string, number>();
    if (vehicleIds.length > 0) {
      const maintRows = await this.prisma.vehicleMaintenanceLog.findMany({
        where: {
          vehicleId: { in: vehicleIds },
          status: { not: VehicleMaintenanceStatus.CANCELLED },
          ...(params.from ? { scheduledDateLocal: { gte: params.from } } : {}),
          ...(params.to ? { scheduledDateLocal: { lte: params.to } } : {}),
        },
        select: { vehicleId: true, costAmount: true },
      });
      for (const m of maintRows) {
        maintTotalsByVehicle.set(
          m.vehicleId,
          Math.round(((maintTotalsByVehicle.get(m.vehicleId) ?? 0) + Number(m.costAmount)) * 100) /
            100,
        );
      }
    }

    return {
      appliedScope,
      rows: bookings.map((b) => {
        const fuelLiters =
          Math.round(b.fuelLogs.reduce((s, f) => s + Number(f.liters), 0) * 100) / 100;
        const fuelCost =
          Math.round(b.fuelLogs.reduce((s, f) => s + Number(f.totalCost), 0) * 100) / 100;
        const maintenanceCost = b.vehicleId ? (maintTotalsByVehicle.get(b.vehicleId) ?? 0) : 0;

        return {
          requestCode: b.requestCode,
          plateNumber: b.vehicle?.plateNumber ?? '-',
          vehicleModel: b.vehicle ? `${b.vehicle.make} ${b.vehicle.model}` : '-',
          driverName:
            (params.locale === 'lo'
              ? b.driver?.employee.fullNameLo
              : b.driver?.employee.fullNameEn) ?? '-',
          departmentCode: b.department.code,
          destination: params.locale === 'lo' ? b.destinationLo : b.destinationEn,
          departureDateLocal: b.departureDateLocal,
          returnDateLocal: b.returnDateLocal,
          distanceKm: b.tripLog?.distanceKm ?? 0,
          fuelLiters,
          fuelCost,
          maintenanceCost,
          status: b.status,
        };
      }),
    };
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { MeetingBookingStatus, Prisma } from '@moffice/database';
import type {
  DepartmentDto,
  MeetingActionItemDto,
  MeetingDashboardPayload,
  RoomBookingRowDto,
} from '@moffice/types';
import { meetingDashboardQuerySchema, meetingExportSchema } from '@moffice/validation';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { TasksService } from '../tasks/tasks.service';
import {
  addDaysToDateStr,
  computeRoomUtilizationRate,
  getVientianeMonthBucket,
  getVientianeWeekBucket,
  toVientianeDateString,
  vientianeDateEndToUtc,
  vientianeDateStartToUtc,
} from './meeting-schedule.util';
import { BOOKING_ROW_INCLUDE, MeetingsService } from './meetings.service';

@Injectable()
export class MeetingsDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(MeetingsService) private readonly meetingsService: MeetingsService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  private buildBookingVisibilityWhere(
    auth: AuthContext,
    permissionCode: string,
    requestedDepartmentId?: string,
    scopeView: 'ALL' | 'MY' | 'DEPARTMENT' = 'ALL',
  ): {
    appliedScope: 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
    where: Prisma.RoomBookingWhereInput;
  } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );
    const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

    const myParticipantOr: Prisma.RoomBookingWhereInput[] = [
      { organizerUserId: auth.userId },
      ...(auth.employeeId ? [{ organizerEmployeeId: auth.employeeId }] : []),
      { meeting: { chairpersonUserId: auth.userId } },
      { meeting: { attendees: { some: { userId: auth.userId } } } },
      ...(auth.employeeId
        ? [
            { meeting: { chairpersonEmployeeId: auth.employeeId } },
            { meeting: { attendees: { some: { employeeId: auth.employeeId } } } },
          ]
        : []),
    ];

    if (scopeView === 'MY') {
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            ...(requestedDepartmentId ? [{ departmentId: requestedDepartmentId }] : []),
            { OR: myParticipantOr },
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
      return {
        appliedScope,
        where: {
          AND: [
            { deletedAt: null },
            {
              OR: [
                ...(allowedDepartmentIds && allowedDepartmentIds.length > 0
                  ? [{ departmentId: { in: allowedDepartmentIds } }]
                  : []),
                ...myParticipantOr,
              ],
            },
          ],
        },
      };
    }

    return {
      appliedScope,
      where: {
        AND: [{ deletedAt: null }, { OR: myParticipantOr }],
      },
    };
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{
    appliedScope: 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
    payload: MeetingDashboardPayload;
  }> {
    const query = meetingDashboardQuerySchema.parse(rawQuery);
    const { appliedScope, where } = this.buildBookingVisibilityWhere(
      auth,
      'meetings:room:view',
      query.departmentId,
      query.scopeView,
    );

    const now = new Date();
    const todayLocal = toVientianeDateString(now);
    const defaultFromLocal = addDaysToDateStr(todayLocal, -14);
    const defaultToLocal = addDaysToDateStr(todayLocal, 30);
    const windowFromLocal = query.from ?? defaultFromLocal;
    const windowToLocal = query.to ?? defaultToLocal;

    const andClauses: Prisma.RoomBookingWhereInput[] = [where];
    if (query.roomId) andClauses.push({ roomId: query.roomId });
    if (query.status) andClauses.push({ status: query.status as MeetingBookingStatus });
    if (query.from) andClauses.push({ endAtUtc: { gte: vientianeDateStartToUtc(query.from) } });
    if (query.to) andClauses.push({ startAtUtc: { lte: vientianeDateEndToUtc(query.to) } });
    if (query.q && query.q.trim()) {
      const q = query.q.trim();
      andClauses.push({
        OR: [
          { bookingCode: { contains: q, mode: 'insensitive' } },
          { titleLo: { contains: q, mode: 'insensitive' } },
          { titleEn: { contains: q, mode: 'insensitive' } },
          { room: { roomCode: { contains: q, mode: 'insensitive' } } },
          { room: { nameLo: { contains: q, mode: 'insensitive' } } },
          { room: { nameEn: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const orderBy: Prisma.RoomBookingOrderByWithRelationInput =
      query.sortBy === 'bookingCode'
        ? { bookingCode: query.sortDir }
        : query.sortBy === 'createdAt'
          ? { createdAt: query.sortDir }
          : query.sortBy === 'expectedAttendees'
            ? { expectedAttendees: query.sortDir }
            : query.sortBy === 'status'
              ? { status: query.sortDir }
              : { startAtUtc: query.sortDir };

    const [rawBookings, rooms, departments, employees] = await Promise.all([
      this.prisma.roomBooking.findMany({
        where: { AND: andClauses },
        include: BOOKING_ROW_INCLUDE,
        orderBy,
        take: 500,
      }),
      this.meetingsService.listRooms(now),
      this.prisma.department.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        select: {
          id: true,
          code: true,
          nameLo: true,
          nameEn: true,
          sortOrder: true,
          isActive: true,
        },
      }),
      this.prisma.employee.findMany({
        where: { deletedAt: null, employmentStatus: { not: 'TERMINATED' } },
        orderBy: { employeeCode: 'asc' },
        take: 250,
        select: {
          id: true,
          employeeCode: true,
          fullNameLo: true,
          fullNameEn: true,
          departmentId: true,
          department: { select: { code: true } },
          user: { select: { id: true, isActive: true } },
        },
      }),
    ]);

    const bookingIds = rawBookings.map((b) => b.id);
    const rawActionItems =
      bookingIds.length > 0
        ? await this.prisma.meetingActionItem.findMany({
            where: {
              meeting: {
                bookingId: { in: bookingIds },
                booking: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
              },
            },
            orderBy: { createdAt: 'desc' },
            include: {
              assigneeEmployee: { select: { id: true, fullNameLo: true, fullNameEn: true } },
              meeting: {
                select: {
                  id: true,
                  booking: { select: { bookingCode: true, titleLo: true, titleEn: true } },
                },
              },
            },
          })
        : [];

    const linkedTaskIds = rawActionItems
      .map((a) => a.linkedTaskId)
      .filter((id): id is string => Boolean(id));
    const taskSummaryMap = await this.tasksService.getTaskSummariesByIds(linkedTaskIds);
    const completedTaskIds = new Set(
      Array.from(taskSummaryMap.values())
        .filter((t) => t.statusCategory === 'COMPLETED')
        .map((t) => t.taskId),
    );

    const mappedBookings: RoomBookingRowDto[] = rawBookings.map((b) =>
      this.meetingsService.toBookingRowDto(auth, b, completedTaskIds),
    );

    const activeStatusSet = new Set(['PENDING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS']);
    const validForSchedule = mappedBookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'REJECTED',
    );
    const todayMeetings = validForSchedule.filter(
      (b) => b.occurrenceDateLocal === todayLocal,
    ).length;
    const upcomingMeetingsList = mappedBookings
      .filter((b) => activeStatusSet.has(b.status) && new Date(b.endAtUtc) >= now)
      .sort((a, b) => new Date(a.startAtUtc).getTime() - new Date(b.startAtUtc).getTime());
    const upcomingMeetings = upcomingMeetingsList.length;

    const activeRooms = rooms.filter((r) => r.isActive);
    const availableRooms = activeRooms.filter((r) => r.isAvailableNow).length;
    const roomUtilizationRate = computeRoomUtilizationRate({
      bookings: validForSchedule.map((b) => ({
        startAtUtc: new Date(b.startAtUtc),
        endAtUtc: new Date(b.endAtUtc),
      })),
      activeRoomCount: activeRooms.length,
      fromDateLocal: windowFromLocal,
      toDateLocal: windowToLocal,
    });

    const mappedActionItems: MeetingActionItemDto[] = rawActionItems.map((ai) => {
      const tSummary = ai.linkedTaskId ? taskSummaryMap.get(ai.linkedTaskId) : undefined;
      const isCompleted = tSummary?.statusCategory === 'COMPLETED';
      return {
        id: ai.id,
        meetingId: ai.meeting.id,
        bookingCode: ai.meeting.booking.bookingCode,
        meetingTitleLo: ai.meeting.booking.titleLo,
        meetingTitleEn: ai.meeting.booking.titleEn,
        titleLo: ai.titleLo,
        titleEn: ai.titleEn,
        descriptionLo: ai.descriptionLo,
        descriptionEn: ai.descriptionEn,
        assigneeEmployeeId: ai.assigneeEmployeeId,
        assigneeNameLo: ai.assigneeEmployee?.fullNameLo ?? null,
        assigneeNameEn: ai.assigneeEmployee?.fullNameEn ?? null,
        dueDate: ai.dueDate ? ai.dueDate.toISOString().slice(0, 10) : null,
        priority: ai.priority,
        linkedTaskId: ai.linkedTaskId,
        linkedTaskCode: tSummary?.taskCode ?? ai.linkedTaskCode,
        linkedTaskStatusCode: tSummary?.statusCode ?? null,
        linkedTaskStatusCategory: tSummary?.statusCategory ?? null,
        linkedTaskProgressPct: tSummary?.progressPct ?? null,
        isCompleted,
        createdAtUtc: ai.createdAt.toISOString(),
      };
    });
    const pendingActionItemsList = mappedActionItems.filter((a) => !a.isCompleted);
    const pendingActionItems = pendingActionItemsList.length;

    const meetingsByDepartment = departments.map((d) => ({
      departmentId: d.id,
      code: d.code,
      nameLo: d.nameLo,
      nameEn: d.nameEn,
      value: validForSchedule.filter((b) => b.departmentId === d.id).length,
    }));

    const weeklyMap = new Map<string, { meetings: number; hoursBooked: number }>();
    const monthlyMap = new Map<string, { meetings: number; hoursBooked: number }>();
    for (const b of validForSchedule) {
      const start = new Date(b.startAtUtc);
      const end = new Date(b.endAtUtc);
      const hours = Math.max(0, (end.getTime() - start.getTime()) / 3_600_000);
      const wKey = getVientianeWeekBucket(start);
      const mKey = getVientianeMonthBucket(start);
      const wEntry = weeklyMap.get(wKey) ?? { meetings: 0, hoursBooked: 0 };
      wEntry.meetings += 1;
      wEntry.hoursBooked = Number((wEntry.hoursBooked + hours).toFixed(1));
      weeklyMap.set(wKey, wEntry);

      const mEntry = monthlyMap.get(mKey) ?? { meetings: 0, hoursBooked: 0 };
      mEntry.meetings += 1;
      mEntry.hoursBooked = Number((mEntry.hoursBooked + hours).toFixed(1));
      monthlyMap.set(mKey, mEntry);
    }

    const weeklyTrend = Array.from(weeklyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bucket, val]) => ({ bucket, ...val }));
    const monthlyTrend = Array.from(monthlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bucket, val]) => ({ bucket, ...val }));

    const utilizationByRoom = activeRooms.map((r) => {
      const roomBookings = validForSchedule.filter((b) => b.roomId === r.id);
      return {
        roomId: r.id,
        roomCode: r.roomCode,
        nameLo: r.nameLo,
        nameEn: r.nameEn,
        utilizationRate: computeRoomUtilizationRate({
          bookings: roomBookings.map((b) => ({
            startAtUtc: new Date(b.startAtUtc),
            endAtUtc: new Date(b.endAtUtc),
          })),
          activeRoomCount: 1,
          fromDateLocal: windowFromLocal,
          toDateLocal: windowToLocal,
        }),
        meetingsCount: roomBookings.length,
      };
    });

    const startIdx = (query.page - 1) * query.pageSize;
    const pagedItems = mappedBookings.slice(startIdx, startIdx + query.pageSize);

    return {
      appliedScope,
      payload: {
        kpis: [
          {
            key: 'today-meetings',
            labelKey: 'meetings.kpis.todayMeetings',
            value: todayMeetings,
            unit: 'count',
          },
          {
            key: 'upcoming-meetings',
            labelKey: 'meetings.kpis.upcomingMeetings',
            value: upcomingMeetings,
            unit: 'count',
          },
          {
            key: 'available-rooms',
            labelKey: 'meetings.kpis.availableRooms',
            value: availableRooms,
            unit: 'count',
            subValue: activeRooms.length,
          },
          {
            key: 'room-utilization-rate',
            labelKey: 'meetings.kpis.roomUtilizationRate',
            value: roomUtilizationRate,
            unit: 'percent',
          },
          {
            key: 'pending-action-items',
            labelKey: 'meetings.kpis.pendingActionItems',
            value: pendingActionItems,
            unit: 'count',
          },
        ],
        summary: {
          todayMeetings,
          upcomingMeetings,
          availableRooms,
          totalRooms: activeRooms.length,
          roomUtilizationRate,
          pendingActionItems,
          totalBookingsInRange: mappedBookings.length,
        },
        charts: {
          meetingsByDepartment,
          weeklyTrend,
          monthlyTrend,
          utilizationByRoom,
        },
        rooms,
        calendarBookings: mappedBookings,
        upcomingMeetingsList: upcomingMeetingsList.slice(0, 10),
        pendingActionItemsList: pendingActionItemsList.slice(0, 20),
        table: {
          items: pagedItems,
          total: mappedBookings.length,
          page: query.page,
          pageSize: query.pageSize,
        },
        departments: departments as DepartmentDto[],
        employeesForPicker: employees.map((e) => ({
          id: e.id,
          userId: e.user?.isActive ? e.user.id : null,
          employeeCode: e.employeeCode,
          fullNameLo: e.fullNameLo,
          fullNameEn: e.fullNameEn,
          departmentId: e.departmentId,
          departmentCode: e.department.code,
        })),
      },
    };
  }

  async exportMeetings(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = meetingExportSchema.parse(rawBody ?? {});
    const { where } = this.buildBookingVisibilityWhere(
      auth,
      'meetings:report:export',
      dto.departmentId,
      dto.scopeView,
    );

    const andClauses: Prisma.RoomBookingWhereInput[] = [where];
    if (dto.roomId) andClauses.push({ roomId: dto.roomId });
    if (dto.status) andClauses.push({ status: dto.status as MeetingBookingStatus });
    if (dto.from) andClauses.push({ endAtUtc: { gte: vientianeDateStartToUtc(dto.from) } });
    if (dto.to) andClauses.push({ startAtUtc: { lte: vientianeDateEndToUtc(dto.to) } });
    if (dto.q && dto.q.trim()) {
      const q = dto.q.trim();
      andClauses.push({
        OR: [
          { bookingCode: { contains: q, mode: 'insensitive' } },
          { titleLo: { contains: q, mode: 'insensitive' } },
          { titleEn: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const rowsRaw = await this.prisma.roomBooking.findMany({
      where: { AND: andClauses },
      include: BOOKING_ROW_INCLUDE,
      orderBy: { startAtUtc: 'asc' },
      take: 500,
    });
    const rows = rowsRaw.map((b) => this.meetingsService.toBookingRowDto(auth, b));

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M10',
      format: dto.format,
      locale: dto.locale,
      titleLo: 'ລາຍງານການນຳໃຊ້ຫ້ອງປະຊຸມ ແລະ ບັນທຶກການຈອງ (M10)',
      titleEn: 'Meeting Room Utilization & Bookings Register (M10)',
      filters: dto,
      rows,
      columns: [
        { headerLo: 'ລະຫັດ', headerEn: 'Booking Code', width: 16, value: (r) => r.bookingCode },
        {
          headerLo: 'ຫ້ອງປະຊຸມ',
          headerEn: 'Room',
          width: 24,
          value: (r) => `${r.roomCode} · ${dto.locale === 'lo' ? r.roomNameLo : r.roomNameEn}`,
        },
        {
          headerLo: 'ຫົວຂໍ້ປະຊຸມ',
          headerEn: 'Meeting Title',
          width: 30,
          value: (r) => (dto.locale === 'lo' ? r.titleLo : r.titleEn),
        },
        { headerLo: 'ພະແນກ', headerEn: 'Department', width: 14, value: (r) => r.departmentCode },
        {
          headerLo: 'ວັນທີ (ICT)',
          headerEn: 'Date (ICT)',
          width: 14,
          value: (r) => r.occurrenceDateLocal,
        },
        {
          headerLo: 'ເວລາ (ICT)',
          headerEn: 'Time (ICT)',
          width: 16,
          value: (r) => `${r.startTimeLocal}–${r.endTimeLocal}`,
        },
        { headerLo: 'ສະຖານະ', headerEn: 'Status', width: 16, value: (r) => r.status },
        {
          headerLo: 'ຜູ້ເຂົ້າຮ່ວມ (Accept)',
          headerEn: 'Attendees / Accepted',
          width: 18,
          value: (r) => `${r.acceptedCount}/${r.attendeeCount}`,
        },
        {
          headerLo: 'ບົດບັນທຶກ',
          headerEn: 'Minutes',
          width: 14,
          value: (r) => r.minutesStatus ?? '-',
        },
      ],
      correlationId,
    });
  }

  async getOwnMeetingsForEss(auth: AuthContext, fromUtc: Date): Promise<RoomBookingRowDto[]> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const raw = await this.prisma.roomBooking.findMany({
      where: {
        deletedAt: null,
        status: { notIn: [MeetingBookingStatus.CANCELLED, MeetingBookingStatus.REJECTED] },
        endAtUtc: { gte: fromUtc },
        OR: [
          { organizerUserId: auth.userId },
          ...(auth.employeeId ? [{ organizerEmployeeId: auth.employeeId }] : []),
          { meeting: { chairpersonUserId: auth.userId } },
          { meeting: { attendees: { some: { userId: auth.userId } } } },
          ...(auth.employeeId
            ? [
                { meeting: { chairpersonEmployeeId: auth.employeeId } },
                { meeting: { attendees: { some: { employeeId: auth.employeeId } } } },
              ]
            : []),
        ],
      },
      include: BOOKING_ROW_INCLUDE,
      orderBy: { startAtUtc: 'asc' },
      take: 30,
    });

    const linkedIds = raw
      .flatMap((b) => b.meeting?.actionItems ?? [])
      .map((a) => a.linkedTaskId)
      .filter((id): id is string => Boolean(id));
    const taskMap = await this.tasksService.getTaskSummariesByIds(linkedIds);
    const completedIds = new Set(
      Array.from(taskMap.values())
        .filter((t) => t.statusCategory === 'COMPLETED')
        .map((t) => t.taskId),
    );
    return raw.map((b) => this.meetingsService.toBookingRowDto(auth, b, completedIds));
  }

  async getMasterSummaryForDashboard(params: {
    auth: AuthContext;
    requestedDeptId?: string;
    ownOnly: boolean;
    fromStr: string;
    toStr: string;
    prevFromStr: string;
    prevToStr: string;
  }): Promise<{
    upcomingMeetingsCount: number;
    previousMeetingsCount: number;
    availableRooms: number;
    totalRooms: number;
    overallUtilizationRatePct: number;
    previousUtilizationRatePct: number;
    rooms: Array<{
      roomId: string;
      roomCode: string;
      nameLo: string;
      nameEn: string;
      utilizationRatePct: number;
      meetingsCount: number;
    }>;
    feedItems: Array<{
      id: string;
      bookingCode: string;
      titleLo: string;
      titleEn: string;
      departmentCode: string;
      occurrenceDateLocal: string;
      startTimeLocal: string;
      endTimeLocal: string;
      status: string;
    }>;
  }> {
    const now = new Date();
    const scopeView = params.ownOnly ? 'MY' : params.requestedDeptId ? 'DEPARTMENT' : 'ALL';
    const { where } = this.buildBookingVisibilityWhere(
      params.auth,
      'meetings:room:view',
      params.requestedDeptId,
      scopeView,
    );

    const curStart = vientianeDateStartToUtc(params.fromStr);
    const curEnd = vientianeDateEndToUtc(params.toStr);
    const prevStart = vientianeDateStartToUtc(params.prevFromStr);
    const prevEnd = vientianeDateEndToUtc(params.prevToStr);

    const [activeRoomsList, curBookings, prevBookings] = await Promise.all([
      this.meetingsService.listRooms(now),
      this.prisma.roomBooking.findMany({
        where: {
          AND: [
            where,
            { status: { notIn: ['CANCELLED', 'REJECTED'] } },
            { endAtUtc: { gte: curStart } },
            { startAtUtc: { lte: curEnd } },
          ],
        },
        orderBy: { startAtUtc: 'asc' },
        select: {
          id: true,
          bookingCode: true,
          roomId: true,
          titleLo: true,
          titleEn: true,
          occurrenceDateLocal: true,
          startAtUtc: true,
          endAtUtc: true,
          status: true,
          department: { select: { code: true } },
        },
      }),
      this.prisma.roomBooking.findMany({
        where: {
          AND: [
            where,
            { status: { notIn: ['CANCELLED', 'REJECTED'] } },
            { endAtUtc: { gte: prevStart } },
            { startAtUtc: { lte: prevEnd } },
          ],
        },
        select: {
          id: true,
          startAtUtc: true,
          endAtUtc: true,
        },
      }),
    ]);

    const fmtHm = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Vientiane',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d);

    const activeRooms = activeRoomsList.filter((r) => r.isActive);
    const upcomingBookings = curBookings.filter((b) => b.endAtUtc >= now);
    const availableRooms = activeRooms.filter((r) => r.isAvailableNow).length;

    const overallUtilizationRatePct = computeRoomUtilizationRate({
      bookings: curBookings.map((b) => ({ startAtUtc: b.startAtUtc, endAtUtc: b.endAtUtc })),
      activeRoomCount: activeRooms.length,
      fromDateLocal: params.fromStr,
      toDateLocal: params.toStr,
    });

    const previousUtilizationRatePct = computeRoomUtilizationRate({
      bookings: prevBookings.map((b) => ({ startAtUtc: b.startAtUtc, endAtUtc: b.endAtUtc })),
      activeRoomCount: activeRooms.length,
      fromDateLocal: params.prevFromStr,
      toDateLocal: params.prevToStr,
    });

    const rooms = activeRooms.map((r) => {
      const rBookings = curBookings.filter((b) => b.roomId === r.id);
      return {
        roomId: r.id,
        roomCode: r.roomCode,
        nameLo: r.nameLo,
        nameEn: r.nameEn,
        utilizationRatePct: computeRoomUtilizationRate({
          bookings: rBookings.map((b) => ({ startAtUtc: b.startAtUtc, endAtUtc: b.endAtUtc })),
          activeRoomCount: 1,
          fromDateLocal: params.fromStr,
          toDateLocal: params.toStr,
        }),
        meetingsCount: rBookings.length,
      };
    });

    return {
      upcomingMeetingsCount: upcomingBookings.length,
      previousMeetingsCount: prevBookings.length,
      availableRooms,
      totalRooms: activeRooms.length,
      overallUtilizationRatePct,
      previousUtilizationRatePct,
      rooms,
      feedItems: curBookings.slice(0, 25).map((b) => ({
        id: b.id,
        bookingCode: b.bookingCode,
        titleLo: b.titleLo,
        titleEn: b.titleEn,
        departmentCode: b.department.code,
        occurrenceDateLocal: b.occurrenceDateLocal,
        startTimeLocal: fmtHm(b.startAtUtc),
        endTimeLocal: fmtHm(b.endAtUtc),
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
      'meetings:room:view',
      params.departmentId,
      scopeView,
    );
    const clauses: Prisma.RoomBookingWhereInput[] = [where];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({ departmentId: { in: params.m13AllowedDeptIds } });
    }
    if (params.from) {
      clauses.push({ endAtUtc: { gte: vientianeDateStartToUtc(params.from) } });
    }
    if (params.to) {
      clauses.push({ startAtUtc: { lte: vientianeDateEndToUtc(params.to) } });
    }

    const fmtHm = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Vientiane',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d);

    const bookings = await this.prisma.roomBooking.findMany({
      where: { AND: clauses },
      orderBy: [{ startAtUtc: 'desc' }],
      take: 5000,
      select: {
        bookingCode: true,
        occurrenceDateLocal: true,
        titleLo: true,
        titleEn: true,
        startAtUtc: true,
        endAtUtc: true,
        expectedAttendees: true,
        status: true,
        room: { select: { roomCode: true, nameLo: true, nameEn: true } },
        department: { select: { code: true } },
      },
    });

    return {
      appliedScope,
      rows: bookings.map((b) => ({
        bookingCode: b.bookingCode,
        occurrenceDateLocal: b.occurrenceDateLocal,
        roomCode: b.room.roomCode,
        roomName: params.locale === 'lo' ? b.room.nameLo : b.room.nameEn,
        title: params.locale === 'lo' ? b.titleLo : b.titleEn,
        departmentCode: b.department.code,
        startTimeLocal: fmtHm(b.startAtUtc),
        endTimeLocal: fmtHm(b.endAtUtc),
        durationMinutes: Math.max(
          0,
          Math.round((b.endAtUtc.getTime() - b.startAtUtc.getTime()) / 60_000),
        ),
        expectedAttendees: b.expectedAttendees,
        status: b.status,
      })),
    };
  }
}

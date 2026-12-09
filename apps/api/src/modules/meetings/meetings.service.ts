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
  MeetingAttendeeRole,
  MeetingBookingStatus,
  MeetingMinutesStatus,
  MeetingMode,
  MeetingRecurrenceRule,
  MeetingRsvpStatus,
  Prisma,
  SecuritySeverity,
  TaskPriority,
  WorkflowInstanceStatus,
} from '@moffice/database';
import type {
  MeetingActionItemDto,
  MeetingAgendaItemDto,
  MeetingAttendeeDto,
  MeetingBookingStatusDto,
  MeetingDetailDto,
  MeetingModeDto,
  MeetingRecurrenceRuleDto,
  MeetingRoomDto,
  RoomAvailabilitySlotDto,
  RoomBookingRowDto,
} from '@moffice/types';
import {
  addMeetingActionItemSchema,
  addMeetingAttachmentSchema,
  cancelMeetingBookingSchema,
  createMeetingBookingSchema,
  createMeetingRoomSchema,
  markMeetingAttendanceSchema,
  meetingAvailabilityQuerySchema,
  respondMeetingRsvpSchema,
  updateMeetingBookingSchema,
  updateMeetingRoomSchema,
  upsertMeetingMinutesSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import { NotificationsService } from '../platform-ui/notifications.service';
import { TasksService } from '../tasks/tasks.service';
import {
  addDaysToDateStr,
  expandMeetingOccurrences,
  parseVientianeDateTimeToUtc,
  rangesOverlap,
  toVientianeDateString,
  toVientianeTimeString,
  validateRoomCapacity,
  vientianeDateEndToUtc,
  vientianeDateStartToUtc,
} from './meeting-schedule.util';

export const BOOKING_ROW_INCLUDE = {
  room: {
    select: {
      id: true,
      roomCode: true,
      nameLo: true,
      nameEn: true,
      locationLo: true,
      locationEn: true,
      capacity: true,
      equipmentJson: true,
    },
  },
  series: {
    select: {
      id: true,
      seriesCode: true,
      recurrenceRule: true,
    },
  },
  department: {
    select: { id: true, code: true, nameLo: true, nameEn: true },
  },
  organizerUser: {
    select: { id: true, displayNameLo: true, displayNameEn: true },
  },
  meeting: {
    include: {
      attendees: {
        select: {
          employeeId: true,
          userId: true,
          rsvpStatus: true,
        },
      },
      minutes: {
        select: { status: true },
      },
      actionItems: {
        select: { id: true, linkedTaskId: true },
      },
    },
  },
} satisfies Prisma.RoomBookingInclude;

export const BOOKING_DETAIL_INCLUDE = {
  room: {
    select: {
      id: true,
      roomCode: true,
      nameLo: true,
      nameEn: true,
      locationLo: true,
      locationEn: true,
      capacity: true,
      equipmentJson: true,
    },
  },
  series: {
    select: {
      id: true,
      seriesCode: true,
      recurrenceRule: true,
      occurrences: {
        where: { deletedAt: null },
        orderBy: { occurrenceIndex: 'asc' as const },
        select: {
          id: true,
          bookingCode: true,
          occurrenceIndex: true,
          occurrenceDateLocal: true,
          startAtUtc: true,
          endAtUtc: true,
          status: true,
          isExceptionOverride: true,
          meeting: { select: { id: true } },
        },
      },
    },
  },
  department: { select: { id: true, code: true, nameLo: true, nameEn: true } },
  organizerUser: { select: { id: true, displayNameLo: true, displayNameEn: true } },
  meeting: {
    include: {
      chairpersonEmployee: { select: { id: true, fullNameLo: true, fullNameEn: true } },
      attendees: {
        orderBy: [{ role: 'asc' as const }, { invitedAtUtc: 'asc' as const }],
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
      },
      minutes: {
        include: {
          publishedByUser: { select: { displayNameLo: true, displayNameEn: true } },
        },
      },
      attachments: {
        orderBy: { createdAt: 'desc' as const },
        include: {
          fileObject: {
            select: { originalName: true, mimeType: true, sizeBytes: true, objectKey: true },
          },
          uploadedByUser: { select: { displayNameLo: true, displayNameEn: true } },
        },
      },
      actionItems: {
        orderBy: { createdAt: 'asc' as const },
        include: {
          assigneeEmployee: { select: { id: true, fullNameLo: true, fullNameEn: true } },
        },
      },
    },
  },
} satisfies Prisma.RoomBookingInclude;

type BookingWithRowInclude = Prisma.RoomBookingGetPayload<{ include: typeof BOOKING_ROW_INCLUDE }>;
type BookingWithDetailInclude = Prisma.RoomBookingGetPayload<{
  include: typeof BOOKING_DETAIL_INCLUDE;
}>;

const ACTIVE_OCCUPANCY_STATUSES: MeetingBookingStatus[] = [
  MeetingBookingStatus.PENDING_APPROVAL,
  MeetingBookingStatus.CONFIRMED,
  MeetingBookingStatus.IN_PROGRESS,
];

@Injectable()
export class MeetingsService implements ApprovalSubjectHandler, OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
  ) {}

  onModuleInit(): void {
    this.approvalEngine.registerSubjectHandler('RoomBooking', this);
  }

  async onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    if (ctx.subjectType !== 'RoomBooking') return;
    const booking = await ctx.tx.roomBooking.findUnique({ where: { id: ctx.subjectId } });
    if (!booking) return;

    if (ctx.status === 'APPROVED') {
      await ctx.tx.roomBooking.update({
        where: { id: booking.id },
        data: { status: MeetingBookingStatus.CONFIRMED },
      });
    } else if (ctx.status === 'REJECTED') {
      await ctx.tx.roomBooking.update({
        where: { id: booking.id },
        data: {
          status: MeetingBookingStatus.REJECTED,
          cancellationReason: ctx.comment ?? 'Booking request rejected via approval workflow',
          cancelledAtUtc: new Date(),
          cancelledByUserId: ctx.actorUserId,
        },
      });
    } else if (ctx.status === 'CANCELLED') {
      await ctx.tx.roomBooking.update({
        where: { id: booking.id },
        data: {
          status: MeetingBookingStatus.CANCELLED,
          cancellationReason: ctx.comment ?? 'Cancelled via approval workflow',
          cancelledAtUtc: new Date(),
          cancelledByUserId: ctx.actorUserId,
        },
      });
    }
  }

  private isSuperAdmin(auth: AuthContext): boolean {
    return auth.roleCodes.includes('SUPER_ADMIN');
  }

  private async nextCode(
    tx: Prisma.TransactionClient,
    kind: 'RM' | 'MTS' | 'MTG',
    year: number,
  ): Promise<string> {
    const lockId = kind === 'RM' ? 71401 : kind === 'MTS' ? 71402 : 71403;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockId})`;

    if (kind === 'RM') {
      const latest = await tx.meetingRoom.findFirst({
        where: { roomCode: { startsWith: 'RM-' } },
        orderBy: { roomCode: 'desc' },
        select: { roomCode: true },
      });
      const seqMatch = latest?.roomCode.match(/(\d+)$/);
      const lastSeq = seqMatch ? Number(seqMatch[1]) : 0;
      const nextSeq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
      return `RM-${String(nextSeq).padStart(3, '0')}`;
    }

    const prefix = `${kind}-${year}-`;
    if (kind === 'MTS') {
      const latest = await tx.meetingSeries.findFirst({
        where: { seriesCode: { startsWith: prefix } },
        orderBy: { seriesCode: 'desc' },
        select: { seriesCode: true },
      });
      const lastSeq = latest ? Number(latest.seriesCode.split('-').pop() ?? 0) : 0;
      const nextSeq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
      return `${prefix}${String(nextSeq).padStart(4, '0')}`;
    }

    const latest = await tx.roomBooking.findFirst({
      where: { bookingCode: { startsWith: prefix } },
      orderBy: { bookingCode: 'desc' },
      select: { bookingCode: true },
    });
    const lastSeq = latest ? Number(latest.bookingCode.split('-').pop() ?? 0) : 0;
    const nextSeq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
    return `${prefix}${String(nextSeq).padStart(5, '0')}`;
  }

  private async resolveEmployeesWithUsers(
    tx: Prisma.TransactionClient,
    employeeIds: string[],
  ): Promise<Array<{ id: string; userId: string | null }>> {
    const unique = Array.from(new Set(employeeIds.filter(Boolean)));
    if (unique.length === 0) return [];
    const rows = await tx.employee.findMany({
      where: { id: { in: unique }, deletedAt: null },
      select: { id: true, user: { select: { id: true, isActive: true } } },
    });
    if (rows.length !== unique.length) {
      throw new BadRequestException({
        code: 'EMPLOYEE_NOT_FOUND',
        messageKey: 'errors.hr.employeeNotFound',
        message: 'One or more selected attendees were not found.',
      });
    }
    return rows.map((r) => ({ id: r.id, userId: r.user?.isActive ? r.user.id : null }));
  }

  private async lockRoomsAndCheckConflictsTx(
    tx: Prisma.TransactionClient,
    params: {
      roomId: string;
      windows: ReadonlyArray<{ startAtUtc: Date; endAtUtc: Date; occurrenceDateLocal: string }>;
      excludeBookingIds?: string[];
    },
  ): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.roomId}))`;

    if (params.windows.length === 0) return;

    const minStart = new Date(Math.min(...params.windows.map((w) => w.startAtUtc.getTime())));
    const maxEnd = new Date(Math.max(...params.windows.map((w) => w.endAtUtc.getTime())));

    const candidates = await tx.roomBooking.findMany({
      where: {
        deletedAt: null,
        roomId: params.roomId,
        status: { in: ACTIVE_OCCUPANCY_STATUSES },
        ...(params.excludeBookingIds && params.excludeBookingIds.length > 0
          ? { id: { notIn: params.excludeBookingIds } }
          : {}),
        startAtUtc: { lt: maxEnd },
        endAtUtc: { gt: minStart },
      },
      select: {
        id: true,
        bookingCode: true,
        occurrenceDateLocal: true,
        startAtUtc: true,
        endAtUtc: true,
      },
    });

    for (const win of params.windows) {
      const hit = candidates.find((c) =>
        rangesOverlap(c.startAtUtc, c.endAtUtc, win.startAtUtc, win.endAtUtc),
      );
      if (hit) {
        const startLocal = toVientianeTimeString(hit.startAtUtc);
        const endLocal = toVientianeTimeString(hit.endAtUtc);
        throw new ConflictException({
          code: 'ROOM_BOOKING_CONFLICT',
          messageKey: 'meetings.messages.roomConflictError',
          message: `Room already booked on ${hit.occurrenceDateLocal} (${startLocal}–${endLocal} ICT) by ${hit.bookingCode}.`,
          conflictingBookingCode: hit.bookingCode,
          conflictingDateLocal: hit.occurrenceDateLocal,
        });
      }
    }
  }

  private hasBookingParticipantAccess(
    auth: AuthContext,
    b: {
      organizerUserId: string;
      organizerEmployeeId: string | null;
      meeting?: {
        chairpersonEmployeeId?: string | null;
        attendees: Array<{ userId: string | null; employeeId: string }>;
      } | null;
    },
  ): boolean {
    if (b.organizerUserId === auth.userId) return true;
    if (auth.employeeId && b.organizerEmployeeId === auth.employeeId) return true;
    if (auth.employeeId && b.meeting?.chairpersonEmployeeId === auth.employeeId) return true;
    if (
      b.meeting?.attendees.some(
        (a) => a.userId === auth.userId || (auth.employeeId && a.employeeId === auth.employeeId),
      )
    ) {
      return true;
    }
    return false;
  }

  private async loadBookingWithAcl(
    auth: AuthContext,
    idOrMeetingId: string,
    permissionCode: string,
  ): Promise<BookingWithDetailInclude> {
    const grant = this.scopeAuth.getGrant(auth, permissionCode);
    const booking = await this.prisma.roomBooking.findFirst({
      where: {
        deletedAt: null,
        OR: [{ id: idOrMeetingId }, { meeting: { is: { id: idOrMeetingId } } }],
      },
      include: BOOKING_DETAIL_INCLUDE,
    });
    if (!booking) {
      throw new NotFoundException({
        code: 'MEETING_BOOKING_NOT_FOUND',
        messageKey: 'errors.http.notFound',
        message: 'Meeting or room booking not found.',
      });
    }

    if (this.isSuperAdmin(auth)) return booking;
    const isOrganizerOrChair =
      booking.organizerUserId === auth.userId ||
      Boolean(
        auth.employeeId &&
        (booking.organizerEmployeeId === auth.employeeId ||
          booking.meeting?.chairpersonEmployeeId === auth.employeeId),
      );
    if (isOrganizerOrChair) return booking;

    if (permissionCode === 'meetings:room:view') {
      if (this.hasBookingParticipantAccess(auth, booking)) return booking;
      if (grant.dataScope === 'GLOBAL') return booking;
      if (
        grant.dataScope === 'DEPARTMENT' &&
        grant.departmentScopeIds.includes(booking.departmentId)
      ) {
        return booking;
      }
      // If caller has GLOBAL meetings:room:view, allow viewing, else department/participant ACL
      const roomViewGrant = auth.permissionMap.get('meetings:room:view');
      if (
        roomViewGrant?.dataScope === 'DEPARTMENT' &&
        roomViewGrant.departmentScopeIds.includes(booking.departmentId)
      ) {
        return booking;
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'You are not a participant or authorized department member for this meeting.',
      });
    }

    if (grant.dataScope === 'GLOBAL') return booking;
    if (
      grant.dataScope === 'DEPARTMENT' &&
      grant.departmentScopeIds.includes(booking.departmentId)
    ) {
      return booking;
    }

    throw new ForbiddenException({
      code: 'RBAC_SCOPE_DENIED',
      messageKey: 'errors.rbac.ownScopeDenied',
      message: 'Only the meeting organizer or an authorized manager can perform this action.',
    });
  }

  toBookingRowDto(
    auth: AuthContext,
    b: BookingWithRowInclude,
    completedTaskIds?: Set<string>,
  ): RoomBookingRowDto {
    const attendees = b.meeting?.attendees ?? [];
    const myAtt = attendees.find(
      (a) => a.userId === auth.userId || (auth.employeeId && a.employeeId === auth.employeeId),
    );
    const actionItems = b.meeting?.actionItems ?? [];
    const pendingActionItemsCount = actionItems.filter(
      (ai) => !ai.linkedTaskId || !completedTaskIds?.has(ai.linkedTaskId),
    ).length;

    return {
      id: b.id,
      meetingId: b.meeting?.id ?? b.id,
      bookingCode: b.bookingCode,
      roomId: b.room.id,
      roomCode: b.room.roomCode,
      roomNameLo: b.room.nameLo,
      roomNameEn: b.room.nameEn,
      roomCapacity: b.room.capacity,
      seriesId: b.series?.id ?? null,
      seriesCode: b.series?.seriesCode ?? null,
      recurrenceRule: (b.series?.recurrenceRule ?? 'NONE') as MeetingRecurrenceRuleDto,
      occurrenceIndex: b.occurrenceIndex,
      occurrenceDateLocal: b.occurrenceDateLocal,
      isExceptionOverride: b.isExceptionOverride,
      rescheduledFromStartUtc: b.rescheduledFromStartUtc
        ? b.rescheduledFromStartUtc.toISOString()
        : null,
      departmentId: b.department.id,
      departmentCode: b.department.code,
      departmentNameLo: b.department.nameLo,
      departmentNameEn: b.department.nameEn,
      organizerUserId: b.organizerUser.id,
      organizerEmployeeId: b.organizerEmployeeId,
      organizerNameLo: b.organizerUser.displayNameLo,
      organizerNameEn: b.organizerUser.displayNameEn,
      titleLo: b.titleLo,
      titleEn: b.titleEn,
      meetingMode: b.meetingMode as MeetingModeDto,
      videoLink: b.videoLink,
      startAtUtc: b.startAtUtc.toISOString(),
      endAtUtc: b.endAtUtc.toISOString(),
      startTimeLocal: toVientianeTimeString(b.startAtUtc),
      endTimeLocal: toVientianeTimeString(b.endAtUtc),
      expectedAttendees: b.expectedAttendees,
      attendeeCount: attendees.length,
      acceptedCount: attendees.filter((a) => a.rsvpStatus === MeetingRsvpStatus.ACCEPTED).length,
      declinedCount: attendees.filter((a) => a.rsvpStatus === MeetingRsvpStatus.DECLINED).length,
      myRsvpStatus: (myAtt?.rsvpStatus as MeetingAttendeeDto['rsvpStatus']) ?? null,
      status: b.status as MeetingBookingStatusDto,
      workflowInstanceId: b.workflowInstanceId,
      minutesStatus: (b.meeting?.minutes?.status as 'DRAFT' | 'PUBLISHED' | undefined) ?? null,
      actionItemsCount: actionItems.length,
      pendingActionItemsCount,
      cancellationReason: b.cancellationReason,
      cancelledAtUtc: b.cancelledAtUtc ? b.cancelledAtUtc.toISOString() : null,
      createdAtUtc: b.createdAt.toISOString(),
    };
  }

  private async toMeetingDetailDto(
    auth: AuthContext,
    b: BookingWithDetailInclude,
  ): Promise<MeetingDetailDto> {
    const meeting = b.meeting!;
    const linkedIds = meeting.actionItems
      .map((a) => a.linkedTaskId)
      .filter((id): id is string => Boolean(id));
    const taskMap = await this.tasksService.getTaskSummariesByIds(linkedIds);
    const completedSet = new Set(
      Array.from(taskMap.values())
        .filter((t) => t.statusCategory === 'COMPLETED')
        .map((t) => t.taskId),
    );

    const base = this.toBookingRowDto(
      auth,
      {
        ...b,
        meeting: {
          id: meeting.id,
          attendees: meeting.attendees.map((a) => ({
            employeeId: a.employeeId,
            userId: a.userId,
            rsvpStatus: a.rsvpStatus,
          })),
          minutes: meeting.minutes ? { status: meeting.minutes.status } : null,
          actionItems: meeting.actionItems.map((ai) => ({
            id: ai.id,
            linkedTaskId: ai.linkedTaskId,
          })),
        },
      } as BookingWithRowInclude,
      completedSet,
    );

    const isParticipant = this.hasBookingParticipantAccess(auth, b);
    const updateGrant = auth.permissionMap.get('meetings:booking:update');
    const cancelGrant = auth.permissionMap.get('meetings:booking:cancel');
    const publishGrant = auth.permissionMap.get('meetings:minutes:publish');

    const hasManagerDeptOrGlobal = (grant?: { dataScope: string; departmentScopeIds: string[] }) =>
      Boolean(
        this.isSuperAdmin(auth) ||
        grant?.dataScope === 'GLOBAL' ||
        (grant?.dataScope === 'DEPARTMENT' && grant.departmentScopeIds.includes(b.departmentId)),
      );

    const isOrganizer = b.organizerUserId === auth.userId;
    const isInvited = meeting.attendees.some(
      (a) => a.userId === auth.userId || (auth.employeeId && a.employeeId === auth.employeeId),
    );

    const rawAgendaItems = Array.isArray(meeting.agendaItemsJson)
      ? (meeting.agendaItemsJson as Array<Partial<MeetingAgendaItemDto>>)
      : [];
    const presenterIds = rawAgendaItems
      .map((i) => i.presenterEmployeeId)
      .filter((id): id is string => Boolean(id));
    const presenters =
      presenterIds.length > 0
        ? await this.prisma.employee.findMany({
            where: { id: { in: presenterIds } },
            select: { id: true, fullNameLo: true, fullNameEn: true },
          })
        : [];
    const presenterMap = new Map(presenters.map((p) => [p.id, p]));

    const agendaItems: MeetingAgendaItemDto[] = rawAgendaItems.map((item, idx) => {
      const p = item.presenterEmployeeId ? presenterMap.get(item.presenterEmployeeId) : undefined;
      return {
        sortOrder: item.sortOrder ?? idx + 1,
        titleLo: item.titleLo ?? '',
        titleEn: item.titleEn ?? '',
        durationMinutes: item.durationMinutes ?? 15,
        presenterEmployeeId: item.presenterEmployeeId ?? null,
        presenterNameLo: p?.fullNameLo ?? null,
        presenterNameEn: p?.fullNameEn ?? null,
        notes: item.notes ?? null,
      };
    });

    const actionItems: MeetingActionItemDto[] = meeting.actionItems.map((ai) => {
      const taskSummary = ai.linkedTaskId ? taskMap.get(ai.linkedTaskId) : undefined;
      const isCompleted = taskSummary?.statusCategory === 'COMPLETED';
      return {
        id: ai.id,
        meetingId: meeting.id,
        bookingCode: b.bookingCode,
        meetingTitleLo: b.titleLo,
        meetingTitleEn: b.titleEn,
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
        linkedTaskCode: taskSummary?.taskCode ?? ai.linkedTaskCode,
        linkedTaskStatusCode: taskSummary?.statusCode ?? null,
        linkedTaskStatusCategory: taskSummary?.statusCategory ?? null,
        linkedTaskProgressPct: taskSummary?.progressPct ?? null,
        isCompleted,
        createdAtUtc: ai.createdAt.toISOString(),
      };
    });

    const decisions = Array.isArray(meeting.minutes?.decisionsJson)
      ? (meeting.minutes?.decisionsJson as string[])
      : [];

    const equipment = Array.isArray(b.room.equipmentJson) ? (b.room.equipmentJson as string[]) : [];

    return {
      ...base,
      roomLocationLo: b.room.locationLo,
      roomLocationEn: b.room.locationEn,
      roomEquipment: equipment,
      chairpersonEmployeeId: meeting.chairpersonEmployeeId,
      chairpersonNameLo: meeting.chairpersonEmployee?.fullNameLo ?? null,
      chairpersonNameEn: meeting.chairpersonEmployee?.fullNameEn ?? null,
      agendaMarkdown: meeting.agendaMarkdown,
      agendaItems,
      attendees: meeting.attendees.map((a) => ({
        id: a.id,
        employeeId: a.employeeId,
        userId: a.userId,
        employeeCode: a.employee.employeeCode,
        fullNameLo: a.employee.fullNameLo,
        fullNameEn: a.employee.fullNameEn,
        departmentCode: a.employee.department.code,
        role: a.role,
        rsvpStatus: a.rsvpStatus,
        rsvpNote: a.rsvpNote,
        rsvpRespondedAtUtc: a.rsvpRespondedAtUtc ? a.rsvpRespondedAtUtc.toISOString() : null,
        attended: a.attended,
        attendanceMarkedAtUtc: a.attendanceMarkedAtUtc
          ? a.attendanceMarkedAtUtc.toISOString()
          : null,
      })),
      minutes: meeting.minutes
        ? {
            id: meeting.minutes.id,
            summaryLo: meeting.minutes.summaryLo,
            summaryEn: meeting.minutes.summaryEn,
            decisions,
            status: meeting.minutes.status,
            publishedAtUtc: meeting.minutes.publishedAtUtc
              ? meeting.minutes.publishedAtUtc.toISOString()
              : null,
            publishedByNameLo: meeting.minutes.publishedByUser?.displayNameLo ?? null,
            publishedByNameEn: meeting.minutes.publishedByUser?.displayNameEn ?? null,
            updatedAtUtc: meeting.minutes.updatedAt.toISOString(),
          }
        : null,
      attachments: meeting.attachments.map((att) => ({
        id: att.id,
        fileObjectId: att.fileObjectId,
        label: att.label,
        originalName: att.fileObject.originalName,
        mimeType: att.fileObject.mimeType,
        sizeBytes: att.fileObject.sizeBytes,
        uploadedByNameLo: att.uploadedByUser.displayNameLo,
        uploadedByNameEn: att.uploadedByUser.displayNameEn,
        createdAtUtc: att.createdAt.toISOString(),
      })),
      actionItems,
      seriesOccurrences:
        b.series?.occurrences.map((o) => ({
          bookingId: o.id,
          meetingId: o.meeting?.id ?? o.id,
          bookingCode: o.bookingCode,
          occurrenceIndex: o.occurrenceIndex,
          occurrenceDateLocal: o.occurrenceDateLocal,
          startTimeLocal: toVientianeTimeString(o.startAtUtc),
          endTimeLocal: toVientianeTimeString(o.endAtUtc),
          status: o.status as MeetingBookingStatusDto,
          isExceptionOverride: o.isExceptionOverride,
        })) ?? [],
      canEdit: Boolean(
        b.status !== MeetingBookingStatus.CANCELLED &&
        b.status !== MeetingBookingStatus.REJECTED &&
        ((updateGrant && isOrganizer) || hasManagerDeptOrGlobal(updateGrant)),
      ),
      canCancel: Boolean(
        b.status !== MeetingBookingStatus.CANCELLED &&
        b.status !== MeetingBookingStatus.REJECTED &&
        b.status !== MeetingBookingStatus.COMPLETED &&
        ((auth.permissionMap.has('meetings:booking:create') && isOrganizer) ||
          hasManagerDeptOrGlobal(cancelGrant)),
      ),
      canRespondRsvp: Boolean(
        b.status !== MeetingBookingStatus.CANCELLED &&
        b.status !== MeetingBookingStatus.REJECTED &&
        isInvited,
      ),
      canPublishMinutes: Boolean(
        b.status !== MeetingBookingStatus.CANCELLED &&
        ((publishGrant && isParticipant) || hasManagerDeptOrGlobal(publishGrant)),
      ),
      canCreateActionItems: Boolean(
        b.status !== MeetingBookingStatus.CANCELLED &&
        ((updateGrant && isParticipant) || hasManagerDeptOrGlobal(updateGrant)),
      ),
    };
  }

  // ==================== Rooms & Availability ====================

  async listRooms(now = new Date()): Promise<MeetingRoomDto[]> {
    const [rooms, liveBookings, upcomingBookings] = await Promise.all([
      this.prisma.meetingRoom.findMany({
        where: { deletedAt: null },
        orderBy: [{ isActive: 'desc' }, { roomCode: 'asc' }],
      }),
      this.prisma.roomBooking.findMany({
        where: {
          deletedAt: null,
          status: { in: ACTIVE_OCCUPANCY_STATUSES },
          startAtUtc: { lte: now },
          endAtUtc: { gt: now },
        },
        select: { roomId: true, bookingCode: true },
      }),
      this.prisma.roomBooking.findMany({
        where: {
          deletedAt: null,
          status: { in: ACTIVE_OCCUPANCY_STATUSES },
          startAtUtc: { gt: now },
        },
        orderBy: { startAtUtc: 'asc' },
        select: { roomId: true, startAtUtc: true },
      }),
    ]);

    const currentMap = new Map(liveBookings.map((b) => [b.roomId, b.bookingCode]));
    const nextMap = new Map<string, Date>();
    for (const ub of upcomingBookings) {
      if (!nextMap.has(ub.roomId)) nextMap.set(ub.roomId, ub.startAtUtc);
    }

    return rooms.map((r) => {
      const occupiedBy = currentMap.get(r.id) ?? null;
      const nextUtc = nextMap.get(r.id) ?? null;
      return {
        id: r.id,
        roomCode: r.roomCode,
        nameLo: r.nameLo,
        nameEn: r.nameEn,
        locationLo: r.locationLo,
        locationEn: r.locationEn,
        floor: r.floor,
        capacity: r.capacity,
        equipment: Array.isArray(r.equipmentJson) ? (r.equipmentJson as string[]) : [],
        descriptionLo: r.descriptionLo,
        descriptionEn: r.descriptionEn,
        requiresApproval: r.requiresApproval,
        isActive: r.isActive,
        isAvailableNow: r.isActive && !occupiedBy,
        currentBookingCode: occupiedBy,
        nextBookingStartUtc: nextUtc ? nextUtc.toISOString() : null,
      };
    });
  }

  async createRoom(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingRoomDto> {
    this.scopeAuth.getGrant(auth, 'meetings:room:manage');
    const dto = createMeetingRoomSchema.parse(rawBody);

    const created = await this.prisma.$transaction(async (tx) => {
      const code = dto.roomCode
        ? dto.roomCode.toUpperCase()
        : await this.nextCode(tx, 'RM', new Date().getUTCFullYear());

      const existing = await tx.meetingRoom.findUnique({ where: { roomCode: code } });
      if (existing) {
        throw new ConflictException({
          code: 'ROOM_CODE_EXISTS',
          message: `Meeting room code ${code} already exists.`,
        });
      }

      const room = await tx.meetingRoom.create({
        data: {
          roomCode: code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          locationLo: dto.locationLo,
          locationEn: dto.locationEn,
          floor: dto.floor ?? null,
          capacity: dto.capacity,
          equipmentJson: dto.equipment,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          requiresApproval: dto.requiresApproval,
          isActive: dto.isActive,
          createdByUserId: auth.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'CREATE',
          entityType: 'MeetingRoom',
          entityId: room.id,
          correlationId,
          metadataJson: { roomCode: room.roomCode, capacity: room.capacity },
        },
      });
      return room;
    });

    this.sseService.emit({ module: 'M10', event: 'meeting.room.created' });
    const all = await this.listRooms();
    return all.find((r) => r.id === created.id)!;
  }

  async updateRoom(
    auth: AuthContext,
    roomId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingRoomDto> {
    this.scopeAuth.getGrant(auth, 'meetings:room:manage');
    const dto = updateMeetingRoomSchema.parse(rawBody);

    const existing = await this.prisma.meetingRoom.findFirst({
      where: { id: roomId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'MEETING_ROOM_NOT_FOUND',
        message: 'Meeting room not found.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.meetingRoom.update({
        where: { id: roomId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.locationLo !== undefined ? { locationLo: dto.locationLo } : {}),
          ...(dto.locationEn !== undefined ? { locationEn: dto.locationEn } : {}),
          ...(dto.floor !== undefined ? { floor: dto.floor } : {}),
          ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
          ...(dto.equipment !== undefined ? { equipmentJson: dto.equipment } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.requiresApproval !== undefined ? { requiresApproval: dto.requiresApproval } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'MeetingRoom',
          entityId: roomId,
          correlationId,
          metadataJson: { roomCode: existing.roomCode },
        },
      });
    });

    this.sseService.emit({ module: 'M10', event: 'meeting.room.updated' });
    const all = await this.listRooms();
    return all.find((r) => r.id === roomId)!;
  }

  async getAvailability(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{
    fromDateLocal: string;
    toDateLocal: string;
    rooms: MeetingRoomDto[];
    slots: RoomAvailabilitySlotDto[];
  }> {
    const viewGrant = this.scopeAuth.getGrant(auth, 'meetings:room:view');
    const query = meetingAvailabilityQuerySchema.parse(rawQuery);
    const todayLocal = toVientianeDateString(new Date());
    const fromDateLocal = query.from ?? todayLocal;
    const toDateLocal = query.to ?? addDaysToDateStr(fromDateLocal, 6);

    const startUtc = vientianeDateStartToUtc(fromDateLocal);
    const endUtc = vientianeDateEndToUtc(toDateLocal);

    let rooms = await this.listRooms();
    if (query.roomId) rooms = rooms.filter((r) => r.id === query.roomId);
    if (query.minCapacity) rooms = rooms.filter((r) => r.capacity >= query.minCapacity!);
    if (query.equipment) {
      const reqEq = query.equipment.toUpperCase();
      rooms = rooms.filter((r) => r.equipment.some((e) => e.toUpperCase() === reqEq));
    }

    const roomIds = rooms.map((r) => r.id);
    const bookings =
      roomIds.length > 0
        ? await this.prisma.roomBooking.findMany({
            where: {
              deletedAt: null,
              roomId: { in: roomIds },
              status: { in: ACTIVE_OCCUPANCY_STATUSES },
              startAtUtc: { lt: endUtc },
              endAtUtc: { gt: startUtc },
            },
            orderBy: { startAtUtc: 'asc' },
            include: {
              room: { select: { roomCode: true } },
              department: { select: { code: true } },
              meeting: {
                select: {
                  id: true,
                  chairpersonEmployeeId: true,
                  attendees: { select: { userId: true, employeeId: true } },
                },
              },
            },
          })
        : [];

    const slots: RoomAvailabilitySlotDto[] = bookings.map((b) => {
      const canSeeDetails =
        this.isSuperAdmin(auth) ||
        viewGrant.dataScope === 'GLOBAL' ||
        this.hasBookingParticipantAccess(auth, b) ||
        (viewGrant.dataScope === 'DEPARTMENT' &&
          viewGrant.departmentScopeIds.includes(b.departmentId));

      return {
        bookingId: b.id,
        meetingId: canSeeDetails ? (b.meeting?.id ?? b.id) : null,
        bookingCode: b.bookingCode,
        roomId: b.roomId,
        roomCode: b.room.roomCode,
        occurrenceDateLocal: toVientianeDateString(b.startAtUtc),
        startAtUtc: b.startAtUtc.toISOString(),
        endAtUtc: b.endAtUtc.toISOString(),
        startTimeLocal: toVientianeTimeString(b.startAtUtc),
        endTimeLocal: toVientianeTimeString(b.endAtUtc),
        status: b.status as MeetingBookingStatusDto,
        titleLo: canSeeDetails ? b.titleLo : 'ຫ້ອງຖືກຈອງແລ້ວ',
        titleEn: canSeeDetails ? b.titleEn : 'Reserved',
        departmentCode: b.department.code,
        isRedacted: !canSeeDetails,
      };
    });

    return { fromDateLocal, toDateLocal, rooms, slots };
  }

  // ==================== Bookings, Recurrence & Meetings ====================

  async createBooking(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto & { createdCount: number }> {
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'meetings:booking:create',
    );
    const dto = createMeetingBookingSchema.parse(rawBody);

    const departmentId = dto.departmentId ?? auth.departmentId;
    if (!departmentId) {
      throw new BadRequestException({
        code: 'DEPARTMENT_REQUIRED',
        message: 'Caller department or target departmentId is required.',
      });
    }
    if (allowedDepartmentIds && !allowedDepartmentIds.includes(departmentId)) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Cannot create bookings for another department.',
      });
    }

    const room = await this.prisma.meetingRoom.findFirst({
      where: { id: dto.roomId, deletedAt: null, isActive: true },
    });
    if (!room) {
      throw new NotFoundException({
        code: 'MEETING_ROOM_NOT_FOUND',
        message: 'Active meeting room not found.',
      });
    }

    const attendeeMap = new Map<string, MeetingAttendeeRole>();
    for (const att of dto.attendees) {
      attendeeMap.set(att.employeeId, att.role as MeetingAttendeeRole);
    }
    if (auth.employeeId) {
      attendeeMap.set(auth.employeeId, MeetingAttendeeRole.ORGANIZER);
    }
    if (dto.chairpersonEmployeeId && !attendeeMap.has(dto.chairpersonEmployeeId)) {
      attendeeMap.set(dto.chairpersonEmployeeId, MeetingAttendeeRole.REQUIRED);
    }

    const capCheck = validateRoomCapacity({
      meetingMode: dto.meetingMode as MeetingModeDto,
      roomCapacity: room.capacity,
      expectedAttendees: dto.expectedAttendees,
      invitedCount: attendeeMap.size,
    });
    if (!capCheck.valid) {
      throw new UnprocessableEntityException({
        code: 'ROOM_CAPACITY_EXCEEDED',
        messageKey: 'meetings.messages.capacityExceededError',
        message: `Expected attendees (${capCheck.effectiveAttendees}) exceed room capacity (${room.capacity}).`,
      });
    }

    const occurrences = expandMeetingOccurrences({
      dateLocal: dto.dateLocal,
      startTimeLocal: dto.startTimeLocal,
      endTimeLocal: dto.endTimeLocal,
      recurrenceRule: dto.recurrenceRule as MeetingRecurrenceRuleDto,
      recurrenceInterval: dto.recurrenceInterval,
      recurrenceCount: dto.recurrenceCount,
      recurrenceEndDate: dto.recurrenceEndDate,
    });
    if (occurrences.length === 0) {
      throw new BadRequestException({
        code: 'INVALID_RECURRENCE_WINDOW',
        message: 'Recurrence parameters yielded zero occurrences.',
      });
    }

    const presenterIds = dto.agendaItems
      .map((a) => a.presenterEmployeeId)
      .filter((id): id is string => Boolean(id));

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockRoomsAndCheckConflictsTx(tx, {
        roomId: room.id,
        windows: occurrences,
      });

      const resolvedEmployees = await this.resolveEmployeesWithUsers(tx, [
        ...Array.from(attendeeMap.keys()),
        ...presenterIds,
      ]);
      const empUserMap = new Map(resolvedEmployees.map((e) => [e.id, e.userId]));

      const year = new Date().getUTCFullYear();
      let seriesId: string | null = null;
      if (dto.recurrenceRule !== 'NONE' && occurrences.length >= 1) {
        const seriesCode = await this.nextCode(tx, 'MTS', year);
        const series = await tx.meetingSeries.create({
          data: {
            seriesCode,
            roomId: room.id,
            departmentId,
            organizerUserId: auth.userId,
            organizerEmployeeId: auth.employeeId,
            titleLo: dto.titleLo,
            titleEn: dto.titleEn,
            meetingMode: dto.meetingMode as MeetingMode,
            videoLink: dto.videoLink ?? null,
            recurrenceRule: dto.recurrenceRule as MeetingRecurrenceRule,
            recurrenceInterval: dto.recurrenceInterval,
            recurrenceEndDate: dto.recurrenceEndDate
              ? new Date(`${dto.recurrenceEndDate}T00:00:00.000Z`)
              : null,
            startTimeLocal: dto.startTimeLocal,
            endTimeLocal: dto.endTimeLocal,
            timezone: 'Asia/Vientiane',
          },
        });
        seriesId = series.id;
      }

      const initialStatus = room.requiresApproval
        ? MeetingBookingStatus.PENDING_APPROVAL
        : MeetingBookingStatus.CONFIRMED;
      const notifyApprovalUserIds: string[] = [];
      let firstBookingId = '';

      for (const occ of occurrences) {
        const bookingCode = await this.nextCode(tx, 'MTG', year);
        const booking = await tx.roomBooking.create({
          data: {
            bookingCode,
            roomId: room.id,
            seriesId,
            occurrenceIndex: occ.occurrenceIndex,
            occurrenceDateLocal: occ.occurrenceDateLocal,
            departmentId,
            organizerUserId: auth.userId,
            organizerEmployeeId: auth.employeeId,
            titleLo: dto.titleLo,
            titleEn: dto.titleEn,
            meetingMode: dto.meetingMode as MeetingMode,
            videoLink: dto.videoLink ?? null,
            startAtUtc: occ.startAtUtc,
            endAtUtc: occ.endAtUtc,
            expectedAttendees: capCheck.effectiveAttendees,
            status: initialStatus,
          },
        });
        if (!firstBookingId) firstBookingId = booking.id;

        if (room.requiresApproval) {
          const wf = await this.approvalEngine.startWorkflowInTx(tx, {
            requestType: ApprovalRequestType.INTERNAL_REQUEST,
            subjectType: 'RoomBooking',
            subjectId: booking.id,
            subjectCode: booking.bookingCode,
            titleLo: `ຂໍໃຊ້ຫ້ອງປະຊຸມ ${room.roomCode}: ${booking.titleLo}`,
            titleEn: `Room Booking Approval ${room.roomCode}: ${booking.titleEn}`,
            summaryLo: `${occ.occurrenceDateLocal} (${dto.startTimeLocal}–${dto.endTimeLocal} ICT)`,
            summaryEn: `${occ.occurrenceDateLocal} (${dto.startTimeLocal}–${dto.endTimeLocal} ICT)`,
            departmentId,
            requesterUserId: auth.userId,
            requesterEmployeeId: auth.employeeId,
            correlationId,
          });
          await tx.roomBooking.update({
            where: { id: booking.id },
            data: { workflowInstanceId: wf.instance.id },
          });
          notifyApprovalUserIds.push(...wf.notifyUserIds);
        }

        const meeting = await tx.meeting.create({
          data: {
            bookingId: booking.id,
            chairpersonEmployeeId: dto.chairpersonEmployeeId ?? auth.employeeId,
            chairpersonUserId: dto.chairpersonEmployeeId
              ? (empUserMap.get(dto.chairpersonEmployeeId) ?? null)
              : auth.userId,
            agendaMarkdown: dto.agendaMarkdown ?? null,
            agendaItemsJson: dto.agendaItems.map((item, idx) => ({
              sortOrder: idx + 1,
              titleLo: item.titleLo,
              titleEn: item.titleEn,
              durationMinutes: item.durationMinutes,
              presenterEmployeeId: item.presenterEmployeeId ?? null,
              notes: item.notes ?? null,
            })),
          },
        });

        for (const [empId, role] of attendeeMap.entries()) {
          const attUserId = empUserMap.get(empId) ?? null;
          const isOrganizerSelf = role === MeetingAttendeeRole.ORGANIZER;
          await tx.meetingAttendee.create({
            data: {
              meetingId: meeting.id,
              employeeId: empId,
              userId: attUserId,
              role,
              rsvpStatus: isOrganizerSelf ? MeetingRsvpStatus.ACCEPTED : MeetingRsvpStatus.PENDING,
              rsvpRespondedAtUtc: isOrganizerSelf ? new Date() : null,
            },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'CREATE',
          entityType: 'RoomBooking',
          entityId: firstBookingId,
          correlationId,
          metadataJson: {
            roomCode: room.roomCode,
            occurrencesCreated: occurrences.length,
            recurrenceRule: dto.recurrenceRule,
          },
        },
      });

      const firstDetail = await tx.roomBooking.findUniqueOrThrow({
        where: { id: firstBookingId },
        include: BOOKING_DETAIL_INCLUDE,
      });
      return {
        firstDetail,
        inviteeUserIds: Array.from(empUserMap.values()).filter(
          (uid): uid is string => Boolean(uid) && uid !== auth.userId,
        ),
        notifyApprovalUserIds: Array.from(new Set(notifyApprovalUserIds)),
      };
    });

    // Notify invited attendees & room approvers post-commit
    const firstStartStr = toVientianeTimeString(result.firstDetail.startAtUtc);
    for (const uid of result.inviteeUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M10',
          titleLo: `ເຊີນເຂົ້າຮ່ວມປະຊຸມ (${result.firstDetail.bookingCode}): ${result.firstDetail.titleLo}`,
          titleEn: `Meeting Invitation (${result.firstDetail.bookingCode}): ${result.firstDetail.titleEn}`,
          messageLo: `${room.nameLo} · ${result.firstDetail.occurrenceDateLocal} (${firstStartStr} ICT)`,
          messageEn: `${room.nameEn} · ${result.firstDetail.occurrenceDateLocal} (${firstStartStr} ICT)`,
          linkRoute: `/meetings/${result.firstDetail.meeting?.id ?? result.firstDetail.id}`,
        })
        .catch(() => undefined);
    }

    for (const uid of result.notifyApprovalUserIds) {
      if (uid === auth.userId) continue;
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M10',
          severity: SecuritySeverity.MEDIUM,
          titleLo: `ຄຳຂໍອະນຸມັດຈອງຫ້ອງ ${result.firstDetail.bookingCode}`,
          titleEn: `Room Booking Approval ${result.firstDetail.bookingCode}`,
          messageLo: `${room.nameLo} — ${result.firstDetail.titleLo}`,
          messageEn: `${room.nameEn} — ${result.firstDetail.titleEn}`,
          linkRoute: '/approvals',
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.booking.created',
      departmentId,
    });

    const dtoOut = await this.toMeetingDetailDto(auth, result.firstDetail);
    return { ...dtoOut, createdCount: occurrences.length };
  }

  async getMeetingDetail(auth: AuthContext, idOrMeetingId: string): Promise<MeetingDetailDto> {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, booking);
  }

  async updateBooking(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const target = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:booking:update');
    if (
      target.status === MeetingBookingStatus.CANCELLED ||
      target.status === MeetingBookingStatus.REJECTED
    ) {
      throw new UnprocessableEntityException({
        code: 'MEETING_CANCELLED',
        message: 'Cancelled or rejected meetings cannot be modified.',
      });
    }

    const dto = updateMeetingBookingSchema.parse(rawBody);
    const scope = dto.scope;

    let scopeBookings: BookingWithDetailInclude[] = [target];
    if (target.seriesId && scope !== 'THIS_ONLY') {
      scopeBookings = await this.prisma.roomBooking.findMany({
        where: {
          deletedAt: null,
          seriesId: target.seriesId,
          status: { notIn: [MeetingBookingStatus.CANCELLED, MeetingBookingStatus.REJECTED] },
          ...(scope === 'THIS_AND_FOLLOWING'
            ? { occurrenceIndex: { gte: target.occurrenceIndex } }
            : {}),
        },
        orderBy: { occurrenceIndex: 'asc' },
        include: BOOKING_DETAIL_INCLUDE,
      });
      if (scopeBookings.length === 0) scopeBookings = [target];
    }

    const targetRoomId = dto.roomId ?? target.roomId;
    const room = await this.prisma.meetingRoom.findFirst({
      where: { id: targetRoomId, deletedAt: null, isActive: true },
    });
    if (!room) {
      throw new NotFoundException({
        code: 'MEETING_ROOM_NOT_FOUND',
        message: 'Active target meeting room not found.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const rescheduleWindows: Array<{
        bookingId: string;
        occurrenceDateLocal: string;
        startAtUtc: Date;
        endAtUtc: Date;
        timeChanged: boolean;
      }> = [];

      const dateDeltaDays =
        dto.dateLocal && dto.dateLocal !== target.occurrenceDateLocal
          ? Math.round(
              (parseVientianeDateTimeToUtc(dto.dateLocal, '00:00').getTime() -
                parseVientianeDateTimeToUtc(target.occurrenceDateLocal, '00:00').getTime()) /
                86_400_000,
            )
          : 0;

      for (const b of scopeBookings) {
        const nextDateLocal =
          scope === 'THIS_ONLY'
            ? (dto.dateLocal ?? b.occurrenceDateLocal)
            : dateDeltaDays !== 0
              ? addDaysToDateStr(b.occurrenceDateLocal, dateDeltaDays)
              : b.occurrenceDateLocal;
        const nextStartLocal = dto.startTimeLocal ?? toVientianeTimeString(b.startAtUtc);
        const nextEndLocal = dto.endTimeLocal ?? toVientianeTimeString(b.endAtUtc);
        if (nextEndLocal <= nextStartLocal) {
          throw new BadRequestException({
            code: 'INVALID_TIME_RANGE',
            message: 'End time must be strictly after start time.',
          });
        }
        const nextStartUtc = parseVientianeDateTimeToUtc(nextDateLocal, nextStartLocal);
        const nextEndUtc = parseVientianeDateTimeToUtc(nextDateLocal, nextEndLocal);
        const timeChanged =
          nextStartUtc.getTime() !== b.startAtUtc.getTime() ||
          nextEndUtc.getTime() !== b.endAtUtc.getTime() ||
          targetRoomId !== b.roomId;
        rescheduleWindows.push({
          bookingId: b.id,
          occurrenceDateLocal: nextDateLocal,
          startAtUtc: nextStartUtc,
          endAtUtc: nextEndUtc,
          timeChanged,
        });
      }

      if (rescheduleWindows.some((w) => w.timeChanged)) {
        await this.lockRoomsAndCheckConflictsTx(tx, {
          roomId: room.id,
          windows: rescheduleWindows,
          excludeBookingIds: scopeBookings.map((b) => b.id),
        });
      }

      const presenterIds = (dto.agendaItems ?? [])
        .map((a) => a.presenterEmployeeId)
        .filter((id): id is string => Boolean(id));
      const newAttendeeIds = (dto.attendees ?? []).map((a) => a.employeeId);
      const resolvedEmployees = await this.resolveEmployeesWithUsers(tx, [
        ...newAttendeeIds,
        ...presenterIds,
        ...(dto.chairpersonEmployeeId ? [dto.chairpersonEmployeeId] : []),
      ]);
      const empUserMap = new Map(resolvedEmployees.map((e) => [e.id, e.userId]));

      const winMap = new Map(rescheduleWindows.map((w) => [w.bookingId, w]));
      const newlyInvitedUserIds: string[] = [];
      const allNotifyUserIds: string[] = [];
      let anyTimeChanged = false;

      for (const b of scopeBookings) {
        const win = winMap.get(b.id)!;
        anyTimeChanged = anyTimeChanged || win.timeChanged;

        const nextMode = (dto.meetingMode ?? b.meetingMode) as MeetingModeDto;
        const capCheck = validateRoomCapacity({
          meetingMode: nextMode,
          roomCapacity: room.capacity,
          expectedAttendees: dto.expectedAttendees ?? b.expectedAttendees,
          invitedCount: dto.attendees ? dto.attendees.length : (b.meeting?.attendees.length ?? 1),
        });
        if (!capCheck.valid) {
          throw new UnprocessableEntityException({
            code: 'ROOM_CAPACITY_EXCEEDED',
            messageKey: 'meetings.messages.capacityExceededError',
            message: `Attendees (${capCheck.effectiveAttendees}) exceed target room capacity (${room.capacity}).`,
          });
        }

        const markException = Boolean(
          b.seriesId && scope === 'THIS_ONLY' && (win.timeChanged || dto.titleLo || dto.titleEn),
        );

        await tx.roomBooking.update({
          where: { id: b.id },
          data: {
            roomId: room.id,
            titleLo: dto.titleLo ?? b.titleLo,
            titleEn: dto.titleEn ?? b.titleEn,
            meetingMode: (dto.meetingMode as MeetingMode | undefined) ?? b.meetingMode,
            videoLink: dto.videoLink !== undefined ? dto.videoLink : b.videoLink,
            occurrenceDateLocal: win.occurrenceDateLocal,
            startAtUtc: win.startAtUtc,
            endAtUtc: win.endAtUtc,
            expectedAttendees: capCheck.effectiveAttendees,
            isExceptionOverride: markException ? true : b.isExceptionOverride,
            rescheduledFromStartUtc:
              win.timeChanged && !b.rescheduledFromStartUtc
                ? b.startAtUtc
                : b.rescheduledFromStartUtc,
            ...(dto.status ? { status: dto.status as MeetingBookingStatus } : {}),
          },
        });

        const meetingId = b.meeting!.id;
        await tx.meeting.update({
          where: { id: meetingId },
          data: {
            ...(dto.chairpersonEmployeeId !== undefined
              ? {
                  chairpersonEmployeeId: dto.chairpersonEmployeeId,
                  chairpersonUserId: dto.chairpersonEmployeeId
                    ? (empUserMap.get(dto.chairpersonEmployeeId) ?? null)
                    : null,
                }
              : {}),
            ...(dto.agendaMarkdown !== undefined ? { agendaMarkdown: dto.agendaMarkdown } : {}),
            ...(dto.agendaItems !== undefined
              ? {
                  agendaItemsJson: dto.agendaItems.map((item, idx) => ({
                    sortOrder: idx + 1,
                    titleLo: item.titleLo,
                    titleEn: item.titleEn,
                    durationMinutes: item.durationMinutes,
                    presenterEmployeeId: item.presenterEmployeeId ?? null,
                    notes: item.notes ?? null,
                  })),
                }
              : {}),
          },
        });

        if (dto.attendees !== undefined) {
          const existingAttMap = new Map(b.meeting!.attendees.map((a) => [a.employeeId, a]));
          const keepIds = new Set<string>();
          for (const inputAtt of dto.attendees) {
            keepIds.add(inputAtt.employeeId);
            const prev = existingAttMap.get(inputAtt.employeeId);
            const attUserId = empUserMap.get(inputAtt.employeeId) ?? null;
            if (!prev) {
              await tx.meetingAttendee.create({
                data: {
                  meetingId,
                  employeeId: inputAtt.employeeId,
                  userId: attUserId,
                  role: inputAtt.role as MeetingAttendeeRole,
                  rsvpStatus:
                    attUserId === auth.userId
                      ? MeetingRsvpStatus.ACCEPTED
                      : MeetingRsvpStatus.PENDING,
                },
              });
              if (attUserId && attUserId !== auth.userId) newlyInvitedUserIds.push(attUserId);
            } else {
              await tx.meetingAttendee.update({
                where: { id: prev.id },
                data: { role: inputAtt.role as MeetingAttendeeRole, userId: attUserId },
              });
              if (attUserId && attUserId !== auth.userId) allNotifyUserIds.push(attUserId);
            }
          }
          if (b.organizerEmployeeId) {
            keepIds.add(b.organizerEmployeeId);
          }
          await tx.meetingAttendee.deleteMany({
            where: {
              meetingId,
              employeeId: { notIn: Array.from(keepIds) },
            },
          });
        } else {
          for (const existingAtt of b.meeting!.attendees) {
            if (existingAtt.userId && existingAtt.userId !== auth.userId) {
              allNotifyUserIds.push(existingAtt.userId);
            }
          }
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'RoomBooking',
          entityId: target.id,
          correlationId,
          metadataJson: { scope, updatedCount: scopeBookings.length },
        },
      });

      const refreshed = await tx.roomBooking.findUniqueOrThrow({
        where: { id: target.id },
        include: BOOKING_DETAIL_INCLUDE,
      });
      return {
        refreshed,
        anyTimeChanged,
        newlyInvitedUserIds: Array.from(new Set(newlyInvitedUserIds)),
        allNotifyUserIds: Array.from(new Set(allNotifyUserIds)),
      };
    });

    for (const uid of updated.newlyInvitedUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M10',
          titleLo: `ເຊີນເຂົ້າຮ່ວມປະຊຸມ: ${updated.refreshed.titleLo}`,
          titleEn: `Meeting Invitation: ${updated.refreshed.titleEn}`,
          messageLo: `${room.nameLo} · ${updated.refreshed.occurrenceDateLocal} (${toVientianeTimeString(updated.refreshed.startAtUtc)} ICT)`,
          messageEn: `${room.nameEn} · ${updated.refreshed.occurrenceDateLocal} (${toVientianeTimeString(updated.refreshed.startAtUtc)} ICT)`,
          linkRoute: `/meetings/${updated.refreshed.meeting?.id ?? updated.refreshed.id}`,
        })
        .catch(() => undefined);
    }

    if (updated.anyTimeChanged) {
      for (const uid of updated.allNotifyUserIds) {
        if (updated.newlyInvitedUserIds.includes(uid)) continue;
        await this.notifications
          .createForUser({
            userId: uid,
            moduleCode: 'M10',
            severity: SecuritySeverity.MEDIUM,
            titleLo: `ແຈ້ງປ່ຽນເວລາ/ຫ້ອງປະຊຸມ: ${updated.refreshed.bookingCode}`,
            titleEn: `Meeting Rescheduled: ${updated.refreshed.bookingCode}`,
            messageLo: `${room.nameLo} · ${updated.refreshed.occurrenceDateLocal} (${toVientianeTimeString(updated.refreshed.startAtUtc)} ICT)`,
            messageEn: `${room.nameEn} · ${updated.refreshed.occurrenceDateLocal} (${toVientianeTimeString(updated.refreshed.startAtUtc)} ICT)`,
            linkRoute: `/meetings/${updated.refreshed.meeting?.id ?? updated.refreshed.id}`,
          })
          .catch(() => undefined);
      }
    }

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.booking.updated',
      departmentId: updated.refreshed.departmentId,
    });
    return this.toMeetingDetailDto(auth, updated.refreshed);
  }

  async cancelBooking(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const canViewTarget = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:room:view');
    const isOrganizer = canViewTarget.organizerUserId === auth.userId;
    if (!isOrganizer) {
      await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:booking:cancel');
    } else if (
      !auth.permissionMap.has('meetings:booking:cancel') &&
      !auth.permissionMap.has('meetings:booking:create')
    ) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: 'Missing permission to cancel booking.',
      });
    }

    const dto = cancelMeetingBookingSchema.parse(rawBody);
    let toCancel: BookingWithDetailInclude[] = [canViewTarget];
    if (canViewTarget.seriesId && dto.scope !== 'THIS_ONLY') {
      toCancel = await this.prisma.roomBooking.findMany({
        where: {
          deletedAt: null,
          seriesId: canViewTarget.seriesId,
          status: { notIn: [MeetingBookingStatus.CANCELLED, MeetingBookingStatus.COMPLETED] },
          ...(dto.scope === 'THIS_AND_FOLLOWING'
            ? { occurrenceIndex: { gte: canViewTarget.occurrenceIndex } }
            : {}),
        },
        include: BOOKING_DETAIL_INCLUDE,
      });
      if (toCancel.length === 0) toCancel = [canViewTarget];
    }

    const notifyUserIds = new Set<string>();
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      for (const b of toCancel) {
        await tx.roomBooking.update({
          where: { id: b.id },
          data: {
            status: MeetingBookingStatus.CANCELLED,
            cancellationReason: dto.reason,
            cancelledAtUtc: now,
            cancelledByUserId: auth.userId,
            isExceptionOverride:
              Boolean(b.seriesId && dto.scope === 'THIS_ONLY') || b.isExceptionOverride,
          },
        });
        if (b.workflowInstanceId) {
          await tx.workflowInstance.updateMany({
            where: {
              id: b.workflowInstanceId,
              status: { in: [WorkflowInstanceStatus.PENDING, WorkflowInstanceStatus.IN_REVIEW] },
            },
            data: { status: WorkflowInstanceStatus.CANCELLED, completedAtUtc: now },
          });
        }
        for (const a of b.meeting?.attendees ?? []) {
          if (a.userId && a.userId !== auth.userId) notifyUserIds.add(a.userId);
        }
      }

      if (canViewTarget.seriesId && dto.scope === 'ALL') {
        await tx.meetingSeries.update({
          where: { id: canViewTarget.seriesId },
          data: { isCancelled: true },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'DELETE',
          entityType: 'RoomBooking',
          entityId: canViewTarget.id,
          correlationId,
          metadataJson: {
            scope: dto.scope,
            cancelledCount: toCancel.length,
            reason: dto.reason,
          },
        },
      });
    });

    for (const uid of notifyUserIds) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M10',
          severity: SecuritySeverity.MEDIUM,
          titleLo: `ຍົກເລີກກອງປະຊຸມ: ${canViewTarget.bookingCode}`,
          titleEn: `Meeting Cancelled: ${canViewTarget.bookingCode}`,
          messageLo: `${canViewTarget.titleLo} (${canViewTarget.occurrenceDateLocal}) — ${dto.reason}`,
          messageEn: `${canViewTarget.titleEn} (${canViewTarget.occurrenceDateLocal}) — ${dto.reason}`,
          linkRoute: `/meetings/${canViewTarget.meeting?.id ?? canViewTarget.id}`,
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.booking.cancelled',
      departmentId: canViewTarget.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, canViewTarget.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }

  // ==================== RSVP, Attendance, Minutes, Attachments & Action Items ====================

  async respondRsvp(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:room:view');
    if (!auth.permissionMap.has('meetings:booking:create')) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        message: 'Missing permission to submit RSVP.',
      });
    }
    const dto = respondMeetingRsvpSchema.parse(rawBody);
    const meeting = booking.meeting!;

    const attendee = meeting.attendees.find(
      (a) => a.userId === auth.userId || (auth.employeeId && a.employeeId === auth.employeeId),
    );
    if (!attendee) {
      throw new ForbiddenException({
        code: 'NOT_AN_ATTENDEE',
        message: 'Only invited meeting participants can respond with an RSVP.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.meetingAttendee.update({
        where: { id: attendee.id },
        data: {
          rsvpStatus: dto.rsvpStatus as MeetingRsvpStatus,
          rsvpNote: dto.rsvpNote ?? null,
          rsvpRespondedAtUtc: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'MeetingAttendee',
          entityId: attendee.id,
          correlationId,
          metadataJson: { bookingCode: booking.bookingCode, rsvpStatus: dto.rsvpStatus },
        },
      });
    });

    if (booking.organizerUserId !== auth.userId) {
      await this.notifications
        .createForUser({
          userId: booking.organizerUserId,
          moduleCode: 'M10',
          titleLo: `ການຕອບຮັບ RSVP ໃໝ່: ${booking.bookingCode}`,
          titleEn: `RSVP Update: ${booking.bookingCode}`,
          messageLo: `${auth.displayNameLo}: ${dto.rsvpStatus}`,
          messageEn: `${auth.displayNameEn}: ${dto.rsvpStatus}`,
          linkRoute: `/meetings/${meeting.id}`,
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.rsvp.updated',
      departmentId: booking.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, booking.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }

  async markAttendance(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:booking:update');
    const dto = markMeetingAttendanceSchema.parse(rawBody);
    const meeting = booking.meeting!;

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      for (const item of dto.attendances) {
        await tx.meetingAttendee.updateMany({
          where: { meetingId: meeting.id, employeeId: item.employeeId },
          data: { attended: item.attended, attendanceMarkedAtUtc: now },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'Meeting',
          entityId: meeting.id,
          correlationId,
          metadataJson: { attendanceMarked: dto.attendances.length },
        },
      });
    });

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.attendance.marked',
      departmentId: booking.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, booking.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }

  async upsertMinutes(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const dto = upsertMeetingMinutesSchema.parse(rawBody);
    const reqPerm = dto.publish ? 'meetings:minutes:publish' : 'meetings:booking:update';
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, reqPerm);
    const meeting = booking.meeting!;

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.meetingMinutes.upsert({
        where: { meetingId: meeting.id },
        update: {
          summaryLo: dto.summaryLo ?? null,
          summaryEn: dto.summaryEn ?? null,
          decisionsJson: dto.decisions,
          status: dto.publish ? MeetingMinutesStatus.PUBLISHED : MeetingMinutesStatus.DRAFT,
          ...(dto.publish ? { publishedAtUtc: now, publishedByUserId: auth.userId } : {}),
          updatedByUserId: auth.userId,
        },
        create: {
          meetingId: meeting.id,
          summaryLo: dto.summaryLo ?? null,
          summaryEn: dto.summaryEn ?? null,
          decisionsJson: dto.decisions,
          status: dto.publish ? MeetingMinutesStatus.PUBLISHED : MeetingMinutesStatus.DRAFT,
          publishedAtUtc: dto.publish ? now : null,
          publishedByUserId: dto.publish ? auth.userId : null,
          updatedByUserId: auth.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'MeetingMinutes',
          entityId: meeting.id,
          correlationId,
          metadataJson: { bookingCode: booking.bookingCode, publish: dto.publish },
        },
      });
    });

    if (dto.publish) {
      for (const att of meeting.attendees) {
        if (att.userId && att.userId !== auth.userId) {
          await this.notifications
            .createForUser({
              userId: att.userId,
              moduleCode: 'M10',
              titleLo: `ເຜີຍແຜ່ບົດບັນທຶກກອງປະຊຸມ: ${booking.bookingCode}`,
              titleEn: `Meeting Minutes Published: ${booking.bookingCode}`,
              messageLo: booking.titleLo,
              messageEn: booking.titleEn,
              linkRoute: `/meetings/${meeting.id}`,
            })
            .catch(() => undefined);
        }
      }
    }

    this.sseService.emit({
      module: 'M10',
      event: dto.publish ? 'meeting.minutes.published' : 'meeting.minutes.updated',
      departmentId: booking.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, booking.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }

  async addAttachment(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:booking:update');
    const dto = addMeetingAttachmentSchema.parse(rawBody);
    const meeting = booking.meeting!;

    const file = await this.prisma.fileObject.findFirst({
      where: { id: dto.fileObjectId, status: FileObjectStatus.ACTIVE },
    });
    if (!file) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Uploaded attachment must be confirmed ACTIVE in private storage before linking.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.meetingAttachment.create({
        data: {
          meetingId: meeting.id,
          fileObjectId: file.id,
          label: dto.label,
          uploadedByUserId: auth.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'UPDATE',
          entityType: 'MeetingAttachment',
          entityId: meeting.id,
          correlationId,
          metadataJson: { fileObjectId: file.id, label: dto.label },
        },
      });
    });

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.attachment.added',
      departmentId: booking.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, booking.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }

  async presignAttachmentDownload(auth: AuthContext, idOrMeetingId: string, attachmentId: string) {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:room:view');
    const meeting = booking.meeting!;
    const att = meeting.attachments.find((a) => a.id === attachmentId);
    if (!att) {
      throw new NotFoundException({
        code: 'ATTACHMENT_NOT_FOUND',
        message: 'Meeting attachment not found.',
      });
    }

    const signed = await this.storage.createPresignedDownload(att.fileObject.objectKey);
    return {
      attachmentId: att.id,
      fileObjectId: att.fileObjectId,
      originalName: att.fileObject.originalName,
      mimeType: att.fileObject.mimeType,
      sizeBytes: att.fileObject.sizeBytes,
      url: signed.url,
      expiresAtUtc: signed.expiresAtUtc,
    };
  }

  async addActionItem(
    auth: AuthContext,
    idOrMeetingId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<MeetingDetailDto> {
    const booking = await this.loadBookingWithAcl(auth, idOrMeetingId, 'meetings:booking:update');
    const dto = addMeetingActionItemSchema.parse(rawBody);
    const meeting = booking.meeting!;

    if (dto.assigneeEmployeeId) {
      await this.resolveEmployeesWithUsers(this.prisma, [dto.assigneeEmployeeId]);
    }

    let linkedTaskPostCommit: {
      taskId: string;
      taskCode: string;
      titleLo: string;
      titleEn: string;
      departmentId: string;
      notifyUserIds: string[];
    } | null = null;

    await this.prisma.$transaction(async (tx) => {
      if (dto.createLinkedTask) {
        const createdTask = await this.tasksService.createTaskFromMeetingActionInTx(tx, auth, {
          meetingId: meeting.id,
          bookingCode: booking.bookingCode,
          departmentId: booking.departmentId,
          projectId: dto.projectId ?? null,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          descriptionLo:
            dto.descriptionLo ?? `ສ້າງຈາກກອງປະຊຸມ ${booking.bookingCode}: ${booking.titleLo}`,
          descriptionEn:
            dto.descriptionEn ??
            `Action item from meeting ${booking.bookingCode}: ${booking.titleEn}`,
          assigneeEmployeeId: dto.assigneeEmployeeId ?? null,
          dueDate: dto.dueDate ?? null,
          priority: dto.priority as TaskPriority,
          correlationId,
        });
        linkedTaskPostCommit = createdTask;
      }

      const createdItem = await tx.meetingActionItem.create({
        data: {
          meetingId: meeting.id,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          assigneeEmployeeId: dto.assigneeEmployeeId ?? null,
          dueDate: dto.dueDate ? new Date(`${dto.dueDate}T00:00:00.000Z`) : null,
          priority: dto.priority as TaskPriority,
          linkedTaskId: linkedTaskPostCommit?.taskId ?? null,
          linkedTaskCode: linkedTaskPostCommit?.taskCode ?? null,
          createdByUserId: auth.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M10',
          action: 'CREATE',
          entityType: 'MeetingActionItem',
          entityId: createdItem.id,
          correlationId,
          metadataJson: {
            bookingCode: booking.bookingCode,
            linkedTaskCode: linkedTaskPostCommit?.taskCode ?? null,
          },
        },
      });
    });

    if (linkedTaskPostCommit) {
      await this.tasksService.finalizeMeetingLinkedTaskPostCommit(linkedTaskPostCommit);
    }

    this.sseService.emit({
      module: 'M10',
      event: 'meeting.actionItem.created',
      departmentId: booking.departmentId,
    });
    const refreshed = await this.loadBookingWithAcl(auth, booking.id, 'meetings:room:view');
    return this.toMeetingDetailDto(auth, refreshed);
  }
}

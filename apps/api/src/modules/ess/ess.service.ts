import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getTodayVientianeDateStr } from '@moffice/config';
import {
  ApprovalRequestType,
  EssProfileChangeField,
  EssProfileChangeStatus,
  Locale,
  Prisma,
  SecuritySeverity,
  WorkflowInstanceStatus,
} from '@moffice/database';
import type {
  EssActivityRowDto,
  EssDashboardPayload,
  EssPendingRequestSummaryDto,
  EssProfileChangeFieldDto,
  EssProfileChangeRequestDto,
  EssProfileChangeStatusDto,
  EssProfilePayload,
  EssProposedContactDto,
  UserPreferenceDto,
  WorkflowInstanceDto,
} from '@moffice/types';
import {
  type ApiEnv,
  createEssProfileChangeRequestSchema,
  essDashboardQuerySchema,
  essExportSchema,
  reviewEssProfileChangeRequestSchema,
  updateUserPreferenceSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CacheService } from '../../platform/redis/cache.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { encryptSecretAesGcm } from '../../platform/security/crypto.util';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { ApprovalsDashboardService } from '../approvals/approvals-dashboard.service';
import { ApprovalEngineService } from '../approvals/approval-engine.service';
import type {
  ApprovalSubjectHandler,
  ApprovalWorkflowOutcomeContext,
} from '../approvals/interfaces/approval-subject-handler.interface';
import { AttendanceService } from '../attendance/attendance.service';
import { DocumentsDashboardService } from '../documents/documents-dashboard.service';
import { HrService } from '../hr/hr.service';
import { LeaveDashboardService } from '../leave/leave-dashboard.service';
import { LeaveService } from '../leave/leave.service';
import { MeetingsDashboardService } from '../meetings/meetings-dashboard.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import { TasksDashboardService } from '../tasks/tasks-dashboard.service';
import { VehiclesDashboardService } from '../vehicles/vehicles-dashboard.service';
import {
  buildEssModuleReadiness,
  filterAndPaginateEssActivity,
  maskSensitiveEssValue,
} from './ess-readiness.util';

const PROFILE_REQUEST_INCLUDE = {
  employee: {
    select: {
      employeeCode: true,
      fullNameLo: true,
      fullNameEn: true,
    },
  },
  department: { select: { code: true } },
  attachmentFile: { select: { originalName: true } },
  reviewedByUser: { select: { displayNameLo: true, displayNameEn: true } },
} satisfies Prisma.EssProfileChangeRequestInclude;

type ProfileRequestWithInclude = Prisma.EssProfileChangeRequestGetPayload<{
  include: typeof PROFILE_REQUEST_INCLUDE;
}>;

@Injectable()
export class EssService implements OnModuleInit {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(HrService) private readonly hrService: HrService,
    @Inject(LeaveService) private readonly leaveService: LeaveService,
    @Inject(LeaveDashboardService) private readonly leaveDashboard: LeaveDashboardService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(TasksDashboardService) private readonly tasksDashboard: TasksDashboardService,
    @Inject(DocumentsDashboardService)
    private readonly documentsDashboard: DocumentsDashboardService,
    @Inject(MeetingsDashboardService) private readonly meetingsDashboard: MeetingsDashboardService,
    @Inject(VehiclesDashboardService) private readonly vehiclesDashboard: VehiclesDashboardService,
    @Inject(ApprovalsDashboardService)
    private readonly approvalsDashboard: ApprovalsDashboardService,
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
  ) {}

  onModuleInit(): void {
    const handler: ApprovalSubjectHandler = {
      onOutcomeInTx: async (ctx) => this.handleApprovalOutcomeInTx(ctx),
    };
    this.approvalEngine.registerSubjectHandler('EssProfileChangeRequest', handler);
  }

  private async handleApprovalOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void> {
    const existing = await ctx.tx.essProfileChangeRequest.findUnique({
      where: { id: ctx.subjectId },
    });
    if (!existing) return;

    const now = new Date();
    if (ctx.status === 'APPROVED') {
      await this.hrService.applyApprovedEssProfileChangeInTx(ctx.tx, {
        employeeId: existing.employeeId,
        fieldType: existing.fieldType,
        proposedValueLo: existing.proposedValueLo,
        proposedValueEn: existing.proposedValueEn,
        proposedValueSecretEnc: existing.proposedValueSecretEnc,
        proposedContactJson: existing.proposedContactJson,
        actorUserId: ctx.actorUserId,
        actorRole: null,
        requestCode: existing.requestCode,
        reason: existing.reason,
        correlationId: ctx.correlationId,
      });
      await ctx.tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: {
          status: EssProfileChangeStatus.APPROVED,
          reviewNote: ctx.comment ?? existing.reviewNote,
          reviewedByUserId: ctx.actorUserId,
          reviewedAtUtc: now,
          appliedAtUtc: now,
        },
      });
    } else if (ctx.status === 'REJECTED') {
      await ctx.tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: {
          status: EssProfileChangeStatus.REJECTED,
          reviewNote: ctx.comment ?? existing.reviewNote,
          reviewedByUserId: ctx.actorUserId,
          reviewedAtUtc: now,
        },
      });
    } else if (ctx.status === 'RETURNED') {
      await ctx.tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: {
          status: EssProfileChangeStatus.RETURNED,
          reviewNote: ctx.comment ?? existing.reviewNote,
          reviewedByUserId: ctx.actorUserId,
          reviewedAtUtc: now,
        },
      });
    } else if (ctx.status === 'CANCELLED') {
      await ctx.tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: { status: EssProfileChangeStatus.CANCELLED },
      });
    }
  }

  private async assertStrictOwnIdentifier(
    auth: AuthContext,
    requestedEmployeeId: string | undefined | null,
    requestedUserId: string | undefined | null,
    correlationId: string,
    actionContext: string,
  ): Promise<void> {
    const empMismatch =
      Boolean(requestedEmployeeId) && (!auth.employeeId || requestedEmployeeId !== auth.employeeId);
    const userMismatch = Boolean(requestedUserId) && requestedUserId !== auth.userId;

    if (empMismatch || userMismatch) {
      await this.prisma.securityEvent
        .create({
          data: {
            userId: auth.userId,
            usernameAttempt: auth.username,
            eventType: 'RBAC_IDOR_ATTEMPT',
            severity: SecuritySeverity.HIGH,
            correlationId,
            detailsJson: {
              moduleCode: 'M12',
              actionContext,
              requestedEmployeeId: requestedEmployeeId ?? null,
              requestedUserId: requestedUserId ?? null,
              ownEmployeeId: auth.employeeId,
            },
          },
        })
        .catch(() => undefined);

      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Personal ESS endpoints cannot access another employee or user ID.',
      });
    }
  }

  private toProfileRequestDto(row: ProfileRequestWithInclude): EssProfileChangeRequestDto {
    return {
      id: row.id,
      requestCode: row.requestCode,
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      employeeNameLo: row.employee.fullNameLo,
      employeeNameEn: row.employee.fullNameEn,
      requesterUserId: row.requesterUserId,
      departmentId: row.departmentId,
      departmentCode: row.department.code,
      fieldType: row.fieldType as EssProfileChangeFieldDto,
      currentValueMasked: row.currentValueMasked,
      proposedValueLo: row.proposedValueLo,
      proposedValueEn: row.proposedValueEn,
      hasSecretProposedValue: Boolean(row.proposedValueSecretEnc),
      proposedContactJson: (row.proposedContactJson as EssProposedContactDto | null) ?? null,
      reason: row.reason,
      attachmentFileId: row.attachmentFileId,
      attachmentFileName: row.attachmentFile?.originalName ?? null,
      workflowInstanceId: row.workflowInstanceId,
      status: row.status as EssProfileChangeStatusDto,
      reviewNote: row.reviewNote,
      reviewedByNameLo: row.reviewedByUser?.displayNameLo ?? null,
      reviewedByNameEn: row.reviewedByUser?.displayNameEn ?? null,
      reviewedAtUtc: row.reviewedAtUtc ? row.reviewedAtUtc.toISOString() : null,
      appliedAtUtc: row.appliedAtUtc ? row.appliedAtUtc.toISOString() : null,
      createdAtUtc: row.createdAt.toISOString(),
      updatedAtUtc: row.updatedAt.toISOString(),
    };
  }

  private async nextRequestCode(tx: Prisma.TransactionClient, year: number): Promise<string> {
    const lockKey = `moffice:seq:EPR:${year}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const prefix = `EPR-${year}-`;
    const latest = await tx.essProfileChangeRequest.findFirst({
      where: { requestCode: { startsWith: prefix } },
      orderBy: { requestCode: 'desc' },
      select: { requestCode: true },
    });
    const lastSeq = latest ? Number(latest.requestCode.slice(prefix.length)) || 0 : 0;
    return `${prefix}${String(lastSeq + 1).padStart(5, '0')}`;
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    correlationId: string,
  ): Promise<EssDashboardPayload> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const query = essDashboardQuerySchema.parse(rawQuery);
    await this.assertStrictOwnIdentifier(
      auth,
      query.employeeId,
      query.userId,
      correlationId,
      'GET /ess/dashboard',
    );

    const todayStr = getTodayVientianeDateStr();
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const [yStr = '2026', mStr = '01'] = todayStr.split('-');
    const monthEndDt = new Date(Date.UTC(Number(yStr), Number(mStr), 0));
    const monthEndStr = `${monthEndDt.getUTCFullYear()}-${String(
      monthEndDt.getUTCMonth() + 1,
    ).padStart(2, '0')}-${String(monthEndDt.getUTCDate()).padStart(2, '0')}`;

    const startOfTodayUtc = new Date(`${todayStr}T00:00:00.000+07:00`);
    const cacheKey = `m12:dash:${auth.userId}:${todayStr}:${JSON.stringify(query)}`;

    return this.cacheService.getOrSetJson(cacheKey, 10, async () => {
      const [
        ownProfile,
        attSnapshot,
        tasksSummary,
        docsSummary,
        upcomingMeetings,
        ownVehicleBookings,
        approvalsSummary,
        notifs,
        profileChangeRows,
        myLeaveBalances,
        myLeaveDash,
      ] = await Promise.all([
        auth.employeeId
          ? this.hrService.getOwnEmployeeProfileForEss(auth).catch(() => null)
          : Promise.resolve(null),
        this.attendanceService.getOwnMonthlySnapshotForEss(
          auth,
          monthStartStr,
          monthEndStr,
          todayStr,
        ),
        this.tasksDashboard.getOwnTasksSummaryForEss(auth),
        this.documentsDashboard.getOwnDocumentsSummaryForEss(auth),
        this.meetingsDashboard.getOwnMeetingsForEss(auth, startOfTodayUtc),
        this.vehiclesDashboard.getOwnVehicleBookingsForEss(auth).catch(() => []),
        this.approvalsDashboard.getOwnApprovalsForEss(auth),
        this.notifications.listForUser(auth.userId, 20),
        this.prisma.essProfileChangeRequest.findMany({
          where: {
            deletedAt: null,
            OR: [
              { requesterUserId: auth.userId },
              ...(auth.employeeId ? [{ employeeId: auth.employeeId }] : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 30,
          include: PROFILE_REQUEST_INCLUDE,
        }),
        auth.employeeId
          ? this.leaveService.listBalances(auth, { employeeId: auth.employeeId }).catch(() => [])
          : Promise.resolve([]),
        auth.employeeId
          ? this.leaveDashboard
              .getDashboard(auth, { scopeView: 'MY', page: 1, pageSize: 10 })
              .then((res) => res.payload.requests.items)
              .catch(() => [])
          : Promise.resolve([]),
      ]);

      const profileChangeDtos = profileChangeRows.map((r) => this.toProfileRequestDto(r));

      const pendingItems: EssPendingRequestSummaryDto[] = [];
      for (const c of attSnapshot.pendingCorrections) {
        pendingItems.push({
          id: c.id,
          requestCode: c.attendanceDate,
          sourceModule: 'M03',
          requestCategory: 'ATTENDANCE_CORRECTION',
          titleLo: `ຂໍແກ້ໄຂເວລາ: ${c.correctionType} (${c.attendanceDate})`,
          titleEn: `Attendance Correction: ${c.correctionType} (${c.attendanceDate})`,
          status: c.status,
          submittedAtUtc: c.createdAtUtc,
          route: '/ess/attendance',
        });
      }
      for (const p of profileChangeDtos) {
        if (p.status === 'PENDING' || p.status === 'RETURNED') {
          pendingItems.push({
            id: p.id,
            requestCode: p.requestCode,
            sourceModule: 'M12',
            requestCategory: 'PROFILE_CHANGE',
            titleLo: `ຂໍແກ້ໄຂຂໍ້ມູນ: ${p.fieldType}`,
            titleEn: `Profile Correction: ${p.fieldType}`,
            status: p.status,
            submittedAtUtc: p.createdAtUtc,
            route: '/ess/profile',
          });
        }
      }
      for (const m of upcomingMeetings) {
        if (m.status === 'PENDING_APPROVAL') {
          pendingItems.push({
            id: m.id,
            requestCode: m.bookingCode,
            sourceModule: 'M10',
            requestCategory: 'ROOM_BOOKING',
            titleLo: m.titleLo,
            titleEn: m.titleEn,
            status: m.status,
            submittedAtUtc: m.createdAtUtc,
            route: `/meetings/${m.id}`,
          });
        }
      }
      for (const vb of ownVehicleBookings) {
        if (
          vb.status === 'PENDING_APPROVAL' ||
          vb.status === 'RETURNED' ||
          vb.status === 'APPROVED'
        ) {
          pendingItems.push({
            id: vb.id,
            requestCode: vb.requestCode,
            sourceModule: 'M09',
            requestCategory: 'VEHICLE_BOOKING',
            titleLo: `${vb.destinationLo} (${vb.departureDateLocal})`,
            titleEn: `${vb.destinationEn} (${vb.departureDateLocal})`,
            status: vb.status,
            submittedAtUtc: vb.createdAtUtc,
            route: '/ess/vehicles',
          });
        }
      }
      for (const wf of approvalsSummary.ownSubmittedItems) {
        if (
          (wf.status === 'PENDING' || wf.status === 'IN_REVIEW' || wf.status === 'RETURNED') &&
          wf.subjectType !== 'EssProfileChangeRequest' &&
          wf.subjectType !== 'AttendanceCorrection' &&
          wf.subjectType !== 'RoomBooking' &&
          wf.subjectType !== 'VehicleBookingRequest'
        ) {
          pendingItems.push({
            id: wf.id,
            requestCode: wf.instanceCode,
            sourceModule: wf.moduleCode,
            requestCategory: 'WORKFLOW',
            titleLo: wf.titleLo,
            titleEn: wf.titleEn,
            status: wf.status,
            submittedAtUtc: wf.submittedAtUtc,
            route: '/ess/approvals',
          });
        }
      }
      pendingItems.sort((a, b) => b.submittedAtUtc.localeCompare(a.submittedAtUtc));

      const filterWorkflowByType = (t: WorkflowInstanceDto['requestType']) =>
        approvalsSummary.ownSubmittedItems.filter((w) => w.requestType === t);

      // Unified personal ESS Activity Ledger for Table + Cross-Filter + Export
      const activityRows: EssActivityRowDto[] = [
        ...attSnapshot.dailyRows.map((d) => ({
          id: `att-${d.id}`,
          sourceModule: 'M03' as const,
          referenceCode: d.attendanceDate,
          category: 'ATTENDANCE',
          titleLo: `${d.status} · ${Math.round((d.workedMinutes / 60) * 10) / 10}h`,
          titleEn: `${d.status} · ${Math.round((d.workedMinutes / 60) * 10) / 10}h`,
          dateLocal: d.attendanceDate,
          status: d.status,
          route: '/ess/attendance',
        })),
        ...tasksSummary.tasks.map((tk) => ({
          id: `tsk-${tk.id}`,
          sourceModule: 'M06' as const,
          referenceCode: tk.taskCode,
          category: 'TASK',
          titleLo: tk.titleLo,
          titleEn: tk.titleEn,
          dateLocal: tk.dueDateLocal ?? tk.createdAtUtc.slice(0, 10),
          status: tk.statusCode,
          route: '/ess/tasks',
        })),
        ...upcomingMeetings.map((mt) => ({
          id: `mtg-${mt.id}`,
          sourceModule: 'M10' as const,
          referenceCode: mt.bookingCode,
          category: 'MEETING',
          titleLo: mt.titleLo,
          titleEn: mt.titleEn,
          dateLocal: mt.occurrenceDateLocal,
          status: mt.status,
          route: `/meetings/${mt.id}`,
        })),
        ...ownVehicleBookings.map((vb) => ({
          id: `veh-${vb.id}`,
          sourceModule: 'M09' as const,
          referenceCode: vb.requestCode,
          category: 'VEHICLE_BOOKING',
          titleLo: `${vb.destinationLo}${vb.plateNumber ? ` (${vb.plateNumber})` : ''}`,
          titleEn: `${vb.destinationEn}${vb.plateNumber ? ` (${vb.plateNumber})` : ''}`,
          dateLocal: vb.departureDateLocal,
          status: vb.status,
          route: '/ess/vehicles',
        })),
        ...docsSummary.items.map((doc) => ({
          id: `doc-${doc.id}`,
          sourceModule: 'M05' as const,
          referenceCode: doc.registryNumber,
          category: 'DOCUMENT',
          titleLo: doc.titleLo,
          titleEn: doc.titleEn,
          dateLocal: doc.documentDate,
          status: doc.status,
          route: '/ess/documents',
        })),
        ...profileChangeDtos.map((req) => ({
          id: `epr-${req.id}`,
          sourceModule: 'M12' as const,
          referenceCode: req.requestCode,
          category: 'PROFILE_CHANGE',
          titleLo: `${req.fieldType}: ${req.reason}`,
          titleEn: `${req.fieldType}: ${req.reason}`,
          dateLocal: req.createdAtUtc.slice(0, 10),
          status: req.status,
          route: '/ess/profile',
        })),
      ];

      const activityTable = filterAndPaginateEssActivity(activityRows, {
        from: query.from,
        to: query.to,
        sourceModule: query.sourceModule,
        q: query.q,
        sortBy: query.sortBy,
        sortDir: query.sortDir,
        page: query.page,
        pageSize: query.pageSize,
      });

      return {
        profileSummary: ownProfile
          ? {
              employeeId: ownProfile.id,
              employeeCode: ownProfile.employeeCode,
              fullNameLo: ownProfile.fullNameLo,
              fullNameEn: ownProfile.fullNameEn,
              workEmail: ownProfile.workEmail,
              workPhone: ownProfile.workPhone,
              departmentCode: ownProfile.departmentCode,
              departmentNameLo: ownProfile.departmentNameLo,
              departmentNameEn: ownProfile.departmentNameEn,
              positionTitleLo: ownProfile.positionTitleLo,
              positionTitleEn: ownProfile.positionTitleEn,
              managerNameLo: ownProfile.managerNameLo,
              managerNameEn: ownProfile.managerNameEn,
              employmentStatus: ownProfile.employmentStatus,
              hireDate: ownProfile.hireDate,
            }
          : null,
        todayAttendance: attSnapshot.todayAttendance,
        monthlyAttendance: attSnapshot.monthlyAttendance,
        kpis: {
          presentDaysMonth: attSnapshot.monthlyAttendance.presentDays,
          lateDaysMonth: attSnapshot.monthlyAttendance.lateDays,
          attendanceRatePct: attSnapshot.monthlyAttendance.attendanceRatePct,
          pendingRequestsCount: pendingItems.length,
          openTasksCount: tasksSummary.openCount,
          overdueTasksCount: tasksSummary.overdueCount,
          upcomingMeetingsCount: upcomingMeetings.length,
          unreadNotificationsCount: notifs.unreadCount,
        },
        leaveIntegration: {
          readiness: buildEssModuleReadiness('M04'),
          takenLeaveDaysInPeriod:
            myLeaveDash
              .filter((r) => r.status === 'APPROVED')
              .reduce((acc, r) => acc + r.totalDays, 0) || attSnapshot.recentLeaveDays.length,
          recentLeaveDays: attSnapshot.recentLeaveDays,
          workflowLeaveRequests: filterWorkflowByType('LEAVE_REQUEST'),
          balances: myLeaveBalances,
          recentRequests: myLeaveDash,
        },
        assetsIntegration: {
          readiness: buildEssModuleReadiness('M08'),
          workflowAssetRequests: filterWorkflowByType('ASSET_TRANSFER'),
        },
        vehiclesIntegration: {
          readiness: buildEssModuleReadiness('M09'),
          workflowVehicleRequests: filterWorkflowByType('VEHICLE_BOOKING'),
          activeBookings: ownVehicleBookings,
        },
        announcementsIntegration: {
          readiness: buildEssModuleReadiness('M11'),
          recentNotifications: notifs.items,
        },
        pendingRequests: {
          total: pendingItems.length,
          items: pendingItems,
        },
        assignedTasks: tasksSummary.tasks,
        upcomingMeetings,
        profileChangeRequests: profileChangeDtos,
        approvalsSummary: {
          authorized: approvalsSummary.authorized,
          pendingInboxCount: approvalsSummary.pendingInboxCount,
          submittedCount: approvalsSummary.submittedCount,
          items: approvalsSummary.authorized ? approvalsSummary.pendingInboxItems : [],
        },
        documentsSummary: docsSummary,
        activityTable,
      };
    });
  }

  async getProfile(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    correlationId: string,
  ): Promise<EssProfilePayload> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const reqEmpId =
      typeof rawQuery.employeeId === 'string' && rawQuery.employeeId.trim()
        ? rawQuery.employeeId.trim()
        : undefined;
    await this.assertStrictOwnIdentifier(
      auth,
      reqEmpId,
      undefined,
      correlationId,
      'GET /ess/profile',
    );

    const employee = await this.hrService.getOwnEmployeeProfileForEss(auth);
    const reviewGrant = auth.permissionMap.get('ess:profile:review');
    const canReviewRequests = Boolean(reviewGrant);

    const [changeRows, reviewQueueCount] = await Promise.all([
      this.prisma.essProfileChangeRequest.findMany({
        where: {
          deletedAt: null,
          employeeId: employee.id,
        },
        orderBy: { createdAt: 'desc' },
        include: PROFILE_REQUEST_INCLUDE,
      }),
      canReviewRequests
        ? this.prisma.essProfileChangeRequest.count({
            where: {
              deletedAt: null,
              status: { in: [EssProfileChangeStatus.PENDING, EssProfileChangeStatus.RETURNED] },
              requesterUserId: { not: auth.userId },
              ...(reviewGrant?.dataScope === 'DEPARTMENT'
                ? { departmentId: { in: reviewGrant.departmentScopeIds } }
                : {}),
            },
          })
        : Promise.resolve(0),
    ]);

    return {
      employee,
      changeRequests: changeRows.map((r) => this.toProfileRequestDto(r)),
      reviewQueueCount,
      canReviewRequests,
    };
  }

  async listProfileRequests(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    correlationId: string,
  ): Promise<EssProfileChangeRequestDto[]> {
    const scopeView = rawQuery.scopeView === 'REVIEW' ? 'REVIEW' : 'OWN';
    if (scopeView === 'REVIEW') {
      const reviewGrant = this.scopeAuth.getGrant(auth, 'ess:profile:review');
      const rows = await this.prisma.essProfileChangeRequest.findMany({
        where: {
          deletedAt: null,
          ...(reviewGrant.dataScope === 'DEPARTMENT'
            ? { departmentId: { in: reviewGrant.departmentScopeIds } }
            : {}),
        },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: 100,
        include: PROFILE_REQUEST_INCLUDE,
      });
      return rows.map((r) => this.toProfileRequestDto(r));
    }

    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const reqEmpId =
      typeof rawQuery.employeeId === 'string' && rawQuery.employeeId.trim()
        ? rawQuery.employeeId.trim()
        : undefined;
    await this.assertStrictOwnIdentifier(
      auth,
      reqEmpId,
      undefined,
      correlationId,
      'GET /ess/profile-requests',
    );

    const rows = await this.prisma.essProfileChangeRequest.findMany({
      where: {
        deletedAt: null,
        OR: [
          { requesterUserId: auth.userId },
          ...(auth.employeeId ? [{ employeeId: auth.employeeId }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: PROFILE_REQUEST_INCLUDE,
    });
    return rows.map((r) => this.toProfileRequestDto(r));
  }

  async createProfileRequest(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EssProfileChangeRequestDto> {
    this.scopeAuth.getGrant(auth, 'ess:profile:request');
    const dto = createEssProfileChangeRequestSchema.parse(rawBody);
    await this.assertStrictOwnIdentifier(
      auth,
      dto.employeeId,
      undefined,
      correlationId,
      'POST /ess/profile-requests',
    );

    const ownEmployee = await this.hrService.getOwnEmployeeProfileForEss(auth);

    if (dto.attachmentFileId) {
      const f = await this.prisma.fileObject.findFirst({
        where: { id: dto.attachmentFileId, status: 'ACTIVE' },
      });
      if (!f) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'Attachment file must be confirmed ACTIVE in private storage.',
        });
      }
    }

    let currentValueMasked: string | null = null;
    if (dto.fieldType === 'PERSONAL_PHONE') currentValueMasked = ownEmployee.personalPhone;
    else if (dto.fieldType === 'WORK_PHONE') currentValueMasked = ownEmployee.workPhone;
    else if (dto.fieldType === 'ADDRESS_LO') currentValueMasked = ownEmployee.addressLo;
    else if (dto.fieldType === 'ADDRESS_EN') currentValueMasked = ownEmployee.addressEn;
    else if (dto.fieldType === 'DATE_OF_BIRTH') currentValueMasked = ownEmployee.dateOfBirth;
    else if (dto.fieldType === 'NATIONAL_ID') {
      currentValueMasked = maskSensitiveEssValue(ownEmployee.nationalId);
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    let proposedValueLo = dto.proposedValueLo?.trim() || null;
    let proposedValueEn = dto.proposedValueEn?.trim() || null;
    let proposedValueSecretEnc: string | null = null;

    if (dto.fieldType === 'NATIONAL_ID') {
      const plainSecret = (proposedValueEn ?? proposedValueLo ?? '').trim();
      if (!plainSecret) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_FAILED',
          message: 'National ID value is required.',
        });
      }
      proposedValueSecretEnc = encryptSecretAesGcm(plainSecret, masterKey);
      const masked = maskSensitiveEssValue(plainSecret);
      proposedValueLo = masked;
      proposedValueEn = masked;
    }

    const createdResult = await this.prisma.$transaction(async (tx) => {
      const year = new Date().getUTCFullYear();
      const requestCode = await this.nextRequestCode(tx, year);

      const created = await tx.essProfileChangeRequest.create({
        data: {
          requestCode,
          employeeId: ownEmployee.id,
          requesterUserId: auth.userId,
          departmentId: ownEmployee.departmentId,
          fieldType: dto.fieldType as EssProfileChangeField,
          currentValueMasked,
          proposedValueLo,
          proposedValueEn,
          proposedValueSecretEnc,
          proposedContactJson: dto.proposedContact
            ? (dto.proposedContact as unknown as Prisma.InputJsonValue)
            : undefined,
          reason: dto.reason,
          attachmentFileId: dto.attachmentFileId ?? null,
          status: EssProfileChangeStatus.PENDING,
        },
      });

      const wf = await this.approvalEngine.startWorkflowInTx(tx, {
        requestType: ApprovalRequestType.INTERNAL_REQUEST,
        definitionCode: 'WF_ESS_PROFILE_CHANGE_DEFAULT',
        subjectType: 'EssProfileChangeRequest',
        subjectId: created.id,
        subjectCode: created.requestCode,
        titleLo: `ຂໍແກ້ໄຂຂໍ້ມູນສ່ວນຕົວ ${created.requestCode}: ${dto.fieldType}`,
        titleEn: `ESS Profile Correction ${created.requestCode}: ${dto.fieldType}`,
        summaryLo: dto.reason,
        summaryEn: dto.reason,
        departmentId: ownEmployee.departmentId,
        requesterUserId: auth.userId,
        requesterEmployeeId: ownEmployee.id,
        attachmentFileIds: dto.attachmentFileId ? [dto.attachmentFileId] : [],
        correlationId,
      });

      const updated = await tx.essProfileChangeRequest.update({
        where: { id: created.id },
        data: { workflowInstanceId: wf.instance.id },
        include: PROFILE_REQUEST_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M12',
          action: 'ESS_PROFILE_REQUEST_CREATED',
          entityType: 'EssProfileChangeRequest',
          entityId: updated.id,
          correlationId,
          metadataJson: {
            requestCode: updated.requestCode,
            fieldType: updated.fieldType,
            workflowInstanceId: wf.instance.id,
          },
        },
      });

      return { request: updated, notifyUserIds: wf.notifyUserIds };
    });

    for (const uid of Array.from(new Set(createdResult.notifyUserIds))) {
      await this.notifications
        .createForUser({
          userId: uid,
          moduleCode: 'M12',
          titleLo: `ຄຳຂໍແກ້ໄຂຂໍ້ມູນໃໝ່ ${createdResult.request.requestCode}`,
          titleEn: `New ESS Profile Change Request ${createdResult.request.requestCode}`,
          messageLo: `${ownEmployee.fullNameLo} (${dto.fieldType})`,
          messageEn: `${ownEmployee.fullNameEn} (${dto.fieldType})`,
          linkRoute: '/ess/profile',
        })
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M12',
      event: 'ess.profile_request.created',
      departmentId: ownEmployee.departmentId,
    });
    return this.toProfileRequestDto(createdResult.request);
  }

  async cancelProfileRequest(
    auth: AuthContext,
    requestId: string,
    correlationId: string,
  ): Promise<EssProfileChangeRequestDto> {
    this.scopeAuth.getGrant(auth, 'ess:profile:request');
    const existing = await this.prisma.essProfileChangeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: PROFILE_REQUEST_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Profile correction request not found.',
      });
    }

    if (
      existing.requesterUserId !== auth.userId &&
      (!auth.employeeId || existing.employeeId !== auth.employeeId)
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Only the requester may cancel their own profile correction request.',
      });
    }

    if (
      existing.status !== EssProfileChangeStatus.PENDING &&
      existing.status !== EssProfileChangeStatus.RETURNED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE',
        message: 'Only PENDING or RETURNED requests may be cancelled.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: { status: EssProfileChangeStatus.CANCELLED },
        include: PROFILE_REQUEST_INCLUDE,
      });
      if (existing.workflowInstanceId) {
        await tx.workflowInstance.updateMany({
          where: {
            id: existing.workflowInstanceId,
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
          moduleCode: 'M12',
          action: 'ESS_PROFILE_REQUEST_CANCELLED',
          entityType: 'EssProfileChangeRequest',
          entityId: res.id,
          correlationId,
        },
      });
      return res;
    });

    return this.toProfileRequestDto(updated);
  }

  async reviewProfileRequest(
    auth: AuthContext,
    requestId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EssProfileChangeRequestDto> {
    const reviewGrant = this.scopeAuth.getGrant(auth, 'ess:profile:review');
    const dto = reviewEssProfileChangeRequestSchema.parse(rawBody);

    const existing = await this.prisma.essProfileChangeRequest.findFirst({
      where: { id: requestId, deletedAt: null },
      include: PROFILE_REQUEST_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Profile correction request not found.',
      });
    }

    if (
      reviewGrant.dataScope === 'DEPARTMENT' &&
      !reviewGrant.departmentScopeIds.includes(existing.departmentId)
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Cannot review profile correction requests outside assigned department scope.',
      });
    }

    if (
      existing.requesterUserId === auth.userId ||
      (auth.employeeId && existing.employeeId === auth.employeeId)
    ) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        messageKey: 'errors.approvals.selfApprovalDenied',
        message: 'Employees cannot approve or review their own profile correction request.',
      });
    }

    if (
      existing.status !== EssProfileChangeStatus.PENDING &&
      existing.status !== EssProfileChangeStatus.RETURNED
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATE',
        message: 'This profile correction request has already been finalized.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      let appliedAtUtc: Date | null = null;
      if (dto.decision === 'APPROVED') {
        await this.hrService.applyApprovedEssProfileChangeInTx(tx, {
          employeeId: existing.employeeId,
          fieldType: existing.fieldType,
          proposedValueLo: existing.proposedValueLo,
          proposedValueEn: existing.proposedValueEn,
          proposedValueSecretEnc: existing.proposedValueSecretEnc,
          proposedContactJson: existing.proposedContactJson,
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          requestCode: existing.requestCode,
          reason: existing.reason,
          correlationId,
        });
        appliedAtUtc = now;
      }

      const nextStatus = dto.decision as EssProfileChangeStatus;
      const saved = await tx.essProfileChangeRequest.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          reviewNote: dto.reviewNote,
          reviewedByUserId: auth.userId,
          reviewedAtUtc: now,
          ...(appliedAtUtc ? { appliedAtUtc } : {}),
        },
        include: PROFILE_REQUEST_INCLUDE,
      });

      if (existing.workflowInstanceId) {
        const wfStatus =
          dto.decision === 'APPROVED'
            ? WorkflowInstanceStatus.APPROVED
            : dto.decision === 'REJECTED'
              ? WorkflowInstanceStatus.REJECTED
              : WorkflowInstanceStatus.RETURNED;
        await tx.workflowInstance.updateMany({
          where: { id: existing.workflowInstanceId },
          data: {
            status: wfStatus,
            ...(dto.decision !== 'RETURNED'
              ? { completedAtUtc: now, completedByUserId: auth.userId }
              : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M12',
          action: `ESS_PROFILE_REQUEST_${dto.decision}`,
          entityType: 'EssProfileChangeRequest',
          entityId: saved.id,
          correlationId,
          metadataJson: {
            requestCode: saved.requestCode,
            decision: dto.decision,
            reviewNote: dto.reviewNote,
          },
        },
      });
      return saved;
    });

    await this.notifications
      .createForUser({
        userId: existing.requesterUserId,
        moduleCode: 'M12',
        titleLo: `ຜົນຄຳຂໍແກ້ໄຂຂໍ້ມູນ ${existing.requestCode}: ${dto.decision}`,
        titleEn: `Profile Correction ${existing.requestCode}: ${dto.decision}`,
        messageLo: dto.reviewNote,
        messageEn: dto.reviewNote,
        linkRoute: '/ess/profile',
      })
      .catch(() => undefined);

    this.sseService.emit({
      module: 'M12',
      event: 'ess.profile_request.reviewed',
      departmentId: existing.departmentId,
    });
    return this.toProfileRequestDto(updated);
  }

  async getOwnApprovals(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    correlationId: string,
  ) {
    this.scopeAuth.getGrant(auth, 'approvals:workflow:view');
    const reqEmpId =
      typeof rawQuery.employeeId === 'string' && rawQuery.employeeId.trim()
        ? rawQuery.employeeId.trim()
        : undefined;
    await this.assertStrictOwnIdentifier(
      auth,
      reqEmpId,
      undefined,
      correlationId,
      'GET /ess/approvals',
    );
    return this.approvalsDashboard.getOwnApprovalsForEss(auth);
  }

  async getUserPreferences(auth: AuthContext): Promise<UserPreferenceDto> {
    const rec = await this.prisma.userPreference.findUnique({
      where: { userId: auth.userId },
    });
    if (!rec) {
      return {
        userId: auth.userId,
        preferredLocale: 'lo',
        preferredTheme: 'light',
        defaultEssTab: null,
        emailNotifications: true,
        inAppNotifications: true,
        updatedAtUtc: null,
      };
    }
    return {
      userId: rec.userId,
      preferredLocale: rec.preferredLocale,
      preferredTheme: rec.preferredTheme === 'dark' ? 'dark' : 'light',
      defaultEssTab: rec.defaultEssTab,
      emailNotifications: rec.emailNotifications,
      inAppNotifications: rec.inAppNotifications,
      updatedAtUtc: rec.updatedAt.toISOString(),
    };
  }

  async updateUserPreferences(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<UserPreferenceDto> {
    const dto = updateUserPreferenceSchema.parse(rawBody);
    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.userPreference.findUnique({ where: { userId: auth.userId } });
      const pref = await tx.userPreference.upsert({
        where: { userId: auth.userId },
        update: {
          ...(dto.preferredLocale ? { preferredLocale: dto.preferredLocale as Locale } : {}),
          ...(dto.preferredTheme ? { preferredTheme: dto.preferredTheme } : {}),
          ...(dto.defaultEssTab !== undefined ? { defaultEssTab: dto.defaultEssTab } : {}),
          ...(dto.emailNotifications !== undefined
            ? { emailNotifications: dto.emailNotifications }
            : {}),
          ...(dto.inAppNotifications !== undefined
            ? { inAppNotifications: dto.inAppNotifications }
            : {}),
        },
        create: {
          userId: auth.userId,
          preferredLocale: (dto.preferredLocale ?? existing?.preferredLocale ?? 'lo') as Locale,
          preferredTheme: dto.preferredTheme ?? existing?.preferredTheme ?? 'light',
          defaultEssTab: dto.defaultEssTab ?? existing?.defaultEssTab ?? null,
          emailNotifications: dto.emailNotifications ?? true,
          inAppNotifications: dto.inAppNotifications ?? true,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M12',
          action: 'USER_PREFERENCES_UPDATED',
          entityType: 'UserPreference',
          entityId: pref.id,
          correlationId,
        },
      });
      return pref;
    });

    return {
      userId: saved.userId,
      preferredLocale: saved.preferredLocale,
      preferredTheme: saved.preferredTheme === 'dark' ? 'dark' : 'light',
      defaultEssTab: saved.defaultEssTab,
      emailNotifications: saved.emailNotifications,
      inAppNotifications: saved.inAppNotifications,
      updatedAtUtc: saved.updatedAt.toISOString(),
    };
  }

  async exportPersonalStatement(auth: AuthContext, rawBody: unknown, correlationId: string) {
    this.scopeAuth.getGrant(auth, 'ess:report:export');
    const dto = essExportSchema.parse(rawBody);
    await this.assertStrictOwnIdentifier(
      auth,
      dto.employeeId,
      undefined,
      correlationId,
      'POST /ess/export',
    );

    const dash = await this.getDashboard(
      auth,
      {
        from: dto.from,
        to: dto.to,
        sourceModule: dto.sourceModule,
        q: dto.q,
        page: 1,
        pageSize: 100,
      },
      correlationId,
    );

    const columns: Array<ExportColumnDef<EssActivityRowDto>> = [
      { headerLo: 'ວັນທີ (ICT)', headerEn: 'Date (ICT)', value: (r) => r.dateLocal, width: 14 },
      { headerLo: 'ໂມດູນ', headerEn: 'Module', value: (r) => r.sourceModule, width: 10 },
      { headerLo: 'ລະຫັດອ້າງອີງ', headerEn: 'Ref Code', value: (r) => r.referenceCode, width: 20 },
      {
        headerLo: 'ລາຍການ',
        headerEn: 'Item',
        value: (r) => (dto.locale === 'lo' ? r.titleLo : r.titleEn),
        width: 34,
      },
      { headerLo: 'ສະຖານະ', headerEn: 'Status', value: (r) => r.status, width: 18 },
    ];

    return this.exportService.generateExport<EssActivityRowDto>({
      auth,
      moduleCode: 'M12',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານບໍລິການຕົນເອງສ່ວນຕົວ M-Office (M12 ESS)',
      titleEn: 'M-Office Personal Employee Self-Service Statement (M12)',
      filters: {
        from: dto.from ?? null,
        to: dto.to ?? null,
        sourceModule: dto.sourceModule ?? null,
        appliedScope: 'OWN',
      },
      rows: dash.activityTable.items,
      columns,
      correlationId,
    });
  }
}

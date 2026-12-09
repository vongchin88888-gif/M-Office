import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  FileObjectStatus,
  Locale as DbLocale,
  Prisma,
  ReportFormat,
  ReportJobStatus,
  ReportScheduleFrequency,
  SecuritySeverity,
} from '@moffice/database';
import type {
  DataScope,
  Locale,
  ReportFormatDto,
  ReportJobRowDto,
  ReportJobStatusDto,
  ReportPreviewPayload,
  ReportScheduleDto,
  ReportScheduleFrequencyDto,
  ReportsDashboardPayload,
} from '@moffice/types';
import {
  createReportScheduleSchema,
  reportRunSchema,
  reportsDashboardQuerySchema,
  updateReportScheduleSchema,
} from '@moffice/validation';
import type { Queue } from 'bullmq';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { CacheService } from '../../platform/redis/cache.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import { buildFilterScopeText, computeNextRunUtc } from './report-catalog.util';
import { ReportsDataService } from './reports-data.service';

export const REPORTS_QUEUE_NAME = 'moffice-reports';

const JOB_INCLUDE = {
  template: {
    select: { code: true, moduleCode: true, nameLo: true, nameEn: true },
  },
  requestedByUser: {
    select: {
      id: true,
      displayNameLo: true,
      displayNameEn: true,
      employee: { select: { departmentId: true } },
    },
  },
  fileObject: {
    select: { id: true, originalName: true, objectKey: true, mimeType: true },
  },
} satisfies Prisma.ReportExportJobInclude;

const SCHEDULE_INCLUDE = {
  template: {
    select: { code: true, nameLo: true, nameEn: true },
  },
  ownerUser: {
    select: { id: true, displayNameLo: true, displayNameEn: true },
  },
  departmentScope: {
    select: { id: true, code: true },
  },
} satisfies Prisma.ReportScheduleInclude;

type JobWithInclude = Prisma.ReportExportJobGetPayload<{ include: typeof JOB_INCLUDE }>;
type ScheduleWithInclude = Prisma.ReportScheduleGetPayload<{ include: typeof SCHEDULE_INCLUDE }>;

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ReportsDataService) private readonly reportsData: ReportsDataService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(CacheService) private readonly cacheService: CacheService,
    @Optional() @InjectQueue(REPORTS_QUEUE_NAME) private readonly reportsQueue?: Queue,
  ) {}

  private toJobDto(auth: AuthContext, job: JobWithInclude): ReportJobRowDto {
    const canDownload = Boolean(
      job.status === ReportJobStatus.COMPLETED &&
      job.fileObjectId &&
      this.canViewJobRecord(auth, job),
    );
    return {
      id: job.id,
      jobCode: job.jobCode,
      templateId: job.templateId,
      templateCode: job.template.code,
      templateNameLo: job.template.nameLo,
      templateNameEn: job.template.nameEn,
      moduleCode: job.template.moduleCode as ReportJobRowDto['moduleCode'],
      scheduleId: job.scheduleId,
      requestedByUserId: job.requestedByUserId,
      requestedByNameLo: job.requestedByUser.displayNameLo,
      requestedByNameEn: job.requestedByUser.displayNameEn,
      format: job.format as ReportFormatDto,
      locale: job.locale as Locale,
      isBackground: job.isBackground,
      status: job.status as ReportJobStatusDto,
      totalRows: job.totalRows,
      fileObjectId: job.fileObjectId,
      fileName: job.fileObject?.originalName ?? null,
      errorMessage: job.errorMessage,
      startedAtUtc: job.startedAtUtc ? job.startedAtUtc.toISOString() : null,
      completedAtUtc: job.completedAtUtc ? job.completedAtUtc.toISOString() : null,
      createdAtUtc: job.createdAt.toISOString(),
      canDownload,
    };
  }

  private toScheduleDto(s: ScheduleWithInclude): ReportScheduleDto {
    return {
      id: s.id,
      scheduleCode: s.scheduleCode,
      templateId: s.templateId,
      templateCode: s.template.code,
      templateNameLo: s.template.nameLo,
      templateNameEn: s.template.nameEn,
      ownerUserId: s.ownerUserId,
      ownerNameLo: s.ownerUser.displayNameLo,
      ownerNameEn: s.ownerUser.displayNameEn,
      departmentScopeId: s.departmentScopeId,
      departmentCode: s.departmentScope?.code ?? null,
      titleLo: s.titleLo,
      titleEn: s.titleEn,
      frequency: s.frequency as ReportScheduleFrequencyDto,
      dayOfWeek: s.dayOfWeek,
      dayOfMonth: s.dayOfMonth,
      timeLocal: s.timeLocal,
      format: s.format as ReportFormatDto,
      locale: s.locale as Locale,
      groupBy: s.groupBy,
      sortBy: s.sortBy,
      sortDir: s.sortDir === 'asc' ? 'asc' : s.sortDir === 'desc' ? 'desc' : null,
      recipientUserIds: (s.recipientUserIdsJson as unknown as string[]) ?? [],
      isActive: s.isActive,
      lastRunAtUtc: s.lastRunAtUtc ? s.lastRunAtUtc.toISOString() : null,
      nextRunAtUtc: s.nextRunAtUtc ? s.nextRunAtUtc.toISOString() : null,
      createdAtUtc: s.createdAt.toISOString(),
    };
  }

  private canViewJobRecord(auth: AuthContext, job: JobWithInclude): boolean {
    if (this.reportsData.isSuperAdmin(auth)) return true;
    if (job.requestedByUserId === auth.userId) return true;
    const grant = auth.permissionMap.get('reports:analytics:view');
    if (!grant) return false;
    if (grant.dataScope === 'GLOBAL') return true;
    if (grant.dataScope === 'DEPARTMENT') {
      const ownerDeptId = job.requestedByUser.employee?.departmentId;
      return Boolean(ownerDeptId && grant.departmentScopeIds.includes(ownerDeptId));
    }
    return false;
  }

  private async allocateScheduleCode(tx: Prisma.TransactionClient): Promise<string> {
    const year = new Date().getUTCFullYear();
    const lockKey = `moffice:seq:RPTS:${year}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const fullPrefix = `RPTS-${year}-`;
    const latest = await tx.reportSchedule.findFirst({
      where: { scheduleCode: { startsWith: fullPrefix } },
      orderBy: { scheduleCode: 'desc' },
      select: { scheduleCode: true },
    });
    const seq = latest ? Number(latest.scheduleCode.slice(fullPrefix.length)) || 0 : 0;
    return `${fullPrefix}${String(seq + 1).padStart(4, '0')}`;
  }

  private async createAllocatedJob(params: {
    templateId: string;
    scheduleId?: string;
    requestedByUserId: string;
    format: ReportFormat;
    locale: DbLocale;
    isBackground: boolean;
    filtersJson: Prisma.InputJsonValue;
    selectedColumnsJson?: Prisma.InputJsonValue;
    groupBy?: string | null;
    sortBy?: string | null;
    sortDir?: string | null;
    status: ReportJobStatus;
    startedAtUtc?: Date | null;
  }): Promise<JobWithInclude> {
    const year = new Date().getUTCFullYear();
    const lockKey = `moffice:seq:RPTJ:${year}`;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const fullPrefix = `RPTJ-${year}-`;
      const latest = await tx.reportExportJob.findFirst({
        where: { jobCode: { startsWith: fullPrefix } },
        orderBy: { jobCode: 'desc' },
        select: { jobCode: true },
      });
      const seq = latest ? Number(latest.jobCode.slice(fullPrefix.length)) || 0 : 0;
      const jobCode = `${fullPrefix}${String(seq + 1).padStart(5, '0')}`;
      return tx.reportExportJob.create({
        data: {
          jobCode,
          templateId: params.templateId,
          scheduleId: params.scheduleId ?? null,
          requestedByUserId: params.requestedByUserId,
          format: params.format,
          locale: params.locale,
          isBackground: params.isBackground,
          filtersJson: params.filtersJson,
          ...(params.selectedColumnsJson !== undefined
            ? { selectedColumnsJson: params.selectedColumnsJson }
            : {}),
          groupBy: params.groupBy ?? null,
          sortBy: params.sortBy ?? null,
          sortDir: params.sortDir ?? null,
          status: params.status,
          totalRows: 0,
          startedAtUtc: params.startedAtUtc ?? null,
        },
        include: JOB_INCLUDE,
      });
    });
  }

  private buildJobScopeWhere(auth: AuthContext): {
    appliedScope: DataScope;
    where: Prisma.ReportExportJobWhereInput;
  } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'reports:analytics:view',
      undefined,
    );
    if (appliedScope === 'GLOBAL') {
      return { appliedScope, where: {} };
    }
    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        where: {
          OR: [
            { requestedByUserId: auth.userId },
            ...(allowedDepartmentIds && allowedDepartmentIds.length > 0
              ? [{ requestedByUser: { employee: { departmentId: { in: allowedDepartmentIds } } } }]
              : []),
          ],
        },
      };
    }
    return { appliedScope, where: { requestedByUserId: auth.userId } };
  }

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ appliedScope: DataScope; payload: ReportsDashboardPayload }> {
    const query = reportsDashboardQuerySchema.parse(rawQuery);
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'reports:analytics:view',
      undefined,
    );
    const { where: jobScopeWhere } = this.buildJobScopeWhere(auth);
    const cacheKey = `m13:dash:${auth.userId}:${JSON.stringify(query)}`;
    return this.cacheService.getOrSetJson(cacheKey, 15, async () => {
      const jobAnd: Prisma.ReportExportJobWhereInput[] = [jobScopeWhere];
      if (query.jobStatus) jobAnd.push({ status: query.jobStatus as ReportJobStatus });
      if (query.templateCode) jobAnd.push({ template: { code: query.templateCode } });
      if (query.q) {
        jobAnd.push({
          OR: [
            { jobCode: { contains: query.q, mode: 'insensitive' } },
            { template: { nameLo: { contains: query.q, mode: 'insensitive' } } },
            { template: { nameEn: { contains: query.q, mode: 'insensitive' } } },
          ],
        });
      }

      const schedWhere: Prisma.ReportScheduleWhereInput = {
        deletedAt: null,
        ...(appliedScope === 'GLOBAL'
          ? {}
          : appliedScope === 'DEPARTMENT'
            ? {
                OR: [
                  { ownerUserId: auth.userId },
                  ...(allowedDepartmentIds && allowedDepartmentIds.length > 0
                    ? [{ departmentScopeId: { in: allowedDepartmentIds } }]
                    : []),
                ],
              }
            : { ownerUserId: auth.userId }),
      };

      const [
        templatesRaw,
        allScopedJobs,
        pagedJobsRaw,
        pagedTotal,
        schedulesRaw,
        departments,
        candidateUsersRaw,
      ] = await Promise.all([
        this.prisma.reportTemplate.findMany({
          where: { isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        }),
        this.prisma.reportExportJob.findMany({
          where: jobScopeWhere,
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: JOB_INCLUDE,
        }),
        this.prisma.reportExportJob.findMany({
          where: { AND: jobAnd },
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: JOB_INCLUDE,
        }),
        this.prisma.reportExportJob.count({ where: { AND: jobAnd } }),
        this.prisma.reportSchedule.findMany({
          where: schedWhere,
          orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
          take: 50,
          include: SCHEDULE_INCLUDE,
        }),
        this.prisma.department.findMany({
          where: {
            deletedAt: null,
            isActive: true,
            ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
          },
          orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
          select: {
            id: true,
            code: true,
            nameLo: true,
            nameEn: true,
            sortOrder: true,
            isPlaceholder: true,
            isActive: true,
          },
        }),
        this.prisma.user.findMany({
          where: {
            deletedAt: null,
            isActive: true,
            isLocked: false,
            ...(allowedDepartmentIds
              ? { employee: { departmentId: { in: allowedDepartmentIds } } }
              : {}),
          },
          orderBy: { username: 'asc' },
          take: 120,
          select: {
            id: true,
            username: true,
            displayNameLo: true,
            displayNameEn: true,
            employee: {
              select: {
                departmentId: true,
                department: { select: { code: true } },
              },
            },
          },
        }),
      ]);

      const templates = templatesRaw.map((t) => this.reportsData.toTemplateDto(auth, t));
      const authorizedTemplates = templates.filter((t) => t.authorized);

      const mappedAllJobs = allScopedJobs.map((j) => this.toJobDto(auth, j));
      const pendingJobs = mappedAllJobs.filter(
        (j) => j.status === 'PENDING' || j.status === 'PROCESSING',
      );
      const failedJobs = mappedAllJobs.filter((j) => j.status === 'FAILED');
      const completedJobs = mappedAllJobs.filter((j) => j.status === 'COMPLETED');

      const xlsxCount = mappedAllJobs.filter((j) => j.format === 'XLSX').length;
      const pdfCount = mappedAllJobs.filter((j) => j.format === 'PDF').length;

      const frequentlyUsedTemplates = [...authorizedTemplates]
        .sort((a, b) => b.runCount - a.runCount || a.code.localeCompare(b.code))
        .slice(0, 6)
        .map((t) => ({
          code: t.code,
          nameLo: t.nameLo,
          nameEn: t.nameEn,
          moduleCode: t.moduleCode,
          runCount: t.runCount,
        }));

      return {
        appliedScope,
        payload: {
          appliedScope,
          canExport: this.reportsData.hasPerm(auth, 'reports:analytics:export'),
          canSchedule: this.reportsData.hasPerm(auth, 'reports:analytics:schedule'),
          kpis: {
            availableReportsCount: authorizedTemplates.length,
            recentHistoryCount: mappedAllJobs.length,
            pendingJobsCount: pendingJobs.length,
            failedExportsCount: failedJobs.length,
            totalGeneratedCount: completedJobs.length,
          },
          templates,
          frequentlyUsedTemplates,
          formatBreakdown: [
            { format: 'XLSX', count: xlsxCount },
            { format: 'PDF', count: pdfCount },
          ],
          recentJobs: mappedAllJobs.slice(0, 10),
          pendingJobs: pendingJobs.slice(0, 10),
          failedJobs: failedJobs.slice(0, 10),
          jobsTable: {
            items: pagedJobsRaw.map((j) => this.toJobDto(auth, j)),
            total: pagedTotal,
            page: query.page,
            pageSize: query.pageSize,
          },
          schedules: schedulesRaw.map((s) => this.toScheduleDto(s)),
          departments,
          recipientCandidates: candidateUsersRaw.map((u) => ({
            userId: u.id,
            username: u.username,
            displayNameLo: u.displayNameLo,
            displayNameEn: u.displayNameEn,
            departmentId: u.employee?.departmentId ?? null,
            departmentCode: u.employee?.department.code ?? null,
          })),
        },
      };
    });
  }

  async previewReport(
    auth: AuthContext,
    rawBody: unknown,
    locale: Locale,
    correlationId: string,
  ): Promise<ReportPreviewPayload> {
    const { preview } = await this.reportsData.executeReport({
      auth,
      rawParams: rawBody,
      m13Action: 'view',
      locale,
      correlationId,
      fullRows: false,
    });
    return preview;
  }

  private async renderAndStoreArtifact(params: {
    auth: AuthContext;
    preview: ReportPreviewPayload;
    allFilteredRows: Array<Record<string, string | number | boolean | null>>;
    format: ReportFormatDto;
    locale: Locale;
    correlationId: string;
    jobCode: string;
  }): Promise<{
    buffer: Buffer;
    mimeType: string;
    fileName: string;
    fileObjectId: string;
    exportLogId: string;
  }> {
    const exportColumns: Array<ExportColumnDef<Record<string, string | number | boolean | null>>> =
      params.preview.columns.map((c) => ({
        headerLo: c.labelLo,
        headerEn: c.labelEn,
        width: c.type === 'number' ? 16 : 24,
        value: (row) => row[c.id],
      }));

    const filterScopeText = buildFilterScopeText({
      locale: params.locale,
      appliedScope: params.preview.appliedScope,
      departmentCode: params.preview.filters.departmentCode,
      from: params.preview.filters.from,
      to: params.preview.filters.to,
      groupBy: params.preview.filters.groupBy,
      q: params.preview.filters.q,
    });

    const generated = await this.exportService.generateExport({
      auth: params.auth,
      moduleCode: 'M13',
      format: params.format === 'PDF' ? 'pdf' : 'xlsx',
      locale: params.locale,
      titleLo: params.preview.template.nameLo,
      titleEn: params.preview.template.nameEn,
      filters: {
        templateCode: params.preview.template.code,
        ...params.preview.filters,
        appliedScope: params.preview.appliedScope,
        jobCode: params.jobCode,
      },
      rows: params.allFilteredRows,
      columns: exportColumns,
      correlationId: params.correlationId,
      filterScopeText,
      pdfMaxColumns: 8,
    });

    const objectKey = this.storage.buildSafeObjectKey('M13', generated.fileName);
    const sha256 = await this.storage.writeBufferObject(
      objectKey,
      generated.mimeType,
      generated.buffer,
    );

    const fileRecord = await this.prisma.fileObject.create({
      data: {
        bucket: this.storage.getBucket(),
        objectKey,
        originalName: generated.fileName,
        mimeType: generated.mimeType,
        sizeBytes: generated.buffer.byteLength,
        sha256,
        moduleCode: 'M13',
        status: FileObjectStatus.ACTIVE,
        uploadedById: params.auth.userId,
      },
    });

    return {
      buffer: generated.buffer,
      mimeType: generated.mimeType,
      fileName: generated.fileName,
      fileObjectId: fileRecord.id,
      exportLogId: generated.exportLogId,
    };
  }

  private async executeSyncArtifactJob(params: {
    auth: AuthContext;
    preview: ReportPreviewPayload;
    allFilteredRows: Array<Record<string, string | number | boolean | null>>;
    templateId: string;
    format: ReportFormatDto;
    locale: Locale;
    correlationId: string;
  }): Promise<{ buffer: Buffer; mimeType: string; fileName: string; job: ReportJobRowDto }> {
    const startedAt = new Date();
    const allocatedJob = await this.createAllocatedJob({
      templateId: params.templateId,
      requestedByUserId: params.auth.userId,
      format: params.format as ReportFormat,
      locale: params.locale as DbLocale,
      isBackground: false,
      filtersJson: params.preview.filters as never,
      selectedColumnsJson: params.preview.columns.map((c) => c.id) as never,
      groupBy: params.preview.filters.groupBy,
      sortBy: params.preview.filters.sortBy,
      sortDir: params.preview.filters.sortDir,
      status: ReportJobStatus.PROCESSING,
      startedAtUtc: startedAt,
    });

    let artifact: Awaited<ReturnType<ReportsService['renderAndStoreArtifact']>>;
    try {
      artifact = await this.renderAndStoreArtifact({
        auth: params.auth,
        preview: params.preview,
        allFilteredRows: params.allFilteredRows,
        format: params.format,
        locale: params.locale,
        correlationId: params.correlationId,
        jobCode: allocatedJob.jobCode,
      });
    } catch (err) {
      await this.prisma.reportExportJob.update({
        where: { id: allocatedJob.id },
        data: {
          status: ReportJobStatus.FAILED,
          errorMessage: (err as Error).message.slice(0, 1000),
          completedAtUtc: new Date(),
        },
      });
      throw err;
    }

    const [createdJob] = await this.prisma.$transaction([
      this.prisma.reportExportJob.update({
        where: { id: allocatedJob.id },
        data: {
          status: ReportJobStatus.COMPLETED,
          totalRows: params.preview.totalRows,
          fileObjectId: artifact.fileObjectId,
          exportLogId: artifact.exportLogId,
          completedAtUtc: new Date(),
        },
        include: JOB_INCLUDE,
      }),
      this.prisma.reportTemplate.update({
        where: { id: params.templateId },
        data: {
          runCount: { increment: 1 },
          lastRunAtUtc: new Date(),
        },
      }),
    ]);

    this.sseService.emit({
      module: 'M13',
      event: 'report.export.completed',
      targetUserId: params.auth.userId,
    });
    await this.cacheService.invalidatePrefix('m13:dash:');

    return {
      buffer: artifact.buffer,
      mimeType: artifact.mimeType,
      fileName: artifact.fileName,
      job: this.toJobDto(params.auth, createdJob),
    };
  }

  async exportSync(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string; job: ReportJobRowDto }> {
    const dto = reportRunSchema.parse(rawBody ?? {});
    const { preview, allFilteredRows, templateEntity } = await this.reportsData.executeReport({
      auth,
      rawParams: dto,
      m13Action: 'export',
      locale: dto.locale,
      correlationId,
      fullRows: true,
    });

    return this.executeSyncArtifactJob({
      auth,
      preview,
      allFilteredRows,
      templateId: templateEntity.id,
      format: dto.format,
      locale: dto.locale,
      correlationId,
    });
  }

  async queueOrRunReportJob(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ReportJobRowDto> {
    const dto = reportRunSchema.parse(rawBody ?? {});
    const { preview, allFilteredRows, templateEntity } = await this.reportsData.executeReport({
      auth,
      rawParams: dto,
      m13Action: 'export',
      locale: dto.locale,
      correlationId,
      fullRows: true,
    });

    const runBackground =
      dto.mode === 'BACKGROUND' || (dto.mode === 'AUTO' && preview.totalRows > 150);

    if (!runBackground) {
      const res = await this.executeSyncArtifactJob({
        auth,
        preview,
        allFilteredRows,
        templateId: templateEntity.id,
        format: dto.format,
        locale: dto.locale,
        correlationId,
      });
      return res.job;
    }

    const queuedJob = await this.createAllocatedJob({
      templateId: templateEntity.id,
      requestedByUserId: auth.userId,
      format: dto.format as ReportFormat,
      locale: dto.locale as DbLocale,
      isBackground: true,
      filtersJson: preview.filters as never,
      selectedColumnsJson: preview.columns.map((c) => c.id) as never,
      groupBy: preview.filters.groupBy,
      sortBy: preview.filters.sortBy,
      sortDir: preview.filters.sortDir,
      status: ReportJobStatus.PENDING,
    });

    if (this.reportsQueue) {
      await this.reportsQueue.add(
        'generate-report-export',
        { jobId: queuedJob.id, correlationId },
        { removeOnComplete: 50, removeOnFail: 50 },
      );
    } else {
      await this.executeBackgroundJob(queuedJob.id, correlationId);
    }

    const refreshed = await this.prisma.reportExportJob.findUniqueOrThrow({
      where: { id: queuedJob.id },
      include: JOB_INCLUDE,
    });
    return this.toJobDto(auth, refreshed);
  }

  /**
   * Executes a PENDING ReportExportJob inside BullMQ worker using fresh live PostgreSQL AuthContext
   * so any revoked user/permission/scope is blocked identically to interactive APIs.
   */
  async executeBackgroundJob(jobId: string, correlationId: string): Promise<void> {
    const job = await this.prisma.reportExportJob.findUnique({
      where: { id: jobId },
      include: {
        ...JOB_INCLUDE,
        schedule: true,
      },
    });
    if (!job) return;

    await this.prisma.reportExportJob.update({
      where: { id: job.id },
      data: {
        status: ReportJobStatus.PROCESSING,
        startedAtUtc: new Date(),
        errorMessage: null,
      },
    });

    try {
      const liveAuth = await this.reportsData.buildLiveAuthContextForUser(job.requestedByUserId);
      const savedFilters = (job.filtersJson as Record<string, unknown> | null) ?? {};
      const selectedCols = (job.selectedColumnsJson as string[] | null) ?? undefined;

      const { preview, allFilteredRows } = await this.reportsData.executeReport({
        auth: liveAuth,
        rawParams: {
          templateCode: job.template.code,
          ...(savedFilters.from ? { from: savedFilters.from } : {}),
          ...(savedFilters.to ? { to: savedFilters.to } : {}),
          ...(savedFilters.departmentId ? { departmentId: savedFilters.departmentId } : {}),
          ...(savedFilters.q ? { q: savedFilters.q } : {}),
          ...(selectedCols ? { columns: selectedCols } : {}),
          ...(job.groupBy ? { groupBy: job.groupBy } : {}),
          ...(job.sortBy ? { sortBy: job.sortBy } : {}),
          sortDir: job.sortDir === 'asc' ? 'asc' : 'desc',
        },
        m13Action: 'export',
        locale: job.locale as Locale,
        correlationId,
        fullRows: true,
      });

      const artifact = await this.renderAndStoreArtifact({
        auth: liveAuth,
        preview,
        allFilteredRows,
        format: job.format as ReportFormatDto,
        locale: job.locale as Locale,
        correlationId,
        jobCode: job.jobCode,
      });

      await this.prisma.$transaction([
        this.prisma.reportExportJob.update({
          where: { id: job.id },
          data: {
            status: ReportJobStatus.COMPLETED,
            totalRows: preview.totalRows,
            fileObjectId: artifact.fileObjectId,
            exportLogId: artifact.exportLogId,
            completedAtUtc: new Date(),
          },
        }),
        this.prisma.reportTemplate.update({
          where: { id: job.templateId },
          data: { runCount: { increment: 1 }, lastRunAtUtc: new Date() },
        }),
      ]);

      // Notify requester + verified authorized schedule recipients
      const recipientIds = new Set<string>([job.requestedByUserId]);
      if (job.schedule) {
        const configuredRecipients =
          (job.schedule.recipientUserIdsJson as unknown as string[]) ?? [];
        for (const recUserId of configuredRecipients) {
          try {
            const recAuth = await this.reportsData.buildLiveAuthContextForUser(recUserId);
            await this.reportsData.resolveTemplateAccess({
              auth: recAuth,
              templateCode: job.template.code,
              m13Action: 'view',
              requestedDeptId: job.schedule.departmentScopeId,
              correlationId,
            });
            recipientIds.add(recUserId);
          } catch {
            await this.prisma.securityEvent
              .create({
                data: {
                  userId: recUserId,
                  eventType: 'RBAC_REPORT_DELIVERY_BLOCKED',
                  severity: SecuritySeverity.MEDIUM,
                  correlationId,
                  detailsJson: {
                    scheduleId: job.schedule.id,
                    templateCode: job.template.code,
                  } as never,
                },
              })
              .catch(() => undefined);
          }
        }
      }

      for (const uid of recipientIds) {
        await this.notifications
          .createForUser({
            userId: uid,
            moduleCode: 'M13',
            titleLo: `ລາຍງານພ້ອມດາວໂຫຼດ: ${job.template.nameLo}`,
            titleEn: `Report Ready: ${job.template.nameEn}`,
            messageLo: `ລະຫັດວຽກ ${job.jobCode} (${preview.totalRows} ແຖວ · ${job.format}) ສຳເລັດແລ້ວ`,
            messageEn: `Job ${job.jobCode} (${preview.totalRows} rows · ${job.format}) completed`,
            severity: SecuritySeverity.LOW,
            linkRoute: '/reports',
          })
          .catch(() => undefined);
      }

      this.sseService.emit({
        module: 'M13',
        event: 'report.export.completed',
        targetUserId: job.requestedByUserId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 950) : 'Background export failed';
      await this.prisma.reportExportJob.update({
        where: { id: job.id },
        data: {
          status: ReportJobStatus.FAILED,
          errorMessage: msg,
          completedAtUtc: new Date(),
        },
      });
      await this.notifications
        .createForUser({
          userId: job.requestedByUserId,
          moduleCode: 'M13',
          titleLo: `ສ້າງລາຍງານບໍ່ສຳເລັດ: ${job.jobCode}`,
          titleEn: `Report Export Failed: ${job.jobCode}`,
          messageLo: msg,
          messageEn: msg,
          severity: SecuritySeverity.HIGH,
          linkRoute: '/reports',
        })
        .catch(() => undefined);
      this.sseService.emit({
        module: 'M13',
        event: 'report.export.failed',
        targetUserId: job.requestedByUserId,
      });
      this.logger.warn({ jobId: job.id, err: msg }, 'Report background export failed');
    }
  }

  async getJobById(auth: AuthContext, jobId: string): Promise<ReportJobRowDto> {
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'reports:analytics:view', undefined);
    const job = await this.prisma.reportExportJob.findUnique({
      where: { id: jobId },
      include: JOB_INCLUDE,
    });
    if (!job) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Report job not found.' });
    }
    if (!this.canViewJobRecord(auth, job)) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot access report job outside your authorized scope.',
      });
    }
    return this.toJobDto(auth, job);
  }

  async downloadJobArtifact(
    auth: AuthContext,
    jobId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'reports:analytics:export', undefined);
    const job = await this.prisma.reportExportJob.findUnique({
      where: { id: jobId },
      include: JOB_INCLUDE,
    });
    if (!job) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Report job not found.' });
    }
    if (!this.canViewJobRecord(auth, job)) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot download report artifact outside your scope.',
      });
    }
    if (job.status !== ReportJobStatus.COMPLETED || !job.fileObject) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Report artifact is not ready for download.',
      });
    }
    const buffer = await this.storage.readObjectBuffer(job.fileObject.objectKey);
    return {
      buffer,
      mimeType: job.fileObject.mimeType,
      fileName: job.fileObject.originalName,
    };
  }

  async retryJob(
    auth: AuthContext,
    jobId: string,
    correlationId: string,
  ): Promise<ReportJobRowDto> {
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'reports:analytics:export', undefined);
    const existing = await this.prisma.reportExportJob.findUnique({
      where: { id: jobId },
      include: JOB_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Report job not found.' });
    }
    if (!this.canViewJobRecord(auth, existing)) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot retry report job outside your scope.',
      });
    }
    if (existing.status !== ReportJobStatus.FAILED) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Only FAILED report jobs can be retried.',
      });
    }

    await this.prisma.reportExportJob.update({
      where: { id: existing.id },
      data: { status: ReportJobStatus.PENDING, errorMessage: null },
    });

    if (this.reportsQueue) {
      await this.reportsQueue.add(
        'generate-report-export',
        { jobId: existing.id, correlationId },
        { removeOnComplete: 50, removeOnFail: 50 },
      );
    } else {
      await this.executeBackgroundJob(existing.id, correlationId);
    }

    return this.getJobById(auth, existing.id);
  }

  private async validateRecipientsAuthorized(params: {
    recipientUserIds: string[];
    templateCode: string;
    departmentScopeId?: string | null;
    correlationId: string;
  }): Promise<void> {
    const uniqueIds = Array.from(new Set(params.recipientUserIds));
    for (const recId of uniqueIds) {
      let recAuth: AuthContext;
      try {
        recAuth = await this.reportsData.buildLiveAuthContextForUser(recId);
      } catch {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Recipient user ${recId} does not exist or is inactive.`,
        });
      }
      await this.reportsData.resolveTemplateAccess({
        auth: recAuth,
        templateCode: params.templateCode,
        m13Action: 'view',
        requestedDeptId: params.departmentScopeId ?? undefined,
        correlationId: params.correlationId,
      });
    }
  }

  async createSchedule(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ReportScheduleDto> {
    const dto = createReportScheduleSchema.parse(rawBody ?? {});
    const { template, appliedScope, allowedDeptIds } = await this.reportsData.resolveTemplateAccess(
      {
        auth,
        templateCode: dto.templateCode,
        m13Action: 'schedule',
        requestedDeptId: dto.departmentId ?? undefined,
        correlationId,
      },
    );

    // Also validate caller can export & selected columns are permitted
    await this.reportsData.resolveTemplateAccess({
      auth,
      templateCode: dto.templateCode,
      m13Action: 'export',
      requestedDeptId: dto.departmentId ?? undefined,
      correlationId,
    });

    const effectiveDeptScopeId =
      dto.departmentId ??
      (appliedScope === 'DEPARTMENT' && allowedDeptIds && allowedDeptIds.length === 1
        ? allowedDeptIds[0]
        : null);

    await this.validateRecipientsAuthorized({
      recipientUserIds: dto.recipientUserIds,
      templateCode: template.code,
      departmentScopeId: effectiveDeptScopeId,
      correlationId,
    });

    const nextRunAtUtc = computeNextRunUtc({
      frequency: dto.frequency,
      dayOfWeek: dto.dayOfWeek,
      dayOfMonth: dto.dayOfMonth,
      timeLocal: dto.timeLocal,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const scheduleCode = await this.allocateScheduleCode(tx);
      const sched = await tx.reportSchedule.create({
        data: {
          scheduleCode,
          templateId: template.id,
          ownerUserId: auth.userId,
          departmentScopeId: effectiveDeptScopeId,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          frequency: dto.frequency as ReportScheduleFrequency,
          dayOfWeek: dto.dayOfWeek ?? null,
          dayOfMonth: dto.dayOfMonth ?? null,
          timeLocal: dto.timeLocal,
          format: dto.format as ReportFormat,
          locale: dto.locale as DbLocale,
          filtersJson: {
            ...(effectiveDeptScopeId ? { departmentId: effectiveDeptScopeId } : {}),
            ...(dto.q ? { q: dto.q } : {}),
          } as never,
          selectedColumnsJson: (dto.columns ?? null) as never,
          groupBy: dto.groupBy ?? template.defaultGroupBy,
          sortBy: dto.sortBy ?? template.defaultSortBy,
          sortDir: dto.sortDir ?? template.defaultSortDir,
          recipientUserIdsJson: dto.recipientUserIds as never,
          isActive: true,
          nextRunAtUtc,
        },
        include: SCHEDULE_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M13',
          action: 'REPORT_SCHEDULE_CREATED',
          entityType: 'ReportSchedule',
          entityId: sched.id,
          correlationId,
          metadataJson: {
            scheduleCode: sched.scheduleCode,
            templateCode: template.code,
            frequency: sched.frequency,
          } as never,
        },
      });
      return sched;
    });

    return this.toScheduleDto(created);
  }

  async updateSchedule(
    auth: AuthContext,
    scheduleId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ReportScheduleDto> {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'reports:analytics:schedule',
      undefined,
    );
    const existing = await this.prisma.reportSchedule.findFirst({
      where: { id: scheduleId, deletedAt: null },
      include: SCHEDULE_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Schedule not found.' });
    }
    if (
      !this.reportsData.isSuperAdmin(auth) &&
      existing.ownerUserId !== auth.userId &&
      appliedScope !== 'GLOBAL' &&
      !(
        appliedScope === 'DEPARTMENT' &&
        existing.departmentScopeId &&
        allowedDepartmentIds?.includes(existing.departmentScopeId)
      )
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot modify schedule outside your authorized scope.',
      });
    }

    const dto = updateReportScheduleSchema.parse(rawBody ?? {});
    if (dto.recipientUserIds) {
      await this.validateRecipientsAuthorized({
        recipientUserIds: dto.recipientUserIds,
        templateCode: existing.template.code,
        departmentScopeId: existing.departmentScopeId,
        correlationId,
      });
    }

    const freq = (dto.frequency ?? existing.frequency) as ReportScheduleFrequencyDto;
    const nextRunAtUtc = computeNextRunUtc({
      frequency: freq,
      dayOfWeek: dto.dayOfWeek !== undefined ? dto.dayOfWeek : existing.dayOfWeek,
      dayOfMonth: dto.dayOfMonth !== undefined ? dto.dayOfMonth : existing.dayOfMonth,
      timeLocal: dto.timeLocal ?? existing.timeLocal,
    });

    const updated = await this.prisma.reportSchedule.update({
      where: { id: existing.id },
      data: {
        ...(dto.titleLo !== undefined ? { titleLo: dto.titleLo } : {}),
        ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
        ...(dto.frequency !== undefined
          ? { frequency: dto.frequency as ReportScheduleFrequency }
          : {}),
        ...(dto.dayOfWeek !== undefined ? { dayOfWeek: dto.dayOfWeek } : {}),
        ...(dto.dayOfMonth !== undefined ? { dayOfMonth: dto.dayOfMonth } : {}),
        ...(dto.timeLocal !== undefined ? { timeLocal: dto.timeLocal } : {}),
        ...(dto.format !== undefined ? { format: dto.format as ReportFormat } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale as DbLocale } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.recipientUserIds !== undefined
          ? { recipientUserIdsJson: dto.recipientUserIds as never }
          : {}),
        nextRunAtUtc,
      },
      include: SCHEDULE_INCLUDE,
    });

    return this.toScheduleDto(updated);
  }

  async deleteSchedule(
    auth: AuthContext,
    scheduleId: string,
    correlationId: string,
  ): Promise<{ deleted: true }> {
    const { appliedScope } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'reports:analytics:schedule',
      undefined,
    );
    const existing = await this.prisma.reportSchedule.findFirst({
      where: { id: scheduleId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Schedule not found.' });
    }
    if (
      !this.reportsData.isSuperAdmin(auth) &&
      existing.ownerUserId !== auth.userId &&
      appliedScope !== 'GLOBAL'
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot delete another user’s schedule.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.reportSchedule.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isActive: false },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M13',
          action: 'REPORT_SCHEDULE_DELETED',
          entityType: 'ReportSchedule',
          entityId: existing.id,
          correlationId,
        },
      }),
    ]);
    return { deleted: true };
  }

  async runScheduleNow(
    auth: AuthContext,
    scheduleId: string,
    correlationId: string,
  ): Promise<ReportJobRowDto> {
    const { appliedScope } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'reports:analytics:schedule',
      undefined,
    );
    const sched = await this.prisma.reportSchedule.findFirst({
      where: { id: scheduleId, deletedAt: null },
      include: SCHEDULE_INCLUDE,
    });
    if (!sched) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Schedule not found.' });
    }
    if (
      !this.reportsData.isSuperAdmin(auth) &&
      sched.ownerUserId !== auth.userId &&
      appliedScope !== 'GLOBAL'
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot trigger report schedule outside your scope.',
      });
    }

    const job = await this.dispatchScheduleRecord(sched, correlationId, auth.userId);
    return job;
  }

  private async dispatchScheduleRecord(
    sched: ScheduleWithInclude,
    correlationId: string,
    triggeredByUserId?: string,
  ): Promise<ReportJobRowDto> {
    const ownerAuth = await this.reportsData.buildLiveAuthContextForUser(sched.ownerUserId);
    await this.reportsData.resolveTemplateAccess({
      auth: ownerAuth,
      templateCode: sched.template.code,
      m13Action: 'export',
      requestedDeptId: sched.departmentScopeId ?? undefined,
      correlationId,
    });

    const createdJob = await this.createAllocatedJob({
      templateId: sched.templateId,
      scheduleId: sched.id,
      requestedByUserId: triggeredByUserId ?? sched.ownerUserId,
      format: sched.format,
      locale: sched.locale,
      isBackground: true,
      filtersJson: (sched.filtersJson ?? {}) as never,
      selectedColumnsJson: (sched.selectedColumnsJson ?? undefined) as never,
      groupBy: sched.groupBy,
      sortBy: sched.sortBy,
      sortDir: sched.sortDir,
      status: ReportJobStatus.PENDING,
    });

    const nextRunAtUtc = computeNextRunUtc({
      frequency: sched.frequency as ReportScheduleFrequencyDto,
      dayOfWeek: sched.dayOfWeek,
      dayOfMonth: sched.dayOfMonth,
      timeLocal: sched.timeLocal,
    });
    await this.prisma.reportSchedule.update({
      where: { id: sched.id },
      data: { lastRunAtUtc: new Date(), nextRunAtUtc },
    });

    await this.executeBackgroundJob(createdJob.id, correlationId);
    const finished = await this.prisma.reportExportJob.findUniqueOrThrow({
      where: { id: createdJob.id },
      include: JOB_INCLUDE,
    });
    return this.toJobDto(ownerAuth, finished);
  }

  async dispatchDueSchedules(correlationId: string): Promise<{ dispatchedCount: number }> {
    const now = new Date();
    const due = await this.prisma.reportSchedule.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        nextRunAtUtc: { lte: now },
      },
      orderBy: { nextRunAtUtc: 'asc' },
      take: 25,
      include: SCHEDULE_INCLUDE,
    });

    let dispatchedCount = 0;
    for (const sched of due) {
      try {
        await this.dispatchScheduleRecord(sched, correlationId);
        dispatchedCount += 1;
      } catch (err) {
        this.logger.warn(
          { scheduleId: sched.id, err: (err as Error).message },
          'Skipped unauthorized or failing scheduled report run',
        );
      }
    }
    return { dispatchedCount };
  }
}

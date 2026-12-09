import { Inject, Injectable } from '@nestjs/common';
import { Prisma, TaskStatusCategory, type DataScope } from '@moffice/database';
import type { DepartmentDto, TaskDashboardPayload, TaskRowDto } from '@moffice/types';
import { taskDashboardQuerySchema, taskExportSchema } from '@moffice/validation';
import { ExportService } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import {
  toVientianeDateString,
  vientianeDateEndToUtc,
  vientianeDateStartToUtc,
} from './task-graph.util';
import { PROJECT_ROW_INCLUDE, TASK_ROW_INCLUDE, TasksService } from './tasks.service';

@Injectable()
export class TasksDashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Inject(ExportService) private readonly exportService: ExportService,
  ) {}

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<{ payload: TaskDashboardPayload; appliedScope: DataScope }> {
    const query = taskDashboardQuerySchema.parse(rawQuery);
    const now = new Date();

    // Strict check: if filtering by projectId, validate project authorization upfront (403 on unauthorized)
    if (query.projectId) {
      await this.tasksService.assertCanAccessProject(auth, query.projectId, 'tasks:item:view');
    }

    const deptForScope =
      query.scopeView === 'DEPARTMENT'
        ? (query.departmentId ?? auth.departmentId ?? undefined)
        : query.departmentId;

    const { appliedScope, whereClause: taskScopeWhere } = this.tasksService.buildTaskScopeWhere(
      auth,
      'tasks:item:view',
      deptForScope,
    );
    const { whereClause: projectScopeWhere } = this.tasksService.buildProjectScopeWhere(
      auth,
      'tasks:item:view',
      query.departmentId,
    );

    const extraFilters: Prisma.TaskWhereInput[] = [taskScopeWhere];

    if (query.scopeView === 'MY') {
      extraFilters.push({
        OR: [
          { createdByUserId: auth.userId },
          { assignees: { some: { userId: auth.userId } } },
          ...(auth.employeeId
            ? [
                { assignees: { some: { employeeId: auth.employeeId } } },
                { subtasks: { some: { assigneeEmployeeId: auth.employeeId } } },
              ]
            : []),
        ],
      });
    } else if (query.scopeView === 'DEPARTMENT' && deptForScope) {
      extraFilters.push({ departmentId: deptForScope });
    }

    if (query.projectId) extraFilters.push({ projectId: query.projectId });
    if (query.statusId) extraFilters.push({ statusId: query.statusId });
    if (query.category) extraFilters.push({ status: { category: query.category } });
    if (query.priority) extraFilters.push({ priority: query.priority });
    if (query.assigneeEmployeeId) {
      extraFilters.push({ assignees: { some: { employeeId: query.assigneeEmployeeId } } });
    }

    if (query.from || query.to) {
      const fromUtc = query.from ? vientianeDateStartToUtc(query.from) : undefined;
      const toUtc = query.to ? vientianeDateEndToUtc(query.to) : undefined;
      extraFilters.push({
        OR: [
          {
            dueAtUtc: {
              ...(fromUtc ? { gte: fromUtc } : {}),
              ...(toUtc ? { lte: toUtc } : {}),
            },
          },
          {
            AND: [
              { dueAtUtc: null },
              {
                createdAt: {
                  ...(fromUtc ? { gte: fromUtc } : {}),
                  ...(toUtc ? { lte: toUtc } : {}),
                },
              },
            ],
          },
        ],
      });
    }

    if (query.q && query.q.trim().length > 0) {
      const term = query.q.trim();
      extraFilters.push({
        OR: [
          { taskCode: { contains: term, mode: 'insensitive' } },
          { titleLo: { contains: term, mode: 'insensitive' } },
          { titleEn: { contains: term, mode: 'insensitive' } },
          { descriptionLo: { contains: term, mode: 'insensitive' } },
          { descriptionEn: { contains: term, mode: 'insensitive' } },
        ],
      });
    }

    const orderBy = this.buildOrderBy(query.sortBy, query.sortDir);

    const [rawTasks, rawProjects, statuses, departments, employees] = await Promise.all([
      this.prisma.task.findMany({
        where: { AND: extraFilters },
        orderBy,
        include: TASK_ROW_INCLUDE,
      }),
      this.prisma.project.findMany({
        where: projectScopeWhere,
        orderBy: { createdAt: 'desc' },
        include: PROJECT_ROW_INCLUDE,
      }),
      this.tasksService.listStatuses(),
      this.prisma.department.findMany({
        where: { deletedAt: null, isActive: true },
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

    const mappedAll: TaskRowDto[] = rawTasks.map((t) => this.tasksService.toTaskRowDto(t, now));
    const filtered = query.overdueOnly ? mappedAll.filter((t) => t.isOverdue) : mappedAll;

    const totalTasks = filtered.length;
    const todoCount = filtered.filter((t) => t.statusCategory === 'TODO').length;
    const inProgressCount = filtered.filter((t) => t.statusCategory === 'IN_PROGRESS').length;
    const inReviewCount = filtered.filter((t) => t.statusCategory === 'IN_REVIEW').length;
    const completedCount = filtered.filter((t) => t.statusCategory === 'COMPLETED').length;
    const overdueCount = filtered.filter((t) => t.isOverdue).length;
    const completionRatePercent =
      totalTasks > 0 ? Number(((completedCount / totalTasks) * 100).toFixed(1)) : 0;

    const statusBreakdown = statuses
      .filter((s) => s.isActive)
      .map((s) => ({
        category: s.category,
        statusId: s.id,
        statusCode: s.code,
        nameLo: s.nameLo,
        nameEn: s.nameEn,
        colorHex: s.colorHex,
        value: filtered.filter((t) => t.statusId === s.id).length,
      }));

    const departmentWorkload = departments.map((dept) => {
      const deptTasks = filtered.filter((t) => t.departmentId === dept.id);
      return {
        departmentId: dept.id,
        code: dept.code,
        nameLo: dept.nameLo,
        nameEn: dept.nameEn,
        todo: deptTasks.filter((t) => t.statusCategory === 'TODO').length,
        inProgress: deptTasks.filter((t) => t.statusCategory === 'IN_PROGRESS').length,
        inReview: deptTasks.filter((t) => t.statusCategory === 'IN_REVIEW').length,
        completed: deptTasks.filter((t) => t.statusCategory === 'COMPLETED').length,
        overdue: deptTasks.filter((t) => t.isOverdue).length,
        total: deptTasks.length,
      };
    });

    // 14-day completion trend in Asia/Vientiane
    const trendDays: string[] = [];
    for (let i = 13; i >= 0; i -= 1) {
      trendDays.push(toVientianeDateString(new Date(now.getTime() - i * 86_400_000)));
    }
    const trendMap = new Map<string, { created: number; completed: number }>(
      trendDays.map((d) => [d, { created: 0, completed: 0 }]),
    );
    for (const t of filtered) {
      const createdLocal = toVientianeDateString(new Date(t.createdAtUtc));
      const cBucket = trendMap.get(createdLocal);
      if (cBucket) cBucket.created += 1;
      if (t.completedAtUtc) {
        const doneLocal = toVientianeDateString(new Date(t.completedAtUtc));
        const dBucket = trendMap.get(doneLocal);
        if (dBucket) dBucket.completed += 1;
      }
    }
    const completionTrend = trendDays.map((date) => ({
      date,
      created: trendMap.get(date)?.created ?? 0,
      completed: trendMap.get(date)?.completed ?? 0,
    }));

    const canViewEmployeeWorkload =
      auth.permissionMap.has('tasks:item:assign') ||
      auth.permissionMap.has('tasks:item:manage') ||
      auth.roleCodes.includes('SUPER_ADMIN') ||
      auth.roleCodes.includes('EXECUTIVE') ||
      auth.roleCodes.includes('DEPT_HEAD');

    const employeeWorkloadMap = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        fullNameLo: string;
        fullNameEn: string;
        departmentCode: string;
        activeCount: number;
        overdueCount: number;
        completedCount: number;
      }
    >();

    if (canViewEmployeeWorkload) {
      for (const t of filtered) {
        for (const a of t.assignees) {
          const entry = employeeWorkloadMap.get(a.employeeId) ?? {
            employeeId: a.employeeId,
            employeeCode: a.employeeCode,
            fullNameLo: a.fullNameLo,
            fullNameEn: a.fullNameEn,
            departmentCode: a.departmentCode,
            activeCount: 0,
            overdueCount: 0,
            completedCount: 0,
          };
          if (t.statusCategory === TaskStatusCategory.COMPLETED) {
            entry.completedCount += 1;
          } else {
            entry.activeCount += 1;
            if (t.isOverdue) entry.overdueCount += 1;
          }
          employeeWorkloadMap.set(a.employeeId, entry);
        }
      }
    }
    const employeeWorkload = Array.from(employeeWorkloadMap.values())
      .sort((a, b) => b.activeCount + b.overdueCount - (a.activeCount + a.overdueCount))
      .slice(0, 15);

    const sevenDaysMs = now.getTime() + 7 * 86_400_000;
    const upcomingDeadlines = filtered
      .filter((t) => {
        if (t.statusCategory === 'COMPLETED' || !t.dueAtUtc) return false;
        const dueMs = new Date(t.dueAtUtc).getTime();
        return dueMs >= now.getTime() - 86_400_000 && dueMs <= sevenDaysMs;
      })
      .sort((a, b) => new Date(a.dueAtUtc!).getTime() - new Date(b.dueAtUtc!).getTime())
      .slice(0, 8);

    const start = (query.page - 1) * query.pageSize;
    const pagedItems = filtered.slice(start, start + query.pageSize);

    const kpis: TaskDashboardPayload['kpis'] = [
      { key: 'total-tasks', labelKey: 'tasks.kpis.total', value: totalTasks, unit: 'count' },
      { key: 'todo', labelKey: 'tasks.kpis.todo', value: todoCount, unit: 'count' },
      {
        key: 'in-progress',
        labelKey: 'tasks.kpis.inProgress',
        value: inProgressCount,
        unit: 'count',
      },
      { key: 'in-review', labelKey: 'tasks.kpis.inReview', value: inReviewCount, unit: 'count' },
      { key: 'completed', labelKey: 'tasks.kpis.completed', value: completedCount, unit: 'count' },
      { key: 'overdue', labelKey: 'tasks.kpis.overdue', value: overdueCount, unit: 'count' },
      {
        key: 'completion-rate',
        labelKey: 'tasks.kpis.completionRate',
        value: completionRatePercent,
        unit: 'percent',
      },
    ];

    return {
      appliedScope,
      payload: {
        kpis,
        summary: {
          totalTasks,
          todoCount,
          inProgressCount,
          inReviewCount,
          completedCount,
          overdueCount,
          completionRatePercent,
        },
        charts: {
          statusBreakdown,
          departmentWorkload,
          completionTrend,
          employeeWorkload,
        },
        canViewEmployeeWorkload,
        upcomingDeadlines,
        projects: rawProjects.map((p) => this.tasksService.toProjectRowDto(p, now)),
        statuses,
        tasks: filtered.slice(0, 500),
        table: {
          items: pagedItems,
          total: totalTasks,
          page: query.page,
          pageSize: query.pageSize,
        },
        departments: departments as DepartmentDto[],
        employeesForAssignment: employees.map((e) => ({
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

  async exportTasks(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const body = taskExportSchema.parse(rawBody ?? {});
    const { payload } = await this.getDashboard(auth, {
      ...(body.from ? { from: body.from } : {}),
      ...(body.to ? { to: body.to } : {}),
      ...(body.departmentId ? { departmentId: body.departmentId } : {}),
      ...(body.projectId ? { projectId: body.projectId } : {}),
      ...(body.statusId ? { statusId: body.statusId } : {}),
      ...(body.category ? { category: body.category } : {}),
      ...(body.priority ? { priority: body.priority } : {}),
      scopeView: body.scopeView,
      ...(body.overdueOnly !== undefined ? { overdueOnly: body.overdueOnly } : {}),
      ...(body.q ? { q: body.q } : {}),
      page: 1,
      pageSize: 100,
    });

    return this.exportService.generateExport({
      auth,
      moduleCode: 'M06',
      format: body.format,
      locale: body.locale,
      titleLo: 'ລາຍງານໜ້າວຽກ ແລະ ໂຄງການ (M06)',
      titleEn: 'Task and Project Management Register (M06)',
      filters: body as Record<string, unknown>,
      rows: payload.tasks,
      columns: [
        { headerLo: 'ລະຫັດວຽກ', headerEn: 'Task Code', width: 16, value: (r) => r.taskCode },
        {
          headerLo: 'ຊື່ໜ້າວຽກ',
          headerEn: 'Title',
          width: 32,
          value: (r) => (body.locale === 'lo' ? r.titleLo : r.titleEn),
        },
        {
          headerLo: 'ໂຄງການ',
          headerEn: 'Project',
          width: 22,
          value: (r) => r.projectCode ?? '-',
        },
        {
          headerLo: 'ພະແນກ',
          headerEn: 'Department',
          width: 14,
          value: (r) => r.departmentCode,
        },
        {
          headerLo: 'ສະຖານະ',
          headerEn: 'Status',
          width: 16,
          value: (r) => (body.locale === 'lo' ? r.statusNameLo : r.statusNameEn),
        },
        {
          headerLo: 'ຄວາມສຳຄັນ',
          headerEn: 'Priority',
          width: 12,
          value: (r) => r.priority,
        },
        {
          headerLo: 'ຄວາມຄືບໜ້າ %',
          headerEn: 'Progress %',
          width: 12,
          value: (r) => `${r.progressPct}%`,
        },
        {
          headerLo: 'ກຳນົດສຳເລັດ',
          headerEn: 'Due Date (ICT)',
          width: 16,
          value: (r) => r.dueDateLocal ?? '-',
        },
        {
          headerLo: 'ຜູ້ຮັບຜິດຊອບ',
          headerEn: 'Assignees',
          width: 28,
          value: (r) =>
            r.assignees
              .map((a) => (body.locale === 'lo' ? a.fullNameLo : a.fullNameEn))
              .join(', ') || '-',
        },
      ],
      correlationId,
    });
  }

  private buildOrderBy(
    sortBy: string,
    sortDir: 'asc' | 'desc',
  ): Prisma.TaskOrderByWithRelationInput[] {
    if (sortBy === 'dueAtUtc') return [{ dueAtUtc: sortDir }, { createdAt: 'desc' }];
    if (sortBy === 'priority') return [{ priority: sortDir }, { dueAtUtc: 'asc' }];
    if (sortBy === 'progressPct') return [{ progressPct: sortDir }, { createdAt: 'desc' }];
    if (sortBy === 'taskCode') return [{ taskCode: sortDir }];
    return [{ createdAt: sortDir }];
  }

  async getOwnTasksSummaryForEss(auth: AuthContext): Promise<{
    openCount: number;
    overdueCount: number;
    tasks: TaskRowDto[];
  }> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    const now = new Date();
    const rawTasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        OR: [
          { createdByUserId: auth.userId },
          { assignees: { some: { userId: auth.userId } } },
          ...(auth.employeeId
            ? [
                { assignees: { some: { employeeId: auth.employeeId } } },
                { subtasks: { some: { assigneeEmployeeId: auth.employeeId } } },
              ]
            : []),
        ],
      },
      orderBy: [{ dueAtUtc: 'asc' }, { createdAt: 'desc' }],
      take: 40,
      include: TASK_ROW_INCLUDE,
    });

    const mapped = rawTasks.map((t) => this.tasksService.toTaskRowDto(t, now));
    const open = mapped.filter((t) => t.statusCategory !== TaskStatusCategory.COMPLETED);
    return {
      openCount: open.length,
      overdueCount: open.filter((t) => t.isOverdue).length,
      tasks: mapped,
    };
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
    current: {
      total: number;
      todo: number;
      inProgress: number;
      inReview: number;
      completed: number;
      open: number;
      overdue: number;
      completionRatePct: number;
    };
    previous: {
      total: number;
      completed: number;
      overdue: number;
      completionRatePct: number;
    };
    buckets: Array<{ category: TaskStatusCategory; value: number }>;
    trend: Array<{ date: string; created: number; completed: number }>;
    feedItems: TaskRowDto[];
  }> {
    const now = new Date();
    const { whereClause: taskScopeWhere } = this.tasksService.buildTaskScopeWhere(
      params.auth,
      'tasks:item:view',
      params.requestedDeptId,
    );

    const ownClause: Prisma.TaskWhereInput | undefined = params.ownOnly
      ? {
          OR: [
            { createdByUserId: params.auth.userId },
            { assignees: { some: { userId: params.auth.userId } } },
            ...(params.auth.employeeId
              ? [{ assignees: { some: { employeeId: params.auth.employeeId } } }]
              : []),
          ],
        }
      : undefined;

    const buildWindowWhere = (fromS: string, toS: string): Prisma.TaskWhereInput => {
      const fUtc = vientianeDateStartToUtc(fromS);
      const tUtc = vientianeDateEndToUtc(toS);
      return {
        AND: [
          taskScopeWhere,
          ...(ownClause ? [ownClause] : []),
          {
            OR: [
              { dueAtUtc: { gte: fUtc, lte: tUtc } },
              { AND: [{ dueAtUtc: null }, { createdAt: { gte: fUtc, lte: tUtc } }] },
            ],
          },
        ],
      };
    };

    const [curRaw, prevRaw] = await Promise.all([
      this.prisma.task.findMany({
        where: buildWindowWhere(params.fromStr, params.toStr),
        orderBy: [{ dueAtUtc: 'asc' }, { createdAt: 'desc' }],
        include: TASK_ROW_INCLUDE,
      }),
      this.prisma.task.findMany({
        where: buildWindowWhere(params.prevFromStr, params.prevToStr),
        select: {
          dueAtUtc: true,
          status: { select: { category: true } },
        },
      }),
    ]);

    const curDtos = curRaw.map((t) => this.tasksService.toTaskRowDto(t, now));
    const todo = curDtos.filter((t) => t.statusCategory === TaskStatusCategory.TODO).length;
    const inProgress = curDtos.filter(
      (t) => t.statusCategory === TaskStatusCategory.IN_PROGRESS,
    ).length;
    const inReview = curDtos.filter(
      (t) => t.statusCategory === TaskStatusCategory.IN_REVIEW,
    ).length;
    const completed = curDtos.filter(
      (t) => t.statusCategory === TaskStatusCategory.COMPLETED,
    ).length;
    const open = todo + inProgress + inReview;
    const total = curDtos.length;
    const overdue = curDtos.filter((t) => t.isOverdue).length;
    const completionRatePct = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;

    const prevTotal = prevRaw.length;
    const prevCompleted = prevRaw.filter(
      (t) => t.status.category === TaskStatusCategory.COMPLETED,
    ).length;
    const prevOverdue = prevRaw.filter(
      (t) =>
        t.status.category !== TaskStatusCategory.COMPLETED &&
        t.dueAtUtc !== null &&
        t.dueAtUtc < now,
    ).length;
    const prevRate = prevTotal > 0 ? Math.round((prevCompleted / prevTotal) * 1000) / 10 : 0;

    const trendMap = new Map<string, { created: number; completed: number }>();
    for (const t of curDtos) {
      const cDate = toVientianeDateString(new Date(t.createdAtUtc));
      const cB = trendMap.get(cDate) ?? { created: 0, completed: 0 };
      cB.created += 1;
      trendMap.set(cDate, cB);
      if (t.completedAtUtc) {
        const dDate = toVientianeDateString(new Date(t.completedAtUtc));
        const dB = trendMap.get(dDate) ?? { created: 0, completed: 0 };
        dB.completed += 1;
        trendMap.set(dDate, dB);
      }
    }
    const trend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, val]) => ({ date, created: val.created, completed: val.completed }));

    return {
      current: {
        total,
        todo,
        inProgress,
        inReview,
        completed,
        open,
        overdue,
        completionRatePct,
      },
      previous: {
        total: prevTotal,
        completed: prevCompleted,
        overdue: prevOverdue,
        completionRatePct: prevRate,
      },
      buckets: [
        { category: TaskStatusCategory.TODO, value: todo },
        { category: TaskStatusCategory.IN_PROGRESS, value: inProgress },
        { category: TaskStatusCategory.IN_REVIEW, value: inReview },
        { category: TaskStatusCategory.COMPLETED, value: completed },
      ],
      trend,
      feedItems: curDtos.slice(0, 30),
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
    appliedScope: DataScope;
    rows: Array<Record<string, string | number | boolean | null>>;
  }> {
    const { appliedScope, whereClause } = this.tasksService.buildTaskScopeWhere(
      params.auth,
      'tasks:item:view',
      params.departmentId,
    );
    const clauses: Prisma.TaskWhereInput[] = [whereClause];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({ departmentId: { in: params.m13AllowedDeptIds } });
    }
    if (params.from || params.to) {
      const fUtc = params.from ? vientianeDateStartToUtc(params.from) : undefined;
      const tUtc = params.to ? vientianeDateEndToUtc(params.to) : undefined;
      clauses.push({
        OR: [
          { dueAtUtc: { ...(fUtc ? { gte: fUtc } : {}), ...(tUtc ? { lte: tUtc } : {}) } },
          {
            AND: [
              { dueAtUtc: null },
              { createdAt: { ...(fUtc ? { gte: fUtc } : {}), ...(tUtc ? { lte: tUtc } : {}) } },
            ],
          },
        ],
      });
    }

    const now = new Date();
    const rawTasks = await this.prisma.task.findMany({
      where: { AND: clauses },
      orderBy: [{ dueAtUtc: 'asc' }, { createdAt: 'desc' }],
      take: 5000,
      include: TASK_ROW_INCLUDE,
    });
    const dtos = rawTasks.map((t) => this.tasksService.toTaskRowDto(t, now));

    return {
      appliedScope,
      rows: dtos.map((t) => ({
        taskCode: t.taskCode,
        projectCode: t.projectCode ?? '-',
        title: params.locale === 'lo' ? t.titleLo : t.titleEn,
        departmentCode: t.departmentCode,
        priority: t.priority,
        statusCode: t.statusCode,
        statusCategory: t.statusCategory,
        progressPct: t.progressPct,
        dueDateLocal: t.dueDateLocal ?? t.createdAtUtc.slice(0, 10),
        isOverdue: t.isOverdue ? 'YES' : 'NO',
      })),
    };
  }
}

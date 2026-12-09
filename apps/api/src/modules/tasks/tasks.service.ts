import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DataScope,
  FileObjectStatus,
  Prisma,
  SecuritySeverity,
  TaskActivityAction,
  TaskDependencyType,
  TaskPriority,
  TaskRecurrenceRule,
  TaskStatusCategory,
} from '@moffice/database';
import type {
  ProjectRowDto,
  TaskActivityActionDto,
  TaskDependencyLinkDto,
  TaskDetailDto,
  TaskRowDto,
  TaskStatusConfigDto,
} from '@moffice/types';
import {
  addTaskAttachmentSchema,
  addTaskDependencySchema,
  assignTaskSchema,
  createProjectSchema,
  createTaskCommentSchema,
  createTaskSchema,
  createTaskStatusSchema,
  createTaskSubtaskSchema,
  moveTaskStatusSchema,
  toggleTaskSubtaskSchema,
  updateProjectSchema,
  updateTaskSchema,
  updateTaskStatusSchema,
  upsertProjectMembersSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../platform-ui/notifications.service';
import {
  computeNextRecurrenceDueUtc,
  hasDependencyCycle,
  toVientianeDateString,
  vientianeDateEndToUtc,
} from './task-graph.util';

export const PROJECT_ROW_INCLUDE = {
  department: { select: { code: true, nameLo: true, nameEn: true } },
  ownerUser: { select: { displayNameLo: true, displayNameEn: true } },
  members: {
    orderBy: { createdAt: 'asc' as const },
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
  tasks: {
    where: { deletedAt: null },
    select: {
      id: true,
      dueAtUtc: true,
      progressPct: true,
      status: { select: { category: true } },
    },
  },
} satisfies Prisma.ProjectInclude;

export const TASK_ROW_INCLUDE = {
  project: { select: { code: true, nameLo: true, nameEn: true, isRestricted: true } },
  department: { select: { code: true, nameLo: true, nameEn: true } },
  status: true,
  createdByUser: { select: { displayNameLo: true, displayNameEn: true } },
  assignees: {
    orderBy: [{ isLead: 'desc' as const }, { assignedAtUtc: 'asc' as const }],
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
  subtasks: { select: { id: true, isCompleted: true } },
  dependencies: { select: { id: true } },
  dependents: { select: { id: true } },
  comments: { where: { deletedAt: null }, select: { id: true } },
  attachments: { select: { id: true } },
} satisfies Prisma.TaskInclude;

type ProjectWithInclude = Prisma.ProjectGetPayload<{ include: typeof PROJECT_ROW_INCLUDE }>;
type TaskWithRowInclude = Prisma.TaskGetPayload<{ include: typeof TASK_ROW_INCLUDE }>;

const TASK_DETAIL_INCLUDE = {
  ...TASK_ROW_INCLUDE,
  subtasks: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      assigneeEmployee: { select: { fullNameLo: true, fullNameEn: true } },
    },
  },
  dependencies: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      dependsOnTask: {
        select: {
          id: true,
          taskCode: true,
          titleLo: true,
          titleEn: true,
          status: { select: { code: true, category: true } },
        },
      },
    },
  },
  dependents: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      task: {
        select: {
          id: true,
          taskCode: true,
          titleLo: true,
          titleEn: true,
          status: { select: { code: true, category: true } },
        },
      },
    },
  },
  comments: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'desc' as const },
    include: { authorUser: { select: { displayNameLo: true, displayNameEn: true } } },
  },
  attachments: {
    orderBy: { createdAt: 'desc' as const },
    include: {
      fileObject: { select: { originalName: true, mimeType: true, sizeBytes: true } },
      uploadedByUser: { select: { displayNameLo: true, displayNameEn: true } },
    },
  },
  activities: {
    orderBy: { createdAt: 'desc' as const },
    take: 100,
    include: { actorUser: { select: { displayNameLo: true, displayNameEn: true } } },
  },
} satisfies Prisma.TaskInclude;

type TaskWithDetailInclude = Prisma.TaskGetPayload<{ include: typeof TASK_DETAIL_INCLUDE }>;

@Injectable()
export class TasksService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(PrivateStorageService) private readonly privateStorage: PrivateStorageService,
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
    @Inject(DocumentsService) private readonly documentsService: DocumentsService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  isSuperAdmin(auth: AuthContext): boolean {
    return auth.roleCodes.includes('SUPER_ADMIN');
  }

  /**
   * Builds Prisma Project visibility predicate respecting department scopes, member rosters,
   * and restricted-project isolation so unauthorized users never see restricted or cross-dept projects.
   */
  buildProjectScopeWhere(
    auth: AuthContext,
    permissionCode = 'tasks:item:view',
    requestedDepartmentId?: string,
  ): { appliedScope: DataScope; whereClause: Prisma.ProjectWhereInput } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );

    if (this.isSuperAdmin(auth)) {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          ...(requestedDepartmentId ? { departmentId: requestedDepartmentId } : {}),
        },
      };
    }

    const membershipOrCondition: Prisma.ProjectWhereInput[] = [
      { ownerUserId: auth.userId },
      { members: { some: { userId: auth.userId } } },
      { tasks: { some: { deletedAt: null, assignees: { some: { userId: auth.userId } } } } },
      ...(auth.employeeId
        ? [
            { members: { some: { employeeId: auth.employeeId } } },
            {
              tasks: {
                some: { deletedAt: null, assignees: { some: { employeeId: auth.employeeId } } },
              },
            },
          ]
        : []),
    ];

    if (appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          ...(requestedDepartmentId ? { departmentId: requestedDepartmentId } : {}),
          OR: [{ isRestricted: false }, ...membershipOrCondition],
        },
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          departmentId: { in: allowedDepartmentIds ?? [] },
          OR: [{ isRestricted: false }, ...membershipOrCondition],
        },
      };
    }

    return {
      appliedScope,
      whereClause: {
        deletedAt: null,
        OR: membershipOrCondition,
      },
    };
  }

  /**
   * Builds Prisma Task visibility predicate respecting department scope, project restrictions,
   * and personal/team task assignments.
   */
  buildTaskScopeWhere(
    auth: AuthContext,
    permissionCode = 'tasks:item:view',
    requestedDepartmentId?: string,
  ): { appliedScope: DataScope; whereClause: Prisma.TaskWhereInput } {
    const { appliedScope, allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      permissionCode,
      requestedDepartmentId,
    );

    if (this.isSuperAdmin(auth)) {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          ...(requestedDepartmentId ? { departmentId: requestedDepartmentId } : {}),
        },
      };
    }

    const directTaskParticipation: Prisma.TaskWhereInput[] = [
      { createdByUserId: auth.userId },
      { assignees: { some: { userId: auth.userId } } },
      { project: { ownerUserId: auth.userId } },
      { project: { members: { some: { userId: auth.userId } } } },
      ...(auth.employeeId
        ? [
            { assignees: { some: { employeeId: auth.employeeId } } },
            { subtasks: { some: { assigneeEmployeeId: auth.employeeId } } },
            { project: { members: { some: { employeeId: auth.employeeId } } } },
          ]
        : []),
    ];

    if (appliedScope === 'GLOBAL') {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          ...(requestedDepartmentId ? { departmentId: requestedDepartmentId } : {}),
          OR: [
            { projectId: null },
            { project: { isRestricted: false } },
            ...directTaskParticipation,
          ],
        },
      };
    }

    if (appliedScope === 'DEPARTMENT') {
      return {
        appliedScope,
        whereClause: {
          deletedAt: null,
          departmentId: { in: allowedDepartmentIds ?? [] },
          OR: [
            { projectId: null },
            { project: { isRestricted: false } },
            ...directTaskParticipation,
          ],
        },
      };
    }

    return {
      appliedScope,
      whereClause: {
        deletedAt: null,
        OR: directTaskParticipation,
      },
    };
  }

  async assertCanAccessProject(
    auth: AuthContext,
    projectId: string,
    permissionCode = 'tasks:item:view',
  ): Promise<ProjectWithInclude> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: PROJECT_ROW_INCLUDE,
    });
    if (!project) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Project not found.',
      });
    }

    const grant = this.scopeAuth.getGrant(auth, permissionCode);
    if (this.isSuperAdmin(auth)) return project;

    const isMemberOrOwner =
      project.ownerUserId === auth.userId ||
      project.members.some(
        (m) => m.userId === auth.userId || (auth.employeeId && m.employeeId === auth.employeeId),
      );

    let hasAssignedTaskInProject = false;
    if (!isMemberOrOwner) {
      const assignedTaskCount = await this.prisma.task.count({
        where: {
          projectId: project.id,
          deletedAt: null,
          OR: [
            { createdByUserId: auth.userId },
            { assignees: { some: { userId: auth.userId } } },
            ...(auth.employeeId ? [{ assignees: { some: { employeeId: auth.employeeId } } }] : []),
          ],
        },
      });
      hasAssignedTaskInProject = assignedTaskCount > 0;
    }

    const hasExplicitTeamAccess = isMemberOrOwner || hasAssignedTaskInProject;

    if (project.isRestricted && !hasExplicitTeamAccess) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        messageKey: 'tasks.messages.projectUnauthorized',
        message: 'You are not authorized to access this restricted project.',
      });
    }

    if (grant.dataScope === 'GLOBAL') return project;

    if (grant.dataScope === 'DEPARTMENT') {
      if (!grant.departmentScopeIds.includes(project.departmentId) && !hasExplicitTeamAccess) {
        throw new ForbiddenException({
          code: 'PROJECT_ACCESS_DENIED',
          messageKey: 'tasks.messages.projectUnauthorized',
          message: 'Cannot access projects outside your department scope.',
        });
      }
      return project;
    }

    if (!hasExplicitTeamAccess) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        messageKey: 'tasks.messages.projectUnauthorized',
        message: 'You are not a member of this project.',
      });
    }

    return project;
  }

  private async loadTaskWithAcl(
    auth: AuthContext,
    taskId: string,
    permissionCode = 'tasks:item:view',
  ): Promise<TaskWithDetailInclude> {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      include: TASK_DETAIL_INCLUDE,
    });
    if (!task) {
      throw new NotFoundException({
        code: 'TASK_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Task not found.',
      });
    }

    const grant = this.scopeAuth.getGrant(auth, permissionCode);
    if (this.isSuperAdmin(auth)) return task;

    const isParticipant =
      task.createdByUserId === auth.userId ||
      task.assignees.some(
        (a) => a.userId === auth.userId || (auth.employeeId && a.employeeId === auth.employeeId),
      ) ||
      (auth.employeeId
        ? task.subtasks.some((s) => s.assigneeEmployeeId === auth.employeeId)
        : false);

    if (task.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: task.projectId, deletedAt: null },
        include: { members: { select: { userId: true, employeeId: true } } },
      });
      if (proj) {
        const isProjMember =
          proj.ownerUserId === auth.userId ||
          proj.members.some(
            (m) =>
              m.userId === auth.userId || (auth.employeeId && m.employeeId === auth.employeeId),
          );
        if (proj.isRestricted && !isParticipant && !isProjMember) {
          throw new ForbiddenException({
            code: 'PROJECT_ACCESS_DENIED',
            messageKey: 'tasks.messages.projectUnauthorized',
            message: 'You are not authorized to access tasks in this restricted project.',
          });
        }
        if (isProjMember || isParticipant) return task;
      }
    }

    if (grant.dataScope === 'GLOBAL') return task;

    if (grant.dataScope === 'DEPARTMENT') {
      if (grant.departmentScopeIds.includes(task.departmentId) || isParticipant) {
        return task;
      }
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.crossDepartmentDenied',
        message: 'Cannot access tasks outside your department scope.',
      });
    }

    if (!isParticipant) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.assignedScopeDenied',
        message: 'You can only access tasks assigned to or created by you.',
      });
    }

    return task;
  }

  toProjectRowDto(p: ProjectWithInclude, now = new Date()): ProjectRowDto {
    const totalTasks = p.tasks.length;
    const completedTasks = p.tasks.filter(
      (t) => t.status.category === TaskStatusCategory.COMPLETED,
    ).length;
    const overdueTasks = p.tasks.filter(
      (t) => t.status.category !== TaskStatusCategory.COMPLETED && t.dueAtUtc && t.dueAtUtc < now,
    ).length;
    const progressPct =
      totalTasks > 0
        ? Math.round(p.tasks.reduce((sum, t) => sum + t.progressPct, 0) / totalTasks)
        : p.status === 'COMPLETED'
          ? 100
          : 0;

    return {
      id: p.id,
      code: p.code,
      nameLo: p.nameLo,
      nameEn: p.nameEn,
      descriptionLo: p.descriptionLo,
      descriptionEn: p.descriptionEn,
      departmentId: p.departmentId,
      departmentCode: p.department.code,
      departmentNameLo: p.department.nameLo,
      departmentNameEn: p.department.nameEn,
      ownerUserId: p.ownerUserId,
      ownerNameLo: p.ownerUser.displayNameLo,
      ownerNameEn: p.ownerUser.displayNameEn,
      status: p.status,
      startDate: p.startDate.toISOString().slice(0, 10),
      targetDate: p.targetDate ? p.targetDate.toISOString().slice(0, 10) : null,
      isRestricted: p.isRestricted,
      memberCount: p.members.length,
      totalTasks,
      completedTasks,
      overdueTasks,
      progressPct,
      members: p.members.map((m) => ({
        id: m.id,
        employeeId: m.employeeId,
        userId: m.userId,
        employeeCode: m.employee.employeeCode,
        fullNameLo: m.employee.fullNameLo,
        fullNameEn: m.employee.fullNameEn,
        departmentCode: m.employee.department.code,
        role: m.role,
        createdAtUtc: m.createdAt.toISOString(),
      })),
      createdAtUtc: p.createdAt.toISOString(),
    };
  }

  toTaskRowDto(t: TaskWithRowInclude, now = new Date()): TaskRowDto {
    const isCompleted = t.status.category === TaskStatusCategory.COMPLETED;
    return {
      id: t.id,
      taskCode: t.taskCode,
      projectId: t.projectId,
      projectCode: t.project?.code ?? null,
      projectNameLo: t.project?.nameLo ?? null,
      projectNameEn: t.project?.nameEn ?? null,
      departmentId: t.departmentId,
      departmentCode: t.department.code,
      departmentNameLo: t.department.nameLo,
      departmentNameEn: t.department.nameEn,
      linkedDocumentId: t.linkedDocumentId,
      statusId: t.statusId,
      statusCode: t.status.code,
      statusNameLo: t.status.nameLo,
      statusNameEn: t.status.nameEn,
      statusCategory: t.status.category,
      statusColorHex: t.status.colorHex,
      titleLo: t.titleLo,
      titleEn: t.titleEn,
      descriptionLo: t.descriptionLo,
      descriptionEn: t.descriptionEn,
      priority: t.priority,
      progressPct: t.progressPct,
      startAtUtc: t.startAtUtc.toISOString(),
      dueAtUtc: t.dueAtUtc ? t.dueAtUtc.toISOString() : null,
      dueDateLocal: t.dueAtUtc ? toVientianeDateString(t.dueAtUtc) : null,
      completedAtUtc: t.completedAtUtc ? t.completedAtUtc.toISOString() : null,
      isOverdue: Boolean(!isCompleted && t.dueAtUtc && t.dueAtUtc < now),
      createdByUserId: t.createdByUserId,
      createdByNameLo: t.createdByUser.displayNameLo,
      createdByNameEn: t.createdByUser.displayNameEn,
      recurrenceRule: t.recurrenceRule,
      recurrenceInterval: t.recurrenceInterval,
      recurrenceEndDate: t.recurrenceEndDate
        ? t.recurrenceEndDate.toISOString().slice(0, 10)
        : null,
      parentRecurringTaskId: t.parentRecurringTaskId,
      sortOrder: t.sortOrder,
      assignees: t.assignees.map((a) => ({
        employeeId: a.employeeId,
        userId: a.userId,
        employeeCode: a.employee.employeeCode,
        fullNameLo: a.employee.fullNameLo,
        fullNameEn: a.employee.fullNameEn,
        departmentCode: a.employee.department.code,
        isLead: a.isLead,
        assignedAtUtc: a.assignedAtUtc.toISOString(),
      })),
      subtasksTotal: t.subtasks.length,
      subtasksCompleted: t.subtasks.filter((s) => s.isCompleted).length,
      blockedByCount: t.dependencies.length,
      blocksCount: t.dependents.length,
      commentCount: t.comments.length,
      attachmentCount: t.attachments.length,
      createdAtUtc: t.createdAt.toISOString(),
      updatedAtUtc: t.updatedAt.toISOString(),
    };
  }

  private toTaskDetailDto(auth: AuthContext, t: TaskWithDetailInclude): TaskDetailDto {
    const base = this.toTaskRowDto(t);
    const dependencies: TaskDependencyLinkDto[] = t.dependencies.map((d) => ({
      id: d.id,
      taskId: d.taskId,
      dependsOnTaskId: d.dependsOnTaskId,
      relatedTaskId: d.dependsOnTask.id,
      relatedTaskCode: d.dependsOnTask.taskCode,
      relatedTitleLo: d.dependsOnTask.titleLo,
      relatedTitleEn: d.dependsOnTask.titleEn,
      relatedStatusCode: d.dependsOnTask.status.code,
      relatedStatusCategory: d.dependsOnTask.status.category,
      dependencyType: d.dependencyType,
      createdAtUtc: d.createdAt.toISOString(),
    }));
    const dependents: TaskDependencyLinkDto[] = t.dependents.map((d) => ({
      id: d.id,
      taskId: d.taskId,
      dependsOnTaskId: d.dependsOnTaskId,
      relatedTaskId: d.task.id,
      relatedTaskCode: d.task.taskCode,
      relatedTitleLo: d.task.titleLo,
      relatedTitleEn: d.task.titleEn,
      relatedStatusCode: d.task.status.code,
      relatedStatusCategory: d.task.status.category,
      dependencyType: d.dependencyType,
      createdAtUtc: d.createdAt.toISOString(),
    }));

    return {
      ...base,
      subtasks: t.subtasks.map((s) => ({
        id: s.id,
        taskId: s.taskId,
        titleLo: s.titleLo,
        titleEn: s.titleEn,
        isCompleted: s.isCompleted,
        assigneeEmployeeId: s.assigneeEmployeeId,
        assigneeNameLo: s.assigneeEmployee?.fullNameLo ?? null,
        assigneeNameEn: s.assigneeEmployee?.fullNameEn ?? null,
        completedByUserId: s.completedByUserId,
        completedAtUtc: s.completedAtUtc ? s.completedAtUtc.toISOString() : null,
        sortOrder: s.sortOrder,
      })),
      dependencies,
      dependents,
      comments: t.comments.map((c) => ({
        id: c.id,
        taskId: c.taskId,
        authorUserId: c.authorUserId,
        authorNameLo: c.authorUser.displayNameLo,
        authorNameEn: c.authorUser.displayNameEn,
        body: c.body,
        createdAtUtc: c.createdAt.toISOString(),
      })),
      attachments: t.attachments.map((a) => ({
        id: a.id,
        taskId: a.taskId,
        fileObjectId: a.fileObjectId,
        label: a.label,
        originalName: a.fileObject.originalName,
        mimeType: a.fileObject.mimeType,
        sizeBytes: a.fileObject.sizeBytes,
        uploadedByUserId: a.uploadedByUserId,
        uploadedByNameLo: a.uploadedByUser.displayNameLo,
        uploadedByNameEn: a.uploadedByUser.displayNameEn,
        createdAtUtc: a.createdAt.toISOString(),
      })),
      activities: t.activities.map((act) => ({
        id: act.id,
        taskId: act.taskId,
        actorUserId: act.actorUserId,
        actorNameLo: act.actorUser?.displayNameLo ?? null,
        actorNameEn: act.actorUser?.displayNameEn ?? null,
        actionType: act.actionType as TaskActivityActionDto,
        fieldName: act.fieldName,
        oldValue: act.oldValue,
        newValue: act.newValue,
        summaryLo: act.summaryLo,
        summaryEn: act.summaryEn,
        createdAtUtc: act.createdAt.toISOString(),
      })),
      canCallerEdit: auth.permissionMap.has('tasks:item:update'),
      canCallerAssign: auth.permissionMap.has('tasks:item:assign'),
      canCallerDelete: auth.permissionMap.has('tasks:item:delete'),
    };
  }

  private async nextCode(
    tx: Prisma.TransactionClient,
    kind: 'PRJ' | 'TSK',
    year: number,
  ): Promise<string> {
    const lockId = kind === 'PRJ' ? 71101 : 71102;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockId})`;
    const prefix = `${kind}-${year}-`;
    if (kind === 'PRJ') {
      const latest = await tx.project.findFirst({
        where: { code: { startsWith: prefix } },
        orderBy: { code: 'desc' },
        select: { code: true },
      });
      const lastSeq = latest ? Number(latest.code.split('-').pop() ?? 0) : 0;
      const nextSeq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
      return `${prefix}${String(nextSeq).padStart(4, '0')}`;
    }
    const latest = await tx.task.findFirst({
      where: { taskCode: { startsWith: prefix } },
      orderBy: { taskCode: 'desc' },
      select: { taskCode: true },
    });
    const lastSeq = latest ? Number(latest.taskCode.split('-').pop() ?? 0) : 0;
    const nextSeq = Number.isFinite(lastSeq) ? lastSeq + 1 : 1;
    return `${prefix}${String(nextSeq).padStart(5, '0')}`;
  }

  private async resolveEmployeesWithUsers(
    tx: Prisma.TransactionClient,
    employeeIds: string[],
  ): Promise<Array<{ id: string; userId: string | null }>> {
    if (employeeIds.length === 0) return [];
    const unique = Array.from(new Set(employeeIds));
    const rows = await tx.employee.findMany({
      where: { id: { in: unique }, deletedAt: null },
      select: { id: true, user: { select: { id: true, isActive: true } } },
    });
    if (rows.length !== unique.length) {
      throw new BadRequestException({
        code: 'EMPLOYEE_NOT_FOUND',
        messageKey: 'errors.hr.employeeNotFound',
        message: 'One or more selected employees were not found.',
      });
    }
    return rows.map((r) => ({ id: r.id, userId: r.user?.isActive ? r.user.id : null }));
  }

  // ==================== Configurable Task Statuses ====================

  async listStatuses(): Promise<TaskStatusConfigDto[]> {
    const rows = await this.prisma.taskStatusConfig.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
    return rows.map((s) => ({
      id: s.id,
      code: s.code,
      nameLo: s.nameLo,
      nameEn: s.nameEn,
      category: s.category,
      colorHex: s.colorHex,
      sortOrder: s.sortOrder,
      isDefault: s.isDefault,
      isSystem: s.isSystem,
      isActive: s.isActive,
    }));
  }

  async createStatus(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskStatusConfigDto> {
    const dto = createTaskStatusSchema.parse(rawBody);
    const existing = await this.prisma.taskStatusConfig.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException({
        code: 'TASK_STATUS_CODE_EXISTS',
        messageKey: 'errors.common.conflict',
        message: `Task status code ${dto.code} already exists.`,
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.taskStatusConfig.updateMany({ data: { isDefault: false } });
      }
      const row = await tx.taskStatusConfig.create({
        data: {
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          category: dto.category,
          colorHex: dto.colorHex,
          sortOrder: dto.sortOrder,
          isDefault: dto.isDefault,
          isSystem: false,
          isActive: true,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'CREATE',
          entityType: 'TaskStatusConfig',
          entityId: row.id,
          correlationId,
          metadataJson: { code: row.code, category: row.category },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M06', event: 'task.statusConfig.changed' });
    return {
      id: created.id,
      code: created.code,
      nameLo: created.nameLo,
      nameEn: created.nameEn,
      category: created.category,
      colorHex: created.colorHex,
      sortOrder: created.sortOrder,
      isDefault: created.isDefault,
      isSystem: created.isSystem,
      isActive: created.isActive,
    };
  }

  async updateStatus(
    auth: AuthContext,
    statusId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskStatusConfigDto> {
    const dto = updateTaskStatusSchema.parse(rawBody);
    const existing = await this.prisma.taskStatusConfig.findUnique({ where: { id: statusId } });
    if (!existing) {
      throw new NotFoundException({
        code: 'TASK_STATUS_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Task status configuration not found.',
      });
    }
    if (dto.isActive === false && existing.isDefault) {
      throw new BadRequestException({
        code: 'CANNOT_DISABLE_DEFAULT_STATUS',
        messageKey: 'errors.common.validationFailed',
        message: 'Cannot deactivate the default task status.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.taskStatusConfig.updateMany({ data: { isDefault: false } });
      }
      const row = await tx.taskStatusConfig.update({
        where: { id: statusId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.colorHex !== undefined ? { colorHex: dto.colorHex } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'UPDATE',
          entityType: 'TaskStatusConfig',
          entityId: row.id,
          correlationId,
          metadataJson: { code: row.code, category: row.category },
        },
      });
      return row;
    });

    this.sseService.emit({ module: 'M06', event: 'task.statusConfig.changed' });
    return {
      id: updated.id,
      code: updated.code,
      nameLo: updated.nameLo,
      nameEn: updated.nameEn,
      category: updated.category,
      colorHex: updated.colorHex,
      sortOrder: updated.sortOrder,
      isDefault: updated.isDefault,
      isSystem: updated.isSystem,
      isActive: updated.isActive,
    };
  }

  // ==================== Projects & Team Assignment ====================

  async createProject(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ProjectRowDto> {
    const dto = createProjectSchema.parse(rawBody);
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'tasks:item:manage', dto.departmentId);

    const year = new Date().getUTCFullYear();
    const memberEmployeeIds = dto.members.map((m) => m.employeeId);
    if (auth.employeeId && !memberEmployeeIds.includes(auth.employeeId)) {
      memberEmployeeIds.push(auth.employeeId);
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const empMap = new Map(
        (await this.resolveEmployeesWithUsers(tx, memberEmployeeIds)).map((e) => [e.id, e.userId]),
      );
      const code = dto.code?.toUpperCase() ?? (await this.nextCode(tx, 'PRJ', year));

      const project = await tx.project.create({
        data: {
          code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          departmentId: dto.departmentId,
          ownerUserId: auth.userId,
          ownerEmployeeId: auth.employeeId,
          status: dto.status,
          startDate: new Date(`${dto.startDate}T00:00:00.000Z`),
          targetDate: dto.targetDate ? new Date(`${dto.targetDate}T00:00:00.000Z`) : null,
          isRestricted: dto.isRestricted,
        },
      });

      const roleByEmp = new Map(dto.members.map((m) => [m.employeeId, m.role]));
      if (auth.employeeId && !roleByEmp.has(auth.employeeId)) {
        roleByEmp.set(auth.employeeId, 'LEAD');
      }

      for (const [empId, role] of roleByEmp.entries()) {
        await tx.projectMember.create({
          data: {
            projectId: project.id,
            employeeId: empId,
            userId: empMap.get(empId) ?? null,
            role,
            addedByUserId: auth.userId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'CREATE',
          entityType: 'Project',
          entityId: project.id,
          correlationId,
          metadataJson: { code: project.code, departmentId: project.departmentId },
        },
      });

      return tx.project.findUniqueOrThrow({
        where: { id: project.id },
        include: PROJECT_ROW_INCLUDE,
      });
    });

    for (const m of created.members) {
      if (m.userId && m.userId !== auth.userId) {
        await this.notificationsService.createForUser({
          userId: m.userId,
          moduleCode: 'M06',
          titleLo: `ທ່ານຖືກເພີ່ມເຂົ້າທີມໂຄງການ ${created.code}`,
          titleEn: `Added to project ${created.code}`,
          messageLo: `${created.nameLo} (${created.department.code})`,
          messageEn: `${created.nameEn} (${created.department.code})`,
          linkRoute: `/tasks?projectId=${created.id}`,
        });
      }
    }

    this.sseService.emit({
      module: 'M06',
      event: 'project.created',
      departmentId: dto.departmentId,
    });
    return this.toProjectRowDto(created);
  }

  async getProjectDetail(auth: AuthContext, projectId: string): Promise<ProjectRowDto> {
    const project = await this.assertCanAccessProject(auth, projectId, 'tasks:item:view');
    return this.toProjectRowDto(project);
  }

  async updateProject(
    auth: AuthContext,
    projectId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ProjectRowDto> {
    const dto = updateProjectSchema.parse(rawBody);
    await this.assertCanAccessProject(auth, projectId, 'tasks:item:manage');

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.project.update({
        where: { id: projectId },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.startDate !== undefined
            ? { startDate: new Date(`${dto.startDate}T00:00:00.000Z`) }
            : {}),
          ...(dto.targetDate !== undefined
            ? { targetDate: dto.targetDate ? new Date(`${dto.targetDate}T00:00:00.000Z`) : null }
            : {}),
          ...(dto.isRestricted !== undefined ? { isRestricted: dto.isRestricted } : {}),
        },
        include: PROJECT_ROW_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'UPDATE',
          entityType: 'Project',
          entityId: p.id,
          correlationId,
          metadataJson: { code: p.code, status: p.status },
        },
      });
      return p;
    });

    this.sseService.emit({
      module: 'M06',
      event: 'project.updated',
      departmentId: updated.departmentId,
    });
    return this.toProjectRowDto(updated);
  }

  async upsertProjectMembers(
    auth: AuthContext,
    projectId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<ProjectRowDto> {
    const dto = upsertProjectMembersSchema.parse(rawBody);
    const project = await this.assertCanAccessProject(auth, projectId, 'tasks:item:manage');
    const prevMemberIds = new Set(project.members.map((m) => m.employeeId));

    const updated = await this.prisma.$transaction(async (tx) => {
      const empMap = new Map(
        (
          await this.resolveEmployeesWithUsers(
            tx,
            dto.members.map((m) => m.employeeId),
          )
        ).map((e) => [e.id, e.userId]),
      );
      await tx.projectMember.deleteMany({ where: { projectId } });
      for (const m of dto.members) {
        await tx.projectMember.create({
          data: {
            projectId,
            employeeId: m.employeeId,
            userId: empMap.get(m.employeeId) ?? null,
            role: m.role,
            addedByUserId: auth.userId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'ASSIGN',
          entityType: 'ProjectMembers',
          entityId: projectId,
          correlationId,
          metadataJson: { memberCount: dto.members.length },
        },
      });

      return tx.project.findUniqueOrThrow({
        where: { id: projectId },
        include: PROJECT_ROW_INCLUDE,
      });
    });

    for (const m of updated.members) {
      if (!prevMemberIds.has(m.employeeId) && m.userId && m.userId !== auth.userId) {
        await this.notificationsService.createForUser({
          userId: m.userId,
          moduleCode: 'M06',
          titleLo: `ທ່ານຖືກເພີ່ມເຂົ້າທີມໂຄງການ ${updated.code}`,
          titleEn: `Added to project ${updated.code}`,
          messageLo: updated.nameLo,
          messageEn: updated.nameEn,
          linkRoute: `/tasks?projectId=${updated.id}`,
        });
      }
    }

    this.sseService.emit({ module: 'M06', event: 'project.members.updated' });
    return this.toProjectRowDto(updated);
  }

  // ==================== Tasks CRUD, Drag/Drop Status, Recurrence ====================

  async createTask(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = createTaskSchema.parse(rawBody);

    let resolvedDeptId = dto.departmentId ?? auth.departmentId ?? undefined;
    if (dto.projectId) {
      const proj = await this.assertCanAccessProject(auth, dto.projectId, 'tasks:item:view');
      resolvedDeptId = proj.departmentId;
    }

    if (!resolvedDeptId) {
      throw new BadRequestException({
        code: 'DEPARTMENT_REQUIRED',
        messageKey: 'errors.common.validationFailed',
        message: 'A target department is required when creating a task.',
      });
    }
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'tasks:item:create', resolvedDeptId);

    if (dto.linkedDocumentId) {
      await this.documentsService.verifyReadableDocumentForLink(auth, dto.linkedDocumentId);
    }

    if (dto.assigneeEmployeeIds.length > 0 && !auth.permissionMap.has('tasks:item:assign')) {
      const onlySelf =
        auth.employeeId &&
        dto.assigneeEmployeeIds.length === 1 &&
        dto.assigneeEmployeeIds[0] === auth.employeeId;
      if (!onlySelf) {
        throw new ForbiddenException({
          code: 'RBAC_PERMISSION_DENIED',
          messageKey: 'errors.rbac.denied',
          message: 'Missing tasks:item:assign permission to assign tasks to other employees.',
        });
      }
    }

    const startAtUtc = dto.startAtUtc ? new Date(dto.startAtUtc) : new Date();
    const dueAtUtc = dto.dueAtUtc ? new Date(dto.dueAtUtc) : null;
    if (dueAtUtc && dueAtUtc.getTime() < startAtUtc.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_TASK_DATE_RANGE',
        messageKey: 'errors.common.validationFailed',
        message: 'Due time cannot be earlier than start time.',
      });
    }

    const targetStatus = dto.statusId
      ? await this.prisma.taskStatusConfig.findFirst({
          where: { id: dto.statusId, isActive: true },
        })
      : await this.prisma.taskStatusConfig.findFirst({
          where: { isActive: true },
          orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
        });
    if (!targetStatus) {
      throw new BadRequestException({
        code: 'TASK_STATUS_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'No active task status found.',
      });
    }

    const year = new Date().getUTCFullYear();
    const subtaskAssigneeIds = dto.subtasks
      .map((s) => s.assigneeEmployeeId)
      .filter((id): id is string => Boolean(id));

    const empRows = await this.resolveEmployeesWithUsers(this.prisma, [
      ...dto.assigneeEmployeeIds,
      ...subtaskAssigneeIds,
    ]);
    const empUserMap = new Map(empRows.map((e) => [e.id, e.userId]));

    const createdId = await this.prisma.$transaction(
      async (tx) => {
        const taskCode = await this.nextCode(tx, 'TSK', year);

        const isDone = targetStatus.category === TaskStatusCategory.COMPLETED;
        const recurrenceEnd = dto.recurrenceEndDate
          ? new Date(`${dto.recurrenceEndDate}T00:00:00.000Z`)
          : null;
        const nextRecurrenceAtUtc =
          dto.recurrenceRule !== TaskRecurrenceRule.NONE
            ? computeNextRecurrenceDueUtc({
                currentDueUtc: dueAtUtc,
                fallbackStartUtc: startAtUtc,
                rule: dto.recurrenceRule,
                interval: dto.recurrenceInterval,
                recurrenceEndDate: recurrenceEnd,
              })
            : null;

        const task = await tx.task.create({
          data: {
            taskCode,
            projectId: dto.projectId ?? null,
            departmentId: resolvedDeptId!,
            linkedDocumentId: dto.linkedDocumentId ?? null,
            statusId: targetStatus.id,
            titleLo: dto.titleLo,
            titleEn: dto.titleEn,
            descriptionLo: dto.descriptionLo ?? null,
            descriptionEn: dto.descriptionEn ?? null,
            priority: dto.priority,
            progressPct: isDone ? 100 : dto.progressPct,
            startAtUtc,
            dueAtUtc,
            completedAtUtc: isDone ? new Date() : null,
            createdByUserId: auth.userId,
            createdByEmployeeId: auth.employeeId,
            recurrenceRule: dto.recurrenceRule,
            recurrenceInterval: dto.recurrenceInterval,
            recurrenceEndDate: recurrenceEnd,
            nextRecurrenceAtUtc,
          },
        });

        const uniqueAssignees = Array.from(new Set(dto.assigneeEmployeeIds));
        if (uniqueAssignees.length > 0) {
          await tx.taskAssignee.createMany({
            data: uniqueAssignees.map((empId) => ({
              taskId: task.id,
              employeeId: empId,
              userId: empUserMap.get(empId) ?? null,
              isLead: dto.leadEmployeeId === empId,
              assignedByUserId: auth.userId,
            })),
            skipDuplicates: true,
          });
        }

        if (dto.subtasks.length > 0) {
          await tx.taskSubtask.createMany({
            data: dto.subtasks.map((sub, i) => ({
              taskId: task.id,
              titleLo: sub.titleLo,
              titleEn: sub.titleEn,
              assigneeEmployeeId: sub.assigneeEmployeeId ?? null,
              sortOrder: i,
            })),
          });
        }

        await tx.taskActivity.create({
          data: {
            taskId: task.id,
            actorUserId: auth.userId,
            actionType: TaskActivityAction.CREATED,
            newValue: targetStatus.code,
            summaryLo: `ສ້າງໜ້າວຽກ ${task.taskCode} (${targetStatus.nameLo})`,
            summaryEn: `Created task ${task.taskCode} (${targetStatus.nameEn})`,
            correlationId,
          },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: auth.userId,
            actorRole: auth.roleCodes[0] ?? null,
            moduleCode: 'M06',
            action: 'CREATE',
            entityType: 'Task',
            entityId: task.id,
            correlationId,
            metadataJson: { taskCode: task.taskCode, projectId: task.projectId },
          },
        });

        return task.id;
      },
      { maxWait: 15000, timeout: 15000 },
    );

    const created = await this.prisma.task.findUniqueOrThrow({
      where: { id: createdId },
      include: TASK_DETAIL_INCLUDE,
    });

    for (const a of created.assignees) {
      if (a.userId && a.userId !== auth.userId) {
        await this.notificationsService.createForUser({
          userId: a.userId,
          moduleCode: 'M06',
          titleLo: `ທ່ານໄດ້ຮັບມອບໝາຍໜ້າວຽກ ${created.taskCode}`,
          titleEn: `Assigned to task ${created.taskCode}`,
          messageLo: created.titleLo,
          messageEn: created.titleEn,
          linkRoute: `/tasks?taskId=${created.id}`,
        });
      }
    }

    this.sseService.emit({
      module: 'M06',
      event: 'task.created',
      departmentId: created.departmentId,
    });
    return this.toTaskDetailDto(auth, created);
  }

  async getTaskDetail(auth: AuthContext, taskId: string): Promise<TaskDetailDto> {
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:view');
    return this.toTaskDetailDto(auth, task);
  }

  async updateTask(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = updateTaskSchema.parse(rawBody);
    const existing = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');

    if (dto.projectId !== undefined && dto.projectId !== null) {
      await this.assertCanAccessProject(auth, dto.projectId, 'tasks:item:view');
    }
    if (dto.linkedDocumentId) {
      await this.documentsService.verifyReadableDocumentForLink(auth, dto.linkedDocumentId);
    }

    const startAt = dto.startAtUtc ? new Date(dto.startAtUtc) : existing.startAtUtc;
    const dueAt =
      dto.dueAtUtc !== undefined
        ? dto.dueAtUtc
          ? new Date(dto.dueAtUtc)
          : null
        : existing.dueAtUtc;
    if (dueAt && dueAt.getTime() < startAt.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_TASK_DATE_RANGE',
        messageKey: 'errors.common.validationFailed',
        message: 'Due time cannot be earlier than start time.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const recRule = dto.recurrenceRule ?? existing.recurrenceRule;
      const recInterval = dto.recurrenceInterval ?? existing.recurrenceInterval;
      const recEnd =
        dto.recurrenceEndDate !== undefined
          ? dto.recurrenceEndDate
            ? new Date(`${dto.recurrenceEndDate}T00:00:00.000Z`)
            : null
          : existing.recurrenceEndDate;

      const row = await tx.task.update({
        where: { id: taskId },
        data: {
          ...(dto.projectId !== undefined ? { projectId: dto.projectId } : {}),
          ...(dto.linkedDocumentId !== undefined ? { linkedDocumentId: dto.linkedDocumentId } : {}),
          ...(dto.titleLo !== undefined ? { titleLo: dto.titleLo } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.progressPct !== undefined ? { progressPct: dto.progressPct } : {}),
          ...(dto.startAtUtc !== undefined ? { startAtUtc: startAt } : {}),
          ...(dto.dueAtUtc !== undefined ? { dueAtUtc: dueAt } : {}),
          recurrenceRule: recRule,
          recurrenceInterval: recInterval,
          recurrenceEndDate: recEnd,
          nextRecurrenceAtUtc:
            recRule !== TaskRecurrenceRule.NONE
              ? computeNextRecurrenceDueUtc({
                  currentDueUtc: dueAt,
                  fallbackStartUtc: startAt,
                  rule: recRule,
                  interval: recInterval,
                  recurrenceEndDate: recEnd,
                })
              : null,
        },
        include: TASK_DETAIL_INCLUDE,
      });

      const isProgressOnly =
        dto.progressPct !== undefined && dto.progressPct !== existing.progressPct;
      await tx.taskActivity.create({
        data: {
          taskId: row.id,
          actorUserId: auth.userId,
          actionType: isProgressOnly
            ? TaskActivityAction.PROGRESS_CHANGED
            : TaskActivityAction.UPDATED,
          fieldName: isProgressOnly ? 'progressPct' : 'details',
          oldValue: isProgressOnly ? String(existing.progressPct) : null,
          newValue: isProgressOnly ? String(row.progressPct) : null,
          summaryLo: isProgressOnly
            ? `ອັບເດດຄວາມຄືບໜ້າເປັນ ${row.progressPct}%`
            : `ອັບເດດລາຍລະອຽດໜ້າວຽກ ${row.taskCode}`,
          summaryEn: isProgressOnly
            ? `Updated progress to ${row.progressPct}%`
            : `Updated task ${row.taskCode} details`,
          correlationId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'UPDATE',
          entityType: 'Task',
          entityId: row.id,
          correlationId,
        },
      });

      return row;
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.updated',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async deleteTask(auth: AuthContext, taskId: string, correlationId: string): Promise<void> {
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:delete');
    await this.prisma.$transaction([
      this.prisma.task.update({
        where: { id: taskId },
        data: { deletedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'DELETE',
          entityType: 'Task',
          entityId: taskId,
          correlationId,
          metadataJson: { taskCode: task.taskCode },
        },
      }),
    ]);
    this.sseService.emit({ module: 'M06', event: 'task.deleted', departmentId: task.departmentId });
  }

  /**
   * Transitions task status cleanly (used by Kanban drag-and-drop and detail editor),
   * enforces dependency blockers, persists completedAtUtc & progress, and spawns next recurring occurrence.
   */
  async moveTaskStatus(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = moveTaskStatusSchema.parse(rawBody);
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');

    const targetStatus = await this.prisma.taskStatusConfig.findFirst({
      where: { id: dto.statusId, isActive: true },
    });
    if (!targetStatus) {
      throw new NotFoundException({
        code: 'TASK_STATUS_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Target task status is invalid or inactive.',
      });
    }

    // Validate task dependencies when moving forward or completing
    if (targetStatus.category !== TaskStatusCategory.TODO) {
      for (const dep of task.dependencies) {
        const predCategory = dep.dependsOnTask.status.category;
        if (
          dep.dependencyType === TaskDependencyType.FINISH_TO_START &&
          predCategory !== TaskStatusCategory.COMPLETED
        ) {
          throw new UnprocessableEntityException({
            code: 'TASK_DEPENDENCY_BLOCKED',
            messageKey: 'tasks.messages.dependencyBlockedError',
            message: `Task is blocked by FINISH_TO_START predecessor ${dep.dependsOnTask.taskCode}.`,
          });
        }
        if (
          dep.dependencyType === TaskDependencyType.START_TO_START &&
          predCategory === TaskStatusCategory.TODO
        ) {
          throw new UnprocessableEntityException({
            code: 'TASK_DEPENDENCY_BLOCKED',
            messageKey: 'tasks.messages.dependencyBlockedError',
            message: `Task cannot start until START_TO_START predecessor ${dep.dependsOnTask.taskCode} starts.`,
          });
        }
        if (
          dep.dependencyType === TaskDependencyType.FINISH_TO_FINISH &&
          targetStatus.category === TaskStatusCategory.COMPLETED &&
          predCategory !== TaskStatusCategory.COMPLETED
        ) {
          throw new UnprocessableEntityException({
            code: 'TASK_DEPENDENCY_BLOCKED',
            messageKey: 'tasks.messages.dependencyBlockedError',
            message: `Task cannot complete until FINISH_TO_FINISH predecessor ${dep.dependsOnTask.taskCode} completes.`,
          });
        }
      }
    }

    const now = new Date();
    const prevStatusCode = task.status.code;
    const prevCategory = task.status.category;
    const enteringCompleted =
      targetStatus.category === TaskStatusCategory.COMPLETED &&
      prevCategory !== TaskStatusCategory.COMPLETED;

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextProgress =
        targetStatus.category === TaskStatusCategory.COMPLETED
          ? 100
          : dto.progressPct !== undefined
            ? dto.progressPct
            : prevCategory === TaskStatusCategory.COMPLETED
              ? 80
              : task.progressPct;

      const updatedTask = await tx.task.update({
        where: { id: taskId },
        data: {
          statusId: targetStatus.id,
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          progressPct: nextProgress,
          completedAtUtc:
            targetStatus.category === TaskStatusCategory.COMPLETED
              ? (task.completedAtUtc ?? now)
              : null,
        },
        include: TASK_DETAIL_INCLUDE,
      });

      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.STATUS_CHANGED,
          fieldName: 'status',
          oldValue: prevStatusCode,
          newValue: targetStatus.code,
          summaryLo: `ປ່ຽນສະຖານະ ${prevStatusCode} -> ${targetStatus.nameLo}`,
          summaryEn: `Moved status ${prevStatusCode} -> ${targetStatus.nameEn}`,
          correlationId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'UPDATE',
          entityType: 'TaskStatus',
          entityId: taskId,
          correlationId,
          metadataJson: { from: prevStatusCode, to: targetStatus.code },
        },
      });

      if (enteringCompleted && task.recurrenceRule !== TaskRecurrenceRule.NONE) {
        await this.spawnNextRecurringOccurrenceTx(tx, task, auth.userId, correlationId);
      }

      return updatedTask;
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.status.changed',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  private async spawnNextRecurringOccurrenceTx(
    tx: Prisma.TransactionClient,
    completedTask: TaskWithDetailInclude,
    actorUserId: string,
    correlationId: string,
  ): Promise<string | null> {
    const existingChild = await tx.task.findFirst({
      where: { parentRecurringTaskId: completedTask.id, deletedAt: null },
      select: { id: true },
    });
    if (existingChild) return null;

    const nextDueUtc = computeNextRecurrenceDueUtc({
      currentDueUtc: completedTask.dueAtUtc,
      fallbackStartUtc: completedTask.startAtUtc,
      rule: completedTask.recurrenceRule,
      interval: completedTask.recurrenceInterval,
      recurrenceEndDate: completedTask.recurrenceEndDate,
    });
    if (!nextDueUtc) return null;

    const todoStatus = await tx.taskStatusConfig.findFirst({
      where: { category: TaskStatusCategory.TODO, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
    });
    if (!todoStatus) return null;

    const durationMs =
      completedTask.dueAtUtc &&
      completedTask.dueAtUtc.getTime() > completedTask.startAtUtc.getTime()
        ? completedTask.dueAtUtc.getTime() - completedTask.startAtUtc.getTime()
        : 24 * 60 * 60 * 1000;
    const nextStartUtc = new Date(nextDueUtc.getTime() - durationMs);
    const nextCode = await this.nextCode(tx, 'TSK', new Date().getUTCFullYear());

    const spawned = await tx.task.create({
      data: {
        taskCode: nextCode,
        projectId: completedTask.projectId,
        departmentId: completedTask.departmentId,
        linkedDocumentId: completedTask.linkedDocumentId,
        statusId: todoStatus.id,
        titleLo: completedTask.titleLo,
        titleEn: completedTask.titleEn,
        descriptionLo: completedTask.descriptionLo,
        descriptionEn: completedTask.descriptionEn,
        priority: completedTask.priority,
        progressPct: 0,
        startAtUtc: nextStartUtc,
        dueAtUtc: nextDueUtc,
        createdByUserId: completedTask.createdByUserId,
        createdByEmployeeId: completedTask.createdByEmployeeId,
        recurrenceRule: completedTask.recurrenceRule,
        recurrenceInterval: completedTask.recurrenceInterval,
        recurrenceEndDate: completedTask.recurrenceEndDate,
        parentRecurringTaskId: completedTask.id,
      },
    });

    for (const a of completedTask.assignees) {
      await tx.taskAssignee.create({
        data: {
          taskId: spawned.id,
          employeeId: a.employeeId,
          userId: a.userId,
          isLead: a.isLead,
          assignedByUserId: actorUserId,
        },
      });
    }

    for (const sub of completedTask.subtasks) {
      await tx.taskSubtask.create({
        data: {
          taskId: spawned.id,
          titleLo: sub.titleLo,
          titleEn: sub.titleEn,
          assigneeEmployeeId: sub.assigneeEmployeeId,
          sortOrder: sub.sortOrder,
          isCompleted: false,
        },
      });
    }

    await tx.taskActivity.createMany({
      data: [
        {
          taskId: completedTask.id,
          actorUserId,
          actionType: TaskActivityAction.RECURRENCE_SPAWNED,
          newValue: spawned.taskCode,
          summaryLo: `ສ້າງໜ້າວຽກປະຈຳຮອບຖັດໄປ ${spawned.taskCode} ອັດຕະໂນມັດ`,
          summaryEn: `Spawned next recurring task ${spawned.taskCode}`,
          correlationId,
        },
        {
          taskId: spawned.id,
          actorUserId,
          actionType: TaskActivityAction.CREATED,
          newValue: todoStatus.code,
          summaryLo: `ສ້າງຈາກຮອບວຽກປະຈຳຂອງ ${completedTask.taskCode}`,
          summaryEn: `Auto-created from recurring task ${completedTask.taskCode}`,
          correlationId,
        },
      ],
    });

    return spawned.id;
  }

  async assignTask(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = assignTaskSchema.parse(rawBody);
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:assign');
    const prevAssigneeIds = new Set(task.assignees.map((a) => a.employeeId));

    const updated = await this.prisma.$transaction(async (tx) => {
      const empRows = await this.resolveEmployeesWithUsers(
        tx,
        dto.assignees.map((a) => a.employeeId),
      );
      const empUserMap = new Map(empRows.map((e) => [e.id, e.userId]));

      await tx.taskAssignee.deleteMany({ where: { taskId } });
      const seen = new Set<string>();
      for (const a of dto.assignees) {
        if (seen.has(a.employeeId)) continue;
        seen.add(a.employeeId);
        await tx.taskAssignee.create({
          data: {
            taskId,
            employeeId: a.employeeId,
            userId: empUserMap.get(a.employeeId) ?? null,
            isLead: a.isLead,
            assignedByUserId: auth.userId,
          },
        });
      }

      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.ASSIGNED,
          newValue: String(seen.size),
          summaryLo: `ປັບປຸງຜູ້ຮັບຜິດຊອບໜ້າວຽກ (${seen.size} ຄົນ)`,
          summaryEn: `Updated task assignees (${seen.size})`,
          correlationId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'ASSIGN',
          entityType: 'Task',
          entityId: taskId,
          correlationId,
          metadataJson: { assigneeCount: seen.size },
        },
      });

      return tx.task.findUniqueOrThrow({
        where: { id: taskId },
        include: TASK_DETAIL_INCLUDE,
      });
    });

    for (const a of updated.assignees) {
      if (!prevAssigneeIds.has(a.employeeId) && a.userId && a.userId !== auth.userId) {
        await this.notificationsService.createForUser({
          userId: a.userId,
          moduleCode: 'M06',
          titleLo: `ທ່ານໄດ້ຮັບມອບໝາຍໜ້າວຽກ ${updated.taskCode}`,
          titleEn: `Assigned to task ${updated.taskCode}`,
          messageLo: updated.titleLo,
          messageEn: updated.titleEn,
          linkRoute: `/tasks?taskId=${updated.id}`,
        });
      }
    }

    this.sseService.emit({
      module: 'M06',
      event: 'task.assigned',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  // ==================== Subtasks, Dependencies, Comments, Attachments ====================

  async addSubtask(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = createTaskSubtaskSchema.parse(rawBody);
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.assigneeEmployeeId) {
        await this.resolveEmployeesWithUsers(tx, [dto.assigneeEmployeeId]);
      }
      await tx.taskSubtask.create({
        data: {
          taskId,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          assigneeEmployeeId: dto.assigneeEmployeeId ?? null,
          sortOrder: task.subtasks.length,
        },
      });

      const allSubs = await tx.taskSubtask.findMany({ where: { taskId } });
      if (task.status.category !== TaskStatusCategory.COMPLETED && allSubs.length > 0) {
        const doneCount = allSubs.filter((s) => s.isCompleted).length;
        await tx.task.update({
          where: { id: taskId },
          data: { progressPct: Math.round((doneCount / allSubs.length) * 100) },
        });
      }

      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.SUBTASK_ADDED,
          summaryLo: `ເພີ່ມລາຍການຍ່ອຍ: ${dto.titleLo}`,
          summaryEn: `Added subtask: ${dto.titleEn}`,
          correlationId,
        },
      });

      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.subtask.added',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async toggleSubtask(
    auth: AuthContext,
    taskId: string,
    subtaskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = toggleTaskSubtaskSchema.parse(rawBody);
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');
    const targetSub = task.subtasks.find((s) => s.id === subtaskId);
    if (!targetSub) {
      throw new NotFoundException({
        code: 'SUBTASK_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Subtask not found.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.taskSubtask.update({
        where: { id: subtaskId },
        data: {
          isCompleted: dto.isCompleted,
          completedByUserId: dto.isCompleted ? auth.userId : null,
          completedAtUtc: dto.isCompleted ? new Date() : null,
        },
      });

      const allSubs = await tx.taskSubtask.findMany({ where: { taskId } });
      if (task.status.category !== TaskStatusCategory.COMPLETED && allSubs.length > 0) {
        const doneCount = allSubs.filter((s) => s.isCompleted).length;
        await tx.task.update({
          where: { id: taskId },
          data: { progressPct: Math.round((doneCount / allSubs.length) * 100) },
        });
      }

      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.SUBTASK_TOGGLED,
          oldValue: String(targetSub.isCompleted),
          newValue: String(dto.isCompleted),
          summaryLo: `${dto.isCompleted ? 'ສຳເລັດ' : 'ເປີດຄືນ'} ລາຍການຍ່ອຍ: ${targetSub.titleLo}`,
          summaryEn: `${dto.isCompleted ? 'Completed' : 'Reopened'} subtask: ${targetSub.titleEn}`,
          correlationId,
        },
      });

      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.subtask.toggled',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async addDependency(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = addTaskDependencySchema.parse(rawBody);
    await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');
    const predTask = await this.loadTaskWithAcl(auth, dto.dependsOnTaskId, 'tasks:item:view');

    const existingDuplicate = await this.prisma.taskDependency.findUnique({
      where: { taskId_dependsOnTaskId: { taskId, dependsOnTaskId: dto.dependsOnTaskId } },
    });
    if (existingDuplicate) {
      throw new ConflictException({
        code: 'DEPENDENCY_ALREADY_EXISTS',
        messageKey: 'errors.common.conflict',
        message: 'This task dependency already exists.',
      });
    }

    const allEdges = await this.prisma.taskDependency.findMany({
      select: { taskId: true, dependsOnTaskId: true },
    });
    if (hasDependencyCycle(allEdges, taskId, dto.dependsOnTaskId)) {
      throw new UnprocessableEntityException({
        code: 'TASK_DEPENDENCY_CYCLE',
        messageKey: 'tasks.messages.dependencyCycleError',
        message: 'Cannot add dependency because it creates a circular dependency cycle.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.taskDependency.create({
        data: {
          taskId,
          dependsOnTaskId: dto.dependsOnTaskId,
          dependencyType: dto.dependencyType,
          createdByUserId: auth.userId,
        },
      });
      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.DEPENDENCY_ADDED,
          newValue: predTask.taskCode,
          summaryLo: `ເພີ່ມການຂຶ້ນກັບໜ້າວຽກກ່ອນໜ້າ ${predTask.taskCode}`,
          summaryEn: `Added dependency on ${predTask.taskCode} (${dto.dependencyType})`,
          correlationId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M06',
          action: 'UPDATE',
          entityType: 'TaskDependency',
          entityId: taskId,
          correlationId,
          metadataJson: { dependsOnTaskId: dto.dependsOnTaskId, type: dto.dependencyType },
        },
      });
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.dependency.added',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async removeDependency(
    auth: AuthContext,
    taskId: string,
    depId: string,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');
    const dep = await this.prisma.taskDependency.findFirst({
      where: { id: depId, taskId },
      include: { dependsOnTask: { select: { taskCode: true } } },
    });
    if (!dep) {
      throw new NotFoundException({
        code: 'DEPENDENCY_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Task dependency not found.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.taskDependency.delete({ where: { id: depId } });
      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.DEPENDENCY_REMOVED,
          oldValue: dep.dependsOnTask.taskCode,
          summaryLo: `ລຶບການຂຶ້ນກັບໜ້າວຽກ ${dep.dependsOnTask.taskCode}`,
          summaryEn: `Removed dependency on ${dep.dependsOnTask.taskCode}`,
          correlationId,
        },
      });
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.dependency.removed',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async addComment(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = createTaskCommentSchema.parse(rawBody);
    const task = await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.taskComment.create({
        data: {
          taskId,
          authorUserId: auth.userId,
          body: dto.body,
        },
      });
      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.COMMENTED,
          summaryLo: `ສະແດງຄຳເຫັນ: ${dto.body.slice(0, 80)}`,
          summaryEn: `Commented: ${dto.body.slice(0, 80)}`,
          correlationId,
        },
      });
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    const notifyUsers = new Set<string>();
    if (task.createdByUserId !== auth.userId) notifyUsers.add(task.createdByUserId);
    for (const a of task.assignees) {
      if (a.userId && a.userId !== auth.userId) notifyUsers.add(a.userId);
    }
    for (const uid of notifyUsers) {
      await this.notificationsService.createForUser({
        userId: uid,
        moduleCode: 'M06',
        titleLo: `ຄຳເຫັນໃໝ່ໃນໜ້າວຽກ ${task.taskCode}`,
        titleEn: `New comment on task ${task.taskCode}`,
        messageLo: `${auth.displayNameLo}: ${dto.body.slice(0, 120)}`,
        messageEn: `${auth.displayNameEn}: ${dto.body.slice(0, 120)}`,
        linkRoute: `/tasks?taskId=${task.id}`,
      });
    }

    this.sseService.emit({
      module: 'M06',
      event: 'task.commented',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async addAttachment(
    auth: AuthContext,
    taskId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<TaskDetailDto> {
    const dto = addTaskAttachmentSchema.parse(rawBody);
    await this.loadTaskWithAcl(auth, taskId, 'tasks:item:update');

    const fileObj = await this.prisma.fileObject.findUnique({ where: { id: dto.fileObjectId } });
    if (!fileObj || fileObj.status !== FileObjectStatus.ACTIVE) {
      throw new BadRequestException({
        code: 'FILE_OBJECT_NOT_CONFIRMED',
        messageKey: 'errors.common.validationFailed',
        message: 'Uploaded attachment must be confirmed in private storage first.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.taskAttachment.create({
        data: {
          taskId,
          fileObjectId: fileObj.id,
          label: dto.label,
          uploadedByUserId: auth.userId,
        },
      });
      await tx.taskActivity.create({
        data: {
          taskId,
          actorUserId: auth.userId,
          actionType: TaskActivityAction.ATTACHMENT_ADDED,
          newValue: fileObj.originalName,
          summaryLo: `ແນບໄຟລ໌ ${dto.label} (${fileObj.originalName})`,
          summaryEn: `Attached file ${dto.label} (${fileObj.originalName})`,
          correlationId,
        },
      });
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_DETAIL_INCLUDE });
    });

    this.sseService.emit({
      module: 'M06',
      event: 'task.attachment.added',
      departmentId: updated.departmentId,
    });
    return this.toTaskDetailDto(auth, updated);
  }

  async presignAttachmentDownload(
    auth: AuthContext,
    taskId: string,
    attachmentId: string,
    correlationId: string,
  ) {
    await this.loadTaskWithAcl(auth, taskId, 'tasks:item:view');
    const attachment = await this.prisma.taskAttachment.findFirst({
      where: { id: attachmentId, taskId },
      include: { fileObject: true },
    });
    if (!attachment) {
      throw new NotFoundException({
        code: 'ATTACHMENT_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'Task attachment not found.',
      });
    }

    const presigned = await this.privateStorage.createPresignedDownload(
      attachment.fileObject.objectKey,
      180,
    );

    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M06',
        action: 'FILE_ACCESSED',
        entityType: 'TaskAttachment',
        entityId: attachment.id,
        correlationId,
        metadataJson: { taskId, fileObjectId: attachment.fileObjectId },
      },
    });

    return {
      attachmentId: attachment.id,
      fileObjectId: attachment.fileObjectId,
      originalName: attachment.fileObject.originalName,
      mimeType: attachment.fileObject.mimeType,
      sizeBytes: attachment.fileObject.sizeBytes,
      url: presigned.url,
      expiresAtUtc: presigned.expiresAtUtc,
    };
  }

  // ==================== Automation: Overdue Notifications & Recurring Tasks ====================

  async runAutomationSweep(
    correlationId: string,
    actorUserId?: string,
  ): Promise<{ overdueNotifiedCount: number; recurringSpawnedCount: number }> {
    const now = new Date();
    const notifyCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const overdueTasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        dueAtUtc: { lt: now },
        status: { category: { not: TaskStatusCategory.COMPLETED } },
        OR: [
          { lastOverdueNotifiedAtUtc: null },
          { lastOverdueNotifiedAtUtc: { lt: notifyCutoff } },
        ],
      },
      include: {
        assignees: { select: { userId: true } },
      },
      take: 200,
    });

    let overdueNotifiedCount = 0;
    for (const t of overdueTasks) {
      const targetUserIds = new Set<string>();
      for (const a of t.assignees) {
        if (a.userId) targetUserIds.add(a.userId);
      }
      if (targetUserIds.size === 0) {
        targetUserIds.add(t.createdByUserId);
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.task.update({
          where: { id: t.id },
          data: { lastOverdueNotifiedAtUtc: now },
        });
        await tx.taskActivity.create({
          data: {
            taskId: t.id,
            actorUserId: actorUserId ?? null,
            actionType: TaskActivityAction.OVERDUE_NOTIFIED,
            summaryLo: `ແຈ້ງເຕືອນໜ້າວຽກເກີນກຳນົດ ${t.taskCode}`,
            summaryEn: `Overdue alert sent for ${t.taskCode}`,
            correlationId,
          },
        });
      });

      for (const uid of targetUserIds) {
        await this.notificationsService.createForUser({
          userId: uid,
          moduleCode: 'M06',
          severity: SecuritySeverity.HIGH,
          titleLo: `ໜ້າວຽກເກີນກຳນົດ: ${t.taskCode}`,
          titleEn: `Task Overdue: ${t.taskCode}`,
          messageLo: `${t.titleLo} (ກຳນົດ ${toVientianeDateString(t.dueAtUtc!)})`,
          messageEn: `${t.titleEn} (Due ${toVientianeDateString(t.dueAtUtc!)})`,
          linkRoute: `/tasks?taskId=${t.id}`,
        });
      }
      overdueNotifiedCount += 1;
    }

    // Also catch any completed recurring tasks whose child wasn't created yet
    const pendingRecurringParents = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        recurrenceRule: { not: TaskRecurrenceRule.NONE },
        status: { category: TaskStatusCategory.COMPLETED },
        childRecurrences: { none: {} },
      },
      include: TASK_DETAIL_INCLUDE,
      take: 50,
    });

    let recurringSpawnedCount = 0;
    for (const parent of pendingRecurringParents) {
      const spawnedId = await this.prisma.$transaction((tx) =>
        this.spawnNextRecurringOccurrenceTx(
          tx,
          parent,
          actorUserId ?? parent.createdByUserId,
          correlationId,
        ),
      );
      if (spawnedId) recurringSpawnedCount += 1;
    }

    if (overdueNotifiedCount > 0 || recurringSpawnedCount > 0) {
      this.sseService.emit({ module: 'M06', event: 'task.automation.swept' });
    }

    return { overdueNotifiedCount, recurringSpawnedCount };
  }

  /**
   * Cross-module contract called by M10 MeetingsModule to create a linked M06 Task
   * inside the caller's transaction boundary without bypassing M06 numbering or audit trails.
   */
  async createTaskFromMeetingActionInTx(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    input: {
      meetingId: string;
      bookingCode: string;
      departmentId: string;
      projectId?: string | null;
      titleLo: string;
      titleEn: string;
      descriptionLo?: string | null;
      descriptionEn?: string | null;
      assigneeEmployeeId?: string | null;
      dueDate?: string | null;
      priority?: TaskPriority;
      correlationId: string;
    },
  ): Promise<{
    taskId: string;
    taskCode: string;
    titleLo: string;
    titleEn: string;
    statusCode: string;
    statusCategory: TaskStatusCategory;
    progressPct: number;
    departmentId: string;
    notifyUserIds: string[];
  }> {
    const defaultStatus = await tx.taskStatusConfig.findFirst({
      where: { isActive: true },
      orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
    });
    if (!defaultStatus) {
      throw new BadRequestException({
        code: 'TASK_STATUS_NOT_FOUND',
        messageKey: 'errors.common.notFound',
        message: 'No active default task status found.',
      });
    }

    const assigneeIds = input.assigneeEmployeeId ? [input.assigneeEmployeeId] : [];
    const resolvedAssignees = await this.resolveEmployeesWithUsers(tx, assigneeIds);
    const year = new Date().getUTCFullYear();
    const taskCode = await this.nextCode(tx, 'TSK', year);
    const dueAtUtc = input.dueDate ? vientianeDateEndToUtc(input.dueDate) : null;

    const created = await tx.task.create({
      data: {
        taskCode,
        projectId: input.projectId ?? null,
        departmentId: input.departmentId,
        statusId: defaultStatus.id,
        titleLo: input.titleLo,
        titleEn: input.titleEn,
        descriptionLo: input.descriptionLo ?? null,
        descriptionEn: input.descriptionEn ?? null,
        priority: input.priority ?? 'MEDIUM',
        progressPct: 0,
        startAtUtc: new Date(),
        dueAtUtc,
        createdByUserId: auth.userId,
        createdByEmployeeId: auth.employeeId,
      },
    });

    const notifyUserIds: string[] = [];
    for (const a of resolvedAssignees) {
      await tx.taskAssignee.create({
        data: {
          taskId: created.id,
          employeeId: a.id,
          userId: a.userId,
          isLead: true,
          assignedByUserId: auth.userId,
        },
      });
      if (a.userId && a.userId !== auth.userId) {
        notifyUserIds.push(a.userId);
      }
    }

    await tx.taskActivity.create({
      data: {
        taskId: created.id,
        actorUserId: auth.userId,
        actionType: TaskActivityAction.CREATED,
        newValue: defaultStatus.code,
        summaryLo: `ສ້າງໜ້າວຽກ ${taskCode} ຈາກກອງປະຊຸມ ${input.bookingCode}`,
        summaryEn: `Created task ${taskCode} from meeting ${input.bookingCode}`,
        correlationId: input.correlationId,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M06',
        action: 'CREATE',
        entityType: 'Task',
        entityId: created.id,
        correlationId: input.correlationId,
        metadataJson: {
          taskCode,
          sourceModule: 'M10',
          meetingId: input.meetingId,
          bookingCode: input.bookingCode,
        },
      },
    });

    return {
      taskId: created.id,
      taskCode: created.taskCode,
      titleLo: created.titleLo,
      titleEn: created.titleEn,
      statusCode: defaultStatus.code,
      statusCategory: defaultStatus.category,
      progressPct: created.progressPct,
      departmentId: created.departmentId,
      notifyUserIds,
    };
  }

  async finalizeMeetingLinkedTaskPostCommit(params: {
    taskId: string;
    taskCode: string;
    titleLo: string;
    titleEn: string;
    departmentId: string;
    notifyUserIds: string[];
  }): Promise<void> {
    for (const userId of Array.from(new Set(params.notifyUserIds))) {
      await this.notificationsService
        .createForUser({
          userId,
          moduleCode: 'M06',
          titleLo: `ທ່ານໄດ້ຮັບມອບໝາຍໜ້າວຽກ ${params.taskCode}`,
          titleEn: `Assigned to task ${params.taskCode}`,
          messageLo: params.titleLo,
          messageEn: params.titleEn,
          linkRoute: `/tasks?taskId=${params.taskId}`,
        })
        .catch(() => undefined);
    }
    this.sseService.emit({
      module: 'M06',
      event: 'task.created',
      departmentId: params.departmentId,
    });
  }

  async getTaskSummariesByIds(taskIds: string[]): Promise<
    Map<
      string,
      {
        taskId: string;
        taskCode: string;
        statusCode: string;
        statusCategory: TaskStatusCategory;
        progressPct: number;
      }
    >
  > {
    const unique = Array.from(new Set(taskIds.filter(Boolean)));
    const map = new Map<
      string,
      {
        taskId: string;
        taskCode: string;
        statusCode: string;
        statusCategory: TaskStatusCategory;
        progressPct: number;
      }
    >();
    if (unique.length === 0) return map;

    const rows = await this.prisma.task.findMany({
      where: { id: { in: unique }, deletedAt: null },
      select: {
        id: true,
        taskCode: true,
        progressPct: true,
        status: { select: { code: true, category: true } },
      },
    });
    for (const r of rows) {
      map.set(r.id, {
        taskId: r.id,
        taskCode: r.taskCode,
        statusCode: r.status.code,
        statusCategory: r.status.category,
        progressPct: r.progressPct,
      });
    }
    return map;
  }
}

export function buildEndOfVientianeDay(dateStr: string): Date {
  return vientianeDateEndToUtc(dateStr);
}

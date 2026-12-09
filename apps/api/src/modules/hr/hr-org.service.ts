import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  EmploymentStatusDto,
  HrDepartmentDto,
  HrPositionDto,
  JobGradeDto,
  OrgChartDepartmentNode,
} from '@moffice/types';
import {
  createHrDepartmentSchema,
  createHrPositionSchema,
  updateHrDepartmentSchema,
  updateHrPositionSchema,
} from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';

@Injectable()
export class HrOrgService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  async listDepartments(auth: AuthContext): Promise<HrDepartmentDto[]> {
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:employee:view',
    );

    const depts = await this.prisma.department.findMany({
      where: {
        deletedAt: null,
        ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      include: {
        parent: { select: { code: true } },
        headEmployee: {
          select: {
            id: true,
            employeeCode: true,
            fullNameLo: true,
            fullNameEn: true,
          },
        },
        _count: {
          select: {
            employees: { where: { deletedAt: null } },
            positions: { where: { deletedAt: null } },
          },
        },
      },
    });

    return depts.map((d) => ({
      id: d.id,
      code: d.code,
      nameLo: d.nameLo,
      nameEn: d.nameEn,
      descriptionLo: d.descriptionLo,
      descriptionEn: d.descriptionEn,
      parentId: d.parentId,
      parentCode: d.parent?.code ?? null,
      headEmployeeId: d.headEmployeeId,
      headEmployeeCode: d.headEmployee?.employeeCode ?? null,
      headEmployeeNameLo: d.headEmployee?.fullNameLo ?? null,
      headEmployeeNameEn: d.headEmployee?.fullNameEn ?? null,
      sortOrder: d.sortOrder,
      isPlaceholder: d.isPlaceholder,
      isActive: d.isActive,
      employeeCount: d._count.employees,
      positionCount: d._count.positions,
    }));
  }

  async createDepartment(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HrDepartmentDto> {
    const dto = createHrDepartmentSchema.parse(rawBody);
    const org = await this.prisma.organization.findFirstOrThrow({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });

    const dup = await this.prisma.department.findUnique({ where: { code: dto.code } });
    if (dup) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Department code ${dto.code} already exists.`,
      });
    }

    if (dto.parentId) {
      await this.assertDepartmentExists(dto.parentId);
    }
    if (dto.headEmployeeId) {
      await this.assertEmployeeExists(dto.headEmployeeId);
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const dept = await tx.department.create({
        data: {
          organizationId: org.id,
          code: dto.code,
          nameLo: dto.nameLo,
          nameEn: dto.nameEn,
          descriptionLo: dto.descriptionLo ?? null,
          descriptionEn: dto.descriptionEn ?? null,
          parentId: dto.parentId ?? null,
          headEmployeeId: dto.headEmployeeId ?? null,
          sortOrder: dto.sortOrder,
          isPlaceholder: false,
          isActive: dto.isActive,
        },
        include: {
          parent: { select: { code: true } },
          headEmployee: {
            select: { id: true, employeeCode: true, fullNameLo: true, fullNameEn: true },
          },
          _count: {
            select: {
              employees: { where: { deletedAt: null } },
              positions: { where: { deletedAt: null } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'DEPARTMENT_CREATED',
          entityType: 'Department',
          entityId: dept.id,
          correlationId,
          metadataJson: { code: dept.code },
        },
      });

      return dept;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.department.created' });
    return {
      id: created.id,
      code: created.code,
      nameLo: created.nameLo,
      nameEn: created.nameEn,
      descriptionLo: created.descriptionLo,
      descriptionEn: created.descriptionEn,
      parentId: created.parentId,
      parentCode: created.parent?.code ?? null,
      headEmployeeId: created.headEmployeeId,
      headEmployeeCode: created.headEmployee?.employeeCode ?? null,
      headEmployeeNameLo: created.headEmployee?.fullNameLo ?? null,
      headEmployeeNameEn: created.headEmployee?.fullNameEn ?? null,
      sortOrder: created.sortOrder,
      isPlaceholder: created.isPlaceholder,
      isActive: created.isActive,
      employeeCount: created._count.employees,
      positionCount: created._count.positions,
    };
  }

  async updateDepartment(
    auth: AuthContext,
    departmentId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HrDepartmentDto> {
    const dto = updateHrDepartmentSchema.parse(rawBody);
    const existing = await this.assertDepartmentExists(departmentId);

    if (dto.parentId !== undefined && dto.parentId !== null) {
      if (dto.parentId === departmentId) {
        throw new UnprocessableEntityException({
          code: 'POLICY_VIOLATION',
          message: 'Department cannot be its own parent.',
        });
      }
      await this.assertNoDepartmentCycle(departmentId, dto.parentId);
    }

    if (dto.headEmployeeId !== undefined && dto.headEmployeeId !== null) {
      await this.assertEmployeeExists(dto.headEmployeeId);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const dept = await tx.department.update({
        where: { id: existing.id },
        data: {
          ...(dto.nameLo !== undefined ? { nameLo: dto.nameLo } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
          ...(dto.descriptionLo !== undefined ? { descriptionLo: dto.descriptionLo } : {}),
          ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
          ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
          ...(dto.headEmployeeId !== undefined ? { headEmployeeId: dto.headEmployeeId } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isPlaceholder !== undefined ? { isPlaceholder: dto.isPlaceholder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: {
          parent: { select: { code: true } },
          headEmployee: {
            select: { id: true, employeeCode: true, fullNameLo: true, fullNameEn: true },
          },
          _count: {
            select: {
              employees: { where: { deletedAt: null } },
              positions: { where: { deletedAt: null } },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'DEPARTMENT_UPDATED',
          entityType: 'Department',
          entityId: dept.id,
          correlationId,
          metadataJson: {
            headEmployeeId: dept.headEmployeeId,
            parentId: dept.parentId,
            isActive: dept.isActive,
          },
        },
      });

      return dept;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.department.updated',
      departmentId: updated.id,
    });

    return {
      id: updated.id,
      code: updated.code,
      nameLo: updated.nameLo,
      nameEn: updated.nameEn,
      descriptionLo: updated.descriptionLo,
      descriptionEn: updated.descriptionEn,
      parentId: updated.parentId,
      parentCode: updated.parent?.code ?? null,
      headEmployeeId: updated.headEmployeeId,
      headEmployeeCode: updated.headEmployee?.employeeCode ?? null,
      headEmployeeNameLo: updated.headEmployee?.fullNameLo ?? null,
      headEmployeeNameEn: updated.headEmployee?.fullNameEn ?? null,
      sortOrder: updated.sortOrder,
      isPlaceholder: updated.isPlaceholder,
      isActive: updated.isActive,
      employeeCount: updated._count.employees,
      positionCount: updated._count.positions,
    };
  }

  async listJobGrades(): Promise<JobGradeDto[]> {
    const grades = await this.prisma.jobGrade.findMany({
      orderBy: { rankOrder: 'asc' },
    });
    return grades.map((g) => ({
      id: g.id,
      code: g.code,
      nameLo: g.nameLo,
      nameEn: g.nameEn,
      rankOrder: g.rankOrder,
    }));
  }

  async listPositions(auth: AuthContext): Promise<HrPositionDto[]> {
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:employee:view',
    );

    const positions = await this.prisma.position.findMany({
      where: {
        deletedAt: null,
        ...(allowedDepartmentIds
          ? { OR: [{ departmentId: null }, { departmentId: { in: allowedDepartmentIds } }] }
          : {}),
      },
      orderBy: [{ code: 'asc' }],
      include: {
        department: { select: { code: true } },
        jobGrade: { select: { code: true, nameLo: true, nameEn: true } },
        _count: { select: { employees: { where: { deletedAt: null } } } },
      },
    });

    return positions.map((p) => ({
      id: p.id,
      code: p.code,
      titleLo: p.titleLo,
      titleEn: p.titleEn,
      departmentId: p.departmentId,
      departmentCode: p.department?.code ?? null,
      jobGradeId: p.jobGradeId,
      jobGradeCode: p.jobGrade?.code ?? null,
      jobGradeNameLo: p.jobGrade?.nameLo ?? null,
      jobGradeNameEn: p.jobGrade?.nameEn ?? null,
      employeeCount: p._count.employees,
      isActive: p.isActive,
    }));
  }

  async createPosition(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HrPositionDto> {
    const dto = createHrPositionSchema.parse(rawBody);
    const org = await this.prisma.organization.findFirstOrThrow({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });

    const dup = await this.prisma.position.findUnique({ where: { code: dto.code } });
    if (dup) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Position code ${dto.code} already exists.`,
      });
    }
    if (dto.departmentId) await this.assertDepartmentExists(dto.departmentId);

    const created = await this.prisma.$transaction(async (tx) => {
      const pos = await tx.position.create({
        data: {
          organizationId: org.id,
          code: dto.code,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          departmentId: dto.departmentId ?? null,
          jobGradeId: dto.jobGradeId ?? null,
          isActive: dto.isActive,
        },
        include: {
          department: { select: { code: true } },
          jobGrade: { select: { code: true, nameLo: true, nameEn: true } },
          _count: { select: { employees: { where: { deletedAt: null } } } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'POSITION_CREATED',
          entityType: 'Position',
          entityId: pos.id,
          correlationId,
          metadataJson: { code: pos.code },
        },
      });
      return pos;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.position.created' });
    return {
      id: created.id,
      code: created.code,
      titleLo: created.titleLo,
      titleEn: created.titleEn,
      departmentId: created.departmentId,
      departmentCode: created.department?.code ?? null,
      jobGradeId: created.jobGradeId,
      jobGradeCode: created.jobGrade?.code ?? null,
      jobGradeNameLo: created.jobGrade?.nameLo ?? null,
      jobGradeNameEn: created.jobGrade?.nameEn ?? null,
      employeeCount: created._count.employees,
      isActive: created.isActive,
    };
  }

  async updatePosition(
    auth: AuthContext,
    positionId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HrPositionDto> {
    const dto = updateHrPositionSchema.parse(rawBody);
    const existing = await this.prisma.position.findFirst({
      where: { id: positionId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Position not found.' });
    }
    if (dto.departmentId) await this.assertDepartmentExists(dto.departmentId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const pos = await tx.position.update({
        where: { id: existing.id },
        data: {
          ...(dto.titleLo !== undefined ? { titleLo: dto.titleLo } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.jobGradeId !== undefined ? { jobGradeId: dto.jobGradeId } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: {
          department: { select: { code: true } },
          jobGrade: { select: { code: true, nameLo: true, nameEn: true } },
          _count: { select: { employees: { where: { deletedAt: null } } } },
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'POSITION_UPDATED',
          entityType: 'Position',
          entityId: pos.id,
          correlationId,
        },
      });
      return pos;
    });

    this.sseService.emit({ module: 'M02', event: 'hr.position.updated' });
    return {
      id: updated.id,
      code: updated.code,
      titleLo: updated.titleLo,
      titleEn: updated.titleEn,
      departmentId: updated.departmentId,
      departmentCode: updated.department?.code ?? null,
      jobGradeId: updated.jobGradeId,
      jobGradeCode: updated.jobGrade?.code ?? null,
      jobGradeNameLo: updated.jobGrade?.nameLo ?? null,
      jobGradeNameEn: updated.jobGrade?.nameEn ?? null,
      employeeCount: updated._count.employees,
      isActive: updated.isActive,
    };
  }

  async getOrgChart(auth: AuthContext): Promise<OrgChartDepartmentNode[]> {
    const { where: employeeScopeWhere } = this.scopeAuth.buildEmployeeListWhere(
      auth,
      'hr:employee:view',
    );
    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:employee:view',
    );

    const [departments, employees] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        include: {
          headEmployee: {
            include: { position: true },
          },
        },
      }),
      this.prisma.employee.findMany({
        where: {
          AND: [employeeScopeWhere, { deletedAt: null, employmentStatus: { not: 'TERMINATED' } }],
        },
        orderBy: [{ employeeCode: 'asc' }],
        include: { position: true },
      }),
    ]);

    const nodeMap = new Map<string, OrgChartDepartmentNode>();
    for (const d of departments) {
      nodeMap.set(d.id, {
        id: d.id,
        code: d.code,
        nameLo: d.nameLo,
        nameEn: d.nameEn,
        parentId: d.parentId,
        employeeCount: 0,
        head: d.headEmployee
          ? {
              id: d.headEmployee.id,
              employeeCode: d.headEmployee.employeeCode,
              fullNameLo: d.headEmployee.fullNameLo,
              fullNameEn: d.headEmployee.fullNameEn,
              positionTitleLo: d.headEmployee.position?.titleLo ?? null,
              positionTitleEn: d.headEmployee.position?.titleEn ?? null,
            }
          : null,
        employees: [],
        children: [],
      });
    }

    for (const emp of employees) {
      const node = nodeMap.get(emp.departmentId);
      if (!node) continue;
      node.employeeCount += 1;
      node.employees.push({
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullNameLo: emp.fullNameLo,
        fullNameEn: emp.fullNameEn,
        managerId: emp.managerId,
        positionTitleLo: emp.position?.titleLo ?? null,
        positionTitleEn: emp.position?.titleEn ?? null,
        employmentStatus: emp.employmentStatus as EmploymentStatusDto,
      });
    }

    const roots: OrgChartDepartmentNode[] = [];
    for (const node of nodeMap.values()) {
      if (node.parentId && nodeMap.has(node.parentId)) {
        nodeMap.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  private async assertDepartmentExists(id: string) {
    const dept = await this.prisma.department.findFirst({ where: { id, deletedAt: null } });
    if (!dept) {
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Target department does not exist.',
      });
    }
    return dept;
  }

  private async assertEmployeeExists(id: string) {
    const emp = await this.prisma.employee.findFirst({ where: { id, deletedAt: null } });
    if (!emp) {
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Target employee does not exist.',
      });
    }
    return emp;
  }

  private async assertNoDepartmentCycle(departmentId: string, candidateParentId: string) {
    let cursor: string | null = candidateParentId;
    const visited = new Set<string>([departmentId]);
    while (cursor) {
      if (visited.has(cursor)) {
        throw new UnprocessableEntityException({
          code: 'POLICY_VIOLATION',
          message: 'Circular department hierarchy is not allowed.',
        });
      }
      visited.add(cursor);
      const parent: { parentId: string | null } | null = await this.prisma.department.findFirst({
        where: { id: cursor, deletedAt: null },
        select: { parentId: true },
      });
      if (!parent) {
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Parent department not found.',
        });
      }
      cursor = parent.parentId;
    }
  }
}

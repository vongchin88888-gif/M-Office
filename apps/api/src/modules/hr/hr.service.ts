import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ContractStatus,
  ContractType,
  EmployeeDocType,
  EmploymentHistoryEventType,
  EmploymentStatus,
  Gender,
  Prisma,
} from '@moffice/database';
import type {
  ContractStatusDto,
  ContractTypeDto,
  DataScope,
  EmployeeContactDto,
  EmployeeContractDto,
  EmployeeDetailDto,
  EmployeeDocTypeDto,
  EmployeeDocumentDto,
  EmployeeRowDto,
  EmploymentHistoryDto,
  EmploymentHistoryEventTypeDto,
  EmploymentStatusDto,
  GenderDto,
  HrDashboardPayload,
  Locale,
} from '@moffice/types';
import {
  type ApiEnv,
  attachEmployeeDocumentSchema,
  createContractSchema,
  createEmployeeSchema,
  dashboardQuerySchema,
  deactivateEmployeeSchema,
  exportRequestSchema,
  updateContractSchema,
  updateEmployeeSchema,
  upsertEmployeeContactSchema,
} from '@moffice/validation';
import { ExportService, type ExportColumnDef } from '../../platform/export/export.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { decryptSecretAesGcm, encryptSecretAesGcm } from '../../platform/security/crypto.util';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import {
  AGE_GROUP_KEYS,
  classifyAgeGroup,
  classifyServiceYears,
  deriveContractStatus,
  formatIsoDateOnly,
  maskNationalId,
  parseDateOnlyUtc,
  SERVICE_YEARS_KEYS,
} from './hr-utils';

@Injectable()
export class HrService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
    @Inject(ExportService) private readonly exportService: ExportService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  async getDashboard(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
    options: { includeAllRows?: boolean } = {},
  ): Promise<{ payload: HrDashboardPayload; appliedScope: DataScope }> {
    const query = dashboardQuerySchema.parse(rawQuery);
    const { where: scopeWhere, appliedScope } = this.scopeAuth.buildEmployeeListWhere(
      auth,
      'hr:employee:view',
      query.departmentId,
    );

    const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
      auth,
      'hr:employee:view',
      query.departmentId,
    );

    const filterClauses: Prisma.EmployeeWhereInput[] = [scopeWhere, { deletedAt: null }];
    if (query.from) {
      filterClauses.push({ hireDate: { gte: parseDateOnlyUtc(query.from)! } });
    }
    if (query.to) {
      filterClauses.push({ hireDate: { lte: parseDateOnlyUtc(query.to)! } });
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      filterClauses.push({
        OR: [
          { employeeCode: { contains: q, mode: 'insensitive' } },
          { fullNameLo: { contains: q, mode: 'insensitive' } },
          { fullNameEn: { contains: q, mode: 'insensitive' } },
          { workEmail: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const baseWhere: Prisma.EmployeeWhereInput = { AND: filterClauses };

    const [departments, positions, matchedEmployees] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(allowedDepartmentIds ? { id: { in: allowedDepartmentIds } } : {}),
        },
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
      this.prisma.position.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { code: 'asc' },
        include: {
          department: { select: { code: true } },
          jobGrade: { select: { code: true, nameLo: true, nameEn: true } },
          _count: { select: { employees: { where: { deletedAt: null } } } },
        },
      }),
      this.prisma.employee.findMany({
        where: baseWhere,
        include: {
          department: true,
          position: true,
          manager: {
            select: {
              id: true,
              employeeCode: true,
              fullNameLo: true,
              fullNameEn: true,
            },
          },
          contracts: {
            orderBy: { startDate: 'desc' },
          },
        },
        orderBy: this.buildEmployeeOrderBy(query.sortBy, query.sortDir),
      }),
    ]);

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
    const thirtyDaysAhead = new Date(now.getTime() + 30 * 86_400_000);

    const deptCounts = new Map<string, number>();
    const deptActiveCounts = new Map<string, number>();
    const deptOtherCounts = new Map<string, number>();
    const deptExpiringCounts = new Map<string, number>();
    for (const d of departments) {
      deptCounts.set(d.code, 0);
      deptActiveCounts.set(d.code, 0);
      deptOtherCounts.set(d.code, 0);
      deptExpiringCounts.set(d.code, 0);
    }

    const statusCounts: Record<EmploymentStatus, number> = {
      ACTIVE: 0,
      PROBATION: 0,
      ON_LEAVE: 0,
      SUSPENDED: 0,
      TERMINATED: 0,
    };
    const ageGroupCounts = new Map<string, number>(AGE_GROUP_KEYS.map((k) => [k, 0]));
    const serviceYearCounts = new Map<string, number>(SERVICE_YEARS_KEYS.map((k) => [k, 0]));
    const hireMonthCounts = new Map<string, number>();
    const expiringContractsList: HrDashboardPayload['expiringContracts'] = [];

    let activeCount = 0;
    let newHiresCount = 0;

    const mappedRows: Array<{
      row: EmployeeRowDto;
      ageGroup: string;
      serviceYears: string;
      isNewHire30d: boolean;
      hasExpiringContract: boolean;
    }> = [];

    for (const emp of matchedEmployees) {
      const deptCode = emp.department.code;
      deptCounts.set(deptCode, (deptCounts.get(deptCode) ?? 0) + 1);
      statusCounts[emp.employmentStatus] += 1;
      if (emp.employmentStatus === EmploymentStatus.ACTIVE) {
        activeCount += 1;
        deptActiveCounts.set(deptCode, (deptActiveCounts.get(deptCode) ?? 0) + 1);
      } else {
        deptOtherCounts.set(deptCode, (deptOtherCounts.get(deptCode) ?? 0) + 1);
      }

      const ageGroup = classifyAgeGroup(emp.dateOfBirth, now);
      ageGroupCounts.set(ageGroup, (ageGroupCounts.get(ageGroup) ?? 0) + 1);

      const serviceYears = classifyServiceYears(emp.hireDate, now);
      serviceYearCounts.set(serviceYears, (serviceYearCounts.get(serviceYears) ?? 0) + 1);

      const isNewHire30d = Boolean(
        emp.hireDate && emp.hireDate.getTime() >= thirtyDaysAgo.getTime(),
      );
      if (isNewHire30d) newHiresCount += 1;

      if (emp.hireDate) {
        const monthKey = emp.hireDate.toISOString().slice(0, 7);
        hireMonthCounts.set(monthKey, (hireMonthCounts.get(monthKey) ?? 0) + 1);
      }

      let activeContractEndDate: string | null = null;
      let activeContractStatus: ContractStatusDto | null = null;
      let hasExpiringContract = false;

      for (const ctr of emp.contracts) {
        const derived = deriveContractStatus(ctr.endDate, ctr.status, now);
        if (!activeContractStatus && derived !== ContractStatus.TERMINATED) {
          activeContractStatus = derived as ContractStatusDto;
          activeContractEndDate = formatIsoDateOnly(ctr.endDate);
        }
        if (
          ctr.endDate &&
          derived !== ContractStatus.TERMINATED &&
          ctr.endDate.getTime() >=
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) &&
          ctr.endDate.getTime() <= thirtyDaysAhead.getTime()
        ) {
          hasExpiringContract = true;
          expiringContractsList.push({
            id: ctr.id,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            fullNameLo: emp.fullNameLo,
            fullNameEn: emp.fullNameEn,
            departmentCode: deptCode,
            contractNo: ctr.contractNo,
            contractType: ctr.contractType as ContractTypeDto,
            endDate: formatIsoDateOnly(ctr.endDate)!,
            status: derived as ContractStatusDto,
          });
        }
      }
      if (hasExpiringContract) {
        deptExpiringCounts.set(deptCode, (deptExpiringCounts.get(deptCode) ?? 0) + 1);
      }

      mappedRows.push({
        ageGroup,
        serviceYears,
        isNewHire30d,
        hasExpiringContract,
        row: {
          id: emp.id,
          employeeCode: emp.employeeCode,
          fullNameLo: emp.fullNameLo,
          fullNameEn: emp.fullNameEn,
          workEmail: emp.workEmail,
          workPhone: emp.workPhone,
          departmentId: emp.departmentId,
          departmentCode: deptCode,
          departmentNameLo: emp.department.nameLo,
          departmentNameEn: emp.department.nameEn,
          positionId: emp.positionId,
          positionCode: emp.position?.code ?? null,
          positionTitleLo: emp.position?.titleLo ?? null,
          positionTitleEn: emp.position?.titleEn ?? null,
          managerId: emp.managerId,
          managerCode: emp.manager?.employeeCode ?? null,
          managerNameLo: emp.manager?.fullNameLo ?? null,
          managerNameEn: emp.manager?.fullNameEn ?? null,
          employmentStatus: emp.employmentStatus as EmploymentStatusDto,
          hireDate: formatIsoDateOnly(emp.hireDate),
          activeContractEndDate,
          activeContractStatus,
          isDemoRecord: emp.isDemoRecord,
        },
      });
    }

    const crossFiltered = mappedRows.filter((item) => {
      if (!query.crossFilterKey || !query.crossFilterValue) return true;
      switch (query.crossFilterKey) {
        case 'departmentCode':
          return item.row.departmentCode === query.crossFilterValue;
        case 'status':
          return item.row.employmentStatus === query.crossFilterValue;
        case 'ageGroup':
          return item.ageGroup === query.crossFilterValue;
        case 'serviceYears':
          return item.serviceYears === query.crossFilterValue;
        case 'newHire30d':
          return item.isNewHire30d;
        case 'expiringContract30d':
          return item.hasExpiringContract;
        default:
          return true;
      }
    });

    const startIdx = (query.page - 1) * query.pageSize;
    const pagedItems = (
      options.includeAllRows
        ? crossFiltered
        : crossFiltered.slice(startIdx, startIdx + query.pageSize)
    ).map((x) => x.row);

    const kpis = [
      {
        key: 'total',
        labelKey: 'hr.kpis.total',
        value: matchedEmployees.length,
        unit: 'count' as const,
      },
      {
        key: 'active',
        labelKey: 'hr.kpis.active',
        value: activeCount,
        unit: 'count' as const,
        drillDownFilterKey: 'status',
        drillDownFilterValue: 'ACTIVE',
      },
      {
        key: 'newHires',
        labelKey: 'hr.kpis.newHires',
        value: newHiresCount,
        unit: 'count' as const,
        drillDownFilterKey: 'newHire30d',
        drillDownFilterValue: 'true',
      },
      {
        key: 'expiringContracts',
        labelKey: 'hr.kpis.expiringContracts',
        value: expiringContractsList.length,
        unit: 'count' as const,
        drillDownFilterKey: 'expiringContract30d',
        drillDownFilterValue: 'true',
      },
    ];

    return {
      appliedScope,
      payload: {
        kpis,
        charts: {
          byDepartment: departments.map((d) => ({
            key: d.code,
            label: d.code,
            labelLo: d.nameLo,
            labelEn: d.nameEn,
            value: deptCounts.get(d.code) ?? 0,
          })),
          byStatus: (Object.keys(statusCounts) as EmploymentStatus[]).map((st) => ({
            key: st,
            label: st,
            value: statusCounts[st],
          })),
          byAgeGroup: AGE_GROUP_KEYS.map((key) => ({
            key,
            label: key,
            value: ageGroupCounts.get(key) ?? 0,
          })),
          byServiceYears: SERVICE_YEARS_KEYS.map((key) => ({
            key,
            label: key,
            value: serviceYearCounts.get(key) ?? 0,
          })),
          departmentComparison: departments.map((d) => ({
            departmentCode: d.code,
            active: deptActiveCounts.get(d.code) ?? 0,
            otherStatus: deptOtherCounts.get(d.code) ?? 0,
            expiringContracts: deptExpiringCounts.get(d.code) ?? 0,
          })),
          newHiresTrend: Array.from(hireMonthCounts.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .slice(-12)
            .map(([month, count]) => ({ month, count })),
        },
        expiringContracts: expiringContractsList
          .sort((a, b) => a.endDate.localeCompare(b.endDate))
          .slice(0, 12),
        table: {
          items: pagedItems,
          total: crossFiltered.length,
          page: query.page,
          pageSize: query.pageSize,
        },
        departments,
        positions: positions.map((p) => ({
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
        })),
        canViewPii: auth.permissionMap.has('hr:pii:read'),
      },
    };
  }

  async listEmployeesPicker(auth: AuthContext): Promise<EmployeeRowDto[]> {
    const { where: scopeWhere } = this.scopeAuth.buildEmployeeListWhere(auth, 'hr:employee:view');
    const rows = await this.prisma.employee.findMany({
      where: { AND: [scopeWhere, { deletedAt: null, employmentStatus: { not: 'TERMINATED' } }] },
      orderBy: [{ employeeCode: 'asc' }],
      include: {
        department: true,
        position: true,
        manager: { select: { id: true, employeeCode: true, fullNameLo: true, fullNameEn: true } },
      },
      take: 300,
    });
    return rows.map((emp) => ({
      id: emp.id,
      employeeCode: emp.employeeCode,
      fullNameLo: emp.fullNameLo,
      fullNameEn: emp.fullNameEn,
      workEmail: emp.workEmail,
      workPhone: emp.workPhone,
      departmentId: emp.departmentId,
      departmentCode: emp.department.code,
      departmentNameLo: emp.department.nameLo,
      departmentNameEn: emp.department.nameEn,
      positionId: emp.positionId,
      positionCode: emp.position?.code ?? null,
      positionTitleLo: emp.position?.titleLo ?? null,
      positionTitleEn: emp.position?.titleEn ?? null,
      managerId: emp.managerId,
      managerCode: emp.manager?.employeeCode ?? null,
      managerNameLo: emp.manager?.fullNameLo ?? null,
      managerNameEn: emp.manager?.fullNameEn ?? null,
      employmentStatus: emp.employmentStatus as EmploymentStatusDto,
      hireDate: formatIsoDateOnly(emp.hireDate),
      activeContractEndDate: null,
      activeContractStatus: null,
      isDemoRecord: emp.isDemoRecord,
    }));
  }

  async createEmployee(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeDetailDto> {
    const dto = createEmployeeSchema.parse(rawBody);
    this.scopeAuth.assertDepartmentFilterAllowed(auth, 'hr:employee:create', dto.departmentId);

    const dupCode = await this.prisma.employee.findUnique({
      where: { employeeCode: dto.employeeCode },
    });
    if (dupCode) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Employee code ${dto.employeeCode} already exists.`,
      });
    }
    if (dto.workEmail) {
      const dupEmail = await this.prisma.employee.findUnique({
        where: { workEmail: dto.workEmail },
      });
      if (dupEmail) {
        throw new ConflictException({
          code: 'CONFLICT_DUPLICATE',
          message: `Work email ${dto.workEmail} already belongs to another employee.`,
        });
      }
    }

    const dept = await this.prisma.department.findFirst({
      where: { id: dto.departmentId, deletedAt: null },
    });
    if (!dept) {
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Invalid departmentId.',
      });
    }
    if (dto.positionId) {
      const pos = await this.prisma.position.findFirst({
        where: { id: dto.positionId, deletedAt: null },
      });
      if (!pos) {
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Invalid positionId.',
        });
      }
    }
    if (dto.managerId) {
      const mgr = await this.prisma.employee.findFirst({
        where: { id: dto.managerId, deletedAt: null },
      });
      if (!mgr) {
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Invalid managerId.',
        });
      }
    }

    if (dto.initialContract) {
      const dupContract = await this.prisma.employeeContract.findUnique({
        where: { contractNo: dto.initialContract.contractNo },
      });
      if (dupContract) {
        throw new ConflictException({
          code: 'CONFLICT_DUPLICATE',
          message: `Contract number ${dto.initialContract.contractNo} already exists.`,
        });
      }
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const nationalIdEnc = dto.nationalId?.trim()
      ? encryptSecretAesGcm(dto.nationalId.trim(), masterKey)
      : null;
    const nationalIdMasked = dto.nationalId?.trim() ? maskNationalId(dto.nationalId) : null;
    const hireDate = parseDateOnlyUtc(dto.hireDate) ?? new Date();
    const dob = parseDateOnlyUtc(dto.dateOfBirth);

    const createdId = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employee.create({
        data: {
          employeeCode: dto.employeeCode,
          fullNameLo: dto.fullNameLo,
          fullNameEn: dto.fullNameEn,
          gender: (dto.gender as Gender | undefined) ?? null,
          dateOfBirth: dob,
          nationalIdEnc,
          nationalIdMasked,
          personalPhone: dto.personalPhone?.trim() || null,
          workPhone: dto.workPhone?.trim() || null,
          workEmail: dto.workEmail?.trim() || null,
          addressLo: dto.addressLo?.trim() || null,
          addressEn: dto.addressEn?.trim() || null,
          salaryGradeNote: dto.salaryGradeNote?.trim() || null,
          departmentId: dto.departmentId,
          positionId: dto.positionId ?? null,
          managerId: dto.managerId ?? null,
          employmentStatus: dto.employmentStatus as EmploymentStatus,
          hireDate,
          isDemoRecord: false,
        },
      });

      await tx.employmentHistory.create({
        data: {
          employeeId: created.id,
          eventType: EmploymentHistoryEventType.HIRED,
          toDepartmentId: dto.departmentId,
          toPositionId: dto.positionId ?? null,
          toStatus: dto.employmentStatus as EmploymentStatus,
          effectiveDate: hireDate,
          note: 'Initial HR onboarding record',
          changedByUserId: auth.userId,
        },
      });

      if (dto.initialContract) {
        const startDate = parseDateOnlyUtc(dto.initialContract.startDate)!;
        const endDate = parseDateOnlyUtc(dto.initialContract.endDate);
        if (endDate && endDate.getTime() < startDate.getTime()) {
          throw new UnprocessableEntityException({
            code: 'POLICY_VIOLATION',
            message: 'Contract end date cannot precede start date.',
          });
        }
        await tx.employeeContract.create({
          data: {
            employeeId: created.id,
            contractNo: dto.initialContract.contractNo,
            contractType: dto.initialContract.contractType as ContractType,
            startDate,
            endDate,
            status: deriveContractStatus(endDate),
            notes: dto.initialContract.notes ?? null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_CREATED',
          entityType: 'Employee',
          entityId: created.id,
          correlationId,
          metadataJson: { employeeCode: created.employeeCode, departmentId: created.departmentId },
        },
      });

      return created.id;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.employee.created',
      departmentId: dto.departmentId,
    });
    return this.getEmployeeById(auth, createdId);
  }

  async getOwnEmployeeProfileForEss(auth: AuthContext): Promise<EmployeeDetailDto> {
    this.scopeAuth.getGrant(auth, 'ess:self:view');
    if (!auth.employeeId) {
      throw new NotFoundException({
        code: 'ESS_EMPLOYEE_UNLINKED',
        messageKey: 'ess.messages.noEmployeeLinked',
        message: 'No linked employee record found for this account.',
      });
    }
    return this.getEmployeeByIdInternal(auth, auth.employeeId, true);
  }

  async applyApprovedEssProfileChangeInTx(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      fieldType: string;
      proposedValueLo?: string | null;
      proposedValueEn?: string | null;
      proposedValueSecretEnc?: string | null;
      proposedContactJson?: unknown;
      actorUserId: string;
      actorRole: string | null;
      requestCode: string;
      reason: string;
      correlationId: string;
    },
  ): Promise<void> {
    const emp = await tx.employee.findFirst({
      where: { id: params.employeeId, deletedAt: null },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const valueText = (params.proposedValueEn ?? params.proposedValueLo ?? '').trim();

    if (params.fieldType === 'PERSONAL_PHONE') {
      await tx.employee.update({
        where: { id: emp.id },
        data: { personalPhone: valueText || null },
      });
    } else if (params.fieldType === 'WORK_PHONE') {
      await tx.employee.update({
        where: { id: emp.id },
        data: { workPhone: valueText || null },
      });
    } else if (params.fieldType === 'ADDRESS_LO') {
      await tx.employee.update({
        where: { id: emp.id },
        data: { addressLo: (params.proposedValueLo ?? valueText).trim() || null },
      });
    } else if (params.fieldType === 'ADDRESS_EN') {
      await tx.employee.update({
        where: { id: emp.id },
        data: { addressEn: (params.proposedValueEn ?? valueText).trim() || null },
      });
    } else if (params.fieldType === 'DATE_OF_BIRTH' && valueText) {
      await tx.employee.update({
        where: { id: emp.id },
        data: { dateOfBirth: parseDateOnlyUtc(valueText) },
      });
    } else if (params.fieldType === 'NATIONAL_ID' && params.proposedValueSecretEnc) {
      const plainNationalId = decryptSecretAesGcm(params.proposedValueSecretEnc, masterKey);
      await tx.employee.update({
        where: { id: emp.id },
        data: {
          nationalIdEnc: params.proposedValueSecretEnc,
          nationalIdMasked: maskNationalId(plainNationalId),
        },
      });
    } else if (
      params.fieldType === 'EMERGENCY_CONTACT' &&
      params.proposedContactJson &&
      typeof params.proposedContactJson === 'object'
    ) {
      const c = params.proposedContactJson as Record<string, unknown>;
      await tx.employeeContact.create({
        data: {
          employeeId: emp.id,
          contactName: String(c.contactName ?? ''),
          relationshipLo: String(c.relationshipLo ?? ''),
          relationshipEn: String(c.relationshipEn ?? ''),
          phone: String(c.phone ?? ''),
          alternatePhone: c.alternatePhone ? String(c.alternatePhone) : null,
          email: c.email ? String(c.email) : null,
          address: c.address ? String(c.address) : null,
          isEmergency: c.isEmergency !== undefined ? Boolean(c.isEmergency) : true,
          isPrimary: Boolean(c.isPrimary),
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        moduleCode: 'M02',
        action: 'ESS_PROFILE_CHANGE_APPLIED',
        entityType: 'Employee',
        entityId: emp.id,
        correlationId: params.correlationId,
        metadataJson: {
          requestCode: params.requestCode,
          fieldType: params.fieldType,
          reason: params.reason,
        },
      },
    });
  }

  async getEmployeeById(auth: AuthContext, employeeId: string): Promise<EmployeeDetailDto> {
    return this.getEmployeeByIdInternal(auth, employeeId, false);
  }

  private async getEmployeeByIdInternal(
    auth: AuthContext,
    employeeId: string,
    essOwnBypass: boolean,
  ): Promise<EmployeeDetailDto> {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      include: {
        department: true,
        position: true,
        manager: { select: { id: true, employeeCode: true, fullNameLo: true, fullNameEn: true } },
        directReports: {
          where: { deletedAt: null },
          include: { position: true },
          orderBy: { employeeCode: 'asc' },
        },
        employmentHistory: {
          orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
          include: {
            fromDepartment: { select: { code: true } },
            toDepartment: { select: { code: true } },
            fromPosition: { select: { titleLo: true, titleEn: true } },
            toPosition: { select: { titleLo: true, titleEn: true } },
            changedByUser: { select: { username: true } },
          },
        },
        contracts: {
          orderBy: [{ startDate: 'desc' }],
          include: { fileObject: { select: { originalName: true } } },
        },
        documents: {
          orderBy: [{ createdAt: 'desc' }],
          include: { fileObject: true },
        },
        contacts: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }

    if (!essOwnBypass) {
      this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:view', emp);
    } else if (!auth.employeeId || emp.id !== auth.employeeId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Employees may only access their own HR record.',
      });
    }
    const canViewPii = this.scopeAuth.canViewEmployeePii(auth, emp.id);

    let nationalId: string | null = null;
    if (canViewPii && emp.nationalIdEnc) {
      try {
        const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
        nationalId = decryptSecretAesGcm(emp.nationalIdEnc, masterKey);
      } catch {
        nationalId = emp.nationalIdMasked;
      }
    }

    const mappedContracts: EmployeeContractDto[] = emp.contracts.map((c) => ({
      id: c.id,
      contractNo: c.contractNo,
      contractType: c.contractType as ContractTypeDto,
      startDate: formatIsoDateOnly(c.startDate)!,
      endDate: formatIsoDateOnly(c.endDate),
      status: deriveContractStatus(c.endDate, c.status) as ContractStatusDto,
      fileObjectId: canViewPii ? c.fileObjectId : null,
      fileName: canViewPii ? (c.fileObject?.originalName ?? null) : null,
      notes: canViewPii ? c.notes : null,
      createdAt: c.createdAt.toISOString(),
    }));

    const activeContract = mappedContracts.find((c) => c.status !== 'TERMINATED') ?? null;

    const visibleDocs: EmployeeDocumentDto[] = emp.documents
      .filter((d) => canViewPii || !d.isConfidential)
      .map((d) => ({
        id: d.id,
        docType: d.docType as EmployeeDocTypeDto,
        titleLo: d.titleLo,
        titleEn: d.titleEn,
        fileObjectId: d.fileObjectId,
        originalName: d.fileObject.originalName,
        mimeType: d.fileObject.mimeType,
        sizeBytes: d.fileObject.sizeBytes,
        sha256: d.fileObject.sha256,
        issuedAt: formatIsoDateOnly(d.issuedAt),
        expiresAt: formatIsoDateOnly(d.expiresAt),
        isConfidential: d.isConfidential,
        createdAt: d.createdAt.toISOString(),
      }));

    const visibleContacts: EmployeeContactDto[] = canViewPii
      ? emp.contacts.map((c) => ({
          id: c.id,
          contactName: c.contactName,
          relationshipLo: c.relationshipLo,
          relationshipEn: c.relationshipEn,
          phone: c.phone,
          alternatePhone: c.alternatePhone,
          email: c.email,
          address: c.address,
          isEmergency: c.isEmergency,
          isPrimary: c.isPrimary,
        }))
      : [];

    const mappedHistory: EmploymentHistoryDto[] = emp.employmentHistory.map((h) => ({
      id: h.id,
      eventType: h.eventType as EmploymentHistoryEventTypeDto,
      fromDepartmentCode: h.fromDepartment?.code ?? null,
      toDepartmentCode: h.toDepartment?.code ?? null,
      fromPositionTitleEn: h.fromPosition?.titleEn ?? null,
      fromPositionTitleLo: h.fromPosition?.titleLo ?? null,
      toPositionTitleEn: h.toPosition?.titleEn ?? null,
      toPositionTitleLo: h.toPosition?.titleLo ?? null,
      fromStatus: (h.fromStatus as EmploymentStatusDto | null) ?? null,
      toStatus: (h.toStatus as EmploymentStatusDto | null) ?? null,
      effectiveDate: formatIsoDateOnly(h.effectiveDate)!,
      note: h.note,
      changedByUsername: h.changedByUser?.username ?? null,
      createdAt: h.createdAt.toISOString(),
    }));

    return {
      id: emp.id,
      employeeCode: emp.employeeCode,
      fullNameLo: emp.fullNameLo,
      fullNameEn: emp.fullNameEn,
      workEmail: emp.workEmail,
      workPhone: emp.workPhone,
      departmentId: emp.departmentId,
      departmentCode: emp.department.code,
      departmentNameLo: emp.department.nameLo,
      departmentNameEn: emp.department.nameEn,
      positionId: emp.positionId,
      positionCode: emp.position?.code ?? null,
      positionTitleLo: emp.position?.titleLo ?? null,
      positionTitleEn: emp.position?.titleEn ?? null,
      managerId: emp.managerId,
      managerCode: emp.manager?.employeeCode ?? null,
      managerNameLo: emp.manager?.fullNameLo ?? null,
      managerNameEn: emp.manager?.fullNameEn ?? null,
      employmentStatus: emp.employmentStatus as EmploymentStatusDto,
      hireDate: formatIsoDateOnly(emp.hireDate),
      activeContractEndDate: activeContract?.endDate ?? null,
      activeContractStatus: activeContract?.status ?? null,
      isDemoRecord: emp.isDemoRecord,
      gender: (emp.gender as GenderDto | null) ?? null,
      terminatedAt: formatIsoDateOnly(emp.terminatedAt),
      deactivationReason: emp.deactivationReason,
      canViewPii,
      dateOfBirth: canViewPii ? formatIsoDateOnly(emp.dateOfBirth) : null,
      nationalId,
      personalPhone: canViewPii ? emp.personalPhone : null,
      addressLo: canViewPii ? emp.addressLo : null,
      addressEn: canViewPii ? emp.addressEn : null,
      salaryGradeNote: canViewPii ? emp.salaryGradeNote : null,
      directReports: emp.directReports.map((dr) => ({
        id: dr.id,
        employeeCode: dr.employeeCode,
        fullNameLo: dr.fullNameLo,
        fullNameEn: dr.fullNameEn,
        positionTitleLo: dr.position?.titleLo ?? null,
        positionTitleEn: dr.position?.titleEn ?? null,
        employmentStatus: dr.employmentStatus as EmploymentStatusDto,
      })),
      employmentHistory: mappedHistory,
      contracts: mappedContracts,
      documents: visibleDocs,
      contacts: visibleContacts,
    };
  }

  async updateEmployee(
    auth: AuthContext,
    employeeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeDetailDto> {
    const dto = updateEmployeeSchema.parse(rawBody);
    const existing = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', existing);

    if (dto.departmentId && dto.departmentId !== existing.departmentId) {
      this.scopeAuth.assertDepartmentFilterAllowed(auth, 'hr:employee:update', dto.departmentId);
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, deletedAt: null },
      });
      if (!dept) {
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Invalid departmentId.',
        });
      }
    }

    if (dto.managerId !== undefined && dto.managerId !== null) {
      await this.assertNoManagerCycle(employeeId, dto.managerId);
    }

    if (dto.workEmail && dto.workEmail !== existing.workEmail) {
      const dup = await this.prisma.employee.findUnique({ where: { workEmail: dto.workEmail } });
      if (dup && dup.id !== employeeId) {
        throw new ConflictException({
          code: 'CONFLICT_DUPLICATE',
          message: `Work email ${dto.workEmail} already belongs to another employee.`,
        });
      }
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    let nationalIdEncPatch: string | null | undefined;
    let nationalIdMaskedPatch: string | null | undefined;
    if (dto.nationalId !== undefined) {
      if (dto.nationalId && dto.nationalId.trim()) {
        nationalIdEncPatch = encryptSecretAesGcm(dto.nationalId.trim(), masterKey);
        nationalIdMaskedPatch = maskNationalId(dto.nationalId);
      } else {
        nationalIdEncPatch = null;
        nationalIdMaskedPatch = null;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: existing.id },
        data: {
          ...(dto.fullNameLo !== undefined ? { fullNameLo: dto.fullNameLo } : {}),
          ...(dto.fullNameEn !== undefined ? { fullNameEn: dto.fullNameEn } : {}),
          ...(dto.gender !== undefined ? { gender: dto.gender as Gender | null } : {}),
          ...(dto.dateOfBirth !== undefined
            ? { dateOfBirth: parseDateOnlyUtc(dto.dateOfBirth) }
            : {}),
          ...(nationalIdEncPatch !== undefined
            ? { nationalIdEnc: nationalIdEncPatch, nationalIdMasked: nationalIdMaskedPatch }
            : {}),
          ...(dto.personalPhone !== undefined
            ? { personalPhone: dto.personalPhone?.trim() || null }
            : {}),
          ...(dto.workPhone !== undefined ? { workPhone: dto.workPhone?.trim() || null } : {}),
          ...(dto.workEmail !== undefined ? { workEmail: dto.workEmail?.trim() || null } : {}),
          ...(dto.addressLo !== undefined ? { addressLo: dto.addressLo?.trim() || null } : {}),
          ...(dto.addressEn !== undefined ? { addressEn: dto.addressEn?.trim() || null } : {}),
          ...(dto.salaryGradeNote !== undefined
            ? { salaryGradeNote: dto.salaryGradeNote?.trim() || null }
            : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.positionId !== undefined ? { positionId: dto.positionId } : {}),
          ...(dto.managerId !== undefined ? { managerId: dto.managerId } : {}),
          ...(dto.employmentStatus !== undefined
            ? { employmentStatus: dto.employmentStatus as EmploymentStatus }
            : {}),
          ...(dto.hireDate !== undefined ? { hireDate: parseDateOnlyUtc(dto.hireDate) } : {}),
        },
      });

      const deptChanged = dto.departmentId && dto.departmentId !== existing.departmentId;
      const posChanged = dto.positionId !== undefined && dto.positionId !== existing.positionId;
      const statusChanged =
        dto.employmentStatus !== undefined && dto.employmentStatus !== existing.employmentStatus;
      const managerChanged = dto.managerId !== undefined && dto.managerId !== existing.managerId;

      if (deptChanged || posChanged || statusChanged || managerChanged) {
        const eventType = deptChanged
          ? EmploymentHistoryEventType.TRANSFERRED
          : posChanged
            ? EmploymentHistoryEventType.PROMOTED
            : statusChanged
              ? EmploymentHistoryEventType.STATUS_CHANGED
              : EmploymentHistoryEventType.MANAGER_CHANGED;

        await tx.employmentHistory.create({
          data: {
            employeeId: existing.id,
            eventType,
            fromDepartmentId: existing.departmentId,
            toDepartmentId: dto.departmentId ?? existing.departmentId,
            fromPositionId: existing.positionId,
            toPositionId: dto.positionId !== undefined ? dto.positionId : existing.positionId,
            fromStatus: existing.employmentStatus,
            toStatus:
              dto.employmentStatus !== undefined
                ? (dto.employmentStatus as EmploymentStatus)
                : existing.employmentStatus,
            effectiveDate: new Date(),
            note: dto.changeNote ?? `Updated via HR (${eventType})`,
            changedByUserId: auth.userId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_UPDATED',
          entityType: 'Employee',
          entityId: existing.id,
          correlationId,
          metadataJson: { employeeCode: existing.employeeCode },
        },
      });
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.employee.updated',
      departmentId: dto.departmentId ?? existing.departmentId,
    });
    return this.getEmployeeById(auth, existing.id);
  }

  async deactivateEmployee(
    auth: AuthContext,
    employeeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeDetailDto> {
    const dto = deactivateEmployeeSchema.parse(rawBody);
    const existing = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      include: { user: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:delete', existing);

    if (auth.employeeId && auth.employeeId === employeeId) {
      throw new ForbiddenException({
        code: 'RBAC_SELF_ACTION_FORBIDDEN',
        message: 'Cannot deactivate your own employee profile.',
      });
    }

    const effectiveDate = parseDateOnlyUtc(dto.effectiveDate) ?? new Date();
    const linkedSessions = existing.user
      ? await this.prisma.userSession.findMany({
          where: { userId: existing.user.id, revokedAt: null },
          select: { id: true },
        })
      : [];

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: existing.id },
        data: {
          employmentStatus: EmploymentStatus.TERMINATED,
          terminatedAt: effectiveDate,
          deactivationReason: dto.reason,
        },
      });

      await tx.employmentHistory.create({
        data: {
          employeeId: existing.id,
          eventType: EmploymentHistoryEventType.DEACTIVATED,
          fromDepartmentId: existing.departmentId,
          toDepartmentId: existing.departmentId,
          fromPositionId: existing.positionId,
          toPositionId: existing.positionId,
          fromStatus: existing.employmentStatus,
          toStatus: EmploymentStatus.TERMINATED,
          effectiveDate,
          note: dto.reason,
          changedByUserId: auth.userId,
        },
      });

      if (existing.user) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: { isActive: false },
        });
        await tx.userSession.updateMany({
          where: { userId: existing.user.id, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'EMPLOYEE_DEACTIVATED' },
        });
        await tx.refreshToken.updateMany({
          where: { userId: existing.user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_DEACTIVATED',
          entityType: 'Employee',
          entityId: existing.id,
          correlationId,
          metadataJson: { reason: dto.reason },
        },
      });
    });

    for (const s of linkedSessions) {
      await this.redisService
        .getClient()
        .setex(`session:revoked:${s.id}`, 3600, '1')
        .catch(() => undefined);
    }

    this.sseService.emit({
      module: 'M02',
      event: 'hr.employee.deactivated',
      departmentId: existing.departmentId,
    });
    return this.getEmployeeById(auth, existing.id);
  }

  async reactivateEmployee(
    auth: AuthContext,
    employeeId: string,
    correlationId: string,
  ): Promise<EmployeeDetailDto> {
    const existing = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      include: { user: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:delete', existing);

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: existing.id },
        data: {
          employmentStatus: EmploymentStatus.ACTIVE,
          terminatedAt: null,
          deactivationReason: null,
        },
      });
      if (existing.user) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: { isActive: true },
        });
      }
      await tx.employmentHistory.create({
        data: {
          employeeId: existing.id,
          eventType: EmploymentHistoryEventType.REACTIVATED,
          fromDepartmentId: existing.departmentId,
          toDepartmentId: existing.departmentId,
          fromStatus: existing.employmentStatus,
          toStatus: EmploymentStatus.ACTIVE,
          effectiveDate: new Date(),
          note: 'Reactivated by HR',
          changedByUserId: auth.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_REACTIVATED',
          entityType: 'Employee',
          entityId: existing.id,
          correlationId,
        },
      });
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.employee.reactivated',
      departmentId: existing.departmentId,
    });
    return this.getEmployeeById(auth, existing.id);
  }

  async addContract(
    auth: AuthContext,
    employeeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeContractDto> {
    const dto = createContractSchema.parse(rawBody);
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', emp);

    const startDate = parseDateOnlyUtc(dto.startDate)!;
    const endDate = parseDateOnlyUtc(dto.endDate);
    if (endDate && endDate.getTime() < startDate.getTime()) {
      throw new UnprocessableEntityException({
        code: 'POLICY_VIOLATION',
        message: 'Contract end date cannot precede start date.',
      });
    }

    const dup = await this.prisma.employeeContract.findUnique({
      where: { contractNo: dto.contractNo },
    });
    if (dup) {
      throw new ConflictException({
        code: 'CONFLICT_DUPLICATE',
        message: `Contract ${dto.contractNo} already exists.`,
      });
    }

    const status = deriveContractStatus(endDate);
    const created = await this.prisma.$transaction(async (tx) => {
      const ctr = await tx.employeeContract.create({
        data: {
          employeeId,
          contractNo: dto.contractNo,
          contractType: dto.contractType as ContractType,
          startDate,
          endDate,
          status,
          fileObjectId: dto.fileObjectId ?? null,
          notes: dto.notes ?? null,
        },
        include: { fileObject: { select: { originalName: true } } },
      });

      await tx.employmentHistory.create({
        data: {
          employeeId,
          eventType: EmploymentHistoryEventType.CONTRACT_RENEWED,
          toDepartmentId: emp.departmentId,
          toPositionId: emp.positionId,
          toStatus: emp.employmentStatus,
          effectiveDate: startDate,
          note: `Contract ${dto.contractNo} (${dto.contractType})`,
          changedByUserId: auth.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'CONTRACT_CREATED',
          entityType: 'EmployeeContract',
          entityId: ctr.id,
          correlationId,
          metadataJson: { contractNo: ctr.contractNo, employeeId },
        },
      });
      return ctr;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.contract.created',
      departmentId: emp.departmentId,
    });
    return {
      id: created.id,
      contractNo: created.contractNo,
      contractType: created.contractType as ContractTypeDto,
      startDate: formatIsoDateOnly(created.startDate)!,
      endDate: formatIsoDateOnly(created.endDate),
      status: deriveContractStatus(created.endDate, created.status) as ContractStatusDto,
      fileObjectId: created.fileObjectId,
      fileName: created.fileObject?.originalName ?? null,
      notes: created.notes,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async updateContract(
    auth: AuthContext,
    contractId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeContractDto> {
    const dto = updateContractSchema.parse(rawBody);
    const existing = await this.prisma.employeeContract.findUnique({
      where: { id: contractId },
      include: { employee: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Contract not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', existing.employee);

    const startDate = dto.startDate ? parseDateOnlyUtc(dto.startDate)! : existing.startDate;
    const endDate = dto.endDate !== undefined ? parseDateOnlyUtc(dto.endDate) : existing.endDate;
    if (endDate && endDate.getTime() < startDate.getTime()) {
      throw new UnprocessableEntityException({
        code: 'POLICY_VIOLATION',
        message: 'Contract end date cannot precede start date.',
      });
    }

    const derivedStatus = deriveContractStatus(
      endDate,
      (dto.status as ContractStatus | undefined) ?? existing.status,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const ctr = await tx.employeeContract.update({
        where: { id: contractId },
        data: {
          ...(dto.contractType !== undefined
            ? { contractType: dto.contractType as ContractType }
            : {}),
          startDate,
          endDate,
          status: derivedStatus,
          ...(dto.fileObjectId !== undefined ? { fileObjectId: dto.fileObjectId } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        },
        include: { fileObject: { select: { originalName: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'CONTRACT_UPDATED',
          entityType: 'EmployeeContract',
          entityId: ctr.id,
          correlationId,
        },
      });
      return ctr;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.contract.updated',
      departmentId: existing.employee.departmentId,
    });
    return {
      id: updated.id,
      contractNo: updated.contractNo,
      contractType: updated.contractType as ContractTypeDto,
      startDate: formatIsoDateOnly(updated.startDate)!,
      endDate: formatIsoDateOnly(updated.endDate),
      status: updated.status as ContractStatusDto,
      fileObjectId: updated.fileObjectId,
      fileName: updated.fileObject?.originalName ?? null,
      notes: updated.notes,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async attachDocument(
    auth: AuthContext,
    employeeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeDocumentDto> {
    const dto = attachEmployeeDocumentSchema.parse(rawBody);
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', emp);

    const fileObj = await this.prisma.fileObject.findUnique({ where: { id: dto.fileObjectId } });
    if (!fileObj || fileObj.status === 'DELETED') {
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Uploaded FileObject does not exist.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (fileObj.status === 'PENDING') {
        await tx.fileObject.update({
          where: { id: fileObj.id },
          data: { status: 'ACTIVE' },
        });
      }
      const doc = await tx.employeeDocument.create({
        data: {
          employeeId,
          docType: dto.docType as EmployeeDocType,
          titleLo: dto.titleLo,
          titleEn: dto.titleEn,
          fileObjectId: fileObj.id,
          issuedAt: parseDateOnlyUtc(dto.issuedAt),
          expiresAt: parseDateOnlyUtc(dto.expiresAt),
          isConfidential: dto.isConfidential,
          uploadedByUserId: auth.userId,
        },
        include: { fileObject: true },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_DOCUMENT_ATTACHED',
          entityType: 'EmployeeDocument',
          entityId: doc.id,
          correlationId,
          metadataJson: { employeeId, docType: dto.docType, fileObjectId: fileObj.id },
        },
      });
      return doc;
    });

    this.sseService.emit({
      module: 'M02',
      event: 'hr.document.attached',
      departmentId: emp.departmentId,
    });
    return {
      id: created.id,
      docType: created.docType as EmployeeDocTypeDto,
      titleLo: created.titleLo,
      titleEn: created.titleEn,
      fileObjectId: created.fileObjectId,
      originalName: created.fileObject.originalName,
      mimeType: created.fileObject.mimeType,
      sizeBytes: created.fileObject.sizeBytes,
      sha256: created.fileObject.sha256,
      issuedAt: formatIsoDateOnly(created.issuedAt),
      expiresAt: formatIsoDateOnly(created.expiresAt),
      isConfidential: created.isConfidential,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async presignDocumentDownload(auth: AuthContext, docId: string, correlationId: string) {
    const doc = await this.prisma.employeeDocument.findUnique({
      where: { id: docId },
      include: { employee: true, fileObject: true },
    });
    if (!doc) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Document not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:view', doc.employee);

    if (doc.isConfidential && !this.scopeAuth.canViewEmployeePii(auth, doc.employeeId)) {
      throw new ForbiddenException({
        code: 'RBAC_PERMISSION_DENIED',
        messageKey: 'errors.rbac.denied',
        message: 'PII clearance (hr:pii:read) is required to download confidential HR documents.',
      });
    }

    const presign = await this.storage.createPresignedDownload(doc.fileObject.objectKey, 300);
    await this.prisma.auditLog.create({
      data: {
        actorUserId: auth.userId,
        actorRole: auth.roleCodes[0] ?? null,
        moduleCode: 'M02',
        action: 'FILE_ACCESSED',
        entityType: 'EmployeeDocument',
        entityId: doc.id,
        correlationId,
        metadataJson: { employeeId: doc.employeeId, fileObjectId: doc.fileObjectId },
      },
    });
    return {
      ...presign,
      originalName: doc.fileObject.originalName,
    };
  }

  async deleteDocument(auth: AuthContext, docId: string, correlationId: string) {
    const doc = await this.prisma.employeeDocument.findUnique({
      where: { id: docId },
      include: { employee: true },
    });
    if (!doc) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Document not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', doc.employee);

    await this.prisma.$transaction([
      this.prisma.employeeDocument.delete({ where: { id: docId } }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_DOCUMENT_DELETED',
          entityType: 'EmployeeDocument',
          entityId: docId,
          correlationId,
        },
      }),
    ]);
    return { deleted: true };
  }

  async addContact(
    auth: AuthContext,
    employeeId: string,
    rawBody: unknown,
    correlationId: string,
  ): Promise<EmployeeContactDto> {
    const dto = upsertEmployeeContactSchema.parse(rawBody);
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Employee not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', emp);

    const created = await this.prisma.$transaction(async (tx) => {
      const contact = await tx.employeeContact.create({
        data: {
          employeeId,
          contactName: dto.contactName,
          relationshipLo: dto.relationshipLo,
          relationshipEn: dto.relationshipEn,
          phone: dto.phone,
          alternatePhone: dto.alternatePhone?.trim() || null,
          email: dto.email?.trim() || null,
          address: dto.address?.trim() || null,
          isEmergency: dto.isEmergency,
          isPrimary: dto.isPrimary,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_CONTACT_CREATED',
          entityType: 'EmployeeContact',
          entityId: contact.id,
          correlationId,
        },
      });
      return contact;
    });

    return {
      id: created.id,
      contactName: created.contactName,
      relationshipLo: created.relationshipLo,
      relationshipEn: created.relationshipEn,
      phone: created.phone,
      alternatePhone: created.alternatePhone,
      email: created.email,
      address: created.address,
      isEmergency: created.isEmergency,
      isPrimary: created.isPrimary,
    };
  }

  async deleteContact(auth: AuthContext, contactId: string, correlationId: string) {
    const existing = await this.prisma.employeeContact.findUnique({
      where: { id: contactId },
      include: { employee: true },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Contact not found.' });
    }
    this.scopeAuth.assertCanAccessEmployeeRecord(auth, 'hr:employee:update', existing.employee);

    await this.prisma.$transaction([
      this.prisma.employeeContact.delete({ where: { id: contactId } }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'EMPLOYEE_CONTACT_DELETED',
          entityType: 'EmployeeContact',
          entityId: contactId,
          correlationId,
        },
      }),
    ]);
    return { deleted: true };
  }

  async exportEmployees(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = exportRequestSchema.parse(rawBody);
    const { payload } = await this.getDashboard(
      auth,
      {
        ...dto,
        page: 1,
        pageSize: 100,
      },
      { includeAllRows: true },
    );

    const canExportPii = auth.permissionMap.has('hr:pii:read');
    let extraPiiMap = new Map<
      string,
      { dob: string | null; phone: string | null; nationalIdMasked: string | null }
    >();
    if (canExportPii && payload.table.items.length > 0) {
      const piiRows = await this.prisma.employee.findMany({
        where: { id: { in: payload.table.items.map((r) => r.id) } },
        select: { id: true, dateOfBirth: true, personalPhone: true, nationalIdMasked: true },
      });
      extraPiiMap = new Map(
        piiRows.map((p) => [
          p.id,
          {
            dob: formatIsoDateOnly(p.dateOfBirth),
            phone: p.personalPhone,
            nationalIdMasked: p.nationalIdMasked,
          },
        ]),
      );
    }

    const columns: Array<ExportColumnDef<EmployeeRowDto>> = [
      {
        headerLo: 'ລະຫັດພະນັກງານ',
        headerEn: 'Employee Code',
        value: (r) => r.employeeCode,
        width: 18,
      },
      { headerLo: 'ຊື່ (ລາວ)', headerEn: 'Name (LO)', value: (r) => r.fullNameLo, width: 26 },
      { headerLo: 'ຊື່ (ອັງກິດ)', headerEn: 'Name (EN)', value: (r) => r.fullNameEn, width: 26 },
      { headerLo: 'ພະແນກ', headerEn: 'Department', value: (r) => r.departmentCode, width: 14 },
      {
        headerLo: 'ຕຳແໜ່ງ',
        headerEn: 'Position',
        value: (r) => (dto.locale === 'lo' ? r.positionTitleLo : r.positionTitleEn) ?? '-',
        width: 24,
      },
      { headerLo: 'ອີເມວບໍລິສັດ', headerEn: 'Work Email', value: (r) => r.workEmail ?? '-', width: 28 },
      { headerLo: 'ສະຖານະ', headerEn: 'Status', value: (r) => r.employmentStatus, width: 14 },
      { headerLo: 'ວັນທີເຂົ້າວຽກ', headerEn: 'Hire Date', value: (r) => r.hireDate ?? '-', width: 14 },
      ...(canExportPii
        ? [
            {
              headerLo: 'ວັນເກີດ',
              headerEn: 'DOB',
              value: (r: EmployeeRowDto) => extraPiiMap.get(r.id)?.dob ?? '-',
              width: 14,
            },
            {
              headerLo: 'ເບີໂທສ່ວນຕົວ',
              headerEn: 'Personal Phone',
              value: (r: EmployeeRowDto) => extraPiiMap.get(r.id)?.phone ?? '-',
              width: 18,
            },
            {
              headerLo: 'ບັດປະຈຳຕົວ (Mask)',
              headerEn: 'National ID',
              value: (r: EmployeeRowDto) => extraPiiMap.get(r.id)?.nationalIdMasked ?? '-',
              width: 18,
            },
          ]
        : []),
    ];

    return this.exportService.generateExport<EmployeeRowDto>({
      auth,
      moduleCode: 'M02',
      format: dto.format,
      locale: dto.locale as Locale,
      titleLo: 'ລາຍງານທະບຽນພະນັກງານ M-Office (M02)',
      titleEn: 'M-Office Employee Directory Report (M02)',
      filters: {
        departmentId: dto.departmentId ?? null,
        from: dto.from ?? null,
        to: dto.to ?? null,
        crossFilterKey: dto.crossFilterKey ?? null,
        crossFilterValue: dto.crossFilterValue ?? null,
        piiIncluded: canExportPii,
      },
      rows: payload.table.items,
      columns,
      correlationId,
    });
  }

  private async assertNoManagerCycle(employeeId: string, candidateManagerId: string) {
    if (candidateManagerId === employeeId) {
      throw new UnprocessableEntityException({
        code: 'POLICY_VIOLATION',
        message: 'An employee cannot report to themselves.',
      });
    }
    let cursor: string | null = candidateManagerId;
    const visited = new Set<string>([employeeId]);
    let hops = 0;
    while (cursor && hops < 25) {
      if (visited.has(cursor)) {
        throw new UnprocessableEntityException({
          code: 'POLICY_VIOLATION',
          message: 'Circular reporting hierarchy detected.',
        });
      }
      visited.add(cursor);
      const mgr: { id: string; managerId: string | null } | null =
        await this.prisma.employee.findFirst({
          where: { id: cursor, deletedAt: null },
          select: { id: true, managerId: true },
        });
      if (!mgr) {
        throw new BadRequestException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Target reporting manager not found.',
        });
      }
      cursor = mgr.managerId;
      hops += 1;
    }
  }

  private buildEmployeeOrderBy(
    sortBy?: string,
    sortDir: 'asc' | 'desc' = 'asc',
  ): Prisma.EmployeeOrderByWithRelationInput {
    switch (sortBy) {
      case 'fullName':
        return { fullNameEn: sortDir };
      case 'hireDate':
        return { hireDate: sortDir };
      case 'employmentStatus':
        return { employmentStatus: sortDir };
      default:
        return { employeeCode: sortDir };
    }
  }

  async getMasterSummaryForDashboard(params: {
    auth: AuthContext;
    allowedDeptIds: string[] | null;
    ownEmployeeOnly: boolean;
    prevToStr: string;
  }): Promise<{
    totalEmployees: number;
    activeEmployees: number;
    previousTotalEmployees: number;
    activeDepartmentsCount: number;
    departments: Array<{
      id: string;
      code: string;
      nameLo: string;
      nameEn: string;
      sortOrder: number;
      isPlaceholder: boolean;
      isActive: boolean;
    }>;
    employeeCountByDept: Record<string, number>;
  }> {
    const prevToDate = parseDateOnlyUtc(params.prevToStr);
    const empWhere: Prisma.EmployeeWhereInput = {
      deletedAt: null,
      ...(params.ownEmployeeOnly ? { id: params.auth.employeeId ?? '' } : {}),
      ...(params.allowedDeptIds ? { departmentId: { in: params.allowedDeptIds } } : {}),
    };

    const [departments, employees] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          ...(params.allowedDeptIds ? { id: { in: params.allowedDeptIds } } : {}),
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
      this.prisma.employee.findMany({
        where: empWhere,
        select: {
          id: true,
          departmentId: true,
          employmentStatus: true,
          hireDate: true,
        },
      }),
    ]);

    const employeeCountByDept: Record<string, number> = {};
    let activeEmployees = 0;
    let previousTotalEmployees = 0;

    for (const e of employees) {
      employeeCountByDept[e.departmentId] = (employeeCountByDept[e.departmentId] ?? 0) + 1;
      if (e.employmentStatus === EmploymentStatus.ACTIVE) {
        activeEmployees += 1;
      }
      if (!e.hireDate || !prevToDate || e.hireDate <= prevToDate) {
        previousTotalEmployees += 1;
      }
    }

    return {
      totalEmployees: employees.length,
      activeEmployees,
      previousTotalEmployees,
      activeDepartmentsCount: departments.length,
      departments,
      employeeCountByDept,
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
    const { where: scopeWhere, appliedScope } = this.scopeAuth.buildEmployeeListWhere(
      params.auth,
      'hr:employee:view',
      params.departmentId,
    );
    const clauses: Prisma.EmployeeWhereInput[] = [scopeWhere, { deletedAt: null }];
    if (params.m13AllowedDeptIds && params.m13AllowedDeptIds.length > 0) {
      clauses.push({ departmentId: { in: params.m13AllowedDeptIds } });
    }
    if (params.from) {
      const f = parseDateOnlyUtc(params.from);
      if (f) clauses.push({ hireDate: { gte: f } });
    }
    if (params.to) {
      const t = parseDateOnlyUtc(params.to);
      if (t) clauses.push({ hireDate: { lte: t } });
    }

    const canReadPii =
      params.auth.roleCodes.includes('SUPER_ADMIN') || params.auth.permissionMap.has('hr:pii:read');

    const rowsRaw = await this.prisma.employee.findMany({
      where: { AND: clauses },
      orderBy: [{ employeeCode: 'asc' }],
      take: 5000,
      include: {
        department: { select: { code: true } },
        position: { select: { titleLo: true, titleEn: true } },
        contracts: {
          orderBy: { startDate: 'desc' },
          take: 1,
          select: { endDate: true },
        },
      },
    });

    return {
      appliedScope,
      rows: rowsRaw.map((emp) => ({
        employeeCode: emp.employeeCode,
        fullNameLo: emp.fullNameLo,
        fullNameEn: emp.fullNameEn,
        departmentCode: emp.department.code,
        positionTitle:
          (params.locale === 'lo' ? emp.position?.titleLo : emp.position?.titleEn) ?? '-',
        employmentStatus: emp.employmentStatus,
        hireDate: formatIsoDateOnly(emp.hireDate),
        workEmail: emp.workEmail,
        personalPhone: canReadPii ? emp.personalPhone : null,
        nationalIdMasked: canReadPii ? emp.nationalIdMasked : null,
        contractEndDate: formatIsoDateOnly(emp.contracts[0]?.endDate ?? null),
      })),
    };
  }
}

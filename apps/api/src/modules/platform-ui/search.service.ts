import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@moffice/database';
import { enDictionary, loDictionary, MODULE_REGISTRY } from '@moffice/config';
import type {
  DataScope,
  GlobalSearchResponseDto,
  ModuleCode,
  SearchResultItemDto,
} from '@moffice/types';
import { globalSearchQuerySchema } from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { ScopeAuthorizationService } from '../../platform/security/scope-authorization.service';

const SCOPE_ORDER: Record<DataScope, number> = {
  OWN: 1,
  ASSIGNED: 2,
  DEPARTMENT: 3,
  GLOBAL: 4,
};

@Injectable()
export class SearchService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ScopeAuthorizationService) private readonly scopeAuth: ScopeAuthorizationService,
  ) {}

  async search(
    auth: AuthContext,
    rawQuery: Record<string, unknown>,
  ): Promise<GlobalSearchResponseDto> {
    const query = globalSearchQuerySchema.parse(rawQuery);
    const term = query.q.toLowerCase();
    const results: SearchResultItemDto[] = [];

    // Compute caller's highest effective scope across granted permissions
    let appliedScope: DataScope = 'OWN';
    const departmentIds = new Set<string>();
    if (auth.departmentId) departmentIds.add(auth.departmentId);

    for (const grant of auth.permissions) {
      if (SCOPE_ORDER[grant.dataScope] > SCOPE_ORDER[appliedScope]) {
        appliedScope = grant.dataScope;
      }
      for (const depId of grant.departmentScopeIds) {
        departmentIds.add(depId);
      }
    }

    // 1. Permission-aware navigable workspace routes + 15 module directory
    const implementedRoutes: Array<{
      id: string;
      route: string;
      titleLo: string;
      titleEn: string;
      moduleCode: ModuleCode;
      requiredPermission?: string;
    }> = [
      {
        id: 'route-foundation',
        route: '/',
        titleLo: 'ພື້ນຖານລະບົບ ແລະ ສຸຂະພາບບໍລິການ',
        titleEn: 'System Foundation & Health',
        moduleCode: 'M15',
      },
      {
        id: 'route-hr',
        route: '/hr',
        titleLo: 'ຄຸ້ມຄອງບຸກຄະລາກອນ (M02)',
        titleEn: 'Human Resources (M02)',
        moduleCode: 'M02',
        requiredPermission: 'hr:employee:view',
      },
      {
        id: 'route-hr-depts',
        route: '/hr/departments',
        titleLo: 'ພະແນກ, ຕຳແໜ່ງ ແລະ ຜັງອົງກອນ (M02)',
        titleEn: 'Departments, Positions & Org Chart (M02)',
        moduleCode: 'M02',
        requiredPermission: 'hr:employee:view',
      },
      {
        id: 'route-hr-import',
        route: '/hr/import',
        titleLo: 'ນຳເຂົ້າຂໍ້ມູນພະນັກງານ Excel (M02)',
        titleEn: 'Excel Employee Import (M02)',
        moduleCode: 'M02',
        requiredPermission: 'hr:import:manage',
      },
      {
        id: 'route-hr-kpi',
        route: '/hr/kpi',
        titleLo: 'ການປະເມີນຜົນງານ KPI ພະນັກງານ (M02)',
        titleEn: 'HR KPI & Performance Evaluation (M02)',
        moduleCode: 'M02',
        requiredPermission: 'hr:kpi:view',
      },
      {
        id: 'route-leave',
        route: '/leave',
        titleLo: 'ລະບົບຄຸ້ມຄອງການລາພັກ (M04)',
        titleEn: 'Leave Management Center (M04)',
        moduleCode: 'M04',
        requiredPermission: 'leave:request:view',
      },
      {
        id: 'route-overtime',
        route: '/overtime',
        titleLo: 'ລະບົບຄຸ້ມຄອງວຽກລ່ວງເວລາ / ໂອທີ (M03)',
        titleEn: 'Overtime Management Center (M03)',
        moduleCode: 'M03',
        requiredPermission: 'overtime:request:view',
      },
      {
        id: 'route-attendance',
        route: '/attendance',
        titleLo: 'ແຜງຄວບຄຸມການເຂົ້າ-ອອກວຽກ (M03)',
        titleEn: 'Attendance Dashboard (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:record:view',
      },
      {
        id: 'route-attendance-timesheet',
        route: '/attendance/timesheet',
        titleLo: 'ບັນທຶກໂມງເຮັດວຽກ Timesheet (M03)',
        titleEn: 'Employee Timesheet (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:record:view',
      },
      {
        id: 'route-attendance-schedules',
        route: '/attendance/schedules',
        titleLo: 'ຕາຕະລາງ, ກະ ແລະ ວັນພັກ (M03)',
        titleEn: 'Work Schedules, Shifts & Holidays (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:schedule:manage',
      },
      {
        id: 'route-attendance-corrections',
        route: '/attendance/corrections',
        titleLo: 'ຄຳຂໍແກ້ໄຂເວລາ ແລະ ໄປວຽກ (M03)',
        titleEn: 'Attendance Corrections & Business Trips (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:record:view',
      },
      {
        id: 'route-attendance-import',
        route: '/attendance/import',
        titleLo: 'ນຳເຂົ້າຂໍ້ມູນສະແກນ CSV/Excel (M03)',
        titleEn: 'Manual Attendance CSV/Excel Import (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:import:manage',
      },
      {
        id: 'route-attendance-devices',
        route: '/attendance/devices',
        titleLo: 'ເຄື່ອງສະແກນ ZKTeco K50 & Gateway (M03)',
        titleEn: 'ZKTeco K50 Devices & Gateway Dashboard (M03)',
        moduleCode: 'M03',
        requiredPermission: 'attendance:device:view',
      },
      {
        id: 'route-master-dashboard',
        route: '/dashboard',
        titleLo: 'ແດຊບອດຫຼັກອົງກອນ (M01)',
        titleEn: 'Enterprise Master Dashboard (M01)',
        moduleCode: 'M01',
        requiredPermission: 'master:dashboard:view',
      },
      {
        id: 'route-reports',
        route: '/reports',
        titleLo: 'ສູນລາຍງານ ແລະ ການວິເຄາະ (M13)',
        titleEn: 'Reports and Analytics Center (M13)',
        moduleCode: 'M13',
        requiredPermission: 'reports:analytics:view',
      },
      {
        id: 'route-approvals',
        route: '/approvals',
        titleLo: 'ສູນອະນຸມັດດິຈິຕອນ (M07)',
        titleEn: 'Digital Approval Center (M07)',
        moduleCode: 'M07',
        requiredPermission: 'approvals:workflow:view',
      },
      {
        id: 'route-documents',
        route: '/documents',
        titleLo: 'ລະບົບຄຸ້ມຄອງເອກະສານ (M05)',
        titleEn: 'Document Management System (M05)',
        moduleCode: 'M05',
        requiredPermission: 'documents:record:view',
      },
      {
        id: 'route-tasks',
        route: '/tasks',
        titleLo: 'ມອບໝາຍວຽກ ແລະ ໂຄງການ (M06)',
        titleEn: 'Task & Project Management (M06)',
        moduleCode: 'M06',
        requiredPermission: 'tasks:item:view',
      },
      {
        id: 'route-vehicles',
        route: '/vehicles',
        titleLo: 'ຄຸ້ມຄອງພາຫະນະ ແລະ ການຂໍໃຊ້ລົດ (M09)',
        titleEn: 'Vehicle & Fleet Management (M09)',
        moduleCode: 'M09',
        requiredPermission: 'vehicles:fleet:view',
      },
      {
        id: 'route-meetings',
        route: '/meetings',
        titleLo: 'ການປະຊຸມ ແລະ ຈອງຫ້ອງປະຊຸມ (M10)',
        titleEn: 'Meeting & Room Booking (M10)',
        moduleCode: 'M10',
        requiredPermission: 'meetings:room:view',
      },
      {
        id: 'route-users',
        route: '/admin/users',
        titleLo: 'ຄຸ້ມຄອງຜູ້ໃຊ້ (M15)',
        titleEn: 'User Management (M15)',
        moduleCode: 'M15',
        requiredPermission: 'admin:users:view',
      },
      {
        id: 'route-roles',
        route: '/admin/roles',
        titleLo: 'ຈັດການບົດບາດ RBAC (M15)',
        titleEn: 'Role Editor (M15)',
        moduleCode: 'M15',
        requiredPermission: 'admin:roles:view',
      },
      {
        id: 'route-permissions',
        route: '/admin/permissions',
        titleLo: 'ຕາຕະລາງກຳນົດສິດທິ (M15)',
        titleEn: 'Permission Matrix (M15)',
        moduleCode: 'M15',
        requiredPermission: 'admin:roles:view',
      },
      {
        id: 'route-framework',
        route: '/admin/framework',
        titleLo: 'ສູນກວດສອບ UI ແລະ ກຣາຟອົງກອນ (M15)',
        titleEn: 'Enterprise UI & Chart Framework (M15)',
        moduleCode: 'M15',
        requiredPermission: 'admin:users:view',
      },
      {
        id: 'route-sessions',
        route: '/security/sessions',
        titleLo: 'ຈັດການເຊສຊັນຜູ້ໃຊ້ (M14)',
        titleEn: 'Session Management (M14)',
        moduleCode: 'M14',
        requiredPermission: 'security:sessions:view',
      },
      {
        id: 'route-audit',
        route: '/security',
        titleLo: 'ແຜງກວດສອບຄວາມປອດໄພ (M14)',
        titleEn: 'Security Audit Dashboard (M14)',
        moduleCode: 'M14',
        requiredPermission: 'security:audit:audit',
      },
      {
        id: 'route-ess',
        route: '/ess',
        titleLo: 'ພອດທອລບໍລິການຕົນເອງຂອງພະນັກງານ (M12 ESS)',
        titleEn: 'Employee Self-Service Portal (M12 ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-profile',
        route: '/ess/profile',
        titleLo: 'ປະຫວັດສ່ວນຕົວ & ຂໍແກ້ໄຂຂໍ້ມູນ HR (ESS)',
        titleEn: 'My Profile & HR Correction Requests (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-attendance',
        route: '/ess/attendance',
        titleLo: 'ການເຂົ້າ-ອອກວຽກ & ແກ້ໄຂເວລາຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Attendance & Check-In/Out (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-timesheet',
        route: '/ess/timesheet',
        titleLo: 'ຕາຕະລາງໂມງວຽກຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Timesheet (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-leave',
        route: '/ess/leave',
        titleLo: 'ມື້ລາພັກຄົງເຫຼືອ & ຄຳຂໍລາພັກ (ESS)',
        titleEn: 'My Leave Balance & Requests (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-tasks',
        route: '/ess/tasks',
        titleLo: 'ໜ້າວຽກຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Tasks (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-documents',
        route: '/ess/documents',
        titleLo: 'ເອກະສານຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Documents (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-approvals',
        route: '/ess/approvals',
        titleLo: 'ລາຍການອະນຸມັດຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Approvals (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'approvals:workflow:view',
      },
      {
        id: 'route-ess-meetings',
        route: '/ess/meetings',
        titleLo: 'ກອງປະຊຸມຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Meetings (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-vehicles',
        route: '/ess/vehicles',
        titleLo: 'ຄຳຂໍໃຊ້ພາຫະນະຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Vehicle Requests (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-assets',
        route: '/ess/assets',
        titleLo: 'ຊັບສິນທີ່ຖືຄອງຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Assigned Assets (ESS)',
        moduleCode: 'M12',
        requiredPermission: 'ess:self:view',
      },
      {
        id: 'route-ess-notifications',
        route: '/ess/notifications',
        titleLo: 'ການແຈ້ງເຕືອນຂອງຂ້ອຍ (ESS)',
        titleEn: 'My Notifications (ESS)',
        moduleCode: 'M12',
      },
      {
        id: 'route-ess-preferences',
        route: '/ess/preferences',
        titleLo: 'ການຕັ້ງຄ່າບັນຊີ ແລະ ພາສາ (ESS)',
        titleEn: 'Account and Language Preferences (ESS)',
        moduleCode: 'M12',
      },
      {
        id: 'route-ess-security',
        route: '/ess/security',
        titleLo: 'ຄວາມປອດໄພ ແລະ MFA ຂອງຂ້ອຍ (M12)',
        titleEn: 'My Security & MFA (M12)',
        moduleCode: 'M12',
      },
      {
        id: 'route-admin-operations',
        route: '/admin/operations',
        titleLo: 'ການດຳເນີນງານລະບົບ, ໂໝດບຳລຸງຮັກສາ ແລະ ຄວາມພ້ອມ Go-Live (M15)',
        titleEn: 'Operations, Maintenance Mode & Release Readiness (M15)',
        moduleCode: 'M15',
        requiredPermission: 'admin:users:view',
      },
    ];

    for (const r of implementedRoutes) {
      if (r.requiredPermission && !auth.permissionMap.has(r.requiredPermission)) continue;
      if (
        r.titleLo.toLowerCase().includes(term) ||
        r.titleEn.toLowerCase().includes(term) ||
        r.route.toLowerCase().includes(term) ||
        r.moduleCode.toLowerCase().includes(term)
      ) {
        results.push({
          id: r.id,
          category: 'MODULE',
          titleLo: r.titleLo,
          titleEn: r.titleEn,
          subtitleLo: r.route,
          subtitleEn: r.route,
          route: r.route,
          moduleCode: r.moduleCode,
        });
      }
    }

    for (const mod of MODULE_REGISTRY) {
      const titleLo = loDictionary.modules[mod.code];
      const titleEn = enDictionary.modules[mod.code];
      const canSee =
        mod.code === 'M12' ||
        auth.roleCodes.includes('SUPER_ADMIN') ||
        auth.roleCodes.includes('IT_ADMIN') ||
        auth.permissions.some((p) => p.moduleCode === mod.code);
      if (!canSee) continue;

      if (
        mod.code.toLowerCase().includes(term) ||
        mod.route.toLowerCase().includes(term) ||
        titleLo.toLowerCase().includes(term) ||
        titleEn.toLowerCase().includes(term)
      ) {
        results.push({
          id: `module-${mod.code}`,
          category: 'MODULE',
          titleLo: `${mod.code} · ${titleLo}`,
          titleEn: `${mod.code} · ${titleEn}`,
          subtitleLo: mod.phase,
          subtitleEn: mod.phase,
          route: mod.route,
          moduleCode: mod.code,
        });
      }
    }

    // 2. Scope-filtered Departments
    const deptWhere =
      appliedScope === 'GLOBAL'
        ? { deletedAt: null, isActive: true }
        : {
            deletedAt: null,
            isActive: true,
            id: { in: Array.from(departmentIds) },
          };

    const depts = await this.prisma.department.findMany({
      where: {
        ...deptWhere,
        OR: [
          { code: { contains: query.q, mode: 'insensitive' } },
          { nameLo: { contains: query.q, mode: 'insensitive' } },
          { nameEn: { contains: query.q, mode: 'insensitive' } },
        ],
      },
      take: 5,
      orderBy: { sortOrder: 'asc' },
    });

    for (const d of depts) {
      results.push({
        id: `dept-${d.id}`,
        category: 'DEPARTMENT',
        titleLo: `${d.code} · ${d.nameLo}`,
        titleEn: `${d.code} · ${d.nameEn}`,
        subtitleLo: 'ພະແນກໃນອົງກອນ LHSE',
        subtitleEn: 'LHSE Department',
        route: auth.permissionMap.has('admin:users:view')
          ? `/admin/users?departmentId=${d.id}`
          : '/',
        moduleCode: 'M15',
      });
    }

    // 3. Permission & Scope-filtered Users
    if (auth.permissionMap.has('admin:users:view')) {
      const { where: userScopeWhere } = this.scopeAuth.buildUserListWhere(auth, 'admin:users:view');
      const users = await this.prisma.user.findMany({
        where: {
          AND: [
            userScopeWhere,
            { deletedAt: null },
            {
              OR: [
                { username: { contains: query.q, mode: 'insensitive' } },
                { email: { contains: query.q, mode: 'insensitive' } },
                { displayNameLo: { contains: query.q, mode: 'insensitive' } },
                { displayNameEn: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          ],
        },
        include: { employee: { include: { department: true } } },
        take: 6,
      });

      for (const u of users) {
        results.push({
          id: `user-${u.id}`,
          category: 'USER',
          titleLo: u.displayNameLo,
          titleEn: u.displayNameEn,
          subtitleLo: `${u.username}${u.employee?.department ? ` · ${u.employee.department.code}` : ''}`,
          subtitleEn: `${u.username}${u.employee?.department ? ` · ${u.employee.department.code}` : ''}`,
          route: `/admin/users?search=${encodeURIComponent(u.username)}`,
          moduleCode: 'M15',
        });
      }
    }

    // 3b. Permission & Scope-filtered Employees (PII omitted from search!)
    if (auth.permissionMap.has('hr:employee:view')) {
      const { where: empScopeWhere } = this.scopeAuth.buildEmployeeListWhere(
        auth,
        'hr:employee:view',
      );
      const emps = await this.prisma.employee.findMany({
        where: {
          AND: [
            empScopeWhere,
            { deletedAt: null },
            {
              OR: [
                { employeeCode: { contains: query.q, mode: 'insensitive' } },
                { fullNameLo: { contains: query.q, mode: 'insensitive' } },
                { fullNameEn: { contains: query.q, mode: 'insensitive' } },
                { workEmail: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          ],
        },
        include: { department: true },
        take: 6,
      });

      for (const e of emps) {
        results.push({
          id: `emp-${e.id}`,
          category: 'USER',
          titleLo: `${e.employeeCode} · ${e.fullNameLo}`,
          titleEn: `${e.employeeCode} · ${e.fullNameEn}`,
          subtitleLo: `${e.department.code} · ${e.employmentStatus}`,
          subtitleEn: `${e.department.code} · ${e.employmentStatus}`,
          route: `/hr/employees/${e.id}`,
          moduleCode: 'M02',
        });
      }
    }

    // 4. Permission-filtered Roles
    if (auth.permissionMap.has('admin:roles:view')) {
      const roles = await this.prisma.role.findMany({
        where: {
          isActive: true,
          OR: [
            { code: { contains: query.q, mode: 'insensitive' } },
            { nameLo: { contains: query.q, mode: 'insensitive' } },
            { nameEn: { contains: query.q, mode: 'insensitive' } },
          ],
        },
        take: 5,
      });

      for (const r of roles) {
        results.push({
          id: `role-${r.id}`,
          category: 'ROLE',
          titleLo: `${r.code} · ${r.nameLo}`,
          titleEn: `${r.code} · ${r.nameEn}`,
          subtitleLo: r.defaultScope,
          subtitleEn: r.defaultScope,
          route: '/admin/roles',
          moduleCode: 'M15',
        });
      }
    }

    // 5. Permission & Scope-filtered Security Events
    if (auth.permissionMap.has('security:audit:audit')) {
      const { allowedDepartmentIds } = this.scopeAuth.assertDepartmentFilterAllowed(
        auth,
        'security:audit:audit',
      );
      const events = await this.prisma.securityEvent.findMany({
        where: {
          ...(allowedDepartmentIds
            ? { user: { employee: { departmentId: { in: allowedDepartmentIds } } } }
            : {}),
          OR: [
            { eventType: { contains: query.q, mode: 'insensitive' } },
            { usernameAttempt: { contains: query.q, mode: 'insensitive' } },
            { ipAddress: { contains: query.q, mode: 'insensitive' } },
          ],
        },
        orderBy: { occurredAt: 'desc' },
        take: 5,
      });

      for (const ev of events) {
        results.push({
          id: `sec-${ev.id}`,
          category: 'SECURITY_EVENT',
          titleLo: ev.eventType,
          titleEn: ev.eventType,
          subtitleLo: `${ev.severity}${ev.usernameAttempt ? ` · ${ev.usernameAttempt}` : ''}`,
          subtitleEn: `${ev.severity}${ev.usernameAttempt ? ` · ${ev.usernameAttempt}` : ''}`,
          route: `/security?search=${encodeURIComponent(ev.eventType)}`,
          moduleCode: 'M14',
        });
      }
    }

    // 6. Permission & Scope-filtered Approval Workflow Instances (M07)
    if (auth.permissionMap.has('approvals:workflow:view')) {
      const { appliedScope: aprScope, allowedDepartmentIds: aprDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'approvals:workflow:view');
      const instances = await this.prisma.workflowInstance.findMany({
        where: {
          AND: [
            aprScope === 'GLOBAL'
              ? {}
              : aprScope === 'DEPARTMENT' && aprDeptIds
                ? {
                    OR: [{ departmentId: { in: aprDeptIds } }, { requesterUserId: auth.userId }],
                  }
                : {
                    OR: [
                      { requesterUserId: auth.userId },
                      { tasks: { some: { assignedApproverUserId: auth.userId } } },
                    ],
                  },
            {
              OR: [
                { instanceCode: { contains: query.q, mode: 'insensitive' } },
                { subjectCode: { contains: query.q, mode: 'insensitive' } },
                { titleLo: { contains: query.q, mode: 'insensitive' } },
                { titleEn: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          ],
        },
        orderBy: { submittedAtUtc: 'desc' },
        take: 5,
      });

      for (const inst of instances) {
        results.push({
          id: `apr-${inst.id}`,
          category: 'APPROVAL',
          titleLo: `${inst.instanceCode} · ${inst.titleLo}`,
          titleEn: `${inst.instanceCode} · ${inst.titleEn}`,
          subtitleLo: `${inst.requestType} · ${inst.status}`,
          subtitleEn: `${inst.requestType} · ${inst.status}`,
          route: `/approvals?instanceId=${inst.id}`,
          moduleCode: 'M07',
        });
      }
    }

    // 7. Permission & Confidentiality-filtered Documents (M05)
    if (auth.permissionMap.has('documents:record:view')) {
      const { appliedScope: docScope, allowedDepartmentIds: docDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'documents:record:view');
      const hasGlobalConf =
        auth.roleCodes.includes('SUPER_ADMIN') ||
        auth.permissionMap.get('documents:confidential:view')?.dataScope === 'GLOBAL';
      const docs = await this.prisma.document.findMany({
        where: {
          AND: [
            { deletedAt: null },
            docScope === 'GLOBAL'
              ? {}
              : docScope === 'DEPARTMENT' && docDeptIds
                ? {
                    OR: [
                      { confidentiality: 'PUBLIC' },
                      { ownerDepartmentId: { in: docDeptIds } },
                      { createdByUserId: auth.userId },
                      { recipients: { some: { recipientDepartmentId: { in: docDeptIds } } } },
                    ],
                  }
                : {
                    OR: [
                      { confidentiality: 'PUBLIC' },
                      { createdByUserId: auth.userId },
                      { recipients: { some: { recipientUserId: auth.userId } } },
                      ...(auth.employeeId
                        ? [{ recipients: { some: { recipientEmployeeId: auth.employeeId } } }]
                        : []),
                    ],
                  },
            ...(hasGlobalConf
              ? []
              : [
                  {
                    OR: [
                      { confidentiality: { notIn: ['CONFIDENTIAL' as const, 'SECRET' as const] } },
                      { createdByUserId: auth.userId },
                      { recipients: { some: { recipientUserId: auth.userId } } },
                      ...(auth.employeeId
                        ? [{ recipients: { some: { recipientEmployeeId: auth.employeeId } } }]
                        : []),
                    ],
                  },
                ]),
            {
              OR: [
                { registryNumber: { contains: query.q, mode: 'insensitive' } },
                { titleLo: { contains: query.q, mode: 'insensitive' } },
                { titleEn: { contains: query.q, mode: 'insensitive' } },
                { metadataKeywords: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });

      for (const doc of docs) {
        results.push({
          id: `doc-${doc.id}`,
          category: 'DOCUMENT',
          titleLo: `${doc.registryNumber} · ${doc.titleLo}`,
          titleEn: `${doc.registryNumber} · ${doc.titleEn}`,
          subtitleLo: `${doc.direction} · ${doc.confidentiality} · ${doc.status}`,
          subtitleEn: `${doc.direction} · ${doc.confidentiality} · ${doc.status}`,
          route: `/documents?documentId=${doc.id}`,
          moduleCode: 'M05',
        });
      }
    }

    // 8. Permission & Scope-filtered Projects and Tasks (M06)
    if (auth.permissionMap.has('tasks:item:view')) {
      const { appliedScope: taskScope, allowedDepartmentIds: taskDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'tasks:item:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

      const projMemberOr: Prisma.ProjectWhereInput[] = [
        { ownerUserId: auth.userId },
        { members: { some: { userId: auth.userId } } },
        ...(auth.employeeId ? [{ members: { some: { employeeId: auth.employeeId } } }] : []),
      ];

      const projScopeClause: Prisma.ProjectWhereInput = isSuperAdmin
        ? {}
        : taskScope === 'GLOBAL'
          ? { OR: [{ isRestricted: false }, ...projMemberOr] }
          : taskScope === 'DEPARTMENT' && taskDeptIds
            ? {
                departmentId: { in: taskDeptIds },
                OR: [{ isRestricted: false }, ...projMemberOr],
              }
            : { OR: projMemberOr };

      const projects = await this.prisma.project.findMany({
        where: {
          AND: [
            { deletedAt: null },
            projScopeClause,
            {
              OR: [
                { code: { contains: query.q, mode: 'insensitive' as const } },
                { nameLo: { contains: query.q, mode: 'insensitive' as const } },
                { nameEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 4,
      });

      for (const proj of projects) {
        results.push({
          id: `prj-${proj.id}`,
          category: 'PROJECT',
          titleLo: `${proj.code} · ${proj.nameLo}`,
          titleEn: `${proj.code} · ${proj.nameEn}`,
          subtitleLo: proj.status,
          subtitleEn: proj.status,
          route: `/tasks?projectId=${proj.id}`,
          moduleCode: 'M06',
        });
      }

      const taskMemberOr: Prisma.TaskWhereInput[] = [
        { createdByUserId: auth.userId },
        { assignees: { some: { userId: auth.userId } } },
        { project: { ownerUserId: auth.userId } },
        { project: { members: { some: { userId: auth.userId } } } },
        ...(auth.employeeId
          ? [
              { assignees: { some: { employeeId: auth.employeeId } } },
              { project: { members: { some: { employeeId: auth.employeeId } } } },
            ]
          : []),
      ];

      const taskScopeClause: Prisma.TaskWhereInput = isSuperAdmin
        ? {}
        : taskScope === 'GLOBAL'
          ? {
              OR: [{ projectId: null }, { project: { isRestricted: false } }, ...taskMemberOr],
            }
          : taskScope === 'DEPARTMENT' && taskDeptIds
            ? {
                departmentId: { in: taskDeptIds },
                OR: [{ projectId: null }, { project: { isRestricted: false } }, ...taskMemberOr],
              }
            : { OR: taskMemberOr };

      const tasks = await this.prisma.task.findMany({
        where: {
          AND: [
            { deletedAt: null },
            taskScopeClause,
            {
              OR: [
                { taskCode: { contains: query.q, mode: 'insensitive' as const } },
                { titleLo: { contains: query.q, mode: 'insensitive' as const } },
                { titleEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        include: { status: { select: { code: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });

      for (const t of tasks) {
        results.push({
          id: `tsk-${t.id}`,
          category: 'TASK',
          titleLo: `${t.taskCode} · ${t.titleLo}`,
          titleEn: `${t.taskCode} · ${t.titleEn}`,
          subtitleLo: `${t.priority} · ${t.status.code}`,
          subtitleEn: `${t.priority} · ${t.status.code}`,
          route: `/tasks?taskId=${t.id}`,
          moduleCode: 'M06',
        });
      }
    }

    // 9. Permission & Scope-filtered Meeting Rooms and Bookings (M10)
    if (auth.permissionMap.has('meetings:room:view')) {
      const { appliedScope: mScope, allowedDepartmentIds: mDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'meetings:room:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

      const rooms = await this.prisma.meetingRoom.findMany({
        where: {
          AND: [
            { deletedAt: null, isActive: true },
            {
              OR: [
                { roomCode: { contains: query.q, mode: 'insensitive' as const } },
                { nameLo: { contains: query.q, mode: 'insensitive' as const } },
                { nameEn: { contains: query.q, mode: 'insensitive' as const } },
                { locationLo: { contains: query.q, mode: 'insensitive' as const } },
                { locationEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        orderBy: { roomCode: 'asc' },
        take: 4,
      });

      for (const room of rooms) {
        results.push({
          id: `rm-${room.id}`,
          category: 'MEETING_ROOM',
          titleLo: `${room.roomCode} · ${room.nameLo}`,
          titleEn: `${room.roomCode} · ${room.nameEn}`,
          subtitleLo: `${room.locationLo} (${room.capacity})`,
          subtitleEn: `${room.locationEn} (${room.capacity})`,
          route: `/meetings?roomId=${room.id}`,
          moduleCode: 'M10',
        });
      }

      const meetingParticipantOr: Prisma.RoomBookingWhereInput[] = [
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

      const meetingScopeClause: Prisma.RoomBookingWhereInput = isSuperAdmin
        ? {}
        : mScope === 'GLOBAL'
          ? {}
          : mScope === 'DEPARTMENT' && mDeptIds
            ? {
                OR: [{ departmentId: { in: mDeptIds } }, ...meetingParticipantOr],
              }
            : { OR: meetingParticipantOr };

      const bookings = await this.prisma.roomBooking.findMany({
        where: {
          AND: [
            { deletedAt: null },
            meetingScopeClause,
            {
              OR: [
                { bookingCode: { contains: query.q, mode: 'insensitive' as const } },
                { titleLo: { contains: query.q, mode: 'insensitive' as const } },
                { titleEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        include: {
          room: { select: { roomCode: true } },
          meeting: { select: { id: true } },
        },
        orderBy: { startAtUtc: 'desc' },
        take: 5,
      });

      for (const b of bookings) {
        results.push({
          id: `mtg-${b.id}`,
          category: 'MEETING',
          titleLo: `${b.bookingCode} · ${b.titleLo}`,
          titleEn: `${b.bookingCode} · ${b.titleEn}`,
          subtitleLo: `${b.room.roomCode} · ${b.occurrenceDateLocal} · ${b.status}`,
          subtitleEn: `${b.room.roomCode} · ${b.occurrenceDateLocal} · ${b.status}`,
          route: `/meetings/${b.meeting?.id ?? b.id}`,
          moduleCode: 'M10',
        });
      }
    }

    // 10. Permission & Scope-filtered Vehicles and Booking Requests (M09)
    if (
      auth.permissionMap.has('vehicles:fleet:view') ||
      auth.permissionMap.has('vehicles:booking:create')
    ) {
      const { appliedScope: vScope, allowedDepartmentIds: vDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'vehicles:fleet:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');

      const vehicles = await this.prisma.vehicle.findMany({
        where: {
          deletedAt: null,
          OR: [
            { vehicleCode: { contains: query.q, mode: 'insensitive' as const } },
            { plateNumber: { contains: query.q, mode: 'insensitive' as const } },
            { make: { contains: query.q, mode: 'insensitive' as const } },
            { model: { contains: query.q, mode: 'insensitive' as const } },
          ],
        },
        orderBy: { vehicleCode: 'asc' },
        take: 4,
      });

      for (const v of vehicles) {
        results.push({
          id: `veh-${v.id}`,
          category: 'VEHICLE',
          titleLo: `${v.vehicleCode} · ${v.plateNumber}`,
          titleEn: `${v.vehicleCode} · ${v.plateNumber}`,
          subtitleLo: `${v.make} ${v.model} · ${v.status}`,
          subtitleEn: `${v.make} ${v.model} · ${v.status}`,
          route: `/vehicles/${v.id}`,
          moduleCode: 'M09',
        });
      }

      const vOwnOr: Prisma.VehicleRequestWhereInput[] = [
        { requesterUserId: auth.userId },
        ...(auth.employeeId ? [{ requesterEmployeeId: auth.employeeId }] : []),
      ];
      const vScopeClause: Prisma.VehicleRequestWhereInput = isSuperAdmin
        ? {}
        : vScope === 'GLOBAL'
          ? {}
          : vScope === 'DEPARTMENT' && vDeptIds
            ? { OR: [{ departmentId: { in: vDeptIds } }, ...vOwnOr] }
            : { OR: vOwnOr };

      const vBookings = await this.prisma.vehicleRequest.findMany({
        where: {
          AND: [
            { deletedAt: null },
            vScopeClause,
            {
              OR: [
                { requestCode: { contains: query.q, mode: 'insensitive' as const } },
                { purposeLo: { contains: query.q, mode: 'insensitive' as const } },
                { purposeEn: { contains: query.q, mode: 'insensitive' as const } },
                { destinationLo: { contains: query.q, mode: 'insensitive' as const } },
                { destinationEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        include: { vehicle: { select: { plateNumber: true } } },
        orderBy: { departureAtUtc: 'desc' },
        take: 5,
      });

      for (const vb of vBookings) {
        results.push({
          id: `vreq-${vb.id}`,
          category: 'VEHICLE_BOOKING',
          titleLo: `${vb.requestCode} · ${vb.destinationLo}`,
          titleEn: `${vb.requestCode} · ${vb.destinationEn}`,
          subtitleLo: `${vb.vehicle?.plateNumber ?? '-'} · ${vb.departureDateLocal} · ${vb.status}`,
          subtitleEn: `${vb.vehicle?.plateNumber ?? '-'} · ${vb.departureDateLocal} · ${vb.status}`,
          route: `/vehicles?bookingId=${vb.id}`,
          moduleCode: 'M09',
        });
      }
    }

    // 11. Permission & Scope-filtered Leave Requests (M04)
    if (auth.permissionMap.has('leave:request:view')) {
      const { appliedScope: lvScope, allowedDepartmentIds: lvDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'leave:request:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
      const lvOwnOr: Prisma.LeaveRequestWhereInput[] = [
        { requesterUserId: auth.userId },
        ...(auth.employeeId ? [{ employeeId: auth.employeeId }] : []),
      ];
      const lvScopeClause: Prisma.LeaveRequestWhereInput = isSuperAdmin
        ? {}
        : lvScope === 'GLOBAL'
          ? {}
          : lvScope === 'DEPARTMENT' && lvDeptIds
            ? { OR: [{ departmentId: { in: lvDeptIds } }, ...lvOwnOr] }
            : { OR: lvOwnOr };

      const leaveRows = await this.prisma.leaveRequest.findMany({
        where: {
          AND: [
            { deletedAt: null },
            lvScopeClause,
            {
              OR: [
                { requestCode: { contains: query.q, mode: 'insensitive' as const } },
                { reasonLo: { contains: query.q, mode: 'insensitive' as const } },
                { reasonEn: { contains: query.q, mode: 'insensitive' as const } },
              ],
            },
          ],
        },
        include: {
          employee: { select: { fullNameLo: true, fullNameEn: true } },
          leaveType: { select: { nameLo: true, nameEn: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });

      for (const lr of leaveRows) {
        results.push({
          id: `lv-${lr.id}`,
          category: 'LEAVE_REQUEST',
          titleLo: `${lr.requestCode} · ${lr.employee.fullNameLo}`,
          titleEn: `${lr.requestCode} · ${lr.employee.fullNameEn}`,
          subtitleLo: `${lr.leaveType.nameLo} · ${lr.startDateLocal} (${lr.totalDays}d) · ${lr.status}`,
          subtitleEn: `${lr.leaveType.nameEn} · ${lr.startDateLocal} (${lr.totalDays}d) · ${lr.status}`,
          route: `/leave?requestId=${lr.id}`,
          moduleCode: 'M04',
        });
      }
    }

    // 12. Permission & Scope-filtered KPI Evaluations (M02)
    if (auth.permissionMap.has('hr:kpi:view')) {
      const { appliedScope: kpiScope, allowedDepartmentIds: kpiDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'hr:kpi:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
      const kpiOwnClause: Prisma.KpiEvaluationWhereInput = auth.employeeId
        ? { OR: [{ employeeId: auth.employeeId }, { reviewerEmployeeId: auth.employeeId }] }
        : { employeeId: '00000000-0000-0000-0000-000000000000' };
      const kpiScopeClause: Prisma.KpiEvaluationWhereInput = isSuperAdmin
        ? {}
        : kpiScope === 'GLOBAL'
          ? {}
          : kpiScope === 'DEPARTMENT' && kpiDeptIds
            ? { OR: [{ departmentId: { in: kpiDeptIds } }, kpiOwnClause] }
            : kpiOwnClause;

      const kpiRows = await this.prisma.kpiEvaluation.findMany({
        where: {
          AND: [
            { deletedAt: null },
            kpiScopeClause,
            {
              OR: [
                { evaluationCode: { contains: query.q, mode: 'insensitive' as const } },
                { ratingBand: { contains: query.q, mode: 'insensitive' as const } },
                { employee: { fullNameLo: { contains: query.q, mode: 'insensitive' as const } } },
                { employee: { fullNameEn: { contains: query.q, mode: 'insensitive' as const } } },
              ],
            },
          ],
        },
        include: {
          cycle: { select: { cycleCode: true } },
          employee: { select: { fullNameLo: true, fullNameEn: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });

      for (const kpi of kpiRows) {
        results.push({
          id: `kpi-${kpi.id}`,
          category: 'KPI_EVALUATION',
          titleLo: `${kpi.evaluationCode} · ${kpi.employee.fullNameLo}`,
          titleEn: `${kpi.evaluationCode} · ${kpi.employee.fullNameEn}`,
          subtitleLo: `${kpi.cycle.cycleCode} · ${kpi.status}`,
          subtitleEn: `${kpi.cycle.cycleCode} · ${kpi.status}`,
          route: `/hr/kpi?evalId=${kpi.id}`,
          moduleCode: 'M02',
        });
      }
    }

    // 13. Permission & Scope-filtered Overtime Requests (M03)
    if (auth.permissionMap.has('overtime:request:view')) {
      const { appliedScope: otScope, allowedDepartmentIds: otDeptIds } =
        this.scopeAuth.assertDepartmentFilterAllowed(auth, 'overtime:request:view');
      const isSuperAdmin = auth.roleCodes.includes('SUPER_ADMIN');
      const otOwnClause: Prisma.OvertimeRequestWhereInput = {
        OR: [
          { requesterUserId: auth.userId },
          ...(auth.employeeId ? [{ employeeId: auth.employeeId }] : []),
        ],
      };
      const otScopeClause: Prisma.OvertimeRequestWhereInput = isSuperAdmin
        ? {}
        : otScope === 'GLOBAL'
          ? {}
          : otScope === 'DEPARTMENT' && otDeptIds
            ? { OR: [{ departmentId: { in: otDeptIds } }, ...(otOwnClause.OR ?? [])] }
            : otOwnClause;

      const otRows = await this.prisma.overtimeRequest.findMany({
        where: {
          AND: [
            { deletedAt: null },
            otScopeClause,
            {
              OR: [
                { requestCode: { contains: query.q, mode: 'insensitive' as const } },
                { reasonLo: { contains: query.q, mode: 'insensitive' as const } },
                { reasonEn: { contains: query.q, mode: 'insensitive' as const } },
                { employee: { fullNameLo: { contains: query.q, mode: 'insensitive' as const } } },
                { employee: { fullNameEn: { contains: query.q, mode: 'insensitive' as const } } },
              ],
            },
          ],
        },
        include: { employee: { select: { fullNameLo: true, fullNameEn: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });

      for (const ot of otRows) {
        results.push({
          id: `ot-${ot.id}`,
          category: 'OVERTIME_REQUEST',
          titleLo: `${ot.requestCode} · ${ot.employee.fullNameLo}`,
          titleEn: `${ot.requestCode} · ${ot.employee.fullNameEn}`,
          subtitleLo: `${ot.overtimeDateLocal} ${ot.startTimeLocal}-${ot.endTimeLocal} · ${ot.status}`,
          subtitleEn: `${ot.overtimeDateLocal} ${ot.startTimeLocal}-${ot.endTimeLocal} · ${ot.status}`,
          route: `/overtime?requestId=${ot.id}`,
          moduleCode: 'M03',
        });
      }
    }

    const deduped = Array.from(new Map(results.map((r) => [r.id, r])).values()).slice(
      0,
      query.limit,
    );

    return {
      query: query.q,
      appliedScope,
      results: deduped,
    };
  }
}

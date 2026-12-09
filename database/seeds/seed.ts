import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { Algorithm, hash } from '@node-rs/argon2';
import {
  ApprovalRequestType,
  DataScope,
  DeviceConnectionMode,
  DeviceHealthStatus,
  DeviceModel,
  DocumentConfidentiality,
  DocumentDirection,
  EmploymentHistoryEventType,
  EmploymentStatus,
  Gender,
  HardwareCompatibilityStatus,
  KpiCycleStatus,
  KpiMetricCategory,
  LeaveAccrualMode,
  Locale,
  PermissionAction,
  PrismaClient,
  TaskStatusCategory,
  WorkflowApproverType,
  WorkflowStepExecutionMode,
} from '@prisma/client';

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const prisma = new PrismaClient();

function encryptWithDeviceMasterKey(plaintext: string): string {
  const masterSecret =
    process.env.DEVICE_CREDENTIAL_KEY?.trim() || 'dev-ephemeral-device-key-replace-in-prod-32bytes';
  const key = crypto.createHash('sha256').update(masterSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export async function hashPasswordArgon2id(plain: string): Promise<string> {
  return hash(plain, {
    algorithm: Algorithm.Argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function runCoreSeed(client: PrismaClient = prisma): Promise<{
  organizationCode: string;
  departmentsCount: number;
  rolesCount: number;
  permissionsCount: number;
  devUsersSeeded: number;
}> {
  const organization = await client.organization.upsert({
    where: { code: 'LHSE' },
    update: {
      nameLo: 'ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE)',
      nameEn: 'Lao State Enterprise Holding (LHSE)',
      defaultLocale: Locale.lo,
      timezone: 'Asia/Vientiane',
      isActive: true,
    },
    create: {
      code: 'LHSE',
      nameLo: 'ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE)',
      nameEn: 'Lao State Enterprise Holding (LHSE)',
      defaultLocale: Locale.lo,
      timezone: 'Asia/Vientiane',
      isActive: true,
    },
  });

  const placeholderDepartments = [
    {
      code: 'DEPT_01',
      nameLo: 'ພະແນກທີ 01 (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Department 01 (Configurable)',
      sortOrder: 1,
    },
    {
      code: 'DEPT_02',
      nameLo: 'ພະແນກທີ 02 (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Department 02 (Configurable)',
      sortOrder: 2,
    },
    {
      code: 'DEPT_03',
      nameLo: 'ພະແນກທີ 03 (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Department 03 (Configurable)',
      sortOrder: 3,
    },
    {
      code: 'DEPT_04',
      nameLo: 'ພະແນກທີ 04 (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Department 04 (Configurable)',
      sortOrder: 4,
    },
    {
      code: 'DEPT_05',
      nameLo: 'ພະແນກທີ 05 (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Department 05 (Configurable)',
      sortOrder: 5,
    },
  ];

  const deptMap = new Map<string, string>();
  for (const dept of placeholderDepartments) {
    const savedDept = await client.department.upsert({
      where: { code: dept.code },
      update: {
        organizationId: organization.id,
        nameLo: dept.nameLo,
        nameEn: dept.nameEn,
        sortOrder: dept.sortOrder,
        isPlaceholder: true,
        isActive: true,
      },
      create: {
        organizationId: organization.id,
        code: dept.code,
        nameLo: dept.nameLo,
        nameEn: dept.nameEn,
        sortOrder: dept.sortOrder,
        isPlaceholder: true,
        isActive: true,
      },
    });
    deptMap.set(savedDept.code, savedDept.id);
  }

  const gradeStaff = await client.jobGrade.upsert({
    where: { code: 'GRADE_STAFF' },
    update: { nameLo: 'ລະດັບວິຊາການ', nameEn: 'Specialist / Staff', rankOrder: 1 },
    create: {
      code: 'GRADE_STAFF',
      nameLo: 'ລະດັບວິຊາການ',
      nameEn: 'Specialist / Staff',
      rankOrder: 1,
    },
  });

  const gradeHead = await client.jobGrade.upsert({
    where: { code: 'GRADE_HEAD' },
    update: { nameLo: 'ລະດັບຫົວໜ້າພະແນກ', nameEn: 'Department Head', rankOrder: 5 },
    create: {
      code: 'GRADE_HEAD',
      nameLo: 'ລະດັບຫົວໜ້າພະແນກ',
      nameEn: 'Department Head',
      rankOrder: 5,
    },
  });

  const positions = [
    {
      code: 'POS_SYS_ADMIN',
      titleLo: 'ຜູ້ບໍລິຫານລະບົບ IT',
      titleEn: 'IT System Administrator',
      jobGradeId: gradeStaff.id,
    },
    {
      code: 'POS_DEPT_HEAD',
      titleLo: 'ຫົວໜ້າພະແນກ (ຕັ້ງຄ່າໄດ້)',
      titleEn: 'Department Head (Configurable)',
      jobGradeId: gradeHead.id,
    },
    {
      code: 'POS_OFFICER',
      titleLo: 'ພະນັກງານວິຊາການ (ຕັ້ງຄ່າໄດ້)',
      titleEn: 'Staff Officer (Configurable)',
      jobGradeId: gradeStaff.id,
    },
  ];

  const posMap = new Map<string, string>();
  for (const pos of positions) {
    const savedPos = await client.position.upsert({
      where: { code: pos.code },
      update: {
        organizationId: organization.id,
        titleLo: pos.titleLo,
        titleEn: pos.titleEn,
        jobGradeId: pos.jobGradeId,
        isActive: true,
      },
      create: {
        organizationId: organization.id,
        code: pos.code,
        titleLo: pos.titleLo,
        titleEn: pos.titleEn,
        jobGradeId: pos.jobGradeId,
        isActive: true,
      },
    });
    posMap.set(savedPos.code, savedPos.id);
  }

  // Granular permissions spanning all 10 actions:
  // view, create, update, delete, approve, reject, export, assign, manage, audit
  const modulePermissions: Array<{
    code: string;
    moduleCode: string;
    resource: string;
    action: PermissionAction;
    descriptionLo: string;
    descriptionEn: string;
  }> = [
    // M01 & M13
    {
      code: 'master:dashboard:view',
      moduleCode: 'M01',
      resource: 'dashboard',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງໜ້າຫຼັກຜູ້ບໍລິຫານ',
      descriptionEn: 'View Master Dashboard',
    },
    {
      code: 'master:dashboard:export',
      moduleCode: 'M01',
      resource: 'dashboard',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານໜ້າຫຼັກຜູ້ບໍລິຫານ (Excel/PDF)',
      descriptionEn: 'Export Master Dashboard summary pack',
    },
    {
      code: 'reports:analytics:view',
      moduleCode: 'M13',
      resource: 'analytics',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງລາຍງານ ແລະ ສະຖິຕິ',
      descriptionEn: 'View reports and analytics',
    },
    {
      code: 'reports:analytics:export',
      moduleCode: 'M13',
      resource: 'analytics',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານ Excel/PDF',
      descriptionEn: 'Export analytics reports',
    },
    {
      code: 'reports:analytics:schedule',
      moduleCode: 'M13',
      resource: 'analytics',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການຕາຕະລາງສົ່ງອອກລາຍງານອັດຕະໂນມັດ',
      descriptionEn: 'Manage scheduled report deliveries',
    },

    // M02 HR
    {
      code: 'hr:employee:view',
      moduleCode: 'M02',
      resource: 'employee',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຂໍ້ມູນພະນັກງານ',
      descriptionEn: 'View employee records',
    },
    {
      code: 'hr:employee:create',
      moduleCode: 'M02',
      resource: 'employee',
      action: PermissionAction.CREATE,
      descriptionLo: 'ເພີ່ມຂໍ້ມູນພະນັກງານ',
      descriptionEn: 'Create employee records',
    },
    {
      code: 'hr:employee:update',
      moduleCode: 'M02',
      resource: 'employee',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ແກ້ໄຂຂໍ້ມູນພະນັກງານ',
      descriptionEn: 'Update employee records',
    },
    {
      code: 'hr:employee:export',
      moduleCode: 'M02',
      resource: 'employee',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກຂໍ້ມູນພະນັກງານ',
      descriptionEn: 'Export employee directory',
    },
    {
      code: 'hr:employee:delete',
      moduleCode: 'M02',
      resource: 'employee',
      action: PermissionAction.DELETE,
      descriptionLo: 'ປິດ/ເປີດໃຊ້ງານຂໍ້ມູນພະນັກງານ',
      descriptionEn: 'Deactivate or reactivate employee records',
    },
    {
      code: 'hr:pii:read',
      moduleCode: 'M02',
      resource: 'pii',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຂໍ້ມູນສ່ວນຕົວລະດັບຄວາມລັບ (DOB, ບັດປະຈຳຕົວ, ທີ່ຢູ່)',
      descriptionEn: 'Read restricted HR PII (National ID, DOB, address, contacts)',
    },
    {
      code: 'hr:department:manage',
      moduleCode: 'M02',
      resource: 'department',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການພະແນກ, ຫົວໜ້າພະແນກ ແລະ ໂຄງສ້າງອົງກອນ',
      descriptionEn: 'Manage departments, heads, and org hierarchy',
    },
    {
      code: 'hr:position:manage',
      moduleCode: 'M02',
      resource: 'position',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການຕຳແໜ່ງ ແລະ ລະດັບງານ',
      descriptionEn: 'Manage positions and job grades',
    },
    {
      code: 'hr:import:manage',
      moduleCode: 'M02',
      resource: 'import',
      action: PermissionAction.CREATE,
      descriptionLo: 'ນຳເຂົ້າຂໍ້ມູນພະນັກງານຈາກ Excel',
      descriptionEn: 'Bulk import employees from Excel',
    },
    {
      code: 'hr:kpi:view',
      moduleCode: 'M02',
      resource: 'kpi',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງການປະເມີນຜົນ KPI ພະນັກງານ',
      descriptionEn: 'View employee KPI cycles and performance evaluations',
    },
    {
      code: 'hr:kpi:create',
      moduleCode: 'M02',
      resource: 'kpi',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສ້າງ ແລະ ປະເມີນຕົນເອງ KPI',
      descriptionEn: 'Create KPI evaluations and submit self-assessments',
    },
    {
      code: 'hr:kpi:manage',
      moduleCode: 'M02',
      resource: 'kpi',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການຮອບປະເມີນ ແລະ ແມ່ແບບຕົວຊີ້ວັດ KPI',
      descriptionEn: 'Manage KPI evaluation cycles, metric templates, and manager reviews',
    },
    {
      code: 'hr:kpi:approve',
      moduleCode: 'M02',
      resource: 'kpi',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດຜົນການປະເມີນ KPI',
      descriptionEn: 'Approve and finalize KPI performance evaluations',
    },
    {
      code: 'hr:kpi:export',
      moduleCode: 'M02',
      resource: 'kpi',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານ KPI',
      descriptionEn: 'Export KPI performance reports',
    },

    // M03 Attendance
    {
      code: 'attendance:record:view',
      moduleCode: 'M03',
      resource: 'record',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງບັນທຶກການເຂົ້າ-ອອກວຽກ',
      descriptionEn: 'View attendance records',
    },
    {
      code: 'attendance:record:export',
      moduleCode: 'M03',
      resource: 'record',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານການເຂົ້າ-ອອກວຽກ Excel/PDF',
      descriptionEn: 'Export attendance records and timesheets',
    },
    {
      code: 'attendance:schedule:manage',
      moduleCode: 'M03',
      resource: 'schedule',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຕັ້ງຄ່າຕາຕະລາງເວລາເຮັດວຽກ, ກະ ແລະ ວັນພັກ',
      descriptionEn: 'Manage work schedules, shifts, assignments, and holidays',
    },
    {
      code: 'attendance:import:manage',
      moduleCode: 'M03',
      resource: 'import',
      action: PermissionAction.CREATE,
      descriptionLo: 'ນຳເຂົ້າບັນທຶກເວລາເຂົ້າ-ອອກ CSV/Excel',
      descriptionEn: 'Import manual CSV/Excel attendance logs',
    },
    {
      code: 'attendance:correction:create',
      moduleCode: 'M03',
      resource: 'correction',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສົ່ງຄຳຂໍແກ້ໄຂເວລາ ຫຼື ໄປວຽກທາງການ',
      descriptionEn: 'Submit attendance correction or business trip requests',
    },
    {
      code: 'attendance:correction:approve',
      moduleCode: 'M03',
      resource: 'correction',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດຄຳຂໍແກ້ໄຂເວລາ ຫຼື ໄປວຽກທາງການ',
      descriptionEn: 'Approve attendance correction or business trip requests',
    },
    {
      code: 'attendance:correction:reject',
      moduleCode: 'M03',
      resource: 'correction',
      action: PermissionAction.REJECT,
      descriptionLo: 'ປະຕິເສດຄຳຂໍແກ້ໄຂເວລາ ຫຼື ໄປວຽກທາງການ',
      descriptionEn: 'Reject attendance correction or business trip requests',
    },
    {
      code: 'attendance:device:view',
      moduleCode: 'M03',
      resource: 'device',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງສະຖານະເຄື່ອງສະແກນນີ້ວມື ແລະ ປະຫວັດ Sync',
      descriptionEn: 'View biometric devices, health telemetry, and quarantine logs',
    },
    {
      code: 'attendance:device:mapping',
      moduleCode: 'M03',
      resource: 'device',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ຈັດການການຈັບຄູ່ລະຫັດເຄື່ອງສະແກນ, ກັກກັນຜູ້ໃຊ້ ແລະ ນຳເຂົ້າ USB',
      descriptionEn: 'Manage device-user mappings, quarantine resolution, and USB import',
    },
    {
      code: 'attendance:device:manage',
      moduleCode: 'M03',
      resource: 'device',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການເຄື່ອງສະແກນນີ້ວມື',
      descriptionEn: 'Manage biometric devices',
    },

    // M04 Leave & M07 Approvals
    {
      code: 'leave:request:view',
      moduleCode: 'M04',
      resource: 'request',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຄຳຂໍລາພັກ',
      descriptionEn: 'View leave requests',
    },
    {
      code: 'leave:request:create',
      moduleCode: 'M04',
      resource: 'request',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສ້າງຄຳຂໍລາພັກ',
      descriptionEn: 'Create leave requests',
    },
    {
      code: 'leave:request:approve',
      moduleCode: 'M04',
      resource: 'request',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດຄຳຂໍລາພັກ',
      descriptionEn: 'Approve leave requests',
    },
    {
      code: 'leave:request:reject',
      moduleCode: 'M04',
      resource: 'request',
      action: PermissionAction.REJECT,
      descriptionLo: 'ປະຕິເສດຄຳຂໍລາພັກ',
      descriptionEn: 'Reject leave requests',
    },
    {
      code: 'leave:request:cancel',
      moduleCode: 'M04',
      resource: 'request',
      action: PermissionAction.DELETE,
      descriptionLo: 'ຍົກເລີກຄຳຂໍລາພັກ',
      descriptionEn: 'Cancel leave requests and release balance reservations',
    },
    {
      code: 'leave:policy:manage',
      moduleCode: 'M04',
      resource: 'policy',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຈັດການປະເພດການລາພັກ, ນະໂຍບາຍ ແລະ ຍອດມື້ລາພັກ',
      descriptionEn: 'Manage leave types, policies, and employee leave balances',
    },
    {
      code: 'leave:report:export',
      moduleCode: 'M04',
      resource: 'report',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານການລາພັກ (Excel/PDF)',
      descriptionEn: 'Export leave balance and request reports (Excel/PDF)',
    },
    {
      code: 'overtime:request:view',
      moduleCode: 'M03',
      resource: 'overtime',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຄຳຂໍ ແລະ ບັນທຶກໂອທີ (OT)',
      descriptionEn: 'View overtime requests and records',
    },
    {
      code: 'overtime:request:create',
      moduleCode: 'M03',
      resource: 'overtime',
      action: PermissionAction.CREATE,
      descriptionLo: 'ຍື່ນຄຳຂໍໂອທີ (OT)',
      descriptionEn: 'Create and submit overtime requests',
    },
    {
      code: 'overtime:request:approve',
      moduleCode: 'M03',
      resource: 'overtime',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດ ແລະ ຢືນຢັນເວລາໂອທີ (OT)',
      descriptionEn: 'Approve overtime requests and verify punch evidence',
    },
    {
      code: 'overtime:request:reject',
      moduleCode: 'M03',
      resource: 'overtime',
      action: PermissionAction.REJECT,
      descriptionLo: 'ປະຕິເສດ ຫຼື ສົ່ງຄືນຄຳຂໍໂອທີ (OT)',
      descriptionEn: 'Reject or return overtime requests',
    },
    {
      code: 'overtime:report:export',
      moduleCode: 'M03',
      resource: 'overtime_report',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານໂອທີ (Excel/PDF)',
      descriptionEn: 'Export overtime reports (Excel/PDF)',
    },
    {
      code: 'approvals:workflow:view',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງສູນອະນຸມັດດິຈິຕອນ ແລະ ຄຳຂໍທີ່ກ່ຽວຂ້ອງ',
      descriptionEn: 'View Digital Approval Center dashboard and scoped instances',
    },
    {
      code: 'approvals:workflow:create',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສົ່ງ, ສົ່ງຄືນໃໝ່ ຫຼື ຍົກເລີກຄຳຂໍອະນຸມັດດິຈິຕອນ',
      descriptionEn: 'Submit, resubmit, and cancel workflow approval requests',
    },
    {
      code: 'approvals:workflow:approve',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດລາຍການດິຈິຕອນ',
      descriptionEn: 'Approve digital workflow requests',
    },
    {
      code: 'approvals:workflow:reject',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.REJECT,
      descriptionLo: 'ປະຕິເສດ ຫຼື ສົ່ງກັບຄຳຂໍດິຈິຕອນ',
      descriptionEn: 'Reject or return digital workflow requests',
    },
    {
      code: 'approvals:workflow:manage',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຕັ້ງຄ່າຂັ້ນຕອນ, ເວີຊັນ ແລະ ກົດລະບຽບ SLA ການອະນຸມັດ',
      descriptionEn: 'Configure approval workflow definitions, versions, and SLA escalations',
    },
    {
      code: 'approvals:workflow:export',
      moduleCode: 'M07',
      resource: 'workflow',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານສູນອະນຸມັດດິຈິຕອນ Excel/PDF',
      descriptionEn: 'Export Digital Approval Center analytics and ledgers',
    },
    {
      code: 'approvals:delegation:manage',
      moduleCode: 'M07',
      resource: 'delegation',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ຈັດການການມອບສິດອະນຸມັດຊົ່ວຄາວຕາມກຳນົດເວລາ',
      descriptionEn: 'Manage time-limited approval delegations',
    },

    // M05 Documents
    {
      code: 'documents:record:view',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງເອກະສານ',
      descriptionEn: 'View documents',
    },
    {
      code: 'documents:record:create',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສ້າງ/ລົງທະບຽນເອກະສານ',
      descriptionEn: 'Register documents',
    },
    {
      code: 'documents:record:manage',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງ ແລະ ຈັດເກັບເອກະສານ',
      descriptionEn: 'Manage and archive documents',
    },
    {
      code: 'documents:record:update',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ແກ້ໄຂເອກະສານ, ອັບເດດເວີຊັນ ແລະ ສົ່ງຕໍ່ລະຫວ່າງພະແນກ',
      descriptionEn: 'Update documents, upload versions, and route between departments',
    },
    {
      code: 'documents:record:approve',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ພິຈາລະນາອະນຸມັດ ຫຼື ຈ່າຍເອກະສານ',
      descriptionEn: 'Approve, return, or dispatch official documents',
    },
    {
      code: 'documents:record:export',
      moduleCode: 'M05',
      resource: 'record',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກທະບຽນ ແລະ ສະຖິຕິເອກະສານ Excel/PDF',
      descriptionEn: 'Export document register and analytics',
    },
    {
      code: 'documents:confidential:view',
      moduleCode: 'M05',
      resource: 'confidential',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເຂົ້າເຖິງເອກະສານລະດັບຄວາມລັບ (CONFIDENTIAL / SECRET)',
      descriptionEn: 'Access Confidential and Secret classified documents',
    },

    // M06 Tasks & Projects
    {
      code: 'tasks:item:view',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງໜ້າວຽກ ແລະ ໂຄງການ',
      descriptionEn: 'View tasks and authorized projects',
    },
    {
      code: 'tasks:item:create',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສ້າງໜ້າວຽກ ແລະ ລາຍການກວດສອບ',
      descriptionEn: 'Create tasks and checklists',
    },
    {
      code: 'tasks:item:update',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ອັບເດດສະຖານະ, ຄວາມຄືບໜ້າ ແລະ ຄຳເຫັນໜ້າວຽກ',
      descriptionEn: 'Update task status, progress, comments, and attachments',
    },
    {
      code: 'tasks:item:delete',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.DELETE,
      descriptionLo: 'ລຶບ ຫຼື ຈັດເກັບໜ້າວຽກ/ໂຄງການ',
      descriptionEn: 'Delete or archive tasks and projects',
    },
    {
      code: 'tasks:item:assign',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ມອບໝາຍຜູ້ຮັບຜິດຊອບ ແລະ ເບິ່ງພາລະວຽກພະນັກງານ',
      descriptionEn: 'Assign tasks and view employee workload',
    },
    {
      code: 'tasks:item:manage',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງໂຄງການ, ທີມງານ, ສະຖານະ ແລະ ວຽກປະຈຳ',
      descriptionEn: 'Manage projects, teams, task statuses, and automation',
    },
    {
      code: 'tasks:item:export',
      moduleCode: 'M06',
      resource: 'item',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານໜ້າວຽກ ແລະ ໂຄງການ',
      descriptionEn: 'Export task and project registers',
    },

    // M08 Assets & M09 Vehicles & M10 Meetings & M11 Announcements & M12 ESS
    {
      code: 'assets:registry:view',
      moduleCode: 'M08',
      resource: 'registry',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງທະບຽນຊັບສິນ',
      descriptionEn: 'View asset registry',
    },
    {
      code: 'assets:registry:assign',
      moduleCode: 'M08',
      resource: 'registry',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ມອບໝາຍຊັບສິນ',
      descriptionEn: 'Assign assets',
    },
    {
      code: 'assets:registry:manage',
      moduleCode: 'M08',
      resource: 'registry',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງຊັບສິນ',
      descriptionEn: 'Manage assets',
    },
    {
      code: 'vehicles:fleet:view',
      moduleCode: 'M09',
      resource: 'fleet',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງພາຫະນະ ແລະ ການຂໍລົດ',
      descriptionEn: 'View fleet and vehicle requests',
    },
    {
      code: 'vehicles:fleet:assign',
      moduleCode: 'M09',
      resource: 'fleet',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ຈັດສັນພາຫະນະ ແລະ ຄົນຂັບ',
      descriptionEn: 'Assign vehicles and drivers',
    },
    {
      code: 'vehicles:fleet:manage',
      moduleCode: 'M09',
      resource: 'fleet',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງກອງລົດ',
      descriptionEn: 'Manage vehicle fleet',
    },
    {
      code: 'vehicles:booking:create',
      moduleCode: 'M09',
      resource: 'booking',
      action: PermissionAction.CREATE,
      descriptionLo: 'ຍື່ນຄຳຂໍຈອງພາຫະນະ',
      descriptionEn: 'Create vehicle booking requests',
    },
    {
      code: 'vehicles:booking:update',
      moduleCode: 'M09',
      resource: 'booking',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ແກ້ໄຂຄຳຂໍຈອງພາຫະນະ',
      descriptionEn: 'Update vehicle booking requests',
    },
    {
      code: 'vehicles:booking:cancel',
      moduleCode: 'M09',
      resource: 'booking',
      action: PermissionAction.DELETE,
      descriptionLo: 'ຍົກເລີກຄຳຂໍຈອງພາຫະນະ',
      descriptionEn: 'Cancel vehicle booking requests',
    },
    {
      code: 'vehicles:booking:approve',
      moduleCode: 'M09',
      resource: 'booking',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ອະນຸມັດຄຳຂໍຈອງພາຫະນະ',
      descriptionEn: 'Approve or reject vehicle booking requests',
    },
    {
      code: 'vehicles:report:export',
      moduleCode: 'M09',
      resource: 'report',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານພາຫະນະ, ການເດີນທາງ, ນ້ຳມັນ ແລະ ບຳລຸງຮັກສາ',
      descriptionEn: 'Export vehicle usage, trip, fuel, and maintenance reports',
    },
    {
      code: 'meetings:room:view',
      moduleCode: 'M10',
      resource: 'room',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຫ້ອງປະຊຸມ, ຕາຕະລາງການຈອງ ແລະ ປະຊຸມຂອງຕົນ',
      descriptionEn: 'View meeting rooms, availability calendar, and meetings',
    },
    {
      code: 'meetings:room:manage',
      moduleCode: 'M10',
      resource: 'room',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ລົງທະບຽນ ແລະ ຄຸ້ມຄອງຫ້ອງປະຊຸມ ແລະ ອຸປະກອນ',
      descriptionEn: 'Register and manage meeting rooms and equipment',
    },
    {
      code: 'meetings:booking:create',
      moduleCode: 'M10',
      resource: 'booking',
      action: PermissionAction.CREATE,
      descriptionLo: 'ຈອງຫ້ອງປະຊຸມ, ສ້າງນັດປະຊຸມ ແລະ ຕອບຮັບ RSVP',
      descriptionEn: 'Book meeting rooms, create meetings, and respond to invitations',
    },
    {
      code: 'meetings:booking:update',
      moduleCode: 'M10',
      resource: 'booking',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ແກ້ໄຂວາລະ, ເລື່ອນເວລາ, ບັນທຶກການປະຊຸມ ແລະ ໜ້າວຽກຕິດຕາມ',
      descriptionEn: 'Edit meetings, reschedule occurrences, record minutes, and action items',
    },
    {
      code: 'meetings:booking:cancel',
      moduleCode: 'M10',
      resource: 'booking',
      action: PermissionAction.DELETE,
      descriptionLo: 'ຍົກເລີກການຈອງຫ້ອງປະຊຸມ ແລະ ຊຸດປະຊຸມ',
      descriptionEn: 'Cancel room bookings and recurring meeting series',
    },
    {
      code: 'meetings:minutes:publish',
      moduleCode: 'M10',
      resource: 'minutes',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ຢັ້ງຢືນ ແລະ ເຜີຍແຜ່ບົດບັນທຶກກອງປະຊຸມ',
      descriptionEn: 'Publish official meeting minutes',
    },
    {
      code: 'meetings:report:export',
      moduleCode: 'M10',
      resource: 'report',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານການນຳໃຊ້ຫ້ອງປະຊຸມ Excel/PDF',
      descriptionEn: 'Export room utilization and meeting reports',
    },
    {
      code: 'announcements:notice:view',
      moduleCode: 'M11',
      resource: 'notice',
      action: PermissionAction.VIEW,
      descriptionLo: 'ອ່ານແຈ້ງການ',
      descriptionEn: 'View announcements',
    },
    {
      code: 'ess:self:view',
      moduleCode: 'M12',
      resource: 'self',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງຂໍ້ມູນສ່ວນຕົວ ESS',
      descriptionEn: 'View Employee Self-Service portal',
    },
    {
      code: 'ess:profile:request',
      moduleCode: 'M12',
      resource: 'profile',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສົ່ງຄຳຂໍແກ້ໄຂຂໍ້ມູນປະຫວັດສ່ວນຕົວ',
      descriptionEn: 'Submit and manage own ESS profile correction requests',
    },
    {
      code: 'ess:profile:review',
      moduleCode: 'M12',
      resource: 'profile',
      action: PermissionAction.APPROVE,
      descriptionLo: 'ພິຈາລະນາອະນຸມັດຄຳຂໍແກ້ໄຂຂໍ້ມູນ ESS',
      descriptionEn: 'Review and approve ESS employee profile correction requests',
    },
    {
      code: 'ess:report:export',
      moduleCode: 'M12',
      resource: 'report',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍງານຂໍ້ມູນສ່ວນຕົວ Excel/PDF',
      descriptionEn: 'Export personal ESS attendance and activity statement',
    },

    // M14 Security & Audit + M15 Admin (Users, Roles, Permissions, Sessions)
    {
      code: 'admin:users:view',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງບັນຊີຜູ້ໃຊ້',
      descriptionEn: 'View user accounts',
    },
    {
      code: 'admin:users:create',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.CREATE,
      descriptionLo: 'ສ້າງບັນຊີຜູ້ໃຊ້',
      descriptionEn: 'Create user accounts',
    },
    {
      code: 'admin:users:update',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.UPDATE,
      descriptionLo: 'ແກ້ໄຂບັນຊີຜູ້ໃຊ້',
      descriptionEn: 'Update user accounts',
    },
    {
      code: 'admin:users:delete',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.DELETE,
      descriptionLo: 'ລຶບ/ປິດບັນຊີຜູ້ໃຊ້',
      descriptionEn: 'Deactivate/delete user accounts',
    },
    {
      code: 'admin:users:assign',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.ASSIGN,
      descriptionLo: 'ກຳນົດບົດບາດ ແລະ ພະແນກໃຫ້ຜູ້ໃຊ້',
      descriptionEn: 'Assign roles and scopes to users',
    },
    {
      code: 'admin:users:manage',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ລັອກ/ປົດລັອກ ແລະ ຄຸ້ມຄອງຜູ້ໃຊ້',
      descriptionEn: 'Lock, unlock, and manage user security',
    },
    {
      code: 'admin:users:export',
      moduleCode: 'M15',
      resource: 'users',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກລາຍຊື່ຜູ້ໃຊ້',
      descriptionEn: 'Export users directory',
    },
    {
      code: 'admin:roles:view',
      moduleCode: 'M15',
      resource: 'roles',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງບົດບາດ ແລະ ຕາຕະລາງສິດທິ',
      descriptionEn: 'View roles and permission matrix',
    },
    {
      code: 'admin:roles:manage',
      moduleCode: 'M15',
      resource: 'roles',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ສ້າງ ແລະ ແກ້ໄຂບົດບາດ/ສິດທິ',
      descriptionEn: 'Manage roles and permission matrix',
    },
    {
      code: 'admin:departments:manage',
      moduleCode: 'M15',
      resource: 'departments',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງພະແນກ ແລະ ຕຳແໜ່ງ',
      descriptionEn: 'Manage departments and positions',
    },
    {
      code: 'security:sessions:view',
      moduleCode: 'M14',
      resource: 'sessions',
      action: PermissionAction.VIEW,
      descriptionLo: 'ເບິ່ງເຊສຊັນການເຂົ້າລະບົບ',
      descriptionEn: 'View active and historical sessions',
    },
    {
      code: 'security:sessions:manage',
      moduleCode: 'M14',
      resource: 'sessions',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຍົກເລີກເຊສຊັນຜູ້ໃຊ້',
      descriptionEn: 'Revoke user sessions',
    },
    {
      code: 'security:audit:audit',
      moduleCode: 'M14',
      resource: 'audit',
      action: PermissionAction.AUDIT,
      descriptionLo: 'ກວດສອບບັນທຶກຄວາມປອດໄພ ແລະ ການເຂົ້າລະບົບ',
      descriptionEn: 'Audit authentication and security logs',
    },
    {
      code: 'security:audit:export',
      moduleCode: 'M14',
      resource: 'audit',
      action: PermissionAction.EXPORT,
      descriptionLo: 'ສົ່ງອອກບັນທຶກການກວດສອບ',
      descriptionEn: 'Export security audit logs',
    },
    {
      code: 'security:backup:manage',
      moduleCode: 'M14',
      resource: 'backup',
      action: PermissionAction.MANAGE,
      descriptionLo: 'ຄຸ້ມຄອງນະໂຍບາຍສຳຮອງຂໍ້ມູນເຂົ້າລະຫັດ ແລະ ທົດສອບກູ້ຄືນ',
      descriptionEn: 'Manage encrypted backup policies and restore drills',
    },
  ];

  // Clean obsolete Phase 02 permission codes if no longer referenced cleanly
  const canonicalPermCodes = modulePermissions.map((p) => p.code);
  await client.permission.deleteMany({
    where: { code: { notIn: canonicalPermCodes } },
  });

  const permMap = new Map<string, string>();
  for (const perm of modulePermissions) {
    const saved = await client.permission.upsert({
      where: { code: perm.code },
      update: {
        moduleCode: perm.moduleCode,
        resource: perm.resource,
        action: perm.action,
        descriptionLo: perm.descriptionLo,
        descriptionEn: perm.descriptionEn,
      },
      create: perm,
    });
    permMap.set(saved.code, saved.id);
  }

  // 10 Canonical Phase 03 Roles:
  // Super Admin, IT Administrator, Executive, HR Manager, Department Head,
  // Document Officer, Asset Officer, Vehicle Officer, Employee, Auditor
  const rolesDef: Array<{
    code: string;
    nameLo: string;
    nameEn: string;
    defaultScope: DataScope;
    perms: Array<{ code: string; scope: DataScope }>;
  }> = [
    {
      code: 'SUPER_ADMIN',
      nameLo: 'ຜູ້ບໍລິຫານລະບົບສູງສຸດ',
      nameEn: 'Super Admin',
      defaultScope: DataScope.GLOBAL,
      perms: modulePermissions.map((p) => ({ code: p.code, scope: DataScope.GLOBAL })),
    },
    {
      code: 'IT_ADMIN',
      nameLo: 'ຜູ້ບໍລິຫານລະບົບ IT',
      nameEn: 'IT Administrator',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.GLOBAL },
        { code: 'master:dashboard:export', scope: DataScope.GLOBAL },
        { code: 'admin:users:view', scope: DataScope.GLOBAL },
        { code: 'admin:users:create', scope: DataScope.GLOBAL },
        { code: 'admin:users:update', scope: DataScope.GLOBAL },
        { code: 'admin:users:assign', scope: DataScope.GLOBAL },
        { code: 'admin:users:manage', scope: DataScope.GLOBAL },
        { code: 'admin:users:export', scope: DataScope.GLOBAL },
        { code: 'admin:roles:view', scope: DataScope.GLOBAL },
        { code: 'admin:departments:manage', scope: DataScope.GLOBAL },
        { code: 'hr:department:manage', scope: DataScope.GLOBAL },
        { code: 'hr:position:manage', scope: DataScope.GLOBAL },
        { code: 'attendance:record:view', scope: DataScope.GLOBAL },
        { code: 'attendance:schedule:manage', scope: DataScope.GLOBAL },
        { code: 'attendance:device:view', scope: DataScope.GLOBAL },
        { code: 'attendance:device:mapping', scope: DataScope.GLOBAL },
        { code: 'attendance:device:manage', scope: DataScope.GLOBAL },
        { code: 'security:sessions:view', scope: DataScope.GLOBAL },
        { code: 'security:sessions:manage', scope: DataScope.GLOBAL },
        { code: 'security:audit:audit', scope: DataScope.GLOBAL },
        { code: 'security:backup:manage', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:export', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:schedule', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:view', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:manage', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:export', scope: DataScope.GLOBAL },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:room:manage', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:update', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:create', scope: DataScope.OWN },
        { code: 'vehicles:booking:update', scope: DataScope.OWN },
        { code: 'vehicles:booking:cancel', scope: DataScope.OWN },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'EXECUTIVE',
      nameLo: 'ຄະນະຜູ້ບໍລິຫານ',
      nameEn: 'Executive',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.GLOBAL },
        { code: 'master:dashboard:export', scope: DataScope.GLOBAL },
        { code: 'hr:employee:view', scope: DataScope.GLOBAL },
        { code: 'hr:employee:export', scope: DataScope.GLOBAL },
        { code: 'attendance:record:view', scope: DataScope.GLOBAL },
        { code: 'attendance:record:export', scope: DataScope.GLOBAL },
        { code: 'attendance:device:view', scope: DataScope.GLOBAL },
        { code: 'attendance:correction:create', scope: DataScope.OWN },
        { code: 'attendance:correction:approve', scope: DataScope.GLOBAL },
        { code: 'attendance:correction:reject', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.GLOBAL },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:approve', scope: DataScope.GLOBAL },
        { code: 'leave:request:reject', scope: DataScope.GLOBAL },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'leave:report:export', scope: DataScope.GLOBAL },
        { code: 'overtime:request:view', scope: DataScope.GLOBAL },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'overtime:request:approve', scope: DataScope.GLOBAL },
        { code: 'overtime:request:reject', scope: DataScope.GLOBAL },
        { code: 'overtime:report:export', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:view', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:approve', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:export', scope: DataScope.GLOBAL },
        { code: 'documents:record:view', scope: DataScope.GLOBAL },
        { code: 'documents:record:approve', scope: DataScope.GLOBAL },
        { code: 'documents:record:export', scope: DataScope.GLOBAL },
        { code: 'documents:confidential:view', scope: DataScope.GLOBAL },
        { code: 'tasks:item:view', scope: DataScope.GLOBAL },
        { code: 'tasks:item:create', scope: DataScope.GLOBAL },
        { code: 'tasks:item:update', scope: DataScope.GLOBAL },
        { code: 'tasks:item:assign', scope: DataScope.GLOBAL },
        { code: 'tasks:item:manage', scope: DataScope.GLOBAL },
        { code: 'tasks:item:export', scope: DataScope.GLOBAL },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:room:manage', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:update', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:cancel', scope: DataScope.GLOBAL },
        { code: 'meetings:minutes:publish', scope: DataScope.GLOBAL },
        { code: 'meetings:report:export', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:assign', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:create', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:update', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:cancel', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:approve', scope: DataScope.GLOBAL },
        { code: 'vehicles:report:export', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:view', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:approve', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:reject', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:export', scope: DataScope.GLOBAL },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'reports:analytics:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:export', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:schedule', scope: DataScope.GLOBAL },
        { code: 'admin:users:view', scope: DataScope.GLOBAL },
        { code: 'security:audit:audit', scope: DataScope.GLOBAL },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:profile:review', scope: DataScope.GLOBAL },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'HR_MANAGER',
      nameLo: 'ຜູ້ຈັດການຝ່າຍບຸກຄະລາກອນ',
      nameEn: 'HR Manager',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.GLOBAL },
        { code: 'master:dashboard:export', scope: DataScope.GLOBAL },
        { code: 'hr:employee:view', scope: DataScope.GLOBAL },
        { code: 'hr:employee:create', scope: DataScope.GLOBAL },
        { code: 'hr:employee:update', scope: DataScope.GLOBAL },
        { code: 'hr:employee:delete', scope: DataScope.GLOBAL },
        { code: 'hr:employee:export', scope: DataScope.GLOBAL },
        { code: 'hr:pii:read', scope: DataScope.GLOBAL },
        { code: 'hr:department:manage', scope: DataScope.GLOBAL },
        { code: 'hr:position:manage', scope: DataScope.GLOBAL },
        { code: 'hr:import:manage', scope: DataScope.GLOBAL },
        { code: 'attendance:record:view', scope: DataScope.GLOBAL },
        { code: 'attendance:record:export', scope: DataScope.GLOBAL },
        { code: 'attendance:schedule:manage', scope: DataScope.GLOBAL },
        { code: 'attendance:import:manage', scope: DataScope.GLOBAL },
        { code: 'attendance:device:view', scope: DataScope.GLOBAL },
        { code: 'attendance:device:mapping', scope: DataScope.GLOBAL },
        { code: 'attendance:correction:create', scope: DataScope.GLOBAL },
        { code: 'attendance:correction:approve', scope: DataScope.GLOBAL },
        { code: 'attendance:correction:reject', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.GLOBAL },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:approve', scope: DataScope.GLOBAL },
        { code: 'leave:request:reject', scope: DataScope.GLOBAL },
        { code: 'leave:request:cancel', scope: DataScope.GLOBAL },
        { code: 'leave:policy:manage', scope: DataScope.GLOBAL },
        { code: 'leave:report:export', scope: DataScope.GLOBAL },
        { code: 'overtime:request:view', scope: DataScope.GLOBAL },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'overtime:request:approve', scope: DataScope.GLOBAL },
        { code: 'overtime:request:reject', scope: DataScope.GLOBAL },
        { code: 'overtime:report:export', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:view', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:create', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:manage', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:approve', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:export', scope: DataScope.GLOBAL },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:update', scope: DataScope.GLOBAL },
        { code: 'meetings:minutes:publish', scope: DataScope.GLOBAL },
        { code: 'meetings:report:export', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:create', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:update', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:cancel', scope: DataScope.OWN },
        { code: 'vehicles:report:export', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:view', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:create', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:approve', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:reject', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:manage', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:export', scope: DataScope.GLOBAL },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'documents:record:view', scope: DataScope.GLOBAL },
        { code: 'documents:record:create', scope: DataScope.GLOBAL },
        { code: 'documents:record:update', scope: DataScope.GLOBAL },
        { code: 'documents:record:export', scope: DataScope.GLOBAL },
        { code: 'admin:users:view', scope: DataScope.GLOBAL },
        { code: 'admin:users:create', scope: DataScope.GLOBAL },
        { code: 'admin:users:update', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:export', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:schedule', scope: DataScope.GLOBAL },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:profile:review', scope: DataScope.GLOBAL },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'DEPT_HEAD',
      nameLo: 'ຫົວໜ້າພະແນກ',
      nameEn: 'Department Head',
      defaultScope: DataScope.DEPARTMENT,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.DEPARTMENT },
        { code: 'master:dashboard:export', scope: DataScope.DEPARTMENT },
        { code: 'hr:employee:view', scope: DataScope.DEPARTMENT },
        { code: 'hr:employee:export', scope: DataScope.DEPARTMENT },
        { code: 'attendance:record:view', scope: DataScope.DEPARTMENT },
        { code: 'attendance:record:export', scope: DataScope.DEPARTMENT },
        { code: 'attendance:correction:create', scope: DataScope.DEPARTMENT },
        { code: 'attendance:correction:approve', scope: DataScope.DEPARTMENT },
        { code: 'attendance:correction:reject', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:view', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:approve', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:reject', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'leave:report:export', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:view', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'overtime:request:approve', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:reject', scope: DataScope.DEPARTMENT },
        { code: 'overtime:report:export', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:view', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:create', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:manage', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:approve', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:export', scope: DataScope.DEPARTMENT },
        { code: 'documents:record:view', scope: DataScope.DEPARTMENT },
        { code: 'documents:record:create', scope: DataScope.DEPARTMENT },
        { code: 'documents:record:update', scope: DataScope.DEPARTMENT },
        { code: 'documents:record:approve', scope: DataScope.DEPARTMENT },
        { code: 'documents:record:export', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:view', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:create', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:update', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:delete', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:assign', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:manage', scope: DataScope.DEPARTMENT },
        { code: 'tasks:item:export', scope: DataScope.DEPARTMENT },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.DEPARTMENT },
        { code: 'meetings:booking:update', scope: DataScope.DEPARTMENT },
        { code: 'meetings:booking:cancel', scope: DataScope.DEPARTMENT },
        { code: 'meetings:minutes:publish', scope: DataScope.DEPARTMENT },
        { code: 'meetings:report:export', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:fleet:view', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:booking:create', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:booking:update', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:booking:cancel', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:booking:approve', scope: DataScope.DEPARTMENT },
        { code: 'vehicles:report:export', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:view', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:create', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:approve', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:reject', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:export', scope: DataScope.DEPARTMENT },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'admin:users:view', scope: DataScope.DEPARTMENT },
        { code: 'admin:users:export', scope: DataScope.DEPARTMENT },
        { code: 'security:sessions:view', scope: DataScope.DEPARTMENT },
        { code: 'reports:analytics:view', scope: DataScope.DEPARTMENT },
        { code: 'reports:analytics:export', scope: DataScope.DEPARTMENT },
        { code: 'reports:analytics:schedule', scope: DataScope.DEPARTMENT },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:profile:review', scope: DataScope.DEPARTMENT },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'DOCUMENT_OFFICER',
      nameLo: 'ພະນັກງານຄຸ້ມຄອງເອກະສານ',
      nameEn: 'Document Officer',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'documents:record:view', scope: DataScope.GLOBAL },
        { code: 'documents:record:create', scope: DataScope.GLOBAL },
        { code: 'documents:record:update', scope: DataScope.GLOBAL },
        { code: 'documents:record:approve', scope: DataScope.GLOBAL },
        { code: 'documents:record:manage', scope: DataScope.GLOBAL },
        { code: 'documents:record:export', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:view', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:approve', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:reject', scope: DataScope.ASSIGNED },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.OWN },
        { code: 'meetings:booking:update', scope: DataScope.OWN },
        { code: 'meetings:minutes:publish', scope: DataScope.OWN },
        { code: 'announcements:notice:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:view', scope: DataScope.OWN },
        { code: 'vehicles:booking:create', scope: DataScope.OWN },
        { code: 'vehicles:booking:update', scope: DataScope.OWN },
        { code: 'vehicles:booking:cancel', scope: DataScope.OWN },
        { code: 'attendance:record:view', scope: DataScope.OWN },
        { code: 'attendance:correction:create', scope: DataScope.OWN },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'ASSET_OFFICER',
      nameLo: 'ພະນັກງານຄຸ້ມຄອງຊັບສິນ',
      nameEn: 'Asset Officer',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'assets:registry:view', scope: DataScope.GLOBAL },
        { code: 'assets:registry:assign', scope: DataScope.GLOBAL },
        { code: 'assets:registry:manage', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:view', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:approve', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:reject', scope: DataScope.ASSIGNED },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.OWN },
        { code: 'meetings:booking:update', scope: DataScope.OWN },
        { code: 'meetings:minutes:publish', scope: DataScope.OWN },
        { code: 'attendance:record:view', scope: DataScope.OWN },
        { code: 'attendance:correction:create', scope: DataScope.OWN },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'VEHICLE_OFFICER',
      nameLo: 'ພະນັກງານຄຸ້ມຄອງພາຫະນະ',
      nameEn: 'Vehicle Officer',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'vehicles:fleet:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:assign', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:manage', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:create', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:update', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:cancel', scope: DataScope.GLOBAL },
        { code: 'vehicles:booking:approve', scope: DataScope.GLOBAL },
        { code: 'vehicles:report:export', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:assign', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:manage', scope: DataScope.GLOBAL },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:view', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:approve', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:reject', scope: DataScope.ASSIGNED },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.OWN },
        { code: 'meetings:booking:update', scope: DataScope.OWN },
        { code: 'meetings:minutes:publish', scope: DataScope.OWN },
        { code: 'attendance:record:view', scope: DataScope.OWN },
        { code: 'attendance:correction:create', scope: DataScope.OWN },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'EMPLOYEE',
      nameLo: 'ພະນັກງານ',
      nameEn: 'Employee',
      defaultScope: DataScope.OWN,
      perms: [
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
        { code: 'hr:employee:view', scope: DataScope.OWN },
        { code: 'attendance:record:view', scope: DataScope.OWN },
        { code: 'attendance:correction:create', scope: DataScope.OWN },
        { code: 'leave:request:view', scope: DataScope.OWN },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:cancel', scope: DataScope.OWN },
        { code: 'overtime:request:view', scope: DataScope.OWN },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'hr:kpi:view', scope: DataScope.OWN },
        { code: 'hr:kpi:create', scope: DataScope.OWN },
        { code: 'tasks:item:view', scope: DataScope.ASSIGNED },
        { code: 'tasks:item:create', scope: DataScope.OWN },
        { code: 'tasks:item:update', scope: DataScope.ASSIGNED },
        { code: 'documents:record:view', scope: DataScope.ASSIGNED },
        { code: 'documents:record:create', scope: DataScope.OWN },
        { code: 'documents:record:update', scope: DataScope.OWN },
        { code: 'approvals:workflow:view', scope: DataScope.OWN },
        { code: 'approvals:workflow:create', scope: DataScope.OWN },
        { code: 'approvals:workflow:approve', scope: DataScope.ASSIGNED },
        { code: 'approvals:workflow:reject', scope: DataScope.ASSIGNED },
        { code: 'approvals:delegation:manage', scope: DataScope.OWN },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:booking:create', scope: DataScope.OWN },
        { code: 'meetings:booking:update', scope: DataScope.OWN },
        { code: 'meetings:minutes:publish', scope: DataScope.OWN },
        { code: 'announcements:notice:view', scope: DataScope.OWN },
        { code: 'vehicles:fleet:view', scope: DataScope.OWN },
        { code: 'vehicles:booking:create', scope: DataScope.OWN },
        { code: 'vehicles:booking:update', scope: DataScope.OWN },
        { code: 'vehicles:booking:cancel', scope: DataScope.OWN },
        { code: 'vehicles:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'AUDITOR',
      nameLo: 'ຜູ້ກວດສອບ',
      nameEn: 'Auditor',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.GLOBAL },
        { code: 'master:dashboard:export', scope: DataScope.GLOBAL },
        { code: 'security:audit:audit', scope: DataScope.GLOBAL },
        { code: 'security:audit:export', scope: DataScope.GLOBAL },
        { code: 'security:sessions:view', scope: DataScope.GLOBAL },
        { code: 'hr:employee:view', scope: DataScope.GLOBAL },
        { code: 'attendance:record:view', scope: DataScope.GLOBAL },
        { code: 'attendance:record:export', scope: DataScope.GLOBAL },
        { code: 'attendance:device:view', scope: DataScope.GLOBAL },
        { code: 'admin:users:view', scope: DataScope.GLOBAL },
        { code: 'admin:roles:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:export', scope: DataScope.GLOBAL },
        { code: 'documents:record:view', scope: DataScope.GLOBAL },
        { code: 'documents:record:export', scope: DataScope.GLOBAL },
        { code: 'documents:confidential:view', scope: DataScope.GLOBAL },
        { code: 'tasks:item:view', scope: DataScope.GLOBAL },
        { code: 'tasks:item:export', scope: DataScope.GLOBAL },
        { code: 'meetings:room:view', scope: DataScope.GLOBAL },
        { code: 'meetings:report:export', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.GLOBAL },
        { code: 'leave:report:export', scope: DataScope.GLOBAL },
        { code: 'overtime:request:view', scope: DataScope.GLOBAL },
        { code: 'overtime:report:export', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:view', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:export', scope: DataScope.GLOBAL },
        { code: 'vehicles:fleet:view', scope: DataScope.GLOBAL },
        { code: 'vehicles:report:export', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:view', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:export', scope: DataScope.GLOBAL },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'DEPUTY_DIRECTOR',
      nameLo: 'ຮອງຜູ້ອຳນວຍການ (ຊີ້ນຳພະແນກ)',
      nameEn: 'Deputy Director (Supervisory)',
      defaultScope: DataScope.DEPARTMENT,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.DEPARTMENT },
        { code: 'master:dashboard:export', scope: DataScope.DEPARTMENT },
        { code: 'hr:employee:view', scope: DataScope.DEPARTMENT },
        { code: 'attendance:record:view', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:view', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:approve', scope: DataScope.DEPARTMENT },
        { code: 'leave:request:reject', scope: DataScope.DEPARTMENT },
        { code: 'leave:report:export', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:view', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'overtime:request:approve', scope: DataScope.DEPARTMENT },
        { code: 'overtime:request:reject', scope: DataScope.DEPARTMENT },
        { code: 'overtime:report:export', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:view', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:approve', scope: DataScope.DEPARTMENT },
        { code: 'hr:kpi:export', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:view', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:approve', scope: DataScope.DEPARTMENT },
        { code: 'approvals:workflow:reject', scope: DataScope.DEPARTMENT },
        { code: 'reports:analytics:view', scope: DataScope.DEPARTMENT },
        { code: 'reports:analytics:export', scope: DataScope.DEPARTMENT },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
    {
      code: 'DIRECTOR',
      nameLo: 'ຜູ້ອຳນວຍການ',
      nameEn: 'Director',
      defaultScope: DataScope.GLOBAL,
      perms: [
        { code: 'master:dashboard:view', scope: DataScope.GLOBAL },
        { code: 'master:dashboard:export', scope: DataScope.GLOBAL },
        { code: 'hr:employee:view', scope: DataScope.GLOBAL },
        { code: 'hr:employee:export', scope: DataScope.GLOBAL },
        { code: 'attendance:record:view', scope: DataScope.GLOBAL },
        { code: 'attendance:record:export', scope: DataScope.GLOBAL },
        { code: 'leave:request:view', scope: DataScope.GLOBAL },
        { code: 'leave:request:create', scope: DataScope.OWN },
        { code: 'leave:request:approve', scope: DataScope.GLOBAL },
        { code: 'leave:request:reject', scope: DataScope.GLOBAL },
        { code: 'leave:report:export', scope: DataScope.GLOBAL },
        { code: 'overtime:request:view', scope: DataScope.GLOBAL },
        { code: 'overtime:request:create', scope: DataScope.OWN },
        { code: 'overtime:request:approve', scope: DataScope.GLOBAL },
        { code: 'overtime:request:reject', scope: DataScope.GLOBAL },
        { code: 'overtime:report:export', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:view', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:approve', scope: DataScope.GLOBAL },
        { code: 'hr:kpi:export', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:view', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:approve', scope: DataScope.GLOBAL },
        { code: 'approvals:workflow:reject', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:view', scope: DataScope.GLOBAL },
        { code: 'reports:analytics:export', scope: DataScope.GLOBAL },
        { code: 'ess:self:view', scope: DataScope.OWN },
        { code: 'ess:profile:request', scope: DataScope.OWN },
        { code: 'ess:report:export', scope: DataScope.OWN },
      ],
    },
  ];

  // Clean deprecated Phase 02 role codes if unreferenced
  const canonicalRoleCodes = rolesDef.map((r) => r.code);
  await client.role.deleteMany({
    where: {
      isSystem: true,
      code: { notIn: canonicalRoleCodes },
    },
  });

  const roleMap = new Map<string, string>();
  for (const r of rolesDef) {
    const role = await client.role.upsert({
      where: { code: r.code },
      update: {
        organizationId: organization.id,
        nameLo: r.nameLo,
        nameEn: r.nameEn,
        defaultScope: r.defaultScope,
        isSystem: true,
        isActive: true,
      },
      create: {
        organizationId: organization.id,
        code: r.code,
        nameLo: r.nameLo,
        nameEn: r.nameEn,
        defaultScope: r.defaultScope,
        isSystem: true,
        isActive: true,
      },
    });
    roleMap.set(role.code, role.id);

    for (const p of r.perms) {
      const permId = permMap.get(p.code);
      if (!permId) continue;
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
        update: { dataScope: p.scope },
        create: { roleId: role.id, permissionId: permId, dataScope: p.scope },
      });
    }
  }

  await client.systemConfig.upsert({
    where: { key: 'org.departments.initial_count' },
    update: { organizationId: organization.id, valueJson: { count: 5, configurable: true } },
    create: {
      organizationId: organization.id,
      key: 'org.departments.initial_count',
      valueJson: { count: 5, configurable: true },
    },
  });

  // Create one configurable placeholder WorkSchedule & Shift ONLY if absent,
  // preserving any admin-configured working hours across repeatable seeds.
  const existingScheduleCount = await client.workSchedule.count({ where: { deletedAt: null } });
  if (existingScheduleCount === 0) {
    const placeholderSched = await client.workSchedule.create({
      data: {
        code: 'WORK_SCHED_PLACEHOLDER',
        nameLo: 'ຕາຕະລາງເວລາຫຼັກ (ຕັ້ງຄ່າໄດ້)',
        nameEn: 'LHSE Base Work Schedule (Configurable)',
        timezone: 'Asia/Vientiane',
        workingDaysJson: [1, 2, 3, 4, 5],
        evaluationCutoffLocal: '10:30',
        duplicateDebounceSeconds: 120,
        overtimeMinMinutes: 30,
        overtimeMaxDailyMinutes: 240,
        isPlaceholder: true,
        isDefault: true,
        isActive: true,
      },
    });
    await client.shift.create({
      data: {
        workScheduleId: placeholderSched.id,
        code: 'SHIFT_TEMPLATE_DAY',
        nameLo: 'ກະມາດຕະຖານ (ຕັ້ງຄ່າໄດ້)',
        nameEn: 'Configurable Template Shift',
        startTimeLocal: '08:00',
        endTimeLocal: '17:00',
        isOvernight: false,
        breakStartLocal: '12:00',
        breakEndLocal: '13:00',
        breakMinutes: 60,
        graceLateMinutes: 15,
        graceEarlyLeaveMinutes: 0,
        missingCheckoutCutoffMinutes: 240,
        standardWorkMinutes: 480,
        overtimeEnabled: true,
        isPlaceholder: true,
        isActive: true,
      },
    });
  }

  // Never seed development test accounts or default credentials in staging or production.
  const isProdOrStagingSeed =
    process.env.NODE_ENV === 'production' ||
    process.env.DEPLOYMENT_ENV === 'production' ||
    process.env.DEPLOYMENT_ENV === 'staging' ||
    process.env.PROD_SEED_NO_DEV_USERS === 'true';
  let devUsersSeeded = 0;
  if (!isProdOrStagingSeed) {
    const dept01Id = deptMap.get('DEPT_01')!;
    const dept02Id = deptMap.get('DEPT_02')!;
    const officerPosId = posMap.get('POS_OFFICER')!;
    const headPosId = posMap.get('POS_DEPT_HEAD')!;
    const sysAdminPosId = posMap.get('POS_SYS_ADMIN')!;

    const devSeedInput = process.env.DEV_SEED_PASSWORD?.trim();

    const devProfiles = [
      {
        empCode: 'DEV-EMP-001',
        deptId: dept01Id,
        posId: sysAdminPosId,
        username: 'dev.admin',
        email: 'dev.admin@lhse.local.invalid',
        displayNameLo: 'ຜູ້ດູແລລະບົບທົດສອບ (Dev)',
        displayNameEn: 'Dev Super Admin',
        roleCode: 'SUPER_ADMIN',
        deptScopeId: null,
      },
      {
        empCode: 'DEV-EMP-002',
        deptId: dept01Id,
        posId: sysAdminPosId,
        username: 'dev.itadmin',
        email: 'dev.itadmin@lhse.local.invalid',
        displayNameLo: 'ຜູ້ບໍລິຫານ IT ທົດສອບ (Dev)',
        displayNameEn: 'Dev IT Administrator',
        roleCode: 'IT_ADMIN',
        deptScopeId: null,
      },
      {
        empCode: 'DEV-EMP-003',
        deptId: dept01Id,
        posId: headPosId,
        username: 'dev.depthead',
        email: 'dev.depthead@lhse.local.invalid',
        displayNameLo: 'ຫົວໜ້າພະແນກ 01 ທົດສອບ (Dev)',
        displayNameEn: 'Dev Dept 01 Head',
        roleCode: 'DEPT_HEAD',
        deptScopeId: dept01Id,
      },
      {
        empCode: 'DEV-EMP-004',
        deptId: dept02Id,
        posId: headPosId,
        username: 'dev.depthead2',
        email: 'dev.depthead2@lhse.local.invalid',
        displayNameLo: 'ຫົວໜ້າພະແນກ 02 ທົດສອບ (Dev)',
        displayNameEn: 'Dev Dept 02 Head',
        roleCode: 'DEPT_HEAD',
        deptScopeId: dept02Id,
      },
      {
        empCode: 'DEV-EMP-005',
        deptId: dept01Id,
        posId: officerPosId,
        username: 'dev.employee',
        email: 'dev.employee@lhse.local.invalid',
        displayNameLo: 'ພະນັກງານ 01 ທົດສອບ (Dev)',
        displayNameEn: 'Dev Employee 01',
        roleCode: 'EMPLOYEE',
        deptScopeId: dept01Id,
      },
      {
        empCode: 'DEV-EMP-006',
        deptId: dept02Id,
        posId: officerPosId,
        username: 'dev.employee2',
        email: 'dev.employee2@lhse.local.invalid',
        displayNameLo: 'ພະນັກງານ 02 ທົດສອບ (Dev)',
        displayNameEn: 'Dev Employee 02',
        roleCode: 'EMPLOYEE',
        deptScopeId: dept02Id,
      },
      {
        empCode: 'DEV-EMP-007',
        deptId: dept01Id,
        posId: officerPosId,
        username: 'dev.auditor',
        email: 'dev.auditor@lhse.local.invalid',
        displayNameLo: 'ຜູ້ກວດສອບທົດສອບ (Dev)',
        displayNameEn: 'Dev Auditor',
        roleCode: 'AUDITOR',
        deptScopeId: null,
      },
      {
        empCode: 'DEV-EMP-008',
        deptId: dept01Id,
        posId: headPosId,
        username: 'dev.hrmanager',
        email: 'dev.hrmanager@lhse.local.invalid',
        displayNameLo: 'ຜູ້ຈັດການ HR ທົດສອບ (Dev)',
        displayNameEn: 'Dev HR Manager',
        roleCode: 'HR_MANAGER',
        deptScopeId: null,
      },
      {
        empCode: 'DEV-EMP-009',
        deptId: dept01Id,
        posId: officerPosId,
        username: 'dev.vehicle',
        email: 'dev.vehicle@lhse.local.invalid',
        displayNameLo: 'ຜູ້ຄຸ້ມຄອງພາຫະນະທົດສອບ (Dev)',
        displayNameEn: 'Dev Vehicle Officer',
        roleCode: 'VEHICLE_OFFICER',
        deptScopeId: null,
      },
    ];

    const seededEmployeeIds = new Map<string, string>();
    for (const acct of devProfiles) {
      const emp = await client.employee.upsert({
        where: { employeeCode: acct.empCode },
        update: {
          fullNameLo: acct.displayNameLo,
          fullNameEn: acct.displayNameEn,
          workEmail: acct.email,
          departmentId: acct.deptId,
          positionId: acct.posId,
          employmentStatus: EmploymentStatus.ACTIVE,
          isDemoRecord: false,
        },
        create: {
          employeeCode: acct.empCode,
          fullNameLo: acct.displayNameLo,
          fullNameEn: acct.displayNameEn,
          workEmail: acct.email,
          departmentId: acct.deptId,
          positionId: acct.posId,
          employmentStatus: EmploymentStatus.ACTIVE,
          hireDate: new Date('2025-01-15T00:00:00.000Z'),
          gender: Gender.OTHER,
          isDemoRecord: false,
        },
      });
      seededEmployeeIds.set(acct.empCode, emp.id);

      const existing = await client.user.findUnique({ where: { username: acct.username } });
      const runtimeSecret =
        devSeedInput && devSeedInput.length >= 12
          ? devSeedInput
          : crypto.randomBytes(18).toString('base64url');
      const passwordHash = existing?.passwordHash?.startsWith('$argon2id$')
        ? existing.passwordHash
        : await hashPasswordArgon2id(runtimeSecret);

      const user = existing
        ? await client.user.update({
            where: { id: existing.id },
            data: {
              employeeId: emp.id,
              displayNameLo: acct.displayNameLo,
              displayNameEn: acct.displayNameEn,
              passwordHash,
              isDevOnly: true,
              isActive: true,
            },
          })
        : await client.user.create({
            data: {
              employeeId: emp.id,
              username: acct.username,
              email: acct.email,
              displayNameLo: acct.displayNameLo,
              displayNameEn: acct.displayNameEn,
              passwordHash,
              passwordUpdatedAt: new Date(),
              isDevOnly: true,
              isActive: true,
            },
          });

      const roleId = roleMap.get(acct.roleCode);
      if (roleId) {
        const existingRole = await client.userRole.findFirst({
          where: { userId: user.id, roleId, departmentScopeId: acct.deptScopeId },
        });
        if (!existingRole) {
          await client.userRole.create({
            data: {
              userId: user.id,
              roleId,
              departmentScopeId: acct.deptScopeId,
            },
          });
        }
      }
      devUsersSeeded += 1;

      const existingNotifCount = await client.notification.count({
        where: { userId: user.id },
      });
      if (existingNotifCount === 0) {
        await client.notification.create({
          data: {
            userId: user.id,
            moduleCode: 'M12',
            titleLo: 'ຍິນດີຕ້ອນຮັບສູ່ M-Office (LHSE)',
            titleEn: 'Welcome to M-Office (LHSE)',
            messageLo: 'ກະລຸນາກວດສອບການຕັ້ງຄ່າ MFA ແລະ ຄວາມປອດໄພບັນຊີຂອງທ່ານໃນສູນບໍລິການຕົນເອງ.',
            messageEn: 'Review your account security and MFA settings in Employee Self-Service.',
            linkRoute: '/ess/security',
          },
        });
      }

      const existingHistoryCount = await client.employmentHistory.count({
        where: { employeeId: emp.id },
      });
      if (existingHistoryCount === 0) {
        await client.employmentHistory.create({
          data: {
            employeeId: emp.id,
            eventType: EmploymentHistoryEventType.HIRED,
            toDepartmentId: acct.deptId,
            toPositionId: acct.posId,
            toStatus: EmploymentStatus.ACTIVE,
            effectiveDate: new Date('2025-01-15T00:00:00.000Z'),
            note: 'Dev baseline seed onboarding',
          },
        });
      }
    }

    // Assign default dev department heads only if unassigned cleanly
    const head1 = seededEmployeeIds.get('DEV-EMP-003');
    const head2 = seededEmployeeIds.get('DEV-EMP-004');
    if (head1) {
      await client.department.updateMany({
        where: { id: dept01Id, headEmployeeId: null },
        data: { headEmployeeId: head1 },
      });
    }
    if (head2) {
      await client.department.updateMany({
        where: { id: dept02Id, headEmployeeId: null },
        data: { headEmployeeId: head2 },
      });
    }
  }

  // Seed configurable placeholder record for reference terminal LHSE-FSCAN.008 ONLY if no devices exist,
  // preserving admin device configurations, zero hardcoded IP/keys, and marking physical hardware test pending.
  const existingDeviceCount = await client.biometricDevice.count({ where: { deletedAt: null } });
  if (existingDeviceCount === 0) {
    const devApiKey = crypto.randomBytes(24).toString('base64url');
    const devHmacSecret = crypto.randomBytes(32).toString('base64url');
    const credKeyId = `K50-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    await client.biometricDevice.create({
      data: {
        deviceCode: 'LHSE-FSCAN.008',
        nameLo: 'ເຄື່ອງສະແກນນີ້ວມືອ້າງອີງ LHSE-FSCAN.008 (ຕັ້ງຄ່າໄດ້)',
        nameEn: 'Reference Biometric Terminal LHSE-FSCAN.008 (Configurable)',
        manufacturer: 'ZKTeco',
        model: DeviceModel.ZKTECO_K50,
        connectionMode: DeviceConnectionMode.MOCK,
        locationLabel: 'HQ Reception Placeholder',
        endpointHostEnc: null,
        endpointHostMasked: null,
        endpointPort: null,
        commKeyEnc: null,
        credentialKeyId: credKeyId,
        apiKeyHash: crypto.createHash('sha256').update(devApiKey).digest('hex'),
        hmacSecretEnc: encryptWithDeviceMasterKey(devHmacSecret),
        tlsRequired: true,
        timezone: 'Asia/Vientiane',
        pollingIntervalSec: 60,
        reconciliationIntervalSec: 900,
        reconciliationWindowMinutes: 1440,
        clockDriftThresholdSec: 60,
        hardwareCompatibilityStatus: HardwareCompatibilityStatus.PENDING_PHYSICAL_TEST,
        readOnlyCommandsVerified: false,
        isRealHardwareAuthorized: false,
        isActive: !isProdOrStagingSeed,
        healthStatus: DeviceHealthStatus.STANDBY,
      },
    });
  }

  // Phase 09: Seed default configurable versioned approval workflows if not present yet
  const workflowSeedSpecs: Array<{
    code: string;
    requestType: ApprovalRequestType;
    moduleCode: string;
    nameLo: string;
    nameEn: string;
    descriptionLo: string;
    descriptionEn: string;
    steps: Array<{
      stageOrder: number;
      stepOrder: number;
      stageKey: string;
      executionMode: WorkflowStepExecutionMode;
      nameLo: string;
      nameEn: string;
      approverType: WorkflowApproverType;
      roleCode?: string;
      conditionJson?: Record<string, unknown>;
      slaHours: number;
      escalationRoleCode?: string;
    }>;
  }> = [
    {
      code: 'WF_ATTENDANCE_CORRECTION_DEFAULT',
      requestType: ApprovalRequestType.ATTENDANCE_CORRECTION,
      moduleCode: 'M03',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດແກ້ໄຂເວລາ & ໄປວຽກ (M03)',
      nameEn: 'Attendance Correction & Business Trip Workflow (M03)',
      descriptionLo: 'ກວດສອບໂດຍຫົວໜ້າພະແນກ ຫຼື ຝ່າຍ HR ຕາມສາຍບັງຄັບບັນຊາ',
      descriptionEn:
        'Department head review for missed punches, time adjustments, and business trips',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກກວດສອບ ແລະ ອະນຸມັດ',
          nameEn: 'Department Head Approval',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'HR_MANAGER',
        },
      ],
    },
    {
      code: 'WF_LEAVE_REQUEST_DEFAULT',
      requestType: ApprovalRequestType.LEAVE_REQUEST,
      moduleCode: 'M04',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດຄຳຂໍລາພັກ (M04)',
      nameEn: 'Leave Request Approval Workflow (M04)',
      descriptionLo: 'ຫົວໜ້າພະແນກກວດສອບ ແລະ HR ກວດສອບເພີ່ມເຕີມຫາກລາ >= 3 ວັນ',
      descriptionEn: 'Department head approval plus conditional HR check for leave >= 3 days',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກອະນຸມັດ',
          nameEn: 'Department Head Review',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'HR_MANAGER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'HR_POLICY_CHECK',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'HR ກວດສອບນະໂຍບາຍລາພັກ (>= 3 ວັນ)',
          nameEn: 'HR Leave Policy Check (>= 3 days)',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'HR_MANAGER',
          conditionJson: { field: 'totalDays', op: 'GTE', value: 3 },
          slaHours: 24,
          escalationRoleCode: 'EXECUTIVE',
        },
      ],
    },
    {
      code: 'WF_DOCUMENT_APPROVAL_DEFAULT',
      requestType: ApprovalRequestType.DOCUMENT_APPROVAL,
      moduleCode: 'M05',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດເອກະສານທາງການ (M05)',
      nameEn: 'Official Document Approval Workflow (M05)',
      descriptionLo: 'ຫົວໜ້າພະແນກ -> ເຈົ້າໜ້າທີ່ເອກະສານ -> ຜູ້ບໍລິຫານ (ສຳລັບເອກະສານລັບ)',
      descriptionEn:
        'Department head -> Document Officer -> Executive (conditional for Confidential/Secret)',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_ENDORSE',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກກວດກາ ແລະ ຮັບຮອງ',
          nameEn: 'Department Head Endorsement',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'DOCUMENT_OFFICER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'DOC_REGISTRY_CHECK',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ພະນັກງານເອກະສານກວດກາເລກທີ & ຮູບແບບ',
          nameEn: 'Document Officer Registry Check',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'DOCUMENT_OFFICER',
          slaHours: 24,
          escalationRoleCode: 'EXECUTIVE',
        },
        {
          stageOrder: 3,
          stepOrder: 3,
          stageKey: 'EXECUTIVE_CLEARANCE',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຄະນະຜູ້ບໍລິຫານອະນຸມັດລະດັບຄວາມລັບ',
          nameEn: 'Executive Confidentiality Sign-off',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'EXECUTIVE',
          conditionJson: { field: 'confidentiality', op: 'IN', value: ['CONFIDENTIAL', 'SECRET'] },
          slaHours: 12,
        },
      ],
    },
    {
      code: 'WF_ASSET_TRANSFER_DEFAULT',
      requestType: ApprovalRequestType.ASSET_TRANSFER,
      moduleCode: 'M08',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດໂອນຍ້າຍຊັບສິນ (M08)',
      nameEn: 'Asset Transfer Approval Workflow (M08)',
      descriptionLo: 'ຫົວໜ້າພະແນກ ແລະ ເຈົ້າໜ້າທີ່ຄຸ້ມຄອງຊັບສິນ',
      descriptionEn: 'Department head and Asset Officer verification',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກອະນຸມັດ',
          nameEn: 'Department Head Approval',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'ASSET_OFFICER_CHECK',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ເຈົ້າໜ້າທີ່ຊັບສິນກວດສອບທະບຽນ',
          nameEn: 'Asset Officer Registry Verification',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'ASSET_OFFICER',
          slaHours: 24,
        },
      ],
    },
    {
      code: 'WF_VEHICLE_BOOKING_DEFAULT',
      requestType: ApprovalRequestType.VEHICLE_BOOKING,
      moduleCode: 'M09',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດຂໍໃຊ້ພາຫະນະ (M09)',
      nameEn: 'Vehicle Booking Approval Workflow (M09)',
      descriptionLo: 'ຫົວໜ້າພະແນກ ແລະ ເຈົ້າໜ້າທີ່ກອງລົດ',
      descriptionEn: 'Department head and Vehicle Officer dispatch sign-off',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກອະນຸມັດ',
          nameEn: 'Department Head Approval',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 12,
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'VEHICLE_DISPATCH_CHECK',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ເຈົ້າໜ້າທີ່ກອງລົດກວດສອບການຈັດສັນ',
          nameEn: 'Vehicle Officer Dispatch Check',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'VEHICLE_OFFICER',
          slaHours: 12,
        },
      ],
    },
    {
      code: 'WF_INTERNAL_REQUEST_DEFAULT',
      requestType: ApprovalRequestType.INTERNAL_REQUEST,
      moduleCode: 'M07',
      nameLo: 'ຂັ້ນຕອນຄຳຂໍພາຍໃນທົ່ວໄປ (M07)',
      nameEn: 'General Internal Approval Workflow (M07)',
      descriptionLo: 'ຫົວໜ້າພະແນກ ພ້ອມຂັ້ນຕອນຜູ້ບໍລິຫານຕາມເງື່ອນໄຂ',
      descriptionEn: 'Department head review plus conditional executive approval',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກພິຈາລະນາ',
          nameEn: 'Department Head Review',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'HR_MANAGER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'EXECUTIVE_SIGNOFF',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຜູ້ບໍລິຫານພິຈາລະນາເພີ່ມເຕີມ',
          nameEn: 'Conditional Executive Approval',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'EXECUTIVE',
          conditionJson: { field: 'requiresExecutiveSignoff', op: 'EQ', value: true },
          slaHours: 24,
        },
      ],
    },
    {
      code: 'WF_ESS_PROFILE_CHANGE_DEFAULT',
      requestType: ApprovalRequestType.INTERNAL_REQUEST,
      moduleCode: 'M12',
      nameLo: 'ຂັ້ນຕອນຂໍແກ້ໄຂຂໍ້ມູນສ່ວນຕົວພະນັກງານ (M12)',
      nameEn: 'ESS Employee Profile Change Approval (M12)',
      descriptionLo: 'ຜູ້ຈັດການຝ່າຍບຸກຄະລາກອນ ກວດສອບ ແລະ ອະນຸມັດກ່ອນບັນທຶກລົງຖານຂໍ້ມູນ HR',
      descriptionEn: 'HR Manager verification prior to updating protected HR employee fields',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'HR_PROFILE_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຝ່າຍ HR ກວດສອບ ແລະ ອະນຸມັດການປ່ຽນແປງຂໍ້ມູນ',
          nameEn: 'HR Manager Profile Verification',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'HR_MANAGER',
          slaHours: 48,
          escalationRoleCode: 'SUPER_ADMIN',
        },
      ],
    },
    {
      code: 'WF_KPI_EVALUATION_DEFAULT',
      requestType: ApprovalRequestType.INTERNAL_REQUEST,
      moduleCode: 'M02',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດຜົນການປະເມີນ KPI ພະນັກງານ (M02)',
      nameEn: 'Employee KPI Performance Evaluation Approval (M02)',
      descriptionLo: 'ຫົວໜ້າພະແນກໃຫ້ຄະແນນ ແລະ ຝ່າຍ HR ກວດກາຢືນຢັນສຳເລັດ',
      descriptionEn: 'Department head review followed by HR final KPI calibration sign-off',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_KPI_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກກວດສອບ ແລະ ຢືນຢັນຜົນ KPI',
          nameEn: 'Department Head KPI Review',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 48,
          escalationRoleCode: 'HR_MANAGER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'HR_KPI_FINAL_SIGNOFF',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຝ່າຍ HR ກວດສອບ ແລະ ປິດຮອບ KPI',
          nameEn: 'HR Manager KPI Final Sign-off',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'HR_MANAGER',
          slaHours: 72,
          escalationRoleCode: 'EXECUTIVE',
        },
      ],
    },
    {
      code: 'WF_OVERTIME_REQUEST_DEFAULT',
      requestType: ApprovalRequestType.ATTENDANCE_CORRECTION,
      moduleCode: 'M03',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດຄຳຂໍໂອທີ / ວຽກລ່ວງເວລາ (M03)',
      nameEn: 'Overtime Request Approval Workflow (M03)',
      descriptionLo: 'ຫົວໜ້າພະແນກກວດສອບ ແລະ ຝ່າຍ HR ຢືນຢັນຂໍ້ມູນສະແກນເຂົ້າ-ອອກ',
      descriptionEn:
        'Department head review followed by HR verification against attendance evidence',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_OT_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກກວດສອບ ແລະ ອະນຸມັດ OT',
          nameEn: 'Department Head OT Review',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'HR_MANAGER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'HR_OT_VERIFICATION',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຝ່າຍ HR ກວດສອບຫຼັກຖານສະແກນຈິງ',
          nameEn: 'HR Attendance Evidence Verification',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'HR_MANAGER',
          slaHours: 48,
          escalationRoleCode: 'EXECUTIVE',
        },
      ],
    },
    {
      code: 'WF_LEAVE_CANCELLATION_DEFAULT',
      requestType: ApprovalRequestType.LEAVE_REQUEST,
      moduleCode: 'M04',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດຍົກເລີກຄຳຂໍລາພັກ (M04)',
      nameEn: 'Approved Leave Cancellation Workflow (M04)',
      descriptionLo: 'ຫົວໜ້າພະແນກ ແລະ ຝ່າຍ HR ກວດສອບການຄືນຍອດວັນລາພັກ',
      descriptionEn: 'Department head & HR review to confirm leave cancellation refund',
      steps: [
        {
          stageOrder: 1,
          stepOrder: 1,
          stageKey: 'DEPT_HEAD_CANCEL_REVIEW',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'ຫົວໜ້າພະແນກຢືນຢັນຍົກເລີກການລາ',
          nameEn: 'Department Head Cancellation Review',
          approverType: WorkflowApproverType.DEPARTMENT_HEAD,
          slaHours: 24,
          escalationRoleCode: 'HR_MANAGER',
        },
        {
          stageOrder: 2,
          stepOrder: 2,
          stageKey: 'HR_CANCEL_REFUND_CHECK',
          executionMode: WorkflowStepExecutionMode.SEQUENTIAL,
          nameLo: 'HR ຢືນຢັນການຄືນສິດວັນລາພັກ',
          nameEn: 'HR Balance Refund Verification',
          approverType: WorkflowApproverType.ROLE,
          roleCode: 'HR_MANAGER',
          slaHours: 24,
          escalationRoleCode: 'EXECUTIVE',
        },
      ],
    },
  ];

  for (const wfSpec of workflowSeedSpecs) {
    const existingWf = await client.workflowDefinition.findUnique({ where: { code: wfSpec.code } });
    if (!existingWf) {
      const def = await client.workflowDefinition.create({
        data: {
          code: wfSpec.code,
          requestType: wfSpec.requestType,
          moduleCode: wfSpec.moduleCode,
          nameLo: wfSpec.nameLo,
          nameEn: wfSpec.nameEn,
          descriptionLo: wfSpec.descriptionLo,
          descriptionEn: wfSpec.descriptionEn,
          allowSelfApproval: false,
          isSystem: true,
          isActive: true,
        },
      });
      const version = await client.workflowVersion.create({
        data: {
          definitionId: def.id,
          versionNumber: 1,
          isPublished: true,
          changeSummary: 'Initial configurable system workflow version',
          publishedAtUtc: new Date(),
        },
      });
      for (const s of wfSpec.steps) {
        await client.workflowStep.create({
          data: {
            workflowVersionId: version.id,
            stageOrder: s.stageOrder,
            stepOrder: s.stepOrder,
            stageKey: s.stageKey,
            executionMode: s.executionMode,
            nameLo: s.nameLo,
            nameEn: s.nameEn,
            approverType: s.approverType,
            approverRoleId: s.roleCode ? (roleMap.get(s.roleCode) ?? null) : null,
            conditionJson: s.conditionJson ? (s.conditionJson as never) : undefined,
            slaHours: s.slaHours,
            reminderHoursBeforeSla: Math.max(1, Math.floor(s.slaHours / 4)),
            escalationTargetType: s.escalationRoleCode ? WorkflowApproverType.ROLE : null,
            escalationRoleId: s.escalationRoleCode
              ? (roleMap.get(s.escalationRoleCode) ?? null)
              : null,
            allowDelegation: true,
          },
        });
      }
      await client.workflowDefinition.update({
        where: { id: def.id },
        data: { activeVersionId: version.id },
      });
    }
  }

  // Phase 10: Seed configurable Document Categories & Fiscal-Year Registries if absent
  const defaultDocCategories: Array<{
    code: string;
    nameLo: string;
    nameEn: string;
    defaultConfidentiality: DocumentConfidentiality;
    retentionYears: number;
  }> = [
    {
      code: 'OFFICIAL_LETTER',
      nameLo: 'ໜັງສືທາງການ',
      nameEn: 'Official Letter',
      defaultConfidentiality: DocumentConfidentiality.INTERNAL,
      retentionYears: 10,
    },
    {
      code: 'MEMORANDUM',
      nameLo: 'ບົດບັນທຶກພາຍໃນ',
      nameEn: 'Internal Memorandum',
      defaultConfidentiality: DocumentConfidentiality.INTERNAL,
      retentionYears: 5,
    },
    {
      code: 'DECISION',
      nameLo: 'ຂໍ້ຕົກລົງ / ຄຳສັ່ງ',
      nameEn: 'Decision / Directive',
      defaultConfidentiality: DocumentConfidentiality.INTERNAL,
      retentionYears: 15,
    },
    {
      code: 'CONTRACT',
      nameLo: 'ສັນຍາ ແລະ ຂໍ້ຜູກພັນ',
      nameEn: 'Contract & Agreement',
      defaultConfidentiality: DocumentConfidentiality.CONFIDENTIAL,
      retentionYears: 15,
    },
    {
      code: 'REPORT',
      nameLo: 'ບົດລາຍງານວິຊາການ / ການເງິນ',
      nameEn: 'Technical / Financial Report',
      defaultConfidentiality: DocumentConfidentiality.DEPARTMENT_RESTRICTED,
      retentionYears: 7,
    },
    {
      code: 'CIRCULAR',
      nameLo: 'ແຈ້ງການ / ຄຳແນະນຳ',
      nameEn: 'Circular / Guideline',
      defaultConfidentiality: DocumentConfidentiality.PUBLIC,
      retentionYears: 5,
    },
  ];
  for (const cat of defaultDocCategories) {
    await client.documentCategory.upsert({
      where: { code: cat.code },
      update: {
        nameLo: cat.nameLo,
        nameEn: cat.nameEn,
        retentionYears: cat.retentionYears,
      },
      create: {
        code: cat.code,
        nameLo: cat.nameLo,
        nameEn: cat.nameEn,
        defaultConfidentiality: cat.defaultConfidentiality,
        retentionYears: cat.retentionYears,
        isActive: true,
      },
    });
  }

  const currentYear = new Date().getUTCFullYear();
  const defaultRegistries: Array<{
    code: string;
    direction: DocumentDirection;
    nameLo: string;
    nameEn: string;
    prefixPattern: string;
  }> = [
    {
      code: `REG_IN_${currentYear}`,
      direction: DocumentDirection.INCOMING,
      nameLo: `ປຶ້ມທະບຽນເອກະສານຂາເຂົ້າ ${currentYear}`,
      nameEn: `Incoming Document Register ${currentYear}`,
      prefixPattern: 'IN-{YYYY}-{SEQ}',
    },
    {
      code: `REG_OUT_${currentYear}`,
      direction: DocumentDirection.OUTGOING,
      nameLo: `ປຶ້ມທະບຽນເອກະສານຂາອອກ ${currentYear}`,
      nameEn: `Outgoing Document Register ${currentYear}`,
      prefixPattern: 'OUT-{YYYY}-{SEQ}',
    },
    {
      code: `REG_MEMO_${currentYear}`,
      direction: DocumentDirection.INTERNAL_MEMO,
      nameLo: `ປຶ້ມທະບຽນບົດບັນທຶກພາຍໃນ ${currentYear}`,
      nameEn: `Internal Memo Register ${currentYear}`,
      prefixPattern: 'MEMO-{YYYY}-{SEQ}',
    },
  ];
  for (const reg of defaultRegistries) {
    const existingReg = await client.documentRegistry.findUnique({ where: { code: reg.code } });
    if (!existingReg) {
      await client.documentRegistry.create({
        data: {
          code: reg.code,
          direction: reg.direction,
          nameLo: reg.nameLo,
          nameEn: reg.nameEn,
          prefixPattern: reg.prefixPattern,
          fiscalYear: currentYear,
          padLength: 4,
          nextSeq: 1,
          departmentId: null,
          isActive: true,
        },
      });
    }
  }

  // Seed default configurable Phase 11 task statuses cleanly without overwriting admin edits
  const defaultTaskStatuses: Array<{
    code: string;
    nameLo: string;
    nameEn: string;
    category: TaskStatusCategory;
    colorHex: string;
    sortOrder: number;
    isDefault: boolean;
  }> = [
    {
      code: 'TODO',
      nameLo: 'ລໍຖ້າດຳເນີນການ',
      nameEn: 'To Do',
      category: TaskStatusCategory.TODO,
      colorHex: '#64748B',
      sortOrder: 1,
      isDefault: true,
    },
    {
      code: 'IN_PROGRESS',
      nameLo: 'ກຳລັງດຳເນີນການ',
      nameEn: 'In Progress',
      category: TaskStatusCategory.IN_PROGRESS,
      colorHex: '#0057B8',
      sortOrder: 2,
      isDefault: false,
    },
    {
      code: 'IN_REVIEW',
      nameLo: 'ລໍຖ້າກວດສອບ',
      nameEn: 'In Review',
      category: TaskStatusCategory.IN_REVIEW,
      colorHex: '#F59E0B',
      sortOrder: 3,
      isDefault: false,
    },
    {
      code: 'COMPLETED',
      nameLo: 'ສຳເລັດແລ້ວ',
      nameEn: 'Completed',
      category: TaskStatusCategory.COMPLETED,
      colorHex: '#10B981',
      sortOrder: 4,
      isDefault: false,
    },
  ];
  for (const st of defaultTaskStatuses) {
    const existingStatus = await client.taskStatusConfig.findUnique({ where: { code: st.code } });
    if (!existingStatus) {
      await client.taskStatusConfig.create({
        data: {
          code: st.code,
          nameLo: st.nameLo,
          nameEn: st.nameEn,
          category: st.category,
          colorHex: st.colorHex,
          sortOrder: st.sortOrder,
          isDefault: st.isDefault,
          isSystem: true,
          isActive: true,
        },
      });
    }
  }

  // Seed default configurable Phase 14 meeting rooms cleanly without overwriting admin edits
  const defaultMeetingRooms: Array<{
    roomCode: string;
    nameLo: string;
    nameEn: string;
    locationLo: string;
    locationEn: string;
    floor: string;
    capacity: number;
    equipmentJson: string[];
    requiresApproval: boolean;
  }> = [
    {
      roomCode: 'RM-BOARD-01',
      nameLo: 'ຫ້ອງປະຊຸມຄະນະບໍລິຫານ (ຊັ້ນ 3)',
      nameEn: 'Executive Boardroom (Floor 3)',
      locationLo: 'ອາຄານສຳນັກງານໃຫຍ່ LHSE — ຊັ້ນ 3',
      locationEn: 'LHSE HQ Building — Floor 3',
      floor: '3F',
      capacity: 16,
      equipmentJson: ['PROJECTOR', 'VIDEO_CONF', 'AUDIO_SYSTEM', 'WHITEBOARD'],
      requiresApproval: true,
    },
    {
      roomCode: 'RM-CONF-02',
      nameLo: 'ຫ້ອງປະຊຸມໃຫຍ່ (ຊັ້ນ 2)',
      nameEn: 'Main Conference Room (Floor 2)',
      locationLo: 'ອາຄານສຳນັກງານໃຫຍ່ LHSE — ຊັ້ນ 2',
      locationEn: 'LHSE HQ Building — Floor 2',
      floor: '2F',
      capacity: 12,
      equipmentJson: ['PROJECTOR', 'VIDEO_CONF', 'WHITEBOARD'],
      requiresApproval: false,
    },
    {
      roomCode: 'RM-HUDDLE-03',
      nameLo: 'ຫ້ອງປະຊຸມຍ່ອຍ (ຊັ້ນ 1)',
      nameEn: 'Department Huddle Room (Floor 1)',
      locationLo: 'ອາຄານສຳນັກງານໃຫຍ່ LHSE — ຊັ້ນ 1',
      locationEn: 'LHSE HQ Building — Floor 1',
      floor: '1F',
      capacity: 6,
      equipmentJson: ['TV_DISPLAY', 'WHITEBOARD'],
      requiresApproval: false,
    },
  ];
  for (const room of defaultMeetingRooms) {
    const existingRoom = await client.meetingRoom.findUnique({
      where: { roomCode: room.roomCode },
    });
    if (!existingRoom) {
      await client.meetingRoom.create({
        data: {
          roomCode: room.roomCode,
          nameLo: room.nameLo,
          nameEn: room.nameEn,
          locationLo: room.locationLo,
          locationEn: room.locationEn,
          floor: room.floor,
          capacity: room.capacity,
          equipmentJson: room.equipmentJson,
          requiresApproval: room.requiresApproval,
          isActive: true,
        },
      });
    }
  }

  // Seed canonical Phase 18 (M13) Report Templates idempotently
  const defaultReportTemplates = [
    {
      code: 'RPT-HR-DIRECTORY',
      moduleCode: 'M02',
      nameLo: 'ລາຍງານລາຍຊື່ພະນັກງານ ແລະ ສັງລວມພະແນກ',
      nameEn: 'Employee Directory & Department Summary',
      descriptionLo: 'ລາຍຊື່ພະນັກງານ, ຕຳແໜ່ງ, ສະຖານະການຈ້າງງານ ແລະ ສັນຍາ (ກວດສິດ PII)',
      descriptionEn: 'Scoped roster, positions, employment status, and contract dates (PII-gated)',
      requiredPermission: 'hr:employee:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'employeeCode', labelLo: 'ລະຫັດພະນັກງານ', labelEn: 'Employee Code', type: 'text' },
        { id: 'fullNameLo', labelLo: 'ຊື່-ນາມສະກຸນ (ລາວ)', labelEn: 'Full Name (Lao)', type: 'text' },
        {
          id: 'fullNameEn',
          labelLo: 'ຊື່-ນາມສະກຸນ (EN)',
          labelEn: 'Full Name (English)',
          type: 'text',
        },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'positionTitle', labelLo: 'ຕຳແໜ່ງ', labelEn: 'Position', type: 'text' },
        { id: 'employmentStatus', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
        { id: 'hireDate', labelLo: 'ວັນເລີ່ມວຽກ', labelEn: 'Hire Date', type: 'date' },
        { id: 'workEmail', labelLo: 'ອີເມວວຽກ', labelEn: 'Work Email', type: 'text' },
        {
          id: 'personalPhone',
          labelLo: 'ເບີໂທສ່ວນຕົວ (PII)',
          labelEn: 'Personal Phone (PII)',
          type: 'text',
          requiredPermission: 'hr:pii:read',
        },
        {
          id: 'nationalIdMasked',
          labelLo: 'ບັດປະຈຳຕົວ (PII)',
          labelEn: 'National ID (PII)',
          type: 'text',
          requiredPermission: 'hr:pii:read',
        },
        { id: 'contractEndDate', labelLo: 'ວັນໝົດສັນຍາ', labelEn: 'Contract End', type: 'date' },
      ],
      defaultColumnsJson: [
        'employeeCode',
        'fullNameLo',
        'fullNameEn',
        'departmentCode',
        'positionTitle',
        'employmentStatus',
        'hireDate',
        'contractEndDate',
      ],
      defaultSortBy: 'employeeCode',
      defaultSortDir: 'asc',
      defaultGroupBy: 'departmentCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 1,
    },
    {
      code: 'RPT-ATT-DAILY',
      moduleCode: 'M03',
      nameLo: 'ລາຍງານການເຂົ້າ-ອອກວຽກປະຈຳວັນ',
      nameEn: 'Daily Attendance Report',
      descriptionLo: 'ບັນທຶກການມາວຽກປະຈຳວັນ, ເວລາເຂົ້າ-ອອກ, ຊົ່ວໂມງວຽກ ແລະ OT (Asia/Vientiane)',
      descriptionEn: 'Daily attendance check-in/out logs, worked hours, and overtime (ICT)',
      requiredPermission: 'attendance:record:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'attendanceDate', labelLo: 'ວັນທີ', labelEn: 'Date', type: 'date' },
        { id: 'employeeCode', labelLo: 'ລະຫັດພະນັກງານ', labelEn: 'Employee Code', type: 'text' },
        { id: 'fullName', labelLo: 'ຊື່ພະນັກງານ', labelEn: 'Employee Name', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'shiftCode', labelLo: 'ກະວຽກ', labelEn: 'Shift', type: 'text' },
        { id: 'firstInLocal', labelLo: 'ເວລາເຂົ້າ (ICT)', labelEn: 'Check-In (ICT)', type: 'text' },
        { id: 'lastOutLocal', labelLo: 'ເວລາອອກ (ICT)', labelEn: 'Check-Out (ICT)', type: 'text' },
        { id: 'workedHours', labelLo: 'ຊົ່ວໂມງວຽກ', labelEn: 'Worked Hrs', type: 'number' },
        { id: 'lateMinutes', labelLo: 'ມາຊ້າ (ນາທີ)', labelEn: 'Late (min)', type: 'number' },
        { id: 'overtimeMinutes', labelLo: 'OT (ນາທີ)', labelEn: 'OT (min)', type: 'number' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'attendanceDate',
        'employeeCode',
        'fullName',
        'departmentCode',
        'firstInLocal',
        'lastOutLocal',
        'workedHours',
        'lateMinutes',
        'status',
      ],
      defaultSortBy: 'attendanceDate',
      defaultSortDir: 'desc',
      defaultGroupBy: 'status',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 2,
    },
    {
      code: 'RPT-ATT-TIMESHEET',
      moduleCode: 'M03',
      nameLo: 'ລາຍງານຕາຕະລາງໂມງວຽກປະຈຳເດືອນ',
      nameEn: 'Monthly Timesheet Summary Report',
      descriptionLo: 'ສະຫຼຸບມື້ມາວຽກ, ມາຊ້າ, ລາພັກ, ຂາດວຽກ ແລະ ຊົ່ວໂມງວຽກລວມຕາມພະນັກງານ',
      descriptionEn: 'Aggregated monthly present, late, leave, absent, and OT hours by employee',
      requiredPermission: 'attendance:record:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'month', labelLo: 'ເດືອນ', labelEn: 'Month', type: 'text' },
        { id: 'employeeCode', labelLo: 'ລະຫັດພະນັກງານ', labelEn: 'Employee Code', type: 'text' },
        { id: 'fullName', labelLo: 'ຊື່ພະນັກງານ', labelEn: 'Employee Name', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'scheduledDays', labelLo: 'ມື້ກຳນົດ', labelEn: 'Scheduled', type: 'number' },
        { id: 'presentDays', labelLo: 'ມາທັນເວລາ', labelEn: 'Present', type: 'number' },
        { id: 'lateDays', labelLo: 'ມາຊ້າ', labelEn: 'Late', type: 'number' },
        { id: 'leaveDays', labelLo: 'ລາພັກ', labelEn: 'Leave', type: 'number' },
        { id: 'absentDays', labelLo: 'ຂາດວຽກ', labelEn: 'Absent', type: 'number' },
        { id: 'missingPunchDays', labelLo: 'ລືມສະແກນ', labelEn: 'Missing Punch', type: 'number' },
        { id: 'totalWorkedHours', labelLo: 'ຊົ່ວໂມງວຽກລວມ', labelEn: 'Worked Hrs', type: 'number' },
        { id: 'totalOvertimeHours', labelLo: 'ຊົ່ວໂມງ OT', labelEn: 'OT Hrs', type: 'number' },
      ],
      defaultColumnsJson: [
        'month',
        'employeeCode',
        'fullName',
        'departmentCode',
        'scheduledDays',
        'presentDays',
        'lateDays',
        'totalWorkedHours',
        'totalOvertimeHours',
      ],
      defaultSortBy: 'employeeCode',
      defaultSortDir: 'asc',
      defaultGroupBy: 'departmentCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 3,
    },
    {
      code: 'RPT-ATT-LATE-MISSING',
      moduleCode: 'M03',
      nameLo: 'ລາຍງານມາຊ້າ ແລະ ບໍ່ມີຂໍ້ມູນສະແກນຄົບ',
      nameEn: 'Late Arrival & Missing Punch Exceptions Report',
      descriptionLo: 'ລາຍການພະນັກງານທີ່ມາຊ້າ, ລືມສະແກນອອກ ຫຼື ຂາດວຽກພ້ອມໝາຍເຫດ',
      descriptionEn: 'Attendance exceptions for late arrivals, missing punches, and absences',
      requiredPermission: 'attendance:record:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'attendanceDate', labelLo: 'ວັນທີ', labelEn: 'Date', type: 'date' },
        { id: 'employeeCode', labelLo: 'ລະຫັດພະນັກງານ', labelEn: 'Employee Code', type: 'text' },
        { id: 'fullName', labelLo: 'ຊື່ພະນັກງານ', labelEn: 'Employee Name', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'firstInLocal', labelLo: 'ເວລາເຂົ້າ (ICT)', labelEn: 'Check-In (ICT)', type: 'text' },
        { id: 'lastOutLocal', labelLo: 'ເວລາອອກ (ICT)', labelEn: 'Check-Out (ICT)', type: 'text' },
        { id: 'lateMinutes', labelLo: 'ນາທີມາຊ້າ', labelEn: 'Late (min)', type: 'number' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
        { id: 'notes', labelLo: 'ໝາຍເຫດ', labelEn: 'Notes', type: 'text' },
      ],
      defaultColumnsJson: [
        'attendanceDate',
        'employeeCode',
        'fullName',
        'departmentCode',
        'firstInLocal',
        'lastOutLocal',
        'lateMinutes',
        'status',
      ],
      defaultSortBy: 'attendanceDate',
      defaultSortDir: 'desc',
      defaultGroupBy: 'status',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 4,
    },
    {
      code: 'RPT-LEAVE-SUMMARY',
      moduleCode: 'M04',
      nameLo: 'ລາຍງານຍອດມື້ລາພັກ ແລະ ປະຫວັດການລາ',
      nameEn: 'Leave Balance & History Report',
      descriptionLo: 'ລາຍງານຄຳຂໍລາພັກ, ຍອດມື້ລາພັກຄົງເຫຼືອ, ປະເພດການລາ ແລະ ຜົນການອະນຸມັດ M04',
      descriptionEn:
        'M04 Leave requests, leave types, half-day/working-day totals, and approval status',
      requiredPermission: 'leave:request:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'requestCode', labelLo: 'ລະຫັດຄຳຂໍ', labelEn: 'Request Code', type: 'text' },
        { id: 'employeeName', labelLo: 'ພະນັກງານ', labelEn: 'Employee', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'leaveTypeName', labelLo: 'ປະເພດການລາ', labelEn: 'Leave Type', type: 'text' },
        { id: 'startDateLocal', labelLo: 'ວັນເລີ່ມ', labelEn: 'Start Date', type: 'date' },
        { id: 'endDateLocal', labelLo: 'ວັນສິ້ນສຸດ', labelEn: 'End Date', type: 'date' },
        { id: 'totalDays', labelLo: 'ຈຳນວນວັນ', labelEn: 'Days', type: 'number' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'requestCode',
        'employeeName',
        'departmentCode',
        'leaveTypeName',
        'startDateLocal',
        'endDateLocal',
        'totalDays',
        'status',
      ],
      defaultSortBy: 'startDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'status',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 5,
    },
    {
      code: 'RPT-HR-KPI',
      moduleCode: 'M02',
      nameLo: 'ລາຍງານຜົນການປະເມີນ KPI ພະນັກງານ (M02)',
      nameEn: 'Employee KPI Performance Evaluation Report (M02)',
      descriptionLo: 'ສະຫຼຸບຄະແນນການປະເມີນ KPI ລາຍບຸກຄົນ, ພະແນກ ແລະ ລະດັບຜົນງານ',
      descriptionEn: 'Scoped employee KPI cycle scores, manager ratings, and completion status',
      requiredPermission: 'hr:kpi:view',
      secondaryPermission: 'hr:employee:view',
      availableColumnsJson: [
        { id: 'evaluationCode', labelLo: 'ລະຫັດປະເມີນ', labelEn: 'Eval Code', type: 'text' },
        { id: 'cycleCode', labelLo: 'ຮອບ KPI', labelEn: 'KPI Cycle', type: 'text' },
        { id: 'employeeName', labelLo: 'ພະນັກງານ', labelEn: 'Employee', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'selfTotalScore', labelLo: 'ຄະແນນຕົນເອງ', labelEn: 'Self Score', type: 'number' },
        { id: 'finalTotalScore', labelLo: 'ຄະແນນສຸດທ້າຍ', labelEn: 'Final Score', type: 'number' },
        { id: 'ratingBand', labelLo: 'ລະດັບຜົນງານ', labelEn: 'Rating Band', type: 'text' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'evaluationCode',
        'cycleCode',
        'employeeName',
        'departmentCode',
        'selfTotalScore',
        'finalTotalScore',
        'ratingBand',
        'status',
      ],
      defaultSortBy: 'finalTotalScore',
      defaultSortDir: 'desc',
      defaultGroupBy: 'status',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 13,
    },
    {
      code: 'RPT-DOC-REGISTER',
      moduleCode: 'M05',
      nameLo: 'ລາຍງານທະບຽນເອກະສານ ແລະ ການດຳເນີນການ',
      nameEn: 'Document Register & Processing Report',
      descriptionLo: 'ທະບຽນເອກະສານຂາເຂົ້າ-ຂາອອກ-ພາຍໃນ, ລະດັບຄວາມລັບ ACL ແລະ ເວລາປະມວນຜົນ',
      descriptionEn:
        'ACL-scoped incoming/outgoing/memo registry, turnaround hours, and overdue flags',
      requiredPermission: 'documents:record:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'registryNumber', labelLo: 'ເລກທະບຽນ', labelEn: 'Registry No.', type: 'text' },
        { id: 'documentDate', labelLo: 'ວັນທີເອກະສານ', labelEn: 'Document Date', type: 'date' },
        { id: 'direction', labelLo: 'ທິດທາງ', labelEn: 'Direction', type: 'text' },
        { id: 'categoryName', labelLo: 'ປະເພດ', labelEn: 'Category', type: 'text' },
        {
          id: 'confidentiality',
          labelLo: 'ລະດັບຄວາມລັບ',
          labelEn: 'Confidentiality',
          type: 'status',
        },
        { id: 'title', labelLo: 'ຫົວຂໍ້', labelEn: 'Title', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
        {
          id: 'processingHours',
          labelLo: 'ເວລາດຳເນີນການ (ຊມ)',
          labelEn: 'Processing (hrs)',
          type: 'number',
        },
        { id: 'isOverdue', labelLo: 'ກາຍກຳນົດ', labelEn: 'Overdue', type: 'text' },
      ],
      defaultColumnsJson: [
        'registryNumber',
        'documentDate',
        'direction',
        'confidentiality',
        'title',
        'departmentCode',
        'status',
        'processingHours',
      ],
      defaultSortBy: 'documentDate',
      defaultSortDir: 'desc',
      defaultGroupBy: 'direction',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 6,
    },
    {
      code: 'RPT-TASK-PROGRESS',
      moduleCode: 'M06',
      nameLo: 'ລາຍງານຄວາມຄືບໜ້າວຽກ ແລະ ໂຄງການ',
      nameEn: 'Task & Project Progress Report',
      descriptionLo: 'ສະຫຼຸບສະຖານະໜ້າວຽກ, ໂຄງການ, ອັດຕາຄວາມຄືບໜ້າ ແລະ ວຽກກາຍກຳນົດ (ACL-scoped)',
      descriptionEn:
        'Scoped project & task completion percentage, priority, due date, and overdue metrics',
      requiredPermission: 'tasks:item:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'taskCode', labelLo: 'ລະຫັດວຽກ', labelEn: 'Task Code', type: 'text' },
        { id: 'projectCode', labelLo: 'ໂຄງການ', labelEn: 'Project', type: 'text' },
        { id: 'title', labelLo: 'ຊື່ໜ້າວຽກ', labelEn: 'Task Title', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'priority', labelLo: 'ຄວາມສຳຄັນ', labelEn: 'Priority', type: 'status' },
        { id: 'statusCode', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
        { id: 'statusCategory', labelLo: 'ໝວດສະຖານະ', labelEn: 'Category', type: 'text' },
        { id: 'progressPct', labelLo: 'ຄວາມຄືບໜ້າ (%)', labelEn: 'Progress (%)', type: 'number' },
        { id: 'dueDateLocal', labelLo: 'ກຳນົດສົ່ງ', labelEn: 'Due Date', type: 'date' },
        { id: 'isOverdue', labelLo: 'ກາຍກຳນົດ', labelEn: 'Overdue', type: 'text' },
      ],
      defaultColumnsJson: [
        'taskCode',
        'projectCode',
        'title',
        'departmentCode',
        'priority',
        'statusCategory',
        'progressPct',
        'dueDateLocal',
      ],
      defaultSortBy: 'dueDateLocal',
      defaultSortDir: 'asc',
      defaultGroupBy: 'statusCategory',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 7,
    },
    {
      code: 'RPT-APPROVAL-SLA',
      moduleCode: 'M07',
      nameLo: 'ລາຍງານປະສິດທິພາບ ແລະ ໄລຍະເວລາອະນຸມັດ',
      nameEn: 'Approval Performance & SLA Report',
      descriptionLo: 'ສະຫຼຸບຄຳຂໍອະນຸມັດຕາມໂມດູນ, ເວລາອະນຸມັດສະເລ່ຍ ແລະ ລາຍການກາຍ SLA',
      descriptionEn:
        'Workflow requests by module, turnaround hours, pending SLA breaches, and outcomes',
      requiredPermission: 'approvals:workflow:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'instanceCode', labelLo: 'ລະຫັດຄຳຂໍ', labelEn: 'Request Code', type: 'text' },
        { id: 'moduleCode', labelLo: 'ໂມດູນ', labelEn: 'Module', type: 'text' },
        { id: 'requestType', labelLo: 'ປະເພດຄຳຂໍ', labelEn: 'Request Type', type: 'text' },
        { id: 'title', labelLo: 'ຫົວຂໍ້', labelEn: 'Title', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'requesterName', labelLo: 'ຜູ້ຍື່ນຄຳຂໍ', labelEn: 'Requester', type: 'text' },
        { id: 'submittedDateLocal', labelLo: 'ວັນຍື່ນ', labelEn: 'Submitted Date', type: 'date' },
        {
          id: 'processingHours',
          labelLo: 'ໄລຍະເວລາ (ຊມ)',
          labelEn: 'Hours Elapsed',
          type: 'number',
        },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
        { id: 'isOverdue', labelLo: 'ກາຍ SLA', labelEn: 'SLA Overdue', type: 'text' },
      ],
      defaultColumnsJson: [
        'instanceCode',
        'moduleCode',
        'requestType',
        'title',
        'departmentCode',
        'submittedDateLocal',
        'processingHours',
        'status',
      ],
      defaultSortBy: 'submittedDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'requestType',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 8,
    },
    {
      code: 'RPT-ASSET-INVENTORY',
      moduleCode: 'M08',
      nameLo: 'ລາຍງານທະບຽນຊັບສິນ ແລະ ການບຳລຸງຮັກສາ',
      nameEn: 'Asset Inventory & Maintenance Report',
      descriptionLo: 'ຂໍ້ມູນ M07 ASSET_TRANSFER ຕົວຈິງ (ລະບົບ M08 ລໍຖ້າ OQ-AST-01)',
      descriptionEn:
        'Recorded M07 ASSET_TRANSFER workflows (full M08 asset registry awaits OQ-AST-01)',
      requiredPermission: 'assets:registry:view',
      secondaryPermission: 'approvals:workflow:view',
      availableColumnsJson: [
        { id: 'referenceCode', labelLo: 'ລະຫັດຄຳຂໍ', labelEn: 'Workflow Code', type: 'text' },
        { id: 'title', labelLo: 'ລາຍລະອຽດ', labelEn: 'Title', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'submittedDateLocal', labelLo: 'ວັນທີຍື່ນ', labelEn: 'Submitted Date', type: 'date' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'referenceCode',
        'title',
        'departmentCode',
        'submittedDateLocal',
        'status',
      ],
      defaultSortBy: 'submittedDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'status',
      isImplemented: false,
      pendingOpenQuestionsJson: ['OQ-AST-01'],
      sortOrder: 9,
    },
    {
      code: 'RPT-VEHICLE-USAGE',
      moduleCode: 'M09',
      nameLo: 'ລາຍງານການນຳໃຊ້ພາຫະນະ, ການເດີນທາງ, ນ້ຳມັນ ແລະ ບຳລຸງຮັກສາ',
      nameEn: 'Vehicle Usage, Trips, Fuel & Maintenance Report',
      descriptionLo: 'ການຈອງພາຫະນະ, ໄລຍະທາງເດີນທາງ, ປະລິມານ ແລະ ຄ່ານ້ຳມັນ ແລະ ຄ່າບຳລຸງຮັກສາ (ICT)',
      descriptionEn:
        'Reconciled vehicle bookings, trip distances, fuel consumption/costs, and maintenance expenses (ICT)',
      requiredPermission: 'vehicles:fleet:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'requestCode', labelLo: 'ລະຫັດການຈອງ', labelEn: 'Booking Code', type: 'text' },
        { id: 'plateNumber', labelLo: 'ປ້າຍທະບຽນ', labelEn: 'Plate Number', type: 'text' },
        { id: 'vehicleModel', labelLo: 'ລຸ້ນລົດ', labelEn: 'Vehicle Model', type: 'text' },
        { id: 'driverName', labelLo: 'ພະນັກງານຂັບລົດ', labelEn: 'Driver', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'destination', labelLo: 'ປາຍທາງ', labelEn: 'Destination', type: 'text' },
        { id: 'departureDateLocal', labelLo: 'ວັນທີເດີນທາງ', labelEn: 'Departure Date', type: 'date' },
        { id: 'returnDateLocal', labelLo: 'ວັນທີກັບຄືນ', labelEn: 'Return Date', type: 'date' },
        { id: 'distanceKm', labelLo: 'ໄລຍະທາງ (km)', labelEn: 'Distance (km)', type: 'number' },
        { id: 'fuelLiters', labelLo: 'ນ້ຳມັນ (ລິດ)', labelEn: 'Fuel (L)', type: 'number' },
        { id: 'fuelCost', labelLo: 'ຄ່ານ້ຳມັນ (LAK)', labelEn: 'Fuel Cost', type: 'number' },
        {
          id: 'maintenanceCost',
          labelLo: 'ຄ່າບຳລຸງຮັກສາ',
          labelEn: 'Maintenance Cost',
          type: 'number',
        },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'requestCode',
        'plateNumber',
        'driverName',
        'departmentCode',
        'destination',
        'departureDateLocal',
        'distanceKm',
        'fuelLiters',
        'fuelCost',
        'status',
      ],
      defaultSortBy: 'departureDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'plateNumber',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 10,
    },
    {
      code: 'RPT-MEETING-ROOM',
      moduleCode: 'M10',
      nameLo: 'ລາຍງານການປະຊຸມ ແລະ ການໃຊ້ຫ້ອງປະຊຸມ',
      nameEn: 'Meeting & Room Utilization Report',
      descriptionLo: 'ລາຍການຈອງຫ້ອງປະຊຸມ, ຊົ່ວໂມງນຳໃຊ້, ຈຳນວນຜູ້ເຂົ້າຮ່ວມ ແລະ ສະຖານະ (ICT)',
      descriptionEn:
        'Room bookings, duration hours, expected attendees, and utilization breakdown (ICT)',
      requiredPermission: 'meetings:room:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'bookingCode', labelLo: 'ລະຫັດຈອງ', labelEn: 'Booking Code', type: 'text' },
        { id: 'occurrenceDateLocal', labelLo: 'ວັນທີປະຊຸມ', labelEn: 'Date', type: 'date' },
        { id: 'roomCode', labelLo: 'ຫ້ອງ', labelEn: 'Room Code', type: 'text' },
        { id: 'roomName', labelLo: 'ຊື່ຫ້ອງປະຊຸມ', labelEn: 'Room Name', type: 'text' },
        { id: 'title', labelLo: 'ຫົວຂໍ້ປະຊຸມ', labelEn: 'Meeting Title', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'startTimeLocal', labelLo: 'ເລີ່ມ', labelEn: 'Start (ICT)', type: 'text' },
        { id: 'endTimeLocal', labelLo: 'ສິ້ນສຸດ', labelEn: 'End (ICT)', type: 'text' },
        { id: 'durationMinutes', labelLo: 'ໄລຍະ (ນາທີ)', labelEn: 'Duration (min)', type: 'number' },
        { id: 'expectedAttendees', labelLo: 'ຜູ້ເຂົ້າຮ່ວມ', labelEn: 'Attendees', type: 'number' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'bookingCode',
        'occurrenceDateLocal',
        'roomCode',
        'title',
        'departmentCode',
        'startTimeLocal',
        'endTimeLocal',
        'durationMinutes',
        'status',
      ],
      defaultSortBy: 'occurrenceDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'roomCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 11,
    },
    {
      code: 'RPT-AUDIT-SECURITY',
      moduleCode: 'M14',
      nameLo: 'ລາຍງານກວດສອບລະບົບ ແລະ ຄວາມປອດໄພ (Authorized)',
      nameEn: 'Authorized Security & Audit Trail Report',
      descriptionLo:
        'ບັນທຶກ Audit Logs, Security Events ແລະ Export Logs (ສະເພາະຜູ້ມີສິດ security:audit:audit)',
      descriptionEn:
        'Immutable audit, security, and export logs strictly gated by security:audit:audit',
      requiredPermission: 'security:audit:audit',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'occurredAtLocal', labelLo: 'ເວລາ (ICT)', labelEn: 'Timestamp (ICT)', type: 'text' },
        { id: 'source', labelLo: 'ແຫຼ່ງບັນທຶກ', labelEn: 'Log Source', type: 'text' },
        {
          id: 'eventOrAction',
          labelLo: 'ເຫດການ / ການກະທຳ',
          labelEn: 'Event / Action',
          type: 'text',
        },
        { id: 'moduleCode', labelLo: 'ໂມດູນ', labelEn: 'Module', type: 'text' },
        { id: 'actorUsername', labelLo: 'ຜູ້ໃຊ້', labelEn: 'Actor', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'severity', labelLo: 'ລະດັບຄວາມຮຸນແຮງ', labelEn: 'Severity', type: 'status' },
        { id: 'ipAddress', labelLo: 'IP', labelEn: 'IP Address', type: 'text' },
        { id: 'correlationId', labelLo: 'Correlation ID', labelEn: 'Correlation ID', type: 'text' },
      ],
      defaultColumnsJson: [
        'occurredAtLocal',
        'source',
        'eventOrAction',
        'moduleCode',
        'actorUsername',
        'departmentCode',
        'severity',
        'correlationId',
      ],
      defaultSortBy: 'occurredAtLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'source',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 12,
    },
    {
      code: 'RPT-LEAVE-BALANCE',
      moduleCode: 'M04',
      nameLo: 'ລາຍງານຍອດສິດລາພັກປະຈຳປີ ແລະ ຍອດຄົງເຫຼືອ',
      nameEn: 'Leave Entitlements & Balances Report',
      descriptionLo: 'ສິດລາພັກ, ຍອດຍົກມາ, ວັນລາທີ່ລໍຖ້າ, ໃຊ້ແລ້ວ, ໝົດອາຍຸ ແລະ ຄົງເຫຼືອ',
      descriptionEn:
        'Employee annual leave entitlements, carryover, pending reservations, used, expired, and available days',
      requiredPermission: 'leave:request:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'employeeCode', labelLo: 'ລະຫັດພະນັກງານ', labelEn: 'Emp Code', type: 'text' },
        { id: 'employeeName', labelLo: 'ພະນັກງານ', labelEn: 'Employee', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'leaveTypeCode', labelLo: 'ປະເພດ', labelEn: 'Leave Type', type: 'text' },
        { id: 'year', labelLo: 'ປີ', labelEn: 'Year', type: 'number' },
        { id: 'entitledDays', labelLo: 'ສິດປະຈຳປີ', labelEn: 'Entitled', type: 'number' },
        { id: 'carriedOverDays', labelLo: 'ຍອດຍົກມາ', labelEn: 'Carryover', type: 'number' },
        { id: 'pendingDays', labelLo: 'ລໍຖ້າ', labelEn: 'Reserved', type: 'number' },
        { id: 'usedDays', labelLo: 'ໃຊ້ແລ້ວ', labelEn: 'Used', type: 'number' },
        { id: 'expiredDays', labelLo: 'ໝົດອາຍຸ', labelEn: 'Expired', type: 'number' },
        { id: 'availableDays', labelLo: 'ຄົງເຫຼືອ', labelEn: 'Available', type: 'number' },
      ],
      defaultColumnsJson: [
        'employeeCode',
        'employeeName',
        'departmentCode',
        'leaveTypeCode',
        'year',
        'entitledDays',
        'carriedOverDays',
        'usedDays',
        'availableDays',
      ],
      defaultSortBy: 'employeeCode',
      defaultSortDir: 'asc',
      defaultGroupBy: 'departmentCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 13,
    },
    {
      code: 'RPT-LEAVE-PENDING',
      moduleCode: 'M04',
      nameLo: 'ລາຍງານຄຳຂໍລາພັກທີ່ລໍຖ້າອະນຸມັດ',
      nameEn: 'Pending Leave Approvals Report',
      descriptionLo: 'ລາຍການຄຳຂໍລາພັກ ແລະ ຄຳຂໍຍົກເລີກທີ່ຢູ່ໃນຄິວລໍຖ້າອະນຸມັດ',
      descriptionEn: 'Active pending leave requests awaiting departmental or HR sign-off',
      requiredPermission: 'leave:request:view',
      secondaryPermission: null,
      availableColumnsJson: [
        { id: 'requestCode', labelLo: 'ລະຫັດຄຳຂໍ', labelEn: 'Request Code', type: 'text' },
        { id: 'employeeName', labelLo: 'ພະນັກງານ', labelEn: 'Employee', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'leaveTypeName', labelLo: 'ປະເພດ', labelEn: 'Leave Type', type: 'text' },
        { id: 'startDateLocal', labelLo: 'ວັນເລີ່ມ', labelEn: 'Start Date', type: 'date' },
        { id: 'totalDays', labelLo: 'ຈຳນວນວັນ', labelEn: 'Days', type: 'number' },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'requestCode',
        'employeeName',
        'departmentCode',
        'leaveTypeName',
        'startDateLocal',
        'totalDays',
        'status',
      ],
      defaultSortBy: 'startDateLocal',
      defaultSortDir: 'asc',
      defaultGroupBy: 'departmentCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 14,
    },
    {
      code: 'RPT-OVERTIME-SUMMARY',
      moduleCode: 'M03',
      nameLo: 'ລາຍງານສະຫຼຸບໂອທີ / ວຽກລ່ວງເວລາ (OT)',
      nameEn: 'Overtime Requests & Verified Hours Summary',
      descriptionLo: 'ຄຳຂໍ OT, ຊົ່ວໂມງທີ່ຂໍ, ຊົ່ວໂມງສະແກນຈິງ ແລະ ຊົ່ວໂມງອະນຸມັດ (ບໍ່ກຳນົດອັດຕາຄູນ)',
      descriptionEn:
        'Overtime requests, requested vs punch-verified vs approved minutes (pay multipliers pending LHSE Payroll policy)',
      requiredPermission: 'overtime:request:view',
      secondaryPermission: 'attendance:record:view',
      availableColumnsJson: [
        { id: 'requestCode', labelLo: 'ລະຫັດ OT', labelEn: 'OT Code', type: 'text' },
        { id: 'employeeName', labelLo: 'ພະນັກງານ', labelEn: 'Employee', type: 'text' },
        { id: 'departmentCode', labelLo: 'ພະແນກ', labelEn: 'Department', type: 'text' },
        { id: 'overtimeDateLocal', labelLo: 'ວັນທີ', labelEn: 'OT Date', type: 'date' },
        { id: 'category', labelLo: 'ປະເພດ', labelEn: 'Category', type: 'text' },
        { id: 'requestedMinutes', labelLo: 'ນາທີທີ່ຂໍ', labelEn: 'Requested (m)', type: 'number' },
        {
          id: 'actualVerifiedMinutes',
          labelLo: 'ນາທີສະແກນຈິງ',
          labelEn: 'Verified (m)',
          type: 'number',
        },
        {
          id: 'approvedPayableMinutes',
          labelLo: 'ນາທີອະນຸມັດ',
          labelEn: 'Approved (m)',
          type: 'number',
        },
        { id: 'status', labelLo: 'ສະຖານະ', labelEn: 'Status', type: 'status' },
      ],
      defaultColumnsJson: [
        'requestCode',
        'employeeName',
        'departmentCode',
        'overtimeDateLocal',
        'category',
        'requestedMinutes',
        'actualVerifiedMinutes',
        'approvedPayableMinutes',
        'status',
      ],
      defaultSortBy: 'overtimeDateLocal',
      defaultSortDir: 'desc',
      defaultGroupBy: 'departmentCode',
      isImplemented: true,
      pendingOpenQuestionsJson: [],
      sortOrder: 15,
    },
  ];

  for (const tpl of defaultReportTemplates) {
    await client.reportTemplate.upsert({
      where: { code: tpl.code },
      update: {
        moduleCode: tpl.moduleCode,
        nameLo: tpl.nameLo,
        nameEn: tpl.nameEn,
        descriptionLo: tpl.descriptionLo,
        descriptionEn: tpl.descriptionEn,
        requiredPermission: tpl.requiredPermission,
        secondaryPermission: tpl.secondaryPermission,
        availableColumnsJson: tpl.availableColumnsJson,
        defaultColumnsJson: tpl.defaultColumnsJson,
        defaultSortBy: tpl.defaultSortBy,
        defaultSortDir: tpl.defaultSortDir,
        defaultGroupBy: tpl.defaultGroupBy,
        isImplemented: tpl.isImplemented,
        pendingOpenQuestionsJson: tpl.pendingOpenQuestionsJson,
        sortOrder: tpl.sortOrder,
        isActive: true,
      },
      create: {
        ...tpl,
        isActive: true,
      },
    });
  }

  await client.backupPolicy.upsert({
    where: { policyCode: 'BKP-DAILY-0200' },
    update: {
      nameLo: 'ນະໂຍບາຍສຳຮອງຖານຂໍ້ມູນເຂົ້າລະຫັດປະຈຳວັນ (02:00 ICT)',
      nameEn: 'Daily Encrypted PostgreSQL & Evidence Backup (02:00 ICT)',
      cronExpression: '0 2 * * *',
      retentionDays: 30,
      encryptionAlg: 'AES-256-GCM',
      isEnabled: true,
      targetDir: './.local-storage/backups',
    },
    create: {
      policyCode: 'BKP-DAILY-0200',
      nameLo: 'ນະໂຍບາຍສຳຮອງຖານຂໍ້ມູນເຂົ້າລະຫັດປະຈຳວັນ (02:00 ICT)',
      nameEn: 'Daily Encrypted PostgreSQL & Evidence Backup (02:00 ICT)',
      cronExpression: '0 2 * * *',
      retentionDays: 30,
      encryptionAlg: 'AES-256-GCM',
      isEnabled: true,
      targetDir: './.local-storage/backups',
    },
  });

  // Phase 13: Seed baseline fleet vehicles idempotently if none exist yet
  const existingVehicleCount = await client.vehicle.count({ where: { deletedAt: null } });
  if (existingVehicleCount === 0) {
    const adminDeptId = deptMap.get('DEPT_01') ?? null;
    await client.vehicle.createMany({
      data: [
        {
          vehicleCode: 'VEH-001',
          plateNumber: 'ກກ 1001',
          make: 'Toyota',
          model: 'Hilux Revo',
          year: 2024,
          colorLo: 'ສີຂາວ',
          colorEn: 'White',
          vehicleType: 'PICKUP',
          fuelType: 'DIESEL',
          capacitySeats: 5,
          departmentId: adminDeptId,
          odometerKm: 24500,
          registrationExpiryDate: new Date('2027-06-30T00:00:00.000Z'),
          insuranceExpiryDate: new Date('2027-03-31T00:00:00.000Z'),
          inspectionExpiryDate: new Date('2027-05-31T00:00:00.000Z'),
          nextMaintenanceDate: new Date('2027-01-15T00:00:00.000Z'),
          nextMaintenanceKm: 30000,
          status: 'AVAILABLE',
          gpsTrackingEnabled: false,
          notes: 'LHSE field operations pickup (configurable)',
        },
        {
          vehicleCode: 'VEH-002',
          plateNumber: 'ກກ 2002',
          make: 'Toyota',
          model: 'Fortuner',
          year: 2025,
          colorLo: 'ສີເງິນ',
          colorEn: 'Silver',
          vehicleType: 'SUV',
          fuelType: 'DIESEL',
          capacitySeats: 7,
          departmentId: adminDeptId,
          odometerKm: 12800,
          registrationExpiryDate: new Date('2027-08-31T00:00:00.000Z'),
          insuranceExpiryDate: new Date('2027-07-31T00:00:00.000Z'),
          inspectionExpiryDate: new Date('2027-08-31T00:00:00.000Z'),
          nextMaintenanceDate: new Date('2027-02-15T00:00:00.000Z'),
          nextMaintenanceKm: 20000,
          status: 'AVAILABLE',
          gpsTrackingEnabled: false,
          notes: 'LHSE official business & executive travel SUV (configurable)',
        },
        {
          vehicleCode: 'VEH-003',
          plateNumber: 'ກກ 3003',
          make: 'Hyundai',
          model: 'Staria Van',
          year: 2024,
          colorLo: 'ສີດຳ',
          colorEn: 'Black',
          vehicleType: 'VAN',
          fuelType: 'DIESEL',
          capacitySeats: 11,
          departmentId: adminDeptId,
          odometerKm: 18400,
          registrationExpiryDate: new Date('2027-09-30T00:00:00.000Z'),
          insuranceExpiryDate: new Date('2027-04-30T00:00:00.000Z'),
          inspectionExpiryDate: new Date('2027-06-30T00:00:00.000Z'),
          nextMaintenanceDate: new Date('2027-01-30T00:00:00.000Z'),
          nextMaintenanceKm: 25000,
          status: 'AVAILABLE',
          gpsTrackingEnabled: false,
          notes: 'LHSE group & mission shuttle van (configurable)',
        },
      ],
    });
  }

  if (!isProdOrStagingSeed) {
    const existingDriverCount = await client.driver.count({ where: { deletedAt: null } });
    if (existingDriverCount === 0) {
      const empDriver = await client.employee.findUnique({
        where: { employeeCode: 'DEV-EMP-006' },
      });
      if (empDriver) {
        await client.driver.create({
          data: {
            driverCode: 'DRV-001',
            employeeId: empDriver.id,
            licenseNumber: 'LA-DEV-0001',
            licenseCategory: 'B/C',
            licenseExpiryDate: new Date('2028-12-31T00:00:00.000Z'),
            isAvailable: true,
            notes: 'Development fleet driver profile',
          },
        });
      }
    }
  }

  // Phase B: Configurable Leave Types & Default Global Policies (idempotent)
  const leaveTypeSeeds: Array<{
    code: string;
    nameLo: string;
    nameEn: string;
    descriptionLo: string;
    descriptionEn: string;
    isPaid: boolean;
    allowHalfDay: boolean;
    isDeductible: boolean;
    requiresAttachment: boolean;
    attachmentRequiredAfterDays: number | null;
    defaultAnnualQuotaDays: number;
    maxCarryoverDays: number;
    accrualMode: LeaveAccrualMode;
    minAdvanceDays: number;
    sortOrder: number;
  }> = [
    {
      code: 'ANNUAL',
      nameLo: 'ລາພັກປະຈຳປີ (ຕັ້ງຄ່າໄດ້)',
      nameEn: 'Annual Leave (Configurable)',
      descriptionLo: 'ວັນພັກຜ່ອນປະຈຳປີຕາມນະໂຍບາຍອົງກອນ LHSE',
      descriptionEn: 'Annual paid rest leave configurable under LHSE HR policy',
      isPaid: true,
      allowHalfDay: true,
      isDeductible: true,
      requiresAttachment: false,
      attachmentRequiredAfterDays: null,
      defaultAnnualQuotaDays: 15,
      maxCarryoverDays: 5,
      accrualMode: LeaveAccrualMode.UPFRONT_ANNUAL,
      minAdvanceDays: 1,
      sortOrder: 1,
    },
    {
      code: 'SICK',
      nameLo: 'ລາປ່ວຍ / ປິ່ນປົວສຸຂະພາບ',
      nameEn: 'Sick Leave',
      descriptionLo: 'ລາພັກເມື່ອເຈັບປ່ວຍ (ຕ້ອງມີໃບຢັ້ງຢືນແພດຫາກລາ >= 3 ວັນ)',
      descriptionEn: 'Medical/sick leave (medical certificate required for >= 3 days)',
      isPaid: true,
      allowHalfDay: true,
      isDeductible: true,
      requiresAttachment: false,
      attachmentRequiredAfterDays: 3,
      defaultAnnualQuotaDays: 30,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UPFRONT_ANNUAL,
      minAdvanceDays: 0,
      sortOrder: 2,
    },
    {
      code: 'PERSONAL',
      nameLo: 'ລາກິດສ່ວນຕົວ',
      nameEn: 'Personal / Compassionate Leave',
      descriptionLo: 'ລາກິດຈຳເປັນສ່ວນຕົວ ຫຼື ຄອບຄົວ',
      descriptionEn: 'Personal urgency or family matter leave',
      isPaid: true,
      allowHalfDay: true,
      isDeductible: true,
      requiresAttachment: false,
      attachmentRequiredAfterDays: null,
      defaultAnnualQuotaDays: 5,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UPFRONT_ANNUAL,
      minAdvanceDays: 0,
      sortOrder: 3,
    },
    {
      code: 'MATERNITY',
      nameLo: 'ລາຄອດລູກ',
      nameEn: 'Maternity Leave',
      descriptionLo: 'ການລາພັກຄອດລູກຕາມກົດໝາຍແຮງງານ ສປປ ລາວ',
      descriptionEn: 'Statutory maternity leave configurable per Lao Labor Law & LHSE policy',
      isPaid: true,
      allowHalfDay: false,
      isDeductible: true,
      requiresAttachment: true,
      attachmentRequiredAfterDays: 1,
      defaultAnnualQuotaDays: 105,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UPFRONT_ANNUAL,
      minAdvanceDays: 0,
      sortOrder: 4,
    },
    {
      code: 'PATERNITY',
      nameLo: 'ລາດູແລຄອບຄົວ (ຄອດລູກ)',
      nameEn: 'Paternity / Family Support Leave',
      descriptionLo: 'ລາພັກຊ່ວຍເຫຼືອຄອບຄົວໃນໄລຍະຄອດລູກ',
      descriptionEn: 'Paternity support leave for new parents',
      isPaid: true,
      allowHalfDay: false,
      isDeductible: true,
      requiresAttachment: false,
      attachmentRequiredAfterDays: null,
      defaultAnnualQuotaDays: 15,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UPFRONT_ANNUAL,
      minAdvanceDays: 0,
      sortOrder: 5,
    },
    {
      code: 'OFFICIAL_MISSION',
      nameLo: 'ໄປວຽກທາງການນອກສະຖານທີ່',
      nameEn: 'Official Mission / Business Trip',
      descriptionLo: 'ການເດີນທາງປະຕິບັດໜ້າທີ່ທາງການນອກຫ້ອງການ',
      descriptionEn: 'Authorized official off-site duty / business travel',
      isPaid: true,
      allowHalfDay: true,
      isDeductible: false,
      requiresAttachment: false,
      attachmentRequiredAfterDays: null,
      defaultAnnualQuotaDays: 0,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UNLIMITED,
      minAdvanceDays: 0,
      sortOrder: 6,
    },
    {
      code: 'UNPAID',
      nameLo: 'ລາພັກໂດຍບໍ່ໄດ້ຮັບຄ່າແຮງງານ',
      nameEn: 'Unpaid Leave',
      descriptionLo: 'ການລາພັກພິເສດໂດຍບໍ່ໄດ້ຮັບເງິນເດືອນ',
      descriptionEn: 'Authorized unpaid leave subject to management approval',
      isPaid: false,
      allowHalfDay: true,
      isDeductible: false,
      requiresAttachment: false,
      attachmentRequiredAfterDays: null,
      defaultAnnualQuotaDays: 0,
      maxCarryoverDays: 0,
      accrualMode: LeaveAccrualMode.UNLIMITED,
      minAdvanceDays: 1,
      sortOrder: 7,
    },
  ];

  const leaveSeedYear = 2026;
  await client.holidayCalendar.upsert({
    where: { code: `CAL-LA-${leaveSeedYear}` },
    update: {
      year: leaveSeedYear,
      nameLo: `ປະຕິທິນວັນພັກທາງການ LHSE ${leaveSeedYear} (ຕັ້ງຄ່າໄດ້)`,
      nameEn: `LHSE Official Holiday Calendar ${leaveSeedYear} (Configurable)`,
      timezone: 'Asia/Vientiane',
      isDefault: true,
      isActive: true,
    },
    create: {
      code: `CAL-LA-${leaveSeedYear}`,
      year: leaveSeedYear,
      nameLo: `ປະຕິທິນວັນພັກທາງການ LHSE ${leaveSeedYear} (ຕັ້ງຄ່າໄດ້)`,
      nameEn: `LHSE Official Holiday Calendar ${leaveSeedYear} (Configurable)`,
      timezone: 'Asia/Vientiane',
      isDefault: true,
      isActive: true,
    },
  });

  // Note per B3: Do not invent statutory quotas or pre-approve official LHSE policies in production.
  // Default quotas are 0 and unapproved placeholder policies remain inactive (isApprovedPolicy=false, isActive=false)
  // until HR Administration configures and approves official LHSE leave policies.
  const devQuotaSuggestions = new Map<string, { quota: number; carryover: number }>([
    ['ANNUAL', { quota: 15, carryover: 5 }],
    ['SICK', { quota: 30, carryover: 0 }],
    ['PERSONAL', { quota: 5, carryover: 0 }],
    ['MATERNITY', { quota: 105, carryover: 0 }],
    ['PATERNITY', { quota: 15, carryover: 0 }],
    ['OFFICIAL_MISSION', { quota: 0, carryover: 0 }],
    ['UNPAID', { quota: 0, carryover: 0 }],
  ]);

  const leaveTypeMap = new Map<string, string>();
  for (const lt of leaveTypeSeeds) {
    const savedLt = await client.leaveType.upsert({
      where: { code: lt.code },
      update: {
        nameLo: lt.nameLo,
        nameEn: lt.nameEn,
        descriptionLo: lt.descriptionLo,
        descriptionEn: lt.descriptionEn,
        isPaid: lt.isPaid,
        allowHalfDay: lt.allowHalfDay,
        isDeductible: lt.isDeductible,
        requiresAttachment: lt.requiresAttachment,
        attachmentRequiredAfterDays: lt.attachmentRequiredAfterDays,
        defaultAnnualQuotaDays: 0,
        maxCarryoverDays: 0,
        accrualMode: lt.accrualMode,
        minAdvanceDays: lt.minAdvanceDays,
        sortOrder: lt.sortOrder,
        isPlaceholder: true,
        isActive: true,
      },
      create: {
        ...lt,
        defaultAnnualQuotaDays: 0,
        maxCarryoverDays: 0,
        isPlaceholder: true,
        isActive: true,
      },
    });
    leaveTypeMap.set(savedLt.code, savedLt.id);

    const policyCode = `POL-${lt.code}-GLOBAL-${leaveSeedYear}`;
    await client.leavePolicy.upsert({
      where: { code: policyCode },
      update: {
        leaveTypeId: savedLt.id,
        departmentId: null,
        nameLo: `${lt.nameLo} — ຮ່າງນະໂຍບາຍ ${leaveSeedYear} (ລໍຖ້າ HR ອະນຸມັດ)`,
        nameEn: `${lt.nameEn} — Draft Policy ${leaveSeedYear} (Inactive Pending HR Approval)`,
        annualQuotaDays: 0,
        accrualMode: lt.accrualMode,
        maxCarryoverDays: 0,
        minTenureMonths: 0,
        requiresAttachmentAfterDays: lt.attachmentRequiredAfterDays,
        effectiveFromYear: leaveSeedYear,
        carryoverExpiryMonth: 3,
        carryoverExpiryDay: 31,
        entitlementExpiresOn: `${leaveSeedYear + 1}-03-31`,
        isPlaceholder: true,
        isApprovedPolicy: false,
        isActive: false,
      },
      create: {
        code: policyCode,
        leaveTypeId: savedLt.id,
        departmentId: null,
        nameLo: `${lt.nameLo} — ຮ່າງນະໂຍບາຍ ${leaveSeedYear} (ລໍຖ້າ HR ອະນຸມັດ)`,
        nameEn: `${lt.nameEn} — Draft Policy ${leaveSeedYear} (Inactive Pending HR Approval)`,
        annualQuotaDays: 0,
        accrualMode: lt.accrualMode,
        maxCarryoverDays: 0,
        minTenureMonths: 0,
        requiresAttachmentAfterDays: lt.attachmentRequiredAfterDays,
        effectiveFromYear: leaveSeedYear,
        carryoverExpiryMonth: 3,
        carryoverExpiryDay: 31,
        entitlementExpiresOn: `${leaveSeedYear + 1}-03-31`,
        isPlaceholder: true,
        isApprovedPolicy: false,
        isActive: false,
      },
    });
  }

  if (!isProdOrStagingSeed) {
    const devEmployees = await client.employee.findMany({
      where: { employeeCode: { startsWith: 'DEV-EMP-' }, deletedAt: null },
      select: { id: true, departmentId: true },
    });
    const deductibleTypes = leaveTypeSeeds.filter((t) => t.isDeductible);
    for (const devYear of [leaveSeedYear, leaveSeedYear + 1]) {
      for (const emp of devEmployees) {
        for (const lt of deductibleTypes) {
          const leaveTypeId = leaveTypeMap.get(lt.code);
          if (!leaveTypeId) continue;
          const suggestion = devQuotaSuggestions.get(lt.code) ?? { quota: 0, carryover: 0 };
          const carryAmt = lt.code === 'ANNUAL' ? 2 : 0;
          await client.leaveEntitlement.upsert({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId,
                year: devYear,
              },
            },
            update: {},
            create: {
              employeeId: emp.id,
              leaveTypeId,
              year: devYear,
              entitledDays: suggestion.quota,
              carriedOverDays: carryAmt,
              expiredDays: 0,
              validFromLocal: `${devYear}-01-01`,
              expiresAtLocal: `${devYear + 1}-03-31`,
              status: 'ACTIVE',
              note: 'Synthetic non-production dev test entitlement',
            },
          });

          const existingBalance = await client.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId,
                year: devYear,
              },
            },
          });
          if (!existingBalance) {
            const createdBalance = await client.leaveBalance.create({
              data: {
                employeeId: emp.id,
                leaveTypeId,
                year: devYear,
                entitledDays: suggestion.quota,
                carriedOverDays: carryAmt,
                accruedDays: 0,
                adjustedDays: 0,
                expiredDays: 0,
                pendingDays: 0,
                usedDays: 0,
                expiresAtLocal: `${devYear}-12-31`,
                carryoverExpiresAtLocal: `${devYear + 1}-03-31`,
              },
            });
            await client.leaveBalanceLedger.create({
              data: {
                leaveBalanceId: createdBalance.id,
                txType: 'GRANT',
                deltaDays: suggestion.quota + carryAmt,
                balanceAfterDays: suggestion.quota + carryAmt,
                reason: `Synthetic non-production ${devYear} dev test entitlement (${lt.code})`,
              },
            });
          }
        }
      }
    }

    const adminCreator = await client.user.findFirst({
      where: { deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (adminCreator) {
      const kpiCycle = await client.kpiCycle.upsert({
        where: { cycleCode: 'KPI-2026-H2' },
        update: {
          year: leaveSeedYear,
          nameLo: 'ຮອບປະເມີນຜົນງານປະຈຳປີ 2026 (ໄລຍະ II)',
          nameEn: '2026 Performance & KPI Review Cycle (H2)',
          startDateLocal: '2026-07-01',
          endDateLocal: '2026-12-31',
          status: KpiCycleStatus.OPEN,
        },
        create: {
          cycleCode: 'KPI-2026-H2',
          year: leaveSeedYear,
          nameLo: 'ຮອບປະເມີນຜົນງານປະຈຳປີ 2026 (ໄລຍະ II)',
          nameEn: '2026 Performance & KPI Review Cycle (H2)',
          startDateLocal: '2026-07-01',
          endDateLocal: '2026-12-31',
          status: KpiCycleStatus.OPEN,
          departmentId: null,
          createdByUserId: adminCreator.id,
        },
      });
      const kpiTemplates = [
        {
          code: 'KPI-TPL-DELIVERY',
          titleLo: 'ຜົນສຳເລັດວຽກງານຕາມແຜນ ແລະ SLA',
          titleEn: 'Core Operational Deliverables & SLA Compliance',
          category: KpiMetricCategory.OPERATIONAL,
          weightPct: 40,
          targetValue: 95,
          unitLabel: '%',
        },
        {
          code: 'KPI-TPL-ATTENDANCE',
          titleLo: 'ລະບຽບວິໄນ, ການມາປະຕິບັດໜ້າທີ່ ແລະ ເວລາເຂົ້າ-ອອກວຽກ',
          titleEn: 'Attendance Punctuality & Workplace Discipline',
          category: KpiMetricCategory.ATTENDANCE_QUALITY,
          weightPct: 20,
          targetValue: 98,
          unitLabel: '%',
        },
        {
          code: 'KPI-TPL-COMPLIANCE',
          titleLo: 'ການປະຕິບັດຕາມຂັ້ນຕອນ, ກົດລະບຽບ ແລະ ເອກະສານ',
          titleEn: 'SOP, Document Compliance & Governance',
          category: KpiMetricCategory.COMPLIANCE,
          weightPct: 20,
          targetValue: 100,
          unitLabel: '%',
        },
        {
          code: 'KPI-TPL-DEVELOPMENT',
          titleLo: 'ການພັດທະນາຄວາມສາມາດ ແລະ ນະວັດຕະກຳພາຍໃນໜ່ວຍງານ',
          titleEn: 'Continuous Improvement & Team Collaboration',
          category: KpiMetricCategory.DEVELOPMENT,
          weightPct: 20,
          targetValue: 90,
          unitLabel: '%',
        },
      ];
      for (const tpl of kpiTemplates) {
        await client.kpiMetricTemplate.upsert({
          where: {
            cycleId_code: {
              cycleId: kpiCycle.id,
              code: tpl.code,
            },
          },
          update: {
            titleLo: tpl.titleLo,
            titleEn: tpl.titleEn,
            category: tpl.category,
            weightPct: tpl.weightPct,
            targetValue: tpl.targetValue,
            unitLabel: tpl.unitLabel,
            isActive: true,
          },
          create: {
            cycleId: kpiCycle.id,
            code: tpl.code,
            titleLo: tpl.titleLo,
            titleEn: tpl.titleEn,
            category: tpl.category,
            weightPct: tpl.weightPct,
            targetValue: tpl.targetValue,
            unitLabel: tpl.unitLabel,
            isActive: true,
          },
        });
      }
    }
  }

  return {
    organizationCode: organization.code,
    departmentsCount: await client.department.count(),
    rolesCount: await client.role.count(),
    permissionsCount: await client.permission.count(),
    devUsersSeeded,
  };
}

if (require.main === module) {
  runCoreSeed()
    .then((res) => {
      console.warn('[seed] Core seed completed:', JSON.stringify(res));
    })
    .catch((err) => {
      console.error('[seed] Failed:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

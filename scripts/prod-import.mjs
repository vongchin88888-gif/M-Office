#!/usr/bin/env node
/**
 * Phase 20: Authorized Production Data Import CLI (Dry-Run First, Zero Demo/Test Tolerance)
 *
 * Imports authorized LHSE master records from CSV or JSON files in `--source-dir`:
 *   1. departments.(csv|json)
 *   2. positions.(csv|json)
 *   3. employees.(csv|json)
 *   4. device-mappings.(csv|json)
 *   5. work-schedules.(csv|json)
 *   6. leave-policies.(csv|json)   (staged into system_configs until Phase 08 OQ-LV-01..04 resolved)
 *   7. approval-matrix.(csv|json)
 *
 * Usage:
 *   pnpm ops:import -- --source-dir /opt/moffice/prod-data
 *   pnpm ops:import -- --source-dir /opt/moffice/prod-data --apply --approval-ref LHSE-HR-2026-001
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import {
  ApprovalRequestType,
  ContractStatus,
  ContractType,
  EmploymentStatus,
  Gender,
  PrismaClient,
  WorkflowApproverType,
  WorkflowStepExecutionMode,
} from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const DEMO_STRING_PATTERNS = [
  /^DEMO[-_]/i,
  /^DEV[-_]/i,
  /^TEST[-_]/i,
  /\bDEMO-EMP-/i,
  /\bDEV-EMP-/i,
  /\.demo\.invalid\b/i,
  /\.local\.invalid\b/i,
  /@demo\.invalid$/i,
  /^dev\.(employee|manager|hr|admin|it|auditor)$/i,
  /demo record/i,
];

const DEMO_NAME_PATTERNS = [/placeholder/i, /\btest employee\b/i, /ທົດລອງ/, /ຕົວຢ່າງ/];

const VALID_EMPLOYMENT_STATUSES = new Set(Object.values(EmploymentStatus));
const VALID_GENDERS = new Set(Object.values(Gender));
const VALID_CONTRACT_TYPES = new Set(Object.values(ContractType));
const VALID_REQUEST_TYPES = new Set(Object.values(ApprovalRequestType));
const VALID_EXECUTION_MODES = new Set(Object.values(WorkflowStepExecutionMode));
const VALID_APPROVER_TYPES = new Set(Object.values(WorkflowApproverType));

function parseBool(value, defaultValue = true) {
  if (value === undefined || value === null || String(value).trim() === '') return defaultValue;
  const s = String(value).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  throw new Error(`Invalid boolean value: ${value}`);
}

function parseOptionalInt(value, fallback = null) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid integer value: ${value}`);
  }
  return parsed;
}

function parseDateIso(value, fieldName, rowIndex, sourceName) {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error(`${sourceName} row ${rowIndex}: ${fieldName} must be YYYY-MM-DD (got "${s}")`);
  }
  const dt = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) {
    throw new Error(`${sourceName} row ${rowIndex}: invalid calendar date "${s}"`);
  }
  return dt;
}

function maskNationalId(raw) {
  const clean = String(raw).trim();
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

function encryptAesGcm(plaintext, masterSecret) {
  const key = crypto.createHash('sha256').update(masterSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function parseCsvRows(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  const records = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = cells[c] ?? '';
    }
    records.push(obj);
  }
  return records;
}

function readDatasetFile(sourceDir, baseName) {
  const jsonPath = path.join(sourceDir, `${baseName}.json`);
  const csvPath = path.join(sourceDir, `${baseName}.csv`);

  if (fs.existsSync(jsonPath)) {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (!Array.isArray(parsed)) {
      throw new Error(`${baseName}.json must contain a JSON array`);
    }
    return { format: 'json', filePath: jsonPath, rows: parsed };
  }
  if (fs.existsSync(csvPath)) {
    const raw = fs.readFileSync(csvPath, 'utf8');
    return { format: 'csv', filePath: csvPath, rows: parseCsvRows(raw) };
  }
  return null;
}

export function assertNoDemoData(rows, sourceName) {
  rows.forEach((row, idx) => {
    const rowNo = idx + 1;
    if (parseBool(row.isDemoRecord, false)) {
      throw new Error(`PROD_IMPORT_REJECT_DEMO: ${sourceName} row ${rowNo} has isDemoRecord=true`);
    }
    if (parseBool(row.isPlaceholder, false)) {
      throw new Error(`PROD_IMPORT_REJECT_DEMO: ${sourceName} row ${rowNo} has isPlaceholder=true`);
    }
    if (parseBool(row.isDevOnly, false)) {
      throw new Error(`PROD_IMPORT_REJECT_DEMO: ${sourceName} row ${rowNo} has isDevOnly=true`);
    }

    for (const [key, rawVal] of Object.entries(row)) {
      if (rawVal === undefined || rawVal === null) continue;
      const val = String(rawVal).trim();
      if (!val) continue;

      for (const re of DEMO_STRING_PATTERNS) {
        if (re.test(val)) {
          throw new Error(
            `PROD_IMPORT_REJECT_DEMO: ${sourceName} row ${rowNo} field "${key}" matched forbidden pattern (${val})`,
          );
        }
      }

      if (
        [
          'nameLo',
          'nameEn',
          'fullNameLo',
          'fullNameEn',
          'titleLo',
          'titleEn',
          'locationLabel',
        ].includes(key)
      ) {
        for (const re of DEMO_NAME_PATTERNS) {
          if (re.test(val)) {
            throw new Error(
              `PROD_IMPORT_REJECT_DEMO: ${sourceName} row ${rowNo} field "${key}" contains disallowed demo/placeholder text`,
            );
          }
        }
      }
    }
  });
}

export function validateManagerHierarchy(employees) {
  const managerByCode = new Map();
  for (const row of employees) {
    const code = String(row.employeeCode ?? '').trim();
    const mgr = String(row.managerCode ?? '').trim();
    if (code) managerByCode.set(code, mgr || null);
  }

  for (const [code, initialMgr] of managerByCode.entries()) {
    if (!initialMgr) continue;
    if (initialMgr === code) {
      throw new Error(`PROD_IMPORT_MANAGER_CYCLE: Employee ${code} cannot be their own manager`);
    }
    const visited = new Set([code]);
    let cursor = initialMgr;
    while (cursor) {
      if (visited.has(cursor)) {
        throw new Error(`PROD_IMPORT_MANAGER_CYCLE: Circular reporting line detected at ${cursor}`);
      }
      visited.add(cursor);
      cursor = managerByCode.get(cursor) ?? null;
    }
  }
}

export function validateProductionImportBundle({ sourceDir }) {
  if (process.env.DEMO_MODE === 'true' || process.env.SEED_DEMO_DATA === 'true') {
    throw new Error(
      'PROD_IMPORT_REJECT_ENV: Production import is blocked while DEMO_MODE=true or SEED_DEMO_DATA=true',
    );
  }

  const absDir = path.resolve(sourceDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Source directory does not exist: ${absDir}`);
  }

  const datasets = {
    departments: readDatasetFile(absDir, 'departments'),
    positions: readDatasetFile(absDir, 'positions'),
    employees: readDatasetFile(absDir, 'employees'),
    deviceMappings: readDatasetFile(absDir, 'device-mappings'),
    workSchedules: readDatasetFile(absDir, 'work-schedules'),
    leavePolicies: readDatasetFile(absDir, 'leave-policies'),
    approvalMatrix: readDatasetFile(absDir, 'approval-matrix'),
  };

  const loadedCount = Object.values(datasets).filter(Boolean).length;
  if (loadedCount === 0) {
    throw new Error(`No supported production import files found in ${absDir}`);
  }

  const deptCodes = new Set();
  const normalizedDepartments = [];
  if (datasets.departments) {
    assertNoDemoData(datasets.departments.rows, 'departments');
    datasets.departments.rows.forEach((r, i) => {
      const code = String(r.code ?? '').trim();
      const nameLo = String(r.nameLo ?? '').trim();
      const nameEn = String(r.nameEn ?? '').trim();
      if (!code || !nameLo || !nameEn) {
        throw new Error(`departments row ${i + 1}: code, nameLo, and nameEn are required`);
      }
      if (deptCodes.has(code)) {
        throw new Error(`departments row ${i + 1}: duplicate department code "${code}"`);
      }
      deptCodes.add(code);
      normalizedDepartments.push({
        code,
        nameLo,
        nameEn,
        descriptionLo: r.descriptionLo ? String(r.descriptionLo).trim() : null,
        descriptionEn: r.descriptionEn ? String(r.descriptionEn).trim() : null,
        parentCode: r.parentCode ? String(r.parentCode).trim() : null,
        sortOrder: parseOptionalInt(r.sortOrder, i + 1),
        isActive: parseBool(r.isActive, true),
      });
    });
  }

  const posCodes = new Set();
  const normalizedPositions = [];
  if (datasets.positions) {
    assertNoDemoData(datasets.positions.rows, 'positions');
    datasets.positions.rows.forEach((r, i) => {
      const code = String(r.code ?? '').trim();
      const titleLo = String(r.titleLo ?? r.nameLo ?? '').trim();
      const titleEn = String(r.titleEn ?? r.nameEn ?? '').trim();
      if (!code || !titleLo || !titleEn) {
        throw new Error(
          `positions row ${i + 1}: code, titleLo/nameLo, and titleEn/nameEn are required`,
        );
      }
      if (posCodes.has(code)) {
        throw new Error(`positions row ${i + 1}: duplicate position code "${code}"`);
      }
      posCodes.add(code);
      normalizedPositions.push({
        code,
        titleLo,
        titleEn,
        departmentCode: r.departmentCode ? String(r.departmentCode).trim() : null,
        jobGradeCode: r.jobGradeCode ? String(r.jobGradeCode).trim() : null,
        isActive: parseBool(r.isActive, true),
      });
    });
  }

  const empCodes = new Set();
  const normalizedEmployees = [];
  if (datasets.employees) {
    assertNoDemoData(datasets.employees.rows, 'employees');
    datasets.employees.rows.forEach((r, i) => {
      const employeeCode = String(r.employeeCode ?? '').trim();
      const fullNameLo = String(r.fullNameLo ?? '').trim();
      const fullNameEn = String(r.fullNameEn ?? '').trim();
      const departmentCode = String(r.departmentCode ?? '').trim();
      const positionCode = String(r.positionCode ?? '').trim();
      const employmentStatus = String(r.employmentStatus ?? 'ACTIVE')
        .trim()
        .toUpperCase();
      if (!employeeCode || !fullNameLo || !fullNameEn || !departmentCode || !positionCode) {
        throw new Error(
          `employees row ${i + 1}: employeeCode, fullNameLo, fullNameEn, departmentCode, positionCode are required`,
        );
      }
      if (!VALID_EMPLOYMENT_STATUSES.has(employmentStatus)) {
        throw new Error(`employees row ${i + 1}: invalid employmentStatus "${employmentStatus}"`);
      }
      if (empCodes.has(employeeCode)) {
        throw new Error(`employees row ${i + 1}: duplicate employeeCode "${employeeCode}"`);
      }
      empCodes.add(employeeCode);

      const genderRaw = r.gender ? String(r.gender).trim().toUpperCase() : null;
      if (genderRaw && !VALID_GENDERS.has(genderRaw)) {
        throw new Error(`employees row ${i + 1}: invalid gender "${genderRaw}"`);
      }

      const contractTypeRaw = r.contractType ? String(r.contractType).trim().toUpperCase() : null;
      if (contractTypeRaw && !VALID_CONTRACT_TYPES.has(contractTypeRaw)) {
        throw new Error(`employees row ${i + 1}: invalid contractType "${contractTypeRaw}"`);
      }

      const nationalId = r.nationalId ? String(r.nationalId).trim() : null;
      if (nationalId && !process.env.DEVICE_CREDENTIAL_KEY) {
        throw new Error(
          `employees row ${i + 1}: DEVICE_CREDENTIAL_KEY env var is required to encrypt nationalId`,
        );
      }

      normalizedEmployees.push({
        employeeCode,
        fullNameLo,
        fullNameEn,
        departmentCode,
        positionCode,
        managerCode: r.managerCode ? String(r.managerCode).trim() : null,
        employmentStatus,
        hireDate: parseDateIso(r.hireDate, 'hireDate', i + 1, 'employees'),
        dateOfBirth: r.dateOfBirth
          ? parseDateIso(r.dateOfBirth, 'dateOfBirth', i + 1, 'employees')
          : null,
        gender: genderRaw,
        workEmail: r.workEmail ? String(r.workEmail).trim().toLowerCase() : null,
        personalPhone: r.personalPhone ? String(r.personalPhone).trim() : null,
        nationalId,
        contractNo: r.contractNo ? String(r.contractNo).trim() : null,
        contractType: contractTypeRaw,
        contractStartDate: r.contractStartDate
          ? parseDateIso(r.contractStartDate, 'contractStartDate', i + 1, 'employees')
          : null,
        contractEndDate: r.contractEndDate
          ? parseDateIso(r.contractEndDate, 'contractEndDate', i + 1, 'employees')
          : null,
      });
    });

    validateManagerHierarchy(normalizedEmployees);
  }

  const normalizedDeviceMappings = [];
  if (datasets.deviceMappings) {
    assertNoDemoData(datasets.deviceMappings.rows, 'device-mappings');
    const seenPairs = new Set();
    datasets.deviceMappings.rows.forEach((r, i) => {
      const deviceCode = String(r.deviceCode ?? '').trim();
      const deviceUserId = String(r.deviceUserId ?? '').trim();
      const employeeCode = String(r.employeeCode ?? '').trim();
      if (!deviceCode || !deviceUserId || !employeeCode) {
        throw new Error(
          `device-mappings row ${i + 1}: deviceCode, deviceUserId, employeeCode are required`,
        );
      }
      const key = `${deviceCode}::${deviceUserId}`;
      if (seenPairs.has(key)) {
        throw new Error(`device-mappings row ${i + 1}: duplicate device PIN pair ${key}`);
      }
      seenPairs.add(key);
      normalizedDeviceMappings.push({
        deviceCode,
        deviceUserId,
        employeeCode,
        deviceUserNameRaw: r.deviceUserNameRaw
          ? String(r.deviceUserNameRaw).trim()
          : r.note
            ? String(r.note).trim()
            : null,
        isActive: parseBool(r.isActive, true),
      });
    });
  }

  const normalizedSchedules = [];
  if (datasets.workSchedules) {
    assertNoDemoData(datasets.workSchedules.rows, 'work-schedules');
    datasets.workSchedules.rows.forEach((r, i) => {
      const scheduleCode = String(r.scheduleCode ?? '').trim();
      const scheduleNameLo = String(r.scheduleNameLo ?? '').trim();
      const scheduleNameEn = String(r.scheduleNameEn ?? '').trim();
      const shiftCode = String(r.shiftCode ?? '').trim();
      const shiftNameLo = String(r.shiftNameLo ?? '').trim();
      const shiftNameEn = String(r.shiftNameEn ?? '').trim();
      const startTimeLocal = String(r.startTimeLocal ?? '').trim();
      const endTimeLocal = String(r.endTimeLocal ?? '').trim();
      const evaluationCutoffLocal = String(r.evaluationCutoffLocal ?? '18:30').trim();
      if (
        !scheduleCode ||
        !scheduleNameLo ||
        !scheduleNameEn ||
        !shiftCode ||
        !shiftNameLo ||
        !shiftNameEn
      ) {
        throw new Error(`work-schedules row ${i + 1}: schedule and shift codes/names are required`);
      }
      if (!/^\d{2}:\d{2}$/.test(startTimeLocal) || !/^\d{2}:\d{2}$/.test(endTimeLocal)) {
        throw new Error(`work-schedules row ${i + 1}: startTimeLocal/endTimeLocal must be HH:MM`);
      }
      const workingDays = String(r.workingDays ?? 'MON;TUE;WED;THU;FRI')
        .split(/[;|,]/)
        .map((d) => d.trim().toUpperCase())
        .filter(Boolean);
      normalizedSchedules.push({
        scheduleCode,
        scheduleNameLo,
        scheduleNameEn,
        workingDays,
        evaluationCutoffLocal,
        departmentCode: r.departmentCode ? String(r.departmentCode).trim() : null,
        isDefault: parseBool(r.isDefault, false),
        shiftCode,
        shiftNameLo,
        shiftNameEn,
        startTimeLocal,
        endTimeLocal,
        isOvernight: parseBool(r.isOvernight, false),
        breakStartLocal: r.breakStartLocal ? String(r.breakStartLocal).trim() : null,
        breakEndLocal: r.breakEndLocal ? String(r.breakEndLocal).trim() : null,
        breakMinutes: parseOptionalInt(r.breakMinutes, 60),
        graceLateMinutes: parseOptionalInt(r.graceLateMinutes, 15),
        graceEarlyLeaveMinutes: parseOptionalInt(r.graceEarlyLeaveMinutes, 5),
        missingCheckoutCutoffMinutes: parseOptionalInt(r.missingCheckoutCutoffMinutes, 240),
        standardWorkMinutes: parseOptionalInt(r.standardWorkMinutes, 480),
        overtimeEnabled: parseBool(r.overtimeEnabled, true),
      });
    });
  }

  const normalizedLeavePolicies = [];
  if (datasets.leavePolicies) {
    assertNoDemoData(datasets.leavePolicies.rows, 'leave-policies');
    datasets.leavePolicies.rows.forEach((r, i) => {
      const leaveTypeCode = String(r.leaveTypeCode ?? '').trim();
      const nameLo = String(r.nameLo ?? '').trim();
      const nameEn = String(r.nameEn ?? '').trim();
      if (!leaveTypeCode || !nameLo || !nameEn) {
        throw new Error(`leave-policies row ${i + 1}: leaveTypeCode, nameLo, nameEn are required`);
      }
      normalizedLeavePolicies.push({
        leaveTypeCode,
        nameLo,
        nameEn,
        annualQuotaDays: parseOptionalInt(r.annualQuotaDays, 0),
        carryoverMaxDays: parseOptionalInt(r.carryoverMaxDays, 0),
        requiresAttachmentAfterDays: parseOptionalInt(r.requiresAttachmentAfterDays, 0),
        isPaid: parseBool(r.isPaid, true),
      });
    });
  }

  const normalizedWorkflowRows = [];
  if (datasets.approvalMatrix) {
    assertNoDemoData(datasets.approvalMatrix.rows, 'approval-matrix');
    datasets.approvalMatrix.rows.forEach((r, i) => {
      const workflowCode = String(r.workflowCode ?? '').trim();
      const requestType = String(r.requestType ?? '')
        .trim()
        .toUpperCase();
      const moduleCode = String(r.moduleCode ?? '')
        .trim()
        .toUpperCase();
      const nameLo = String(r.nameLo ?? '').trim();
      const nameEn = String(r.nameEn ?? '').trim();
      const stageOrder = parseOptionalInt(r.stageOrder, null);
      const stepOrder = parseOptionalInt(r.stepOrder, null);
      const stageKey = String(r.stageKey ?? '').trim();
      const executionMode = String(r.executionMode ?? 'SEQUENTIAL')
        .trim()
        .toUpperCase();
      const stepNameLo = String(r.stepNameLo ?? '').trim();
      const stepNameEn = String(r.stepNameEn ?? '').trim();
      const approverType = String(r.approverType ?? '')
        .trim()
        .toUpperCase();
      if (
        !workflowCode ||
        !VALID_REQUEST_TYPES.has(requestType) ||
        !moduleCode ||
        !nameLo ||
        !nameEn ||
        !stageOrder ||
        !stepOrder ||
        !stageKey ||
        !VALID_EXECUTION_MODES.has(executionMode) ||
        !stepNameLo ||
        !stepNameEn ||
        !VALID_APPROVER_TYPES.has(approverType)
      ) {
        throw new Error(`approval-matrix row ${i + 1}: invalid or missing workflow/step field`);
      }
      normalizedWorkflowRows.push({
        workflowCode,
        requestType,
        moduleCode,
        nameLo,
        nameEn,
        allowSelfApproval: parseBool(r.allowSelfApproval, false),
        stageOrder,
        stepOrder,
        stageKey,
        executionMode,
        stepNameLo,
        stepNameEn,
        approverType,
        approverRoleCode: r.approverRoleCode ? String(r.approverRoleCode).trim() : null,
        approverUsername: r.approverUsername ? String(r.approverUsername).trim() : null,
        departmentCode: r.departmentCode ? String(r.departmentCode).trim() : null,
        slaHours: parseOptionalInt(r.slaHours, 24),
        reminderHoursBeforeSla: parseOptionalInt(r.reminderHoursBeforeSla, 4),
        allowDelegation: parseBool(r.allowDelegation, true),
        requireCommentOnApprove: parseBool(r.requireCommentOnApprove, false),
      });
    });
  }

  return {
    sourceDir: absDir,
    summary: {
      departments: normalizedDepartments.length,
      positions: normalizedPositions.length,
      employees: normalizedEmployees.length,
      deviceMappings: normalizedDeviceMappings.length,
      workScheduleShifts: normalizedSchedules.length,
      leavePolicies: normalizedLeavePolicies.length,
      approvalMatrixSteps: normalizedWorkflowRows.length,
    },
    records: {
      departments: normalizedDepartments,
      positions: normalizedPositions,
      employees: normalizedEmployees,
      deviceMappings: normalizedDeviceMappings,
      workSchedules: normalizedSchedules,
      leavePolicies: normalizedLeavePolicies,
      approvalMatrix: normalizedWorkflowRows,
    },
  };
}

export async function applyProductionImportBundle({
  prisma,
  sourceDir,
  approvalRef,
  actorUserId = null,
}) {
  if (!approvalRef || String(approvalRef).trim().length < 3) {
    throw new Error('PROD_IMPORT_APPROVAL_REQUIRED: --approval-ref <REF> is required for --apply');
  }

  const bundle = validateProductionImportBundle({ sourceDir });

  const [demoEmployeesCount, devUsersCount] = await Promise.all([
    prisma.employee.count({ where: { isDemoRecord: true, deletedAt: null } }),
    prisma.user.count({ where: { isDevOnly: true, deletedAt: null } }),
  ]);

  if (demoEmployeesCount > 0 || devUsersCount > 0) {
    throw new Error(
      `PROD_IMPORT_DIRTY_DB: Target database still contains demo/dev rows (demoEmployees=${demoEmployeesCount}, devUsers=${devUsersCount}). Refuse to mix production data with synthetic data.`,
    );
  }

  const executeWithinClient = async (tx) => {
    const org = await tx.organization.findFirst({ where: { code: 'LHSE' } });
    if (!org) {
      throw new Error(
        'Organization "LHSE" missing. Run prod-bootstrap.mjs before prod-import.mjs.',
      );
    }

    const deptIdByCode = new Map(
      (await tx.department.findMany({ where: { deletedAt: null } })).map((d) => [d.code, d.id]),
    );
    const posIdByCode = new Map(
      (await tx.position.findMany({ where: { deletedAt: null } })).map((p) => [p.code, p.id]),
    );
    const gradeIdByCode = new Map((await tx.jobGrade.findMany()).map((g) => [g.code, g.id]));
    const roleIdByCode = new Map((await tx.role.findMany()).map((r) => [r.code, r.id]));

    // 1. Departments (2 passes so parentCode links resolve cleanly)
    for (const d of bundle.records.departments) {
      const dept = await tx.department.upsert({
        where: { code: d.code },
        update: {
          nameLo: d.nameLo,
          nameEn: d.nameEn,
          descriptionLo: d.descriptionLo,
          descriptionEn: d.descriptionEn,
          sortOrder: d.sortOrder,
          isPlaceholder: false,
          isActive: d.isActive,
          deletedAt: null,
        },
        create: {
          organizationId: org.id,
          code: d.code,
          nameLo: d.nameLo,
          nameEn: d.nameEn,
          descriptionLo: d.descriptionLo,
          descriptionEn: d.descriptionEn,
          sortOrder: d.sortOrder,
          isPlaceholder: false,
          isActive: d.isActive,
        },
      });
      deptIdByCode.set(d.code, dept.id);
    }
    for (const d of bundle.records.departments) {
      if (d.parentCode) {
        const parentId = deptIdByCode.get(d.parentCode);
        if (!parentId) {
          throw new Error(`Department ${d.code} references unknown parentCode ${d.parentCode}`);
        }
        await tx.department.update({
          where: { code: d.code },
          data: { parentId },
        });
      }
    }

    // 2. Positions
    for (const p of bundle.records.positions) {
      const deptId = p.departmentCode ? (deptIdByCode.get(p.departmentCode) ?? null) : null;
      const gradeId = p.jobGradeCode ? (gradeIdByCode.get(p.jobGradeCode) ?? null) : null;
      if (p.departmentCode && !deptId) {
        throw new Error(`Position ${p.code} references unknown departmentCode ${p.departmentCode}`);
      }
      if (p.jobGradeCode && !gradeId) {
        throw new Error(`Position ${p.code} references unknown jobGradeCode ${p.jobGradeCode}`);
      }
      const pos = await tx.position.upsert({
        where: { code: p.code },
        update: {
          titleLo: p.titleLo,
          titleEn: p.titleEn,
          departmentId: deptId,
          jobGradeId: gradeId,
          isActive: p.isActive,
          deletedAt: null,
        },
        create: {
          organizationId: org.id,
          code: p.code,
          titleLo: p.titleLo,
          titleEn: p.titleEn,
          departmentId: deptId,
          jobGradeId: gradeId,
          isActive: p.isActive,
        },
      });
      posIdByCode.set(p.code, pos.id);
    }

    // 3. Employees (Pass 1 upsert without managerId, Pass 2 reporting links + contracts)
    const empIdByCode = new Map(
      (await tx.employee.findMany({ where: { deletedAt: null } })).map((e) => [
        e.employeeCode,
        e.id,
      ]),
    );
    const masterSecret = process.env.DEVICE_CREDENTIAL_KEY || '';
    for (const emp of bundle.records.employees) {
      const departmentId = deptIdByCode.get(emp.departmentCode);
      const positionId = posIdByCode.get(emp.positionCode);
      if (!departmentId) {
        throw new Error(
          `Employee ${emp.employeeCode}: unknown departmentCode ${emp.departmentCode}`,
        );
      }
      if (!positionId) {
        throw new Error(`Employee ${emp.employeeCode}: unknown positionCode ${emp.positionCode}`);
      }

      const nationalIdEnc = emp.nationalId
        ? encryptAesGcm(emp.nationalId, masterSecret)
        : undefined;
      const nationalIdMasked = emp.nationalId ? maskNationalId(emp.nationalId) : undefined;

      const row = await tx.employee.upsert({
        where: { employeeCode: emp.employeeCode },
        update: {
          fullNameLo: emp.fullNameLo,
          fullNameEn: emp.fullNameEn,
          departmentId,
          positionId,
          employmentStatus: emp.employmentStatus,
          hireDate: emp.hireDate,
          dateOfBirth: emp.dateOfBirth,
          gender: emp.gender,
          workEmail: emp.workEmail,
          personalPhone: emp.personalPhone,
          ...(nationalIdEnc ? { nationalIdEnc, nationalIdMasked } : {}),
          isDemoRecord: false,
          deletedAt: null,
        },
        create: {
          employeeCode: emp.employeeCode,
          fullNameLo: emp.fullNameLo,
          fullNameEn: emp.fullNameEn,
          departmentId,
          positionId,
          employmentStatus: emp.employmentStatus,
          hireDate: emp.hireDate,
          dateOfBirth: emp.dateOfBirth,
          gender: emp.gender,
          workEmail: emp.workEmail,
          personalPhone: emp.personalPhone,
          nationalIdEnc: nationalIdEnc ?? null,
          nationalIdMasked: nationalIdMasked ?? null,
          isDemoRecord: false,
        },
      });
      empIdByCode.set(emp.employeeCode, row.id);

      if (emp.contractNo && emp.contractType) {
        await tx.employeeContract.upsert({
          where: { contractNo: emp.contractNo },
          update: {
            employeeId: row.id,
            contractType: emp.contractType,
            startDate: emp.contractStartDate ?? emp.hireDate,
            endDate: emp.contractEndDate ?? null,
            status: ContractStatus.ACTIVE,
          },
          create: {
            employeeId: row.id,
            contractNo: emp.contractNo,
            contractType: emp.contractType,
            startDate: emp.contractStartDate ?? emp.hireDate,
            endDate: emp.contractEndDate ?? null,
            status: ContractStatus.ACTIVE,
          },
        });
      }
    }

    for (const emp of bundle.records.employees) {
      if (emp.managerCode) {
        const managerId = empIdByCode.get(emp.managerCode);
        if (!managerId) {
          throw new Error(`Employee ${emp.employeeCode}: unknown managerCode "${emp.managerCode}"`);
        }
        await tx.employee.update({
          where: { employeeCode: emp.employeeCode },
          data: { managerId },
        });
      }
    }

    // 4. Device User PIN Mappings
    if (bundle.records.deviceMappings.length > 0) {
      const devicesByCode = new Map(
        (await tx.biometricDevice.findMany({ where: { deletedAt: null } })).map((d) => [
          d.deviceCode,
          d.id,
        ]),
      );
      for (const m of bundle.records.deviceMappings) {
        const deviceId = devicesByCode.get(m.deviceCode);
        const employeeId = empIdByCode.get(m.employeeCode);
        if (!deviceId) {
          throw new Error(`Device mapping: unknown deviceCode "${m.deviceCode}"`);
        }
        if (!employeeId) {
          throw new Error(`Device mapping: unknown employeeCode "${m.employeeCode}"`);
        }
        await tx.deviceUserMapping.upsert({
          where: {
            deviceId_deviceUserId: {
              deviceId,
              deviceUserId: m.deviceUserId,
            },
          },
          update: {
            employeeId,
            deviceUserNameRaw: m.deviceUserNameRaw,
            isActive: m.isActive,
          },
          create: {
            deviceId,
            deviceUserId: m.deviceUserId,
            employeeId,
            deviceUserNameRaw: m.deviceUserNameRaw,
            isActive: m.isActive,
          },
        });
      }
    }

    // 5. Work Schedules & Shifts
    for (const s of bundle.records.workSchedules) {
      const departmentId = s.departmentCode ? (deptIdByCode.get(s.departmentCode) ?? null) : null;
      if (s.departmentCode && !departmentId) {
        throw new Error(
          `Work schedule ${s.scheduleCode}: unknown departmentCode ${s.departmentCode}`,
        );
      }
      const ws = await tx.workSchedule.upsert({
        where: { code: s.scheduleCode },
        update: {
          nameLo: s.scheduleNameLo,
          nameEn: s.scheduleNameEn,
          workingDaysJson: s.workingDays,
          evaluationCutoffLocal: s.evaluationCutoffLocal,
          departmentId,
          isDefault: s.isDefault,
          isPlaceholder: false,
          isActive: true,
          deletedAt: null,
        },
        create: {
          code: s.scheduleCode,
          nameLo: s.scheduleNameLo,
          nameEn: s.scheduleNameEn,
          timezone: 'Asia/Vientiane',
          workingDaysJson: s.workingDays,
          evaluationCutoffLocal: s.evaluationCutoffLocal,
          departmentId,
          isDefault: s.isDefault,
          isPlaceholder: false,
          isActive: true,
        },
      });
      await tx.shift.upsert({
        where: { code: s.shiftCode },
        update: {
          workScheduleId: ws.id,
          nameLo: s.shiftNameLo,
          nameEn: s.shiftNameEn,
          startTimeLocal: s.startTimeLocal,
          endTimeLocal: s.endTimeLocal,
          isOvernight: s.isOvernight,
          breakStartLocal: s.breakStartLocal,
          breakEndLocal: s.breakEndLocal,
          breakMinutes: s.breakMinutes,
          graceLateMinutes: s.graceLateMinutes,
          graceEarlyLeaveMinutes: s.graceEarlyLeaveMinutes,
          missingCheckoutCutoffMinutes: s.missingCheckoutCutoffMinutes,
          standardWorkMinutes: s.standardWorkMinutes,
          overtimeEnabled: s.overtimeEnabled,
          isPlaceholder: false,
          isActive: true,
          deletedAt: null,
        },
        create: {
          workScheduleId: ws.id,
          code: s.shiftCode,
          nameLo: s.shiftNameLo,
          nameEn: s.shiftNameEn,
          startTimeLocal: s.startTimeLocal,
          endTimeLocal: s.endTimeLocal,
          isOvernight: s.isOvernight,
          breakStartLocal: s.breakStartLocal,
          breakEndLocal: s.breakEndLocal,
          breakMinutes: s.breakMinutes,
          graceLateMinutes: s.graceLateMinutes,
          graceEarlyLeaveMinutes: s.graceEarlyLeaveMinutes,
          missingCheckoutCutoffMinutes: s.missingCheckoutCutoffMinutes,
          standardWorkMinutes: s.standardWorkMinutes,
          overtimeEnabled: s.overtimeEnabled,
          isPlaceholder: false,
          isActive: true,
        },
      });
    }

    // 6. Approved Leave Policies (staged in system_configs for M04)
    if (bundle.records.leavePolicies.length > 0) {
      await tx.systemConfig.upsert({
        where: { key: 'hr.approved_leave_policies_config' },
        update: {
          valueJson: {
            approvalRef,
            importedAtUtc: new Date().toISOString(),
            policies: bundle.records.leavePolicies,
          },
          updatedBy: actorUserId ?? 'prod-import',
        },
        create: {
          organizationId: org.id,
          key: 'hr.approved_leave_policies_config',
          valueJson: {
            approvalRef,
            importedAtUtc: new Date().toISOString(),
            policies: bundle.records.leavePolicies,
          },
          isEncrypted: false,
          updatedBy: actorUserId ?? 'prod-import',
        },
      });
    }

    // 7. Approval Authority Matrix -> Versioned WorkflowDefinitions
    if (bundle.records.approvalMatrix.length > 0) {
      const grouped = new Map();
      for (const row of bundle.records.approvalMatrix) {
        if (!grouped.has(row.workflowCode)) grouped.set(row.workflowCode, []);
        grouped.get(row.workflowCode).push(row);
      }

      const userIdByUsername = new Map(
        (await tx.user.findMany({ where: { deletedAt: null } })).map((u) => [u.username, u.id]),
      );

      for (const [workflowCode, steps] of grouped.entries()) {
        const first = steps[0];
        const existingDef = await tx.workflowDefinition.findUnique({
          where: { code: workflowCode },
        });
        const def = existingDef
          ? await tx.workflowDefinition.update({
              where: { id: existingDef.id },
              data: {
                requestType: first.requestType,
                moduleCode: first.moduleCode,
                nameLo: first.nameLo,
                nameEn: first.nameEn,
                allowSelfApproval: first.allowSelfApproval,
                isActive: true,
              },
            })
          : await tx.workflowDefinition.create({
              data: {
                code: workflowCode,
                requestType: first.requestType,
                moduleCode: first.moduleCode,
                nameLo: first.nameLo,
                nameEn: first.nameEn,
                allowSelfApproval: first.allowSelfApproval,
                isSystem: false,
                isActive: true,
              },
            });

        const maxVer = await tx.workflowVersion.aggregate({
          where: { definitionId: def.id },
          _max: { versionNumber: true },
        });
        const nextVersionNumber = (maxVer._max.versionNumber ?? 0) + 1;
        const version = await tx.workflowVersion.create({
          data: {
            definitionId: def.id,
            versionNumber: nextVersionNumber,
            isPublished: true,
            changeSummary: `Authorized production approval matrix import (${approvalRef})`,
            publishedByUserId: actorUserId,
            publishedAtUtc: new Date(),
          },
        });

        for (const s of steps) {
          const approverRoleId = s.approverRoleCode
            ? (roleIdByCode.get(s.approverRoleCode) ?? null)
            : null;
          const approverUserId = s.approverUsername
            ? (userIdByUsername.get(s.approverUsername) ?? null)
            : null;
          const departmentId = s.departmentCode
            ? (deptIdByCode.get(s.departmentCode) ?? null)
            : null;
          if (s.approverRoleCode && !approverRoleId) {
            throw new Error(
              `Approval matrix ${workflowCode}: unknown role "${s.approverRoleCode}"`,
            );
          }
          if (s.approverUsername && !approverUserId) {
            throw new Error(
              `Approval matrix ${workflowCode}: unknown user "${s.approverUsername}"`,
            );
          }
          await tx.workflowStep.create({
            data: {
              workflowVersionId: version.id,
              stageOrder: s.stageOrder,
              stepOrder: s.stepOrder,
              stageKey: s.stageKey,
              executionMode: s.executionMode,
              nameLo: s.stepNameLo,
              nameEn: s.stepNameEn,
              approverType: s.approverType,
              approverRoleId,
              approverUserId,
              departmentId,
              slaHours: s.slaHours,
              reminderHoursBeforeSla: s.reminderHoursBeforeSla,
              allowDelegation: s.allowDelegation,
              requireCommentOnApprove: s.requireCommentOnApprove,
            },
          });
        }

        await tx.workflowDefinition.update({
          where: { id: def.id },
          data: { activeVersionId: version.id },
        });
      }
    }

    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: actorUserId ? 'SUPER_ADMIN' : 'SYSTEM_CLI',
        moduleCode: 'M15',
        action: 'PRODUCTION_DATA_IMPORTED',
        entityType: 'Organization',
        entityId: org.id,
        correlationId: `prod-import-${Date.now()}`,
        metadataJson: {
          approvalRef,
          summary: bundle.summary,
          appliedAtUtc: new Date().toISOString(),
        },
      },
    });
  };

  if (typeof prisma.$transaction === 'function') {
    await prisma.$transaction(executeWithinClient, { timeout: 60_000 });
  } else {
    await executeWithinClient(prisma);
  }

  return {
    ok: true,
    applied: true,
    approvalRef,
    summary: bundle.summary,
  };
}

function getArgValue(name) {
  const eqPrefix = `--${name}=`;
  for (let i = 0; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg.startsWith(eqPrefix)) return arg.slice(eqPrefix.length);
    if (arg === `--${name}` && i + 1 < process.argv.length) return process.argv[i + 1];
  }
  return null;
}

async function runCli() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      [
        'Usage:',
        '  node scripts/prod-import.mjs --source-dir <dir> [--apply --approval-ref <REF>]',
        '',
        'Options:',
        '  --source-dir <dir>     Directory containing authorized CSV or JSON files',
        '  --apply                Persist validated records atomically (default is dry-run)',
        '  --approval-ref <REF>   Signed HR/IT approval reference required when --apply is set',
      ].join('\n'),
    );
    return;
  }

  const sourceDir = getArgValue('source-dir');
  if (!sourceDir) {
    throw new Error('--source-dir <path> is required (use --help for usage)');
  }

  const apply = process.argv.includes('--apply');
  if (!apply) {
    const preview = validateProductionImportBundle({ sourceDir });
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'DRY_RUN',
          sourceDir: preview.sourceDir,
          summary: preview.summary,
        },
        null,
        2,
      ),
    );
    return;
  }

  const approvalRef = getArgValue('approval-ref');
  const prisma = new PrismaClient();
  await prisma.$connect();
  try {
    const result = await applyProductionImportBundle({
      prisma,
      sourceDir,
      approvalRef,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error('[prod-import] Failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

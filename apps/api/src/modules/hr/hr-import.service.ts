import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ContractType,
  EmploymentHistoryEventType,
  EmploymentStatus,
  Gender,
  Prisma,
} from '@moffice/database';
import type {
  ContractTypeDto,
  EmploymentStatusDto,
  GenderDto,
  HrImportCommitResultDto,
  HrImportPreviewResponseDto,
  HrImportPreviewRow,
} from '@moffice/types';
import {
  hrImportCommitRequestSchema,
  hrImportPreviewRequestSchema,
  hrImportRowDataSchema,
} from '@moffice/validation';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { deriveContractStatus, parseDateOnlyUtc } from './hr-utils';

const IMPORT_COLUMNS = [
  'employeeCode',
  'fullNameLo',
  'fullNameEn',
  'departmentCode',
  'positionCode',
  'managerCode',
  'workEmail',
  'employmentStatus',
  'hireDate',
  'dateOfBirth',
  'gender',
  'contractNo',
  'contractType',
  'contractStartDate',
  'contractEndDate',
] as const;

function readCellText(cell: ExcelJS.CellValue): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  if (typeof cell === 'object') {
    if ('text' in cell && typeof cell.text === 'string') return cell.text.trim();
    if ('result' in cell && cell.result !== undefined) return String(cell.result).trim();
  }
  return String(cell).trim();
}

@Injectable()
export class HrImportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  async generateTemplate(): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const [departments, positions] = await Promise.all([
      this.prisma.department.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.position.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { code: 'asc' },
      }),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'M-Office LHSE';

    const ws = wb.addWorksheet('Employees');
    const headerRow = ws.addRow([...IMPORT_COLUMNS]);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF10233F' },
      };
    });

    // Add 1 clear example instruction row commented cleanly or sample format hint using DEPT_01
    ws.addRow([
      'LHSE-001',
      'ຕົວຢ່າງ ຊື່ລາວ',
      'Example English Name',
      departments[0]?.code ?? 'DEPT_01',
      positions[0]?.code ?? 'POS_OFFICER',
      '',
      'example.emp@lhse.example.invalid',
      'ACTIVE',
      '2026-01-15',
      '1995-05-10',
      'FEMALE',
      'CTR-LHSE-001',
      'FIXED_TERM',
      '2026-01-15',
      '2027-01-14',
    ]);

    IMPORT_COLUMNS.forEach((_, idx) => {
      ws.getColumn(idx + 1).width = 22;
    });

    const refSheet = wb.addWorksheet('Reference_Codes');
    refSheet.addRow(['Departments', 'Name (LO)', 'Name (EN)']);
    for (const d of departments) {
      refSheet.addRow([d.code, d.nameLo, d.nameEn]);
    }
    refSheet.addRow([]);
    refSheet.addRow(['Positions', 'Title (LO)', 'Title (EN)']);
    for (const p of positions) {
      refSheet.addRow([p.code, p.titleLo, p.titleEn]);
    }

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return {
      buffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'moffice-hr-import-template.xlsx',
    };
  }

  async previewImport(auth: AuthContext, rawBody: unknown): Promise<HrImportPreviewResponseDto> {
    const dto = hrImportPreviewRequestSchema.parse(rawBody);
    const fileObj = await this.prisma.fileObject.findUnique({ where: { id: dto.fileObjectId } });
    if (!fileObj) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Import file not found.',
      });
    }
    const isAdmin = auth.roleCodes.includes('SUPER_ADMIN') || auth.roleCodes.includes('HR_MANAGER');
    if (fileObj.uploadedById && fileObj.uploadedById !== auth.userId && !isAdmin) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Cannot read private import file uploaded by another user.',
      });
    }

    const buffer = await this.storage.readObjectBuffer(fileObj.objectKey);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Excel workbook contains no worksheets.',
      });
    }

    const headerRow = sheet.getRow(1);
    const headerIndexMap = new Map<string, number>();
    headerRow.eachCell((cell, colNumber) => {
      headerIndexMap.set(readCellText(cell.value), colNumber);
    });

    for (const requiredCol of ['employeeCode', 'fullNameLo', 'fullNameEn', 'departmentCode']) {
      if (!headerIndexMap.has(requiredCol)) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Missing required Excel header column: ${requiredCol}`,
        });
      }
    }

    const [departments, positions, existingEmployees, existingContracts] = await Promise.all([
      this.prisma.department.findMany({ where: { deletedAt: null, isActive: true } }),
      this.prisma.position.findMany({ where: { deletedAt: null, isActive: true } }),
      this.prisma.employee.findMany({
        select: { employeeCode: true, workEmail: true },
      }),
      this.prisma.employeeContract.findMany({
        select: { contractNo: true },
      }),
    ]);

    const deptCodeSet = new Set(departments.map((d) => d.code.toUpperCase()));
    const posCodeSet = new Set(positions.map((p) => p.code.toUpperCase()));
    const dbEmpCodeSet = new Set(existingEmployees.map((e) => e.employeeCode.toUpperCase()));
    const dbEmailSet = new Set(
      existingEmployees
        .map((e) => e.workEmail?.toLowerCase())
        .filter((v): v is string => Boolean(v)),
    );
    const dbContractSet = new Set(existingContracts.map((c) => c.contractNo.toUpperCase()));

    const seenInFileCodes = new Set<string>();
    const seenInFileEmails = new Set<string>();
    const rows: HrImportPreviewRow[] = [];

    for (let r = 2; r <= sheet.rowCount; r += 1) {
      const excelRow = sheet.getRow(r);
      const getVal = (colName: string) => {
        const idx = headerIndexMap.get(colName);
        return idx ? readCellText(excelRow.getCell(idx).value) : '';
      };

      const rawEmployeeCode = getVal('employeeCode');
      const rawFullNameLo = getVal('fullNameLo');
      const rawFullNameEn = getVal('fullNameEn');
      const rawDepartmentCode = getVal('departmentCode');

      // Skip completely blank trailing rows
      if (!rawEmployeeCode && !rawFullNameLo && !rawFullNameEn && !rawDepartmentCode) {
        continue;
      }

      const candidate = {
        employeeCode: rawEmployeeCode,
        fullNameLo: rawFullNameLo,
        fullNameEn: rawFullNameEn,
        departmentCode: rawDepartmentCode.toUpperCase(),
        positionCode: getVal('positionCode') || undefined,
        managerCode: getVal('managerCode') || undefined,
        workEmail: getVal('workEmail') || undefined,
        employmentStatus: (getVal('employmentStatus') || 'ACTIVE').toUpperCase(),
        hireDate: getVal('hireDate') || undefined,
        dateOfBirth: getVal('dateOfBirth') || undefined,
        gender: getVal('gender') ? getVal('gender').toUpperCase() : undefined,
        contractNo: getVal('contractNo') || undefined,
        contractType: getVal('contractType') ? getVal('contractType').toUpperCase() : undefined,
        contractStartDate: getVal('contractStartDate') || undefined,
        contractEndDate: getVal('contractEndDate') || undefined,
      };

      const parsed = hrImportRowDataSchema.safeParse(candidate);
      const errors: string[] = [];
      let status: HrImportPreviewRow['status'] = 'VALID';

      if (!parsed.success) {
        status = 'VALIDATION_ERROR';
        for (const issue of parsed.error.issues) {
          errors.push(`${issue.path.join('.')}: ${issue.message}`);
        }
      }

      const upperCode = rawEmployeeCode.toUpperCase();
      const lowerEmail = candidate.workEmail?.toLowerCase();

      if (upperCode && seenInFileCodes.has(upperCode)) {
        status = 'DUPLICATE_IN_FILE';
        errors.push(`Duplicate employeeCode in file: ${rawEmployeeCode}`);
      } else if (upperCode && dbEmpCodeSet.has(upperCode)) {
        status = 'DUPLICATE_IN_DB';
        errors.push(`Employee code already exists in database: ${rawEmployeeCode}`);
      }

      if (lowerEmail && seenInFileEmails.has(lowerEmail)) {
        status = status === 'VALID' ? 'DUPLICATE_IN_FILE' : status;
        errors.push(`Duplicate workEmail in file: ${candidate.workEmail}`);
      } else if (lowerEmail && dbEmailSet.has(lowerEmail)) {
        status = status === 'VALID' ? 'DUPLICATE_IN_DB' : status;
        errors.push(`Work email already exists in database: ${candidate.workEmail}`);
      }

      if (candidate.departmentCode && !deptCodeSet.has(candidate.departmentCode)) {
        status = status === 'VALID' ? 'VALIDATION_ERROR' : status;
        errors.push(`Unknown departmentCode: ${candidate.departmentCode}`);
      }
      if (candidate.positionCode && !posCodeSet.has(candidate.positionCode.toUpperCase())) {
        status = status === 'VALID' ? 'VALIDATION_ERROR' : status;
        errors.push(`Unknown positionCode: ${candidate.positionCode}`);
      }
      if (candidate.contractNo && dbContractSet.has(candidate.contractNo.toUpperCase())) {
        status = status === 'VALID' ? 'DUPLICATE_IN_DB' : status;
        errors.push(`Contract number already exists in database: ${candidate.contractNo}`);
      }

      if (upperCode) seenInFileCodes.add(upperCode);
      if (lowerEmail) seenInFileEmails.add(lowerEmail);

      rows.push({
        rowNumber: r,
        status,
        errors,
        data: {
          employeeCode: rawEmployeeCode,
          fullNameLo: rawFullNameLo,
          fullNameEn: rawFullNameEn,
          departmentCode: candidate.departmentCode,
          positionCode: candidate.positionCode,
          managerCode: candidate.managerCode,
          workEmail: candidate.workEmail,
          employmentStatus: (parsed.success
            ? parsed.data.employmentStatus
            : 'ACTIVE') as EmploymentStatusDto,
          hireDate: candidate.hireDate,
          dateOfBirth: candidate.dateOfBirth,
          gender: (parsed.success ? parsed.data.gender : undefined) as GenderDto | undefined,
          contractNo: candidate.contractNo,
          contractType: (parsed.success ? parsed.data.contractType : undefined) as
            ContractTypeDto | undefined,
          contractStartDate: candidate.contractStartDate,
          contractEndDate: candidate.contractEndDate,
        },
      });
    }

    const validCount = rows.filter((r) => r.status === 'VALID').length;
    const duplicateCount = rows.filter(
      (r) => r.status === 'DUPLICATE_IN_FILE' || r.status === 'DUPLICATE_IN_DB',
    ).length;
    const errorCount = rows.filter((r) => r.status === 'VALIDATION_ERROR').length;

    return {
      fileObjectId: fileObj.id,
      fileName: fileObj.originalName,
      totalRows: rows.length,
      validCount,
      duplicateCount,
      errorCount,
      canCommit: validCount > 0 && duplicateCount === 0 && errorCount === 0,
      rows,
    };
  }

  async commitImport(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<HrImportCommitResultDto> {
    const dto = hrImportCommitRequestSchema.parse(rawBody);

    const [departments, positions, existingEmployees] = await Promise.all([
      this.prisma.department.findMany({ where: { deletedAt: null, isActive: true } }),
      this.prisma.position.findMany({ where: { deletedAt: null, isActive: true } }),
      this.prisma.employee.findMany({ select: { id: true, employeeCode: true, workEmail: true } }),
    ]);

    const deptMap = new Map(departments.map((d) => [d.code.toUpperCase(), d.id]));
    const posMap = new Map(positions.map((p) => [p.code.toUpperCase(), p.id]));
    const empByCode = new Map(existingEmployees.map((e) => [e.employeeCode.toUpperCase(), e.id]));
    const existingEmails = new Set(
      existingEmployees
        .map((e) => e.workEmail?.toLowerCase())
        .filter((v): v is string => Boolean(v)),
    );

    const seenBatchCodes = new Set<string>();
    for (const row of dto.rows) {
      const upperCode = row.employeeCode.toUpperCase();
      if (seenBatchCodes.has(upperCode) || empByCode.has(upperCode)) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_DUPLICATE',
          message: `Duplicate employeeCode in import batch: ${row.employeeCode}`,
        });
      }
      if (row.workEmail && existingEmails.has(row.workEmail.toLowerCase())) {
        throw new UnprocessableEntityException({
          code: 'CONFLICT_DUPLICATE',
          message: `Duplicate workEmail in import batch: ${row.workEmail}`,
        });
      }
      if (!deptMap.has(row.departmentCode.toUpperCase())) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Invalid departmentCode: ${row.departmentCode}`,
        });
      }
      seenBatchCodes.add(upperCode);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const createdByCode = new Map<string, string>();
      const importedCodes: string[] = [];
      const historyRows: Prisma.EmploymentHistoryCreateManyInput[] = [];
      const contractRows: Prisma.EmployeeContractCreateManyInput[] = [];

      for (const row of dto.rows) {
        const deptId = deptMap.get(row.departmentCode.toUpperCase())!;
        const posId = row.positionCode
          ? (posMap.get(row.positionCode.toUpperCase()) ?? null)
          : null;
        const hireDate = parseDateOnlyUtc(row.hireDate) ?? new Date();
        const dob = parseDateOnlyUtc(row.dateOfBirth);

        const createdEmp = await tx.employee.create({
          data: {
            employeeCode: row.employeeCode,
            fullNameLo: row.fullNameLo,
            fullNameEn: row.fullNameEn,
            workEmail: row.workEmail ?? null,
            departmentId: deptId,
            positionId: posId,
            employmentStatus: row.employmentStatus as EmploymentStatus,
            hireDate,
            dateOfBirth: dob,
            gender: (row.gender as Gender | undefined) ?? null,
            isDemoRecord: false,
          },
        });
        createdByCode.set(row.employeeCode.toUpperCase(), createdEmp.id);
        importedCodes.push(createdEmp.employeeCode);

        historyRows.push({
          employeeId: createdEmp.id,
          eventType: EmploymentHistoryEventType.HIRED,
          toDepartmentId: deptId,
          toPositionId: posId,
          toStatus: row.employmentStatus as EmploymentStatus,
          effectiveDate: hireDate,
          note: 'Imported via Excel bulk wizard',
          changedByUserId: auth.userId,
        });

        if (row.contractNo && row.contractStartDate) {
          const start = parseDateOnlyUtc(row.contractStartDate)!;
          const end = parseDateOnlyUtc(row.contractEndDate);
          contractRows.push({
            employeeId: createdEmp.id,
            contractNo: row.contractNo,
            contractType: (row.contractType ?? 'FIXED_TERM') as ContractType,
            startDate: start,
            endDate: end,
            status: deriveContractStatus(end),
          });
        }
      }

      if (historyRows.length > 0) {
        await tx.employmentHistory.createMany({ data: historyRows });
      }
      if (contractRows.length > 0) {
        await tx.employeeContract.createMany({ data: contractRows });
      }

      // Wire reporting managers once all employees exist
      for (const row of dto.rows) {
        if (!row.managerCode) continue;
        const targetId = createdByCode.get(row.employeeCode.toUpperCase());
        const managerId =
          createdByCode.get(row.managerCode.toUpperCase()) ??
          empByCode.get(row.managerCode.toUpperCase());
        if (targetId && managerId && targetId !== managerId) {
          await tx.employee.update({
            where: { id: targetId },
            data: { managerId },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M02',
          action: 'HR_BULK_IMPORT',
          entityType: 'Employee',
          correlationId,
          metadataJson: {
            importedCount: importedCodes.length,
            contractsCreatedCount: contractRows.length,
          },
        },
      });

      return {
        importedCount: importedCodes.length,
        contractsCreatedCount: contractRows.length,
        employeeCodes: importedCodes,
      };
    });

    this.sseService.emit({ module: 'M02', event: 'hr.employee.imported' });
    return result;
  }
}

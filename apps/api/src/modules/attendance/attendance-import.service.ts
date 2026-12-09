import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  AttendanceInOutState,
  AttendancePunchSource,
  AttendanceVerifyMode,
} from '@moffice/database';
import type {
  AttendanceImportCommitResultDto,
  AttendanceImportPreviewResponseDto,
  AttendanceImportPreviewRow,
} from '@moffice/types';
import {
  attendanceImportCommitSchema,
  attendanceImportPreviewSchema,
  attendanceInOutStateSchema,
  isoDateOnlySchema,
} from '@moffice/validation';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../platform/prisma/prisma.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import { SseService } from '../../platform/sse/sse.service';
import { PrivateStorageService } from '../../platform/storage/private-storage.service';
import { addDaysIsoDate, vientianeLocalToUtc } from './attendance-calculator';
import { AttendanceService } from './attendance.service';

const TEMPLATE_COLUMNS = ['employeeCode', 'punchDate', 'punchTime', 'punchType', 'note'] as const;

function readCellText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
  }
  return String(val).trim();
}

function parseCsvLines(content: string): string[][] {
  const rows: string[][] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const cols: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    rows.push(cols);
  }
  return rows;
}

@Injectable()
export class AttendanceImportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  async generateTemplate(
    format: 'xlsx' | 'csv',
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    if (format === 'csv') {
      const csv = [
        TEMPLATE_COLUMNS.join(','),
        'DEV-EMP-005,2026-11-26,07:55,CHECK_IN,Sample morning arrival (Asia/Vientiane)',
        'DEV-EMP-005,2026-11-26,17:05,CHECK_OUT,Sample evening departure (Asia/Vientiane)',
      ].join('\n');
      return {
        buffer: Buffer.from(csv, 'utf-8'),
        mimeType: 'text/csv; charset=utf-8',
        fileName: 'moffice-attendance-import-template.csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'M-Office LHSE';
    const ws = wb.addWorksheet('AttendanceLogs');
    const hdr = ws.addRow([...TEMPLATE_COLUMNS]);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF10233F' } };
    });
    ws.addRow([
      'DEV-EMP-005',
      '2026-11-26',
      '07:55',
      'CHECK_IN',
      'Time interpreted in Asia/Vientiane (UTC+7)',
    ]);
    ws.addRow([
      'DEV-EMP-005',
      '2026-11-26',
      '17:05',
      'CHECK_OUT',
      'CHECK_IN | CHECK_OUT | BREAK_OUT | BREAK_IN | AUTO',
    ]);
    ws.columns.forEach((col) => {
      col.width = 24;
    });

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return {
      buffer: buf,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: 'moffice-attendance-import-template.xlsx',
    };
  }

  async previewImport(
    auth: AuthContext,
    rawBody: unknown,
  ): Promise<AttendanceImportPreviewResponseDto> {
    const dto = attendanceImportPreviewSchema.parse(rawBody);
    const fileObj = await this.prisma.fileObject.findUnique({ where: { id: dto.fileObjectId } });
    if (!fileObj || fileObj.status === 'DELETED') {
      throw new BadRequestException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Uploaded file not found.',
      });
    }
    if (
      fileObj.uploadedById &&
      fileObj.uploadedById !== auth.userId &&
      !auth.roleCodes.includes('SUPER_ADMIN')
    ) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        message: 'Access to uploaded file denied.',
      });
    }

    const buffer = await this.storage.readObjectBuffer(fileObj.objectKey);
    const isCsv =
      fileObj.mimeType.includes('csv') ||
      fileObj.originalName.toLowerCase().endsWith('.csv') ||
      fileObj.mimeType === 'text/plain';

    const parsedGrid: string[][] = [];
    if (isCsv) {
      parsedGrid.push(...parseCsvLines(buffer.toString('utf-8')));
    } else {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
      const ws = wb.worksheets[0];
      if (!ws) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'Excel file has no worksheets.',
        });
      }
      ws.eachRow((row) => {
        const vals = row.values as ExcelJS.CellValue[];
        parsedGrid.push(TEMPLATE_COLUMNS.map((_, idx) => readCellText(vals[idx + 1] ?? null)));
      });
    }

    if (parsedGrid.length < 2) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Import file contains no data rows.',
      });
    }

    const headerCols = parsedGrid[0]!.map((c) => c.trim());
    const colIndex = new Map<string, number>();
    headerCols.forEach((h, i) => colIndex.set(h, i));

    const employees = await this.prisma.employee.findMany({
      where: { deletedAt: null },
      select: { id: true, employeeCode: true },
    });
    const empIdByCode = new Map(employees.map((e) => [e.employeeCode.toUpperCase(), e.id]));

    const candidateDedupeKeys: string[] = [];
    const seenKeysInFile = new Set<string>();

    const provisionalRows = parsedGrid.slice(1).map((cols, idx) => {
      const getVal = (name: string) => {
        const i =
          colIndex.get(name) ?? TEMPLATE_COLUMNS.indexOf(name as (typeof TEMPLATE_COLUMNS)[number]);
        return (cols[i] ?? '').trim();
      };
      const employeeCode = getVal('employeeCode').toUpperCase();
      const punchDate = getVal('punchDate');
      const punchTime = getVal('punchTime');
      const rawType = getVal('punchType') || 'AUTO';
      const note = getVal('note') || undefined;

      const errors: string[] = [];
      const empId = empIdByCode.get(employeeCode);
      if (!employeeCode || !empId)
        errors.push(`Unknown employeeCode: ${employeeCode || '(blank)'}`);

      const dateRes = isoDateOnlySchema.safeParse(punchDate);
      if (!dateRes.success) errors.push(`Invalid punchDate (YYYY-MM-DD): ${punchDate}`);

      if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(punchTime)) {
        errors.push(`Invalid punchTime (HH:mm or HH:mm:ss): ${punchTime}`);
      }

      const typeRes = attendanceInOutStateSchema.safeParse(rawType.toUpperCase());
      if (!typeRes.success) errors.push(`Invalid punchType: ${rawType}`);

      const punchTimeUtc =
        dateRes.success && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(punchTime)
          ? vientianeLocalToUtc(punchDate, punchTime).toISOString()
          : new Date(0).toISOString();

      const dedupeKey =
        empId && errors.length === 0 ? `${empId}::${punchTimeUtc}::${typeRes.data}` : '';

      if (dedupeKey) candidateDedupeKeys.push(dedupeKey);

      return {
        rowNumber: idx + 2,
        errors,
        dedupeKey,
        data: {
          employeeCode,
          punchDate,
          punchTime,
          punchTimeUtc,
          punchType: (typeRes.success ? typeRes.data : 'AUTO') as AttendanceInOutState,
          note,
        },
      };
    });

    const existingDbLogs = candidateDedupeKeys.length
      ? await this.prisma.attendanceRawLog.findMany({
          where: { dedupeKey: { in: candidateDedupeKeys } },
          select: { dedupeKey: true },
        })
      : [];
    const existingDbSet = new Set(existingDbLogs.map((d) => d.dedupeKey));

    let validCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;

    const previewRows: AttendanceImportPreviewRow[] = provisionalRows.map((r) => {
      if (r.errors.length > 0) {
        errorCount += 1;
        return {
          rowNumber: r.rowNumber,
          status: 'VALIDATION_ERROR',
          errors: r.errors,
          data: r.data,
        };
      }
      if (seenKeysInFile.has(r.dedupeKey)) {
        duplicateCount += 1;
        return {
          rowNumber: r.rowNumber,
          status: 'DUPLICATE_IN_FILE',
          errors: ['Duplicate timestamp & punch type inside uploaded file'],
          data: r.data,
        };
      }
      seenKeysInFile.add(r.dedupeKey);

      if (existingDbSet.has(r.dedupeKey)) {
        duplicateCount += 1;
        return {
          rowNumber: r.rowNumber,
          status: 'DUPLICATE_IN_DB',
          errors: ['Matching immutable punch log already exists in PostgreSQL'],
          data: r.data,
        };
      }

      validCount += 1;
      return { rowNumber: r.rowNumber, status: 'VALID', errors: [], data: r.data };
    });

    return {
      fileObjectId: fileObj.id,
      fileName: fileObj.originalName,
      totalRows: previewRows.length,
      validCount,
      duplicateCount,
      errorCount,
      canCommit: validCount > 0,
      rows: previewRows,
    };
  }

  async commitImport(
    auth: AuthContext,
    rawBody: unknown,
    correlationId: string,
  ): Promise<AttendanceImportCommitResultDto> {
    const dto = attendanceImportCommitSchema.parse(rawBody);
    const codes = Array.from(new Set(dto.rows.map((r) => r.employeeCode.toUpperCase())));
    const employees = await this.prisma.employee.findMany({
      where: { employeeCode: { in: codes }, deletedAt: null },
      select: { id: true, employeeCode: true },
    });
    const empIdByCode = new Map(employees.map((e) => [e.employeeCode.toUpperCase(), e.id]));

    const toInsert: Array<{
      employeeId: string;
      employeeCodeRaw: string;
      punchTimeUtc: Date;
      punchType: AttendanceInOutState;
      verifyMode: AttendanceVerifyMode;
      source: AttendancePunchSource;
      sourceRef: string;
      dedupeKey: string;
      rawPayloadJson: { punchDate: string; punchTime: string; note?: string };
      createdByUserId: string;
    }> = [];

    const affectedEmployeeIds = new Set<string>();
    const affectedDates = new Set<string>();

    for (const row of dto.rows) {
      const empId = empIdByCode.get(row.employeeCode.toUpperCase());
      if (!empId) continue;
      const punchUtc = new Date(row.punchTimeUtc);
      const dedupeKey = `${empId}::${punchUtc.toISOString()}::${row.punchType}`;
      toInsert.push({
        employeeId: empId,
        employeeCodeRaw: row.employeeCode.toUpperCase(),
        punchTimeUtc: punchUtc,
        punchType: row.punchType as AttendanceInOutState,
        verifyMode: AttendanceVerifyMode.IMPORT,
        source: AttendancePunchSource.MANUAL_IMPORT,
        sourceRef: `import:${correlationId}`,
        dedupeKey,
        rawPayloadJson: {
          punchDate: row.punchDate,
          punchTime: row.punchTime,
          ...(row.note ? { note: row.note } : {}),
        },
        createdByUserId: auth.userId,
      });
      affectedEmployeeIds.add(empId);
      affectedDates.add(row.punchDate);
      // Include prior date in case any row is an overnight shift checkout
      affectedDates.add(addDaysIsoDate(row.punchDate, -1));
    }

    if (toInsert.length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'No valid rows to import.',
      });
    }

    const insertRes = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceRawLog.createMany({
        data: toInsert,
        skipDuplicates: true,
      });
      await tx.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M03',
          action: 'CREATE',
          entityType: 'AttendanceImportBatch',
          correlationId,
          metadataJson: { insertedRawCount: created.count, employees: codes },
        },
      });
      return created;
    });

    const sortedDates = Array.from(affectedDates).sort();
    const minDate = sortedDates[0]!;
    const maxDate = sortedDates[sortedDates.length - 1]!;
    const processRes = await this.attendanceService.processRangeInternal({
      from: minDate,
      to: maxDate,
      employeeIds: Array.from(affectedEmployeeIds),
      nowUtc: new Date(),
    });

    this.sseService.emit({ module: 'M03', event: 'attendance.import.committed' });
    return {
      insertedRawCount: insertRes.count,
      processedDailyCount: processRes.processedCount,
      affectedDates: sortedDates,
    };
  }
}

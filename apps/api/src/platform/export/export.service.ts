import { Inject, Injectable } from '@nestjs/common';
import { formatVientianeTimestamp, getDictionary } from '@moffice/config';
import type { Locale, ModuleCode } from '@moffice/types';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthContext } from '../security/auth.decorators';
import { formatFilterScopeSummary, sanitizeSpreadsheetCell } from './export-sanitizer.util';

export interface ExportColumnDef<T> {
  headerLo: string;
  headerEn: string;
  width?: number;
  value: (row: T) => string | number | boolean | null | undefined;
}

@Injectable()
export class ExportService {
  private readonly laoFontPath: string | null;
  private readonly laoBoldFontPath: string | null;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    this.laoFontPath = this.resolveFontPath(
      '@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf',
    );
    this.laoBoldFontPath = this.resolveFontPath(
      '@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf',
    );
  }

  hasLaoPdfFont(): boolean {
    return Boolean(this.laoFontPath);
  }

  async generateExport<T>(params: {
    auth: AuthContext;
    moduleCode: ModuleCode;
    format: 'xlsx' | 'pdf';
    locale: Locale;
    titleLo: string;
    titleEn: string;
    filters: Record<string, unknown>;
    rows: T[];
    columns: Array<ExportColumnDef<T>>;
    correlationId: string;
    filterScopeText?: string;
    pdfMaxColumns?: number;
  }): Promise<{ buffer: Buffer; mimeType: string; fileName: string; exportLogId: string }> {
    const title = params.locale === 'lo' ? params.titleLo : params.titleEn;
    const timestamp = formatVientianeTimestamp(new Date().toISOString(), params.locale);
    const scopeSummary =
      params.filterScopeText ?? formatFilterScopeSummary(params.filters, params.locale);

    const [exportLog] = await this.prisma.$transaction([
      this.prisma.exportLog.create({
        data: {
          userId: params.auth.userId,
          moduleCode: params.moduleCode,
          format: params.format,
          filtersJson: params.filters as never,
          rowCount: params.rows.length,
          correlationId: params.correlationId,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: params.auth.userId,
          actorRole: params.auth.roleCodes[0] ?? null,
          moduleCode: params.moduleCode,
          action: 'EXPORT',
          entityType: 'ExportReport',
          correlationId: params.correlationId,
          metadataJson: {
            format: params.format,
            rowCount: params.rows.length,
            filters: params.filters,
          } as never,
        },
      }),
    ]);

    if (params.format === 'xlsx') {
      const buffer = await this.buildXlsx(
        title,
        timestamp,
        scopeSummary,
        params.locale,
        params.rows,
        params.columns,
      );
      return {
        buffer,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: `moffice-${params.moduleCode.toLowerCase()}-${Date.now()}.xlsx`,
        exportLogId: exportLog.id,
      };
    }

    const buffer = await this.buildPdf(
      title,
      timestamp,
      scopeSummary,
      params.locale,
      params.rows,
      params.columns,
      params.pdfMaxColumns ?? 7,
    );
    return {
      buffer,
      mimeType: 'application/pdf',
      fileName: `moffice-${params.moduleCode.toLowerCase()}-${Date.now()}.pdf`,
      exportLogId: exportLog.id,
    };
  }

  private async buildXlsx<T>(
    title: string,
    generatedAt: string,
    scopeSummary: string,
    locale: Locale,
    rows: T[],
    columns: Array<ExportColumnDef<T>>,
  ): Promise<Buffer> {
    const dict = getDictionary(locale);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'M-Office LHSE';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Export');
    const brandTitle =
      locale === 'lo'
        ? `M-Office · ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE) — ${title}`
        : `M-Office · Lao State Enterprise Holding (LHSE) — ${title}`;
    const titleRow = sheet.addRow([brandTitle]);
    titleRow.font = { bold: true, size: 13, color: { argb: 'FF10233F' } };

    const scopeLabel = locale === 'lo' ? 'ຂອບເຂດຂໍ້ມູນ' : 'Filter Scope';
    const metaRow = sheet.addRow([
      `${scopeLabel}: ${scopeSummary} | ${dict.app.lastUpdated}: ${generatedAt} (Asia/Vientiane)`,
    ]);
    metaRow.font = { size: 10, color: { argb: 'FF475569' } };
    sheet.addRow([]);

    const headerRow = sheet.addRow(
      columns.map((c) => sanitizeSpreadsheetCell(locale === 'lo' ? c.headerLo : c.headerEn)),
    );
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF10233F' },
      };
    });

    for (const row of rows) {
      sheet.addRow(columns.map((c) => sanitizeSpreadsheetCell(c.value(row))));
    }

    columns.forEach((col, idx) => {
      sheet.getColumn(idx + 1).width = col.width ?? 22;
    });

    const out = await workbook.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  private async buildPdf<T>(
    title: string,
    generatedAt: string,
    scopeSummary: string,
    locale: Locale,
    rows: T[],
    columns: Array<ExportColumnDef<T>>,
    maxColumnsCount: number,
  ): Promise<Buffer> {
    const dict = getDictionary(locale);
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 36,
        bufferPages: true,
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (this.laoFontPath) {
        doc.registerFont('NotoLao', this.laoFontPath);
      }
      if (this.laoBoldFontPath) {
        doc.registerFont('NotoLaoBold', this.laoBoldFontPath);
      }

      const regularFont = this.laoFontPath ? 'NotoLao' : 'Helvetica';
      const boldFont = this.laoBoldFontPath ? 'NotoLaoBold' : 'Helvetica-Bold';

      const brandName =
        locale === 'lo'
          ? 'M-Office · ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE)'
          : 'M-Office · Lao State Enterprise Holding (LHSE)';
      const scopeLabel = locale === 'lo' ? 'ຂອບເຂດຂໍ້ມູນ' : 'Filter Scope';

      doc.font(boldFont).fontSize(13).fillColor('#0057B8').text(brandName);
      doc.font(boldFont).fontSize(11).fillColor('#10233F').text(title);
      doc
        .font(regularFont)
        .fontSize(8.5)
        .fillColor('#475569')
        .text(
          `${scopeLabel}: ${scopeSummary}  |  ${dict.app.lastUpdated}: ${generatedAt} (Asia/Vientiane)`,
        );
      doc.moveDown(0.6);

      const maxCols = columns.slice(0, Math.max(1, maxColumnsCount));
      const tableWidth = doc.page.width - 72;
      const colWidth = tableWidth / maxCols.length;

      const drawHeaderBand = (topY: number): number => {
        doc.rect(36, topY, tableWidth, 22).fill('#10233F');
        doc.font(boldFont).fontSize(8).fillColor('#FFFFFF');
        maxCols.forEach((col, idx) => {
          const label = locale === 'lo' ? col.headerLo : col.headerEn;
          doc.text(label, 40 + idx * colWidth, topY + 6, {
            width: colWidth - 8,
            ellipsis: true,
            lineBreak: false,
          });
        });
        return topY + 24;
      };

      let y = drawHeaderBand(doc.y);
      doc.font(regularFont).fontSize(8).fillColor('#0F172A');
      for (const row of rows.slice(0, 600)) {
        if (y > doc.page.height - 56) {
          doc.addPage();
          y = drawHeaderBand(36);
          doc.font(regularFont).fontSize(8).fillColor('#0F172A');
        }
        maxCols.forEach((col, idx) => {
          const val = col.value(row);
          doc.text(
            val === null || val === undefined || val === '' ? '-' : String(val),
            40 + idx * colWidth,
            y + 4,
            {
              width: colWidth - 8,
              ellipsis: true,
              lineBreak: false,
            },
          );
        });
        y += 17;
      }

      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i += 1) {
        doc.switchToPage(range.start + i);
        const footerY = doc.page.height - 28;
        doc
          .moveTo(36, footerY - 6)
          .lineTo(doc.page.width - 36, footerY - 6)
          .lineWidth(0.5)
          .strokeColor('#CBD5E1')
          .stroke();

        const footerLeft =
          locale === 'lo'
            ? `M-Office LHSE · ${generatedAt} (Asia/Vientiane)`
            : `M-Office LHSE · ${generatedAt} (Asia/Vientiane)`;
        const footerRight =
          locale === 'lo' ? `ໜ້າ ${i + 1} / ${range.count}` : `Page ${i + 1} of ${range.count}`;

        doc.font(regularFont).fontSize(8).fillColor('#64748B');
        doc.text(footerLeft, 36, footerY, { lineBreak: false });
        doc.text(footerRight, doc.page.width - 150, footerY, {
          width: 114,
          align: 'right',
          lineBreak: false,
        });
      }

      doc.end();
    });
  }

  private resolveFontPath(pkgSubPath: string): string | null {
    try {
      const resolved = require.resolve(pkgSubPath);
      if (fs.existsSync(resolved)) return resolved;
    } catch {
      const fallback = path.resolve(process.cwd(), 'node_modules', pkgSubPath);
      if (fs.existsSync(fallback)) return fallback;
    }
    return null;
  }
}

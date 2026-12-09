import { describe, expect, it } from 'vitest';
import { createReportScheduleSchema, reportPreviewQuerySchema, reportRunSchema } from './index';

describe('Phase 18 Reports & Analytics validation schemas', () => {
  it('validates reportPreviewQuerySchema and reportRunSchema options cleanly', () => {
    const preview = reportPreviewQuerySchema.parse({
      templateCode: 'RPT-ATT-DAILY',
      from: '2026-11-01',
      to: '2026-11-30',
      columns: ['attendanceDate', 'employeeCode', 'status'],
      groupBy: 'status',
      sortBy: 'attendanceDate',
      sortDir: 'asc',
      page: '2',
      pageSize: '25',
    });
    expect(preview.templateCode).toBe('RPT-ATT-DAILY');
    expect(preview.page).toBe(2);

    const run = reportRunSchema.parse({
      templateCode: 'RPT-DOC-REGISTER',
      format: 'PDF',
      locale: 'lo',
      mode: 'BACKGROUND',
    });
    expect(run.mode).toBe('BACKGROUND');
    expect(run.format).toBe('PDF');
  });

  it('enforces weekly/monthly schedule requirements and valid HH:mm time', () => {
    expect(() =>
      createReportScheduleSchema.parse({
        templateCode: 'RPT-HR-DIRECTORY',
        titleLo: 'ລາຍງານປະຈຳອາທິດ',
        titleEn: 'Weekly HR Summary',
        frequency: 'WEEKLY',
        timeLocal: '08:30',
        recipientUserIds: ['00000000-0000-0000-0000-000000000001'],
      }),
    ).toThrow();

    expect(() =>
      createReportScheduleSchema.parse({
        templateCode: 'RPT-HR-DIRECTORY',
        titleLo: 'ລາຍງານປະຈຳອາທິດ',
        titleEn: 'Weekly HR Summary',
        frequency: 'DAILY',
        timeLocal: '25:99',
        recipientUserIds: ['00000000-0000-0000-0000-000000000001'],
      }),
    ).toThrow();

    const validMonthly = createReportScheduleSchema.parse({
      templateCode: 'RPT-ATT-TIMESHEET',
      titleLo: 'ສະຫຼຸບໂມງວຽກປະຈຳເດືອນ',
      titleEn: 'Monthly Timesheet Schedule',
      frequency: 'MONTHLY',
      dayOfMonth: 1,
      timeLocal: '07:30',
      format: 'XLSX',
      locale: 'lo',
      recipientUserIds: ['00000000-0000-0000-0000-000000000001'],
    });
    expect(validMonthly.dayOfMonth).toBe(1);
    expect(validMonthly.timeLocal).toBe('07:30');
  });
});

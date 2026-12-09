import { describe, expect, it } from 'vitest';
import { formatFilterScopeSummary, sanitizeSpreadsheetCell } from './export-sanitizer.util';

describe('export-sanitizer.util', () => {
  it('neutralizes formula injection payloads starting with =, +, -, @, tab, or CR', () => {
    expect(sanitizeSpreadsheetCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeSpreadsheetCell('+1+2')).toBe("'+1+2");
    expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeSpreadsheetCell('\r=1+1')).toBe("'\r=1+1");
    expect(sanitizeSpreadsheetCell('  =HYPERLINK("http://evil")')).toBe(
      '\'  =HYPERLINK("http://evil")',
    );
  });

  it('preserves safe numbers, booleans, Lao Unicode text, and regular strings verbatim', () => {
    expect(sanitizeSpreadsheetCell(42)).toBe(42);
    expect(sanitizeSpreadsheetCell(-15.5)).toBe(-15.5);
    expect(sanitizeSpreadsheetCell(Number.NaN)).toBe('');
    expect(sanitizeSpreadsheetCell(true)).toBe('TRUE');
    expect(sanitizeSpreadsheetCell(null)).toBe('');
    expect(sanitizeSpreadsheetCell('ພະນັກງານ ທົດສອບ')).toBe('ພະນັກງານ ທົດສອບ');
    expect(sanitizeSpreadsheetCell('EMP-001')).toBe('EMP-001');
  });

  it('formats bilingual filter scope summary deterministically', () => {
    expect(formatFilterScopeSummary({}, 'lo')).toContain('ທັງໝົດ');
    expect(formatFilterScopeSummary({}, 'en')).toBe('All Permitted Scope');
    expect(
      formatFilterScopeSummary(
        { from: '2026-11-01', to: '2026-11-30', department: 'DEPT_01', empty: '' },
        'en',
      ),
    ).toBe('from=2026-11-01 | to=2026-11-30 | department=DEPT_01');
  });
});

import type { Locale } from '@moffice/types';

const FORMULA_INJECTION_PREFIX_RE = /^(?:[\s\u00A0]*[=+\-@]|[\t\r])/;

/**
 * Neutralizes spreadsheet CSV/Excel formula injection (DDE / formula execution)
 * by prefixing potentially dangerous leading trigger characters with `'`.
 */
export function sanitizeSpreadsheetCell(
  val: string | number | boolean | null | undefined,
): string | number {
  if (val === null || val === undefined) {
    return '';
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : '';
  }
  if (typeof val === 'boolean') {
    return val ? 'TRUE' : 'FALSE';
  }
  const str = String(val);
  if (str.length === 0) {
    return '';
  }
  if (FORMULA_INJECTION_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Renders a concise bilingual summary of applied filter scope parameters
 * for auditability inside exported Excel sheets, PDF headers, and print sheets.
 */
export function formatFilterScopeSummary(filters: Record<string, unknown>, locale: Locale): string {
  const parts: string[] = [];
  for (const [key, raw] of Object.entries(filters)) {
    if (raw === null || raw === undefined || raw === '') continue;
    if (Array.isArray(raw)) {
      if (raw.length === 0) continue;
      parts.push(`${key}=[${raw.join(',')}]`);
      continue;
    }
    if (typeof raw === 'object') continue;
    parts.push(`${key}=${String(raw)}`);
  }

  if (parts.length === 0) {
    return locale === 'lo' ? 'ທັງໝົດ (ຕາມຂອບເຂດສິດທິ)' : 'All Permitted Scope';
  }
  return parts.join(' | ');
}

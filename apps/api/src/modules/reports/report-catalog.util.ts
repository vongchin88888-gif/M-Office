import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type {
  Locale,
  ReportColumnDefDto,
  ReportGroupSummaryRowDto,
  ReportScheduleFrequencyDto,
} from '@moffice/types';
import type { AuthContext } from '../../platform/security/auth.decorators';

export function resolvePermittedColumns(params: {
  allColumns: ReportColumnDefDto[];
  defaultColumns: string[];
  requestedColumnIds?: string[] | null;
  auth: AuthContext;
  isSuperAdmin: boolean;
}): {
  permittedColumns: ReportColumnDefDto[];
  selectedColumns: ReportColumnDefDto[];
} {
  const isPermitted = (col: ReportColumnDefDto): boolean => {
    if (!col.requiredPermission) return true;
    return params.isSuperAdmin || params.auth.permissionMap.has(col.requiredPermission);
  };

  const colMap = new Map(params.allColumns.map((c) => [c.id, c]));
  const permittedColumns = params.allColumns.filter(isPermitted);

  const requested = params.requestedColumnIds?.filter(Boolean);
  if (requested && requested.length > 0) {
    const selectedColumns: ReportColumnDefDto[] = [];
    const seen = new Set<string>();
    for (const colId of requested) {
      if (seen.has(colId)) continue;
      seen.add(colId);
      const col = colMap.get(colId);
      if (!col) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: `Unknown report column: ${colId}`,
        });
      }
      if (!isPermitted(col)) {
        throw new ForbiddenException({
          code: 'RBAC_PERMISSION_DENIED',
          message: `Column "${colId}" requires permission ${col.requiredPermission}.`,
        });
      }
      selectedColumns.push(col);
    }
    return { permittedColumns, selectedColumns };
  }

  const defaultSet = new Set(params.defaultColumns);
  const selectedColumns = permittedColumns.filter((c) => defaultSet.has(c.id));
  return {
    permittedColumns,
    selectedColumns: selectedColumns.length > 0 ? selectedColumns : permittedColumns,
  };
}

export function applyGroupingSortingAndTotals(params: {
  rows: Array<Record<string, string | number | boolean | null>>;
  columns: ReportColumnDefDto[];
  q?: string;
  groupBy?: string | null;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page: number;
  pageSize: number;
}): {
  filteredRows: Array<Record<string, string | number | boolean | null>>;
  pagedRows: Array<Record<string, string | number | boolean | null>>;
  totals: { rowCount: number; numericSums: Record<string, number> };
  groupedSummary: ReportGroupSummaryRowDto[];
  resolvedSortBy: string;
  resolvedGroupBy: string | null;
} {
  const needle = params.q?.trim().toLowerCase() ?? '';
  const visibleColIds = params.columns.map((c) => c.id);

  const filteredRows = needle
    ? params.rows.filter((row) =>
        visibleColIds.some((colId) => {
          const val = row[colId];
          return val !== null && val !== undefined && String(val).toLowerCase().includes(needle);
        }),
      )
    : [...params.rows];

  const numericCols = params.columns.filter((c) => c.type === 'number').map((c) => c.id);

  const numericSums: Record<string, number> = {};
  for (const colId of numericCols) {
    numericSums[colId] = 0;
  }
  for (const r of filteredRows) {
    for (const colId of numericCols) {
      const n = Number(r[colId]);
      if (Number.isFinite(n)) {
        numericSums[colId] = Number(((numericSums[colId] ?? 0) + n).toFixed(2));
      }
    }
  }

  const validColSet = new Set(visibleColIds);
  const resolvedGroupBy = params.groupBy && validColSet.has(params.groupBy) ? params.groupBy : null;
  const groupMap = new Map<string, { count: number; numericSums: Record<string, number> }>();

  if (resolvedGroupBy) {
    for (const r of filteredRows) {
      const rawKey = r[resolvedGroupBy];
      const groupKey =
        rawKey === null || rawKey === undefined || rawKey === '' ? '-' : String(rawKey);
      const entry = groupMap.get(groupKey) ?? {
        count: 0,
        numericSums: Object.fromEntries(numericCols.map((c) => [c, 0])),
      };
      entry.count += 1;
      for (const colId of numericCols) {
        const n = Number(r[colId]);
        if (Number.isFinite(n)) {
          entry.numericSums[colId] = Number(((entry.numericSums[colId] ?? 0) + n).toFixed(2));
        }
      }
      groupMap.set(groupKey, entry);
    }
  }

  const groupedSummary: ReportGroupSummaryRowDto[] = Array.from(groupMap.entries())
    .map(([groupKey, entry]) => ({
      groupKey,
      count: entry.count,
      numericSums: entry.numericSums,
    }))
    .sort((a, b) => b.count - a.count || a.groupKey.localeCompare(b.groupKey));

  const resolvedSortBy =
    params.sortBy && validColSet.has(params.sortBy)
      ? params.sortBy
      : (params.columns[0]?.id ?? 'id');
  const sortColMeta = params.columns.find((c) => c.id === resolvedSortBy);
  const dir = params.sortDir === 'asc' ? 1 : -1;

  filteredRows.sort((a, b) => {
    const av = a[resolvedSortBy];
    const bv = b[resolvedSortBy];
    if (sortColMeta?.type === 'number') {
      const an = Number(av ?? 0);
      const bn = Number(bv ?? 0);
      return (an - bn) * dir;
    }
    return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
  });

  const start = Math.max(0, (params.page - 1) * params.pageSize);
  const pagedRows = filteredRows.slice(start, start + params.pageSize);

  return {
    filteredRows,
    pagedRows,
    totals: {
      rowCount: filteredRows.length,
      numericSums,
    },
    groupedSummary,
    resolvedSortBy,
    resolvedGroupBy,
  };
}

/**
 * Computes next UTC execution timestamp from an Asia/Vientiane (UTC+7) schedule rule.
 */
export function computeNextRunUtc(
  input: {
    frequency: ReportScheduleFrequencyDto;
    dayOfWeek?: number | null;
    dayOfMonth?: number | null;
    timeLocal: string;
  },
  fromNow: Date = new Date(),
): Date {
  const [hhStr = '08', mmStr = '00'] = input.timeLocal.split(':');
  const hh = Number(hhStr);
  const mm = Number(mmStr);

  // Convert now into Asia/Vientiane local calendar parts (+7h offset)
  const ICT_OFFSET_MS = 7 * 3600_000;
  const nowIctMs = fromNow.getTime() + ICT_OFFSET_MS;
  const ictRef = new Date(nowIctMs);

  const makeUtcFromIctYmdHm = (y: number, m0: number, d: number) =>
    new Date(Date.UTC(y, m0, d, hh, mm, 0, 0) - ICT_OFFSET_MS);

  const y = ictRef.getUTCFullYear();
  const m0 = ictRef.getUTCMonth();
  const d = ictRef.getUTCDate();

  if (input.frequency === 'DAILY') {
    let candidate = makeUtcFromIctYmdHm(y, m0, d);
    if (candidate.getTime() <= fromNow.getTime()) {
      candidate = makeUtcFromIctYmdHm(y, m0, d + 1);
    }
    return candidate;
  }

  if (input.frequency === 'WEEKLY') {
    const targetDow = Math.max(0, Math.min(6, input.dayOfWeek ?? 1));
    const currentDow = ictRef.getUTCDay();
    let deltaDays = (targetDow - currentDow + 7) % 7;
    let candidate = makeUtcFromIctYmdHm(y, m0, d + deltaDays);
    if (candidate.getTime() <= fromNow.getTime()) {
      deltaDays += 7;
      candidate = makeUtcFromIctYmdHm(y, m0, d + deltaDays);
    }
    return candidate;
  }

  // MONTHLY (dayOfMonth clamped 1..28)
  const targetDom = Math.max(1, Math.min(28, input.dayOfMonth ?? 1));
  let candidate = makeUtcFromIctYmdHm(y, m0, targetDom);
  if (candidate.getTime() <= fromNow.getTime()) {
    candidate = makeUtcFromIctYmdHm(y, m0 + 1, targetDom);
  }
  return candidate;
}

export function buildFilterScopeText(params: {
  locale: Locale;
  appliedScope: string;
  departmentCode?: string | null;
  from?: string | null;
  to?: string | null;
  groupBy?: string | null;
  q?: string | null;
}): string {
  const pieces: string[] = [`Scope=${params.appliedScope}`];
  if (params.departmentCode) pieces.push(`Dept=${params.departmentCode}`);
  if (params.from || params.to) pieces.push(`Date=${params.from ?? '*'}..${params.to ?? '*'}`);
  if (params.groupBy) pieces.push(`Group=${params.groupBy}`);
  if (params.q) pieces.push(`Query="${params.q}"`);
  return pieces.join(' | ');
}

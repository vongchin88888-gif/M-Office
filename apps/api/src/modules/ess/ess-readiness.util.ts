import type { EssActivityRowDto, EssModuleReadinessDto, ModuleCode } from '@moffice/types';

export function buildEssModuleReadiness(
  moduleCode: 'M04' | 'M08' | 'M09' | 'M11',
): EssModuleReadinessDto {
  const openQuestionsByModule: Record<'M04' | 'M08' | 'M09' | 'M11', string[]> = {
    M04: ['OQ-LV-01', 'OQ-LV-02', 'OQ-LV-03', 'OQ-LV-04'],
    M08: ['OQ-AST-01'],
    M09: [],
    M11: ['OQ-NOTIF-01'],
  };

  const implemented = moduleCode === 'M09';
  return {
    moduleCode,
    moduleImplemented: implemented,
    pendingOpenQuestions: openQuestionsByModule[moduleCode],
    statusCode: implemented ? 'ACTIVE' : 'AWAITING_DOMAIN_PHASE',
  };
}

export function maskSensitiveEssValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

export function filterAndPaginateEssActivity(
  rows: EssActivityRowDto[],
  params: {
    from?: string;
    to?: string;
    sourceModule?: ModuleCode;
    q?: string;
    sortBy: 'dateLocal' | 'sourceModule' | 'referenceCode' | 'status';
    sortDir: 'asc' | 'desc';
    page: number;
    pageSize: number;
  },
): {
  items: EssActivityRowDto[];
  total: number;
  page: number;
  pageSize: number;
} {
  let filtered = rows;

  if (params.from) {
    filtered = filtered.filter((r) => r.dateLocal >= params.from!);
  }
  if (params.to) {
    filtered = filtered.filter((r) => r.dateLocal <= params.to!);
  }
  if (params.sourceModule) {
    filtered = filtered.filter((r) => r.sourceModule === params.sourceModule);
  }
  if (params.q && params.q.trim()) {
    const q = params.q.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.referenceCode.toLowerCase().includes(q) ||
        r.titleLo.toLowerCase().includes(q) ||
        r.titleEn.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q),
    );
  }

  const dir = params.sortDir === 'asc' ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    const valA = a[params.sortBy] ?? '';
    const valB = b[params.sortBy] ?? '';
    return valA.localeCompare(valB) * dir;
  });

  const total = sorted.length;
  const start = (params.page - 1) * params.pageSize;
  const items = sorted.slice(start, start + params.pageSize);
  return {
    items,
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

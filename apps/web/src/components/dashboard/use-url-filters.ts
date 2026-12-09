'use client';

import * as React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export interface DashboardFilterState {
  departmentId: string;
  from: string;
  to: string;
  search: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  page: number;
  crossFilterKey: string;
  crossFilterValue: string;
}

export function useUrlDashboardFilters(
  defaults: { sortBy?: string; sortDir?: 'asc' | 'desc' } = {},
) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const filters: DashboardFilterState = React.useMemo(
    () => ({
      departmentId: searchParams.get('departmentId') ?? '',
      from: searchParams.get('from') ?? '',
      to: searchParams.get('to') ?? '',
      search: searchParams.get('search') ?? '',
      sortBy: searchParams.get('sortBy') ?? defaults.sortBy ?? 'createdAt',
      sortDir: searchParams.get('sortDir') === 'asc' ? 'asc' : (defaults.sortDir ?? 'desc'),
      page: Math.max(1, Number(searchParams.get('page') ?? '1') || 1),
      crossFilterKey: searchParams.get('crossFilterKey') ?? '',
      crossFilterValue: searchParams.get('crossFilterValue') ?? '',
    }),
    [searchParams, defaults.sortBy, defaults.sortDir],
  );

  const updateFilters = React.useCallback(
    (patch: Partial<DashboardFilterState>) => {
      const next = new URLSearchParams(searchParams.toString());
      const merged: DashboardFilterState = {
        ...filters,
        ...patch,
      };

      const setOrDelete = (k: string, val: string) => {
        if (val) next.set(k, val);
        else next.delete(k);
      };

      setOrDelete('departmentId', merged.departmentId);
      setOrDelete('from', merged.from);
      setOrDelete('to', merged.to);
      setOrDelete('search', merged.search.trim());
      setOrDelete('crossFilterKey', merged.crossFilterKey);
      setOrDelete('crossFilterValue', merged.crossFilterValue);

      if (merged.sortBy && merged.sortBy !== (defaults.sortBy ?? 'createdAt')) {
        next.set('sortBy', merged.sortBy);
      } else {
        next.delete('sortBy');
      }
      if (merged.sortDir !== (defaults.sortDir ?? 'desc')) {
        next.set('sortDir', merged.sortDir);
      } else {
        next.delete('sortDir');
      }
      if (merged.page > 1) {
        next.set('page', String(merged.page));
      } else {
        next.delete('page');
      }

      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [filters, searchParams, pathname, router, defaults.sortBy, defaults.sortDir],
  );

  const resetAllFilters = React.useCallback(() => {
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  return { filters, updateFilters, resetAllFilters };
}

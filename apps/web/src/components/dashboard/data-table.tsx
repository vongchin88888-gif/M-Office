'use client';

import * as React from 'react';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import {
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  Input,
  SkeletonLoader,
} from '@moffice/ui';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { useAppContext } from '@/components/app-context';

export interface DataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  searchValue?: string;
  onSearchChange?: (nextSearch: string) => void;
  searchPlaceholder?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  onSortChange?: (columnId: string, nextDir: 'asc' | 'desc') => void;
  sortableColumnIds?: string[];
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  toolbarExtra?: React.ReactNode;
}

export function DataTable<TData>({
  data,
  columns,
  page,
  pageSize,
  total,
  onPageChange,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  sortBy,
  sortDir = 'desc',
  onSortChange,
  sortableColumnIds = [],
  isLoading = false,
  error = null,
  onRetry,
  toolbarExtra,
}: DataTableProps<TData>) {
  const { locale, t } = useAppContext();

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const numFormat = React.useMemo(
    () => new Intl.NumberFormat(locale === 'lo' ? 'lo-LA' : 'en-US'),
    [locale],
  );

  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        {onSearchChange || toolbarExtra ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {onSearchChange ? (
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <Input
                  value={searchValue ?? ''}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder ?? t.components.table.searchPlaceholder}
                  aria-label={searchPlaceholder ?? t.components.table.searchPlaceholder}
                  className="pl-9"
                />
              </div>
            ) : (
              <div />
            )}
            {toolbarExtra ? (
              <div className="flex flex-wrap items-center gap-2">{toolbarExtra}</div>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <ErrorState
            title={t.components.states.errorTitle}
            description={error}
            retryLabel={t.components.states.retryButton}
            onRetry={onRetry}
          />
        ) : isLoading ? (
          <SkeletonLoader variant="table" rows={5} className="border-0 p-0 shadow-none" />
        ) : data.length === 0 ? (
          <EmptyState
            title={t.components.table.noRowsTitle}
            description={t.components.table.noRowsDesc}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr
                    key={hg.id}
                    className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500"
                  >
                    {hg.headers.map((header) => {
                      const canSort =
                        Boolean(onSortChange) && sortableColumnIds.includes(header.column.id);
                      const isSorted = sortBy === header.column.id;
                      const nextDir: 'asc' | 'desc' =
                        isSorted && sortDir === 'asc' ? 'desc' : 'asc';

                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={
                            isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                          }
                          className="py-2.5 pr-4 whitespace-nowrap font-semibold"
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={() => onSortChange?.(header.column.id, nextDir)}
                              title={t.components.table.sortColumnHint}
                              className="inline-flex items-center gap-1 hover:text-[#0057B8] dark:hover:text-[#0EA5E9] cursor-pointer"
                            >
                              <span>
                                {flexRender(header.column.columnDef.header, header.getContext())}
                              </span>
                              {isSorted ? (
                                sortDir === 'asc' ? (
                                  <ArrowUp className="h-3.5 w-3.5 text-[#0057B8]" />
                                ) : (
                                  <ArrowDown className="h-3.5 w-3.5 text-[#0057B8]" />
                                )
                              ) : (
                                <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
                              )}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-slate-100 dark:border-slate-800/60 last:border-0 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="py-3 pr-4 align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {t.components.table.showingPrefix} {numFormat.format(data.length)}{' '}
            {t.components.table.ofLabel} {numFormat.format(total)} {t.components.table.itemsLabel} ·{' '}
            {t.app.pageOf} {numFormat.format(page)} / {numFormat.format(totalPages)}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              {t.app.previous}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
            >
              {t.app.next}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

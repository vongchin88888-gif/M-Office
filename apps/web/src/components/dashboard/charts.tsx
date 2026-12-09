'use client';

import * as React from 'react';
import type * as echarts from 'echarts';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  SkeletonLoader,
  cn,
} from '@moffice/ui';
import { useAppContext } from '@/components/app-context';
import { EChartPanel } from '@/components/echart-panel';
import {
  buildAreaChartOption,
  buildBarChartOption,
  buildCalendarHeatmapChartOption,
  buildDonutChartOption,
  buildGaugeChartOption,
  buildHeatmapChartOption,
  buildLineChartOption,
  buildStackedBarChartOption,
  type NamedSeries,
} from './chart-options';

export interface InteractiveChartProps {
  title: string;
  subtitle?: string;
  option: echarts.EChartsOption;
  height?: number;
  loading?: boolean;
  isEmpty?: boolean;
  emptyLabel?: string;
  activeFilterBadge?: string | null;
  clickHint?: string;
  onPointClick?: (params: { name: string; seriesName?: string; dataIndex: number }) => void;
  className?: string;
}

export function InteractiveChart({
  title,
  subtitle,
  option,
  height = 280,
  loading = false,
  isEmpty = false,
  emptyLabel,
  activeFilterBadge,
  clickHint,
  onPointClick,
  className,
}: InteractiveChartProps) {
  const { t } = useAppContext();

  if (loading) {
    return <SkeletonLoader variant="chart" className={className} />;
  }

  return (
    <Card className={cn(activeFilterBadge && 'ring-2 ring-[#0EA5E9] border-[#0057B8]', className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-1">
        <div className="min-w-0">
          <CardTitle className="truncate text-sm font-semibold">{title}</CardTitle>
          {subtitle ? (
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          ) : null}
        </div>
        {activeFilterBadge ? (
          <span className="shrink-0 rounded-full bg-sky-100 dark:bg-sky-900/60 px-2.5 py-0.5 text-[11px] font-semibold text-[#0057B8] dark:text-sky-300">
            {activeFilterBadge}
          </span>
        ) : null}
      </CardHeader>
      <CardContent>
        {isEmpty ? (
          <EmptyState title={emptyLabel ?? t.components.states.emptyTitle} className="my-2 py-8" />
        ) : (
          <div role="img" aria-label={title}>
            <EChartPanel option={option} height={height} onPointClick={onPointClick} />
          </div>
        )}
        {onPointClick && !isEmpty ? (
          <p className="mt-1 text-center text-[11px] text-slate-400 dark:text-slate-500">
            {clickHint ?? t.components.charts.clickHint}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

interface BaseChartProps {
  title: string;
  subtitle?: string;
  height?: number;
  loading?: boolean;
  activeFilterBadge?: string | null;
  onPointClick?: (params: { name: string; seriesName?: string; dataIndex: number }) => void;
  className?: string;
}

export function LineChart({
  categories,
  series,
  smooth = true,
  ...base
}: BaseChartProps & { categories: string[]; series: NamedSeries[]; smooth?: boolean }) {
  const option = React.useMemo(
    () => buildLineChartOption({ categories, series, smooth }),
    [categories, series, smooth],
  );
  return (
    <InteractiveChart
      {...base}
      option={option}
      isEmpty={categories.length === 0 || series.length === 0}
    />
  );
}

export function AreaChart({
  categories,
  series,
  ...base
}: BaseChartProps & { categories: string[]; series: NamedSeries[] }) {
  const option = React.useMemo(
    () => buildAreaChartOption({ categories, series }),
    [categories, series],
  );
  return (
    <InteractiveChart
      {...base}
      option={option}
      isEmpty={categories.length === 0 || series.length === 0}
    />
  );
}

export function BarChart({
  categories,
  data,
  horizontal = false,
  ...base
}: BaseChartProps & {
  categories: string[];
  data: Array<{ name: string; value: number; color?: string }>;
  horizontal?: boolean;
}) {
  const option = React.useMemo(
    () => buildBarChartOption({ categories, data, horizontal }),
    [categories, data, horizontal],
  );
  return <InteractiveChart {...base} option={option} isEmpty={data.length === 0} />;
}

export function StackedBarChart({
  categories,
  series,
  ...base
}: BaseChartProps & { categories: string[]; series: NamedSeries[] }) {
  const option = React.useMemo(
    () => buildStackedBarChartOption({ categories, series }),
    [categories, series],
  );
  return (
    <InteractiveChart
      {...base}
      option={option}
      isEmpty={categories.length === 0 || series.length === 0}
    />
  );
}

export function DonutChart({
  data,
  ...base
}: BaseChartProps & {
  data: Array<{ name: string; value: number; color?: string }>;
}) {
  const option = React.useMemo(() => buildDonutChartOption({ data }), [data]);
  return (
    <InteractiveChart
      {...base}
      option={option}
      isEmpty={data.length === 0 || data.every((d) => d.value === 0)}
    />
  );
}

export function HeatmapChart({
  xLabels,
  yLabels,
  data,
  ...base
}: BaseChartProps & {
  xLabels: string[];
  yLabels: string[];
  data: Array<[number, number, number]>;
}) {
  const option = React.useMemo(
    () => buildHeatmapChartOption({ xLabels, yLabels, data }),
    [xLabels, yLabels, data],
  );
  return <InteractiveChart {...base} option={option} isEmpty={data.length === 0} />;
}

export function GaugeChart({
  value,
  metricLabel,
  unit = '%',
  ...base
}: BaseChartProps & { value: number; metricLabel: string; unit?: string }) {
  const option = React.useMemo(
    () => buildGaugeChartOption({ value, label: metricLabel, unit }),
    [value, metricLabel, unit],
  );
  return <InteractiveChart {...base} option={option} isEmpty={false} />;
}

export function CalendarHeatmapChart({
  range,
  data,
  ...base
}: BaseChartProps & {
  range: [string, string];
  data: Array<[string, number]>;
}) {
  const option = React.useMemo(
    () => buildCalendarHeatmapChartOption({ range, data }),
    [range, data],
  );
  return <InteractiveChart {...base} option={option} isEmpty={data.length === 0} />;
}

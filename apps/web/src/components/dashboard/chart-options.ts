import type * as echarts from 'echarts';

export const CHART_PALETTE = ['#0057B8', '#0EA5E9', '#10B981', '#F59E0B', '#E11D48', '#6366F1'];

export interface NamedSeries {
  name: string;
  data: number[];
  color?: string;
}

export function buildLineChartOption(input: {
  categories: string[];
  series: NamedSeries[];
  smooth?: boolean;
}): echarts.EChartsOption {
  return {
    color: CHART_PALETTE,
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0 },
    grid: { left: 40, right: 20, top: 20, bottom: 38, containLabel: true },
    xAxis: { type: 'category', data: input.categories },
    yAxis: { type: 'value', minInterval: 1 },
    series: input.series.map((s) => ({
      name: s.name,
      type: 'line',
      smooth: input.smooth ?? true,
      data: s.data,
      itemStyle: s.color ? { color: s.color } : undefined,
    })),
  };
}

export function buildAreaChartOption(input: {
  categories: string[];
  series: NamedSeries[];
}): echarts.EChartsOption {
  return {
    color: CHART_PALETTE,
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0 },
    grid: { left: 40, right: 20, top: 20, bottom: 38, containLabel: true },
    xAxis: { type: 'category', boundaryGap: false, data: input.categories },
    yAxis: { type: 'value', minInterval: 1 },
    series: input.series.map((s) => ({
      name: s.name,
      type: 'line',
      smooth: true,
      areaStyle: { opacity: 0.2 },
      data: s.data,
      itemStyle: s.color ? { color: s.color } : undefined,
    })),
  };
}

export function buildBarChartOption(input: {
  categories: string[];
  data: Array<{ name: string; value: number; color?: string }>;
  horizontal?: boolean;
}): echarts.EChartsOption {
  const valueAxis = { type: 'value' as const, minInterval: 1 };
  const categoryAxis = {
    type: 'category' as const,
    data: input.categories,
    axisLabel: { interval: 0, rotate: input.categories.length > 5 && !input.horizontal ? 20 : 0 },
  };

  return {
    color: CHART_PALETTE,
    tooltip: { trigger: 'axis' },
    grid: { left: 40, right: 24, top: 18, bottom: 32, containLabel: true },
    xAxis: input.horizontal ? valueAxis : categoryAxis,
    yAxis: input.horizontal ? categoryAxis : valueAxis,
    series: [
      {
        type: 'bar',
        data: input.data.map((item) => ({
          name: item.name,
          value: item.value,
          itemStyle: item.color ? { color: item.color, borderRadius: 6 } : { borderRadius: 6 },
        })),
      },
    ],
  };
}

export function buildStackedBarChartOption(input: {
  categories: string[];
  series: NamedSeries[];
}): echarts.EChartsOption {
  return {
    color: CHART_PALETTE,
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { bottom: 0 },
    grid: { left: 40, right: 20, top: 20, bottom: 38, containLabel: true },
    xAxis: { type: 'category', data: input.categories },
    yAxis: { type: 'value', minInterval: 1 },
    series: input.series.map((s) => ({
      name: s.name,
      type: 'bar',
      stack: 'total',
      emphasis: { focus: 'series' },
      data: s.data,
      itemStyle: s.color ? { color: s.color } : undefined,
    })),
  };
}

export function buildDonutChartOption(input: {
  data: Array<{ name: string; value: number; color?: string }>;
}): echarts.EChartsOption {
  return {
    color: CHART_PALETTE,
    tooltip: { trigger: 'item' },
    legend: { bottom: 0 },
    series: [
      {
        type: 'pie',
        radius: ['46%', '72%'],
        avoidLabelOverlap: true,
        label: { show: false },
        data: input.data.map((d) => ({
          name: d.name,
          value: d.value,
          itemStyle: d.color ? { color: d.color } : undefined,
        })),
      },
    ],
  };
}

export function buildHeatmapChartOption(input: {
  xLabels: string[];
  yLabels: string[];
  data: Array<[number, number, number]>;
}): echarts.EChartsOption {
  const maxVal = Math.max(1, ...input.data.map((d) => d[2]));
  return {
    tooltip: { position: 'top' },
    grid: { left: 60, right: 24, top: 16, bottom: 48, containLabel: true },
    xAxis: { type: 'category', data: input.xLabels, splitArea: { show: true } },
    yAxis: { type: 'category', data: input.yLabels, splitArea: { show: true } },
    visualMap: {
      min: 0,
      max: maxVal,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      inRange: { color: ['#E0F2FE', '#0EA5E9', '#0057B8', '#10233F'] },
    },
    series: [
      {
        type: 'heatmap',
        data: input.data,
        label: { show: true },
      },
    ],
  };
}

export function buildGaugeChartOption(input: {
  value: number;
  label: string;
  unit?: string;
}): echarts.EChartsOption {
  const bounded = Math.max(0, Math.min(100, input.value));
  return {
    tooltip: { formatter: `{b}: {c}${input.unit ?? '%'}` },
    series: [
      {
        type: 'gauge',
        startAngle: 200,
        endAngle: -20,
        min: 0,
        max: 100,
        progress: { show: true, width: 14, itemStyle: { color: '#0057B8' } },
        axisLine: { lineStyle: { width: 14 } },
        axisTick: { show: false },
        splitLine: { length: 8 },
        axisLabel: { distance: 18, fontSize: 10 },
        pointer: { show: false },
        title: { offsetCenter: [0, '35%'], fontSize: 12 },
        detail: {
          valueAnimation: true,
          fontSize: 24,
          fontWeight: 'bold',
          offsetCenter: [0, '-5%'],
          formatter: `{value}${input.unit ?? '%'}`,
        },
        data: [{ value: bounded, name: input.label }],
      },
    ],
  };
}

export function buildCalendarHeatmapChartOption(input: {
  range: [string, string];
  data: Array<[string, number]>;
}): echarts.EChartsOption {
  const maxVal = Math.max(1, ...input.data.map((d) => d[1]));
  return {
    tooltip: { position: 'top' },
    visualMap: {
      min: 0,
      max: maxVal,
      orient: 'horizontal',
      left: 'center',
      bottom: 4,
      inRange: { color: ['#DBEAFE', '#38BDF8', '#0057B8', '#10233F'] },
    },
    calendar: {
      top: 28,
      left: 36,
      right: 20,
      bottom: 48,
      cellSize: ['auto', 18],
      range: input.range,
      yearLabel: { show: false },
    },
    series: [
      {
        type: 'heatmap',
        coordinateSystem: 'calendar',
        data: input.data,
      },
    ],
  };
}

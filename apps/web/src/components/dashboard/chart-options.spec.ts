import { describe, expect, it } from 'vitest';
import {
  buildAreaChartOption,
  buildBarChartOption,
  buildCalendarHeatmapChartOption,
  buildDonutChartOption,
  buildGaugeChartOption,
  buildHeatmapChartOption,
  buildLineChartOption,
  buildStackedBarChartOption,
} from './chart-options';

describe('Phase 04 ECharts option builders', () => {
  it('builds line and area chart options', () => {
    const line = buildLineChartOption({
      categories: ['2026-11-25', '2026-11-26'],
      series: [{ name: 'Logins', data: [4, 7] }],
    });
    expect(Array.isArray(line.series)).toBe(true);
    expect((line.series as Array<{ type: string }>)[0]?.type).toBe('line');

    const area = buildAreaChartOption({
      categories: ['2026-11-25', '2026-11-26'],
      series: [{ name: 'Logins', data: [4, 7] }],
    });
    expect((area.series as Array<{ areaStyle?: unknown }>)[0]?.areaStyle).toBeTruthy();
  });

  it('builds bar, stacked bar, and donut chart options', () => {
    const bar = buildBarChartOption({
      categories: ['DEPT_01', 'DEPT_02'],
      data: [
        { name: 'DEPT_01', value: 10 },
        { name: 'DEPT_02', value: 5 },
      ],
      horizontal: true,
    });
    expect((bar.xAxis as { type: string }).type).toBe('value');

    const stacked = buildStackedBarChartOption({
      categories: ['Mon', 'Tue'],
      series: [
        { name: 'Success', data: [8, 9] },
        { name: 'Failed', data: [1, 2] },
      ],
    });
    expect((stacked.series as Array<{ stack?: string }>)[0]?.stack).toBe('total');

    const donut = buildDonutChartOption({
      data: [{ name: 'ACTIVE', value: 6 }],
    });
    expect((donut.series as Array<{ type: string; radius: string[] }>)[0]?.type).toBe('pie');
  });

  it('builds heatmap, bounded gauge, and calendar heatmap options', () => {
    const heatmap = buildHeatmapChartOption({
      xLabels: ['00-03', '04-07'],
      yLabels: ['LOW', 'HIGH'],
      data: [[0, 0, 3]],
    });
    expect((heatmap.series as Array<{ type: string }>)[0]?.type).toBe('heatmap');

    const gaugeHigh = buildGaugeChartOption({ value: 145, label: 'MFA' });
    const gaugeData = (gaugeHigh.series as Array<{ data: Array<{ value: number }> }>)[0]?.data;
    expect(gaugeData?.[0]?.value).toBe(100);

    const cal = buildCalendarHeatmapChartOption({
      range: ['2026-11-01', '2026-11-30'],
      data: [['2026-11-26', 12]],
    });
    expect((cal.calendar as { range: string[] }).range).toEqual(['2026-11-01', '2026-11-30']);
  });
});

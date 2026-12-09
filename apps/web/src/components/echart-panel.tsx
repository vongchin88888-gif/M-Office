'use client';

import * as React from 'react';
import * as echarts from 'echarts';
import { useAppContext } from './app-context';

export interface EChartPanelProps {
  option: echarts.EChartsOption;
  height?: number;
  onPointClick?: (params: { name: string; seriesName?: string; dataIndex: number }) => void;
}

export function EChartPanel({ option, height = 280, onPointClick }: EChartPanelProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const chartRef = React.useRef<echarts.ECharts | null>(null);
  const { darkMode } = useAppContext();

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, darkMode ? 'dark' : undefined);
    chartRef.current = instance;

    const ro = new ResizeObserver(() => {
      instance.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, [darkMode]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(
      {
        backgroundColor: 'transparent',
        ...option,
      },
      true,
    );
  }, [option, darkMode]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !onPointClick) return;
    const handler = (params: { name?: unknown; seriesName?: unknown; dataIndex?: number }) => {
      if (typeof params.name === 'string') {
        onPointClick({
          name: params.name,
          seriesName: typeof params.seriesName === 'string' ? params.seriesName : undefined,
          dataIndex: params.dataIndex ?? 0,
        });
      }
    };
    chart.on('click', handler as never);
    return () => {
      chart.off('click', handler as never);
    };
  }, [onPointClick]);

  return <div ref={containerRef} style={{ height: `${height}px`, width: '100%' }} />;
}

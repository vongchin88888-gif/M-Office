'use client';

import * as React from 'react';
import type { Dictionary } from '@moffice/config';
import type { Locale, MasterChartMetaDto, MasterDashboardPayload } from '@moffice/types';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from '@moffice/ui';
import { AlertCircle, Lock } from 'lucide-react';
import {
  AreaChart,
  BarChart,
  DonutChart,
  GaugeChart,
  StackedBarChart,
} from '@/components/dashboard/charts';

function ChartUnavailableCard({
  title,
  notice,
  badgeLabel,
  restricted,
}: {
  title: string;
  notice: string;
  badgeLabel: string;
  restricted?: boolean;
}) {
  return (
    <Card className={restricted ? '' : 'border-amber-200/80 dark:border-amber-900/50'}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
        <Badge tone={restricted ? 'neutral' : 'warning'} className="text-[11px]">
          {restricted ? (
            <Lock className="mr-1 h-3 w-3" />
          ) : (
            <AlertCircle className="mr-1 h-3 w-3" />
          )}
          {badgeLabel}
        </Badge>
      </CardHeader>
      <CardContent className="flex min-h-[240px] flex-col items-center justify-center text-center">
        <EmptyState title={notice} className="py-6" />
      </CardContent>
    </Card>
  );
}

function canRenderChart(meta: MasterChartMetaDto): boolean {
  return meta.authorized;
}

export function MasterChartsGrid({
  charts,
  locale,
  t,
  activeCrossFilterKey,
  activeCrossFilterValue,
  onCrossFilter,
}: {
  charts: MasterDashboardPayload['charts'];
  locale: Locale;
  t: Dictionary;
  activeCrossFilterKey?: string;
  activeCrossFilterValue?: string;
  onCrossFilter: (key: string, value: string) => void;
}) {
  const attendanceTrendCategories = charts.attendanceTrend.points.map((p) => p.date);
  const attendanceTrendSeries = [
    {
      name: t.attendance.statuses.PRESENT,
      data: charts.attendanceTrend.points.map((p) => p.present),
      color: '#10B981',
    },
    {
      name: t.attendance.statuses.LATE,
      data: charts.attendanceTrend.points.map((p) => p.late),
      color: '#F59E0B',
    },
    {
      name: `${t.attendance.statuses.LEAVE}/${t.attendance.statuses.BUSINESS_TRIP}`,
      data: charts.attendanceTrend.points.map((p) => p.leaveOrTrip),
      color: '#0EA5E9',
    },
    {
      name: `${t.attendance.statuses.MISSING_PUNCH}/${t.attendance.statuses.ABSENT}`,
      data: charts.attendanceTrend.points.map((p) => p.absentOrMissing),
      color: '#EF4444',
    },
  ];

  const attendanceDistData = charts.attendanceDistribution.buckets
    .filter((b) => b.count > 0)
    .map((b) => ({
      name: `${b.status} · ${t.attendance.statuses[b.status]}`,
      value: b.count,
      rawStatus: b.status,
    }));

  const deptAttRows = charts.departmentAttendanceComparison.rows;
  const deptAttCategories = deptAttRows.map((d) => d.code);
  const deptAttSeries = [
    {
      name: t.attendance.statuses.PRESENT,
      data: deptAttRows.map((d) => d.present),
      color: '#10B981',
    },
    {
      name: t.attendance.statuses.LATE,
      data: deptAttRows.map((d) => d.late),
      color: '#F59E0B',
    },
    {
      name: `${t.attendance.statuses.LEAVE}/${t.attendance.statuses.BUSINESS_TRIP}`,
      data: deptAttRows.map((d) => d.leaveOrTrip),
      color: '#0EA5E9',
    },
    {
      name: `${t.attendance.statuses.MISSING_PUNCH}/${t.attendance.statuses.ABSENT}`,
      data: deptAttRows.map((d) => d.absentOrMissing),
      color: '#EF4444',
    },
  ];

  const leaveBuckets = charts.leaveDistribution.buckets;
  const leaveCategories = leaveBuckets.map((b) => (locale === 'lo' ? b.labelLo : b.labelEn));
  const leaveData = leaveBuckets.map((b) => ({
    name: locale === 'lo' ? b.labelLo : b.labelEn,
    value: b.count,
    color: b.key === 'BUSINESS_TRIP' ? '#0EA5E9' : '#0057B8',
  }));

  const taskDistData = charts.taskProgress.buckets.map((b) => ({
    name: b.category,
    value: b.value,
    color:
      b.category === 'COMPLETED'
        ? '#10B981'
        : b.category === 'IN_PROGRESS'
          ? '#0057B8'
          : b.category === 'IN_REVIEW'
            ? '#0EA5E9'
            : '#64748B',
  }));

  const docTrendCategories = charts.documentProcessingTrend.trend.map((d) => d.bucket);
  const docTrendSeries = [
    {
      name: t.documents.directions.INCOMING,
      data: charts.documentProcessingTrend.trend.map((d) => d.incoming),
      color: '#0057B8',
    },
    {
      name: t.documents.directions.OUTGOING,
      data: charts.documentProcessingTrend.trend.map((d) => d.outgoing),
      color: '#0EA5E9',
    },
    {
      name: t.documents.directions.INTERNAL_MEMO,
      data: charts.documentProcessingTrend.trend.map((d) => d.internalMemo),
      color: '#10B981',
    },
  ];

  const approvalModules = charts.approvalProcessingTime.byModule;
  const approvalCategories = approvalModules.map((m) => `${m.moduleCode} · ${m.requestType}`);
  const approvalData = approvalModules.map((m) => ({
    name: m.requestType,
    value: m.avgHours,
    color: m.pending > 0 ? '#0057B8' : '#10B981',
  }));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* 1. Attendance Trend */}
      {canRenderChart(charts.attendanceTrend.meta) ? (
        <AreaChart
          title={`${t.masterDashboard.charts.attendanceTrend} (${charts.attendanceTrend.attendanceRatePercent}%)`}
          categories={attendanceTrendCategories}
          series={attendanceTrendSeries}
          activeFilterBadge={
            activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M03' ? 'M03' : null
          }
          onPointClick={() => onCrossFilter('module', 'M03')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.attendanceTrend}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 2. Attendance Distribution */}
      {canRenderChart(charts.attendanceDistribution.meta) ? (
        <DonutChart
          title={t.masterDashboard.charts.attendanceDistribution}
          data={attendanceDistData}
          activeFilterBadge={activeCrossFilterKey === 'status' ? activeCrossFilterValue : null}
          onPointClick={(p) => {
            const matched = attendanceDistData[p.dataIndex];
            if (matched) {
              onCrossFilter('status', matched.rawStatus);
            }
          }}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.attendanceDistribution}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 3. Department Attendance Comparison */}
      {canRenderChart(charts.departmentAttendanceComparison.meta) ? (
        <StackedBarChart
          title={t.masterDashboard.charts.departmentAttendanceComparison}
          categories={deptAttCategories}
          series={deptAttSeries}
          activeFilterBadge={activeCrossFilterKey === 'department' ? activeCrossFilterValue : null}
          onPointClick={(p) => {
            if (p.name) onCrossFilter('department', p.name);
          }}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.departmentAttendanceComparison}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 4. Leave Distribution (M03 LEAVE + M07 LEAVE_REQUEST workflows, pending M04 OQ-LV-01..04) */}
      {canRenderChart(charts.leaveDistribution.meta) ? (
        <BarChart
          title={t.masterDashboard.charts.leaveDistribution}
          subtitle={t.masterDashboard.availability.m04Unavailable}
          categories={leaveCategories}
          data={leaveData}
          activeFilterBadge={
            activeCrossFilterKey === 'status' && activeCrossFilterValue === 'LEAVE' ? 'LEAVE' : null
          }
          onPointClick={() => onCrossFilter('status', 'LEAVE')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.leaveDistribution}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 5. Task Progress & Completion Rate */}
      {canRenderChart(charts.taskProgress.meta) ? (
        <DonutChart
          title={`${t.masterDashboard.charts.taskProgress} (${charts.taskProgress.summary.completionRatePct}%)`}
          data={taskDistData}
          activeFilterBadge={
            activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M06' ? 'M06' : null
          }
          onPointClick={() => onCrossFilter('module', 'M06')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.taskProgress}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 6. Document Processing Trend */}
      {canRenderChart(charts.documentProcessingTrend.meta) ? (
        <StackedBarChart
          title={t.masterDashboard.charts.documentProcessingTrend}
          categories={docTrendCategories}
          series={docTrendSeries}
          activeFilterBadge={
            activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M05' ? 'M05' : null
          }
          onPointClick={() => onCrossFilter('module', 'M05')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.documentProcessingTrend}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 7. Approval Processing Time */}
      {canRenderChart(charts.approvalProcessingTime.meta) ? (
        <BarChart
          title={`${t.masterDashboard.charts.approvalProcessingTime} (${charts.approvalProcessingTime.summary.avgProcessingHours}h)`}
          horizontal
          categories={approvalCategories}
          data={approvalData}
          activeFilterBadge={activeCrossFilterKey === 'category' ? activeCrossFilterValue : null}
          onPointClick={(p) => {
            const matched = approvalModules[p.dataIndex];
            if (matched) onCrossFilter('category', matched.requestType);
          }}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.approvalProcessingTime}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 8. Asset Distribution (M08 Pending OQ-AST-01, M07 ASSET_TRANSFER if present) */}
      {charts.assetDistribution.buckets.length > 0 ? (
        <BarChart
          title={t.masterDashboard.charts.assetDistribution}
          subtitle={t.masterDashboard.availability.m08Unavailable}
          categories={charts.assetDistribution.buckets.map((b) =>
            locale === 'lo' ? b.labelLo : b.labelEn,
          )}
          data={charts.assetDistribution.buckets.map((b) => ({
            name: locale === 'lo' ? b.labelLo : b.labelEn,
            value: b.count,
            color: '#F59E0B',
          }))}
          onPointClick={() => onCrossFilter('module', 'M08')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.assetDistribution}
          notice={t.masterDashboard.availability.m08Unavailable}
          badgeLabel="M08 · OQ-AST-01"
        />
      )}

      {/* 9. Vehicle Utilization (M09) */}
      {canRenderChart(charts.vehicleUtilization.meta) ? (
        charts.vehicleUtilization.buckets.length > 0 ? (
          <BarChart
            title={t.masterDashboard.charts.vehicleUtilization}
            subtitle={`${charts.vehicleUtilization.availableVehicles}/${charts.vehicleUtilization.totalVehicles} · ${charts.vehicleUtilization.overallUtilizationRatePct}%`}
            categories={charts.vehicleUtilization.buckets.map((b) =>
              locale === 'lo' ? b.labelLo : b.labelEn,
            )}
            activeFilterBadge={
              activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M09' ? 'M09' : null
            }
            data={charts.vehicleUtilization.buckets.map((b) => ({
              name: locale === 'lo' ? b.labelLo : b.labelEn,
              value: b.count,
              color: b.key === 'AVAILABLE' ? '#10B981' : b.key === 'IN_USE' ? '#0057B8' : '#F59E0B',
            }))}
            onPointClick={() => onCrossFilter('module', 'M09')}
          />
        ) : (
          <GaugeChart
            title={t.masterDashboard.charts.vehicleUtilization}
            subtitle={`${charts.vehicleUtilization.availableVehicles}/${charts.vehicleUtilization.totalVehicles}`}
            value={charts.vehicleUtilization.overallUtilizationRatePct ?? 0}
            metricLabel={t.masterDashboard.charts.vehicleUtilization}
            unit="%"
            activeFilterBadge={
              activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M09' ? 'M09' : null
            }
            onPointClick={() => onCrossFilter('module', 'M09')}
          />
        )
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.vehicleUtilization}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}

      {/* 10. Meeting Room Utilization */}
      {canRenderChart(charts.meetingRoomUtilization.meta) ? (
        <GaugeChart
          title={t.masterDashboard.charts.meetingRoomUtilization}
          subtitle={`${charts.meetingRoomUtilization.availableRooms}/${charts.meetingRoomUtilization.totalRooms} · ${charts.meetingRoomUtilization.upcomingMeetingsCount}`}
          value={charts.meetingRoomUtilization.overallUtilizationRatePct}
          metricLabel={t.masterDashboard.charts.meetingRoomUtilization}
          unit="%"
          activeFilterBadge={
            activeCrossFilterKey === 'module' && activeCrossFilterValue === 'M10' ? 'M10' : null
          }
          onPointClick={() => onCrossFilter('module', 'M10')}
        />
      ) : (
        <ChartUnavailableCard
          title={t.masterDashboard.charts.meetingRoomUtilization}
          notice={t.masterDashboard.availability.restrictedBadge}
          badgeLabel={t.masterDashboard.availability.restrictedBadge}
          restricted
        />
      )}
    </div>
  );
}

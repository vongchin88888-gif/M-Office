'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  MeetingBookingStatusDto,
  MeetingDetailDto,
  MeetingRoomDto,
  RoomBookingRowDto,
} from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DashboardLayout,
  DateRangeFilter,
  DepartmentFilter,
  EmptyState,
  ExportMenu,
  Input,
  KpiCard,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import {
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  ListChecks,
  Pencil,
  Plus,
  Repeat,
  Search,
  Users,
  Video,
} from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { BarChart, LineChart } from '@/components/dashboard/charts';
import { DataTable } from '@/components/dashboard/data-table';
import { useUrlDashboardFilters } from '@/components/dashboard/use-url-filters';
import { useWidgetPreferences } from '@/components/dashboard/use-widget-preferences';
import { MeetingBookingDialog } from '@/components/meetings/meeting-booking-dialog';
import { MeetingCalendarView } from '@/components/meetings/meeting-calendar-view';
import { MeetingRoomDialog } from '@/components/meetings/meeting-room-dialog';
import { ApiClientError, downloadProtectedExport, meetingsApi } from '@/lib/api';

type MeetingTabKey = 'calendar' | 'myMeetings' | 'bookings' | 'rooms' | 'actionItems';

function shiftDateLocal(dateStr: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

function MeetingsDashboardInner() {
  const { locale, t, hasPermission } = useAppContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const { filters, updateFilters, resetAllFilters } = useUrlDashboardFilters({
    sortBy: 'startAtUtc',
    sortDir: 'asc',
  });
  const prefs = useWidgetPreferences('M10');
  const pageSize = 20;

  const [activeTab, setActiveTab] = React.useState<MeetingTabKey>('calendar');
  const [roomFilter, setRoomFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<MeetingBookingStatusDto | ''>('');
  const [trendMode, setTrendMode] = React.useState<'weekly' | 'monthly'>('weekly');
  const [selectedDateLocal, setSelectedDateLocal] = React.useState(todayLocal);

  const [bookingDialogOpen, setBookingDialogOpen] = React.useState(false);
  const [quickBookDefaults, setQuickBookDefaults] = React.useState<{
    roomId?: string;
    dateLocal?: string;
    startTimeLocal?: string;
  }>({});
  const [roomDialogOpen, setRoomDialogOpen] = React.useState(false);
  const [editingRoom, setEditingRoom] = React.useState<MeetingRoomDto | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = React.useState<string | null>(null);

  const effectiveDepartmentId =
    filters.crossFilterKey === 'departmentId' && filters.crossFilterValue
      ? filters.crossFilterValue
      : filters.departmentId;
  const effectiveRoomId =
    filters.crossFilterKey === 'roomId' && filters.crossFilterValue
      ? filters.crossFilterValue
      : roomFilter;

  const scopeView = activeTab === 'myMeetings' ? 'MY' : 'ALL';

  const dashboardQuery = useQuery({
    queryKey: [
      'meetings-dashboard',
      filters.from,
      filters.to,
      effectiveDepartmentId,
      effectiveRoomId,
      statusFilter,
      scopeView,
      filters.search,
      filters.sortBy,
      filters.sortDir,
      filters.page,
    ],
    queryFn: () =>
      meetingsApi.dashboard({
        from: filters.from || undefined,
        to: filters.to || undefined,
        departmentId: effectiveDepartmentId || undefined,
        roomId: effectiveRoomId || undefined,
        status: statusFilter || undefined,
        scopeView,
        q: filters.search || undefined,
        sortBy: filters.sortBy || 'startAtUtc',
        sortDir: filters.sortDir,
        page: filters.page,
        pageSize,
      }),
  });

  const availabilityQuery = useQuery({
    queryKey: ['meetings-availability', selectedDateLocal, effectiveRoomId],
    queryFn: () =>
      meetingsApi.availability({
        roomId: effectiveRoomId || undefined,
        from: shiftDateLocal(selectedDateLocal, -1),
        to: shiftDateLocal(selectedDateLocal, 7),
      }),
  });

  const payload = dashboardQuery.data?.data;

  const invalidateMeetings = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['meetings-dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['meetings-availability'] }),
    ]);
  };

  const handleRsvpQuick = async (
    meetingId: string,
    rsvpStatus: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED',
  ) => {
    setBannerError(null);
    setBannerNotice(null);
    try {
      await meetingsApi.respondRsvp(meetingId, { rsvpStatus });
      setBannerNotice(t.meetings.messages.rsvpSaved);
      await invalidateMeetings();
    } catch (err) {
      setBannerError(err instanceof ApiClientError ? err.message : t.app.retry);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      await downloadProtectedExport(
        '/meetings/export',
        {
          format,
          locale,
          from: filters.from || undefined,
          to: filters.to || undefined,
          departmentId: effectiveDepartmentId || undefined,
          roomId: effectiveRoomId || undefined,
          status: statusFilter || undefined,
          scopeView,
          q: filters.search || undefined,
        },
        `moffice-m10-meetings.${format}`,
      );
    } finally {
      setExporting(false);
    }
  };

  const handleResetAllFilters = () => {
    setRoomFilter('');
    setStatusFilter('');
    resetAllFilters();
  };

  const bookingColumns = React.useMemo<ColumnDef<RoomBookingRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'bookingCode',
        header: t.meetings.fields.bookingCode,
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Link
              href={`/meetings/${row.original.id}`}
              className="font-mono text-xs font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
            >
              {row.original.bookingCode}
            </Link>
            {row.original.seriesId ? (
              <div className="flex items-center gap-1 text-[10px] text-slate-500">
                <Repeat className="h-3 w-3" />
                <span>{t.meetings.recurrenceRules[row.original.recurrenceRule]}</span>
                {row.original.isExceptionOverride ? (
                  <Badge tone="warning">{t.meetings.fields.exceptionBadge}</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'titleEn',
        header: t.meetings.fields.titleEn,
        cell: ({ row }) => (
          <div className="max-w-xs">
            <Link
              href={`/meetings/${row.original.id}`}
              className="block truncate font-semibold text-slate-900 hover:text-[#0057B8] dark:text-slate-100 dark:hover:text-[#0EA5E9]"
            >
              {locale === 'lo' ? row.original.titleLo : row.original.titleEn}
            </Link>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              <span>{row.original.departmentCode}</span>
              <span>·</span>
              <span>{t.meetings.modes[row.original.meetingMode]}</span>
              {row.original.videoLink ? <Video className="h-3 w-3 text-[#0EA5E9]" /> : null}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'roomCode',
        header: t.meetings.fields.room,
        cell: ({ row }) => (
          <div className="text-xs">
            <div className="font-mono font-semibold">{row.original.roomCode}</div>
            <div className="text-[11px] text-slate-500">
              {locale === 'lo' ? row.original.roomNameLo : row.original.roomNameEn}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'startAtUtc',
        header: t.meetings.fields.dateLocal,
        cell: ({ row }) => (
          <div className="font-mono text-xs">
            <div>{row.original.occurrenceDateLocal}</div>
            <div className="text-[11px] text-slate-500">
              {row.original.startTimeLocal}–{row.original.endTimeLocal}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: t.meetings.fields.allStatuses,
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status}
            label={t.meetings.statuses[row.original.status]}
          />
        ),
      },
      {
        accessorKey: 'expectedAttendees',
        header: t.meetings.fields.attendees,
        cell: ({ row }) => (
          <div className="text-xs">
            <span className="font-mono font-semibold">
              {row.original.attendeeCount}/{row.original.roomCapacity}
            </span>
            {row.original.myRsvpStatus ? (
              <div className="mt-0.5 text-[10px] text-slate-500">
                {t.meetings.rsvpStatuses[row.original.myRsvpStatus]}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        id: 'actions',
        header: t.meetings.actions.viewDetail,
        cell: ({ row }) => (
          <Link
            href={`/meetings/${row.original.id}`}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#0057B8] hover:bg-slate-50 dark:border-slate-700 dark:text-[#0EA5E9] dark:hover:bg-slate-900"
          >
            <span>{t.meetings.actions.viewDetail}</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        ),
      },
    ],
    [locale, t],
  );

  const activeTrendSeries =
    trendMode === 'weekly'
      ? (payload?.charts.weeklyTrend ?? [])
      : (payload?.charts.monthlyTrend ?? []);

  return (
    <div className="space-y-4">
      {bannerError ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
          {bannerError}
        </div>
      ) : null}
      {bannerNotice ? (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
          {bannerNotice}
        </div>
      ) : null}

      <DashboardLayout
        title={t.meetings.title}
        subtitle={t.meetings.subtitle}
        lastUpdatedLabel={t.app.lastUpdated}
        refreshLabel={t.app.refresh}
        lastUpdatedFormatted={
          dashboardQuery.data?.meta.lastUpdatedUtc
            ? formatVientianeTimestamp(dashboardQuery.data.meta.lastUpdatedUtc, locale)
            : '-'
        }
        onRefresh={() => void invalidateMeetings()}
        isFetching={dashboardQuery.isFetching}
        isLoading={dashboardQuery.isLoading}
        error={
          dashboardQuery.error instanceof ApiClientError
            ? dashboardQuery.error.message
            : dashboardQuery.error
              ? t.app.retry
              : null
        }
        errorTitle={t.app.retry}
        retryLabel={t.app.retry}
        widgetCustomization={{
          widgets: [
            { id: 'charts-dept', label: t.meetings.charts.meetingsByDepartment },
            { id: 'charts-trend', label: t.meetings.charts.meetingTrends },
            { id: 'charts-utilization', label: t.meetings.charts.utilizationByRoom },
          ],
          hiddenWidgetIds: prefs.hiddenWidgetIds,
          compactDensity: prefs.compactDensity,
          onSave: prefs.savePreferences,
          labels: {
            button: t.components.widgets.customizeButton,
            title: t.components.widgets.customizeTitle,
            save: t.app.save,
            cancel: t.app.cancel,
            resetDefault: t.components.widgets.resetDefault,
            compactMode: t.components.widgets.compactMode,
          },
        }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasPermission('meetings:booking:create') ? (
              <Button
                size="sm"
                onClick={() => {
                  setQuickBookDefaults({ dateLocal: selectedDateLocal });
                  setBookingDialogOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {t.meetings.actions.newBooking}
              </Button>
            ) : null}
            {hasPermission('meetings:room:manage') ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingRoom(null);
                  setRoomDialogOpen(true);
                }}
              >
                <Building2 className="mr-1.5 h-3.5 w-3.5" />
                {t.meetings.actions.registerRoom}
              </Button>
            ) : null}
            {hasPermission('meetings:report:export') ? (
              <ExportMenu
                onExport={(fmt) => void handleExport(fmt)}
                exporting={exporting}
                labels={{
                  button: t.components.exportMenu.label,
                  exporting: t.components.exportMenu.exporting,
                  excel: t.app.exportExcel,
                  excelDesc: t.components.exportMenu.excelDesc,
                  pdf: t.app.exportPdf,
                  pdfDesc: t.components.exportMenu.pdfDesc,
                }}
              />
            ) : null}
          </div>
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={filters.search}
                onChange={(e) => updateFilters({ search: e.target.value, page: 1 })}
                placeholder={t.components.table.searchPlaceholder}
                className="pl-9"
              />
            </div>
            <DateRangeFilter
              from={filters.from}
              to={filters.to}
              fromLabel={t.app.dateFrom}
              toLabel={t.app.dateTo}
              onChange={(next) => updateFilters({ from: next.from, to: next.to, page: 1 })}
            />
            <DepartmentFilter
              value={effectiveDepartmentId}
              onChange={(val) =>
                updateFilters({
                  departmentId: val,
                  crossFilterKey: '',
                  crossFilterValue: '',
                  page: 1,
                })
              }
              departments={payload?.departments ?? []}
              locale={locale}
              allLabel={t.app.allDepartments}
            />
            <Select
              value={effectiveRoomId}
              onChange={(e) => {
                setRoomFilter(e.target.value);
                updateFilters({
                  crossFilterKey: '',
                  crossFilterValue: '',
                  page: 1,
                });
              }}
              className="w-48"
            >
              <option value="">{t.meetings.fields.allRooms}</option>
              {(payload?.rooms ?? []).map((rm) => (
                <option key={rm.id} value={rm.id}>
                  {rm.roomCode} — {locale === 'lo' ? rm.nameLo : rm.nameEn}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as MeetingBookingStatusDto | '');
                updateFilters({ page: 1 });
              }}
              className="w-44"
            >
              <option value="">{t.meetings.fields.allStatuses}</option>
              {(Object.keys(t.meetings.statuses) as MeetingBookingStatusDto[]).map((st) => (
                <option key={st} value={st}>
                  {t.meetings.statuses[st]}
                </option>
              ))}
            </Select>
            {roomFilter ||
            statusFilter ||
            filters.search ||
            filters.departmentId ||
            filters.from ||
            filters.to ||
            filters.crossFilterKey ? (
              <Button size="sm" variant="ghost" onClick={handleResetAllFilters}>
                {t.app.clearFilter}
              </Button>
            ) : null}
          </div>
        }
        kpis={
          payload ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              <KpiCard
                id="today-meetings"
                label={t.meetings.kpis.todayMeetings}
                value={payload.summary.todayMeetings}
                locale={locale}
                icon={<Calendar className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => {
                  setSelectedDateLocal(todayLocal);
                  setActiveTab('calendar');
                }}
              />
              <KpiCard
                id="upcoming-meetings"
                label={t.meetings.kpis.upcomingMeetings}
                value={payload.summary.upcomingMeetings}
                locale={locale}
                icon={<Clock className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('bookings')}
              />
              <KpiCard
                id="available-rooms"
                label={`${t.meetings.kpis.availableRooms} (${payload.summary.totalRooms})`}
                value={payload.summary.availableRooms}
                locale={locale}
                icon={<Building2 className="h-4 w-4" />}
                active={activeTab === 'rooms'}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('rooms')}
              />
              <KpiCard
                id="room-utilization-rate"
                label={t.meetings.kpis.roomUtilizationRate}
                value={payload.summary.roomUtilizationRate}
                unit="percent"
                locale={locale}
                icon={<BarChart3 className="h-4 w-4" />}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('bookings')}
              />
              <KpiCard
                id="pending-action-items"
                label={t.meetings.kpis.pendingActionItems}
                value={payload.summary.pendingActionItems}
                locale={locale}
                icon={<ListChecks className="h-4 w-4" />}
                active={activeTab === 'actionItems'}
                compact={prefs.compactDensity}
                onDrillDown={() => setActiveTab('actionItems')}
              />
            </div>
          ) : null
        }
        charts={
          payload ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {prefs.isWidgetVisible('charts-dept') ? (
                <BarChart
                  title={t.meetings.charts.meetingsByDepartment}
                  categories={payload.charts.meetingsByDepartment.map((d) => d.code)}
                  activeFilterBadge={
                    filters.crossFilterKey === 'departmentId' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.meetingsByDepartment.map((d) => ({
                    name: d.code,
                    value: d.value,
                    color: '#0057B8',
                  }))}
                  onPointClick={(pt) => {
                    const dept = payload.charts.meetingsByDepartment[pt.dataIndex];
                    if (!dept) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'departmentId' &&
                        filters.crossFilterValue === dept.departmentId
                          ? ''
                          : 'departmentId',
                      crossFilterValue:
                        filters.crossFilterKey === 'departmentId' &&
                        filters.crossFilterValue === dept.departmentId
                          ? ''
                          : dept.departmentId,
                      page: 1,
                    });
                  }}
                />
              ) : null}

              {prefs.isWidgetVisible('charts-trend') ? (
                <div className="space-y-2">
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant={trendMode === 'weekly' ? 'primary' : 'outline'}
                      onClick={() => setTrendMode('weekly')}
                    >
                      {t.meetings.calendarModes.weeklyTrend}
                    </Button>
                    <Button
                      size="sm"
                      variant={trendMode === 'monthly' ? 'primary' : 'outline'}
                      onClick={() => setTrendMode('monthly')}
                    >
                      {t.meetings.calendarModes.monthlyTrend}
                    </Button>
                  </div>
                  <LineChart
                    title={t.meetings.charts.meetingTrends}
                    categories={activeTrendSeries.map((item) => item.bucket)}
                    series={[
                      {
                        name: t.meetings.charts.meetingsSeries,
                        data: activeTrendSeries.map((item) => item.meetings),
                        color: '#0057B8',
                      },
                      {
                        name: t.meetings.charts.hoursSeries,
                        data: activeTrendSeries.map((item) => item.hoursBooked),
                        color: '#0EA5E9',
                      },
                    ]}
                  />
                </div>
              ) : null}

              {prefs.isWidgetVisible('charts-utilization') ? (
                <BarChart
                  title={t.meetings.charts.utilizationByRoom}
                  horizontal
                  categories={payload.charts.utilizationByRoom.map((r) => r.roomCode)}
                  activeFilterBadge={
                    filters.crossFilterKey === 'roomId' ? filters.crossFilterValue : null
                  }
                  data={payload.charts.utilizationByRoom.map((r) => ({
                    name: r.roomCode,
                    value: r.utilizationRate,
                    color: '#10B981',
                  }))}
                  onPointClick={(pt) => {
                    const rm = payload.charts.utilizationByRoom[pt.dataIndex];
                    if (!rm) return;
                    updateFilters({
                      crossFilterKey:
                        filters.crossFilterKey === 'roomId' &&
                        filters.crossFilterValue === rm.roomId
                          ? ''
                          : 'roomId',
                      crossFilterValue:
                        filters.crossFilterKey === 'roomId' &&
                        filters.crossFilterValue === rm.roomId
                          ? ''
                          : rm.roomId,
                      page: 1,
                    });
                  }}
                />
              ) : null}
            </div>
          ) : null
        }
      >
        {/* Tab Switcher */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2 dark:border-slate-800">
          {(
            [
              ['calendar', t.meetings.tabs.calendar, Calendar],
              ['myMeetings', t.meetings.tabs.myMeetings, Users],
              ['bookings', t.meetings.tabs.bookings, ClipboardList],
              ['rooms', t.meetings.tabs.rooms, Building2],
              ['actionItems', t.meetings.tabs.actionItems, ListChecks],
            ] as const
          ).map(([key, label, Icon]) => (
            <Button
              key={key}
              size="sm"
              variant={activeTab === key ? 'primary' : 'outline'}
              onClick={() => {
                setActiveTab(key);
                updateFilters({ page: 1 });
              }}
            >
              <Icon className="mr-1.5 h-3.5 w-3.5" />
              {label}
            </Button>
          ))}
        </div>

        {/* Tab 1: Interactive Asia/Vientiane Calendar & Room Availability Grid */}
        {activeTab === 'calendar' && payload ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2">
              <MeetingCalendarView
                rooms={payload.rooms}
                bookings={payload.calendarBookings}
                availabilitySlots={availabilityQuery.data?.data.slots}
                selectedDateLocal={selectedDateLocal}
                onSelectDateLocal={setSelectedDateLocal}
                onOpenMeeting={(meetingId) => router.push(`/meetings/${meetingId}`)}
                onQuickBookRoomDate={(roomId, dateLocal, startTime) => {
                  setQuickBookDefaults({ roomId, dateLocal, startTimeLocal: startTime });
                  setBookingDialogOpen(true);
                }}
              />
            </div>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  {t.meetings.kpis.upcomingMeetings} ({payload.upcomingMeetingsList.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {payload.upcomingMeetingsList.length === 0 ? (
                  <EmptyState title={t.meetings.messages.noUpcomingMeetings} className="py-6" />
                ) : (
                  payload.upcomingMeetingsList.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={`/meetings/${m.id}`}
                          className="font-semibold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                        >
                          {locale === 'lo' ? m.titleLo : m.titleEn}
                        </Link>
                        <StatusBadge status={m.status} label={t.meetings.statuses[m.status]} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                        <span>{m.bookingCode}</span>
                        <span>·</span>
                        <span>{m.roomCode}</span>
                        <span>·</span>
                        <span>
                          {m.occurrenceDateLocal} {m.startTimeLocal}–{m.endTimeLocal}
                        </span>
                      </div>
                      {m.myRsvpStatus && m.status !== 'CANCELLED' && m.status !== 'REJECTED' ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Badge tone={m.myRsvpStatus === 'ACCEPTED' ? 'success' : 'neutral'}>
                            {t.meetings.rsvpStatuses[m.myRsvpStatus]}
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleRsvpQuick(m.id, 'ACCEPTED')}
                          >
                            {t.meetings.actions.acceptInvite}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleRsvpQuick(m.id, 'DECLINED')}
                          >
                            {t.meetings.actions.declineInvite}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        ) : null}

        {/* Tab 2: My Meetings & Quick RSVP */}
        {activeTab === 'myMeetings' && payload ? (
          <div className="space-y-3">
            {payload.table.items.length === 0 ? (
              <EmptyState title={t.meetings.messages.noUpcomingMeetings} className="py-10" />
            ) : (
              payload.table.items.map((m) => (
                <Card key={m.id}>
                  <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {m.bookingCode}
                        </span>
                        <StatusBadge status={m.status} label={t.meetings.statuses[m.status]} />
                        <Badge tone="neutral">{t.meetings.modes[m.meetingMode]}</Badge>
                        {m.seriesId ? (
                          <Badge tone="info">{t.meetings.fields.seriesOccurrenceBadge}</Badge>
                        ) : null}
                      </div>
                      <Link
                        href={`/meetings/${m.id}`}
                        className="block text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
                      >
                        {locale === 'lo' ? m.titleLo : m.titleEn}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">
                        {m.occurrenceDateLocal} · {m.startTimeLocal}–{m.endTimeLocal} (ICT) ·{' '}
                        {m.roomCode} ({locale === 'lo' ? m.roomNameLo : m.roomNameEn})
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {m.myRsvpStatus && m.status !== 'CANCELLED' && m.status !== 'REJECTED' ? (
                        <>
                          <Button
                            size="sm"
                            variant={m.myRsvpStatus === 'ACCEPTED' ? 'primary' : 'outline'}
                            onClick={() => void handleRsvpQuick(m.id, 'ACCEPTED')}
                          >
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                            {t.meetings.actions.acceptInvite}
                          </Button>
                          <Button
                            size="sm"
                            variant={m.myRsvpStatus === 'TENTATIVE' ? 'primary' : 'outline'}
                            onClick={() => void handleRsvpQuick(m.id, 'TENTATIVE')}
                          >
                            {t.meetings.actions.tentativeInvite}
                          </Button>
                          <Button
                            size="sm"
                            variant={m.myRsvpStatus === 'DECLINED' ? 'danger' : 'outline'}
                            onClick={() => void handleRsvpQuick(m.id, 'DECLINED')}
                          >
                            {t.meetings.actions.declineInvite}
                          </Button>
                        </>
                      ) : null}
                      <Link href={`/meetings/${m.id}`}>
                        <Button size="sm" variant="outline">
                          {t.meetings.actions.viewDetail}
                        </Button>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        ) : null}

        {/* Tab 3: All Bookings Register Table */}
        {activeTab === 'bookings' ? (
          <DataTable
            data={payload?.table.items ?? []}
            columns={bookingColumns}
            page={filters.page}
            pageSize={pageSize}
            total={payload?.table.total ?? 0}
            onPageChange={(nextPage) => updateFilters({ page: nextPage })}
            searchValue={filters.search}
            onSearchChange={(val) => updateFilters({ search: val, page: 1 })}
            sortBy={filters.sortBy}
            sortDir={filters.sortDir}
            onSortChange={(col, dir) => updateFilters({ sortBy: col, sortDir: dir, page: 1 })}
            sortableColumnIds={['bookingCode', 'startAtUtc', 'status', 'expectedAttendees']}
            isLoading={dashboardQuery.isLoading}
          />
        ) : null}

        {/* Tab 4: Meeting Rooms & Equipment Inventory */}
        {activeTab === 'rooms' && payload ? (
          payload.rooms.length === 0 ? (
            <EmptyState title={t.meetings.messages.noRooms} className="py-10" />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {payload.rooms.map((rm) => (
                <Card key={rm.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-[#0057B8] dark:text-[#0EA5E9]">
                          {rm.roomCode}
                        </span>
                        <CardTitle className="mt-0.5 text-sm font-semibold">
                          {locale === 'lo' ? rm.nameLo : rm.nameEn}
                        </CardTitle>
                      </div>
                      <Badge
                        tone={!rm.isActive ? 'neutral' : rm.isAvailableNow ? 'success' : 'warning'}
                      >
                        {!rm.isActive
                          ? t.meetings.fields.roomStatusInactive
                          : rm.isAvailableNow
                            ? t.meetings.fields.roomStatusAvailable
                            : t.meetings.fields.roomStatusOccupied}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <p className="text-slate-600 dark:text-slate-300">
                      {locale === 'lo' ? rm.locationLo : rm.locationEn}
                      {rm.floor ? ` · ${rm.floor}` : ''}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="info">
                        {t.meetings.fields.capacity}: {rm.capacity}
                      </Badge>
                      {rm.requiresApproval ? (
                        <Badge tone="warning">{t.meetings.fields.requiresApproval}</Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {rm.equipment.map((eq) => (
                        <Badge key={eq} tone="neutral">
                          {t.meetings.equipmentLabels[eq] ?? eq}
                        </Badge>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {hasPermission('meetings:booking:create') && rm.isActive ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setQuickBookDefaults({
                              roomId: rm.id,
                              dateLocal: selectedDateLocal,
                            });
                            setBookingDialogOpen(true);
                          }}
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          {t.meetings.actions.newBooking}
                        </Button>
                      ) : null}
                      {hasPermission('meetings:room:manage') ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingRoom(rm);
                            setRoomDialogOpen(true);
                          }}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          {t.meetings.actions.editRoom}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )
        ) : null}

        {/* Tab 5: Pending Meeting Action Items Linked to M06 Tasks */}
        {activeTab === 'actionItems' && payload ? (
          payload.pendingActionItemsList.length === 0 ? (
            <EmptyState title={t.meetings.messages.noActionItems} className="py-10" />
          ) : (
            <div className="space-y-2.5">
              {payload.pendingActionItemsList.map((item) => (
                <Card key={item.id}>
                  <CardContent className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/meetings/${item.meetingId}`}
                          className="font-mono text-xs font-bold text-[#0057B8] hover:underline dark:text-[#0EA5E9]"
                        >
                          {item.bookingCode}
                        </Link>
                        <span className="text-xs text-slate-500">
                          {locale === 'lo' ? item.meetingTitleLo : item.meetingTitleEn}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {locale === 'lo' ? item.titleLo : item.titleEn}
                      </p>
                      <p className="text-xs text-slate-500">
                        {item.assigneeNameEn
                          ? `${t.meetings.fields.actionItemAssignee}: ${
                              locale === 'lo' ? item.assigneeNameLo : item.assigneeNameEn
                            }`
                          : '-'}
                        {item.dueDate ? ` · ${item.dueDate}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.linkedTaskCode && item.linkedTaskId ? (
                        <Link
                          href={`/tasks?taskId=${item.linkedTaskId}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#0057B8]/40 bg-[#0057B8]/10 px-3 py-1.5 text-xs font-semibold text-[#0057B8] hover:bg-[#0057B8]/15 dark:border-[#0EA5E9]/40 dark:bg-[#0EA5E9]/15 dark:text-[#0EA5E9]"
                        >
                          <span>
                            {t.meetings.messages.linkedTaskPrefix} {item.linkedTaskCode} (
                            {item.linkedTaskProgressPct ?? 0}%)
                          </span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      ) : null}
                      <Link href={`/meetings/${item.meetingId}`}>
                        <Button size="sm" variant="outline">
                          {t.meetings.actions.viewDetail}
                        </Button>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )
        ) : null}
      </DashboardLayout>

      <MeetingRoomDialog
        open={roomDialogOpen}
        room={editingRoom}
        onClose={() => setRoomDialogOpen(false)}
        onSaved={() => {
          void invalidateMeetings();
        }}
      />

      <MeetingBookingDialog
        open={bookingDialogOpen}
        rooms={payload?.rooms ?? []}
        departments={payload?.departments ?? []}
        employees={payload?.employeesForPicker ?? []}
        initialRoomId={quickBookDefaults.roomId}
        initialDateLocal={quickBookDefaults.dateLocal}
        initialStartTimeLocal={quickBookDefaults.startTimeLocal}
        onClose={() => setBookingDialogOpen(false)}
        onSaved={(saved: MeetingDetailDto) => {
          setBannerNotice(t.meetings.messages.bookingCreated);
          void invalidateMeetings();
          router.push(`/meetings/${saved.id}`);
        }}
      />
    </div>
  );
}

export default function MeetingsPage() {
  return (
    <AppShell requiredPermission="meetings:room:view">
      <React.Suspense fallback={<SkeletonLoader className="h-48 w-full" />}>
        <MeetingsDashboardInner />
      </React.Suspense>
    </AppShell>
  );
}

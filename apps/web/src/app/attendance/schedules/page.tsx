'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getTodayVientianeDateStr } from '@moffice/config';
import type { ShiftDto, WorkScheduleDto } from '@moffice/types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormDialog,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
} from '@moffice/ui';
import { CalendarDays, Clock, Plus, Settings, Users } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { AppShell } from '@/components/app-shell';
import { ApiClientError, attendanceApi, hrApi } from '@/lib/api';

function SchedulesInner() {
  const { locale, t } = useAppContext();
  const queryClient = useQueryClient();
  const todayStr = React.useMemo(() => getTodayVientianeDateStr(), []);
  const [tab, setTab] = React.useState<'schedules' | 'shifts' | 'assignments' | 'holidays'>(
    'schedules',
  );
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const schedulesQ = useQuery({
    queryKey: ['att-schedules'],
    queryFn: () => attendanceApi.schedules(),
  });
  const shiftsQ = useQuery({ queryKey: ['att-shifts'], queryFn: () => attendanceApi.shifts() });
  const assignmentsQ = useQuery({
    queryKey: ['att-assignments'],
    queryFn: () => attendanceApi.employeeShifts(),
  });
  const holidaysQ = useQuery({
    queryKey: ['att-holidays'],
    queryFn: () => attendanceApi.holidays(),
  });
  const deptsQ = useQuery({ queryKey: ['hr-depts'], queryFn: () => hrApi.departments() });
  const empsQ = useQuery({ queryKey: ['hr-emps'], queryFn: () => hrApi.employeesPicker() });

  const [schedModalOpen, setSchedModalOpen] = React.useState(false);
  const [editingSched, setEditingSched] = React.useState<WorkScheduleDto | null>(null);
  const [schedCode, setSchedCode] = React.useState('');
  const [schedNameLo, setSchedNameLo] = React.useState('');
  const [schedNameEn, setSchedNameEn] = React.useState('');
  const [schedDays, setSchedDays] = React.useState<number[]>([1, 2, 3, 4, 5]);
  const [schedCutoff, setSchedCutoff] = React.useState('10:30');
  const [schedDebounce, setSchedDebounce] = React.useState(120);
  const [schedOtMin, setSchedOtMin] = React.useState(30);
  const [schedOtMax, setSchedOtMax] = React.useState(240);
  const [schedDeptId, setSchedDeptId] = React.useState('');
  const [schedDefault, setSchedDefault] = React.useState(false);

  const [shiftModalOpen, setShiftModalOpen] = React.useState(false);
  const [editingShift, setEditingShift] = React.useState<ShiftDto | null>(null);
  const [shiftSchedId, setShiftSchedId] = React.useState('');
  const [shiftCode, setShiftCode] = React.useState('');
  const [shiftNameLo, setShiftNameLo] = React.useState('');
  const [shiftNameEn, setShiftNameEn] = React.useState('');
  const [shiftStart, setShiftStart] = React.useState('08:00');
  const [shiftEnd, setShiftEnd] = React.useState('17:00');
  const [shiftOvernight, setShiftOvernight] = React.useState(false);
  const [shiftBreakStart, setShiftBreakStart] = React.useState('12:00');
  const [shiftBreakEnd, setShiftBreakEnd] = React.useState('13:00');
  const [shiftBreakMins, setShiftBreakMins] = React.useState(60);
  const [shiftGraceLate, setShiftGraceLate] = React.useState(15);
  const [shiftStdMins, setShiftStdMins] = React.useState(480);

  const [assignMode, setAssignMode] = React.useState<'employee' | 'department' | null>(null);
  const [assignEmpId, setAssignEmpId] = React.useState('');
  const [assignDeptId, setAssignDeptId] = React.useState('');
  const [assignSchedId, setAssignSchedId] = React.useState('');
  const [assignShiftId, setAssignShiftId] = React.useState('');
  const [assignFrom, setAssignFrom] = React.useState(todayStr);

  const [holidayOpen, setHolidayOpen] = React.useState(false);
  const [holDate, setHolDate] = React.useState(todayStr);
  const [holNameLo, setHolNameLo] = React.useState('');
  const [holNameEn, setHolNameEn] = React.useState('');
  const [holScope, setHolScope] = React.useState<'NATIONAL' | 'ORGANIZATION' | 'DEPARTMENT'>(
    'NATIONAL',
  );
  const [holDeptId, setHolDeptId] = React.useState('');

  const [submitting, setSubmitting] = React.useState(false);

  const schedules = schedulesQ.data?.data ?? [];
  const shifts = shiftsQ.data?.data ?? [];

  const openNewSchedule = () => {
    setEditingSched(null);
    setSchedCode('');
    setSchedNameLo('');
    setSchedNameEn('');
    setSchedDays([1, 2, 3, 4, 5]);
    setSchedCutoff('10:30');
    setSchedDebounce(120);
    setSchedOtMin(30);
    setSchedOtMax(240);
    setSchedDeptId('');
    setSchedDefault(false);
    setSchedModalOpen(true);
  };

  const openEditSchedule = (s: WorkScheduleDto) => {
    setEditingSched(s);
    setSchedCode(s.code);
    setSchedNameLo(s.nameLo);
    setSchedNameEn(s.nameEn);
    setSchedDays(s.workingDays);
    setSchedCutoff(s.evaluationCutoffLocal);
    setSchedDebounce(s.duplicateDebounceSeconds);
    setSchedOtMin(s.overtimeMinMinutes);
    setSchedOtMax(s.overtimeMaxDailyMinutes);
    setSchedDeptId(s.departmentId ?? '');
    setSchedDefault(s.isDefault);
    setSchedModalOpen(true);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload = {
        ...(!editingSched ? { code: schedCode.trim().toUpperCase() } : {}),
        nameLo: schedNameLo.trim(),
        nameEn: schedNameEn.trim(),
        workingDays: schedDays,
        evaluationCutoffLocal: schedCutoff,
        duplicateDebounceSeconds: Number(schedDebounce),
        overtimeMinMinutes: Number(schedOtMin),
        overtimeMaxDailyMinutes: Number(schedOtMax),
        departmentId: schedDeptId || null,
        isDefault: schedDefault,
        isPlaceholder: false,
      };
      if (editingSched) {
        await attendanceApi.updateSchedule(editingSched.id, payload);
      } else {
        await attendanceApi.createSchedule(payload);
      }
      setSchedModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['att-schedules'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewShift = () => {
    setEditingShift(null);
    setShiftSchedId(schedules[0]?.id ?? '');
    setShiftCode('');
    setShiftNameLo('');
    setShiftNameEn('');
    setShiftStart('08:00');
    setShiftEnd('17:00');
    setShiftOvernight(false);
    setShiftBreakStart('12:00');
    setShiftBreakEnd('13:00');
    setShiftBreakMins(60);
    setShiftGraceLate(15);
    setShiftStdMins(480);
    setShiftModalOpen(true);
  };

  const openEditShift = (sh: ShiftDto) => {
    setEditingShift(sh);
    setShiftSchedId(sh.workScheduleId);
    setShiftCode(sh.code);
    setShiftNameLo(sh.nameLo);
    setShiftNameEn(sh.nameEn);
    setShiftStart(sh.startTimeLocal);
    setShiftEnd(sh.endTimeLocal);
    setShiftOvernight(sh.isOvernight);
    setShiftBreakStart(sh.breakStartLocal ?? '');
    setShiftBreakEnd(sh.breakEndLocal ?? '');
    setShiftBreakMins(sh.breakMinutes);
    setShiftGraceLate(sh.graceLateMinutes);
    setShiftStdMins(sh.standardWorkMinutes);
    setShiftModalOpen(true);
  };

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload = {
        ...(!editingShift
          ? { workScheduleId: shiftSchedId, code: shiftCode.trim().toUpperCase() }
          : {}),
        nameLo: shiftNameLo.trim(),
        nameEn: shiftNameEn.trim(),
        startTimeLocal: shiftStart,
        endTimeLocal: shiftEnd,
        isOvernight: shiftOvernight || shiftEnd <= shiftStart,
        breakStartLocal: shiftBreakStart || null,
        breakEndLocal: shiftBreakEnd || null,
        breakMinutes: Number(shiftBreakMins),
        graceLateMinutes: Number(shiftGraceLate),
        standardWorkMinutes: Number(shiftStdMins),
        isPlaceholder: false,
      };
      if (editingShift) {
        await attendanceApi.updateShift(editingShift.id, payload);
      } else {
        await attendanceApi.createShift(payload);
      }
      setShiftModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['att-shifts'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (assignMode === 'employee') {
        await attendanceApi.assignEmployeeShift({
          employeeId: assignEmpId,
          workScheduleId: assignSchedId,
          shiftId: assignShiftId,
          effectiveFrom: assignFrom,
        });
      } else if (assignMode === 'department') {
        await attendanceApi.bulkAssignDepartment({
          departmentId: assignDeptId,
          workScheduleId: assignSchedId,
          shiftId: assignShiftId,
          effectiveFrom: assignFrom,
        });
      }
      setAssignMode(null);
      await queryClient.invalidateQueries({ queryKey: ['att-assignments'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await attendanceApi.createHoliday({
        holidayDate: holDate,
        nameLo: holNameLo.trim(),
        nameEn: holNameEn.trim(),
        scope: holScope,
        departmentId: holScope === 'DEPARTMENT' && holDeptId ? holDeptId : null,
      });
      setHolidayOpen(false);
      setHolNameLo('');
      setHolNameEn('');
      await queryClient.invalidateQueries({ queryKey: ['att-holidays'] });
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          {t.attendance.schedules.title}
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {t.attendance.schedules.subtitle}
        </p>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          {errorMsg}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['schedules', t.attendance.schedules.tabs.workSchedules, Settings],
            ['shifts', t.attendance.schedules.tabs.shifts, Clock],
            ['assignments', t.attendance.schedules.tabs.assignments, Users],
            ['holidays', t.attendance.schedules.tabs.holidays, CalendarDays],
          ] as const
        ).map(([key, label, Icon]) => (
          <Button
            key={key}
            size="sm"
            variant={tab === key ? 'primary' : 'outline'}
            onClick={() => setTab(key)}
          >
            <Icon className="mr-1.5 h-3.5 w-3.5" />
            {label}
          </Button>
        ))}
      </div>

      {tab === 'schedules' ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="sm" onClick={openNewSchedule}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.schedules.createSchedule}
            </Button>
          </div>
          {schedulesQ.isLoading ? (
            <SkeletonLoader variant="card" />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {schedules.map((s) => (
                <Card key={s.id}>
                  <CardHeader className="flex flex-row items-start justify-between pb-2">
                    <div>
                      <CardTitle className="text-sm font-semibold">
                        {locale === 'lo' ? s.nameLo : s.nameEn}
                      </CardTitle>
                      <p className="font-mono text-xs text-slate-500">{s.code}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {s.isDefault ? <Badge tone="info">Default</Badge> : null}
                      {s.isPlaceholder ? <Badge tone="warning">Configurable</Badge> : null}
                      <Button size="sm" variant="outline" onClick={() => openEditSchedule(s)}>
                        {t.attendance.schedules.editSchedule}
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    <p>
                      {t.attendance.schedules.workingDays}: {s.workingDays.join(', ')}
                    </p>
                    <p>
                      {t.attendance.schedules.evaluationCutoff}: {s.evaluationCutoffLocal} ICT ·{' '}
                      {t.attendance.schedules.debounceSeconds}: {s.duplicateDebounceSeconds}s
                    </p>
                    <p>
                      OT: {s.overtimeMinMinutes}m min / {s.overtimeMaxDailyMinutes}m max
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'shifts' ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              onClick={openNewShift}
              disabled={schedules.length === 0}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.schedules.createShift}
            </Button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {shifts.map((sh) => (
              <Card key={sh.id}>
                <CardHeader className="flex flex-row items-start justify-between pb-2">
                  <div>
                    <CardTitle className="text-sm font-semibold">
                      {locale === 'lo' ? sh.nameLo : sh.nameEn}
                    </CardTitle>
                    <p className="font-mono text-xs text-slate-500">
                      {sh.code} · {sh.workScheduleCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {sh.isOvernight ? <Badge tone="info">+1d Overnight</Badge> : null}
                    <Button size="sm" variant="outline" onClick={() => openEditShift(sh)}>
                      {t.attendance.schedules.editShift}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <p>
                    {sh.startTimeLocal} – {sh.endTimeLocal} ({sh.standardWorkMinutes}m)
                  </p>
                  <p>
                    {t.attendance.schedules.breakMinutes}: {sh.breakMinutes}m ·{' '}
                    {t.attendance.schedules.graceLate}: {sh.graceLateMinutes}m
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'assignments' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAssignMode('employee');
                setAssignEmpId(empsQ.data?.data[0]?.id ?? '');
                setAssignSchedId(schedules[0]?.id ?? '');
                setAssignShiftId(shifts[0]?.id ?? '');
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.schedules.assignEmployeeShift}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setAssignMode('department');
                setAssignDeptId(deptsQ.data?.data[0]?.id ?? '');
                setAssignSchedId(schedules[0]?.id ?? '');
                setAssignShiftId(shifts[0]?.id ?? '');
              }}
            >
              <Users className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.schedules.bulkAssignDepartment}
            </Button>
          </div>
          <Card>
            <CardContent className="pt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">{t.attendance.columns.employee}</th>
                    <th className="py-2 pr-3">{t.attendance.columns.department}</th>
                    <th className="py-2 pr-3">{t.attendance.columns.shift}</th>
                    <th className="py-2 pr-3">{t.attendance.schedules.effectiveFrom}</th>
                    <th className="py-2">{t.attendance.schedules.effectiveTo}</th>
                  </tr>
                </thead>
                <tbody>
                  {(assignmentsQ.data?.data ?? []).map((a) => (
                    <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td className="py-2 pr-3">
                        {a.employeeCode} · {locale === 'lo' ? a.fullNameLo : a.fullNameEn}
                      </td>
                      <td className="py-2 pr-3">{a.departmentCode}</td>
                      <td className="py-2 pr-3">
                        {a.shiftCode} ({a.startTimeLocal}-{a.endTimeLocal}
                        {a.isOvernight ? ' +1d' : ''})
                      </td>
                      <td className="py-2 pr-3 font-mono">{a.effectiveFrom}</td>
                      <td className="py-2 font-mono">{a.effectiveTo ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'holidays' ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="sm" onClick={() => setHolidayOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t.attendance.schedules.createHoliday}
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {(holidaysQ.data?.data ?? []).map((h) => (
              <Card key={h.id}>
                <CardContent className="pt-4 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#0057B8] dark:text-[#0EA5E9]">
                      {h.holidayDate}
                    </span>
                    <StatusBadge status={h.scope} />
                  </div>
                  <p className="font-medium text-sm text-slate-900 dark:text-slate-100">
                    {locale === 'lo' ? h.nameLo : h.nameEn}
                  </p>
                  {h.departmentCode ? <p className="text-slate-500">{h.departmentCode}</p> : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      <FormDialog
        open={schedModalOpen}
        onClose={() => setSchedModalOpen(false)}
        title={
          editingSched ? t.attendance.schedules.editSchedule : t.attendance.schedules.createSchedule
        }
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSaveSchedule(e)} className="space-y-3">
          {!editingSched ? (
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.scheduleCode}
              </label>
              <Input value={schedCode} onChange={(e) => setSchedCode(e.target.value)} required />
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Name (LO)</label>
              <Input
                value={schedNameLo}
                onChange={(e) => setSchedNameLo(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Name (EN)</label>
              <Input
                value={schedNameEn}
                onChange={(e) => setSchedNameEn(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.attendance.schedules.workingDays}
            </label>
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <label key={d} className="inline-flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={schedDays.includes(d)}
                    onChange={(e) =>
                      setSchedDays((prev) =>
                        e.target.checked ? [...prev, d].sort() : prev.filter((x) => x !== d),
                      )
                    }
                  />
                  <span>{d}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.evaluationCutoff}
              </label>
              <Input
                value={schedCutoff}
                onChange={(e) => setSchedCutoff(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.debounceSeconds}
              </label>
              <Input
                type="number"
                value={schedDebounce}
                onChange={(e) => setSchedDebounce(Number(e.target.value))}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.otMinMinutes}
              </label>
              <Input
                type="number"
                value={schedOtMin}
                onChange={(e) => setSchedOtMin(Number(e.target.value))}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.otMaxMinutes}
              </label>
              <Input
                type="number"
                value={schedOtMax}
                onChange={(e) => setSchedOtMax(Number(e.target.value))}
                required
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={schedDefault}
              onChange={(e) => setSchedDefault(e.target.checked)}
            />
            <span>Default Organization Schedule</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSchedModalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title={editingShift ? t.attendance.schedules.editShift : t.attendance.schedules.createShift}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleSaveShift(e)} className="space-y-3">
          {!editingShift ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.attendance.schedules.scheduleCode}
                </label>
                <Select value={shiftSchedId} onChange={(e) => setShiftSchedId(e.target.value)}>
                  {schedules.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {t.attendance.schedules.shiftCode}
                </label>
                <Input value={shiftCode} onChange={(e) => setShiftCode(e.target.value)} required />
              </div>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Name (LO)</label>
              <Input
                value={shiftNameLo}
                onChange={(e) => setShiftNameLo(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Name (EN)</label>
              <Input
                value={shiftNameEn}
                onChange={(e) => setShiftNameEn(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.startTime}
              </label>
              <Input value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.endTime}
              </label>
              <Input value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.breakMinutes}
              </label>
              <Input
                type="number"
                value={shiftBreakMins}
                onChange={(e) => setShiftBreakMins(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.graceLate}
              </label>
              <Input
                type="number"
                value={shiftGraceLate}
                onChange={(e) => setShiftGraceLate(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.standardMinutes}
              </label>
              <Input
                type="number"
                value={shiftStdMins}
                onChange={(e) => setShiftStdMins(Number(e.target.value))}
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={shiftOvernight}
              onChange={(e) => setShiftOvernight(e.target.checked)}
            />
            <span>{t.attendance.schedules.isOvernight}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShiftModalOpen(false)}
            >
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={assignMode !== null}
        onClose={() => setAssignMode(null)}
        title={
          assignMode === 'department'
            ? t.attendance.schedules.bulkAssignDepartment
            : t.attendance.schedules.assignEmployeeShift
        }
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleAssignSubmit(e)} className="space-y-3">
          {assignMode === 'employee' ? (
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.columns.employee}
              </label>
              <Select value={assignEmpId} onChange={(e) => setAssignEmpId(e.target.value)}>
                {(empsQ.data?.data ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.columns.department}
              </label>
              <Select value={assignDeptId} onChange={(e) => setAssignDeptId(e.target.value)}>
                {(deptsQ.data?.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.scheduleCode}
              </label>
              <Select value={assignSchedId} onChange={(e) => setAssignSchedId(e.target.value)}>
                {schedules.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.shiftCode}
              </label>
              <Select value={assignShiftId} onChange={(e) => setAssignShiftId(e.target.value)}>
                {shifts
                  .filter((sh) => !assignSchedId || sh.workScheduleId === assignSchedId)
                  .map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {sh.code} ({sh.startTimeLocal}-{sh.endTimeLocal})
                    </option>
                  ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.attendance.schedules.effectiveFrom}
            </label>
            <Input
              type="date"
              value={assignFrom}
              onChange={(e) => setAssignFrom(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setAssignMode(null)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={holidayOpen}
        onClose={() => setHolidayOpen(false)}
        title={t.attendance.schedules.createHoliday}
        closeLabel={t.app.close}
      >
        <form onSubmit={(e) => void handleCreateHoliday(e)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.holidayDate}
              </label>
              <Input
                type="date"
                value={holDate}
                onChange={(e) => setHolDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.schedules.holidayScope}
              </label>
              <Select
                value={holScope}
                onChange={(e) =>
                  setHolScope(e.target.value as 'NATIONAL' | 'ORGANIZATION' | 'DEPARTMENT')
                }
              >
                <option value="NATIONAL">NATIONAL</option>
                <option value="ORGANIZATION">ORGANIZATION</option>
                <option value="DEPARTMENT">DEPARTMENT</option>
              </Select>
            </div>
          </div>
          {holScope === 'DEPARTMENT' ? (
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.attendance.columns.department}
              </label>
              <Select value={holDeptId} onChange={(e) => setHolDeptId(e.target.value)}>
                <option value="">--</option>
                {(deptsQ.data?.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Name (LO)</label>
              <Input value={holNameLo} onChange={(e) => setHolNameLo(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Name (EN)</label>
              <Input value={holNameEn} onChange={(e) => setHolNameEn(e.target.value)} required />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setHolidayOpen(false)}>
              {t.app.cancel}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {t.app.save}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

export default function AttendanceSchedulesPage() {
  return (
    <AppShell requiredPermission="attendance:schedule:manage">
      <SchedulesInner />
    </AppShell>
  );
}

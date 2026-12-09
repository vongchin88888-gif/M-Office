'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatVientianeTimestamp, getTodayVientianeDateStr } from '@moffice/config';
import type {
  DepartmentDto,
  DriverDto,
  VehicleAvailabilitySlotDto,
  VehicleBookingRowDto,
  VehicleDto,
  VehicleFuelTypeDto,
  VehicleMaintenanceLogDto,
  VehicleMaintenanceTypeDto,
  VehicleStatusDto,
  VehicleTypeDto,
} from '@moffice/types';
import {
  ApprovalTimeline,
  Badge,
  Button,
  FormDialog,
  Input,
  Select,
  StatusBadge,
} from '@moffice/ui';
import { AlertTriangle, CheckCircle2, ExternalLink, RotateCcw, XCircle } from 'lucide-react';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, approvalsApi, hrApi, vehiclesApi } from '@/lib/api';

function toIctDateInput(isoUtc: string | undefined, fallbackDate: string): string {
  if (!isoUtc) return fallbackDate;
  const dt = new Date(isoUtc);
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Vientiane',
  }).format(dt);
}

function toIctTimeInput(isoUtc: string | undefined, fallbackTime: string): string {
  if (!isoUtc) return fallbackTime;
  const dt = new Date(isoUtc);
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Vientiane',
  }).format(dt);
}

function toUtcIsoFromIct(dateStr: string, timeStr: string): string {
  const safeTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
  return new Date(`${dateStr}T${safeTime}.000+07:00`).toISOString();
}

export function VehicleBookingDialog({
  open,
  vehicles,
  drivers,
  availabilitySlots,
  existingBooking,
  initialVehicleId,
  initialDateLocal,
  onClose,
  onSaved,
}: {
  open: boolean;
  vehicles: VehicleDto[];
  drivers: DriverDto[];
  availabilitySlots?: VehicleAvailabilitySlotDto[];
  existingBooking?: VehicleBookingRowDto | null;
  initialVehicleId?: string;
  initialDateLocal?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale, t } = useAppContext();
  const isEdit = Boolean(existingBooking);
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [purposeLo, setPurposeLo] = React.useState('');
  const [purposeEn, setPurposeEn] = React.useState('');
  const [destinationLo, setDestinationLo] = React.useState('');
  const [destinationEn, setDestinationEn] = React.useState('');
  const [vehicleId, setVehicleId] = React.useState('');
  const [driverId, setDriverId] = React.useState('');
  const [passengerCount, setPassengerCount] = React.useState('2');
  const [requiresDriver, setRequiresDriver] = React.useState(true);
  const [depDate, setDepDate] = React.useState(todayLocal);
  const [depTime, setDepTime] = React.useState('08:30');
  const [retDate, setRetDate] = React.useState(todayLocal);
  const [retTime, setRetTime] = React.useState('16:30');
  const [notes, setNotes] = React.useState('');
  const [submitForApproval, setSubmitForApproval] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (existingBooking) {
      setPurposeLo(existingBooking.purposeLo);
      setPurposeEn(existingBooking.purposeEn);
      setDestinationLo(existingBooking.destinationLo);
      setDestinationEn(existingBooking.destinationEn);
      setVehicleId(existingBooking.vehicleId ?? '');
      setDriverId(existingBooking.driverId ?? '');
      setPassengerCount(String(existingBooking.passengerCount));
      setRequiresDriver(existingBooking.requiresDriver);
      setDepDate(toIctDateInput(existingBooking.departureAtUtc, todayLocal));
      setDepTime(toIctTimeInput(existingBooking.departureAtUtc, '08:30'));
      setRetDate(toIctDateInput(existingBooking.returnAtUtc, todayLocal));
      setRetTime(toIctTimeInput(existingBooking.returnAtUtc, '16:30'));
      setNotes(existingBooking.notes ?? '');
      setSubmitForApproval(true);
    } else {
      const defDate = initialDateLocal || todayLocal;
      setPurposeLo('');
      setPurposeEn('');
      setDestinationLo('');
      setDestinationEn('');
      setVehicleId(initialVehicleId ?? '');
      setDriverId('');
      setPassengerCount('2');
      setRequiresDriver(true);
      setDepDate(defDate);
      setDepTime('08:30');
      setRetDate(defDate);
      setRetTime('16:30');
      setNotes('');
      setSubmitForApproval(true);
    }
  }, [open, existingBooking, initialVehicleId, initialDateLocal, todayLocal]);

  const conflictWarning = React.useMemo(() => {
    if (!availabilitySlots || !vehicleId || !depDate || !retDate) return null;
    const startMs = Date.parse(toUtcIsoFromIct(depDate, depTime));
    const endMs = Date.parse(toUtcIsoFromIct(retDate, retTime));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
    const hit = availabilitySlots.find((s) => {
      if (existingBooking && s.requestId === existingBooking.id) return false;
      if (s.vehicleId !== vehicleId) return false;
      const sStart = Date.parse(s.departureAtUtc);
      const sEnd = Date.parse(s.returnAtUtc);
      return startMs < sEnd && sStart < endMs;
    });
    return hit ?? null;
  }, [availabilitySlots, vehicleId, depDate, depTime, retDate, retTime, existingBooking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const departureAtUtc = toUtcIsoFromIct(depDate, depTime);
      const returnAtUtc = toUtcIsoFromIct(retDate, retTime);
      if (isEdit && existingBooking) {
        await vehiclesApi.updateBooking(existingBooking.id, {
          vehicleId: vehicleId || null,
          driverId: requiresDriver ? driverId || null : null,
          purposeLo: purposeLo.trim() || purposeEn.trim(),
          purposeEn: purposeEn.trim() || purposeLo.trim(),
          destinationLo: destinationLo.trim() || destinationEn.trim(),
          destinationEn: destinationEn.trim() || destinationLo.trim(),
          passengerCount: Number(passengerCount) || 1,
          requiresDriver,
          departureAtUtc,
          returnAtUtc,
          notes: notes.trim() || null,
        });
      } else {
        await vehiclesApi.createBooking({
          vehicleId: vehicleId || null,
          driverId: requiresDriver ? driverId || null : null,
          purposeLo: purposeLo.trim() || purposeEn.trim(),
          purposeEn: purposeEn.trim() || purposeLo.trim(),
          destinationLo: destinationLo.trim() || destinationEn.trim(),
          destinationEn: destinationEn.trim() || destinationLo.trim(),
          passengerCount: Number(passengerCount) || 1,
          requiresDriver,
          departureAtUtc,
          returnAtUtc,
          notes: notes.trim() || null,
          submitForApproval,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={isEdit ? t.vehicles.actions.editBooking : t.vehicles.actions.newBooking}
      description={t.vehicles.privacyNoticeLabel}
      closeLabel={t.app.close}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {conflictWarning ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {conflictWarning.requestCode} ·{' '}
              {locale === 'lo' ? conflictWarning.destinationLo : conflictWarning.destinationEn}
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.purposeLo}</label>
            <Input
              required
              value={purposeLo}
              onChange={(e) => setPurposeLo(e.target.value)}
              placeholder={locale === 'lo' ? 'ວຽກລົງພື້ນທີ່...' : 'Field inspection...'}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.purposeEn}</label>
            <Input
              required
              value={purposeEn}
              onChange={(e) => setPurposeEn(e.target.value)}
              placeholder="Field inspection..."
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.destinationLo}
            </label>
            <Input
              required
              value={destinationLo}
              onChange={(e) => setDestinationLo(e.target.value)}
              placeholder={locale === 'lo' ? 'ແຂວງ/ເມືອງ...' : 'Vientiane Province'}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.destinationEn}
            </label>
            <Input
              required
              value={destinationEn}
              onChange={(e) => setDestinationEn(e.target.value)}
              placeholder="Vientiane Province"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.departureAt}
            </label>
            <Input
              type="date"
              required
              value={depDate}
              onChange={(e) => setDepDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">&nbsp;</label>
            <Input
              type="time"
              required
              value={depTime}
              onChange={(e) => setDepTime(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.returnAt}</label>
            <Input
              type="date"
              required
              value={retDate}
              onChange={(e) => setRetDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">&nbsp;</label>
            <Input
              type="time"
              required
              value={retTime}
              onChange={(e) => setRetTime(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.plateNumber}
            </label>
            <Select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">{t.vehicles.messages.noVehicleAssigned}</option>
              {vehicles
                .filter((v) => v.status !== 'INACTIVE')
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} · {v.make} {v.model} ({v.capacitySeats})
                  </option>
                ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.driverCode}</label>
            <Select
              value={driverId}
              disabled={!requiresDriver}
              onChange={(e) => setDriverId(e.target.value)}
            >
              <option value="">{t.vehicles.messages.noDriverAssigned}</option>
              {drivers
                .filter((d) => d.isAvailable)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.driverCode} · {locale === 'lo' ? d.fullNameLo : d.fullNameEn}
                  </option>
                ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.passengerCount}
            </label>
            <Input
              type="number"
              min={1}
              max={60}
              required
              value={passengerCount}
              onChange={(e) => setPassengerCount(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={requiresDriver}
              onChange={(e) => setRequiresDriver(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>{t.vehicles.fields.requiresDriver}</span>
          </label>
          {!isEdit ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={submitForApproval}
                onChange={(e) => setSubmitForApproval(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>{t.vehicles.actions.submitBooking}</span>
            </label>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.conditionNotes}
          </label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : isEdit ? t.app.save : t.vehicles.actions.submitBooking}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function VehicleFormDialog({
  open,
  departments,
  existingVehicle,
  onClose,
  onSaved,
}: {
  open: boolean;
  departments: DepartmentDto[];
  existingVehicle?: VehicleDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale, t } = useAppContext();
  const isEdit = Boolean(existingVehicle);
  const [vehicleCode, setVehicleCode] = React.useState('');
  const [plateNumber, setPlateNumber] = React.useState('');
  const [make, setMake] = React.useState('');
  const [model, setModel] = React.useState('');
  const [year, setYear] = React.useState('2025');
  const [vehicleType, setVehicleType] = React.useState<VehicleTypeDto>('SUV');
  const [fuelType, setFuelType] = React.useState<VehicleFuelTypeDto>('DIESEL');
  const [capacitySeats, setCapacitySeats] = React.useState('7');
  const [departmentId, setDepartmentId] = React.useState('');
  const [odometerKm, setOdometerKm] = React.useState('0');
  const [status, setStatus] = React.useState<VehicleStatusDto>('AVAILABLE');
  const [registrationExpiryDate, setRegistrationExpiryDate] = React.useState('');
  const [insuranceExpiryDate, setInsuranceExpiryDate] = React.useState('');
  const [inspectionExpiryDate, setInspectionExpiryDate] = React.useState('');
  const [nextMaintenanceDate, setNextMaintenanceDate] = React.useState('');
  const [nextMaintenanceKm, setNextMaintenanceKm] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (existingVehicle) {
      setVehicleCode(existingVehicle.vehicleCode);
      setPlateNumber(existingVehicle.plateNumber);
      setMake(existingVehicle.make);
      setModel(existingVehicle.model);
      setYear(existingVehicle.year ? String(existingVehicle.year) : '');
      setVehicleType(existingVehicle.vehicleType);
      setFuelType(existingVehicle.fuelType);
      setCapacitySeats(String(existingVehicle.capacitySeats));
      setDepartmentId(existingVehicle.departmentId ?? '');
      setOdometerKm(String(existingVehicle.odometerKm));
      setStatus(existingVehicle.status);
      setRegistrationExpiryDate(existingVehicle.registrationExpiryDate ?? '');
      setInsuranceExpiryDate(existingVehicle.insuranceExpiryDate ?? '');
      setInspectionExpiryDate(existingVehicle.inspectionExpiryDate ?? '');
      setNextMaintenanceDate(existingVehicle.nextMaintenanceDate ?? '');
      setNextMaintenanceKm(
        existingVehicle.nextMaintenanceKm !== null ? String(existingVehicle.nextMaintenanceKm) : '',
      );
    } else {
      setVehicleCode('');
      setPlateNumber('');
      setMake('');
      setModel('');
      setYear('2025');
      setVehicleType('SUV');
      setFuelType('DIESEL');
      setCapacitySeats('7');
      setDepartmentId('');
      setOdometerKm('0');
      setStatus('AVAILABLE');
      setRegistrationExpiryDate('');
      setInsuranceExpiryDate('');
      setInspectionExpiryDate('');
      setNextMaintenanceDate('');
      setNextMaintenanceKm('');
    }
  }, [open, existingVehicle]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = {
        plateNumber: plateNumber.trim(),
        make: make.trim(),
        model: model.trim(),
        year: year ? Number(year) : null,
        vehicleType,
        fuelType,
        capacitySeats: Number(capacitySeats) || 5,
        departmentId: departmentId || null,
        odometerKm: Math.max(0, Number(odometerKm) || 0),
        registrationExpiryDate: registrationExpiryDate || null,
        insuranceExpiryDate: insuranceExpiryDate || null,
        inspectionExpiryDate: inspectionExpiryDate || null,
        nextMaintenanceDate: nextMaintenanceDate || null,
        nextMaintenanceKm: nextMaintenanceKm ? Number(nextMaintenanceKm) : null,
        status,
      };
      if (isEdit && existingVehicle) {
        await vehiclesApi.updateVehicle(existingVehicle.id, payload);
      } else {
        await vehiclesApi.createVehicle({
          vehicleCode: vehicleCode.trim(),
          ...payload,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={isEdit ? t.vehicles.actions.editVehicle : t.vehicles.actions.registerVehicle}
      closeLabel={t.app.close}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.vehicleCode}
            </label>
            <Input
              required
              disabled={isEdit}
              value={vehicleCode}
              onChange={(e) => setVehicleCode(e.target.value)}
              placeholder="VEH-004"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.plateNumber}
            </label>
            <Input
              required
              value={plateNumber}
              onChange={(e) => setPlateNumber(e.target.value)}
              placeholder="ກກ-9988 ນວ"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.vehicleType}
            </label>
            <Select
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as VehicleTypeDto)}
            >
              {(['SEDAN', 'SUV', 'PICKUP', 'VAN', 'MINIBUS', 'TRUCK'] as VehicleTypeDto[]).map(
                (vt) => (
                  <option key={vt} value={vt}>
                    {t.vehicles.types[vt]}
                  </option>
                ),
              )}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.make}</label>
            <Input
              required
              value={make}
              onChange={(e) => setMake(e.target.value)}
              placeholder="Toyota"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.model}</label>
            <Input
              required
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Fortuner"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.year}</label>
            <Input
              type="number"
              min={1980}
              max={2100}
              value={year}
              onChange={(e) => setYear(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.capacitySeats}
            </label>
            <Input
              type="number"
              min={1}
              max={60}
              required
              value={capacitySeats}
              onChange={(e) => setCapacitySeats(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.fuelType}</label>
            <Select
              value={fuelType}
              onChange={(e) => setFuelType(e.target.value as VehicleFuelTypeDto)}
            >
              {(['GASOLINE', 'DIESEL', 'HYBRID', 'ELECTRIC'] as VehicleFuelTypeDto[]).map((ft) => (
                <option key={ft} value={ft}>
                  {t.vehicles.types[ft]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.odometerKm}</label>
            <Input
              type="number"
              min={0}
              required
              value={odometerKm}
              onChange={(e) => setOdometerKm(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.hr.navDepartments}</label>
            <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">{t.app.allDepartments}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.statusLabel}
            </label>
            <Select value={status} onChange={(e) => setStatus(e.target.value as VehicleStatusDto)}>
              {(['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'INACTIVE'] as VehicleStatusDto[]).map(
                (st) => (
                  <option key={st} value={st}>
                    {t.vehicles.statuses[st]}
                  </option>
                ),
              )}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.registrationExpiry}
            </label>
            <Input
              type="date"
              value={registrationExpiryDate}
              onChange={(e) => setRegistrationExpiryDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.insuranceExpiry}
            </label>
            <Input
              type="date"
              value={insuranceExpiryDate}
              onChange={(e) => setInsuranceExpiryDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.inspectionExpiry}
            </label>
            <Input
              type="date"
              value={inspectionExpiryDate}
              onChange={(e) => setInspectionExpiryDate(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.nextMaintenanceDate}
            </label>
            <Input
              type="date"
              value={nextMaintenanceDate}
              onChange={(e) => setNextMaintenanceDate(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.nextMaintenanceKm}
            </label>
            <Input
              type="number"
              min={0}
              value={nextMaintenanceKm}
              onChange={(e) => setNextMaintenanceKm(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function DriverFormDialog({
  open,
  existingDriver,
  onClose,
  onSaved,
}: {
  open: boolean;
  existingDriver?: DriverDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale, t, hasPermission } = useAppContext();
  const isEdit = Boolean(existingDriver);
  const canPickEmployees = hasPermission('hr:employee:view');
  const [driverCode, setDriverCode] = React.useState('');
  const [employeeId, setEmployeeId] = React.useState('');
  const [licenseNumber, setLicenseNumber] = React.useState('');
  const [licenseCategory, setLicenseCategory] = React.useState('B');
  const [licenseExpiryDate, setLicenseExpiryDate] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const employeesQuery = useQuery({
    queryKey: ['hr-employees-picker-m09'],
    queryFn: () => hrApi.employeesPicker(),
    enabled: open && canPickEmployees && !isEdit,
  });

  React.useEffect(() => {
    if (!open) return;
    setDriverCode(existingDriver?.driverCode ?? '');
    setEmployeeId(existingDriver?.employeeId ?? '');
    setLicenseNumber(existingDriver?.licenseNumber ?? '');
    setLicenseCategory(existingDriver?.licenseCategory ?? 'B');
    setLicenseExpiryDate(existingDriver?.licenseExpiryDate ?? '');
    setErrorMsg(null);
  }, [open, existingDriver]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      if (isEdit && existingDriver) {
        await vehiclesApi.updateDriver(existingDriver.id, {
          licenseNumber: licenseNumber.trim(),
          licenseCategory: licenseCategory.trim() || 'B',
          licenseExpiryDate,
        });
      } else {
        await vehiclesApi.createDriver({
          driverCode: driverCode.trim(),
          employeeId: employeeId.trim(),
          licenseNumber: licenseNumber.trim(),
          licenseCategory: licenseCategory.trim() || 'B',
          licenseExpiryDate,
          isAvailable: true,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={isEdit ? t.vehicles.actions.editDriver : t.vehicles.actions.registerDriver}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.driverCode}</label>
          <Input
            required
            disabled={isEdit}
            value={driverCode}
            onChange={(e) => setDriverCode(e.target.value)}
            placeholder="DRV-002"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.employee}</label>
          {isEdit && existingDriver ? (
            <Input
              disabled
              value={`${locale === 'lo' ? existingDriver.fullNameLo : existingDriver.fullNameEn} (${existingDriver.departmentCode})`}
            />
          ) : canPickEmployees && employeesQuery.data?.data ? (
            <Select required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">--</option>
              {employeesQuery.data.data.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn} (
                  {emp.departmentCode})
                </option>
              ))}
            </Select>
          ) : (
            <Input
              required
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              placeholder="Employee UUID"
            />
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.licenseNumber}
            </label>
            <Input
              required
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="LA-VT-2026-009"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.licenseCategory}
            </label>
            <Input
              required
              value={licenseCategory}
              onChange={(e) => setLicenseCategory(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.licenseExpiry}
            </label>
            <Input
              type="date"
              required
              value={licenseExpiryDate}
              onChange={(e) => setLicenseExpiryDate(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function AssignVehicleDriverDialog({
  booking,
  vehicles,
  drivers,
  onClose,
  onSaved,
}: {
  booking: VehicleBookingRowDto | null;
  vehicles: VehicleDto[];
  drivers: DriverDto[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale, t } = useAppContext();
  const [vehicleId, setVehicleId] = React.useState('');
  const [driverId, setDriverId] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!booking) return;
    setVehicleId(booking.vehicleId ?? '');
    setDriverId(booking.driverId ?? '');
    setErrorMsg(null);
  }, [booking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await vehiclesApi.assignBooking(booking.id, {
        vehicleId,
        driverId: driverId || null,
      });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(booking)}
      onClose={onClose}
      title={`${t.vehicles.actions.assignVehicleDriver} (${booking?.requestCode ?? ''})`}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.plateNumber}</label>
          <Select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">--</option>
            {vehicles
              .filter((v) => v.status !== 'INACTIVE')
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} · {v.make} {v.model} ({v.capacitySeats})
                </option>
              ))}
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.driverCode}</label>
          <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">{t.vehicles.messages.noDriverAssigned}</option>
            {drivers
              .filter((d) => d.isAvailable)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.driverCode} · {locale === 'lo' ? d.fullNameLo : d.fullNameEn}
                </option>
              ))}
          </Select>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function DispatchVehicleDialog({
  booking,
  vehicles,
  drivers,
  onClose,
  onSaved,
}: {
  booking: VehicleBookingRowDto | null;
  vehicles: VehicleDto[];
  drivers: DriverDto[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale, t } = useAppContext();
  const [vehicleId, setVehicleId] = React.useState('');
  const [driverId, setDriverId] = React.useState('');
  const [startOdometerKm, setStartOdometerKm] = React.useState('0');
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!booking) return;
    const vid = booking.vehicleId ?? vehicles.find((v) => v.status === 'AVAILABLE')?.id ?? '';
    setVehicleId(vid);
    setDriverId(booking.driverId ?? '');
    const matched = vehicles.find((v) => v.id === vid);
    setStartOdometerKm(matched ? String(matched.odometerKm) : '0');
    setNotes('');
    setErrorMsg(null);
  }, [booking, vehicles]);

  const handleVehicleChange = (nextVid: string) => {
    setVehicleId(nextVid);
    const matched = vehicles.find((v) => v.id === nextVid);
    if (matched) setStartOdometerKm(String(matched.odometerKm));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await vehiclesApi.dispatchBooking(booking.id, {
        vehicleId: vehicleId || undefined,
        driverId: driverId || null,
        startOdometerKm: Number(startOdometerKm),
        notes: notes.trim() || null,
      });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(booking)}
      onClose={onClose}
      title={`${t.vehicles.actions.dispatchVehicle} (${booking?.requestCode ?? ''})`}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.plateNumber}</label>
          <Select required value={vehicleId} onChange={(e) => handleVehicleChange(e.target.value)}>
            <option value="">--</option>
            {vehicles
              .filter((v) => v.status !== 'INACTIVE')
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} · {v.odometerKm} km
                </option>
              ))}
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.driverCode}</label>
          <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">{t.vehicles.messages.noDriverAssigned}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.driverCode} · {locale === 'lo' ? d.fullNameLo : d.fullNameEn}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.startOdometerKm}
          </label>
          <Input
            type="number"
            min={0}
            required
            value={startOdometerKm}
            onChange={(e) => setStartOdometerKm(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.conditionNotes}
          </label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.vehicles.actions.dispatchVehicle}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function ReturnVehicleDialog({
  booking,
  onClose,
  onSaved,
}: {
  booking: VehicleBookingRowDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useAppContext();
  const [endOdometerKm, setEndOdometerKm] = React.useState('0');
  const [conditionNotes, setConditionNotes] = React.useState('');
  const [flagForMaintenance, setFlagForMaintenance] = React.useState(false);
  const [includeFuel, setIncludeFuel] = React.useState(false);
  const [liters, setLiters] = React.useState('30');
  const [unitPrice, setUnitPrice] = React.useState('19500');
  const [stationName, setStationName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!booking) return;
    setEndOdometerKm(String(booking.tripLog?.startOdometerKm ?? 0));
    setConditionNotes('');
    setFlagForMaintenance(false);
    setIncludeFuel(false);
    setLiters('30');
    setUnitPrice('19500');
    setStationName('');
    setErrorMsg(null);
  }, [booking]);

  const startKm = booking?.tripLog?.startOdometerKm ?? 0;
  const computedDistance = Math.max(0, (Number(endOdometerKm) || 0) - startKm);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await vehiclesApi.returnBooking(booking.id, {
        endOdometerKm: Number(endOdometerKm),
        conditionNotes: conditionNotes.trim() || null,
        flagForMaintenance,
        fuelRefill: includeFuel
          ? {
              odometerKm: Number(endOdometerKm),
              liters: Number(liters),
              unitPrice: Number(unitPrice),
              stationName: stationName.trim() || null,
            }
          : null,
      });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(booking)}
      onClose={onClose}
      title={`${t.vehicles.actions.returnVehicle} (${booking?.requestCode ?? ''})`}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-900">
          <span>
            {t.vehicles.fields.startOdometerKm}: <strong className="font-mono">{startKm} km</strong>
          </span>
          <Badge tone="info" className="font-mono">
            {t.vehicles.fields.distanceKm}: {computedDistance} km
          </Badge>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.endOdometerKm}
          </label>
          <Input
            type="number"
            min={0}
            required
            value={endOdometerKm}
            onChange={(e) => setEndOdometerKm(e.target.value)}
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.conditionNotes}
          </label>
          <Input value={conditionNotes} onChange={(e) => setConditionNotes(e.target.value)} />
        </div>

        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={flagForMaintenance}
            onChange={(e) => setFlagForMaintenance(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          <span>{t.vehicles.fields.flagForMaintenance}</span>
        </label>

        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={includeFuel}
            onChange={(e) => setIncludeFuel(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          <span>{t.vehicles.actions.logFuel}</span>
        </label>

        {includeFuel ? (
          <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
            <div>
              <label className="mb-1 block text-[11px]">{t.vehicles.fields.liters}</label>
              <Input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={liters}
                onChange={(e) => setLiters(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]">{t.vehicles.fields.unitPrice}</label>
              <Input
                type="number"
                min={0}
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]">{t.vehicles.fields.stationName}</label>
              <Input value={stationName} onChange={(e) => setStationName(e.target.value)} />
            </div>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.vehicles.actions.returnVehicle}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function FuelLogDialog({
  open,
  vehicles,
  defaultVehicleId,
  onClose,
  onSaved,
}: {
  open: boolean;
  vehicles: VehicleDto[];
  defaultVehicleId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useAppContext();
  const [vehicleId, setVehicleId] = React.useState('');
  const [odometerKm, setOdometerKm] = React.useState('0');
  const [liters, setLiters] = React.useState('30');
  const [unitPrice, setUnitPrice] = React.useState('19500');
  const [stationName, setStationName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const vid = defaultVehicleId || vehicles[0]?.id || '';
    setVehicleId(vid);
    const v = vehicles.find((row) => row.id === vid);
    setOdometerKm(v ? String(v.odometerKm) : '0');
    setLiters('30');
    setUnitPrice('19500');
    setStationName('');
    setErrorMsg(null);
  }, [open, vehicles, defaultVehicleId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await vehiclesApi.createFuelLog({
        vehicleId,
        odometerKm: Number(odometerKm),
        liters: Number(liters),
        unitPrice: Number(unitPrice),
        stationName: stationName.trim() || null,
      });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={t.vehicles.actions.logFuel}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.plateNumber}</label>
          <Select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">--</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plateNumber} · {v.make} {v.model}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.odometerKm}</label>
            <Input
              type="number"
              min={0}
              required
              value={odometerKm}
              onChange={(e) => setOdometerKm(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.liters}</label>
            <Input
              type="number"
              step="0.01"
              min="0.1"
              required
              value={liters}
              onChange={(e) => setLiters(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.unitPrice}</label>
            <Input
              type="number"
              min={0}
              required
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.stationName}</label>
          <Input value={stationName} onChange={(e) => setStationName(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function MaintenanceLogDialog({
  open,
  vehicles,
  defaultVehicleId,
  existingLog,
  onClose,
  onSaved,
}: {
  open: boolean;
  vehicles: VehicleDto[];
  defaultVehicleId?: string;
  existingLog?: VehicleMaintenanceLogDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useAppContext();
  const todayLocal = React.useMemo(() => getTodayVientianeDateStr(), []);
  const isCompleteMode = Boolean(existingLog);

  const [vehicleId, setVehicleId] = React.useState('');
  const [maintenanceType, setMaintenanceType] =
    React.useState<VehicleMaintenanceTypeDto>('ROUTINE_SERVICE');
  const [scheduledDateLocal, setScheduledDateLocal] = React.useState(todayLocal);
  const [vendorName, setVendorName] = React.useState('');
  const [descriptionLo, setDescriptionLo] = React.useState('');
  const [descriptionEn, setDescriptionEn] = React.useState('');
  const [odometerKm, setOdometerKm] = React.useState('0');
  const [nextServiceKm, setNextServiceKm] = React.useState('');
  const [nextServiceDateLocal, setNextServiceDateLocal] = React.useState('');
  const [costAmount, setCostAmount] = React.useState('0');
  const [putVehicleInMaintenance, setPutVehicleInMaintenance] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (existingLog) {
      setVehicleId(existingLog.vehicleId);
      setMaintenanceType(existingLog.maintenanceType);
      setScheduledDateLocal(existingLog.scheduledDateLocal);
      setVendorName(existingLog.vendorName ?? '');
      setDescriptionLo(existingLog.descriptionLo);
      setDescriptionEn(existingLog.descriptionEn);
      setOdometerKm(String(existingLog.odometerKm));
      setNextServiceKm(existingLog.nextServiceKm ? String(existingLog.nextServiceKm) : '');
      setNextServiceDateLocal(existingLog.nextServiceDateLocal ?? '');
      setCostAmount(String(existingLog.costAmount));
      setPutVehicleInMaintenance(false);
    } else {
      const vid = defaultVehicleId || vehicles[0]?.id || '';
      setVehicleId(vid);
      const v = vehicles.find((row) => row.id === vid);
      setMaintenanceType('ROUTINE_SERVICE');
      setScheduledDateLocal(todayLocal);
      setVendorName('');
      setDescriptionLo('');
      setDescriptionEn('');
      setOdometerKm(v ? String(v.odometerKm) : '0');
      setNextServiceKm('');
      setNextServiceDateLocal('');
      setCostAmount('0');
      setPutVehicleInMaintenance(true);
    }
  }, [open, existingLog, vehicles, defaultVehicleId, todayLocal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      if (isCompleteMode && existingLog) {
        await vehiclesApi.updateMaintenanceLog(existingLog.id, {
          status: 'COMPLETED',
          completedDateLocal: todayLocal,
          vendorName: vendorName.trim() || null,
          descriptionLo: descriptionLo.trim(),
          descriptionEn: descriptionEn.trim(),
          odometerKm: Number(odometerKm),
          nextServiceKm: nextServiceKm ? Number(nextServiceKm) : null,
          nextServiceDateLocal: nextServiceDateLocal || null,
          costAmount: Number(costAmount) || 0,
        });
      } else {
        await vehiclesApi.createMaintenanceLog({
          vehicleId,
          maintenanceType,
          status: putVehicleInMaintenance ? 'IN_PROGRESS' : 'SCHEDULED',
          scheduledDateLocal,
          vendorName: vendorName.trim() || null,
          descriptionLo: descriptionLo.trim() || descriptionEn.trim(),
          descriptionEn: descriptionEn.trim() || descriptionLo.trim(),
          odometerKm: Number(odometerKm) || 0,
          nextServiceKm: nextServiceKm ? Number(nextServiceKm) : null,
          nextServiceDateLocal: nextServiceDateLocal || null,
          costAmount: Number(costAmount) || 0,
          putVehicleInMaintenance,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={
        isCompleteMode
          ? `${t.vehicles.actions.completeMaintenance} (${existingLog?.maintenanceCode ?? ''})`
          : t.vehicles.actions.logMaintenance
      }
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {!isCompleteMode ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.vehicles.fields.plateNumber}
              </label>
              <Select required value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                <option value="">--</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} · {v.make} {v.model}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {t.vehicles.fields.maintenanceType}
              </label>
              <Select
                value={maintenanceType}
                onChange={(e) => setMaintenanceType(e.target.value as VehicleMaintenanceTypeDto)}
              >
                {(
                  [
                    'ROUTINE_SERVICE',
                    'REPAIR',
                    'TIRE_BATTERY',
                    'INSPECTION',
                    'INSURANCE_RENEWAL',
                    'OTHER',
                  ] as VehicleMaintenanceTypeDto[]
                ).map((mt) => (
                  <option key={mt} value={mt}>
                    {t.vehicles.types[mt]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.descriptionLo}
            </label>
            <Input
              required
              value={descriptionLo}
              onChange={(e) => setDescriptionLo(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.descriptionEn}
            </label>
            <Input
              required
              value={descriptionEn}
              onChange={(e) => setDescriptionEn(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.scheduledDate}
            </label>
            <Input
              type="date"
              disabled={isCompleteMode}
              value={scheduledDateLocal}
              onChange={(e) => setScheduledDateLocal(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.odometerKm}</label>
            <Input
              type="number"
              min={0}
              required
              value={odometerKm}
              onChange={(e) => setOdometerKm(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.costAmount}</label>
            <Input
              type="number"
              min={0}
              required
              value={costAmount}
              onChange={(e) => setCostAmount(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium">{t.vehicles.fields.vendorName}</label>
            <Input value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.nextMaintenanceKm}
            </label>
            <Input
              type="number"
              min={0}
              value={nextServiceKm}
              onChange={(e) => setNextServiceKm(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {t.vehicles.fields.nextMaintenanceDate}
            </label>
            <Input
              type="date"
              value={nextServiceDateLocal}
              onChange={(e) => setNextServiceDateLocal(e.target.value)}
            />
          </div>
        </div>

        {!isCompleteMode ? (
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={putVehicleInMaintenance}
              onChange={(e) => setPutVehicleInMaintenance(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>{t.vehicles.fields.putVehicleInMaintenance}</span>
          </label>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t.app.loading : t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function CancelBookingDialog({
  booking,
  onClose,
  onSaved,
}: {
  booking: VehicleBookingRowDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useAppContext();
  const [reason, setReason] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!booking) return;
    setReason('');
    setErrorMsg(null);
  }, [booking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await vehiclesApi.cancelBooking(booking.id, { reason: reason.trim() });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(booking)}
      onClose={onClose}
      title={`${t.vehicles.actions.cancelBooking} (${booking?.requestCode ?? ''})`}
      closeLabel={t.app.close}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}
        <div>
          <label className="mb-1 block text-xs font-medium">
            {t.vehicles.fields.cancellationReason}
          </label>
          <Input
            required
            minLength={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
          <Button type="submit" variant="danger" disabled={saving}>
            {saving ? t.app.loading : t.vehicles.actions.cancelBooking}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function BookingApprovalModal({
  booking,
  onClose,
  onActed,
}: {
  booking: VehicleBookingRowDto | null;
  onClose: () => void;
  onActed: () => void;
}) {
  const { locale, t, hasPermission } = useAppContext();
  const [comment, setComment] = React.useState('');
  const [acting, setActing] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    setComment('');
    setErrorMsg(null);
  }, [booking]);

  const detailQuery = useQuery({
    queryKey: ['vehicles-approval-instance', booking?.workflowInstanceId],
    queryFn: () => approvalsApi.getInstance(booking!.workflowInstanceId!),
    enabled: Boolean(booking?.workflowInstanceId),
  });

  const detail = detailQuery.data?.data;

  const handleAction = async (action: 'APPROVE' | 'RETURN_FOR_CORRECTION' | 'REJECT') => {
    if (!detail) return;
    setActing(true);
    setErrorMsg(null);
    try {
      await approvalsApi.act(detail.id, {
        action,
        comment: comment.trim() || undefined,
      });
      onActed();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setActing(false);
    }
  };

  return (
    <FormDialog
      open={Boolean(booking)}
      onClose={onClose}
      title={`${t.vehicles.actions.reviewApproval} (${booking?.requestCode ?? ''})`}
      closeLabel={t.app.close}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {detailQuery.isLoading ? (
          <div className="py-6 text-center text-slate-500">{t.app.loading}</div>
        ) : detailQuery.isError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
            {detailQuery.error instanceof ApiClientError ? detailQuery.error.message : t.app.retry}
          </div>
        ) : detail ? (
          <>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {locale === 'lo' ? detail.signatureDisclaimerLo : detail.signatureDisclaimerEn}
            </div>

            <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2">
              <div>
                <span className="text-slate-500">{t.approvals.fields.requester}:</span>{' '}
                <strong>{locale === 'lo' ? detail.requesterNameLo : detail.requesterNameEn}</strong>
              </div>
              <div>
                <span className="text-slate-500">{t.approvals.fields.status}:</span>{' '}
                <StatusBadge
                  status={detail.status}
                  label={t.approvals.statuses[detail.status] ?? detail.status}
                />
              </div>
              {booking ? (
                <>
                  <div>
                    <span className="text-slate-500">{t.vehicles.fields.destinationEn}:</span>{' '}
                    <strong>
                      {locale === 'lo' ? booking.destinationLo : booking.destinationEn}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">{t.vehicles.fields.departureAt}:</span>{' '}
                    <span className="font-mono">
                      {formatVientianeTimestamp(booking.departureAtUtc, locale)} →{' '}
                      {formatVientianeTimestamp(booking.returnAtUtc, locale)}
                    </span>
                  </div>
                </>
              ) : null}
            </div>

            {detail.canCallerAct ? (
              <div className="space-y-3 rounded-xl border border-[#0057B8]/30 bg-sky-50/40 p-3 dark:bg-sky-950/20">
                <div>
                  <label className="mb-1 block font-semibold">{t.approvals.fields.comment}</label>
                  <Input
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={t.approvals.fields.comment}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {hasPermission('approvals:workflow:approve') ? (
                    <Button
                      size="sm"
                      disabled={acting}
                      onClick={() => void handleAction('APPROVE')}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      {t.approvals.actions.approve}
                    </Button>
                  ) : null}
                  {hasPermission('approvals:workflow:reject') ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting}
                        onClick={() => void handleAction('RETURN_FOR_CORRECTION')}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />
                        {t.approvals.actions.returnCorrection}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={acting}
                        onClick={() => void handleAction('REJECT')}
                      >
                        <XCircle className="mr-1 h-3.5 w-3.5 text-rose-600" />
                        {t.approvals.actions.reject}
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}

            <ApprovalTimeline
              title={t.approvals.timelineTitle}
              emptyLabel={t.app.noData}
              items={detail.actions.map((a) => ({
                id: a.id,
                title: `${locale === 'lo' ? a.stepNameLo : a.stepNameEn} — ${t.approvals.actionTypes[a.actionType] ?? a.actionType}`,
                subtitle: a.comment ?? undefined,
                actor: (locale === 'lo' ? a.actorNameLo : a.actorNameEn) ?? undefined,
                timestampFormatted: formatVientianeTimestamp(a.actedAtUtc, locale),
                status: a.actionType,
                statusLabel: t.approvals.actionTypes[a.actionType] ?? a.actionType,
                metadata: `R${a.submissionRound} · S${a.stageOrder}`,
              }))}
            />
          </>
        ) : null}

        <div className="flex items-center justify-between pt-2">
          {booking?.workflowInstanceId ? (
            <Link href={`/approvals?instanceId=${booking.workflowInstanceId}`}>
              <Button type="button" size="sm" variant="ghost">
                <ExternalLink className="mr-1 h-3.5 w-3.5" />
                {t.vehicles.actions.viewWorkflow}
              </Button>
            </Link>
          ) : (
            <span />
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.close}
          </Button>
        </div>
      </div>
    </FormDialog>
  );
}

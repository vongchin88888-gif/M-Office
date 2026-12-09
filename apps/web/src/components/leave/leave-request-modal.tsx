'use client';

import * as React from 'react';
import type {
  EmployeeRowDto,
  LeaveBalanceDto,
  LeavePortionDto,
  LeaveRequestRowDto,
  LeaveTypeDto,
} from '@moffice/types';
import { Button, FormDialog, Input, Select } from '@moffice/ui';
import { getTodayVientianeDateStr } from '@moffice/config';
import { useAppContext } from '@/components/app-context';
import { FileUploader } from '@/components/dashboard/file-uploader';
import { ApiClientError, leaveApi } from '@/lib/api';

export function LeaveRequestModal({
  open,
  onClose,
  leaveTypes,
  balances = [],
  employees = [],
  canPickEmployee = false,
  editingRequest = null,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  leaveTypes: LeaveTypeDto[];
  balances?: LeaveBalanceDto[];
  employees?: EmployeeRowDto[];
  canPickEmployee?: boolean;
  editingRequest?: LeaveRequestRowDto | null;
  onSaved: () => void;
}) {
  const { locale, t } = useAppContext();
  const today = React.useMemo(() => getTodayVientianeDateStr(), []);

  const [employeeId, setEmployeeId] = React.useState('');
  const [leaveTypeId, setLeaveTypeId] = React.useState('');
  const [startDateLocal, setStartDateLocal] = React.useState(today);
  const [endDateLocal, setEndDateLocal] = React.useState(today);
  const [startPortion, setStartPortion] = React.useState<LeavePortionDto>('FULL');
  const [endPortion, setEndPortion] = React.useState<LeavePortionDto>('FULL');
  const [reasonLo, setReasonLo] = React.useState('');
  const [reasonEn, setReasonEn] = React.useState('');
  const [delegateEmployeeId, setDelegateEmployeeId] = React.useState('');
  const [handoverNotes, setHandoverNotes] = React.useState('');
  const [attachmentFileIds, setAttachmentFileIds] = React.useState<string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingRequest) {
      setEmployeeId(editingRequest.employeeId);
      setLeaveTypeId(editingRequest.leaveTypeId);
      setStartDateLocal(editingRequest.startDateLocal);
      setEndDateLocal(editingRequest.endDateLocal);
      setStartPortion(editingRequest.startPortion);
      setEndPortion(editingRequest.endPortion);
      setReasonLo(editingRequest.reasonLo);
      setReasonEn(editingRequest.reasonEn);
      setDelegateEmployeeId(editingRequest.delegateEmployeeId ?? '');
      setHandoverNotes(editingRequest.handoverNotes ?? '');
      setAttachmentFileIds([]);
    } else {
      setEmployeeId('');
      setLeaveTypeId(leaveTypes[0]?.id ?? '');
      setStartDateLocal(today);
      setEndDateLocal(today);
      setStartPortion('FULL');
      setEndPortion('FULL');
      setReasonLo('');
      setReasonEn('');
      setDelegateEmployeeId('');
      setHandoverNotes('');
      setAttachmentFileIds([]);
    }
  }, [open, editingRequest, leaveTypes, today]);

  const selectedType = React.useMemo(
    () => leaveTypes.find((lt) => lt.id === leaveTypeId) ?? null,
    [leaveTypes, leaveTypeId],
  );
  const matchingBalance = React.useMemo(
    () => balances.find((b) => b.leaveTypeId === leaveTypeId) ?? null,
    [balances, leaveTypeId],
  );

  const handleSave = async (submitNow: boolean) => {
    setErrorMsg(null);
    if (!leaveTypeId) {
      setErrorMsg(locale === 'lo' ? 'ກະລຸນາເລືອກປະເພດການລາພັກ' : 'Please select a leave type.');
      return;
    }
    if (reasonLo.trim().length < 3) {
      setErrorMsg(
        locale === 'lo'
          ? 'ກະລຸນາລະບຸເຫດຜົນການລາຢ່າງໜ້ອຍ 3 ຕົວອັກສອນ'
          : 'Please enter a reason (3+ chars).',
      );
      return;
    }

    setSubmitting(true);
    try {
      if (editingRequest) {
        await leaveApi.updateRequest(editingRequest.id, {
          leaveTypeId,
          startDateLocal,
          endDateLocal,
          startPortion,
          endPortion,
          reasonLo: reasonLo.trim(),
          reasonEn: reasonEn.trim() || reasonLo.trim(),
          delegateEmployeeId: delegateEmployeeId || null,
          handoverNotes: handoverNotes.trim() || null,
          ...(attachmentFileIds.length > 0 ? { attachmentFileIds } : {}),
          submitNow,
        });
      } else {
        await leaveApi.createRequest({
          ...(canPickEmployee && employeeId ? { employeeId } : {}),
          leaveTypeId,
          startDateLocal,
          endDateLocal,
          startPortion,
          endPortion,
          reasonLo: reasonLo.trim(),
          reasonEn: reasonEn.trim() || reasonLo.trim(),
          delegateEmployeeId: delegateEmployeeId || null,
          handoverNotes: handoverNotes.trim() || null,
          attachmentFileIds,
          submitNow,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={t.leave.form.modalTitle}
      closeLabel={t.app.cancel}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            {t.app.cancel}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleSave(false)}
            disabled={submitting}
          >
            {t.leave.actions.saveDraft}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleSave(true)}
            disabled={submitting}
          >
            {t.leave.actions.submitRequest}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {errorMsg ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        {canPickEmployee && !editingRequest && employees.length > 0 ? (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.columns.employee}
            </label>
            <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">
                {locale === 'lo' ? '-- ຍື່ນໃຫ້ຕົນເອງ --' : '-- Self (Current User) --'}
              </option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.leaveTypeLabel}
            </label>
            <Select
              value={leaveTypeId}
              onChange={(e) => {
                setLeaveTypeId(e.target.value);
                const nextType = leaveTypes.find((lt) => lt.id === e.target.value);
                if (nextType && !nextType.allowHalfDay) {
                  setStartPortion('FULL');
                  setEndPortion('FULL');
                }
              }}
            >
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {locale === 'lo' ? lt.nameLo : lt.nameEn}
                </option>
              ))}
            </Select>
            {selectedType ? (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {locale === 'lo' ? selectedType.descriptionLo : selectedType.descriptionEn}
                {matchingBalance ? (
                  <span className="ml-2 font-semibold text-[#0057B8] dark:text-sky-400">
                    ({t.leave.columns.available}: {matchingBalance.availableDays})
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.startDateLabel}
            </label>
            <Input
              type="date"
              value={startDateLocal}
              onChange={(e) => {
                setStartDateLocal(e.target.value);
                if (e.target.value > endDateLocal) setEndDateLocal(e.target.value);
              }}
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.endDateLabel}
            </label>
            <Input
              type="date"
              value={endDateLocal}
              min={startDateLocal}
              onChange={(e) => setEndDateLocal(e.target.value)}
              required
            />
          </div>

          {selectedType?.allowHalfDay !== false ? (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t.leave.form.startPortionLabel}
                </label>
                <Select
                  value={startPortion}
                  onChange={(e) => {
                    const p = e.target.value as LeavePortionDto;
                    setStartPortion(p);
                    if (startDateLocal === endDateLocal) setEndPortion(p);
                  }}
                >
                  <option value="FULL">{t.leave.portions.FULL}</option>
                  <option value="AM">{t.leave.portions.AM}</option>
                  <option value="PM">{t.leave.portions.PM}</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t.leave.form.endPortionLabel}
                </label>
                <Select
                  value={endPortion}
                  disabled={startDateLocal === endDateLocal}
                  onChange={(e) => setEndPortion(e.target.value as LeavePortionDto)}
                >
                  <option value="FULL">{t.leave.portions.FULL}</option>
                  <option value="AM">{t.leave.portions.AM}</option>
                  <option value="PM">{t.leave.portions.PM}</option>
                </Select>
              </div>
            </>
          ) : null}

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.reasonLoLabel} *
            </label>
            <Input
              value={reasonLo}
              onChange={(e) => setReasonLo(e.target.value)}
              placeholder={locale === 'lo' ? 'ລະບຸເຫດຜົນການລາພັກ...' : 'Reason in Lao or summary...'}
              required
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.reasonEnLabel}
            </label>
            <Input
              value={reasonEn}
              onChange={(e) => setReasonEn(e.target.value)}
              placeholder="Optional English reason..."
            />
          </div>

          {employees.length > 0 ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                {t.leave.form.delegateLabel}
              </label>
              <Select
                value={delegateEmployeeId}
                onChange={(e) => setDelegateEmployeeId(e.target.value)}
              >
                <option value="">--</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {locale === 'lo' ? emp.fullNameLo : emp.fullNameEn}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}

          <div className={employees.length > 0 ? '' : 'sm:col-span-2'}>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.leave.form.handoverNotesLabel}
            </label>
            <Input
              value={handoverNotes}
              onChange={(e) => setHandoverNotes(e.target.value)}
              placeholder={locale === 'lo' ? 'ລາຍລະອຽດການສົ່ງມອບວຽກ...' : 'Task handover details...'}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
            {t.leave.form.attachmentsLabel}
            {selectedType?.requiresAttachment ||
            selectedType?.attachmentRequiredAfterDays !== null ? (
              <span className="ml-2 text-amber-600 dark:text-amber-400">
                (
                {selectedType?.requiresAttachment
                  ? locale === 'lo'
                    ? 'ຕ້ອງແນບໄຟລ໌'
                    : 'Required'
                  : locale === 'lo'
                    ? `ຕ້ອງແນບຫາກ >= ${selectedType?.attachmentRequiredAfterDays} ວັນ`
                    : `Required >= ${selectedType?.attachmentRequiredAfterDays} days`}
                )
              </span>
            ) : null}
          </label>
          <FileUploader
            moduleCode="M04"
            onUploaded={(file) => {
              setAttachmentFileIds((prev) => (prev.includes(file.id) ? prev : [...prev, file.id]));
            }}
          />
          {attachmentFileIds.length > 0 ? (
            <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
              {locale === 'lo'
                ? `ແນບໄຟລ໌ແລ້ວ ${attachmentFileIds.length} ລາຍການ`
                : `${attachmentFileIds.length} attachment(s) ready`}
            </p>
          ) : null}
        </div>
      </div>
    </FormDialog>
  );
}

'use client';

import * as React from 'react';
import type {
  ContractTypeDto,
  DepartmentDto,
  EmployeeDetailDto,
  EmployeeRowDto,
  EmploymentStatusDto,
  GenderDto,
  HrPositionDto,
} from '@moffice/types';
import { Button, Input, Select } from '@moffice/ui';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, hrApi } from '@/lib/api';

const EMPLOYMENT_STATUSES: EmploymentStatusDto[] = [
  'ACTIVE',
  'PROBATION',
  'ON_LEAVE',
  'SUSPENDED',
  'TERMINATED',
];

const GENDERS: GenderDto[] = ['MALE', 'FEMALE', 'OTHER'];
const CONTRACT_TYPES: ContractTypeDto[] = ['PERMANENT', 'FIXED_TERM', 'PROBATION', 'CONSULTANT'];

export function EmployeeForm({
  mode,
  initialEmployee,
  departments,
  positions,
  managers,
  onSuccess,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initialEmployee?: EmployeeDetailDto;
  departments: DepartmentDto[];
  positions: HrPositionDto[];
  managers: EmployeeRowDto[];
  onSuccess: (saved: EmployeeDetailDto) => void;
  onCancel?: () => void;
}) {
  const { locale, t, hasPermission } = useAppContext();
  const showPiiInputs =
    mode === 'create' || hasPermission('hr:pii:read') || Boolean(initialEmployee?.canViewPii);

  const [employeeCode, setEmployeeCode] = React.useState(initialEmployee?.employeeCode ?? '');
  const [fullNameLo, setFullNameLo] = React.useState(initialEmployee?.fullNameLo ?? '');
  const [fullNameEn, setFullNameEn] = React.useState(initialEmployee?.fullNameEn ?? '');
  const [departmentId, setDepartmentId] = React.useState(
    initialEmployee?.departmentId ?? departments[0]?.id ?? '',
  );
  const [positionId, setPositionId] = React.useState(initialEmployee?.positionId ?? '');
  const [managerId, setManagerId] = React.useState(initialEmployee?.managerId ?? '');
  const [employmentStatus, setEmploymentStatus] = React.useState<EmploymentStatusDto>(
    initialEmployee?.employmentStatus ?? 'ACTIVE',
  );
  const [hireDate, setHireDate] = React.useState(initialEmployee?.hireDate ?? '');
  const [gender, setGender] = React.useState<string>(initialEmployee?.gender ?? '');
  const [workEmail, setWorkEmail] = React.useState(initialEmployee?.workEmail ?? '');
  const [workPhone, setWorkPhone] = React.useState(initialEmployee?.workPhone ?? '');

  // Restricted PII fields
  const [dateOfBirth, setDateOfBirth] = React.useState(initialEmployee?.dateOfBirth ?? '');
  const [nationalId, setNationalId] = React.useState(initialEmployee?.nationalId ?? '');
  const [personalPhone, setPersonalPhone] = React.useState(initialEmployee?.personalPhone ?? '');
  const [addressLo, setAddressLo] = React.useState(initialEmployee?.addressLo ?? '');
  const [addressEn, setAddressEn] = React.useState(initialEmployee?.addressEn ?? '');
  const [salaryGradeNote, setSalaryGradeNote] = React.useState(
    initialEmployee?.salaryGradeNote ?? '',
  );
  const [changeNote, setChangeNote] = React.useState('');

  // Optional initial contract during creation
  const [includeContract, setIncludeContract] = React.useState(false);
  const [contractNo, setContractNo] = React.useState('');
  const [contractType, setContractType] = React.useState<ContractTypeDto>('FIXED_TERM');
  const [contractStart, setContractStart] = React.useState('');
  const [contractEnd, setContractEnd] = React.useState('');
  const [contractNotes, setContractNotes] = React.useState('');

  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!departmentId && departments.length > 0) {
      setDepartmentId(departments[0]!.id);
    }
  }, [departments, departmentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const payload: Record<string, unknown> = {
        fullNameLo: fullNameLo.trim(),
        fullNameEn: fullNameEn.trim(),
        departmentId,
        positionId: positionId || null,
        managerId: managerId || null,
        employmentStatus,
        hireDate: hireDate || null,
        gender: (gender || null) as GenderDto | null,
        workEmail: workEmail.trim() || null,
        workPhone: workPhone.trim() || null,
      };

      if (showPiiInputs) {
        payload.dateOfBirth = dateOfBirth || null;
        payload.nationalId = nationalId.trim() || null;
        payload.personalPhone = personalPhone.trim() || null;
        payload.addressLo = addressLo.trim() || null;
        payload.addressEn = addressEn.trim() || null;
        payload.salaryGradeNote = salaryGradeNote.trim() || null;
      }

      let saved: EmployeeDetailDto;
      if (mode === 'create') {
        payload.employeeCode = employeeCode.trim();
        if (includeContract && contractNo.trim() && contractStart) {
          payload.initialContract = {
            contractNo: contractNo.trim(),
            contractType,
            startDate: contractStart,
            endDate: contractEnd || null,
            notes: contractNotes.trim() || undefined,
          };
        }
        const res = await hrApi.createEmployee(payload);
        saved = res.data;
      } else {
        if (changeNote.trim()) payload.changeNote = changeNote.trim();
        const res = await hrApi.updateEmployee(initialEmployee!.id, payload);
        saved = res.data;
      }
      onSuccess(saved);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.components.states.errorTitle);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {errorMsg ? (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 p-3 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {mode === 'create' ? (
          <div>
            <label className="mb-1 block text-xs font-medium">{t.hr.form.employeeCode}</label>
            <Input
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value)}
              placeholder="EMP-001"
              required
            />
          </div>
        ) : null}

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.employmentStatus}</label>
          <Select
            value={employmentStatus}
            onChange={(e) => setEmploymentStatus(e.target.value as EmploymentStatusDto)}
          >
            {EMPLOYMENT_STATUSES.map((st) => (
              <option key={st} value={st}>
                {t.hr.statuses[st]}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.fullNameLo}</label>
          <Input value={fullNameLo} onChange={(e) => setFullNameLo(e.target.value)} required />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.fullNameEn}</label>
          <Input value={fullNameEn} onChange={(e) => setFullNameEn(e.target.value)} required />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.department}</label>
          <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {locale === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.position}</label>
          <Select value={positionId} onChange={(e) => setPositionId(e.target.value)}>
            <option value="">-</option>
            {positions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {locale === 'lo' ? p.titleLo : p.titleEn}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.manager}</label>
          <Select value={managerId} onChange={(e) => setManagerId(e.target.value)}>
            <option value="">{t.hr.form.noManager}</option>
            {managers
              .filter((m) => m.id !== initialEmployee?.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.employeeCode} · {locale === 'lo' ? m.fullNameLo : m.fullNameEn}
                </option>
              ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.hireDate}</label>
          <Input type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.gender}</label>
          <Select value={gender} onChange={(e) => setGender(e.target.value)}>
            <option value="">-</option>
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {t.hr.genders[g]}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.workEmail}</label>
          <Input type="email" value={workEmail} onChange={(e) => setWorkEmail(e.target.value)} />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.workPhone}</label>
          <Input value={workPhone} onChange={(e) => setWorkPhone(e.target.value)} />
        </div>
      </div>

      {showPiiInputs ? (
        <div className="space-y-3 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 p-3.5">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            {t.hr.form.piiSectionTitle}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.dateOfBirth}</label>
              <Input
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.nationalId}</label>
              <Input value={nationalId} onChange={(e) => setNationalId(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.personalPhone}</label>
              <Input value={personalPhone} onChange={(e) => setPersonalPhone(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.salaryGradeNote}</label>
              <Input value={salaryGradeNote} onChange={(e) => setSalaryGradeNote(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.addressLo}</label>
              <Input value={addressLo} onChange={(e) => setAddressLo(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">{t.hr.form.addressEn}</label>
              <Input value={addressEn} onChange={(e) => setAddressEn(e.target.value)} />
            </div>
          </div>
        </div>
      ) : null}

      {mode === 'edit' ? (
        <div>
          <label className="mb-1 block text-xs font-medium">{t.hr.form.changeNote}</label>
          <Input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} />
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={includeContract}
              onChange={(e) => setIncludeContract(e.target.checked)}
              className="h-4 w-4 accent-[#0057B8]"
            />
            <span>{t.hr.form.initialContractToggle}</span>
          </label>
          {includeContract ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">{t.hr.form.contractNo}</label>
                <Input
                  value={contractNo}
                  onChange={(e) => setContractNo(e.target.value)}
                  required={includeContract}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">{t.hr.form.contractType}</label>
                <Select
                  value={contractType}
                  onChange={(e) => setContractType(e.target.value as ContractTypeDto)}
                >
                  {CONTRACT_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {t.hr.contractTypes[ct]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">{t.hr.form.contractStart}</label>
                <Input
                  type="date"
                  value={contractStart}
                  onChange={(e) => setContractStart(e.target.value)}
                  required={includeContract}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">{t.hr.form.contractEnd}</label>
                <Input
                  type="date"
                  value={contractEnd}
                  onChange={(e) => setContractEnd(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">{t.hr.form.contractNotes}</label>
                <Input value={contractNotes} onChange={(e) => setContractNotes(e.target.value)} />
              </div>
            </div>
          ) : null}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        {onCancel ? (
          <Button variant="outline" onClick={onCancel}>
            {t.app.cancel}
          </Button>
        ) : null}
        <Button type="submit" variant="primary" disabled={submitting}>
          {submitting ? t.components.dialog.processing : t.app.save}
        </Button>
      </div>
    </form>
  );
}

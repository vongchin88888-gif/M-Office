import { ContractStatus } from '@moffice/database';

export function parseDateOnlyUtc(value: string | null | undefined): Date | null {
  if (!value || !value.trim()) return null;
  const parsed = new Date(`${value.trim()}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatIsoDateOnly(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}

export function maskNationalId(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(clean.length - 4, 8))}${clean.slice(-4)}`;
}

export function deriveContractStatus(
  endDate: Date | null | undefined,
  explicitStatus?: ContractStatus,
  referenceDate: Date = new Date(),
): ContractStatus {
  if (explicitStatus === ContractStatus.TERMINATED) {
    return ContractStatus.TERMINATED;
  }
  if (!endDate) {
    return ContractStatus.ACTIVE;
  }
  const refDayStart = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const endDayStart = Date.UTC(
    endDate.getUTCFullYear(),
    endDate.getUTCMonth(),
    endDate.getUTCDate(),
  );
  const diffDays = Math.floor((endDayStart - refDayStart) / 86_400_000);
  if (diffDays < 0) return ContractStatus.EXPIRED;
  if (diffDays <= 30) return ContractStatus.EXPIRING_SOON;
  return ContractStatus.ACTIVE;
}

export function computeCompletedYears(
  startDate: Date | null | undefined,
  refDate: Date = new Date(),
): number | null {
  if (!startDate) return null;
  let years = refDate.getUTCFullYear() - startDate.getUTCFullYear();
  const monthDiff = refDate.getUTCMonth() - startDate.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && refDate.getUTCDate() < startDate.getUTCDate())) {
    years -= 1;
  }
  return Math.max(0, years);
}

export const AGE_GROUP_KEYS = ['<25', '25-34', '35-44', '45-54', '55+', 'UNKNOWN'] as const;
export type AgeGroupKey = (typeof AGE_GROUP_KEYS)[number];

export function classifyAgeGroup(
  dob: Date | null | undefined,
  refDate: Date = new Date(),
): AgeGroupKey {
  const age = computeCompletedYears(dob, refDate);
  if (age === null) return 'UNKNOWN';
  if (age < 25) return '<25';
  if (age <= 34) return '25-34';
  if (age <= 44) return '35-44';
  if (age <= 54) return '45-54';
  return '55+';
}

export const SERVICE_YEARS_KEYS = ['<1y', '1-3y', '3-5y', '5-10y', '10y+', 'UNKNOWN'] as const;
export type ServiceYearsKey = (typeof SERVICE_YEARS_KEYS)[number];

export function classifyServiceYears(
  hireDate: Date | null | undefined,
  refDate: Date = new Date(),
): ServiceYearsKey {
  const years = computeCompletedYears(hireDate, refDate);
  if (years === null) return 'UNKNOWN';
  if (years < 1) return '<1y';
  if (years < 3) return '1-3y';
  if (years < 5) return '3-5y';
  if (years < 10) return '5-10y';
  return '10y+';
}

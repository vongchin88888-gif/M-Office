import type { Employee } from '@moffice/database';

export const APPROVED_LEAVE_INTEGRATION = Symbol('APPROVED_LEAVE_INTEGRATION');

export interface ApprovedLeaveDayRecord {
  employeeId: string;
  leaveDate: string; // YYYY-MM-DD (Asia/Vientiane)
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  portion: 'FULL' | 'AM' | 'PM';
  sourceReferenceId: string;
}

/**
 * Clean hexagonal boundary between M03 Attendance Management (Phase 06) and M04 Leave Management (Phase 07).
 * Implementations MUST never bypass module boundaries with cross-module write queries.
 */
export interface ApprovedLeaveIntegrationPort {
  getApprovedLeavesForRange(
    employees: Pick<Employee, 'id' | 'employmentStatus'>[],
    fromDateStr: string,
    toDateStr: string,
  ): Promise<Map<string, ApprovedLeaveDayRecord>>;
}

export function buildLeaveLookupKey(employeeId: string, dateStr: string): string {
  return `${employeeId}::${dateStr}`;
}

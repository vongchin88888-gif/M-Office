import { Inject, Injectable, Optional } from '@nestjs/common';
import { EmploymentStatus, type Employee } from '@moffice/database';
import { LeaveService } from '../leave/leave.service';
import {
  buildLeaveLookupKey,
  type ApprovedLeaveDayRecord,
  type ApprovedLeaveIntegrationPort,
} from './interfaces/approved-leave.port';
import { enumerateDateRange } from './attendance-calculator';

/**
 * Baseline adapter for Phase 06 prior to Phase 07 M04 LeaveModule.
 * Resolves employees currently flagged ON_LEAVE in HR and exposes a clean injection point
 * for tests or Phase 07 LeaveRequests integration without cross-module write coupling.
 */
@Injectable()
export class DefaultApprovedLeaveAdapter implements ApprovedLeaveIntegrationPort {
  private readonly registeredTestLeaves = new Map<string, ApprovedLeaveDayRecord>();

  constructor(@Optional() @Inject(LeaveService) private readonly leaveService?: LeaveService) {}

  registerApprovedLeaveOverride(record: ApprovedLeaveDayRecord): void {
    this.registeredTestLeaves.set(buildLeaveLookupKey(record.employeeId, record.leaveDate), record);
  }

  clearApprovedLeaveOverrides(): void {
    this.registeredTestLeaves.clear();
  }

  async getApprovedLeavesForRange(
    employees: Pick<Employee, 'id' | 'employmentStatus'>[],
    fromDateStr: string,
    toDateStr: string,
  ): Promise<Map<string, ApprovedLeaveDayRecord>> {
    const result = this.leaveService
      ? await this.leaveService.getApprovedLeavesForRange(employees, fromDateStr, toDateStr)
      : new Map<string, ApprovedLeaveDayRecord>();
    const dates = enumerateDateRange(fromDateStr, toDateStr);

    for (const emp of employees) {
      for (const dateStr of dates) {
        const key = buildLeaveLookupKey(emp.id, dateStr);
        const registered = this.registeredTestLeaves.get(key);
        if (registered) {
          result.set(key, registered);
        } else if (!result.has(key) && emp.employmentStatus === EmploymentStatus.ON_LEAVE) {
          result.set(key, {
            employeeId: emp.id,
            leaveDate: dateStr,
            leaveTypeCode: 'HR_ON_LEAVE',
            leaveTypeNameLo: 'ພັກຕາມສະຖານະ HR',
            leaveTypeNameEn: 'HR On-Leave Status',
            portion: 'FULL',
            sourceReferenceId: `hr-status-${emp.id}`,
          });
        }
      }
    }

    return result;
  }
}

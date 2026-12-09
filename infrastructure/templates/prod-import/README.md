# LHSE Production Data Import Package Specification

Provide authorized HR and IT source files inside a dedicated import directory (for example `/opt/moffice/prod-data/`) and run `pnpm ops:import --source-dir <path>` (dry-run by default).  
**NEVER** place demo records (`DEMO-EMP-*`, `DEV-EMP-*`, `*.demo.invalid`, `*.local.invalid`, `dev.*`) or test fixtures inside a staging/production package — `prod-import.mjs` hard-fails on any demo marker.

## Supported Files (CSV UTF-8 or JSON Array per file)

1. **`departments.csv` / `departments.json`** (5 actual LHSE departments)
   - Required columns: `code`, `nameLo`, `nameEn`, `sortOrder`
   - Optional columns: `parentCode`, `isActive`
2. **`positions.csv` / `positions.json`**
   - Required columns: `code`, `titleLo` (or alias `nameLo`), `titleEn` (or alias `nameEn`)
   - Optional columns: `departmentCode`, `jobGradeCode`, `isActive`
3. **`employees.csv` / `employees.json`** (Authorized HR 103-employee master roster)
   - Required columns: `employeeCode`, `fullNameLo`, `fullNameEn`, `departmentCode`, `positionCode`, `employmentStatus` (`ACTIVE|PROBATION|ON_LEAVE|SUSPENDED|TERMINATED`), `hireDate` (`YYYY-MM-DD`)
   - Optional columns: `managerCode` (resolved in pass 2 after all employees upsert), `workEmail`, `personalPhone`, `nationalId`, `dateOfBirth`, `gender` (`MALE|FEMALE|OTHER`), `contractNo`, `contractType`, `contractStartDate`, `contractEndDate`
4. **`device-mappings.csv` / `device-mappings.json`**
   - Required columns: `deviceCode`, `deviceUserId` (biometric PIN), `employeeCode`
   - Optional columns: `deviceUserNameRaw`, `isActive`
5. **`work-schedules.csv` / `work-schedules.json`** (Approved LHSE schedules & shifts)
   - Required columns: `scheduleCode`, `scheduleNameLo`, `scheduleNameEn`, `workingDays` (e.g. `MON;TUE;WED;THU;FRI`), `evaluationCutoffLocal` (`18:30`), `shiftCode`, `shiftNameLo`, `shiftNameEn`, `startTimeLocal` (`08:00`), `endTimeLocal` (`17:00`), `graceLateMinutes` (`15`), `breakMinutes` (`60`)
6. **`leave-policies.csv` / `leave-policies.json`** (Staged configuration in `system_configs` until Phase 08 `M04` resolves `OQ-LV-01..04`)
   - Required columns: `leaveTypeCode`, `nameLo`, `nameEn`, `annualQuotaDays`, `carryoverMaxDays`, `requiresAttachmentAfterDays`
7. **`approval-matrix.csv` / `approval-matrix.json`** (Authoritative multi-step chains in `M07`)
   - Required columns: `workflowCode`, `requestType` (`LEAVE_REQUEST|ATTENDANCE_CORRECTION|DOCUMENT_APPROVAL|ASSET_TRANSFER|VEHICLE_BOOKING|INTERNAL_REQUEST`), `moduleCode`, `nameLo`, `nameEn`, `allowSelfApproval`, `stageOrder`, `stepOrder`, `stageKey`, `executionMode` (`SEQUENTIAL|PARALLEL_ALL|PARALLEL_ANY`), `stepNameLo`, `stepNameEn`, `approverType` (`DIRECT_MANAGER|DEPARTMENT_HEAD|ROLE|NAMED_USER|REQUESTER_DEPARTMENT_ROLE`), `approverRoleCode`, `slaHours` (optional `approverUsername`, `departmentCode`)

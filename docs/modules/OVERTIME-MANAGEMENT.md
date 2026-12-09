# M03 Extension — Overtime Management Module (`OVERTIME-MANAGEMENT.md`)

**Parent Module:** `M03` Attendance Management  
**Implemented In:** SmartOffice-LHSE **Phase B** (`OvertimeService`, `OvertimeController`)  
**Time Zone:** `Asia/Vientiane` (`UTC+7`)  
**UI Route:** `/overtime`  
**Controller Base Path:** `/api/v1/overtime`

---

## 1. Core Capabilities & Policy Boundaries

- **Zero Hardcoded Wage Multipliers (`PENDING_LHSE_PAYROLL_POLICY`):**
  - Overtime tracking captures requested minutes, biometric/GPS attendance verified minutes, and approved payable minutes alongside category (`WEEKDAY_AFTER_SHIFT`, `WEEKEND_OFF_DAY`, `PUBLIC_HOLIDAY`, `UNSPECIFIED`).
  - Both `/overtime/dashboard` (`policyNotice.multipliersHardcoded = false`) and `GET /api/v1/overtime/payroll-interface` (`hourlyMultiplier: null`, `ratePolicyStatus: 'PENDING_LHSE_PAYROLL_POLICY'`) enforce that payment rate formulas will only be applied once LHSE Executive & Finance ratify Payroll policy rules in Phase F.
- **Schedule, Shift & Overlap Validation:**
  - `OvertimeService.createOvertimeRequest` / `updateOrResubmit` parse `startTimeLocal`/`endTimeLocal` (`HH:mm`), rejecting `end <= start` or durations `> 960` minutes (`400 VALIDATION_FAILED`).
  - Active employee shift schedules (`EmployeeShift` -> `Shift`) are checked in `Asia/Vientiane`:
    - Requests on a shift with `overtimeEnabled = false` are rejected (`422 OVERTIME_DISABLED_FOR_SHIFT`).
    - On scheduled working days that are NOT public holidays, requested overtime intervals cannot overlap the employee's regular shift window (`422 OVERTIME_OVERLAPS_SCHEDULED_SHIFT`).
  - Transactional advisory lock `pg_advisory_xact_lock(hashtext('m03-ot:' || employeeId))` checks existing non-cancelled/non-rejected `OvertimeRequest` records (`DRAFT`, `PENDING_APPROVAL`, `RETURNED`, `APPROVED`), rejecting overlapping windows (`409 OVERTIME_OVERLAP_CONFLICT`) while permitting adjacent non-overlapping windows (e.g., `17:30–19:30` and `19:30–21:00`).

---

## 2. Database Entity (`overtime_requests`)

Added in migration `20261209031239_phase_b_completion` with strict `CHECK` constraints:

- Columns: `id`, `request_code` (`OT-YYYY-NNNN`), `employee_id`, `requester_user_id`, `department_id`, `overtime_date_local`, `start_time_local`, `end_time_local`, `requested_minutes` (`1..960`), `actual_verified_minutes` (`>= 0`), `approved_payable_minutes` (`>= 0`), `category` (`OvertimeCategory`), `reason_lo`, `reason_en`, `status` (`OvertimeRequestStatus`), `workflow_instance_id`, `verified_by_user_id`, `verified_at_utc`, `payroll_policy_note`, `submitted_at_utc`, `decided_at_utc`, `cancelled_at_utc`, `cancellation_reason`, `deleted_at`.

---

## 3. Workflow Integration (`WF_OVERTIME_REQUEST_DEFAULT`) & Punch Verification

1. **Multi-Stage Approval (`M07`):**
   - Submission triggers `WF_OVERTIME_REQUEST_DEFAULT` (`ApprovalRequestType.ATTENDANCE_CORRECTION`, `moduleCode: 'M03'`, `subjectType: 'OvertimeRequest'`).
   - Stage 1: Department Head (`DEPARTMENT_HEAD`); Stage 2: HR Verification (`HR_MANAGER`).
   - Self-approval (`403 SELF_APPROVAL_FORBIDDEN`) and cross-department actions (`403 RBAC_DEPARTMENT_DENIED`) are prevented server-side.
   - Supports `APPROVE`, `RETURN` (allowing employee correction and resubmission), `REJECT`, and `CANCEL`.
2. **Actual Attendance Evidence Reconciliation (`POST /api/v1/overtime/requests/:id/verify-actual`):**
   - Restricted to `APPROVED` overtime records (`overtime:request:approve` within department scope).
   - Queries reconciled `attendance_daily` (`firstInUtc` / `lastOutUtc` / `overtimeMinutes`) in `Asia/Vientiane` and computes intersection `[otStartUtc, otEndUtc] ∩ [firstInUtc, lastOutUtc]` (capped at `requestedMinutes`), or accepts authorized manual verification override.
   - Records `OVERTIME_VERIFIED` audit logs with exact minute evidence.
3. **Authorized Exports & Reports:**
   - Dedicated `.xlsx`/`.pdf` exports via `POST /api/v1/overtime/export` (`ExportService` with Lao TTF font and formula-injection sanitization) and M13 report template `RPT-OVERTIME-SUMMARY`.

# M04 — Leave Management Module (`LEAVE-MANAGEMENT.md`)

**Module Code:** `M04`  
**Phase Lineage:** M-Office Phase 08 (completed in SmartOffice-LHSE **Phase B**)  
**Time Zone:** `Asia/Vientiane` (`UTC+7`)  
**UI Routes:** `/leave`, `/ess/leave`, `/ess/leave/requests`  
**Controller Base Path:** `/api/v1/leave`  
**Source Implementation:** `apps/api/src/modules/leave/*`, `apps/api/src/modules/attendance/default-leave.adapter.ts`, `apps/web/src/app/leave/page.tsx`, `apps/web/src/components/leave/leave-request-modal.tsx`

---

## 1. Functional Scope & Governance Principles

- **Configurable Leave Policies (Zero Hardcoded LHSE Statutory Quotas):**
  - Default seeded global policies (`POL-ANNUAL-GLOBAL-2026`, etc.) start as **inactive placeholders** (`isApprovedPolicy: false`, `isPlaceholder: true`, `isActive: false`, `defaultAnnualQuotaDays: 0`) so unapproved leave rules cannot take effect silently in production or staging.
  - HR Administrators configure types and policies under `/leave` -> **Types & Policies**, and explicitly promote approved policies via `POST /api/v1/leave/policies/:id/approve`.
  - In non-production `development` seeds (`!isProdOrStagingSeed`), synthetic dev balances and entitlements are seeded solely for `DEV-EMP-*` test accounts.
- **Holiday & Work Schedule Exclusion:**
  - Days requested are computed in `Asia/Vientiane` via `LeaveCalculatorUtil` against the employee's active `WorkSchedule` (`workingDaysJson`) and active `Holiday` / `HolidayCalendar` records (`national`, organization, or department-scoped).
  - Supports `FULL` days as well as half-day `AM` / `PM` portions (for leave types where `allowHalfDay = true`), accurately detecting overlap conflicts even on half-day boundaries (`AM` + `PM` allowed on the same date; `FULL` + `AM` rejected `409 LEAVE_OVERLAP_CONFLICT`).

---

## 2. Database Entities & Atomic Ledger

Extended across migrations `20261209014308_phase_b_leave_hr_kpi` (15) and `20261209031239_phase_b_completion` (16):

- `leave_types` — Leave classification (`code`, `name_lo`, `name_en`, `allow_half_day`, `is_deductible`, `requires_attachment`, `attachment_required_after_days`, `default_annual_quota_days`, `max_carryover_days`, `accrual_mode`, `is_placeholder`, `is_active`).
- `leave_policies` — Effective-dated department/global quota rules (`annual_quota_days`, `max_carryover_days`, `carryover_expiry_month`, `carryover_expiry_day`, `entitlement_expires_on`, `is_placeholder`, `is_approved_policy`, `approved_by_user_id`, `approved_at_utc`, `is_active`).
- `leave_entitlements` — Annual employee entitlement grants (`year`, `entitled_days`, `carried_over_days`, `expired_days`, `valid_from_local`, `expires_at_local`, `status` `ACTIVE`/`EXPIRED`/`CANCELLED`) with `chk_leave_entitlements_days_nonneg` and `chk_leave_entitlements_dates`.
- `leave_balances` — Yearly entitlement counters (`entitled_days`, `carried_over_days`, `accrued_days`, `adjusted_days`, `expired_days`, `pending_days`, `used_days`, `expires_at_local`, `carryover_expires_at_local`) where:
  $$\text{availableDays} = \text{entitled} + \text{carriedOver} + \text{accrued} + \text{adjusted} - \text{expired} - \text{pending} - \text{used}$$
- `leave_balance_ledger` — Append-only auditable transaction log with `tx_type` (`GRANT`, `CARRYOVER`, `ACCRUAL`, `RESERVE`, `RELEASE_RESERVE`, `DEDUCT`, `REVERSAL`, `EXPIRE`, `REFUND`, `ADJUSTMENT`) and `idempotency_key` unique guarantees preventing double deductions, concurrent overspending, or duplicate refunds.
- `leave_requests` & `leave_request_attachments` — Multi-state lifecycle (`DRAFT`, `PENDING_APPROVAL`, `RETURNED`, `APPROVED`, `CANCELLATION_PENDING`, `REJECTED`, `CANCELLED`) linked to M07 `WorkflowInstance` (`workflow_instance_id` and `cancellation_workflow_instance_id`) plus private object storage attachments.
- `holiday_calendars` — Named `Asia/Vientiane` calendar headers (`CAL-LA-2026`) linked to `holidays.calendar_id`.

---

## 3. Approval Workflows (M07 Reuse) & Attendance/Payroll Interfaces

- **Concurrency & Idempotency:** All submission, decision, cancellation, entitlement grant, and expiry sweep mutations acquire transactional PostgreSQL `pg_advisory_xact_lock(hashtext('m04-leave:' || employeeId))` locks.
- **Leave Request Flow (`WF_LEAVE_REQUEST_DEFAULT`):**
  1. Employee creates `DRAFT` or directly submits `PENDING_APPROVAL` -> atomically reserves `pending_days` (`RESERVE` ledger).
  2. Department Head reviews Stage 1 (`DEPARTMENT_HEAD`); requests `>= 3` total days also route to Stage 2 `HR_MANAGER`. Self-approval (`SELF_APPROVAL_FORBIDDEN`) and cross-department approval (`RBAC_DEPARTMENT_DENIED`) are strictly rejected.
  3. On `APPROVE`, M07 callback `LeaveService.onOutcomeInTx` converts `pending_days` -> `used_days` (`DEDUCT`). On `REJECT` or `RETURN` (which allows editing and resubmission via `PATCH /leave/requests/:id`), reserved days are released (`RELEASE_RESERVE`).
  4. On **Post-Approval Cancellation** (`POST /leave/requests/:id/cancel-request`), state enters `CANCELLATION_PENDING` and starts `WF_LEAVE_CANCELLATION_DEFAULT` (`subjectType: 'LeaveCancellationRequest'`), refunding `used_days` via idempotent `REFUND` ledger entries upon approval.
- **Attendance Bridge (`DefaultApprovedLeaveAdapter` / `ApprovedLeaveIntegrationPort`):**
  - Replaces legacy status-only lookups with live queries against `leave_requests` (`status = 'APPROVED'`).
  - `calculateDailyAttendance()` honors full-day leave (`LEAVE`, never marked `ABSENT`) as well as **partial-day `AM`/`PM` leave**, excusing only the approved half-day window (`workHalfStartUtc`/`workHalfEndUtc`) and calculating late/early-leave strictly on the worked half-day.
- **Payroll Handoff (`GET /api/v1/leave/payroll-interface`):** Exposes date-ranged `APPROVED` leave periods categorized by `isPaid` (`ratePolicyStatus: 'CONFIGURED_BY_LEAVE_TYPE'`) ready for Phase F Payroll.

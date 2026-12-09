# SmartOffice-LHSE REST API Specification (`API-SPECIFICATION.md`)

**Base URL:** `/api/v1` (OpenAPI 3.1 rendered at `/api/docs` outside locked production mode)  
**Authentication:** Bearer JWT + HttpOnly Refresh Cookie + CSRF Token (`X-CSRF-Token`) + Optional MFA  
**Time Zone:** `Asia/Vientiane` (`UTC+7`) | **Locales:** `lo`, `en` (`Accept-Language`)  
**Cross-Reference:** See [docs/API.md](file:///C:/M-Office/docs/API.md) for platform envelope conventions, RFC 7807 `ProblemDetails` schema, SSE events, and all prior `M01`–`M15` routes.

---

## 1. M04 Leave Management (`/api/v1/leave/*`)

| Method | Endpoint | Required Permission(s) | Description |
| --- | --- | --- | --- |
| `GET` | `/leave/dashboard` | `leave:request:view` | KPI metrics (`6` cards), 4 chart aggregations, policies, types, balances & paginated requests filtered by `scopeView`/`departmentId`/`from`/`to` |
| `GET` | `/leave/calendar` | `leave:request:view` | Scope-filtered `Asia/Vientiane` monthly leave calendar slots |
| `POST` | `/leave/export` | `leave:report:export` | Generates sanitized `.xlsx` or NotoSansLao-embedded `.pdf` export (`ExportLog` audited) |
| `GET` | `/leave/types` | `leave:request:view \| create \| policy:manage` | Lists configured leave categories (`ANNUAL`, `SICK`, etc.) |
| `POST` | `/leave/types` | `leave:policy:manage` | Creates configurable leave type |
| `PATCH` | `/leave/types/:id` | `leave:policy:manage` | Updates leave type settings |
| `GET` | `/leave/policies` | `leave:request:view \| policy:manage` | Lists leave policies showing approval & placeholder status |
| `POST` | `/leave/policies` | `leave:policy:manage` | Creates leave policy (`isApprovedPolicy=false`, `isActive=false` default for unapproved policies) |
| `PATCH` | `/leave/policies/:id` | `leave:policy:manage` | Updates leave policy configuration |
| `POST` | `/leave/policies/:id/approve` | `leave:policy:manage` | Formally approves & activates a pending policy (`isApprovedPolicy=true, isActive=true, isPlaceholder=false`) |
| `GET` | `/leave/entitlements` | `leave:request:view` | Scope-filtered employee annual entitlement records |
| `POST` | `/leave/entitlements` | `leave:policy:manage` | Grants/updates employee annual leave entitlement and atomically credits `leave_balances` + `GRANT`/`CARRYOVER` ledger |
| `POST` | `/leave/entitlements/expire-sweep` | `leave:policy:manage` | Expires lapsed entitlements on/before `asOfDateLocal`, writing idempotent `EXPIRE` ledger entries without negative overshoots |
| `GET` | `/leave/transactions` | `leave:request:view` | Queries auditable `leave_balance_ledger` transactions within caller's scope |
| `GET` | `/leave/holiday-calendars` | `leave:request:view` | Lists `holiday_calendars` headers (`CAL-LA-2026`, etc.) |
| `POST` | `/leave/holiday-calendars` | `leave:policy:manage` | Creates named `Asia/Vientiane` holiday calendar header |
| `GET` | `/leave/payroll-interface` | `leave:request:view` | Exports approved leave records (`isPaid`, `totalDays`, `ratePolicyStatus: CONFIGURED_BY_LEAVE_TYPE`) for Payroll |
| `GET` | `/leave/balances` | `leave:request:view` | Scope-filtered current year/historical employee leave balances |
| `POST` | `/leave/balances/initialize` | `leave:policy:manage` | Initializes yearly employee balance buckets from active approved policies |
| `POST` | `/leave/balances/adjust` | `leave:policy:manage` | Performs audited HR manual balance adjustment (`ADJUSTMENT` ledger) |
| `GET` | `/leave/requests/:id` | `leave:request:view` | Detail view including M07 tasks, attachments & request ledger history |
| `POST` | `/leave/requests` | `leave:request:create` | Creates `DRAFT` or immediately submits (`PENDING_APPROVAL` + `RESERVE` ledger) with overlap & holiday exclusion checks |
| `PATCH` | `/leave/requests/:id` | `leave:request:create` | Edits `DRAFT`/`RETURNED` request (optionally resubmits via `submitNow=true`) |
| `POST` | `/leave/requests/:id/submit` | `leave:request:create` | Submits `DRAFT`/`RETURNED` request into `WF_LEAVE_REQUEST_DEFAULT` |
| `POST` | `/leave/requests/:id/decide` | `leave:request:approve \| reject` | Approves, rejects, or returns pending request (blocks self-approval & cross-dept actions) |
| `POST` | `/leave/requests/:id/cancel` | `leave:request:cancel \| create` | Cancels pre-approval request (`DRAFT`/`PENDING_APPROVAL`/`RETURNED`) releasing reservation |
| `POST` | `/leave/requests/:id/cancel-request` | `leave:request:cancel \| create` | Initiates `CANCELLATION_PENDING` M07 workflow (`WF_LEAVE_CANCELLATION_DEFAULT`) on `APPROVED` requests for balance `REFUND` |
| `GET` | `/leave/requests/:id/attachments/:fileId` | `leave:request:view` | Streams authorized private supporting attachment with safe sandbox CSP |

---

## 2. M03 Overtime Management (`/api/v1/overtime/*`)

| Method | Endpoint | Required Permission(s) | Description |
| --- | --- | --- | --- |
| `GET` | `/overtime/dashboard` | `overtime:request:view` | KPI cards, status/category/dept charts, notice (`multipliersHardcoded: false`) & request table |
| `POST` | `/overtime/export` | `overtime:report:export` | Exports scope-filtered overtime records (`.xlsx` / `.pdf`) |
| `GET` | `/overtime/payroll-interface` | `overtime:request:view` | Returns approved payable minutes (`hourlyMultiplier: null`, `ratePolicyStatus: PENDING_LHSE_PAYROLL_POLICY`) |
| `GET` | `/overtime/requests/:id` | `overtime:request:view` | Single overtime request detail within authorized scope |
| `POST` | `/overtime/requests` | `overtime:request:create` | Creates `DRAFT` or submits (`PENDING_APPROVAL` -> `WF_OVERTIME_REQUEST_DEFAULT`), enforcing shift & OT overlap checks |
| `PATCH` | `/overtime/requests/:id` | `overtime:request:create` | Edits `DRAFT`/`RETURNED` request with re-validation |
| `POST` | `/overtime/requests/:id/submit` | `overtime:request:create` | Submits/resubmits OT request into M07 workflow |
| `POST` | `/overtime/requests/:id/decide` | `overtime:request:approve \| reject` | Progresses M07 `APPROVE`/`REJECT`/`RETURN` decision (blocks self-approval & cross-dept) |
| `POST` | `/overtime/requests/:id/verify-actual` | `overtime:request:approve` | Reconciles `APPROVED` request against actual `attendance_daily` punches or explicit verified override |
| `POST` | `/overtime/requests/:id/cancel` | `overtime:request:create` | Cancels non-rejected overtime request with audit trail |

---

## 3. M02 HR Performance & KPI (`/api/v1/hr/kpi/*`)

| Method | Endpoint | Required Permission(s) | Description |
| --- | --- | --- | --- |
| `GET` | `/hr/kpi/dashboard` | `hr:kpi:view` | KPI metrics, 3 charts, cycles, paginated evaluations & explicit non-automated advisory notice (`employmentDecisionAutomation: false`) |
| `POST` | `/hr/kpi/export` | `hr:kpi:export` | Exports KPI evaluations in `.xlsx` or `.pdf` |
| `GET` | `/hr/kpi/cycles` | `hr:kpi:view` | Lists KPI evaluation cycles and metric templates |
| `POST` | `/hr/kpi/cycles` | `hr:kpi:manage` | Creates a new KPI evaluation cycle |
| `PATCH` | `/hr/kpi/cycles/:id` | `hr:kpi:manage` | Updates cycle dates/status |
| `POST` | `/hr/kpi/templates` | `hr:kpi:manage` | Adds weighted metric template to a cycle (`weightPct` bounded <= 100%) |
| `PATCH` | `/hr/kpi/templates/:id` | `hr:kpi:manage` | Modifies metric template weight/target |
| `POST` | `/hr/kpi/evaluations` | `hr:kpi:create` | Instantiates employee KPI evaluation from cycle templates |
| `GET` | `/hr/kpi/evaluations/:id` | `hr:kpi:view` | Detailed evaluation scores, comments & M07 instance status |
| `GET` | `/hr/kpi/history/:employeeId` | `hr:kpi:view` | Multi-cycle longitudinal KPI history enforcing `OWN`/`DEPARTMENT`/`GLOBAL` confidential scope |
| `POST` | `/hr/kpi/evaluations/:id/self-assessment` | `hr:kpi:create` | Submits/saves employee self-scoring |
| `POST` | `/hr/kpi/evaluations/:id/manager-review` | `hr:kpi:manage` | Records manager assessment, calculates weighted final score & launches `WF_KPI_EVALUATION_DEFAULT` |

---

## 4. M13 Reports Additions (`/api/v1/reports/*`)

- `RPT-LEAVE-BALANCE` (`leave:request:view`) — Annual entitled, carryover, expired, reserved, used & available leave balance summary.
- `RPT-LEAVE-PENDING` (`leave:request:view`) — Pending M04 leave requests & `CANCELLATION_PENDING` queue waiting M07 action.
- `RPT-OVERTIME-SUMMARY` (`overtime:request:view`) — Requested, verified punch, and approved payable overtime hours by employee/department/category.

# M02 Extension — KPI & Performance Evaluation Module (`KPI-PERFORMANCE.md`)

**Parent Module:** `M02` Human Resources  
**Implemented In:** SmartOffice-LHSE **Phase B** (`HrKpiService`, `kpi-scoring.util.ts`, `HrController`)  
**UI Route:** `/hr/kpi` (linked from `/hr` and `/hr/employees/[id]`)  
**Controller Base Path:** `/api/v1/hr/kpi`

---

## 1. Governance & Ethical AI Boundaries

- **Non-Automated Decision Guarantee:** KPI evaluations provide transparent measurement analytics and human review sign-off only. Both backend (`GET /api/v1/hr/kpi/dashboard` -> `advisoryNotice.employmentDecisionAutomation = false`) and frontend (`/hr/kpi` advisory banner) explicitly affirm that KPI scores **never** automate termination, demotion, disciplinary, or pay decisions.
- **Confidentiality & RBAC Isolation:** Performance evaluations are classified **Confidential HR PII**. System Admins without HR KPI grants cannot inspect confidential scoring notes; Employees (`hr:kpi:view` with `OWN` scope) can read/self-assess their own evaluations and view `GET /api/v1/hr/kpi/history/:employeeId` solely for themselves, while Department Heads access assigned supervisory departments only (`DEPARTMENT` scope).

---

## 2. Schema, Weight Validation & Scoring

Introduced in migration `20261209014308_phase_b_leave_hr_kpi`:

- `kpi_cycles` — Evaluation cycles (`cycle_code`, `year`, `name_lo`, `name_en`, `start_date_local`, `end_date_local`, `department_id`, `status`: `DRAFT`/`OPEN`/`REVIEWING`/`CLOSED`/`ARCHIVED`).
- `kpi_metric_templates` — Reusable weighted KPI items (`code`, `title_lo`, `title_en`, `category`: `OPERATIONAL`/`STRATEGIC`/`COMPLIANCE`/`ATTENDANCE_QUALITY`/`DEVELOPMENT`, `weight_pct`, `target_value`, `unit_label`, `department_id`).
- `kpi_evaluations` & `kpi_evaluation_items` — Per-employee cycle evaluations (`self_total_score`, `final_total_score`, `rating_band`, `status`, `workflow_instance_id`, `employee_comment`, `manager_comment`, `hr_comment`).
- **Validation Rules:**
  - `weightPct` values per cycle evaluation must validate against configured total bounds (`<= 100%` aggregate check in `@moffice/validation` and `HrKpiService`).
  - Individual KPI item scores calculate weighted totals deterministically via `kpi-scoring.util.ts`.

---

## 3. Lifecycle & M07 Workflow (`WF_KPI_EVALUATION_DEFAULT`)

1. **Cycle & Template Setup:** HR Manager / authorized manager creates cycle (`POST /hr/kpi/cycles`) and weighted templates (`POST /hr/kpi/templates`), then assigns evaluations to employees (`POST /hr/kpi/evaluations` -> `DRAFT`).
2. **Self-Assessment:** Employee completes target actuals/scores & notes via `POST /hr/kpi/evaluations/:id/self-assessment` -> `SELF_SUBMITTED`.
3. **Manager Review & M07 Sign-off:** Manager scores items (`POST /hr/kpi/evaluations/:id/manager-review`) -> computes `finalTotalScore` & `ratingBand` -> enters `PENDING_APPROVAL` and creates M07 workflow `WF_KPI_EVALUATION_DEFAULT` (`Stage 1: DEPARTMENT_HEAD` -> `Stage 2: HR_MANAGER`).
4. **Completion, History & Reporting:** Upon M07 final approval, `HrKpiService.onOutcomeInTx` locks status `COMPLETED`; longitudinal evaluations remain viewable via `/hr/kpi` **Performance History** tab (`GET /hr/kpi/history/:employeeId`), `.xlsx`/`.pdf` exports (`POST /hr/kpi/export`), and M13 report `RPT-HR-KPI`.

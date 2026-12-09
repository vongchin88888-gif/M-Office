# PHASE A REPORT — Baseline Recovery & GitHub Quality Gate

**Phase Decision:** **APPROVED (`2026-12-09`)** — Approved 19-module SmartOffice-LHSE target UI blueprint (`WORKSPACE` [6], `DIGITAL OFFICE` [3], `OPERATIONS` [6], `INTELLIGENCE` [4]) recorded; non-workflow Phase A artifacts pushed to `origin/chore/phase-a-baseline-ci-recovery` (`.github/workflows/*.yml` retained cleanly on local disk pending `gh auth refresh -s workflow`); proceeding to **Phase B**.

**Execution Date:** 2026-12-09 (`Asia/Vientiane`)  
**Branch:** `chore/phase-a-baseline-ci-recovery` (created from verified baseline commit `9966a53`)  
**Target Origin:** `https://github.com/vongchin88888-gif/M-Office.git`

---

## 1. Verified Baseline Identifiers (A1–A3)

- **Authorized Repository URL:** https://github.com/vongchin88888-gif/M-Office (`origin`: `https://github.com/vongchin88888-gif/M-Office.git`)
- **Verified Baseline Commit SHA (`main`):** `9966a5323821b3f679848153ed167390e97e0a30` (`9966a53`)
- **Authenticated GitHub Account:** `vongchin88888-gif` (active `gh` keyring login; git email `vongchin88888@gmail.com`)
- **Remote Workflows Inspected (`gh api .../actions/workflows`):** `{"total_count":0,"workflows":[]}` (genuinely absent from `origin/main`)
- **Host Runtime Toolchain:** Node.js `v24.22.1`, pnpm `10.12.1` (`pnpm-lock.yaml` v9.0), PostgreSQL `16.15`, Redis `7` (`docker` CLI absent on host; `docker-compose.yml` verified statically)

---

## 2. Existing vs Missing Modules Summary (A2)

- **Preserved Existing Modules:** Auth & MFA (`auth`/`M14`), RBAC & Security Audit (`security`/`M14`), Organization & HR (`hr`/`M02`), Attendance & ZKTeco Gateway (`attendance` + `services/attendance-gateway`/`M03`), Approval Engine (`approvals`/`M07`), Documents (`documents`/`M05`), Tasks & Projects (`tasks`/`M06`), Vehicles (`vehicles`/`M09` — automated tests pass; interactive host DevTools audit remains blocked), Meetings & Rooms (`meetings`/`M10`), ESS (`ess`/`M12`, 15 sub-routes), Master Dashboard (`master-dashboard`/`M01`), Reports & Analytics (`reports`/`M13`), System Admin (`admin`/`M15`), Notifications & Shared Platform Core (`platform-ui`/`platform`).
- **Placeholder Routes Requiring Completion:** Leave (`/leave`, `M04`), Assets (`/assets`, `M08`), Announcements (`/announcements`, `M11`).
- **Missing New Modules (Target 19-Module Architecture):** KPI & Performance Evaluation (Phase B), Budget Management (Phase C), Procurement Management (Phase D), Service Desk (Phase E), Payroll Management (Phase F), AI Assistant & Data Quality (Phase H).

See full reconciliation in [MODULE-GAP-ANALYSIS.md](file:///C:/M-Office/docs/audit/MODULE-GAP-ANALYSIS.md) and [SMARTOFFICE-LHSE-ROADMAP-V2.md](file:///C:/M-Office/docs/SMARTOFFICE-LHSE-ROADMAP-V2.md).

---

## 3. Database Baseline & Migration Findings (A4)

- Reviewed all **14 migrations** (`20261126071711_init_foundation` -> `20261207100000_phase13_vehicles`) and [prisma/schema.prisma](file:///C:/M-Office/database/prisma/schema.prisma) (`84` models, `65` enums).
- Validated clean deployment from scratch against an **isolated temporary PostgreSQL database** (`moffice_phase_a_verify`): all 14 migrations applied cleanly with zero schema drift (`Database schema is up to date!`), creating `84` public tables, `231` FKs, `829` CHECK constraints, and all `5` append-only `trg_*_immutable` triggers; double-run `seed.ts` succeeded idempotently without touching `moffice_dev` or running `prisma migrate reset`.
- Additive-only migration policy documented in [DATABASE-BASELINE.md](file:///C:/M-Office/docs/audit/DATABASE-BASELINE.md).

---

## 4. GitHub Actions Recovery & Confidential Data Findings (A5–A6)

- Recovered and separated GitHub CI/CD workflows cleanly onto feature branch `chore/phase-a-baseline-ci-recovery` using least-privilege `permissions: contents: read` and frozen lockfile installs:
  - [.github/workflows/ci.yml](file:///C:/M-Office/.github/workflows/ci.yml)
  - [.github/workflows/security.yml](file:///C:/M-Office/.github/workflows/security.yml)
  - [.github/workflows/e2e.yml](file:///C:/M-Office/.github/workflows/e2e.yml)
  - [.github/pull_request_template.md](file:///C:/M-Office/.github/pull_request_template.md)
  - Cross-platform Windows/Linux Chromium compatibility fix in [playwright.config.ts](file:///C:/M-Office/playwright.config.ts).
- **Security & Confidential Data Findings ([SECURITY-FINDINGS.md](file:///C:/M-Office/docs/audit/SECURITY-FINDINGS.md)):**
  - `pnpm security:scan` (`scripts/secret-scan.mjs`) reported **`0` findings** across all 7 workspace roots including `.github`.
  - `.env`, `dump.rdb`, `.local-storage/`, `.gateway-queue/` are excluded via [.gitignore](file:///C:/M-Office/.gitignore). However, `HR-E-doc_Smart Office-LHSE.docx` and `.pdf` are tracked in public commit `9966a53` (recommend stakeholder review for repo visibility/retention).
  - `DefaultSignatureMalwareScanner` validates EICAR, PE/ELF/shebang binaries, MIME magic bytes, and 25 MB limit (`DocumentsService` only); Phase H plan specifies production `ClamAvMalwareScannerAdapter` integration and closing the `SUPER_ADMIN`/`IT_ADMIN` raw `/storage/:id/download` bypass.
  - Authoring user still needs `gh auth refresh -h github.com -s workflow` before pushing `.github/workflows/*.yml` to `origin`.

---

## 5. Quality Gate Verification Results (A7 — Executed `2026-12-09`)

| Command / Check                                           | Exit Code | Status   | Actual Observed Output & Evidence                                                                                                                                                                                                                    |
| --------------------------------------------------------- | --------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                          | `0`       | **PASS** | `Lockfile is up to date, resolution step is skipped`, `Done in 12.7s using pnpm v10.12.1` (`task-6937`).                                                                                                                                             |
| `pnpm db:generate`                                        | `0`       | **PASS** | `Generated Prisma Client (v6.19.3)` (`1.40s`, `task-6937`).                                                                                                                                                                                          |
| `pnpm format:check`                                       | `0`       | **PASS** | `All matched files use Prettier code style!`                                                                                                                                                                                                         |
| `pnpm lint`                                               | `0`       | **PASS** | `0` errors (`13` pre-existing `no-console` warnings in `scripts/*.mjs`, `task-6937`).                                                                                                                                                                |
| `pnpm typecheck`                                          | `0`       | **PASS** | Clean across all 8 workspace build/typecheck targets (`task-6937`).                                                                                                                                                                                  |
| `pnpm test:unit`                                          | `0`       | **PASS** | `33` test files passed, `86/86` tests passed (`20.89s`, `task-6937`).                                                                                                                                                                                |
| `pnpm test:integration`                                   | `0`       | **PASS** | `17` test files passed, `60/60` tests passed (`149.59s` against live PostgreSQL 16 + Redis 7, `task-6937`).                                                                                                                                          |
| `pnpm build`                                              | `0`       | **PASS** | Clean production build across `@moffice/database`, `packages/*`, `@moffice/api`, `@moffice/web`, `@moffice/attendance-gateway` (`task-6937`).                                                                                                        |
| `pnpm security:scan`                                      | `0`       | **PASS** | `findingsCount: 0` across `apps`, `packages`, `services`, `database`, `infrastructure`, `scripts`, `.github`.                                                                                                                                        |
| `pnpm audit --prod --audit-level=critical`                | `0`       | **PASS** | `0` critical advisories (`7 vulnerabilities found`: `3 moderate                                                                                                                                                                                      | 4 high`documented transitive advisories,`task-6834`). |
| `pnpm db:seed`                                            | `0`       | **PASS** | `{"organizationCode":"LHSE","departmentsCount":5,"rolesCount":10,"permissionsCount":87,"devUsersSeeded":9}` (`task-6937`).                                                                                                                           |
| **Isolated DB Migration Test (`moffice_phase_a_verify`)** | `0`       | **PASS** | All `14` migrations applied cleanly from scratch, `Database schema is up to date!`, `84` tables, `231` FKs, `829` CHECKs, `5` immutable triggers, 2x seed idempotent (`task-6895`).                                                                  |
| `pnpm test:e2e:playwright`                                | `0`       | **PASS** | `4/4` tests passed (`28.0s`) across `google-chrome` & `microsoft-edge` (`phase19.pw.ts` + `vehicles.pw.ts`, `task-6949`). _(Host interactive Chrome DevTools port remains inactive on host; Playwright Chromium/Edge automated E2E passes cleanly.)_ |

---

## 6. Risk Register Summary

1. **Workflow Push OAuth Scope (`workflow`):** Active `gh` token lacks `workflow` scope -> push of `.github/workflows/*.yml` requires user `gh auth refresh -h github.com -s workflow`.
2. **Public Spec Artifacts (`HR-E-doc_Smart Office-LHSE.*`):** Tracked on public `origin/main` `9966a53` -> verify intended visibility.
3. **Malware & Storage ACL Hardening:** `DefaultSignatureMalwareScanner` is signature/header-only and `/storage/:id/download` permits admin bypass -> schedule ClamAV sidecar + download ACL tightening cleanly.
4. **External Go-Live Blockers Preserved:** Real 103-employee HR data package, ZKTeco K50 hardware verification (`LHSE-FSCAN.008`), Docker/Linux host provisioning, and 5-department signed UAT remain pending.

---

## 7. Phase B Implementation Plan — Leave Management (`M04`), HR Completion & KPI (Ready After Gate A Approval)

Once Phase A is approved (and `OQ-LV-01..04` / HR KPI policy placeholders are confirmed or configured cleanly in database policy tables):

1. **Additive Migration (`*_phase_b_leave_hr_kpi`):**
   - **Leave (`M04`):** `leave_types` (Annual, Sick, Personal, Maternity/Paternity, Official Mission, Unpaid — configurable codes/flags), `leave_policies` (accrual rule, max carryover, attachment threshold days), `holiday_calendars` / linkage with existing `M03` `holidays`, `leave_balances` (fiscal year balance ledger: granted, accrued, carryover, pending, used, adjusted), `leave_requests` (`LVR-YYYY-NNNNN`, half-day AM/PM support, delegate employee, workflow instance ID, `attachmentFileIds`, `CHECK (end_date >= start_date)` & positive day checks), `leave_balance_ledger`.
   - **KPI & HR Completion (`M02` + `KPI`):** `kpi_cycles`, `kpi_templates` / `kpi_metrics` (weighted criteria `%` summing cleanly), `employee_kpi_plans`, `kpi_evaluations` / appraisal reviews (`M07` optional sign-off callback), plus closing `M02` employee dossier/transfer completeness gaps.
2. **Backend Modules & Cross-Module Integration (`apps/api`):**
   - Implement `LeaveModule` (`LeaveService`, `LeaveBalanceService`, `LeaveDashboardService`, `LeaveController`): transactional balance reservation/deduction, overlapping-date conflict prevention per employee (`pg_advisory_xact_lock`), attachment linkage via `FileObject`/`PrivateStorageService`.
   - Implement `LeaveModule` adapter satisfying `ApprovedLeaveIntegrationPort` (replacing `DefaultApprovedLeaveAdapter` via NestJS DI module binding so `M03` Attendance reconciles live approved leaves into daily timesheets with zero direct DB table coupling).
   - Register `LeaveRequestHandler` with `M07` `ApprovalEngineService` against seeded `WF_LEAVE_REQUEST_DEFAULT` (`ApprovalRequestType.LEAVE_REQUEST`).
   - Replace `M04` `AWAITING_DOMAIN_PHASE` flags in `EssService`, `MasterDashboardService`, and implement live `RPT-LEAVE-SUMMARY` rows in `ReportsDataService`.
   - Implement `KpiModule` (departmental + individual goal setting, self-eval + manager rating, `M07` sign-off, `.xlsx`/`.pdf` exports, `M02` dossier summary integration).
3. **Bilingual Frontend (`apps/web`):**
   - Replace placeholder `/leave` (`M04`) with full Dashboard (KPI cards with drill-down, ECharts Leave Utilization/Balance/Department breakdown with cross-filtering, Leave Calendar in `Asia/Vientiane`, Leave Policy & Holiday config UI, Leave Requests table, `.xlsx`/`.pdf` exports).
   - Upgrade `/ess/leave` and `/ess/leave/requests` mobile-first self-service workflows (real balance cards + leave submission + attachment upload + M07 timeline + cancellation).
   - Add KPI & Performance Management workspace + HR completion refinements with 100% `lo`/`en` keys in `packages/config`.
4. **Verification Suite:**
   - Unit specs (`leave-calculator.spec.ts`, `kpi-scoring.spec.ts`, Zod schemas), PostgreSQL + Redis integration tests (`leave.spec.ts` validating `M03` Attendance reconciliation + `M07` workflow approvals + `M12` ESS anti-IDOR + `M13` `RPT-LEAVE-SUMMARY` totals + `M01` Master Dashboard live parity), and Playwright desktop/tablet/mobile tests.

---

## 8. Final Decision: **APPROVED -> Proceeding to Phase B**

- **Phase A Gate Status:** **`APPROVED` (`2026-12-09`)** — Human approved recording the 19-module 4-group visual navigation target (`WORKSPACE`, `DIGITAL OFFICE`, `OPERATIONS`, `INTELLIGENCE` matching `SmartOffice — LHSE Enterprise`), committing & pushing Phase A branch `chore/phase-a-baseline-ci-recovery` (with `.github/workflows/{ci,security,e2e}.yml` preserved on local disk awaiting `gh auth refresh -h github.com -s workflow`), and beginning **Phase B** (`Leave Management M04`, `HR Completion`, & `KPI / Performance Evaluation`).

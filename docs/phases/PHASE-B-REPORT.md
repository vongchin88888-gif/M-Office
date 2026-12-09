# PHASE B REPORT — Leave Management (`M04`), HR Completion & KPI / Performance Evaluation (`M02`)

**Phase Decision:** **APPROVAL READY (`2026-12-09`)** — Ready for Human Approval Gate & PR Review before **Phase C (Budget Management)** begins.

**Execution Date:** 2026-12-09 (`Asia/Vientiane`)  
**Branch:** `feat/phase-b-leave-hr-kpi` (branched from Phase A commit `91c0a3c`)  
**Target Origin:** `https://github.com/vongchin88888-gif/M-Office.git`

---

## 1. Executive Summary

Phase B completed full-stack **Leave Management (`M04`)** and **HR Completion + KPI & Performance Evaluation (`M02`)** strictly on top of the existing M-Office modular-monolith foundation without duplicating authentication, employee master data, approval workflows, storage, or export pipelines:

- **Additive PostgreSQL Schema & Seeds (`@moffice/database`):**
  - Added additive migration `20261209014308_phase_b_leave_hr_kpi` (`15` total migrations) with **10 new tables** (`leave_types`, `leave_policies`, `leave_balances`, `leave_balance_ledger`, `leave_requests`, `leave_request_attachments`, `kpi_cycles`, `kpi_metric_templates`, `kpi_evaluations`, `kpi_evaluation_items`), **7 new enums**, FKs, composite indexes, and PostgreSQL `CHECK` integrity constraints (`end_date_local >= start_date_local`, `total_days > 0`, non-negative quotas/balances, `0 < weight_pct <= 100`, `0 <= score <= 100`).
  - Expanded canonical RBAC catalog by `8` permissions (`87 -> 95` across `10` roles): `hr:kpi:view`, `hr:kpi:create`, `hr:kpi:manage`, `hr:kpi:approve`, `hr:kpi:export`, `leave:request:cancel`, `leave:policy:manage`, `leave:report:export`.
  - Seeded `WF_KPI_EVALUATION_DEFAULT` (`INTERNAL_REQUEST`, `moduleCode: 'M02'`), upgraded `RPT-LEAVE-SUMMARY` to active `M04`, added `RPT-HR-KPI` (`13` report templates total), idempotently seeded `7` configurable `LeaveType` + `LeavePolicy` records (`ANNUAL`, `SICK`, `PERSONAL`, `MATERNITY`, `PATERNITY`, `OFFICIAL_MISSION`, `UNPAID`), and seeded dev cycle `KPI-2026-H2` (`4` metric templates totaling `100%`) + initial `2026` employee leave balances.
- **Shared Contracts, Validation & Localization (`@moffice/types`, `@moffice/validation`, `@moffice/config`):**
  - Added full Leave & KPI DTO contracts, `LEAVE_REQUEST`/`KPI_EVALUATION` Global Search categories, optional `balances`/`recentRequests` extensions on `EssDashboardPayload`, Zod validation schemas (`createLeaveRequestSchema`, `adjustLeaveBalanceSchema`, `createKpiCycleSchema`, `createKpiEvaluationSchema`, etc.), `MODULE_REGISTRY` (`M04` -> `'Phase B'`), and 100%-parity `lo` / `en` dictionaries (`nav.hrKpi`, `leave`, `hrKpi`).
- **Leave Backend & Live Cross-Module Integration (`@moffice/api`):**
  - Built [leave-calculator.util.ts](file:///C:/M-Office/apps/api/src/modules/leave/leave-calculator.util.ts) (`Asia/Vientiane` working days excluding weekends & active `Holiday` records, single/multi-day `FULL`/`AM`/`PM` half-days, non-overlapping AM vs PM check), [leave.service.ts](file:///C:/M-Office/apps/api/src/modules/leave/leave.service.ts) (`pg_advisory_xact_lock` serialization preventing concurrent double-booking/balance race conditions, atomic `RESERVE` -> `DEDUCT` / `RELEASE_RESERVE` / `REVERSAL` balance ledger, `M07` `LeaveRequest` subject handler, attachment verification/authorized download), [leave-dashboard.service.ts](file:///C:/M-Office/apps/api/src/modules/leave/leave-dashboard.service.ts), and [leave.controller.ts](file:///C:/M-Office/apps/api/src/modules/leave/leave.controller.ts).
  - Connected `LeaveModule` into `AttendanceModule` ([default-leave.adapter.ts](file:///C:/M-Office/apps/api/src/modules/attendance/default-leave.adapter.ts) preserves unit/integration test overrides cleanly while feeding live approved M04 requests into M03), `EssModule` (`leaveIntegration` `ACTIVE`), `MasterDashboardModule` (`M04` `ACTIVE`, live `approved-leave` KPI & distribution chart), `ReportsModule` (live `RPT-LEAVE-SUMMARY` + `RPT-HR-KPI`), `SearchService` (`/leave`, `/hr/kpi`, `LEAVE_REQUEST`, `KPI_EVALUATION`), and `AppModule`.
- **HR Completion & KPI Evaluation (`@moffice/api`):**
  - Built [kpi-scoring.util.ts](file:///C:/M-Office/apps/api/src/modules/hr/kpi-scoring.util.ts) (weighted score calculation & rating bands `EXCEEDS_A`..`UNSATISFACTORY_E`) and [hr-kpi.service.ts](file:///C:/M-Office/apps/api/src/modules/hr/hr-kpi.service.ts) (`KpiEvaluation` M07 subject handler, cycle/template management, duplicate cycle+employee guard `409`, weight `<= 100%` guard `422`, self-assessment & manager review flows, `.xlsx`/`.pdf` exports, `RPT-HR-KPI`), exposed under `/api/v1/hr/kpi/*`.
- **Bilingual Enterprise Web UI (`@moffice/web`):**
  - Replaced placeholder `/leave` with full dashboard ([leave/page.tsx](file:///C:/M-Office/apps/web/src/app/leave/page.tsx) + reusable [leave-request-modal.tsx](file:///C:/M-Office/apps/web/src/components/leave/leave-request-modal.tsx)): policy banner, 6 drill-down KPI cards, 4 cross-filtering ECharts visualizations, interactive `Asia/Vientiane` monthly calendar, team & personal balances + HR balance adjustment/type creation dialogs, and `.xlsx`/`.pdf` exports.
  - Upgraded mobile-first [ess/leave/page.tsx](file:///C:/M-Office/apps/web/src/app/ess/leave/page.tsx) & [ess/leave/requests/page.tsx](file:///C:/M-Office/apps/web/src/app/ess/leave/requests/page.tsx) with live balance cards, application/edit modal, M07 links, and cancellation.
  - Built [hr/kpi/page.tsx](file:///C:/M-Office/apps/web/src/app/hr/kpi/page.tsx) (KPI cards, 3 cross-filtering ECharts charts, Cycle/Template management, Self-Assessment & Manager Scoring modal, `.xlsx`/`.pdf` exports), added `/hr/kpi` & `/leave` links in [app-shell.tsx](file:///C:/M-Office/apps/web/src/components/app-shell.tsx) & [hr/page.tsx](file:///C:/M-Office/apps/web/src/app/hr/page.tsx), and added a `Leave & KPI` tab to [hr/employees/\[id\]/page.tsx](file:///C:/M-Office/apps/web/src/app/hr/employees/%5Bid%5D/page.tsx).

---

## 2. Phase B Quality Gate Results (`2026-12-09`)

| Gate Check | Result | Verified Evidence |
| --- | --- | --- |
| Format Check (`pnpm format:check`) | **PASS** | `All matched files use Prettier code style!` (exit `0`). |
| ESLint (`pnpm lint`) | **PASS** | `0` errors (`13` pre-existing `no-console` warnings in `scripts/*.mjs`, exit `0`). |
| TypeScript (`pnpm typecheck`) | **PASS** | All `8` workspace projects passed `tsc --noEmit` (exit `0`). |
| Production Build (`pnpm build`) | **PASS** | `@moffice/database`, `types`, `ui`, `config`, `validation`, `@moffice/api`, `@moffice/web` (`52/52` routes including `/leave`, `/hr/kpi`, `/ess/leave`, `/ess/leave/requests`), `@moffice/attendance-gateway` built cleanly (exit `0`). |
| Additive DB Migration & Isolated Verification | **PASS** | Created temporary DB `moffice_phase_b_verify`, applied all `15` migrations (`20261209014308_phase_b_leave_hr_kpi`), verified `95` base tables, `947` CHECK constraints, 2x idempotent `seed.ts`, and dropped temp DB cleanly. |
| Unit Tests (`pnpm test:unit`) | **PASS** | `36` files passed, `102/102` tests passed (includes `leave-calculator.spec.ts`, `kpi-scoring.spec.ts`, `phase-b-validation.spec.ts`, and updated `ess-readiness.util.spec.ts`). |
| Integration Tests (`pnpm test:integration`) | **PASS** | `18` files passed, `62/62` tests passed (`173.15s`), covering full Leave reserve/overlap/approval/M03-bridge/cancel/concurrent-lock, HR KPI M07 flow, cross-module `M01`/`M12`/`M13`, `.xlsx`/`.pdf`, and strict RBAC/IDOR checks. |
| Security & Vulnerability Scans | **PASS** | `pnpm security:scan`: `0` findings across all 7 roots. `pnpm audit --prod --audit-level=critical`: exit `0` (`0` critical; `3` moderate / `4` high transitive advisories). |
| Playwright E2E (`pnpm test:e2e:playwright`) | **PASS** | `6/6` tests passed (`33.8s`) across `google-chrome` and `microsoft-edge` (`phase-b-leave-hr-kpi.pw.ts`, `phase19.pw.ts`, `vehicles.pw.ts`) on Desktop (`1440x900`), Tablet (`768x1024`), and Mobile (`390x844`) in `lo` and `en` with zero console/page/5xx errors. |
| Interactive Chrome DevTools Subagent | **NOT RUN (Known Host Limit)** | Not invoked separately; prior host runs confirm Chrome remote debugging `DevToolsActivePort` (`ENOENT`) is unavailable on host, mitigated via live headless Chromium & Edge Playwright suite. |
| PR Review & Merge | **NOT RUN** | Stopped at Phase B Human Approval Gate per instruction; no unapproved push/merge or production deployment performed. |

---

## 3. Known Items & Gate Status for Phase C Readiness

1. **Configurable HR Policy Placeholders (`OQ-LV-01..04`):** Baseline leave types and annual quotas (`ANNUAL` 15d, `SICK` 30d, `MATERNITY` 105d, etc.) carry `isPlaceholder: true` so HR Administrators can tailor final quotas/accrual rules inside `/leave` (`Types & Policies`) without code changes.
2. **GitHub Actions Remote Workflow Scope:** `.github/workflows/*.yml` files remain local until the repository owner grants OAuth `workflow` scope (`gh auth refresh -h github.com -s workflow`).
3. **Next Phase:** Upon approval of Phase B, proceed to **Phase C: Budget Management (`LAK`, departmental allocations)** on a dedicated feature branch.

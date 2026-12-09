# docs/TESTING.md — Verification Strategy & Quality Gates

**Principle:** Every phase must produce verifiable evidence matching what was implemented. Never claim tests passed unless executed after the final edit.

---

## 1. Test Pyramid & Coverage Scope (Phase 02–09 Implementation)

| Layer                                     | Tools                                                           | Scope                                                                                                                                                                     |
| ----------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Static Analysis & i18n Integrity**      | ESLint, Prettier, `tsc --noEmit`, custom i18n key parity script | Type safety across `web`/`api`/`shared`, zero hardcoded UI text, 100% `lo` & `en` key parity                                                                              |
| **Unit Tests**                            | Vitest / Jest                                                   | Shift & late-minute math in `Asia/Vientiane`, leave balance deductions, RBAC scope filter predicates, ZKTeco punch deduplication                                          |
| **Integration Tests**                     | NestJS Testing + Test PostgreSQL / Redis                        | Prisma transactional rollbacks, concurrent room/vehicle overlap locks, `M07` approval workflows, RBAC cross-department 403 isolation, S3 upload/signed download contracts |
| **Dashboard & Export Tests**              | API integration + ExcelJS/PDF buffer checks                     | Verify all 10 dashboard requirements per module (`kpis`, `charts`, `crossFilter`, pagination, permission-filtered `.xlsx`/`.pdf`, `export_logs`)                          |
| **ZKTeco K50 Simulator Tests**            | Offline `ZKTecoSimulatorAdapter`                                | Duplicate punch idempotency, unmapped PIN retention, offline backlog catch-up, clock-drift flagging (without touching live LHSE devices)                                  |
| **End-to-End & Responsive Browser Tests** | Playwright + Browser Agent (Chrome)                             | Login -> Dashboard drill-down -> Chart cross-filter -> Form workflow -> Export across Desktop (`1440px`), Tablet (`768px`), Mobile (`375px`), Light/Dark, `lo`/`en`       |

---

## 2. Phase 01 & Phase 02 Verification Summary

- **Phase 01 (Blueprint):** Executed Python documentation integrity validation (`ALL_PASS` across 13 files, 75 documented tables, 28 `OQ-*` items, zero broken links/Mermaid errors).
- **Phase 02 (Foundation & Database):** Executed via `vitest.config.ts` (`unit` + `integration` projects) plus workspace `pnpm lint`, `pnpm format`, `pnpm typecheck`, `pnpm build`, `prisma migrate dev`, and repeatable `pnpm db:seed`:
  - `packages/validation/src/validation.spec.ts` (5 unit tests)
  - `packages/config/src/config.spec.ts` (3 unit tests — `lo`/`en` key parity, 15-module registry, `Asia/Vientiane` timestamp formatting)
  - `apps/api/src/common/filters/problem-details.filter.spec.ts` (4 unit tests — RFC 7807 error mapping & secret non-leakage)
  - `apps/api/src/platform/storage/private-storage.service.spec.ts` (2 unit tests — safe key generation, HMAC token verification, TTL cap)
  - `services/attendance-gateway/src/gateway-health.controller.spec.ts` (1 unit test)
  - `tests/integration/foundation.spec.ts` (5 integration tests — repeatable `runCoreSeed`, `/health/ready` DB+Redis+BullMQ+Storage, `/foundation/overview`, RFC 7807 validation + local private upload, `demo-103` guard & 103 synthetic employees)
  - `tests/e2e/gateway-and-api.spec.ts` (2 E2E boot tests — `/api/v1/health` + `/api/docs-json` Swagger spec, Attendance Gateway `/ready` with Redis)
- **Phase 03 (Authentication & Authorization):**
  - `apps/api/src/platform/security/crypto.util.spec.ts` (3 unit tests — Argon2id, AES-256-GCM, RFC 6238 TOTP & backup codes)
  - `apps/api/src/platform/security/scope-authorization.service.spec.ts` (3 unit tests — `OWN` anti-IDOR, `DEPARTMENT` isolation, `SUPER_ADMIN` escalation prevention)
  - `tests/integration/auth-rbac.spec.ts` (6 integration tests — 401 unauthenticated rejection, HttpOnly/SameSite cookies + CSRF + refresh reuse detection, anti-IDOR, cross-department isolation, anti-privilege escalation, logout/session revocation, lockout/unlock, TOTP MFA, password reset session revocation, `.xlsx`/`.pdf` exports)
- **Phase 04 (Enterprise UI & Dashboard Framework):**
  - `apps/web/src/components/dashboard/chart-options.spec.ts` (3 unit tests — all 8 ECharts option builders: Line, Area, Bar, Stacked Bar, Donut, Heatmap, bounded Gauge, Calendar Heatmap)
  - `packages/validation/src/phase04-validation.spec.ts` (2 unit tests — `moduleCodeSchema`, `globalSearchQuerySchema`, `widgetPreferencesSchema`, `confirmStorageUploadSchema`)
  - `tests/integration/phase04-platform.spec.ts` (5 integration tests — unauthenticated `401` guard, permission & scope-filtered Global Search, `OWN`-scoped Notification Center + anti-IDOR, per-user PostgreSQL Widget Preferences, private storage presign + upload + confirm + anti-IDOR download)
- **Phase 05 (HR and Organization Management):**
  - `apps/api/src/modules/hr/hr-utils.spec.ts` (3 unit tests — National ID masking, `EXPIRING_SOON` 30-day contract classification, age-group & service-year bucketing)
  - `packages/validation/src/phase05-validation.spec.ts` (2 unit tests — HR employee/contract/department/position Zod validation & Excel import schemas)
  - `tests/integration/hr.spec.ts` (4 integration tests — `401` unauthenticated rejection, full Employee CRUD/deactivation + session revocation/history/contracts/private docs/contacts + strict `hr:pii:read` / cross-department `403` isolation, HR dashboard count parity + sub-department/position CRUD + cycle guard + Org Chart + PII-aware `.xlsx`/`.pdf` exports, bilingual Excel template + validation/duplicate preview + atomic commit)
- **Phase 06 (Attendance Management):**
  - `apps/api/src/modules/attendance/attendance-calculator.spec.ts` (6 unit tests — duplicate punch debounce, configurable grace period & break overlap, overnight shift window attribution across midnight UTC/`Asia/Vientiane`, missing checkout & evaluation cutoff `NOT_YET_DUE` vs `ABSENT`, holiday & approved leave precedence, overtime min/max cap & approved `BUSINESS_TRIP`/correction override)
  - `packages/validation/src/phase06-validation.spec.ts` (2 unit tests — work schedule/shift/holiday/correction/CSV import Zod validation & `'text/csv'` presign schema)
  - `tests/integration/attendance.spec.ts` (3 integration tests — `401` unauthenticated guards, schedule/shift/holiday/bulk-department assignment + `attendance_raw_logs` PostgreSQL immutability trigger verification + daily evaluation & timesheets, cross-department/IDOR `403` isolation + dashboard KPI/table parity + correction/business trip approval workflow + manual CSV/Excel import preview/commit + `.xlsx`/`.pdf` exports)
- **Phase 07 (ZKTeco K50 Attendance Integration & Gateway):**
  - `services/attendance-gateway/src/adapters/adapters.spec.ts` (3 unit tests — read-only command allowlist blocking `GET_FINGERPRINT_TEMPLATE`/`DELETE_ATTENDANCE_LOGS`/`SET_DEVICE_SETTINGS`, pre-hardware safety & private-IP gate on `ZktecoK50Adapter`, `UsbImportAdapter` `attlog.dat` parsing & template rejection, `MockDeviceAdapter` drift/offline/reconciliation simulation, `PersistentEventQueue` disk recovery & exponential backoff)
  - `services/attendance-gateway/src/gateway-health.controller.spec.ts` (1 unit test — guarded mock/USB safety metadata)
  - `packages/validation/src/phase07-validation.spec.ts` (2 unit tests — `isPrivateOrVpnIpv4`, `createBiometricDeviceSchema`, `authorizeDeviceHardwareSchema`, `ingestAttendanceEventsSchema`, `hasForbiddenBiometricOrMutationFields`)
  - `tests/integration/zkteco-gateway.spec.ts` (3 integration tests across live NestJS API + Attendance Gateway + PostgreSQL + Redis — RBAC & separation of duties, public-IP `422` rejection, physical TCP safety block without authorization, TLS `403` enforcement, forbidden template `403`, HMAC/timestamp `401` & replay nonce `409` rejection, idempotent Mock + USB imports, clock drift alerts, unknown-user quarantine & transactional promotion, persistent gateway disk queue offline recovery & `.xlsx`/`.pdf` device exports)
- **Phase 09 (Shared Digital Approval Engine `M07`):**
  - `apps/api/src/modules/approvals/condition-evaluator.spec.ts` (1 unit test — pure step condition evaluator `EQ`/`NEQ`/`GTE`/`IN`)
  - `tests/integration/approvals.spec.ts` (2 integration tests — workflow version pinning across edits, `PARALLEL_ALL`/`PARALLEL_ANY` & conditional skipping, duplicate approval `409`, return-for-correction & resubmission rounds, PostgreSQL `trg_approval_actions_immutable` rejection of `UPDATE`/`DELETE`, time-limited delegations, BullMQ SLA reminder/escalation sweeps, live `M03` Attendance correction sync, explicit `isLegallyBindingESignature: false` notice, and `.xlsx`/`.pdf` exports)
- **Phase 10 (Document Management System `M05`):**
  - `apps/api/src/modules/documents/malware-scanner.spec.ts` (2 unit tests — EICAR, MZ/ELF/shebang blocking, magic-byte MIME mismatch rejection, and clean PDF/DOCX/image acceptance)
  - `tests/integration/documents.spec.ts` (2 integration tests — collision-free concurrent numbering via `SELECT ... FOR UPDATE` on `doc_registries`, EICAR/spoofed file `422` rejection + `SecurityEvent` logging, 5-tier confidentiality ACLs, authenticated ACL-verified QR tokens, private inline PDF preview & presigned downloads, inter-department routing & acknowledgments, live `M07` approval sync, immutable archiving, and `.xlsx`/`.pdf` exports)
- **Phase 11 (Task & Project Management `M06`):**
  - `apps/api/src/modules/tasks/task-graph.util.spec.ts` (2 unit tests — DFS dependency cycle detection and `Asia/Vientiane` daily/weekly/monthly recurrence & month clamping / end-date cutoff calculation)
  - `packages/validation/src/phase11-validation.spec.ts` (2 unit tests — Zod validation for projects, configurable task statuses, tasks, assignees, dependencies, comments, attachments, and exports)
  - `tests/integration/tasks.spec.ts` (2 integration tests — `401` unauthenticated rejection, cross-dept/non-member/restricted `403` isolation, configurable statuses, multi-user assignees, DFS cycle `422` rejection, comments, private attachments presign+PUT+download, scoped Global Search, `FINISH_TO_START` blocker `422`, overdue sweep notification, subtask 50% progress, Kanban `COMPLETED` persistence & automatic daily recurrence child spawn, KPI drill-down parity, `employeeWorkload` privacy gate, and `.xlsx`/`.pdf` exports)
- **Phase 14 (Meeting and Room Booking `M10`):**
  - `apps/api/src/modules/meetings/meeting-schedule.util.spec.ts` (3 unit tests — half-open interval overlap detection, `Asia/Vientiane` recurring `DAILY`/`WEEKLY`/`MONTHLY` expansion with month-end clamping, capacity & room utilization calculations)
  - `packages/validation/src/phase14-validation.spec.ts` (2 unit tests — room CRUD, booking/recurrence, RSVP, minutes, attachments, and M06-linked action items Zod validation)
  - `tests/integration/meetings.spec.ts` (2 integration tests — `401`/`403` RBAC isolation & participant edit restrictions, `409 ROOM_BOOKING_CONFLICT` overlap rejection vs adjacent half-open success, `422 ROOM_CAPACITY_EXCEEDED`, attendee invitation notifications, `WEEKLY` series + single-occurrence cancellation/reschedule exception slot release, RSVP & attendance check-in, bilingual minutes publish permission gate, private `M10` attachment upload/confirm/download, automatic `M06` linked task creation `TSK-YYYY-NNNNN`, KPI/trend/department charts, Global Search, and `.xlsx`/`.pdf` exports)
  - **Combined Workspace Suite (`pnpm test`):** Replaced per Phase 16 below.

- **Phase 16 (Employee Self-Service Portal `M12`):**
  - `apps/api/src/modules/ess/ess-readiness.util.spec.ts` (3 unit tests — honest `M04`/`M08`/`M09`/`M11` readiness descriptors, sensitive ID masking, and ESS activity filtering/sorting/pagination)
  - `packages/validation/src/phase16-validation.spec.ts` (2 unit tests — profile correction request conditional Zod validation, HR review decision, user preference, and ESS query/export schemas)
  - `tests/integration/ess.spec.ts` (3 integration tests — unauthenticated `401` rejections, strict `OWN`-scope Anti-IDOR `403` enforcement across `/ess/*` + reused domain APIs with `SecurityEvent RBAC_IDOR_ATTEMPT`, protected HR fields immutability until HR approval, AES-GCM `NATIONAL_ID` masking, self-approval & cross-department `403` blocks, `M07` callback atomic updates to `employees` + `AuditLog`, live attendance punch + dashboard readiness, DB-persisted preferences, `.xlsx`/`.pdf` exports, and Global Search)
- **Phase 17 (Enterprise Master Dashboard `M01`):**
  - `apps/api/src/modules/master-dashboard/master-kpi.util.spec.ts` (4 unit tests — `Asia/Vientiane` global date preset resolution & prior-period windows, Attendance Rate & Task Completion Rate formula math, and zero-denominator `0` fallback safeguards)
  - `packages/validation/src/phase17-validation.spec.ts` (2 unit tests — `masterDashboardQuerySchema` & `masterDashboardExportSchema` variant/preset/UUID validation)
  - `tests/integration/master-dashboard.spec.ts` (2 integration tests — unauthenticated `401` rejections, all 5 role variants + cross-department/variant `403` isolation with `SecurityEvent` logging, per-module `PERMISSION_RESTRICTED` masking, mathematical KPI & formula reconciliation against live PostgreSQL mutations, empty-window `0`-denominator safety, honest `M04`/`M08`/`M09` `AWAITING_DOMAIN_PHASE` descriptors, chart cross-filtering, Global Search `/dashboard`, and bilingual `.xlsx`/`.pdf` exports audited in `export_logs`)
  - _(Latest full post-edit `pnpm test` result verified after final edit; live Chrome browser visual QA remains blocked on host due to inactive `DevToolsActivePort`, and ZKTeco K50 hardware compatibility remains `PENDING_PHYSICAL_TEST` pending authorized hardware session.)_

---

## 3. Prohibited Testing Practices

- **No Faked Passes:** Never report lint, build, or tests as passing if skipped, mocked away, or unexecuted.
- **No Real Employee PII:** Tests and non-production seeds use explicitly marked synthetic test fixtures (`DEMO_MODE=true` / test factory data only).
- **No Unauthorized Live Hardware Probing:** Never test against live `LHSE-FSCAN.008` or production systems without explicit authorization.
- **Phase 18 (`M13`) Coverage:** Unit tests verify spreadsheet formula-injection neutralization (`apps/api/src/platform/export/export-sanitizer.util.spec.ts`), column permission resolution & grouping/sorting/schedule-next-run logic (`apps/api/src/modules/reports/report-catalog.util.spec.ts`), and Zod DTO validation (`packages/validation/src/phase18-validation.spec.ts`). Integration tests (`tests/integration/reports.spec.ts`) verify `401`/`403` RBAC isolation, HR PII column blocking, M05 confidentiality ACLs, M14 audit restriction, DB total reconciliation, `ExcelJS`-parsed `.xlsx` injection protection, embedded `NotoSansLao` TTF `/FontFile2` PDF generation, BullMQ background jobs, private download ACLs, and scheduled report recipient validation & notifications.

---

## 4. Phase 19 Security, Playwright Cross-Browser, Recovery & 50-VU Benchmark Evidence

### 4.1 Security, Unit, Validation & Integration Suites

- **Unit & Validation Tests:**
  - `apps/api/src/common/filters/log-redaction.spec.ts` (`1/1` passed — confirms Pino log redaction strips secrets, cookies, authorization headers, and MFA secrets).
  - `packages/validation/src/phase19-validation.spec.ts` (`2/2` passed — rate-limit env bounds, `securityAuditQuerySchema`, `backupTriggerSchema`, `updateBackupPolicySchema`).
- **Security & Resilience Integration Suite (`tests/integration/security-phase19.spec.ts` — `8/8` passed):**
  - Verifies hardened OWASP HTTP headers and `X-RateLimit-*` behavior (`HealthController` intentionally exempt via `@SkipRateLimit()`), CSRF double-submit rejection (`403`) vs valid mutation (`200`), RBAC separation (`AUDITOR` blocked `403` from `security:backup:manage`, `EMPLOYEE` blocked from `/security`), SQLi/XSS query sanitization, PostgreSQL immutability trigger rejections (`UPDATE`/`DELETE` blocked on `audit_logs`, `security_events`, `export_logs`), storage MIME allowlist (`422`), immutable `ACTIVE` overwrite prevention (`409`), private IDOR blocking (`403`), `sandbox` download headers, `>25MB` upload rejection (`413`), Redis `60/min` upload rate-limit `429` + `Retry-After` + `API_RATE_LIMITED` `SecurityEvent`, batched ZKTeco HMAC ingestion/idempotent deduplication/nonce replay rejection (`409`), and live API `AES-256-GCM` isolated restore drill (`VERIFIED`).

### 4.2 Playwright Cross-Browser, Responsive & Lao Rendering Tests (`tests/playwright/phase19.pw.ts`)

- **Executed Targets (`pnpm test:e2e:playwright` -> `2/2 passed` in `18.8s`):**
  - `[google-chrome]` (`5.8s`, `C:\Program Files\Google\Chrome\Application\chrome.exe`): Passed.
  - `[microsoft-edge]` (`6.9s`, `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`): Passed.
  - **Host Browser Limitation:** Firefox and Safari/WebKit were **not executed** because neither browser is installed on the Windows host.
- **Verified Behaviors:** Unauthenticated access gate on `/security` hides sensitive data and links to `/login`, real cookie login as `dev.admin`, `<html lang="lo">` with computed `Noto Sans Lao` typography (`getComputedStyle(document.body).fontFamily`), `lo` <-> `en` language switching, desktop (`1440x900`), tablet (`768x1024`), and mobile (`375x812`) viewports across `/security`, `/reports`, `/dashboard`, and `/ess` with zero horizontal overflow, zero `pageerror`s, and zero HTTP `>= 500` responses.

### 4.3 Live Database Query Plans, Encrypted Backup Restore Drill & 50-VU Benchmark

- **PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` (`pnpm db:explain`):**
  - `employees_active_by_dept`: `executionTimeMs = 0.274` (`planning = 151.552ms`, `4` shared hit blocks)
  - `audit_logs_recent_24h`: `executionTimeMs = 0.176` (`planning = 129.474ms`, `6` shared hit / `2` read blocks)
  - `security_events_severity_window`: `executionTimeMs = 2.953` (`planning = 11.028ms`, `47` shared hit blocks)
  - `user_sessions_active_count`: `executionTimeMs = 0.683` (`planning = 12.774ms`, `21` shared hit blocks)
  - `tasks_active_by_due_date`: `executionTimeMs = 0.07` (`planning = 14.114ms`, `1` shared hit block)
  - `notifications_unread_for_user`: `executionTimeMs = 0.525` (`planning = 6.129ms`, `18` shared hit blocks)
- **CLI Isolated Restore Drill (`pnpm backup:drill`):** Job `BKP-20261203055823-E01A` (`status: VERIFIED`, `encryptionAlg: AES-256-GCM`, `sizeBytes: 897853`, `checksumSha256: b304b1d0...9689a0f`, `restoredTablesCount: 79`, `retentionDays: 30`).
- **50 Concurrent Virtual Users (`50-VU`) Mixed Read/Write Benchmark (`pnpm loadtest:50vu` against live built API on `http://127.0.0.1:4010/api/v1`):**
  - Workload: `50` concurrent VUs x `6` rounds = `300` requests (`240` reads across `M01`/`M13`/`M14`/`M12` + `60` advisory-locked `POST /api/v1/tasks` writes) after tuning `DATABASE_URL` `connection_limit=30&pool_timeout=20`, optimizing `TasksService.createTask` transaction scope, and enabling Redis `CacheService` on `M12` & `M14`.
  - Observed Overall Result: Elapsed `14.83s`, throughput `20.24 req/s`, **`http4xxCount: 0`, `http5xxCount: 0`**.
  - Observed Latencies:
    - **Reads (`240` reqs):** `min=13.47ms`, `avg=2128.62ms`, `p50=114.45ms`, `p95=11922.10ms`, `p99=12909.92ms`, `max=12921.71ms` (`Master p50=72.52ms`, `Reports p50=114.25ms`, `Security p50=144.71ms`, `ESS p50=171.86ms`; initial cold-cache thundering herd queued behind concurrent requests).
    - **Writes (`60` `POST /tasks` reqs):** `min=125.82ms`, `avg=3451.60ms`, `p50=1072.45ms`, `p95=13567.65ms`, `p99=13578.68ms`, `max=13578.68ms` (writes serialize on PostgreSQL `pg_advisory_xact_lock` for collision-free `TSK-YYYY-NNNNN` numbering).

---

## 5. Phase 20 Deployment, Maintenance Mode & Production Import Tests

- **Validation & Guard Tests (`packages/validation/src/phase20-validation.spec.ts`):** Verifies `apiEnvSchema` blocking `DEMO_MODE=true` in `staging`/`production`, valid `production` configuration acceptance, `updateMaintenanceModeSchema`, and `prodBootstrapAdminSchema`.
- **Operations & Production Data Hygiene Integration (`tests/integration/deployment-uat-phase20.spec.ts`):** Verifies `GET /api/v1/health/maintenance`, `GET /api/v1/health/prometheus` bearer token check, `GET /api/v1/admin/operations/status` RBAC & honest `productionReady: false` release gate calculation, live `PATCH /api/v1/admin/operations/maintenance` `503 SYSTEM_MAINTENANCE_ACTIVE` enforcement & recovery with immutable audit events, `POST /api/v1/admin/operations/monitor-check`, and `scripts/prod-import.mjs` dry-run validation + `PROD_IMPORT_REJECT_DEMO` / `PROD_IMPORT_MANAGER_CYCLE` / `PROD_IMPORT_DIRTY_DB` rejections + transactional import execution.
- **Playwright `/admin/operations` E2E Check (`tests/playwright/phase19.pw.ts`):** Verifies authenticated administrator rendering of `/admin/operations` and Maintenance Banner across desktop and mobile viewports.

---

## 6. Phase 13 Vehicle Management (`M09`) Tests

- **Unit & Validation Tests:**
  - `apps/api/src/modules/vehicles/vehicle-schedule.util.spec.ts` (`3/3` passed — `Asia/Vientiane` half-open `[departureAtUtc, returnAtUtc)` overlap checks, non-negative/monotonic odometer validation, reminder day/km threshold computation, utilization rate calculation).
  - `packages/validation/src/phase13-validation.spec.ts` (`2/2` passed — vehicle/driver/booking/dispatch/return/fuel/maintenance/export Zod DTO schemas rejecting negative mileage, invalid dates, and inverted windows).
- **Integration Suite (`tests/integration/vehicles.spec.ts` — `3/3` passed):** Verifies `401`/`OWN`-scoped RBAC isolation, masked driver license numbers (`***`), negative/backward odometer rejection (`422`), capacity limits (`422 VEHICLE_CAPACITY_EXCEEDED`), atomic concurrent vehicle & driver reservation locks (`Promise.all` -> `[201, 409]` `VEHICLE_BOOKING_CONFLICT` / `DRIVER_BOOKING_CONFLICT`), adjacent half-open slots, real `DEPT_HEAD` -> `VEHICLE_OFFICER` `M07` workflow approvals, cancellation slot release, dispatch/return trip mileage + fuel refill + maintenance lifecycle, deduplicated expiry reminder sweeps, `gpsCollectionDisabled: true` non-collection guarantees, `.xlsx`/`.pdf` exports, and live reconciliation across `M01`, `M13` (`RPT-VEHICLE-USAGE`), `M12` ESS (`/ess/dashboard`), and Global Search.
- **Cross-Module Integration Updates:** `tests/integration/ess.spec.ts`, `tests/integration/master-dashboard.spec.ts`, and `tests/integration/reports.spec.ts` updated to assert live `M09` (`ACTIVE`) readiness and `available-vehicles` / `RPT-VEHICLE-USAGE` metrics.
- **Playwright Vehicle E2E (`tests/playwright/vehicles.pw.ts`):** Verified across both `google-chrome` and `microsoft-edge` (`4/4` Playwright tests across `phase19.pw.ts` + `vehicles.pw.ts`) covering `/vehicles` (Lao typography, KPI cards, calendar/7-day availability/fleet/trips/maintenance tabs, booking request dialog, `/vehicles/[id]` detail page, desktop `1440x900` & tablet `768x1024`) and mobile `/ess/vehicles` (`375x812`) with zero console/page errors or 5xx responses.

---

## 9. SmartOffice-LHSE Phase B Testing (`M04`, `M03 OT`, `M02 KPI`, `M07`)

- **Unit & Validation Tests (`pnpm test:unit` — `37` files / `107` tests passed):**
  - `apps/api/src/modules/leave/leave-calculator.spec.ts` (`9/9` passed — weekends/holidays exclusion, single-day/multi-day `AM`/`PM`/`FULL` calculation, invalid ranges, overlap detection, `expiredDays` subtraction).
  - `apps/api/src/modules/attendance/attendance-calculator.spec.ts` (`8/8` passed — includes partial-day `AM`/`PM` leave cutoff protection and afternoon/morning punch evaluation).
  - `apps/api/src/modules/attendance/overtime.spec.ts` (`2/2` passed — `HH:mm` window parsing, adjacent non-overlap vs overlap conflict intervals, Zod validation).
  - `apps/api/src/modules/hr/kpi-scoring.spec.ts` (`4/4` passed — weighted self/manager KPI calculations, rating bands, <=100% weight guards).
  - `apps/api/src/modules/leave/phase-b-validation.spec.ts` (`4/4` passed — Leave/Overtime/Entitlement/HolidayCalendar/KPI schema checks).
- **Integration Suite (`pnpm test:integration` — `18` files / `64` tests passed in `170.51s`):**
  - `tests/integration/phase-b-leave-hr-kpi.spec.ts` (`4/4` passed): verifies M04 Leave creation/submission/overlap/half-day `AM`/`PM`, `pg_advisory_xact_lock` concurrency (`Promise.all` preventing overspend), inactive placeholder policy approval (`POST /leave/policies/:id/approve`), `Holiday` exclusion, `LeaveEntitlement` + `expire-sweep` (`EXPIRE`), `RETURN` + resubmit, duplicate approval rejection (`422`), post-approval `CANCELLATION_PENDING` + M07 refund + duplicate cancellation (`422`), `PARALLEL_ALL` multi-branch M07 approval step execution, live M03 full & partial-day `AM` Attendance integration, Overtime lifecycle (shift overlap `422`, OT overlap `409`, self/cross-dept blocks `403`, 2-stage M07 approval, `verify-actual` punch derivation, `hourlyMultiplier: null` payroll interface, `.xlsx`/`.pdf` exports), M02 KPI workflow + `advisoryNotice` + history own-scope isolation, and M13 report previews (`RPT-LEAVE-BALANCE`, `RPT-LEAVE-PENDING`, `RPT-OVERTIME-SUMMARY`).
  - `tests/integration/reports.spec.ts` (`4/4` passed): updated to verify all `16` seeded report templates cleanly.
- **Playwright Cross-Browser & Responsive Suite (`pnpm test:e2e:playwright` — `6/6` passed across `google-chrome` & `microsoft-edge`):**
  - `tests/playwright/phase-b-leave-hr-kpi.pw.ts` validates `/leave` (all 6 tabs, `CAL-LA-2026`, `New Request` modal), `/overtime` (policy banner, KPIs, charts), `/hr/kpi` (Cycles, Department KPIs, Performance History), `/ess/leave` (`768x1024`), and `/ess/leave/requests` & `/overtime` (`390x844`) with zero console errors, zero `>= 400` post-login HTTP responses, and `0px` horizontal overflow, capturing responsive PNG artifacts into `docs/phases/assets/phase-b/`.
- **Clean Isolated Database Migration Validation (`moffice_phaseb_verify`):**
  - Applied all `16` migrations from empty DB (`20261209014308_phase_b_leave_hr_kpi` + `20261209031239_phase_b_completion`), verified `prisma migrate status`, executed `pnpm --filter @moffice/database seed` twice idempotently (`5` departments, `12` roles, `100` permissions), and dropped temporary database cleanly.

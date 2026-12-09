# docs/SRS.md — Software Requirements Specification (M-Office / LHSE)

**System Name:** M-Office Enterprise Digital Office System  
**Organization:** Lao State Enterprise Holding (LHSE)  
**Document Version:** 1.0 (Phase 01 Baseline)  
**Timezone:** `Asia/Vientiane` (`UTC+7`)  
**Languages:** Lao (`lo`, default) & English (`en`, secondary)  

---

## 1. Executive Context & Scope

M-Office digitizes internal human resources, biometric attendance, leave approvals, paperless document routing, task tracking, executive approvals, asset/vehicle/meeting administration, staff self-service, analytics, and security governance for **Lao State Enterprise Holding (LHSE)**.

- **Initial Organization Size:** 103 employees (scalable without architectural changes).
- **Department Model:** 5 configurable departments initially (`DEPT_01`–`DEPT_05` placeholders; dynamically editable and expandable via `M15` System Administration).
- **Devices & Platforms:** Modern desktop, tablet, and mobile browsers (Chromium, Firefox, Safari, Edge).
- **Design & Language Policy:** Lao (`lo`) default with runtime toggle to English (`en`), `Noto Sans Lao` typography, light/dark modes, zero hardcoded UI strings.
- **Policy Neutrality Note:** Specific LHSE department names, official work schedules, leave quotas, approval signatory authorities, and ZKTeco device IPs are intentionally NOT fabricated in this SRS. All policy parameters are represented as configurable database rules and tracked in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

---

## 2. User Personas & Stakeholder Groups

| Persona | Primary Modules Used | Typical Scope |
| --- | --- | --- |
| **Executive Leadership** | `M01`, `M05`, `M07`, `M10`, `M11`, `M13` | `GLOBAL` (all 5 departments) |
| **Department Head** | `M01`–`M11`, `M13` | `DEPARTMENT` (assigned department) |
| **Unit / Team Lead** | `M03`, `M04`, `M06`, `M07`, `M12` | `TEAM_DIRECT` |
| **HR & Attendance Officer** | `M02`, `M03`, `M04`, `M11`, `M13` | `GLOBAL` (HR/Attendance/Leave) |
| **Document & Archive Controller** | `M05`, `M07`, `M11`, `M13` | `GLOBAL` / `DEPARTMENT` registry |
| **Fleet, Asset & Facility Coordinator** | `M08`, `M09`, `M10`, `M13` | `GLOBAL` (assets/vehicles/rooms) |
| **Security & Compliance Auditor** | `M14`, `M13` | `GLOBAL` read-only audit & security logs |
| **System Administrator** | `M15`, `M14`, `M03` (device technical config) | `GLOBAL` technical administration |
| **Standard Employee** | `M12` (ESS), `M03`–`M06`, `M09`–`M11` | `OWN` |

---

## 3. Functional Requirements (15 Modules)

Every module below must satisfy both its domain functional requirements and the **10 Mandatory Module Dashboard Requirements** defined in [PROJECT_RULES.md](../PROJECT_RULES.md) and detailed in [DASHBOARDS.md](DASHBOARDS.md).

### M01 — Master Dashboard (`ໜ້າຫຼັກຜູ້ບໍລິຫານ`)
- **FR-M01-01:** Aggregate live enterprise KPIs across HR (`M02`), Attendance (`M03`), Leave (`M04`), Documents (`M05`), Tasks (`M06`), Approvals (`M07`), Assets (`M08`), Vehicles (`M09`), and Meetings (`M10`) on the server side according to the caller's RBAC and department scope.
- **FR-M01-02:** Display executive overview widgets aligned to the M-Office design system: personalized greeting banner, live attendance completion ring, KPI sparklines, configurable time-window trends (`14d`, `30d`, `90d`), status distribution donut, check-in time distribution, and 5-department comparison scorecards.
- **FR-M01-03:** Provide drill-down navigation from every KPI card and chart series directly into the owning module's filtered table view.
- **FR-M01-04:** Refresh live KPIs automatically via SSE/WebSocket events and display a localized `Asia/Vientiane` last-updated timestamp.
- **FR-M01-05:** Export scope-filtered executive summary packs (`.xlsx` / `.pdf`).

### M02 — Human Resources (`ຄຸ້ມຄອງບຸກຄະລາກອນ`)
- **FR-M02-01:** Maintain employee master profiles (employee code, bilingual Lao/English full name, gender/DOB/national ID masked where restricted, contact info, job position, grade, department assignment across `DEPT_01`–`DEPT_05`, reporting manager, employment status, hire/contract dates).
- **FR-M02-02:** Support employee onboarding, transfers across departments, promotions, contract renewals, and offboarding with immutable `employee_status_history` audit records.
- **FR-M02-03:** Support authenticated HR bulk import (`.csv`/`.xlsx` template) for onboarding LHSE's 103 employees without fabricating real records.
- **FR-M02-04:** Store private HR employee attachments (contracts, certificates, ID scans) in private S3 storage with RBAC-scoped signed downloads.
- **FR-M02-05:** Provide interactive HR dashboard (headcount, department breakdown, contract expiry alerts, status distribution) and searchable/sortable/paginated employee directory.

### M03 — Attendance Management (`ການເຂົ້າ-ອອກວຽກ ແລະ ມາຊ້າ`)
- **FR-M03-01:** Ingest raw biometric punch events from ZKTeco K50 terminals (including `LHSE-FSCAN.008` and future devices) via secure adapter/push-pull queues without exposing device credentials.
- **FR-M03-02:** Map device biometric enrollment IDs (`biometric_pin`) to M-Office employees via `device_user_mappings` and reconcile raw punches into daily attendance records (`ON_TIME`, `LATE`, `EARLY_LEAVE`, `ABSENT`, `ON_LEAVE`, `FIELD_WORK`, `HOLIDAY`).
- **FR-M03-03:** Apply configurable `shift_policies` (`work_start_time`, `work_end_time`, `grace_minutes`, `break_window`, `overtime_threshold` — all `[Configurable Placeholder — See OQ-ATT-01..04]`) strictly in `Asia/Vientiane`.
- **FR-M03-04:** Support authorized manual attendance corrections/field-work check-ins routed through `M07` Digital Approval Center with mandatory reason and audit trail.
- **FR-M03-05:** Monitor device health (`ONLINE`/`OFFLINE`/`SYNC_ERROR`, last heartbeat, queue depth) and broadcast real-time punch updates over SSE.

### M04 — Leave Management (`ການລາພັກ ແລະ ມອບສິດແທນ`)
- **FR-M04-01:** Configure leave types and entitlement/accrual/carryover policies in `leave_types` and `leave_policies` (`[Configurable Placeholder — See OQ-LV-01..04]`) plus official Lao/LHSE holiday calendars (`holiday_calendars`).
- **FR-M04-02:** Compute real-time leave balances (allocated, accrued, pending, used, remaining) and prevent conflicting or over-balance submissions unless the policy explicitly permits unpaid/override flow.
- **FR-M04-03:** Submit leave requests with date/half-day/hour granularity, optional medical/supporting attachment in private S3, and optional acting-delegate employee selection.
- **FR-M04-04:** Route leave requests through `M07` Digital Approval Center and atomically update `leave_balances` and `attendance_daily_records` (`ON_LEAVE`) inside a database transaction upon final approval.
- **FR-M04-05:** Provide leave calendar overlap visibility per department and an interactive Leave Dashboard with Excel/PDF exports.

### M05 — Document Management (`ຄຸ້ມຄອງເອກະສານ`)
- **FR-M05-01:** Manage paperless inbound (`INBOUND`), outbound (`OUTBOUND`), internal memo (`INTERNAL`), and circular/policy (`POLICY`) documents with configurable registry numbering templates (`[Configurable Placeholder — See OQ-DOC-01]`).
- **FR-M05-02:** Enforce document confidentiality levels (`PUBLIC`, `INTERNAL`, `DEPARTMENT_RESTRICTED`, `CONFIDENTIAL`, `SECRET`) and restrict search, metadata, and S3 attachments accordingly.
- **FR-M05-03:** Support document versioning (`document_versions`), SHA-256 integrity checksums, MIME/size validation, and short-lived signed downloads.
- **FR-M05-04:** Route documents across departments/executives (`document_routings`) with action directives (for info, for review, for action, for signature/approval via `M07`) and SLA due dates.
- **FR-M05-05:** Manage physical/digital archive classification, retention periods (`[See OQ-DOC-03]`), and full-text metadata search.

### M06 — Task and Project Management (`ມອບໝາຍວຽກ ແລະ ໂຄງການ`)
- **FR-M06-01:** Create projects and standalone or document-linked tasks (`document_id` optional link to `M05`) assigned to individuals or departments (`DEPT_01`–`DEPT_05`).
- **FR-M06-02:** Support task lifecycle states (`TODO`, `IN_PROGRESS`, `IN_REVIEW`, `BLOCKED`, `DONE`, `CANCELLED`), priorities (`LOW`, `MEDIUM`, `HIGH`, `URGENT`), start/due timestamps (`Asia/Vientiane`), and percentage completion.
- **FR-M06-03:** Track task dependencies, collaborative comments, status audit history, and private S3 deliverable attachments.
- **FR-M06-04:** Trigger deadline reminder and overdue escalation notifications via BullMQ + `M11`.
- **FR-M06-05:** Provide interactive Task Dashboard (overdue vs on-track, workload by department, SLA completion rate) plus Kanban/table toggle.

### M07 — Digital Approval Center (`ສູນອະນຸມັດດິຈິຕອນ`)
- **FR-M07-01:** Provide a unified, configurable approval engine shared by `M03` (attendance adjustments), `M04` (leave), `M05` (documents), `M08` (asset requests/disposals), `M09` (vehicle requests), and `M10` (restricted room bookings).
- **FR-M07-02:** Support multi-step sequential and parallel approval chains (`approval_workflows`, `approval_workflow_steps`) configured via `M15`/`M07` (`[Configurable Placeholder — See OQ-APR-01..03]`).
- **FR-M07-03:** Support temporary acting delegation (`approval_delegations`) with bounded start/end dates and full audit attribution ("Acted on behalf of X").
- **FR-M07-04:** Record cryptographic integrity hashes/timestamps on approval actions (`APPROVE`, `REJECT`, `RETURN_FOR_REVISION`, `FORWARD`) inside ACID transactions.
- **FR-M07-05:** Provide an executive & manager unified Approval Inbox + SLA turnaround dashboard.

### M08 — Asset Management (`ຄຸ້ມຄອງຊັບສິນ ແລະ ອຸປະກອນ`)
- **FR-M08-01:** Maintain asset catalog (`asset_categories`, `assets`) with asset tag/QR code, serial number, category (IT, office equipment, furniture, etc.), acquisition cost/date, warranty expiry, condition, and assigned department (`DEPT_01`–`DEPT_05`).
- **FR-M08-02:** Track employee/department custody handover (`asset_assignments`) with return checklists and digital acknowledgement.
- **FR-M08-03:** Track preventive/corrective maintenance logs (`asset_maintenance_logs`) and formal asset retirement/disposal approvals (`M07`).
- **FR-M08-04:** Provide interactive Asset Dashboard (utilization, warranty expiring, maintenance spend, status by department).

### M09 — Vehicle Management (`ຄຸ້ມຄອງພາຫະນະ ແລະ ການຂໍລົດ`)
- **FR-M09-01:** Maintain LHSE fleet registry (`vehicles`: plate number, make/model, seating, fuel type, registration/insurance expiry, status) and driver roster (`drivers`).
- **FR-M09-02:** Allow employees/departments to submit vehicle & driver dispatch requests (`vehicle_requests`: destination, purpose, passenger count, departure/return window) routed through configurable `M07` approval.
- **FR-M09-03:** Prevent overlapping vehicle/driver double-booking via transactional time-window conflict validation.
- **FR-M09-04:** Record odometer start/end (`vehicle_trip_logs`), fuel/toll receipts (`vehicle_fuel_logs`), and vehicle servicing (`vehicle_maintenance_logs`).
- **FR-M09-05:** Provide interactive Vehicle & Fleet Dashboard (fleet availability, trips per department, fuel/maintenance cost trends).

### M10 — Meeting and Room Booking (`ການປະຊຸມ ແລະ ຈອງຫ້ອງປະຊຸມ`)
- **FR-M10-01:** Maintain conference/meeting room inventory (`meeting_rooms`: capacity, floor/location, AV equipment, approval-required flag).
- **FR-M10-02:** Support conflict-free room reservations (`room_bookings`) with optional recurring schedules and automatic `M07` approval if marked restricted.
- **FR-M10-03:** Manage meeting agendas, participant invitations/RSVP (`meeting_attendees`), attendance tracking, and meeting minutes (`meeting_minutes`) with optional task generation into `M06`.
- **FR-M10-04:** Provide interactive Meeting & Room Dashboard (room utilization rate, booking conflicts avoided, action-item follow-through).

### M11 — Announcements and Notifications (`ແຈ້ງການ ແລະ ການແຈ້ງເຕືອນ`)
- **FR-M11-01:** Publish official organization-wide or department-targeted (`DEPT_01`–`DEPT_05`) announcements (`announcements`, `announcement_targets`) with pinned priority, effective/expiry window, and private S3 attachments.
- **FR-M11-02:** Track read acknowledgements (`announcement_reads`) per employee for compliance communications.
- **FR-M11-03:** Deliver real-time in-app notifications (`notifications`) over SSE/WebSocket (plus queued email/push adapters if enabled later) with user preference controls (`notification_preferences`).
- **FR-M11-04:** Provide interactive Announcements & Notifications Dashboard (read acknowledgement rate by department, delivery latency/status).

### M12 — Employee Self-Service (`ບໍລິການຕົນເອງຂອງພະນັກງານ`)
- **FR-M12-01:** Provide every logged-in employee a personal unified portal (`OWN` scope) aggregating their attendance logs, leave balances, payslip/HR profile summary (read-only + profile update request), assigned tasks, pending approvals (if supervisor), booked rooms/vehicles, and unread announcements.
- **FR-M12-02:** Allow employees to initiate leave requests (`M04`), attendance correction requests (`M03`), vehicle requests (`M09`), room bookings (`M10`), and profile change requests (`ess_profile_change_requests` reviewed by HR `M02`).
- **FR-M12-03:** Provide personal interactive ESS dashboard complying with all 10 mandatory dashboard features scoped strictly to `OWN` data.

### M13 — Reports and Analytics (`ລາຍງານ ແລະ ສະຖິຕິ`)
- **FR-M13-01:** Provide a centralized cross-module reporting workspace (`report_templates`, `report_schedules`, `report_export_jobs`) honoring caller RBAC and department scope (`GLOBAL` vs `DEPARTMENT` vs `OWN`).
- **FR-M13-02:** Support scheduled recurring report generation via BullMQ (daily/weekly/monthly in `Asia/Vientiane`) stored securely in private S3 (`export_logs` audited).
- **FR-M13-03:** Support interactive drill-down analytics and permission-aware `.xlsx` and `.pdf` generation with bilingual Lao/English templates and `Noto Sans Lao` font embedding in PDFs.

### M14 — Security and Audit (`ຄວາມປອດໄພ ແລະ ບັນທຶກການກວດສອບ`)
- **FR-M14-01:** Manage active user sessions (`user_sessions`), refresh token families, forced session revocation, failed-login lockouts, and password/MFA policy enforcement.
- **FR-M14-02:** Capture immutable append-only `audit_logs` (actor, role, IP, user agent, correlation ID, module, action, target entity, redacted before/after diff, timestamp) and `security_events` (failed logins, RBAC denials, anomaly spikes) and `export_logs`.
- **FR-M14-03:** Provide interactive Security & Audit Dashboard (auth failure trends, active sessions, high-risk actions, permission-denied alerts, export audit trail).

### M15 — System Administration (`ຕັ້ງຄ່າລະບົບ ແລະ ອົງກອນ`)
- **FR-M15-01:** Configure organization profile (`organization_settings`: LHSE bilingual names, logo, timezone `Asia/Vientiane`, fiscal/work year settings).
- **FR-M15-02:** Create, rename, reorder, assign heads, and activate/deactivate departments (`departments`), starting with the 5 configurable placeholders `DEPT_01`–`DEPT_05`.
- **FR-M15-03:** Manage custom roles, permission assignments (`roles`, `permissions`, `role_permissions`, `user_roles`), and user account provisioning linked to `M02` employees.
- **FR-M15-04:** Manage system configuration parameters (`system_configs`), bilingual dictionary overrides (`i18n_overrides`), holiday calendars, and scheduled job health summaries.
- **FR-M15-05:** Provide interactive System Administration Dashboard (active users/roles, department readiness, storage/queue/DB health, config change audit).

---

## 4. Non-Functional Requirements (NFR)

| Category | ID | Requirement |
| --- | --- | --- |
| **Performance** | `NFR-PERF-01` | Standard REST CRUD endpoints `p95 < 250ms` at 103 active employees (50 concurrent users). |
| **Performance** | `NFR-PERF-02` | Server-side dashboard aggregation APIs `p95 < 500ms` (with indexed SQL + short TTL Redis cache invalidated by domain events). |
| **Performance** | `NFR-PERF-03` | Large `.xlsx`/`.pdf` exports run cleanly or asynchronously via BullMQ with progress feedback without blocking the event loop. |
| **Scalability** | `NFR-SCAL-01` | Modular monolith cleanly supports horizontal web/API scaling behind Nginx and supports growth beyond 103 employees / 5 departments without schema redesign. |
| **Availability** | `NFR-AVAIL-01` | Target `99.5%` business-hours uptime (`Asia/Vientiane`), graceful shutdown, zero-data-loss DB transactions, idempotent ZKTeco retry queues. |
| **Security** | `NFR-SEC-01` | Argon2id password hashing, JWT (`15m` max) + rotating `HttpOnly` refresh cookies, TLS via Nginx, RBAC + row-level scope on 100% of endpoints, private S3 signed URLs (`<= 300s` TTL). |
| **Localization** | `NFR-I18N-01` | Default language Lao (`lo`), secondary English (`en`), `Noto Sans Lao` bundled/loaded reliably, zero hardcoded UI copy, proper Lao line wrapping and PDF Unicode glyph rendering. |
| **Responsiveness** | `NFR-RESP-01` | Zero horizontal page overflow on Desktop (`1440px`, `1280px`), Tablet (`768px`), and Mobile (`375px`); touch-friendly `>=40px` controls; accessible keyboard navigation & WCAG AA contrast in Light & Dark modes. |
| **Auditability** | `NFR-AUD-01` | Append-only audit logs for all auth, RBAC, approval, document, HR, device, and export operations; correlation ID propagation across Web -> API -> BullMQ -> DB. |
| **Compatibility** | `NFR-COMP-01` | Latest 2 versions of Chrome, Edge, Firefox, and Safari (Desktop & Mobile). |

---

## 5. Application Sitemap & Route Map

### 5.1 Frontend Web Sitemap (Next.js App Router)

All authenticated routes share the responsive M-Office shell (`#10233F` sidebar, top utility bar with locale toggle `lo`/`en`, Light/Dark theme switch, live notification bell, user menu). Localization uses persisted user/cookie preference or `/[locale]` segment strategy (details finalized in foundation setup).

| Module | Primary Dashboard Route | Sub-Routes | Primary Roles |
| --- | --- | --- | --- |
| **Public / Auth** | `/login` | `/forgot-password`, `/sessions/expired` | Unauthenticated |
| **M01 Master Dashboard** | `/dashboard` | `/dashboard/executive-pack` | `EXECUTIVE`, `DEPT_HEAD`, `SUPER_ADMIN` |
| **M02 Human Resources** | `/hr` | `/hr/employees`, `/hr/employees/[id]`, `/hr/import`, `/hr/org-chart`, `/hr/contracts` | `HR_ADMIN`, `EXECUTIVE`, `DEPT_HEAD` |
| **M03 Attendance** | `/attendance` | `/attendance/daily`, `/attendance/devices`, `/attendance/shifts`, `/attendance/corrections` | `HR_ADMIN`, `DEPT_HEAD`, `UNIT_LEAD`, `SUPER_ADMIN` |
| **M04 Leave** | `/leave` | `/leave/requests`, `/leave/requests/new`, `/leave/balances`, `/leave/calendar`, `/leave/policies` | All (`OWN`+) / `HR_ADMIN` |
| **M05 Documents** | `/documents` | `/documents/inbound`, `/documents/outbound`, `/documents/internal`, `/documents/[id]`, `/documents/archive` | `DOC_CONTROLLER`, `EXECUTIVE`, `DEPT_HEAD`, authorized staff |
| **M06 Tasks & Projects** | `/tasks` | `/tasks/board`, `/tasks/projects`, `/tasks/[id]` | All (`OWN`+) / `DEPT_HEAD` |
| **M07 Approval Center** | `/approvals` | `/approvals/inbox`, `/approvals/history`, `/approvals/workflows`, `/approvals/delegations` | Approvers / `EXECUTIVE` / `DEPT_HEAD` |
| **M08 Assets** | `/assets` | `/assets/inventory`, `/assets/[id]`, `/assets/assignments`, `/assets/maintenance` | `FLEET_ASSET_OFFICER`, `DEPT_HEAD`, `SUPER_ADMIN` |
| **M09 Vehicles** | `/vehicles` | `/vehicles/fleet`, `/vehicles/requests`, `/vehicles/trips`, `/vehicles/maintenance` | `FLEET_ASSET_OFFICER`, all requesters |
| **M10 Meetings & Rooms** | `/meetings` | `/meetings/rooms`, `/meetings/calendar`, `/meetings/[id]`, `/meetings/minutes` | All staff / `FLEET_ASSET_OFFICER` |
| **M11 Announcements** | `/announcements` | `/announcements/[id]`, `/announcements/manage`, `/notifications` | All staff / `HR_ADMIN` / `DOC_CONTROLLER` |
| **M12 Self-Service (ESS)** | `/ess` | `/ess/profile`, `/ess/attendance`, `/ess/leave`, `/ess/requests` | All (`EMPLOYEE`+) |
| **M13 Reports** | `/reports` | `/reports/builder`, `/reports/schedules`, `/reports/exports` | Scope-filtered (`EXECUTIVE`, `DEPT_HEAD`, `HR_ADMIN`, `AUDITOR`) |
| **M14 Security & Audit** | `/security` | `/security/audit-logs`, `/security/sessions`, `/security/events`, `/security/exports` | `AUDITOR`, `SUPER_ADMIN` |
| **M15 System Admin** | `/admin` | `/admin/organization`, `/admin/departments`, `/admin/roles`, `/admin/users`, `/admin/configs`, `/admin/i18n` | `SUPER_ADMIN` |

### 5.2 Backend REST API Namespace
All backend APIs mount under `/api/v1/*` behind Nginx reverse proxy, with Swagger/OpenAPI exposed at `/api/docs` (protected or restricted in production per security policy). See [API.md](API.md) for the complete endpoint inventory.

---

## 6. Development Roadmap & Phase Acceptance Criteria

| Phase | Scope | Key Deliverables | Exit / Acceptance Criteria |
| --- | --- | --- | --- |
| **Phase 01 (Current)** | **Requirements & Architecture** | `PROJECT_RULES.md`, `PROJECT_STATUS.md`, `CHANGELOG.md`, `docs/*` (SRS, Architecture, Dashboards, ZKTeco, Database, API, Security, Testing, Deployment, Open Questions) | All 15 modules specified; boundaries, RBAC, ER diagrams, API contract, KPIs, ZKTeco architecture, threat model, and unresolved questions documented without fabricating business rules or code. |
| **Phase 02** | **Repo, Infra, Shared Kit & Shell Baseline** | Monorepo (`apps/web`, `apps/api`, `packages/shared`), Docker Compose, Nginx, Prisma base migration, health checks, Design System shell (`lo`/`en`, Light/Dark, `Noto Sans Lao`), `<ModuleDashboardShell>` | Clean lint/typecheck/build; Postgres/Redis health API passing; responsive baseline verified in browser across Desktop/Tablet/Mobile. |
| **Phase 03** | **Auth, RBAC, Organization & System Admin (`M14`, `M15`)** | Argon2id auth, JWT + rotating refresh sessions, RBAC & scope guards, 5 configurable departments, Audit log pipeline, `M14` & `M15` interactive dashboards | Auth/RBAC unit & integration tests passing; cross-department isolation verified; `M14`/`M15` dashboards pass 10-point standard & browser checks. |
| **Phase 04** | **Human Resources (`M02`) & Employee Self-Service Core (`M12`)** | Employee profiles, org chart, contracts, `.xlsx`/`.csv` bulk importer, S3 private docs, `M02` & `M12` dashboards | Bulk import validated; zero hardcoded real staff; PII scope isolation tested; `M02` & `M12` exports and responsive UI verified. |
| **Phase 05** | **Attendance (`M03`) & ZKTeco K50 Integration** | `shift_policies`, `biometric_devices`, encrypted config, BullMQ ingestion + idempotent daily calculator, ZKTeco Simulator, live SSE feed, `M03` dashboard | Simulator punch-to-KPI end-to-end verified in `Asia/Vientiane`; duplicate punch idempotency tested; live SSE refresh verified. |
| **Phase 06** | **Leave Management (`M04`) & Digital Approval Center (`M07`)** | Configurable workflows, delegations, leave balances, holiday calendar, transactional approvals linking `M04` -> `M03`, `M04` & `M07` dashboards | Concurrent approval & balance overdraft protection tested; delegation audit trail verified; PDF/Excel exports audited. |
| **Phase 07** | **Document Management (`M05`) & Announcements (`M11`)** | Registry numbering, versioning, S3 signed uploads/downloads, confidentiality ACLs, document routing + `M07` integration, announcements & SSE notifications, `M05` & `M11` dashboards | Confidentiality boundary tests passed; signed URL expiry tested; routing SLA & read-tracking verified. |
| **Phase 08** | **Tasks (`M06`), Assets (`M08`), Vehicles (`M09`), Meetings (`M10`)** | Task boards, asset custody/maintenance, conflict-free vehicle dispatch & logs, room booking & minutes, dashboards for `M06`, `M08`, `M09`, `M10` | Double-booking transaction tests passed; cross-module links (`M05`->`M06`, `M10`->`M06`) verified; all 4 dashboards pass 10-point check. |
| **Phase 09** | **Executive Master Dashboard (`M01`), Reports (`M13`) & Production Hardening** | Unified `M01` Executive Dashboard, `M13` scheduled/custom exports, full E2E suite, RBAC security verification, Nginx/Docker Compose production readiness | All 15 module dashboards verified; full E2E + responsive browser tests green; security & deployment checklists signed off. |

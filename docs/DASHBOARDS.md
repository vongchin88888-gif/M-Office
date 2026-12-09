# docs/DASHBOARDS.md — Dashboard Architecture & 15-Module KPI Specifications

**Compliance:** Every module (`M01`–`M15`) MUST satisfy all **10 Mandatory Module Dashboard Requirements** defined in [PROJECT_RULES.md](../PROJECT_RULES.md).

---

## 1. Shared `<DashboardLayout>` Architecture (Implemented Phase 04)

Every module page uses a standardized server-driven dashboard architecture (`DashboardLayout` in `@moffice/ui` + `apps/web/src/components/dashboard/`):

1. **Server-Side Aggregation Endpoint:** `GET /api/v1/<module>/dashboard?departmentId=&from=&to=&granularity=&crossFilterKey=&crossFilterValue=&search=&sortBy=&sortDir=&page=&pageSize=`
2. **Unified Payload Contract:** Returns `kpis[]`, `charts{}` (pre-bucketed series for Apache ECharts: Line, Bar, Stacked Bar, Area, Donut, Heatmap, Gauge, Calendar Heatmap), `table{ items, total, page, pageSize }`, and `meta{ lastUpdatedUtc, timezone: "Asia/Vientiane", appliedScope }`.
3. **Chart-to-Table Cross-Filtering & URL Persistence:** Clicking any ECharts point (`InteractiveChart`) or `KpiCard` drill-down updates URL query parameters (`useUrlDashboardFilters`), displays a removable filter banner, and re-queries the server-side `DataTable` (`@tanstack/react-table`) and KPIs.
4. **Saved Widget Preferences:** Per-user visibility & compact density customization persisted in `user_widget_preferences` via `GET/PUT /api/v1/preferences/widgets/:moduleCode`.
5. **Permission-Aware Exports (`ExportMenu`):** `POST /api/v1/<module>/export` (`format: "xlsx" | "pdf"`) only appears if the user holds `<module>:export` permission, enforces caller scope and active filters, embeds `Noto Sans Lao` for PDFs, and writes to `export_logs`.
6. **Live Refresh:** Subscribed to SSE channel `/api/v1/sse/events`; matching module events invalidate active queries and update the displayed `lastUpdated` timestamp in `Asia/Vientiane`.

---

## 2. Module-by-Module Dashboard Specifications (`M01`–`M15`)

### M01 — Master Dashboard (`ໜ້າຫຼັກຜູ້ບໍລິຫານ`)

- **Primary Endpoint:** `GET /api/v1/master-dashboard/dashboard`
- **KPI Cards (with drill-down):**
  1. Active Workforce & Attendance Completion % -> drills to `/attendance`
  2. Pending Approvals Across All Workflows -> drills to `/approvals/inbox`
  3. Open / Overdue Action Documents -> drills to `/documents?status=ROUTED`
  4. Overdue Tasks & SLA Compliance % -> drills to `/tasks?filter=overdue`
  5. Fleet & Room Utilization Today -> drills to `/vehicles` / `/meetings`
  6. Active Security / Device Health Alerts -> drills to `/attendance/devices` or `/security`
- **ECharts Visualizations:**
  - Hero Attendance Completion Ring (`% checked in vs active roster`)
  - Dual-axis Stacked Bar + Line (`14d` / `30d` / `90d` attendance status trend: On Time, Late, Leave, Field, Absent)
  - Today's Attendance Status Donut (`ON_TIME`, `LATE`, `ON_LEAVE`, `FIELD_WORK`, `ABSENT`)
  - 5-Department Comparison Horizontal Bar (`DEPT_01`–`DEPT_05` attendance + task completion scorecards)
  - Check-In Time Distribution Bar Chart (bucketed `Asia/Vientiane` arrival intervals)
- **Cross-Filterable Table:** Department & Operational Exception Feed (employee/department, module, status, metric/detail, timestamp, action link).
- **SSE Triggers:** `attendance.*`, `leave.*`, `approval.*`, `document.*`, `task.*`, `vehicle.*`.
- **Exports:** Executive Summary Pack (`.xlsx`, `.pdf`) scoped by `GLOBAL` or `DEPARTMENT`.

### M02 — Human Resources (`ຄຸ້ມຄອງບຸກຄະລາກອນ`) _(Implemented Phase 05)_

- **Primary Endpoint:** `GET /api/v1/hr/dashboard`
- **KPI Cards (with drill-down):** Total Employees, Active Employees -> drills to `status=ACTIVE`, New Employees (30d) -> drills to `newHire30d=true`, Expiring Contracts (30d) -> drills to `expiringContract30d=true`.
- **ECharts Visualizations:** Department Distribution Bar (`DEPT_01`–`DEPT_05`), Employment Status Donut, Age Groups Bar (`<25`, `25-34`, `35-44`, `45-54`, `55+`), Service Years Bar (`<1y`, `1-3y`, `3-5y`, `5-10y`, `10y+`), Department Comparison Stacked Bar (`ACTIVE` vs Other vs Expiring Contracts), New Hires Monthly Trend Area Chart, plus Upcoming Expiring Contracts Alert Panel.
- **Cross-Filterable Table:** Employee Directory (Employee Code, Full Name LO/EN, Department, Position, Manager, Employment Status, Hire Date, Active Contract Expiry) — PII fields (`nationalIdMasked`, `dateOfBirth`, `personalPhone`, addresses, `salaryGradeNote`, emergency contacts, confidential docs) stripped unless `hr:pii:read` or viewing own record.
- **SSE Triggers:** `hr.employee.*`, `hr.contract.*`, `hr.department.*`, `hr.position.*`, `hr.import.*`.
- **Exports:** Scoped Staff Directory Report (`.xlsx`, `.pdf`, PII columns strictly gated by `hr:pii:read`).

### M03 — Attendance Management (`ການເຂົ້າ-ອອກວຽກ`) & Biometric Devices (`/attendance/devices`) _(Implemented Phase 06 & 07)_

- **Primary Endpoints:** `GET /api/v1/attendance/dashboard`, `GET /api/v1/attendance/devices/dashboard`
- **KPI Cards:**
  - Attendance Dashboard: Scheduled Employees, Checked-In Count (`Attendance Rate %`), On-Time & Late Arrivals, Approved Leave Count, Missing Punches (`ABSENT` / `MISSING_PUNCH` drill-down).
  - Device Fleet Dashboard (`/attendance/devices`): Total Terminals, Online / Standby Ready (`ONLINE`/`STANDBY`), Total Imported Logs, Pending Disk Queue & Failed Records, Unmapped Users (Quarantine), Clock Drift Alerts.
- **ECharts Visualizations:** Status Distribution Donut (`byStatus`), Daily Attendance Trend Stacked Bar (`dailyTrend`), Department Comparison Stacked Bar (`byDepartment`), Attendance Calendar Heatmap (`calendarHeatmap`), Device Health Donut (`byHealthStatus`), and Daily Sync Outcome Stacked Bar (`syncTrend`).
- **Cross-Filterable Tables:** Daily Attendance Log (`attendance_daily`), Biometric Device Fleet Table, Employee-to-PIN Mappings, Unknown User Quarantine Table, Sync Job History, Gateway Persistent Queue & Failed Records.
- **SSE Triggers:** `attendance.correction.*`, `attendance.device.synced`, `attendance.daily.reconciled`, `attendance.device.quarantine`, `attendance.device.drift`.
- **Exports:** Daily Attendance Sheet (`POST /api/v1/attendance/export`) & Biometric Device Fleet Report (`POST /api/v1/attendance/devices/export`) -> `.xlsx`, `.pdf`, permission-gated & audited.

### M04 — Leave Management (`ການລາພັກ`)

- **Primary Endpoint:** `GET /api/v1/leave/dashboard`
- **KPI Cards:** Pending Leave Approvals, Staff Currently On Leave Today, Approved Leave Days (period), Average Approval Turnaround Hours.
- **ECharts Visualizations:** Leave Requests by Leave Type Donut, Monthly Leave Utilization Trend Area/Line, Leave Volume by Department (`DEPT_01`–`DEPT_05`) Stacked Bar.
- **Cross-Filterable Table:** Leave Requests Ledger (Request Code, Employee, Department, Leave Type, Start–End Date, Total Days, Delegate, Approval Status).
- **SSE Triggers:** `leave.request.*`, `approval.instance.completed`.
- **Exports:** Leave Summary & Balance Statement (`.xlsx`, `.pdf`).

### M05 — Document Management (`ຄຸ້ມຄອງເອກະສານ`) _(Implemented Phase 10)_

- **Primary Endpoint & UI:** `GET /api/v1/documents/dashboard` (`/documents`)
- **KPI Cards:** Total Documents (`total-documents`), Incoming & Outgoing (`incoming-outgoing`), Pending Review (`pending-review`), Approved / Dispatched (`approved`), Overdue (`overdue`) — with click-to-filter drill-down.
- **ECharts Visualizations:** Monthly Volume by Direction (`volumeByMonth`: `incoming`/`outgoing`/`internalMemo` Stacked Bar), Document Categories (`byCategory` Donut), Department Distribution & Overdue (`byDepartment` Bar), Average Processing Hours by Category (`processingTimeByCategory` Bar).
- **Interactive Controls & Table:** Metadata search, direction/category/confidentiality/status/department/date/overdue filters, URL filter persistence, widget visibility preferences, Document Detail tabs (Versions, Routing & Recipient Acknowledgments, Access Logs, Private Inline PDF Preview), authenticated QR Issue & Verification dialogs, Category/Registry administration, and `.xlsx`/`.pdf` exports.
- **SSE Triggers:** `document.*`, `approval.*`.

### M06 — Task & Project Management (`ມອບໝາຍວຽກ ແລະ ໂຄງການ`) _(Implemented Phase 11)_

- **Primary Endpoint & UI:** `GET /api/v1/tasks/dashboard` (`/tasks`)
- **KPI Cards:** Total Tasks (`total-tasks`), To Do (`todo`), In Progress (`in-progress`), In Review (`in-review`), Completed (`completed`), Overdue (`overdue`), Completion Rate % (`completion-rate`) — all interactive click-to-filter drill-downs.
- **ECharts Visualizations & Widgets:** Department Workload (`departmentWorkload` Stacked Bar across `TODO`/`IN_PROGRESS`/`IN_REVIEW`/`COMPLETED`/`overdue`), 14-day Task Completion Trend (`completionTrend` Line: `created` vs `completed`), Manager-Gated Employee Workload (`employeeWorkload` Bar), plus Project Progress & Upcoming 7-Day Deadlines widgets.
- **Six Views & Controls:** Optimistic drag-and-drop Kanban board (with rollback on error and dependency/cycle checks), List `DataTable`, `Asia/Vientiane` Monthly Calendar, Gantt timeline, My Tasks, Department Tasks; project/team/configurable status/task detail modals (subtasks, dependencies, comments, private attachments, activity timeline), manual automation sweep trigger, and `.xlsx`/`.pdf` exports.
- **SSE Triggers:** `task.*`, `project.*`.

### M07 — Digital Approval Center (`ສູນອະນຸມັດດິຈິຕອນ`) _(Implemented Phase 09)_

- **Primary Endpoint & UI:** `GET /api/v1/approvals/dashboard` (`/approvals`)
- **KPI Cards:** My Pending Approvals (`my-pending`), My Submitted Requests (`my-submitted`), Overdue (`overdue`), Average Processing Hours (`avg-processing-hours`) — with click-to-filter drill-down.
- **ECharts Visualizations:** Approval Volume by Module (`volumeByModule` Stacked Bar across `M03`/`M04`/`M05`/`M08`/`M09`/`M07`), Status Breakdown (`statusBreakdown` Donut), Stage Bottlenecks (`bottlenecks` Bar), Processing SLA Trend (`processingTrend` Line).
- **Interactive Controls, Timeline & Notices:** Six workspace tabs (Inbox, Submitted, Overdue, All Instances, Versioned Workflows Editor, Time-Limited Delegations), interactive `ApprovalTimeline`, attachment ACL downloads, manual escalation sweep (`approvals:workflow:manage`), explicit non-legal workflow attestation banner (`isLegallyBindingESignature: false`), explicit Phase 08 `M04` Leave dependency notice, and `.xlsx`/`.pdf` exports.
- **SSE Triggers:** `approval.*`.

### M08 — Asset Management (`ຄຸ້ມຄອງຊັບສິນ`)

- **Primary Endpoint:** `GET /api/v1/assets/dashboard`
- **KPI Cards:** Total Tracked Assets, Assigned vs Available %, Under Maintenance, Warranty Expiring in 60 Days, Total Book Value (if permitted).
- **ECharts Visualizations:** Assets by Category Donut, Asset Distribution by Department (`DEPT_01`–`DEPT_05`) Bar, Asset Condition & Maintenance Cost Trend Bar/Line.
- **Cross-Filterable Table:** Asset Registry (Asset Tag, Name, Category, Serial No., Custodian, Department, Condition, Status, Warranty End).
- **SSE Triggers:** `asset.*`.
- **Exports:** Asset Inventory & Custody Register (`.xlsx`, `.pdf`).

### M09 — Vehicle Management (`ຄຸ້ມຄອງພາຫະນະ ແລະ ການຂໍລົດ`) _(Phase 13 Live)_

- **Primary Endpoint & UI:** `GET /api/v1/vehicles/dashboard`, `GET /api/v1/vehicles/availability`, `/vehicles`, `/vehicles/[id]` (plus `/ess/vehicles` personal self-service view)
- **KPI Cards:** Total Vehicles, Available Vehicles, Vehicles In Use, Under Maintenance, Pending Bookings, Vehicle Utilization %, Monthly Fuel Consumption (L), Maintenance Expenses (LAK), Upcoming Maintenance & Expiry Alerts.
- **ECharts Visualizations:** Utilization Rate by Vehicle (`utilizationByVehicle` Bar, cross-filtering `vehicleId`), Monthly Fuel Consumption Trend (`monthlyFuelTrend` Line), Maintenance Expenses by Vehicle (`maintenanceExpensesByVehicle` Bar), Bookings by Status (`byBookingStatus` Donut, cross-filtering `status`).
- **Workspace, Calendar, Detail & Privacy:** Interactive `Asia/Vientiane` Monthly Calendar + 7-Day Fleet Availability Timeline, Booking & `M07` Approval `DataTable` with Assign/Dispatch/Return/Cancel workflows, Fleet & PII-Masked Drivers Registry, Trip/Fuel Ledger, Maintenance & Expiry Alerts (`POST /vehicles/reminders/sweep`), full Vehicle Detail & Usage History (`/vehicles/[id]`), and explicit `privacyNotice` (`gpsCollectionDisabled: true` — no employee GPS collection by default).
- **SSE Triggers:** `vehicles.*`.
- **Exports:** Fleet Bookings, Trips & Fuel Usage (`.xlsx`, `.pdf` — embedded `NotoSansLao` fonts).

### M10 — Meeting & Room Booking (`ການປະຊຸມ ແລະ ຈອງຫ້ອງ`) _(Phase 14 Live)_

- **Primary Endpoint:** `GET /api/v1/meetings/dashboard` (`Asia/Vientiane` schedule & metrics) + `GET /api/v1/meetings/availability` + `/meetings` & `/meetings/[id]`
- **KPI Cards:** Today's Meetings, Upcoming Meetings, Available Rooms Now, Room Utilization Rate %, Pending Action Items (`M06` link).
- **ECharts Visualizations:** Meetings by Department Bar (cross-filtering `departmentId`), Weekly / Monthly Meeting Trends Line (`meetings` & `hoursBooked`), Utilization Rate by Room Horizontal Bar (cross-filtering `roomId`).
- **Workspace & Detail Views:** Interactive `Asia/Vientiane` Month Calendar + Room Availability Grid, My Meetings with 1-click RSVP (`ACCEPTED`/`TENTATIVE`/`DECLINED`), Sortable Bookings Register `DataTable`, Meeting Rooms & Equipment Inventory, Meeting Detail & Minutes Page (bilingual Minutes Draft/Publish, private `M10` attachments, attendance check-in, recurrence exception editing/cancellation, and automatic `M06` linked task action items).
- **SSE Triggers:** `meeting.*`.
- **Exports:** Room Utilization & Meetings Log (`.xlsx`, `.pdf`).

### M11 — Announcements & Notifications (`ແຈ້ງການ ແລະ ການແຈ້ງເຕືອນ`)

- **Primary Endpoint:** `GET /api/v1/announcements/dashboard`
- **KPI Cards:** Active Announcements, Average Read Acknowledgement Rate %, Unread Mandatory Notices, Notification Delivery Rate %.
- **ECharts Visualizations:** Acknowledgement Rate by Department (`DEPT_01`–`DEPT_05`) Bar, Notification Channel/Category Breakdown Donut, Publish & Read Engagement Trend Line.
- **Cross-Filterable Table:** Announcements & Compliance Ledger (Code, Title, Target Scope, Priority, Published At, Expiry, Read Count / Target Count, Status).
- **SSE Triggers:** `announcement.*`, `notification.*`.
- **Exports:** Announcement Read-Receipt Compliance Report (`.xlsx`, `.pdf`).

### M12 — Employee Self-Service (`ບໍລິການຕົນເອງຂອງພະນັກງານ`)

- **Primary Endpoint:** `GET /api/v1/ess/dashboard` _(Phase 16 Live — Strictly `OWN` scope + Anti-IDOR guards)_
- **KPI Cards:** Present Days (Month), Late Days (Month), Attendance Rate %, My Pending Requests, Open Tasks (`M06`), Upcoming Meetings (`M10`), Unread Notifications (`M11`). Integrates live personal bookings from `M09` (`vehiclesIntegration.activeBookings`, quick request creation & cancel on `/ess/vehicles`) alongside honest dependency readiness descriptors (`moduleImplemented: false`, `AWAITING_DOMAIN_PHASE`) for `M04` Leave Balance, `M08` Assigned Assets, and `M11` Announcements board.
- **ECharts Visualizations:** Monthly Daily Worked Hours Bar & Monthly Attendance Status Breakdown Donut (plus interactive ESS workspace tabs across `/ess/*`).
- **Cross-Filterable Table:** Personal ESS Activity Ledger (`dateLocal`, `sourceModule`, `referenceCode`, `title`, `status`) with chart cross-filtering, URL filter persistence, and module filter.
- **SSE Triggers:** Filtered to `userId` / `employeeId` events (`attendance.*`, `task.*`, `approval.*`, `notification.*`, `ess.profile_request.*`).
- **Exports:** My Personal Employee Self-Service Statement (`.xlsx`, `.pdf`, `OWN`-scoped).

### M13 — Reports & Analytics (`ລາຍງານ ແລະ ສະຖິຕິ`)

- **Primary Endpoint:** `GET /api/v1/reports/dashboard`
- **KPI Cards:** Available Templates (for caller's role), Scheduled Reports Active, Completed Exports (period), Failed/Pending Export Jobs.
- **ECharts Visualizations:** Exports by Module Bar, Export Format Split Donut (`XLSX` vs `PDF`), Daily Export Volume & Processing Time Trend Line.
- **Cross-Filterable Table:** Report Templates & Export Job History (Job ID, Template Name, Module, Requested By, Format, Status, Row Count, Created At, Download Action).
- **SSE Triggers:** `report.export.completed`.
- **Exports:** Consolidated Multi-Module Scheduled Packs (`.xlsx`, `.pdf`).

### M14 — Security & Audit (`ຄວາມປອດໄພ ແລະ ບັນທຶກການກວດສອບ`)

- **Primary Endpoint:** `GET /api/v1/security/dashboard`
- **KPI Cards:** Active User Sessions, Failed Logins (24h), RBAC Access Denials (24h), High-Severity Security Events, Sensitive Data Exports (period).
- **ECharts Visualizations:** Auth Success vs Failure Trend Line, Security Events by Severity Donut, Audit Volume by Module (`M01`–`M15`) Bar.
- **Cross-Filterable Table:** Immutable Audit & Security Log (Timestamp `Asia/Vientiane`, Actor, Role, IP, Module, Action, Entity ID, Outcome, Correlation ID).
- **SSE Triggers:** `security.*`.
- **Exports:** Compliance Audit Trail & Export Ledger (`.xlsx`, `.pdf` — restricted to `AUDITOR` / `SUPER_ADMIN`).

### M15 — System Administration (`ຕັ້ງຄ່າລະບົບ ແລະ ອົງກອນ`)

- **Primary Endpoint:** `GET /api/v1/admin/dashboard`
- **KPI Cards:** Active User Accounts (`X / 103+`), Configured Departments (`5+`), Active Roles, BullMQ Queue Health / Failed Jobs, Database & S3 Storage Status.
- **ECharts Visualizations:** Users & Role Coverage by Department (`DEPT_01`–`DEPT_05`) Bar, Background Job Throughput (`Completed` vs `Failed`) Line, Storage Utilization by Module Donut.
- **Cross-Filterable Table:** System Configuration, Role & Job Health Log (Component/Config Key, Module, Updated By, Environment Scope, Last Sync/Check, Status).
- **SSE Triggers:** `admin.*`, `system.health.*`.
- **Exports:** RBAC Matrix & System Configuration Snapshot (`.xlsx`, `.pdf`).

---

## 3. Phase 17 Implementation Notes — `M01` Enterprise Master Dashboard (`/dashboard`)

- **Live Endpoints:** `GET /api/v1/master-dashboard/dashboard` and `POST /api/v1/master-dashboard/export` (guarded by `@RequireAnyPermissions`, enforced across 5 capability-resolved variants: `EXECUTIVE`, `DEPT_HEAD`, `HR`, `IT_HEALTH`, `PERSONAL`).
- **KPI & Formula Alignment:** Delivers all 16 documented KPI cards with prior-period comparison deltas (`TODAY`, `THIS_WEEK`, `THIS_MONTH`, `THIS_QUARTER`, `THIS_YEAR`, `CUSTOM`), drill-down routes, cross-filter bindings, and zero-denominator-safe formulas (`attendance-rate = (PRESENT + LATE + BUSINESS_TRIP) / max(0, SCHEDULED - NOT_YET_DUE) * 100`, `task-completion-rate = FILTERED_COMPLETED / FILTERED_TOTAL * 100`, resolving to `0` on empty denominators without `NaN` or `Infinity`).
- **Interactive Charts & Cross-Filter Table:** Renders 10 interactive ECharts views (`attendanceTrend`, `attendanceDistribution`, `departmentAttendanceComparison`, `leaveDistribution`, `taskProgress`, `documentProcessingTrend`, `approvalProcessingTime`, `assetDistribution`, `vehicleUtilization`, `meetingRoomUtilization`) connected to the searchable/sortable cross-module operational feed `DataTable` and `user_widget_preferences` (`M01`).
- **Honest Dependency State:** Unimplemented modules (`M04` pending `OQ-LV-01..04`, `M08` pending `OQ-AST-01`) return explicit `AWAITING_DOMAIN_PHASE` descriptors (`value: null`) alongside live `M09` fleet metrics (`available-vehicles`, `vehicleUtilization`), `M03` `LEAVE`, and `M07` workflow counts (`LEAVE_REQUEST`, `ASSET_TRANSFER`, `VEHICLE_BOOKING`); unauthorized module metrics are masked cleanly with `PERMISSION_RESTRICTED`.

---

## 4. Phase 18 Implementation Notes — `M13` Reports & Analytics Center (`/reports`)

- **Live Endpoints:** `GET /api/v1/reports/dashboard`, `POST /api/v1/reports/preview`, `POST /api/v1/reports/export`, `POST /api/v1/reports/run`, `GET /api/v1/reports/jobs/:id`, `GET /api/v1/reports/jobs/:id/download`, `POST /api/v1/reports/jobs/:id/retry`, and `POST/PATCH/DELETE /api/v1/reports/schedules` + `POST /api/v1/reports/schedules/:id/run-now`.
- **12 Canonical Report Templates:** `RPT-HR-DIRECTORY`, `RPT-ATT-DAILY`, `RPT-ATT-TIMESHEET`, `RPT-ATT-LATE-MISSING`, `RPT-LEAVE-SUMMARY` (`AWAITING_DOMAIN_PHASE` / `OQ-LV-01..04`), `RPT-DOC-REGISTER`, `RPT-TASK-PROGRESS`, `RPT-APPROVAL-SLA`, `RPT-ASSET-INVENTORY` (`AWAITING_DOMAIN_PHASE` / `OQ-AST-01`), `RPT-VEHICLE-USAGE` _(Phase 13 Live)_, `RPT-MEETING-ROOM`, and `RPT-AUDIT-SECURITY`.
- **Interactive Builder, Grouping & Reconciled Totals:** Supports template selection, date (`from`/`to`) and department filtering (`Asia/Vientiane`), configurable permitted column selection (`403 RBAC_PERMISSION_DENIED` on restricted columns like HR PII), search (`q`), grouping summaries, sorting, and exact filtered-dataset totals (`totals.rowCount`, `totals.numericSums`), plus a dedicated `@media print` `.print-sheet` preview layout.
- **Hardened Exports, Background Jobs & Schedules:** Streams formula-injection-neutralized Excel (`.xlsx` prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`) and embedded `NotoSansLao` TrueType PDFs (`.pdf` with LHSE branding, filter scope, `Asia/Vientiane` timestamp, and `Page X of Y` / `ໜ້າ X / Y`), executes heavy jobs asynchronously on BullMQ queue `moffice-reports` storing private artifacts in `file_objects`, and enforces live Postgres owner & recipient permission checks for scheduled deliveries (`report_schedules`).
- **Reports Dashboard KPIs & Charts:** Surfaces live counts for Available Reports, Recent Report History, Pending Report Jobs, Failed Exports, and Total Generated Reports alongside interactive ECharts charts (`frequentlyUsedTemplates` bar chart and `formatBreakdown` donut chart).

---

## 5. Phase 19 Implementation Notes — `M14` Security, Audit & Backup Dashboard (`/security`)

- **Unified Security & Audit Views:** Extends `GET /api/v1/security/audit/dashboard` with `sourceFilter` (`ALL` | `SECURITY_EVENT` | `AUDIT_LOG`), a 6th KPI card (`auditEvents24h`), and recent immutable `audit_logs` activity alongside failed login trends, active sessions, lockouts, and high/critical security alerts.
- **Live Integration Health Telemetry:** Reports real-time readiness across PostgreSQL, Redis, BullMQ background queues, Private Object Storage, and the ZKTeco K50 Gateway (`/health`), plus scoped biometric device fleet counts (`online`, `degraded`, `offline`).
- **Encrypted Backup & Restore Verification Controls:** Surfaces `BackupPolicy` (`BKP-DAILY-0200`, `AES-256-GCM`, configurable retention `7`–`3650` days & cron schedule), recent `BackupJob` statuses (`COMPLETED`/`VERIFIED`/`FAILED`), `SHA-256` checksums, and authorized `security:backup:manage` trigger actions (`Run Encrypted Backup`, `Run Restore Drill`, `Save Policy`) cleanly withheld (`canManageBackups: false`, `403`) from read-only `AUDITOR` users.

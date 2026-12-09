# LHSE User Acceptance Testing (UAT) & Production Readiness Checklist

> [!WARNING]
> **CURRENT PRODUCTION GATE STATUS: `BLOCKED / NOT PRODUCTION-READY`**  
> Automated software tests pass in development/staging, but **formal 5-department UAT sign-off, physical ZKTeco K50 (`LHSE-FSCAN.008`) hardware validation, clean 103-employee authorized HR import, and production Linux/TLS provisioning remain PENDING.**  
> **DO NOT** pre-fill or mark any line `SIGNED / APPROVED` without authentic LHSE stakeholder verification.

---

## 1. Department & Stakeholder UAT Coverage Matrix (5 Actual LHSE Departments)

> Note: Replace placeholder codes `DEPT_01`–`DEPT_05` with the five official LHSE department codes imported via `pnpm ops:import` prior to signing UAT.

| # | Department Code | Authorized Department Name (Lo / En) | Department Head UAT Tester | Target Scenarios | UAT Status |
| --- | --- | --- | --- | --- | --- |
| 1 | `DEPT_01` _(TBD by HR)_ | Admin / General Affairs _(TBD)_ | _Pending assignment_ | Incoming/Outgoing DMS (`M05`), Meeting Rooms (`M10`), ESS (`M12`), Approvals (`M07`) | **PENDING** |
| 2 | `DEPT_02` _(TBD by HR)_ | Finance & Accounting _(TBD)_ | _Pending assignment_ | Approval chains (`M07`), Executive/Dept Dashboards (`M01`), Reports & Excel/PDF exports (`M13`) | **PENDING** |
| 3 | `DEPT_03` _(TBD by HR)_ | Human Resources _(TBD)_ | _Pending assignment_ | 103-Employee Directory/PII/Contracts (`M02`), Attendance & Schedules (`M03`), Profile Correction Review (`M12`) | **PENDING** |
| 4 | `DEPT_04` _(TBD by HR)_ | Technical / Operations _(TBD)_ | _Pending assignment_ | Tasks/Projects Kanban & Dependencies (`M06`), Overtime/Holiday Attendance (`M03`), ESS Mobile (`M12`) | **PENDING** |
| 5 | `DEPT_05` _(TBD by HR)_ | IT & Audit / Risk _(TBD)_ | _Pending assignment_ | RBAC/Users (`/admin/users`), Maintenance Mode (`/admin/operations`), Security & Backups (`/security`), ZKTeco (`LHSE-FSCAN.008`) | **PENDING** |

---

## 2. End-to-End Business Scenario Verification Checklist

### A. Authentication, RBAC & Maintenance Mode (`M14`, `M15`)
- [ ] `UAT-01`: Production Super Admin bootstrap succeeds with zero `dev.*` accounts present (`pnpm ops:bootstrap`).
- [ ] `UAT-02`: Employee activates account (`/activate`), enables TOTP MFA (`/ess/security`), and completes password reset flow (`/reset-password`).
- [ ] `UAT-03`: RBAC isolation verified live — Employee cannot view another employee's HR PII, `CONFIDENTIAL`/`SECRET` documents, or `/admin/*` pages (`403`).
- [ ] `UAT-04`: `AUDITOR` can inspect `/security`, `/admin/operations`, and export audit reports, but is blocked from changing RBAC or running backups.
- [ ] `UAT-05`: Maintenance Mode toggle on `/admin/operations` shows global banner and returns `503 SYSTEM_MAINTENANCE_ACTIVE` to non-admin users while keeping `/admin/operations` operational.

### B. HR & Production Data Hygiene (`M02`)
- [ ] `UAT-06`: Clean dry-run (`pnpm ops:import --source-dir ...`) followed by atomic `--apply` loads all 5 actual LHSE departments, 103 authorized employees, positions, reporting managers, and contracts with `demoEmployeesCount = 0` and `devUsersCount = 0`.
- [ ] `UAT-07`: HR searches, updates contract expiry, uploads private dossier attachment, and verifies AES-256-GCM masked national ID handling.
- [ ] `UAT-08`: Employee profile correction submitted from mobile `/ess/profile` only updates `employees` after HR approves via `M07`.

### C. Attendance & ZKTeco K50 Hardware Gate (`M03`, `attendance-gateway`)
- [ ] `UAT-09`: Approved LHSE work schedule, shifts, and Lao public holidays configured without placeholder labels.
- [ ] `UAT-10` **[EXTERNAL HARDWARE GATE]**: Physical ZKTeco K50 (`LHSE-FSCAN.008`) connected on internal LAN VLAN, Pre-Check passes, read-only command allowlist verified against live firmware/SDK, and real employee test punch ingested end-to-end into `/attendance` & `/ess/attendance`.
- [ ] `UAT-11`: Unknown terminal PIN routes to Quarantine (`/attendance/devices`) and reconciles cleanly after IT maps PIN -> Employee.
- [ ] `UAT-12`: Missing punch / late arrival / approved attendance correction (`M07`) updates daily timesheet (`Asia/Vientiane`).

### D. Approvals, Documents, Tasks, Meetings & Analytics (`M07`, `M05`, `M06`, `M10`, `M13`, `M01`)
- [ ] `UAT-13`: Sequential and parallel multi-step approvals work cleanly; Return -> Resubmit preserves immutable `approval_actions` history and blocks self-approval.
- [ ] `UAT-14`: Document incoming/outgoing numbering generates collision-free sequences, inline PDF preview renders Lao fonts cleanly, QR verification validates access permissions, and EICAR test file is blocked.
- [ ] `UAT-15`: Tasks Kanban drag-and-drop persists across reloads; dependency cycle is blocked cleanly.
- [ ] `UAT-16`: Overlapping meeting room booking returns `409`; action item creates linked `TSK-YYYY-NNNNN` task.
- [ ] `UAT-17`: Master Dashboards (`EXECUTIVE`, `DEPT_HEAD`, `HR`, `IT_HEALTH`, `PERSONAL`) and 12 Reports render cleanly in Lao (`Noto Sans Lao`), export formula-safe `.xlsx` and embedded-font `.pdf` files, display live `M09` Vehicles data, and accurately display `AWAITING_DOMAIN_PHASE` notices for deferred `M04`/`M08`.
- [ ] `UAT-18`: Overlapping vehicle/driver bookings return `409`; negative/backward odometer readings return `422`; dispatch/return updates availability, mileage, fuel & maintenance totals across `M09`, `M13` (`RPT-VEHICLE-USAGE`), `M01`, and `M12` (`/ess/vehicles`) with no employee GPS collection.

---

## 3. UAT Issue & Blocker Register

| Blocker ID | Description | Owner | Severity | Resolution Status |
| --- | --- | --- | --- | --- |
| `BLK-01` | Five actual LHSE department codes/names, 103 employee roster, schedules, and approval matrix await official HR handover (`OQ-ORG-01`, `OQ-ATT-01..03`, `OQ-APR-01`). | LHSE HR | Critical | **OPEN** |
| `BLK-02` | Physical ZKTeco K50 (`LHSE-FSCAN.008`) IP, port, comm key, and authorized LAN hardware test (`OQ-ZK-01..04`). | LHSE IT | Critical | **OPEN** |
| `BLK-03` | Production Linux server, private PostgreSQL/Redis/MinIO network, Nginx TLS certificates, and SMTP relay provisioning. | LHSE IT | Critical | **OPEN** |
| `BLK-04` | Deferred domain modules (`M04` Leave `OQ-LV-01..04`, `M08` Assets `OQ-AST-01`) confirmed understood by business owners as phased post-Go-Live or pre-release scope. | LHSE Management | High | **OPEN** |

---

## 4. Formal Production Acceptance Sign-Off (ALL PENDING)

| Authority / Department | Representative Name & Title | Decision Status | Date (`Asia/Vientiane`) | Signature |
| --- | --- | --- | --- | --- |
| **HR Department (`DEPT_03`)** | _TBD_ | **PENDING SIGN-OFF** | _-_ | _-_ |
| **IT & Operations Lead (`DEPT_05`)** | _TBD_ | **PENDING SIGN-OFF** | _-_ | _-_ |
| **Department Heads Representative (All 5 Depts)** | _TBD_ | **PENDING SIGN-OFF** | _-_ | _-_ |
| **Internal Audit / Risk (`AUDITOR`)** | _TBD_ | **PENDING SIGN-OFF** | _-_ | _-_ |
| **LHSE Executive Management** | _TBD_ | **PENDING SIGN-OFF** | _-_ | _-_ |

# LHSE User & Administrator Training Curriculum (`lo` / `en`)

**Purpose:** Prepare all 103 LHSE employees, 5 Department Heads, HR Officers, and IT/Audit Administrators before staging UAT and production Go-Live.  
**Rule:** Execute all hands-on exercises exclusively in **`staging`** using training accounts — **never** run training drills inside production.

---

## 1. Training Cohorts & Agenda

| Cohort | Target Audience | Duration | Language & Materials |
| --- | --- | --- | --- |
| **Cohort A — General Staff (103 Users)** | All employees across 5 departments | 90 min | Lao ([USER_MANUAL_LO.md](./manuals/USER_MANUAL_LO.md)) |
| **Cohort B — Managers & Dept Heads** | 5 Department Heads + Executives | 90 min | Bilingual ([USER_MANUAL_LO.md](./manuals/USER_MANUAL_LO.md) + Dashboard Walkthrough) |
| **Cohort C — HR & Document Officers** | HR Team + Records Officers | 120 min | Bilingual (`M02`, `M03`, `M05`, `M12` Profile Review, `M13` Reports) |
| **Cohort D — IT, Admin & Audit** | `SUPER_ADMIN`, `IT_ADMIN`, `AUDITOR` | 120 min | Lao/EN ([ADMIN_MANUAL_LO.md](./manuals/ADMIN_MANUAL_LO.md), [BACKUP_DISASTER_RECOVERY.md](./BACKUP_DISASTER_RECOVERY.md), [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)) |

---

## 2. Hands-On Staging Lab Exercises

### Lab 1: Employee Self-Service & Mobile Workflows (`Cohort A`)
1. Open staging URL on mobile browser (`375px`) -> switch language `lo <-> en` -> open `/ess`.
2. Check today's attendance & monthly timesheet (`/ess/attendance`, `/ess/timesheet`).
3. Submit an attendance correction request and confirm workflow tracker appears under `/ess/approvals`.
4. Submit a personal phone number correction under `/ess/profile` and verify HR field remains protected until approved.
5. Enable TOTP MFA under `/ess/security` and test recovery backup flow.

### Lab 2: Approval Chains, Rooms, Tasks & Department Dashboards (`Cohort B`)
1. Open `/approvals` -> review Cohort A's correction request -> practice **Return for Correction** -> Cohort A resubmits -> **Approve**.
2. Set a 3-day Delegation rule (`/approvals`) to a peer Department Head.
3. Book `RM-CONF-02` under `/meetings` and create a linked action item (`TSK-*`), then drag it to `In Progress` in `/tasks` Kanban.
4. Inspect `DEPT_HEAD` Master Dashboard (`/dashboard`) and export a formula-safe `.xlsx` attendance report (`/reports`).

### Lab 3: HR Import, PII Protection & DMS Routing (`Cohort C`)
1. Validate authorized HR package format (`employees.csv`, `positions.csv`, `departments.csv`).
2. Approve Cohort A's profile correction request in `/ess/profile` (or HR review queue) and verify audit log.
3. Register an Incoming and Internal Memo in `/documents`, mark confidentiality `DEPARTMENT_RESTRICTED`, generate QR verification token, and scan/verify using authorized vs unauthorized account.

### Lab 4: IT Operations, Maintenance Mode & DR Drills (`Cohort D`)
1. Verify clean dry-run `pnpm ops:import` rejecting synthetic demo rows (`DEMO-EMP-*`).
2. Toggle Maintenance Mode on `/admin/operations`, confirm `503 SYSTEM_MAINTENANCE_ACTIVE` blocks regular user, and turn it off.
3. Run `pnpm ops:monitor`, `pnpm backup:run`, and `pnpm backup:drill` on staging, then practice unlocking a locked user under `/admin/users`.

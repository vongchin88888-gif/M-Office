# docs/OPEN_QUESTIONS.md — Unresolved Business & Technical Rules Register

**Purpose:** Per `PROJECT_RULES.md`, unknown LHSE operational rules, schedules, quotas, signatory hierarchies, and live network details MUST NOT be guessed or hardcoded. Every unresolved rule is logged here for official LHSE confirmation prior to configuring or implementing the dependent phase.

---

## 1. Organization & Human Resources (`M02`, `M15`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-ORG-01` | What are the exact official Lao (`name_lo`) and English (`name_en`) names, codes, and hierarchy of the 5 LHSE departments? | `M01`–`M15` | `DEPT_01` through `DEPT_05` configurable records in `departments` | Phase 03 | Open |
| `OQ-ORG-02` | Are there sub-units/divisions under any of the 5 departments, or a flat 5-department structure initially? | `M02`, `M15` | Optional `parent_id` self-reference on `departments` | Phase 03 | Open |
| `OQ-HR-01` | What exact fields are required in LHSE's 103-employee master roster (e.g., government civil-service/state-enterprise ID format, contract types, probation rules, emergency contacts)? | `M02` | Configurable core fields + JSONB extension metadata + `.xlsx` import template | Phase 04 | Open |
| `OQ-HR-02` | Which employee data fields (e.g., phone, address, national ID, salary/grade) are restricted to `HR_ADMIN` only vs visible to `DEPT_HEAD`? | `M02`, `M14` | Field-level PII classification in `SECURITY.md` (`HR_ONLY` vs `DEPT_VISIBLE`) | Phase 04 | Open |

---

## 2. Work Schedules & Attendance (`M03`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-ATT-01` | What are LHSE's official working days and shift hours (morning check-in, lunch break, afternoon check-in/out, half-day boundaries) in `Asia/Vientiane`? | `M03`, `M04` | Configurable `shift_policies` table (no hardcoded times) | Phase 05 | Open |
| `OQ-ATT-02` | What is the exact late arrival grace period (minutes) and threshold separating `LATE` from `HALF_DAY_ABSENT` or `ABSENT`? | `M03` | Configurable `grace_minutes` and status thresholds per `shift_policies` | Phase 05 | Open |
| `OQ-ATT-03` | Do all 5 departments share one standard schedule, or do drivers/security/executives have distinct shift policies? | `M03`, `M09` | Employee/department-level `shift_policy_id` assignment | Phase 05 | Open |
| `OQ-ATT-04` | Are employees required to scan twice/day (In/Out) or four times/day (Morning In, Lunch Out, Afternoon In, Evening Out), and what duplicate-punch debounce window (seconds/minutes) applies? | `M03` | Configurable `required_punches_per_day` & `debounce_seconds` | Phase 05 | Open |
| `OQ-ATT-05` | What rules govern Overtime (OT) calculation and field-work/mission check-in approvals? | `M03`, `M07` | Configurable `ot_enabled` flag + `M07` field-work adjustment workflow | Phase 05 | Open |

---

## 3. ZKTeco K50 Biometric Integration (`M03`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-ZK-01` | How many physical ZKTeco K50 units exist (beyond `LHSE-FSCAN.008`), what are their firmware versions, and do they support ADMS HTTP Push or only TCP/4370 Pull? | `M03`, `M15` | Dual-mode adapter (`ADMS_PUSH` + `TCP_PULL`) + offline simulator | Phase 05 | Open |
| `OQ-ZK-02` | Are the ZKTeco K50 units on the same LAN/VLAN as the M-Office server or across branch sites requiring VPN/tunneling? | `M03`, `Deployment` | Private VLAN / VPN / TLS gateway requirement (`<DEVICE_IP_PLACEHOLDER>`) | Phase 05 | Open |
| `OQ-ZK-03` | How is employee enrollment ID (`PIN`) on the K50 matched to LHSE employee codes (exact match vs manual mapping table)? | `M03`, `M02` | Dedicated `device_user_mappings` join table supporting both | Phase 05 | Open |
| `OQ-ZK-04` | What synchronization cadence (real-time push vs scheduled polling interval) and manual resync authorization are required? | `M03` | Configurable BullMQ schedule + authorized manual trigger | Phase 05 | Open |

---

## 4. Leave Policies & Public Holidays (`M04`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-LV-01` | What official leave types exist at LHSE (Annual, Sick, Personal, Maternity/Paternity, Bereavement, Official Mission, Unpaid, etc.) and what are their annual quotas? | `M04` | Configurable `leave_types` + `leave_policies` records | Phase 06 | Open |
| `OQ-LV-02` | How does leave accrual work (upfront yearly grant vs monthly pro-rata), and are unused annual leave days carried forward or capped? | `M04` | Configurable `accrual_mode` and `max_carryover_days` | Phase 06 | Open |
| `OQ-LV-03` | Which leave types require mandatory supporting documents (e.g., medical certificate after N consecutive sick days)? | `M04` | Configurable `requires_attachment_after_days` | Phase 06 | Open |
| `OQ-LV-04` | Which Lao PDR national holidays and LHSE-specific company holidays apply each year? | `M04`, `M03` | Configurable `holiday_calendars` admin CRUD | Phase 05/06 | Open |

---

## 5. Document Management & Digital Approval Authorities (`M05`, `M07`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-DOC-01` | What are LHSE's official document numbering formats for Inbound, Outbound, and Internal memos (e.g., prefix, department code, Lao/Gregorian year reset)? | `M05` | Configurable pattern tokens in `doc_registries` (seeded fiscal templates `REG_IN_*`/`REG_OUT_*`/`REG_MEMO_*`) | Phase 10 (Live) | Open |
| `OQ-DOC-02` | What confidentiality tiers and retention/archival durations (in years) apply to each document class under Lao state-enterprise regulations? | `M05`, `M14` | Configurable `retention_years` in `doc_categories` and 5-tier ACL enum (`PUBLIC`..`SECRET`) | Phase 10 (Live) | Open |
| `OQ-DOC-03` | Is wet-ink scan upload, digital approval stamp (QR verification), or formal PKI/CA e-signature required for outbound official letters? | `M05`, `M07` | Authenticated ACL-verified `document_qr_tokens` + `isLegallyBindingESignature: false` attestation notice | Phase 09/10 (Live) | Open |
| `OQ-APR-01` | For each request type (Leave by duration, Attendance correction, Outbound document, Asset disposal, Vehicle booking), what is the exact approval chain (Unit Lead -> Dept Head -> HR -> Executive)? | `M07` | Versioned rule-driven `workflow_definitions`, `workflow_versions`, & `workflow_steps` | Phase 09 (Live) | Open |
| `OQ-APR-02` | Who is authorized to approve a Department Head's or Executive's own leave/vehicle/document request, and what acting-delegation rules apply when an approver is away? | `M07` | Configurable `allow_self_approval`, escalation targets, & time-bounded `delegations` | Phase 09 (Live) | Open |

---

## 6. Assets, Vehicles, Meetings & Infrastructure (`M08`–`M15`)

| ID | Question | Impacted Modules | Current Placeholder in Blueprint | Needed By | Status |
| --- | --- | --- | --- | --- | --- |
| `OQ-AST-01` | What asset tag numbering convention and depreciation/maintenance tracking fields does LHSE Accounting/Admin require? | `M08` | Configurable asset tag prefix + JSONB specs | Phase 08 | Open |
| `OQ-VEH-01` | Do all vehicle bookings require `DEPT_HEAD` + `VEHICLE_OFFICER` approval, or only inter-provincial / after-hours trips? | `M09`, `M07` | Seeded `WF_VEHICLE_BOOKING_DEFAULT` (`DEPT_HEAD` -> `VEHICLE_OFFICER`) runtime-configurable in `workflow_definitions` | Phase 13 (`M09` Live) | Configurable in M07 |
| `OQ-AUTH-01` | Does LHSE require standalone username/password + optional TOTP MFA, or integration with an existing Active Directory / LDAP / Microsoft Entra ID tenant? | `M14`, `M15` | Local Argon2id auth + extensible OIDC/LDAP adapter slot | Phase 03 | Open |
| `OQ-NOTIF-01` | Should notifications use in-app SSE only initially, or also SMTP email / Telegram / WhatsApp / SMS gateways (requiring approved external gateway policy)? | `M11` | In-app SSE/WebSocket primary + pluggable channel adapters | Phase 07 | Open |
| `OQ-INF-01` | What hosting target (on-premise Linux server vs cloud VPS), TLS domain name, and backup RPO/RTO targets will LHSE use in staging/production? | `Deployment` | Docker Compose + Nginx template + daily encrypted backup script pattern | Phase 02/09 | Open |
| `OQ-DEV-01` | Local host audit noted missing `git` and `docker`, and occupied ports `3000`/`4000`. Which local DB credentials and dev ports (`3010`/`4010`) should be standardized for Phase 02? | `Deployment` | `.env.example` using `3010`/`4010` until confirmed | Phase 02 | Open |
| `OQ-PB-01` | What are the official approved LHSE annual statutory quotas, carryover limits, and carryover expiry dates for Annual, Sick, Maternity, and Special Leave? | `M04 Leave` | Seeded global policies default to `isApprovedPolicy=false`, `isActive=false`, `annualQuotaDays=0` (`approve` required by HR Admin) | Phase B Gate / Prod Import | Open |
| `OQ-PB-02` | What are the ratified LHSE overtime pay multipliers (weekday after-shift, weekend/rest day, public holiday) for Payroll integration? | `M03 OT / M17 Payroll` | `/overtime/payroll-interface` exports approved minutes with `hourlyMultiplier: null` (`PENDING_LHSE_PAYROLL_POLICY`) | Phase F (Payroll) | Open |
| `OQ-PB-03` | Should LHSE supervisor KPI weighting/rating bands (`EXCEEDS_A`, `MEETS_B`, etc.) be uniform organization-wide or customizable per department/grade? | `M02 KPI` | Configurable per-cycle weighted `KpiMetricTemplate` rows with non-automated advisory banner | Phase B Gate / HR Sign-off | Open |
| `OQ-CI-01` | GitHub PAT requires `workflow` scope so `.github/workflows/{ci,security,e2e}.yml` can be pushed and executed directly on GitHub Actions runners. | `DevSecOps` | Workflows authored locally and tested manually via `pnpm` workspace scripts; ready to push once token scope granted | Phase A/B Gate | Open |

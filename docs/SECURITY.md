# docs/SECURITY.md — RBAC Matrix, Data Scopes & Security Threat Model

**Security Posture:** Zero-Trust API Enforcement, Deny-by-Default RBAC, Row-Level Department Scoping, Private Signed S3 Storage, Immutable Audit Trails.

---

## 1. Authentication & Session Architecture

- **Password Hashing:** `Argon2id` (memory-hard, salted, per-user hash).
- **Access & Refresh Tokens:**
  - Short-lived signed Access JWT (`15m` max) carried in memory / `Authorization` header (or strict `HttpOnly` cookie pattern).
  - Rotating Refresh Token (`7d` max configurable) stored in `HttpOnly`, `Secure` (prod), `SameSite=Lax` cookie, hashed (`SHA-256`) inside `refresh_tokens` linked to `user_sessions`.
  - **Refresh Token Reuse Detection:** Reusing an already-rotated refresh token immediately revokes the entire `family_id` session chain and logs a `HIGH` event in `security_events`.
- **Brute-Force Protection:** Redis rate limiting + `users.failed_attempts` -> temporary `locked_until` (`423 AUTH_ACCOUNT_LOCKED`).
- **Extensible MFA / SSO:** `users.mfa_enabled` + `mfa_secret_enc` ready for TOTP MFA; OIDC/LDAP adapter slot pending `OQ-AUTH-01`.

---

## 2. Organization & Department Data Scopes

Every permission assignment carries an explicit **Data Scope** evaluated server-side inside Prisma query builders via `ScopeFilterService`:

| Scope Level  | Enforcement Rule                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GLOBAL`     | Organization-wide access across all active departments (`DEPT_01`–`DEPT_05` and future units).                                                      |
| `DEPARTMENT` | Department-only access restricted strictly to `record.departmentId IN user.assignedDepartmentIds`.                                                  |
| `ASSIGNED`   | Assigned records access restricted to records assigned to or directly supervised by the caller (`managerId === currentUser.employeeId`) plus `OWN`. |
| `OWN`        | Own records access restricted to `record.employeeId === currentUser.employeeId` or `record.userId === currentUser.userId`.                          |

### Additional Orthogonal Access Controls

1. **HR PII Field Masking (`M02`):** Sensitive fields (`nationalIdEnc`/`nationalIdMasked`, `dateOfBirth`, `personalPhone`, home addresses, `salaryGradeNote`, `employee_contacts`, and confidential `employee_documents`) are stripped/masked across employee reads, Global Search, and `.xlsx`/`.pdf` exports unless the caller holds `hr:pii:read` or is viewing their own `OWN` employee record. _(Implemented Phase 05)_
2. **Document Confidentiality Clearance (`M05`):**
   - `PUBLIC`: All active employees.
   - `INTERNAL`: All active employees unless restricted by department routing.
   - `DEPARTMENT_RESTRICTED`: Owner/target department members + `EXECUTIVE` + `DOC_CONTROLLER`.
   - `CONFIDENTIAL`: Explicit `document_routings` participants + `EXECUTIVE` + cleared `DOC_CONTROLLER`.
   - `SECRET`: Explicit named recipients / executives only; invisible in general search & exports to all others.
3. **Separation of Duties:** `SUPER_ADMIN` manages technical configuration, roles, and devices, while `AUDITOR` holds read-only oversight over `audit_logs` and `security_events` (neither can tamper with `audit_logs`).

---

## 3. Role & Permission Matrix (All 15 Modules)

Legend: `G` = Global, `D` = Department, `T` = Team Direct, `O` = Own, `R` = Read, `W` = Write/Create/Update, `A` = Approve/Act, `X` = Export, `-` = Denied.

| Module                     | `SUPER_ADMIN` | `EXECUTIVE`    | `DEPT_HEAD` | `UNIT_LEAD` | `HR_ADMIN`    | `DOC_CONTROLLER` | `FLEET_ASSET` | `AUDITOR`    | `EMPLOYEE`       |
| -------------------------- | ------------- | -------------- | ----------- | ----------- | ------------- | ---------------- | ------------- | ------------ | ---------------- |
| **M01 Master Dashboard**   | `G:R/X`       | `G:R/X`        | `D:R/X`     | `T:R`       | `G:R(HR)`     | `G:R(Doc)`       | `G:R(Ops)`    | `G:R(Audit)` | `-` (Uses `M12`) |
| **M02 Human Resources**    | `G:R(Meta)`   | `G:R/X`        | `D:R/X`     | `T:R`       | `G:R/W/X+PII` | `-`              | `-`           | `G:R(Meta)`  | `O:R(Via M12)`   |
| **M03 Attendance**         | `G:R/W(Dev)`  | `G:R/X`        | `D:R/A/X`   | `T:R/A`     | `G:R/W/X`     | `-`              | `-`           | `G:R`        | `O:R/W(Corr)`    |
| **M04 Leave**              | `-`           | `G:R/A/X`      | `D:R/A/X`   | `T:R/A`     | `G:R/W/X`     | `-`              | `-`           | `G:R`        | `O:R/W`          |
| **M05 Documents**          | `-`           | `G:R/A/X`      | `D:R/W/A/X` | `T:R/W`     | `D:R/W`       | `G:R/W/X`        | `D:R`         | `G:R(Meta)`  | `O/Routed:R/W`   |
| **M06 Tasks & Projects**   | `O:R/W`       | `G:R/W/X`      | `D:R/W/X`   | `T:R/W`     | `D:R/W`       | `D:R/W`          | `D:R/W`       | `G:R`        | `O:R/W`          |
| **M07 Approval Center**    | `G:R/W(Flow)` | `G:R/A/X`      | `D:R/A/X`   | `T:R/A`     | `G:R/A(HR)`   | `D:R/A(Doc)`     | `G:R/A(Ops)`  | `G:R`        | `O:R(Submitted)` |
| **M08 Assets**             | `G:R/W`       | `G:R/X`        | `D:R/X`     | `T:R`       | `D:R`         | `D:R`            | `G:R/W/X`     | `G:R`        | `O:R(Custody)`   |
| **M09 Vehicles**           | `-`           | `G:R/A/X`      | `D:R/A/X`   | `T:R/W`     | `O:R/W`       | `O:R/W`          | `G:R/W/A/X`   | `G:R`        | `O:R/W(Req)`     |
| **M10 Meetings & Rooms**   | `G:R/W(Room)` | `G:R/A/X`      | `D:R/W/A`   | `T:R/W`     | `O:R/W`       | `O:R/W`          | `G:R/W/A/X`   | `G:R`        | `O:R/W`          |
| **M11 Announcements**      | `G:R/W/X`     | `G:R/W/X`      | `D:R/W`     | `O:R`       | `G:R/W/X`     | `G:R/W/X`        | `O:R`         | `G:R`        | `O:R/Ack`        |
| **M12 Self-Service (ESS)** | `O:R/W`       | `O:R/W`        | `O:R/W`     | `O:R/W`     | `O:R/W`       | `O:R/W`          | `O:R/W`       | `O:R/W`      | `O:R/W/X`        |
| **M13 Reports**            | `G:R(Tech)`   | `G:R/X`        | `D:R/X`     | `T:R`       | `G:R/X(HR)`   | `G:R/X(Doc)`     | `G:R/X(Ops)`  | `G:R/X`      | `O:R/X(Self)`    |
| **M14 Security & Audit**   | `G:R/W(Sess)` | `G:R(Summary)` | `-`         | `-`         | `-`           | `-`              | `-`           | `G:R/X`      | `-`              |
| **M15 System Admin**       | `G:R/W/X`     | `G:R`          | `-`         | `-`         | `G:R(Org)`    | `-`              | `-`           | `G:R`        | `-`              |

_Note: Exact permission strings follow `<module>:<resource>:<action>` (e.g., `attendance:device:sync`, `documents:secret:read`, `admin:role:write`) and remain editable in `M15` (`OQ-APR-01`, `OQ-HR-02`)._

---

## 4. Private Storage, Network & ZKTeco Security

1. **Private S3 Bucket:** Zero public bucket ACLs. Every upload checks authenticated role permission, allowed MIME whitelist (`pdf`, `docx`, `xlsx`, `png`, `jpg`), and file size limits; post-upload confirmation validates SHA-256 checksum; downloads issue short-lived (`<= 300s`) presigned URLs or authorized proxy streams logged in `audit_logs`.
2. **Nginx & Transport Security:** TLS 1.2/1.3, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, strict `Content-Security-Policy`, request body size limits, and API rate limiting.
3. **ZKTeco K50 Controls:** Device credentials encrypted with AES-256-GCM (`DEVICE_CREDENTIAL_KEY`), isolated on management VLAN/VPN, ADMS collector protected by IP allowlist + device secret, and zero unauthorized live device connections during dev/QA.

---

## 5. STRIDE Security Threat Model

| Threat Category            | Concrete M-Office Vector                                                           | Mitigation Controls                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spoofing**               | Forged ZKTeco K50 punch payload or stolen session token                            | Device IP allowlist + secret/token check on ADMS; short-lived JWT + rotating `HttpOnly` refresh cookie + reuse detection + optional TOTP MFA.                                            |
| **Tampering**              | Modifying attendance records, approval outcomes, or audit logs                     | Append-only DB triggers/privileges on `audit_logs` & `attendance_raw_logs`; ACID transactions for approvals with signature hashes; DTO strict field whitelisting.                        |
| **Repudiation**            | Approver denying a document/leave decision or admin denying RBAC change            | Immutable `audit_logs` + `approval_step_actions` capturing `actor_user_id`, `delegated_from_id`, IP, correlation ID, and UTC timestamp; `export_logs` for every `.xlsx`/`.pdf` download. |
| **Information Disclosure** | Cross-department IDOR on HR PII, `SECRET` documents, or private S3 URLs            | Mandatory `ScopeFilterService` on all queries/dashboards/exports; confidentiality tier ACLs; masked PII columns; private S3 bucket with `<= 300s` signed URLs; no secrets in logs.       |
| **Denial of Service**      | Heavy `.xlsx`/`.pdf` export flood, ZKTeco retry storm, or brute-force login        | Redis per-IP/per-user rate limiting; BullMQ concurrency limits & distributed locks; indexed server-side dashboard queries + Redis cache; Nginx upload size limits.                       |
| **Elevation of Privilege** | `EMPLOYEE` hitting `M15` admin endpoints or `DEPT_HEAD` exporting `GLOBAL` HR data | Global NestJS `JwtAuthGuard` + `RbacGuard` (deny-by-default on missing `@RequirePermission` decorator) + separation of duties between `SUPER_ADMIN` and `AUDITOR`.                       |

---

## 5. Phase 17 (`M01`) Enterprise Master Dashboard Isolation & Anti-Disclosure

- **Variant Capability Gating:** `EXECUTIVE` (`master:dashboard:view GLOBAL` + `reports:analytics:view GLOBAL` + `tasks:item:view GLOBAL`), `HR` (`master:dashboard:view DEPARTMENT|GLOBAL` + `hr:employee:view` + `attendance:record:view`), `IT_HEALTH` (`master:dashboard:view GLOBAL` + `security:audit:audit` or `admin:roles:view`), `DEPT_HEAD` (`DEPARTMENT|GLOBAL`), and `PERSONAL` (`OWN`-scoped for `ess:self:view`). Requesting an unpermitted variant or specifying `?departmentId` outside the caller's authorized scope (or on `PERSONAL`) throws `403` and logs `RBAC_MASTER_VARIANT_DENIED` or `RBAC_MASTER_SCOPE_DENIED` to `security_events`.
- **Per-Module Aggregate Masking:** Before querying any underlying domain facade (`M02`–`M15`), `MasterDashboardService` checks the caller's exact domain permission in `AuthContext.permissionMap`. Unauthorized sections return `{ authorized: false, statusCode: 'PERMISSION_RESTRICTED', value: null }`, preventing indirect leakage across executive, HR, IT health, biometric device, or department views.
- **Export Authorization:** `POST /api/v1/master-dashboard/export` requires `master:dashboard:export` for organizational variants (`EXECUTIVE`, `DEPT_HEAD`, `HR`, `IT_HEALTH`) or `ess:report:export` strictly for `PERSONAL` (`OWN`), logging every download to `export_logs` and `audit_logs` under `M01`.

---

## 6. Phase 18 (`M13`) Reports & Analytics Center Security & Export Hardening

- **Template, Scope & Column Enforcement:** Every `M13` preview, sync export, background run, and schedule endpoint enforces `reports:analytics:view|export|schedule` plus underlying domain permissions (`hr:employee:view`, `hr:pii:read`, `documents:record:view`, `documents:confidential:view`, `security:audit:audit`), department isolation (`ScopeAuthorizationService`), and explicit column allow-listing (`403 RBAC_PERMISSION_DENIED` on unauthorized columns such as `personalPhone` or `nationalIdMasked`). Denied probes write `RBAC_REPORT_SCOPE_DENIED`, `RBAC_REPORT_PERMISSION_DENIED`, or `RBAC_REPORT_COLUMN_DENIED` to `security_events`.
- **Identical Background Worker & Schedule Re-Validation:** BullMQ worker `ReportsProcessor` (`moffice-reports`) and scheduled report runs (`ReportsService.dispatchDueSchedules`) reconstruct live PostgreSQL `AuthContext` via `buildLiveAuthContextForUser` at execution time so locked, inactive, or permission-revoked owners/recipients are blocked (`RBAC_REPORT_DELIVERY_BLOCKED` on `security_events`) rather than honoring stale cached claims. Private export artifacts are stored as `file_objects` under `M13` and restricted on `/jobs/:id/download` to the requester or `GLOBAL`/`DEPARTMENT` authorized reviewers.
- **Spreadsheet Formula Injection & Audit Trail:** `ExportService` neutralizes string cells matching leading `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` via `sanitizeSpreadsheetCell` before writing `.xlsx` sheets, embeds `NotoSansLao` / `NotoSansLaoBold` TTF fonts in PDFs, and logs every download in both `export_logs` and `audit_logs` (`action: 'EXPORT'`).

---

## 7. Phase 19 OWASP Hardening, CVE Audit & Backup Governance

### 7.1 OWASP Hardening & Control Review Summary

- **HTTP Security Headers & TLS (`apps/api`, `apps/web`, `nginx`):** `SecurityHeadersMiddleware` removes `X-Powered-By` and enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(), microphone=(), camera=()`, `X-Permitted-Cross-Domain-Policies: none`, `Cross-Origin-Resource-Policy: same-site`, `Cache-Control: no-store` (excluding SSE), and production HSTS (`max-age=31536000; includeSubDomains`). `apps/web/next.config.ts` sets matching headers and CSP, and `infrastructure/nginx/default.conf` documents TLS 1.2/1.3 termination (`ssl_protocols TLSv1.2 TLSv1.3`) and edge `limit_req_zone` zones (`auth_limit`, `api_limit`).
- **Swagger Production Gate:** `apps/api/src/main.ts` disables `/api/docs` automatically whenever `NODE_ENV=production` unless `SWAGGER_ENABLED=true`.
- **Global Redis Rate Limiting (`RateLimitGuard`):** Registered globally via `APP_GUARD` (bypassing only explicit `@SkipRateLimit()` on `/health`), emitting `X-RateLimit-Limit` and `X-RateLimit-Remaining`, enforcing configurable quotas (`API_RATE_LIMIT_MAX=600`, `EXPORT_RATE_LIMIT_MAX=60`, upload `@RateLimit` `60/min`), returning `429 RATE_LIMIT_EXCEEDED` with `Retry-After`, and writing `API_RATE_LIMITED` to `security_events`.
- **CSRF, XSS, SQLi & IDOR Controls:** Cookie-backed mutations require matching double-submit `moffice_csrf` / `x-csrf-token`; search, audit, report, and task endpoints parameterize all SQL via Prisma and parameterized `$executeRaw` (zero remaining `$executeRawUnsafe` calls in `meetings.service.ts` or `tasks.service.ts`); RBAC/data scopes isolate `OWN`/`DEPARTMENT`/`GLOBAL` boundaries (`security:backup:manage` granted only to `SUPER_ADMIN` and `IT_ADMIN`, withheld from `AUDITOR`).
- **Storage Hardening & Log Redaction:** `StorageController` enforces MIME allow-listing, a `25MB` streaming cap (`413`), immutable `ACTIVE` object overwrite prevention (`409`), private ownership ACLs (`403`), and download `Content-Security-Policy: sandbox` + `nosniff` + `attachment` headers. Pino redacts `authorization`, `cookie`, `set-cookie`, `password`, `mfaSecret`, and device secrets cleanly (`log-redaction.spec.ts`).
- **Immutable Audit & Security Trails:** Migration `20261203060000_phase19_security_perf` installs PostgreSQL `BEFORE UPDATE OR DELETE` trigger `prevent_immutable_security_log_mutation()` across `audit_logs`, `security_events`, and `export_logs`, rejecting all mutations except inside explicit test teardown transactions (`SET LOCAL "moffice.test_teardown" = 'on'`).

### 7.2 Secret Scan & Dependency Vulnerability (`pnpm audit`) Summary

- **Secret Scan (`pnpm security:scan` -> `scripts/secret-scan.mjs`):** `0` leaked credentials or high-risk key patterns detected across workspace source files.
- **CVE Remediation (`pnpm.overrides` in `package.json`):** Applied authorized non-major security overrides for `lodash >=4.18.1`, `postcss >=8.5.23`, `cross-spawn >=7.1.0`, `picomatch >=4.0.4`, `glob@>=11.0.0 <11.1.0`, `effect@<=3.22.0` (`3.22.6`), `unzipper@<=0.12.3` (`0.12.5`), `ajv@>=7.0.0-alpha.0 <8.18.0` (`8.20.0`), and `webpack@>=5.49.0 <=5.104.0` (`5.113.0`), eliminating `effect` (High), `unzipper` Zip Slip (High), `ajv` v8 (Moderate dev), and `webpack` (Low dev) advisories and reducing remaining advisories to **`5` Prod (`0 Critical / 2 High / 3 Moderate`)** and **`12` Total (`2 Critical Dev-Only / 2 High / 8 Moderate / 0 Low`)**.
- **Remaining Unpatched Major-Upgrade Advisories & Compensating Controls:**

| Scope        | Package (Advisories / Severity)                                                                                        | Dependency Path                                   | Compensating Control / Risk Handling                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Prod**     | `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5` / `CVE-2023-54404`, **High**)                                                      | `apps__api>zod` (`v3.25.76`)                      | Global payload caps, Nest `ValidationPipe`, explicit `.max()` array/string bounds on schemas; Zod v4 upgrade deferred as major breaking sprint.        |
| **Prod**     | `deepmerge-ts <8.0.0` (`GHSA-ggr8-5vv4-36mx` / `CVE-2026-40345`, **High**)                                             | `@prisma/client>prisma>@prisma/config` (`v7.1.5`) | Build/CLI configuration dependency only; never invoked with untrusted end-user JSON at runtime API boundaries.                                         |
| **Prod**     | `echarts <6.1.0` (`GHSA-fgmj-fm8m-jvvx` / `CVE-2026-45249`, **Moderate**)                                              | `apps__web>echarts` (`v5.6.0`)                    | Chart configurations use strictly typed numeric/enum series options with zero user-supplied raw HTML tooltip formatters; ECharts 6 upgrade deferred.   |
| **Prod**     | `uuid <11.1.1` (`GHSA-w5hq-g745-h8pq` / `CVE-2026-41907`, **Moderate**)                                                | `apps__api>exceljs>uuid` (`v8.3.2`)               | Only affected if passing untrusted external byte buffers to `uuid v3/v5/v6`; `exceljs` uses standard UUIDs internally, platform IDs use `node:crypto`. |
| **Prod**     | `glob <=14.0.5` (`GHSA-c6wh-w8c3-cv3g` / `CVE-2026-144291`, **Moderate**)                                              | `apps__api>exceljs>archiver>...>glob` (`v7.2.3`)  | `exceljs` never invokes `archiver.glob()` with user-supplied paths or brace patterns; v7->v14 major jump incompatible with `archiver@5`.               |
| **Dev-Only** | `tinypool <2.1.2`, `vitest`/`@vitest/mocker` (`3.2.7`, **Critical**/**Moderate**), `minimatch` (`9.0.9`, **Moderate**) | `devDependencies` only                            | Excluded from production runtime images; upgrading `vitest 4` / `typescript-eslint` major chains scheduled as dedicated major tooling upgrade.         |

### 7.3 Encrypted Backups & Restore Verification Governance

- **AES-256-GCM Archives & Retention Pruning:** `BackupService` (`M14`) produces `pg_dump -Fc` backups encrypted with `AES-256-GCM` (`BACKUP_ENCRYPTION_KEY`), `SHA-256` digests, `BackupPolicy` (`BKP-DAILY-0200`, `30`-day default retention, `CHECK (retention_days BETWEEN 7 AND 3650)`), and audited `BackupJob` history.
- **Isolated Restore Verification Drills:** `pnpm backup:drill` and `POST /api/v1/security/backups/restore-drill` decrypt `.dump.enc`, verify archive integrity via `pg_restore` into an isolated temporary database (`moffice_restore_verify_*`), validate schema table and organization/user row counts (`>= 20` tables, `>= 1` org, `>= 1` user), drop the temporary database, and record `VERIFIED` status.

---

## 8. Phase 20 Production Hardening, Maintenance Mode & Data Hygiene Controls

- **Startup & Seed Fail-Safes:** `apiEnvSchema` (`packages/validation`) blocks `DEMO_MODE=true` when `DEPLOYMENT_ENV` is `staging` or `production`. `database/seeds/seed.ts` skips dev users and disables auto-activation when `DEPLOYMENT_ENV` is non-development or `PROD_SEED_NO_DEV_USERS=true`, and `database/seeds/demo-103.ts` aborts outside development.
- **Standalone Worker & Metrics Access:** Scheduled backups and BullMQ processing execute on a dedicated `worker` instance (`apps/api/dist/worker.js`, Redis lock `backup:daily:scheduler:lock`). `GET /api/v1/health/prometheus` enforces `Authorization: Bearer <METRICS_SCRAPE_TOKEN>` whenever `METRICS_SCRAPE_TOKEN` is configured and is denied externally at Nginx.
- **Global Maintenance Mode (`MaintenanceModeGuard`):** Persisted in `system_configs` (`platform.maintenance_mode`), cached cleanly for 5s in Redis, audited in `audit_logs` + `security_events`, and rejects ordinary traffic with `503 SYSTEM_MAINTENANCE_ACTIVE` while preserving `/api/v1/health*`, `/api/v1/auth/*`, `/api/v1/admin/operations*`, `/api/v1/security*`, and `SUPER_ADMIN` / `IT_ADMIN` access.
- **Demo/Test Rejection in Production Import (`scripts/prod-import.mjs`):** Hard-fails (`PROD_IMPORT_REJECT_DEMO`, `PROD_IMPORT_DIRTY_DB`) if any source file or target DB contains synthetic/demo/dev accounts or circular manager graphs.
- **Phase 13 Vehicle Privacy & Integrity Controls (`M09`):** Enforces zero default employee GPS collection (`gps_tracking_enabled = false`, zero coordinate columns collected), masks driver `licenseNumber` for non-manage/non-assign callers (e.g., `AUDITOR`), guards concurrent bookings with sorted transactional `pg_advisory_xact_lock`, and rejects negative mileage or backward odometer readings via both Zod validation and PostgreSQL `CHECK` constraints (`odometer_km >= 0`, `end_odometer_km >= start_odometer_km`, `distance_km >= 0`).

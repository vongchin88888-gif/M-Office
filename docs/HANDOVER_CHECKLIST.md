# Production Handover & Go-Live Readiness Checklist

> [!CAUTION]
> **RELEASE GATE STATUS: `NOT PRODUCTION-READY / BLOCKED`**  
> M-Office codebase, security hardening, container architecture, monitoring/alerting configs, operational CLIs, and manuals are complete through Phase 20, **subject to external LHSE customer prerequisites listed in Section 2**. Go-Live MUST remain blocked until every critical gate below passes with authentic evidence.

---

## 1. Completed Engineering & Operational Artifacts (Ready in Repository)

- [x] **Environment Separation:** `.env.staging.example`, `.env.production.example`, Zod startup guards (`DEPLOYMENT_ENV=staging|production` blocks `DEMO_MODE=true` & dev secrets), `API_RUNTIME_ROLE` (`api|worker|all`).
- [x] **Isolated Production Containers:** `infrastructure/compose/docker-compose.production.yml` (`internal_net` with `internal: true`, `edge_net`, `lan_biometric_net`), `infrastructure/docker/api.Dockerfile` (includes `postgresql16-client`), `infrastructure/nginx/production.conf` (HTTPS TLS 1.2/1.3, HSTS, edge rate limiting, SSE tuning, internal metrics protection).
- [x] **Monitoring & Log Rotation:** `infrastructure/monitoring/prometheus.yml`, `alert-rules.yml`, `logrotate-moffice`, bearer-protected `GET /api/v1/health/prometheus`, and `pnpm ops:monitor`.
- [x] **Dedicated Background Worker & Automated Backups:** `apps/api/dist/worker.js` running BullMQ processors + Redis-locked `BackupService` automated scheduler (`BACKUP_SCHEDULER_ENABLED=true`).
- [x] **Operations Console & Maintenance Mode:** `/admin/operations`, `GET /api/v1/health/maintenance`, global `MaintenanceModeGuard` (`503 SYSTEM_MAINTENANCE_ACTIVE`), and global UI Maintenance Banner.
- [x] **Production Bootstrapping & Data Import CLIs:**
  - `pnpm ops:bootstrap -- --confirm-bootstrap` (0 dev accounts, 0 demo employees, clean audit event).
  - `pnpm ops:migrate -- --confirm` (pre-migration readiness & schema validation).
  - `pnpm ops:import -- --source-dir <dir>` (dry-run by default; hard-rejects `DEMO-EMP-*`, `DEV-EMP-*`, `.demo.invalid`, `.local.invalid`, `dev.*`, and circular managers).
  - `pnpm ops:rollback -- --backup <jobCode> --confirm-restore` (`SHA-256` + `AES-256-GCM` verified rollback).
- [x] **Documentation & Lao Manuals:** [ADMIN_MANUAL_LO.md](./manuals/ADMIN_MANUAL_LO.md), [USER_MANUAL_LO.md](./manuals/USER_MANUAL_LO.md), [BACKUP_DISASTER_RECOVERY.md](./BACKUP_DISASTER_RECOVERY.md), [TROUBLESHOOTING.md](./TROUBLESHOOTING.md), [UAT_CHECKLIST.md](./UAT_CHECKLIST.md), [TRAINING_GUIDE.md](./TRAINING_GUIDE.md).

---

## 2. Mandatory External Production Go-Live Gates (Currently `BLOCKED / PENDING`)

| Gate | Requirement | Current State | Required Action Before Go-Live |
| --- | --- | --- | --- |
| **G1** | Infrastructure Provisioning (Linux host, Docker, TLS certs, private PostgreSQL/Redis/MinIO, SMTP) | **NOT EXECUTED ON PROD HOST** | Provision server, deploy `docker-compose.production.yml`, issue signed TLS cert, verify `pnpm ops:monitor` passes. |
| **G2** | Clean Admin Bootstrap (`demo=0`, `dev=0`) | **PENDING PROD DB** | Initialize fresh production PostgreSQL DB via `pnpm ops:migrate -- --confirm` + `pnpm ops:bootstrap -- --confirm-bootstrap`. |
| **G3** | Authorized LHSE Data Package (5 Depts, 103 Employees, Schedules, PINs, Matrix) | **AWAITING HR PACKAGE** | Deliver signed CSV/JSON package -> run `pnpm ops:import` dry-run -> verify clean -> run `--apply --approval-ref <REF>`. |
| **G4** | ZKTeco K50 (`LHSE-FSCAN.008`) Physical LAN Validation | **`PENDING_PHYSICAL_TEST`** | Authorize real device in `/attendance/devices`, verify live LAN punch ingestion & clock drift. |
| **G5** | Automated Encrypted Backup + Restore Drill on Production Data | **PENDING PROD HOST** | Execute `pnpm backup:run` & `pnpm backup:drill` on real production database and verify `VERIFIED` status. |
| **G6** | Formal 5-Department UAT Sign-Off (`docs/UAT_CHECKLIST.md`) | **PENDING SIGN-OFF** | Complete UAT across all 5 LHSE departments + HR, IT, Audit, and Executive signatures. |
| **G7** | Phased Domain Scope Decision (`M04` Leave, `M08` Assets, `M09` Vehicles) | **AWAITING `OPEN_QUESTIONS.md`** | Confirm management acknowledgement that `M04`/`M08`/`M09` remain disabled / staged pending business rule resolution. |

# docs/DEPLOYMENT.md — Infrastructure Topology, Environment Audit & Operations

---

## 1. Target Production & Staging Architecture (Docker Compose + Nginx)

```text
Internet / LHSE Intranet
        │ (HTTPS 443 / HTTP->HTTPS 80)
   ┌────▼─────┐
   │  nginx   │  TLS termination, HSTS/CSP, SSE proxy (proxy_buffering off)
   └─┬──────┬─┘
     │      └──────────────────────┐
┌────▼────┐                 ┌──────▼──────┐
│   web   │ (Next.js)       │     api     │ (NestJS Modular Monolith)
└─────────┘                 └─┬──┬────┬───┘
                              │  │    │
       ┌──────────────────────┘  │    └──────────────────┐
  ┌────▼─────┐            ┌──────▼──────┐         ┌──────▼──────┐
  │ postgres │ (PG 16)    │    redis    │         │    minio    │ (Private S3)
  └──────────┘            └──────▲──────┘         └──────▲──────┘
                                 │                       │
                            ┌────┴───────────────────────┴────┐
                            │   worker (BullMQ Jobs & Sync)   │
                            └─────────────────────────────────┘
```

### Key Nginx & Runtime Rules
- SSE endpoint `/api/v1/sse/` sets `proxy_buffering off;`, `proxy_cache off;`, and extended read timeouts.
- All containers run with non-root users, health checks, and internal bridge networks; PostgreSQL, Redis, and MinIO are **never** exposed publicly on production hosts.

---

## 2. Environment Variable Catalog (`.env.example` Blueprint)

*No real secrets or production credentials are stored in repository files.*

| Variable | Component | Purpose |
| --- | --- | --- |
| `NODE_ENV` | All | `development` \| `test` \| `production` |
| `TZ` | API / Worker | `Asia/Vientiane` |
| `WEB_PORT` / `API_PORT` | Web / API | Default dev ports `3010` / `4010` (avoiding host `3000`/`4000`) |
| `NEXT_PUBLIC_API_URL` | Web | Public/proxy base API URL |
| `DATABASE_URL` | API / Worker | PostgreSQL connection string (`moffice_dev` locally) |
| `REDIS_URL` | API / Worker | Redis connection URI |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | API | 256-bit+ signing secrets |
| `DEVICE_CREDENTIAL_KEY` | API / Worker | 32-byte AES-256-GCM key for ZKTeco `comm_key` encryption |
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` | API / Worker | Private S3/MinIO object storage configuration |
| `STORAGE_DRIVER` | API / Worker | `s3` (production/Docker) \| `local-dev` (temporary fallback if Docker/MinIO unavailable locally) |
| `DEMO_MODE` / `SEED_DEMO_DATA` | API / Seed | Must be `false` in production; explicitly `true` only for isolated demo instances |

---

## 3. Backup, Restore & Maintenance (`Asia/Vientiane`)

- **Database Backups:** Automated `pg_dump` (custom format) scheduled off-hours (e.g., `02:00 Asia/Vientiane`) with encrypted off-host/S3 retention + periodic restore drills.
- **Object Storage Backups:** Versioned private S3 bucket replication / snapshot synced with PostgreSQL backups so `file_objects` metadata matches stored objects.
- **Migrations:** Forward-only versioned Prisma migrations executed during maintenance or zero-downtime release gates; destructive schema resets strictly forbidden on non-empty environments.

---

## 4. Verified Local Host Environment Audit (2026-11-26)

Observed on the current Windows development host (`C:\M-Office`):

| Item | Observed Status | Operational Impact & Action Needed |
| --- | --- | --- |
| **Node.js / npm / pnpm** | `v24.22.1` / `11.19.1` / `pnpm 10.12.1` (installed in `%APPDATA%\npm`) | Workspace monorepo ready (add `%APPDATA%\npm` to system `PATH` if calling `pnpm` in new shells) |
| **Python** | `3.15.2` | Available for verification/automation scripts |
| **PostgreSQL** | `psql 16.15` at `C:\Users\Pc\pgsql\pgsql\bin`; port `5432` listening | Isolated `moffice_dev` database created and migrated (`20261126071711_init_foundation`) |
| **Redis** | Port `6379` listening (`+PONG`) | Verified live with BullMQ foundation queue & readiness endpoint |
| **Google Chrome** | Installed (`C:\Program Files\Google\Chrome\Application\chrome.exe`), **remote debugging inactive** | Browser agent blocked (`DevToolsActivePort` missing) until Chrome remote debugging is enabled at `chrome://inspect/#remote-debugging` |
| **Git** | **Not installed / not on PATH** | Required by project rules; install Git for Windows to commit history |
| **Docker** | **Not installed / not on PATH** | Needed to run `docker compose` (MinIO, Nginx, isolated containers) locally; `docker-compose.yml` & Dockerfiles authored but not executed locally |
| **Host Ports `3000`, `4000`** | **Already listening** (unrelated host processes) | M-Office local dev configured on non-conflicting ports (`3010` Web / `4010` API / `4020` Attendance Gateway) |

---

## 5. Phase 19 Production Security, Pool Sizing & Encrypted Backup Operations

- **Environment Variables & Pool Sizing:** Configure strong CSPRNG values outside dev for `BACKUP_ENCRYPTION_KEY` (required non-default in production for `AES-256-GCM` database archive encryption), set `SWAGGER_ENABLED=false` in production (default off when `NODE_ENV=production`), set `API_RATE_LIMIT_MAX` / `EXPORT_RATE_LIMIT_MAX` (`600` / `60` defaults), and configure Prisma pool parameters on `DATABASE_URL` (`?schema=public&connection_limit=30&pool_timeout=20`) to support concurrent dashboard and workflow traffic without transaction pool starvation.
- **Nginx HTTPS & Edge Rate Limiting (`infrastructure/nginx/default.conf`):** Includes `limit_req_zone` rules (`auth_limit`, `api_limit`), `proxy_hide_header X-Powered-By`, and a production TLS 1.2/1.3 HTTPS server block template with HSTS for reverse-proxy termination.
- **Backup & Restore Verification Commands:**
  - `pnpm backup:run` (`node scripts/backup-restore.mjs backup`): Creates an encrypted `AES-256-GCM` PostgreSQL archive (`pg_dump -Fc`), verifies `SHA-256` checksum, enforces retention pruning, and logs to `backup_jobs`.
  - `pnpm backup:drill` (`node scripts/backup-restore.mjs drill`): Produces a fresh encrypted archive, decrypts and runs `pg_restore` into an isolated temporary database (`moffice_restore_verify_*`), validates core schema/row integrity, drops the temporary DB, and records `VERIFIED` audit proof.

---

## 6. Phase 20 Staging & Production Deployment Architecture

- **Environment Separation:**
  - Use [`.env.staging.example`](../.env.staging.example) for Staging UAT and [`.env.production.example`](../.env.production.example) for Production (`NODE_ENV=production`, `DEPLOYMENT_ENV=staging|production`, `DEMO_MODE=false`, `SEED_DEMO_DATA=false`, `SWAGGER_ENABLED=false`). Startup Zod validation rejects enabling `DEMO_MODE` outside `development`.
- **Production Container Stack ([`docker-compose.production.yml`](../infrastructure/compose/docker-compose.production.yml)):**
  - `internal_net` (`internal: true`) isolates PostgreSQL, Redis, MinIO, dedicated BullMQ/backup `worker` (`API_RUNTIME_ROLE=worker`, `node dist/worker.js`, `BACKUP_SCHEDULER_ENABLED=true`), and `prometheus`.
  - `edge_net` connects `nginx` ([`infrastructure/nginx/production.conf`](../infrastructure/nginx/production.conf) with TLS 1.2/1.3, HSTS, rate-limit zones, SSE proxy configuration, and internal-only `/api/v1/health/prometheus`) to `web` and `api` (`API_RUNTIME_ROLE=api`).
  - `lan_biometric_net` isolates `attendance-gateway` on the authorized office LAN for ZKTeco K50 (`LHSE-FSCAN.008`).
- **Prometheus, Alerting & Log Rotation (`infrastructure/monitoring/`):**
  - [`prometheus.yml`](../infrastructure/monitoring/prometheus.yml) & [`alert-rules.yml`](../infrastructure/monitoring/alert-rules.yml) scrape bearer-protected `GET /api/v1/health/prometheus` (`METRICS_SCRAPE_TOKEN`) and alert on API downtime, 5xx spikes, Redis/DB outage, and failed BullMQ queues.
  - [`logrotate-moffice`](../infrastructure/monitoring/logrotate-moffice) rotates reverse-proxy and archive logs daily (`30` days retained).
- **Operational CLIs & Runbooks:**
  - `pnpm ops:migrate -- --confirm` (`scripts/prod-migrate.mjs`): Verifies DB connectivity, applies Prisma migrations safely, checks demo/dev cleanliness, and validates backup directory readiness.
  - `pnpm ops:bootstrap -- --confirm-bootstrap` (`scripts/prod-bootstrap.mjs`): Initializes baseline roles/permissions + one production `SUPER_ADMIN` with **zero** `dev.*` accounts or demo records.
  - `pnpm ops:import -- --source-dir <path>` (`scripts/prod-import.mjs`): Dry-run by default; validates & atomically imports the 5 LHSE departments, 103 employees, positions, manager hierarchy, ZKTeco PIN mappings, approved schedules, staged leave policies, and approval matrix while **rejecting any demo markers**.
  - `pnpm ops:rollback -- --backup <jobCode> --confirm-restore` (`scripts/prod-rollback.mjs`): Restores a checksum-verified `AES-256-GCM` backup archive.
  - `pnpm ops:monitor` (`scripts/health-monitor.mjs`): Executes DB, migration, Redis, BullMQ, device fleet, and backup readiness telemetry sweep.
- **Additional Documentation:**
  - [Lao Admin Manual](./manuals/ADMIN_MANUAL_LO.md) | [Lao User Manual](./manuals/USER_MANUAL_LO.md) | [Backup & DR Manual](./BACKUP_DISASTER_RECOVERY.md) | [Troubleshooting](./TROUBLESHOOTING.md) | [UAT Checklist](./UAT_CHECKLIST.md) | [Training Guide](./TRAINING_GUIDE.md) | [Handover Checklist](./HANDOVER_CHECKLIST.md)

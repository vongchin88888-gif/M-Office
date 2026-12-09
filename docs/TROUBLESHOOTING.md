# Troubleshooting & Incident Response Guide

**Audience:** LHSE IT Administrators, Infrastructure Operators, and Support Desk.

---

## 1. Quick Triage Commands

```bash
# Run comprehensive DB, Redis, migration, queue, backup & hygiene sweep
pnpm ops:monitor

# Check public health & maintenance status
curl -fsS https://<moffice-domain>/api/v1/health
curl -fsS https://<moffice-domain>/api/v1/health/ready
curl -fsS https://<moffice-domain>/api/v1/health/maintenance

# Inspect Docker Compose logs
docker compose -f infrastructure/compose/docker-compose.production.yml logs --tail=200 api worker nginx attendance-gateway
```

---

## 2. Common Issues & Resolution Runbooks

### 2.1 Users See `503 SYSTEM_MAINTENANCE_ACTIVE` or Top Maintenance Banner
- **Cause:** Global Maintenance Mode is enabled in `system_configs` (`platform.maintenance_mode`).
- **Resolution:**
  1. Sign in as `SUPER_ADMIN` or `IT_ADMIN` (`/login` and `/admin/operations` remain accessible during Maintenance Mode).
  2. Open **Admin -> Operations & Maintenance (`/admin/operations`)**.
  3. Click **Disable Maintenance Mode** (or call `PATCH /api/v1/admin/operations/maintenance` with `{"enabled": false}`).

### 2.2 API Readiness Fails (`/api/v1/health/ready` returns `503`)
- **Check `dependencies` JSON:**
  - `database: "error"` -> Verify `postgres` container health, network `internal_net`, and `DATABASE_URL` credentials/pool exhaustion (`connection_limit=30&pool_timeout=20`).
  - `redis: "error"` -> Verify `redis` container is running and `REDIS_PASSWORD` / `REDIS_URL` match `.env`.
  - `storage: "error"` -> Verify `minio` service (`S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, bucket `moffice-private` exists) or local volume permissions if using `local-private`.

### 2.3 ZKTeco K50 (`LHSE-FSCAN.008`) Not Syncing / Punches Quarantined
- **Gateway Offline / TCP Timeout:**
  - Confirm `attendance-gateway` sits on the authorized internal VLAN (`lan_biometric_net`) with TCP port `4370` reachable to the K50 terminal.
  - Check device `connectionMode` in `/attendance/devices`: must not remain `MOCK` for live collection, and physical compatibility gate must be authorized once verified.
  - Check `/attendance/devices` **Queue & Failed Records**: punches recorded while API was down remain queued in `.gateway-queue` with automatic backoff replay once connectivity resumes.
- **Clock Drift Alert or `401`/`409` Nonce Replay:**
  - Synchronize terminal NTP/time to `Asia/Vientiane` (`clockDriftThresholdSec = 60` default).
  - Verify `ATTENDANCE_GATEWAY_TOKEN` matches between `api` and `attendance-gateway` and clock skew between containers is `<= 5s`.
- **Punches Missing From Employee Timesheet (in Quarantine):**
  - Open `/attendance/devices` -> **Unknown User Quarantine** -> map the biometric terminal `PIN (deviceUserId)` to the employee in `device-mappings`, then click **Resolve & Promote**.

### 2.4 BullMQ Background Jobs Stuck (`notifications`, `approvals`, `tasks`, `reports`)
- **Symptoms:** Pending reports stay `QUEUED`/`PROCESSING`, approval SLA reminders stop firing, or email notifications do not deliver.
- **Checks:**
  1. Confirm the **`worker`** container is running (`API_RUNTIME_ROLE=worker`) and NOT crashed.
  2. Inspect `/admin/operations` BullMQ queue counters (`waiting`, `active`, `failed`).
  3. For report export failures in `/reports`, inspect the job error detail and re-trigger retry after fixing SMTP or MinIO permissions.

### 2.5 Account Lockout (`423`) or CSRF (`403`) on Login / Form Submit
- **423 Account Locked:** Triggered after repeated failed password attempts (`RATE_LIMIT_LOGIN_MAX` / lockout threshold). A `SUPER_ADMIN` or `IT_ADMIN` can unlock immediately from `/admin/users`.
- **403 CSRF Mismatch:** Ensure clients send `x-csrf-token` matching `moffice_csrf` cookie, Nginx passes `X-Forwarded-Proto https` so `COOKIE_SECURE=true` cookies attach properly, and `CORS_ALLOWED_ORIGINS` matches exact `https://<domain>`.

### 2.6 Database Performance Degradation / Slow Queries
- Run query execution plan diagnostic:
  ```bash
  pnpm db:explain
  ```
- Inspect PostgreSQL active locks/queries:
  ```sql
  SELECT pid, now() - query_start AS duration, state, wait_event_type, left(query, 120)
  FROM pg_stat_activity
  WHERE datname = current_database() AND state <> 'idle'
  ORDER BY duration DESC;
  ```

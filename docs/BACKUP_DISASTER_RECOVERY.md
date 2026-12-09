# Backup, Retention, and Disaster Recovery Manual (`BKP` / `DR`)

**System:** M-Office Enterprise Digital Office System (LHSE)  
**Scope:** PostgreSQL 16 database, Private Object Storage (MinIO / S3), Redis ephemeral state, ZKTeco persistent gateway queue, and TLS/environment secrets.

---

## 1. Recovery Objectives & Backup Architecture

| Asset Tier | Backup Mechanism | RPO Target | RTO Target | Encryption & Retention |
| --- | --- | --- | --- | --- |
| **PostgreSQL 16 (`moffice_prod`)** | `pg_dump -Fc` encrypted via `BackupService` / `scripts/backup-restore.mjs` | `<= 24 hours` (scheduled daily `BKP-DAILY-0200`) or `<= 15 min` when WAL archiving is enabled externally | `<= 2 hours` (verified automated `pg_restore` drill) | `AES-256-GCM` (`BACKUP_ENCRYPTION_KEY`) + `SHA-256` manifest; `30` days default retention (`7..3650` DB-enforced constraint) |
| **Private Object Storage (`minio`)** | Bucket versioning + encrypted daily snapshot sync to off-box / off-site storage | `<= 24 hours` (or continuous bucket replication) | `<= 4 hours` | Server/disk encryption + IAM least privilege |
| **ZKTeco Gateway Queue (`.gateway-queue`)** | Atomic local JSONL disk persistence + auto-replay | `0` punches once polled | Automatic retry on API reconnect | Mounted persistent Docker volume (`gateway_queue_data`) |
| **Configuration & Secrets (`.env`, TLS keys)** | Offline encrypted vault kept by IT Lead | Zero drift (versioned per release) | `<= 30 minutes` | Stored outside source control (`chmod 600`) |

---

## 2. Automated Worker Scheduler & Storage Locations

- In `infrastructure/compose/docker-compose.production.yml`, ONLY the dedicated **`worker`** container runs with `API_RUNTIME_ROLE=worker` and `BACKUP_SCHEDULER_ENABLED=true`.
- `BackupService` acquires a Redis distributed lock (`backup:daily:scheduler:lock`, 20-minute TTL) every 15 minutes and checks `backup_policies` (`isEnabled = true` and due since `lastRunAtUtc`).
- Archives are stored under `BACKUP_STORAGE_DIR` (e.g. `/var/backups/moffice`) with naming pattern `BKP-YYYYMMDDHHMMSS-XXXX.dump.enc` and companion checksum/metadata persisted in `backup_jobs`.

---

## 3. Standard Backup & Verification Procedures

### 3.1 Manual Encrypted Backup (CLI or UI)
- **Web UI:** Navigate to `/security` (`M14`) -> **Backups & Restore Verification** -> click **Run Encrypted Backup**.
- **CLI (from API/Worker container or host):**
  ```bash
  pnpm backup:run
  ```
- Confirm exit code `0`, JSON output showing `status: "COMPLETED"`, non-empty `checksumSha256`, and `encryptionAlg: "AES-256-GCM"`.

### 3.2 Automated Isolated Restore Verification Drill
- Execute weekly (and before every major release):
  ```bash
  pnpm backup:drill
  ```
- What it validates automatically:
  1. Takes a fresh encrypted backup (`.dump.enc`) and verifies file size + `SHA-256`.
  2. Decrypts with `BACKUP_ENCRYPTION_KEY` into a temporary stream.
  3. Creates isolated DB `moffice_restore_verify_<timestamp>`.
  4. Runs `pg_restore --no-owner --no-privileges` and asserts `>= 20` tables, `>= 1` `Organization`, and `>= 1` `User`.
  5. Drops the temporary DB and marks `backup_jobs.status = 'VERIFIED'`, `restoreVerified = true`.

---

## 4. Disaster Recovery & Point-in-Time Rollback Procedure

### Scenario A: Failed Application Upgrade / Schema Migration Rollback
1. **Enable Maintenance Mode** cleanly before modifying state:
   - Via `/admin/operations` UI or API `PATCH /api/v1/admin/operations/maintenance` (`{"enabled": true}`).
2. **Inspect available verified backups:**
   ```bash
   pnpm ops:rollback -- --list
   ```
3. **Stop write traffic (`api` and `worker`) and restore target archive:**
   ```bash
   docker compose -f infrastructure/compose/docker-compose.production.yml stop api worker attendance-gateway
   pnpm ops:rollback -- --backup BKP-YYYYMMDDHHMMSS-XXXX --confirm-restore
   ```
   - `prod-rollback.mjs` verifies the stored `SHA-256` checksum, decrypts `AES-256-GCM`, drops & recreates or restores cleanly with `--clean --if-exists --no-owner --no-privileges`, verifies table count, and records an immutable `RESTORE_DRILL` / rollback event.
4. **Redeploy previous container image tag** (`IMAGE_TAG=<previous_tag>`), start containers, run `pnpm ops:monitor`, verify `/api/v1/health/ready`, and **disable Maintenance Mode**.

### Scenario B: Complete Server / Host Loss
1. Provision replacement Linux server (`Ubuntu 22.04/24.04` or `RHEL 9`), Docker Engine + Compose v2, Nginx/TLS certificates, and firewall rules.
2. Restore `.env` from IT encrypted vault (`DEMO_MODE=false`, original `BACKUP_ENCRYPTION_KEY`, `DEVICE_CREDENTIAL_KEY`, newly rotated JWT/cookie secrets if host compromise suspected).
3. Start `postgres`, `redis`, and `minio` containers only; restore MinIO object storage bucket data from off-site snapshot.
4. Restore PostgreSQL archive via `pnpm ops:rollback -- --backup <latest-verified-job> --confirm-restore`.
5. Run `pnpm ops:migrate -- --confirm` (if code is same/newer) and bring up `api`, `worker`, `web`, `attendance-gateway`, `nginx`, `prometheus`.
6. Verify `pnpm ops:monitor` passes and run a quick login + PDF attachment check + `/attendance/devices` ping before notifying LHSE management.

---

## 5. Pre-Deployment Rollback Readiness Checklist
- [ ] Fresh `pnpm backup:drill` executed immediately before `pnpm ops:migrate -- --confirm`.
- [ ] Off-site copy of `.dump.enc` + `BACKUP_ENCRYPTION_KEY` + checksum confirmed outside primary host.
- [ ] Previous Docker image tag verified cached/available for fast switchback.

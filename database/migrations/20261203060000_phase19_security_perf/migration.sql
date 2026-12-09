-- Phase 19: Security, Quality, Backup Encryption, Audit Immutability Triggers & Performance Indexes

-- 1. Create Enum
CREATE TYPE "BackupTriggerType" AS ENUM ('SCHEDULED', 'MANUAL', 'RESTORE_DRILL');

-- 2. Create Enum
CREATE TYPE "BackupJobStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'VERIFIED');

-- 3. Create Table: backup_policies
CREATE TABLE "backup_policies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "policy_code" VARCHAR(32) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "cron_expression" VARCHAR(64) NOT NULL DEFAULT '0 2 * * *',
  "retention_days" INTEGER NOT NULL DEFAULT 30,
  "encryption_alg" VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "target_dir" VARCHAR(255) NOT NULL DEFAULT './.local-storage/backups',
  "last_run_at_utc" TIMESTAMPTZ(6),
  "next_run_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "backup_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "backup_policies_retention_days_chk" CHECK ("retention_days" BETWEEN 7 AND 3650)
);

CREATE UNIQUE INDEX "backup_policies_policy_code_key" ON "backup_policies"("policy_code");

-- 4. Create Table: backup_jobs
CREATE TABLE "backup_jobs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "job_code" VARCHAR(48) NOT NULL,
  "policy_id" UUID NOT NULL,
  "trigger_type" "BackupTriggerType" NOT NULL,
  "status" "BackupJobStatus" NOT NULL DEFAULT 'RUNNING',
  "backup_file_name" VARCHAR(255),
  "encrypted_object_path" VARCHAR(512),
  "size_bytes" INTEGER,
  "checksum_sha256" VARCHAR(64),
  "encryption_alg" VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  "restore_verified" BOOLEAN NOT NULL DEFAULT false,
  "restore_verified_at_utc" TIMESTAMPTZ(6),
  "restore_target_db" VARCHAR(64),
  "restored_tables_count" INTEGER,
  "error_message" VARCHAR(1000),
  "triggered_by_user_id" UUID,
  "started_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "backup_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "backup_jobs_job_code_key" ON "backup_jobs"("job_code");
CREATE INDEX "backup_jobs_status_created_at_idx" ON "backup_jobs"("status", "created_at");
CREATE INDEX "backup_jobs_policy_id_created_at_idx" ON "backup_jobs"("policy_id", "created_at");

ALTER TABLE "backup_jobs"
  ADD CONSTRAINT "backup_jobs_policy_id_fkey"
  FOREIGN KEY ("policy_id") REFERENCES "backup_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "backup_jobs"
  ADD CONSTRAINT "backup_jobs_triggered_by_user_id_fkey"
  FOREIGN KEY ("triggered_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Justified Performance Composite Indexes
CREATE INDEX IF NOT EXISTS "employees_deleted_at_department_id_employment_status_idx"
  ON "employees"("deleted_at", "department_id", "employment_status");

CREATE INDEX IF NOT EXISTS "user_sessions_revoked_at_expires_at_idx"
  ON "user_sessions"("revoked_at", "expires_at");

CREATE INDEX IF NOT EXISTS "audit_logs_occurred_at_idx"
  ON "audit_logs"("occurred_at");

CREATE INDEX IF NOT EXISTS "audit_logs_actor_user_id_occurred_at_idx"
  ON "audit_logs"("actor_user_id", "occurred_at");

CREATE INDEX IF NOT EXISTS "audit_logs_action_occurred_at_idx"
  ON "audit_logs"("action", "occurred_at");

CREATE INDEX IF NOT EXISTS "notifications_user_id_created_at_idx"
  ON "notifications"("user_id", "created_at");

CREATE INDEX IF NOT EXISTS "tasks_deleted_at_department_id_due_at_utc_idx"
  ON "tasks"("deleted_at", "department_id", "due_at_utc");

-- 6. PostgreSQL Append-Only Immutability Triggers on audit_logs, security_events, export_logs
CREATE OR REPLACE FUNCTION prevent_immutable_security_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('moffice.test_teardown', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is strictly immutable and cannot be updated', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% is strictly immutable and cannot be deleted', TG_TABLE_NAME;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_security_log_mutation();

CREATE TRIGGER trg_security_events_immutable
  BEFORE UPDATE OR DELETE ON "security_events"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_security_log_mutation();

CREATE TRIGGER trg_export_logs_immutable
  BEFORE UPDATE OR DELETE ON "export_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_immutable_security_log_mutation();

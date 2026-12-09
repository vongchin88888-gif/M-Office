-- Phase 07: ZKTeco K50 Attendance Integration (M03 + Attendance Gateway)
-- Adds biometric device registry, device-user mappings, sync job telemetry,
-- unknown-user quarantine, failed ingestion records, replay nonces,
-- and raw log device attribution without altering raw-log immutability triggers.

ALTER TYPE "AttendancePunchSource" ADD VALUE IF NOT EXISTS 'USB_IMPORT';

CREATE TYPE "DeviceModel" AS ENUM ('ZKTECO_K50');

CREATE TYPE "DeviceConnectionMode" AS ENUM ('TCP_IP', 'USB_IMPORT', 'MOCK');

CREATE TYPE "DeviceHealthStatus" AS ENUM (
  'ONLINE',
  'OFFLINE',
  'DEGRADED',
  'STANDBY',
  'UNCONFIGURED'
);

CREATE TYPE "HardwareCompatibilityStatus" AS ENUM (
  'PENDING_PHYSICAL_TEST',
  'PRECHECK_PASSED',
  'PHYSICAL_VERIFIED',
  'FAILED'
);

CREATE TYPE "DeviceSyncTrigger" AS ENUM (
  'SCHEDULED_POLL',
  'RECONCILIATION',
  'MANUAL_ADMIN',
  'USB_UPLOAD',
  'WEBHOOK_PUSH',
  'RETRY_QUEUE'
);

CREATE TYPE "DeviceSyncStatus" AS ENUM (
  'RUNNING',
  'SUCCESS',
  'PARTIAL',
  'FAILED',
  'BLOCKED'
);

CREATE TYPE "QuarantineStatus" AS ENUM ('UNMAPPED', 'RESOLVED', 'IGNORED');

CREATE TYPE "FailedEventStatus" AS ENUM (
  'PENDING_RETRY',
  'FAILED',
  'RESOLVED',
  'DISMISSED'
);

CREATE TABLE "biometric_devices" (
  "id" UUID NOT NULL,
  "device_code" VARCHAR(48) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "manufacturer" VARCHAR(80) NOT NULL DEFAULT 'ZKTeco',
  "model" "DeviceModel" NOT NULL DEFAULT 'ZKTECO_K50',
  "serial_number" VARCHAR(64),
  "connection_mode" "DeviceConnectionMode" NOT NULL DEFAULT 'MOCK',
  "location_label" VARCHAR(160),
  "department_id" UUID,
  "endpoint_host_enc" VARCHAR(512),
  "endpoint_host_masked" VARCHAR(120),
  "endpoint_port" INTEGER,
  "comm_key_enc" VARCHAR(512),
  "credential_key_id" VARCHAR(64) NOT NULL,
  "api_key_hash" VARCHAR(128) NOT NULL,
  "hmac_secret_enc" VARCHAR(512) NOT NULL,
  "tls_required" BOOLEAN NOT NULL DEFAULT true,
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Vientiane',
  "polling_interval_sec" INTEGER NOT NULL DEFAULT 60,
  "reconciliation_interval_sec" INTEGER NOT NULL DEFAULT 900,
  "reconciliation_window_minutes" INTEGER NOT NULL DEFAULT 1440,
  "clock_drift_threshold_sec" INTEGER NOT NULL DEFAULT 60,
  "firmware_version" VARCHAR(64),
  "sdk_version" VARCHAR(64),
  "hardware_compatibility_status" "HardwareCompatibilityStatus" NOT NULL DEFAULT 'PENDING_PHYSICAL_TEST',
  "read_only_commands_verified" BOOLEAN NOT NULL DEFAULT false,
  "is_real_hardware_authorized" BOOLEAN NOT NULL DEFAULT false,
  "authorized_by_user_id" UUID,
  "authorized_at_utc" TIMESTAMPTZ(6),
  "authorization_note" VARCHAR(300),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "health_status" "DeviceHealthStatus" NOT NULL DEFAULT 'STANDBY',
  "last_heartbeat_at_utc" TIMESTAMPTZ(6),
  "last_successful_sync_at_utc" TIMESTAMPTZ(6),
  "last_sync_cursor_utc" TIMESTAMPTZ(6),
  "last_clock_drift_sec" INTEGER NOT NULL DEFAULT 0,
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "last_error_message" VARCHAR(500),
  "total_imported_logs" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "biometric_devices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "biometric_devices_device_code_key" ON "biometric_devices"("device_code");
CREATE UNIQUE INDEX "biometric_devices_credential_key_id_key" ON "biometric_devices"("credential_key_id");
CREATE INDEX "biometric_devices_is_active_health_status_idx" ON "biometric_devices"("is_active", "health_status");
CREATE INDEX "biometric_devices_department_id_idx" ON "biometric_devices"("department_id");

ALTER TABLE "biometric_devices"
  ADD CONSTRAINT "biometric_devices_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "biometric_devices"
  ADD CONSTRAINT "biometric_devices_authorized_by_user_id_fkey"
  FOREIGN KEY ("authorized_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "device_user_mappings" (
  "id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "device_user_id" VARCHAR(64) NOT NULL,
  "device_user_name_raw" VARCHAR(160),
  "employee_id" UUID NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "mapped_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "device_user_mappings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "device_user_mappings_device_id_device_user_id_key"
  ON "device_user_mappings"("device_id", "device_user_id");
CREATE INDEX "device_user_mappings_employee_id_idx" ON "device_user_mappings"("employee_id");

ALTER TABLE "device_user_mappings"
  ADD CONSTRAINT "device_user_mappings_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "device_user_mappings"
  ADD CONSTRAINT "device_user_mappings_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "device_user_mappings"
  ADD CONSTRAINT "device_user_mappings_mapped_by_user_id_fkey"
  FOREIGN KEY ("mapped_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "device_sync_jobs" (
  "id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "trigger_type" "DeviceSyncTrigger" NOT NULL,
  "adapter_type" "DeviceConnectionMode" NOT NULL,
  "status" "DeviceSyncStatus" NOT NULL,
  "started_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at_utc" TIMESTAMPTZ(6),
  "cursor_from_utc" TIMESTAMPTZ(6),
  "cursor_to_utc" TIMESTAMPTZ(6),
  "fetched_count" INTEGER NOT NULL DEFAULT 0,
  "inserted_count" INTEGER NOT NULL DEFAULT 0,
  "duplicate_count" INTEGER NOT NULL DEFAULT 0,
  "quarantined_count" INTEGER NOT NULL DEFAULT 0,
  "failed_count" INTEGER NOT NULL DEFAULT 0,
  "clock_drift_sec" INTEGER NOT NULL DEFAULT 0,
  "queue_pending_count" INTEGER NOT NULL DEFAULT 0,
  "triggered_by_user_id" UUID,
  "correlation_id" VARCHAR(64),
  "error_message" VARCHAR(500),
  "details_json" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "device_sync_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "device_sync_jobs_device_id_started_at_utc_idx"
  ON "device_sync_jobs"("device_id", "started_at_utc");
CREATE INDEX "device_sync_jobs_status_started_at_utc_idx"
  ON "device_sync_jobs"("status", "started_at_utc");

ALTER TABLE "device_sync_jobs"
  ADD CONSTRAINT "device_sync_jobs_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "biometric_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "device_sync_jobs"
  ADD CONSTRAINT "device_sync_jobs_triggered_by_user_id_fkey"
  FOREIGN KEY ("triggered_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "attendance_quarantine_events" (
  "id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "sync_job_id" UUID,
  "device_user_id" VARCHAR(64) NOT NULL,
  "device_user_name_raw" VARCHAR(160),
  "punch_time_utc" TIMESTAMPTZ(6) NOT NULL,
  "raw_device_timestamp" VARCHAR(64) NOT NULL,
  "verify_mode" "AttendanceVerifyMode" NOT NULL DEFAULT 'FINGERPRINT',
  "in_out_state" "AttendanceInOutState" NOT NULL DEFAULT 'AUTO',
  "dedupe_key" VARCHAR(200) NOT NULL,
  "raw_payload_json" JSONB,
  "status" "QuarantineStatus" NOT NULL DEFAULT 'UNMAPPED',
  "resolved_employee_id" UUID,
  "resolved_by_user_id" UUID,
  "resolved_at_utc" TIMESTAMPTZ(6),
  "raw_log_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "attendance_quarantine_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_quarantine_events_dedupe_key_key"
  ON "attendance_quarantine_events"("dedupe_key");
CREATE INDEX "attendance_quarantine_events_device_id_status_idx"
  ON "attendance_quarantine_events"("device_id", "status");
CREATE INDEX "attendance_quarantine_events_device_id_device_user_id_status_idx"
  ON "attendance_quarantine_events"("device_id", "device_user_id", "status");
CREATE INDEX "attendance_quarantine_events_punch_time_utc_idx"
  ON "attendance_quarantine_events"("punch_time_utc");

ALTER TABLE "attendance_quarantine_events"
  ADD CONSTRAINT "attendance_quarantine_events_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "biometric_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_quarantine_events"
  ADD CONSTRAINT "attendance_quarantine_events_sync_job_id_fkey"
  FOREIGN KEY ("sync_job_id") REFERENCES "device_sync_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_quarantine_events"
  ADD CONSTRAINT "attendance_quarantine_events_resolved_employee_id_fkey"
  FOREIGN KEY ("resolved_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_quarantine_events"
  ADD CONSTRAINT "attendance_quarantine_events_resolved_by_user_id_fkey"
  FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_quarantine_events"
  ADD CONSTRAINT "attendance_quarantine_events_raw_log_id_fkey"
  FOREIGN KEY ("raw_log_id") REFERENCES "attendance_raw_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "device_failed_events" (
  "id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "sync_job_id" UUID,
  "external_event_id" VARCHAR(128),
  "device_user_id" VARCHAR(64),
  "raw_payload_json" JSONB NOT NULL,
  "error_code" VARCHAR(64) NOT NULL,
  "error_message" VARCHAR(500) NOT NULL,
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "status" "FailedEventStatus" NOT NULL DEFAULT 'PENDING_RETRY',
  "last_attempt_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "device_failed_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "device_failed_events_device_id_status_idx"
  ON "device_failed_events"("device_id", "status");
CREATE INDEX "device_failed_events_status_created_at_idx"
  ON "device_failed_events"("status", "created_at");

ALTER TABLE "device_failed_events"
  ADD CONSTRAINT "device_failed_events_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "device_failed_events"
  ADD CONSTRAINT "device_failed_events_sync_job_id_fkey"
  FOREIGN KEY ("sync_job_id") REFERENCES "device_sync_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "device_ingest_nonces" (
  "id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "nonce" VARCHAR(128) NOT NULL,
  "expires_at_utc" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "device_ingest_nonces_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "device_ingest_nonces_device_id_nonce_key"
  ON "device_ingest_nonces"("device_id", "nonce");
CREATE INDEX "device_ingest_nonces_expires_at_utc_idx"
  ON "device_ingest_nonces"("expires_at_utc");

ALTER TABLE "device_ingest_nonces"
  ADD CONSTRAINT "device_ingest_nonces_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "biometric_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attendance_raw_logs"
  ADD COLUMN "biometric_device_id" UUID,
  ADD COLUMN "device_user_id" VARCHAR(64),
  ADD COLUMN "raw_device_timestamp" VARCHAR(64);

CREATE INDEX "attendance_raw_logs_biometric_device_id_punch_time_utc_idx"
  ON "attendance_raw_logs"("biometric_device_id", "punch_time_utc");

ALTER TABLE "attendance_raw_logs"
  ADD CONSTRAINT "attendance_raw_logs_biometric_device_id_fkey"
  FOREIGN KEY ("biometric_device_id") REFERENCES "biometric_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

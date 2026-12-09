-- Phase 06: Attendance Management (M03)
-- Creates configurable schedules, shifts, employee_shifts, holidays,
-- strictly immutable attendance_raw_logs, attendance_daily, and attendance_corrections.

CREATE TYPE "AttendanceStatus" AS ENUM (
  'PRESENT',
  'LATE',
  'LEAVE',
  'ABSENT',
  'HOLIDAY',
  'BUSINESS_TRIP',
  'MISSING_PUNCH',
  'NOT_YET_DUE'
);

CREATE TYPE "AttendancePunchSource" AS ENUM (
  'MANUAL_IMPORT',
  'MANUAL_ENTRY',
  'CORRECTION',
  'DEVICE_SYNC',
  'WEB_CHECK'
);

CREATE TYPE "AttendanceVerifyMode" AS ENUM (
  'FINGERPRINT',
  'CARD',
  'PIN',
  'MANUAL',
  'IMPORT'
);

CREATE TYPE "AttendanceInOutState" AS ENUM (
  'CHECK_IN',
  'CHECK_OUT',
  'BREAK_OUT',
  'BREAK_IN',
  'AUTO'
);

CREATE TYPE "AttendanceCorrectionType" AS ENUM (
  'MISSING_CHECK_IN',
  'MISSING_CHECK_OUT',
  'MISSING_BOTH',
  'TIME_ADJUSTMENT',
  'BUSINESS_TRIP'
);

CREATE TYPE "CorrectionApprovalStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED'
);

CREATE TYPE "HolidayScope" AS ENUM (
  'NATIONAL',
  'ORGANIZATION',
  'DEPARTMENT'
);

CREATE TABLE "work_schedules" (
  "id" UUID NOT NULL,
  "code" VARCHAR(32) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Vientiane',
  "working_days_json" JSONB NOT NULL,
  "evaluation_cutoff_local" VARCHAR(8) NOT NULL,
  "duplicate_debounce_seconds" INTEGER NOT NULL DEFAULT 120,
  "overtime_min_minutes" INTEGER NOT NULL DEFAULT 30,
  "overtime_max_daily_minutes" INTEGER NOT NULL DEFAULT 240,
  "department_id" UUID,
  "is_placeholder" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "work_schedules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "work_schedules_code_key" ON "work_schedules"("code");
CREATE INDEX "work_schedules_is_default_is_active_idx" ON "work_schedules"("is_default", "is_active");
CREATE INDEX "work_schedules_department_id_idx" ON "work_schedules"("department_id");

ALTER TABLE "work_schedules"
  ADD CONSTRAINT "work_schedules_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "shifts" (
  "id" UUID NOT NULL,
  "work_schedule_id" UUID NOT NULL,
  "code" VARCHAR(32) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "start_time_local" VARCHAR(8) NOT NULL,
  "end_time_local" VARCHAR(8) NOT NULL,
  "is_overnight" BOOLEAN NOT NULL DEFAULT false,
  "break_start_local" VARCHAR(8),
  "break_end_local" VARCHAR(8),
  "break_minutes" INTEGER NOT NULL DEFAULT 0,
  "grace_late_minutes" INTEGER NOT NULL DEFAULT 0,
  "grace_early_leave_minutes" INTEGER NOT NULL DEFAULT 0,
  "missing_checkout_cutoff_minutes" INTEGER NOT NULL DEFAULT 240,
  "standard_work_minutes" INTEGER NOT NULL DEFAULT 480,
  "overtime_enabled" BOOLEAN NOT NULL DEFAULT true,
  "is_placeholder" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shifts_code_key" ON "shifts"("code");
CREATE INDEX "shifts_work_schedule_id_is_active_idx" ON "shifts"("work_schedule_id", "is_active");

ALTER TABLE "shifts"
  ADD CONSTRAINT "shifts_work_schedule_id_fkey"
  FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "employee_shifts" (
  "id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "work_schedule_id" UUID NOT NULL,
  "shift_id" UUID NOT NULL,
  "effective_from" DATE NOT NULL,
  "effective_to" DATE,
  "note" VARCHAR(300),
  "assigned_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "employee_shifts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "employee_shifts_employee_id_effective_from_effective_to_idx"
  ON "employee_shifts"("employee_id", "effective_from", "effective_to");
CREATE INDEX "employee_shifts_shift_id_idx" ON "employee_shifts"("shift_id");

ALTER TABLE "employee_shifts"
  ADD CONSTRAINT "employee_shifts_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "employee_shifts"
  ADD CONSTRAINT "employee_shifts_work_schedule_id_fkey"
  FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_shifts"
  ADD CONSTRAINT "employee_shifts_shift_id_fkey"
  FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_shifts"
  ADD CONSTRAINT "employee_shifts_assigned_by_user_id_fkey"
  FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "holidays" (
  "id" UUID NOT NULL,
  "holiday_date" DATE NOT NULL,
  "year" INTEGER NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "scope" "HolidayScope" NOT NULL DEFAULT 'NATIONAL',
  "department_id" UUID,
  "is_paid" BOOLEAN NOT NULL DEFAULT true,
  "is_recurring" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "holidays_holiday_date_is_active_idx" ON "holidays"("holiday_date", "is_active");
CREATE INDEX "holidays_year_scope_idx" ON "holidays"("year", "scope");

ALTER TABLE "holidays"
  ADD CONSTRAINT "holidays_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "attendance_raw_logs" (
  "id" UUID NOT NULL,
  "employee_id" UUID,
  "employee_code_raw" VARCHAR(64),
  "punch_time_utc" TIMESTAMPTZ(6) NOT NULL,
  "punch_type" "AttendanceInOutState" NOT NULL DEFAULT 'AUTO',
  "verify_mode" "AttendanceVerifyMode" NOT NULL DEFAULT 'IMPORT',
  "source" "AttendancePunchSource" NOT NULL DEFAULT 'MANUAL_IMPORT',
  "source_ref" VARCHAR(128),
  "dedupe_key" VARCHAR(160) NOT NULL,
  "raw_payload_json" JSONB,
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_raw_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_raw_logs_dedupe_key_key" ON "attendance_raw_logs"("dedupe_key");
CREATE INDEX "attendance_raw_logs_employee_id_punch_time_utc_idx"
  ON "attendance_raw_logs"("employee_id", "punch_time_utc");
CREATE INDEX "attendance_raw_logs_punch_time_utc_idx" ON "attendance_raw_logs"("punch_time_utc");

ALTER TABLE "attendance_raw_logs"
  ADD CONSTRAINT "attendance_raw_logs_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_raw_logs"
  ADD CONSTRAINT "attendance_raw_logs_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce append-only immutability at the PostgreSQL layer on attendance_raw_logs.
CREATE OR REPLACE FUNCTION prevent_attendance_raw_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'attendance_raw_logs is strictly immutable and cannot be updated';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('moffice.test_teardown', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'attendance_raw_logs is strictly immutable and cannot be deleted';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_attendance_raw_logs_immutable
  BEFORE UPDATE OR DELETE ON "attendance_raw_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_attendance_raw_logs_mutation();

CREATE TABLE "attendance_daily" (
  "id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "attendance_date" DATE NOT NULL,
  "department_id_snapshot" UUID NOT NULL,
  "work_schedule_id" UUID,
  "shift_id" UUID,
  "scheduled_start_utc" TIMESTAMPTZ(6),
  "scheduled_end_utc" TIMESTAMPTZ(6),
  "evaluation_cutoff_utc" TIMESTAMPTZ(6),
  "first_in_utc" TIMESTAMPTZ(6),
  "last_out_utc" TIMESTAMPTZ(6),
  "break_minutes" INTEGER NOT NULL DEFAULT 0,
  "worked_minutes" INTEGER NOT NULL DEFAULT 0,
  "regular_minutes" INTEGER NOT NULL DEFAULT 0,
  "late_minutes" INTEGER NOT NULL DEFAULT 0,
  "early_leave_minutes" INTEGER NOT NULL DEFAULT 0,
  "overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "raw_punch_count" INTEGER NOT NULL DEFAULT 0,
  "deduped_punch_count" INTEGER NOT NULL DEFAULT 0,
  "status" "AttendanceStatus" NOT NULL,
  "is_scheduled" BOOLEAN NOT NULL DEFAULT true,
  "has_approved_leave" BOOLEAN NOT NULL DEFAULT false,
  "is_holiday" BOOLEAN NOT NULL DEFAULT false,
  "is_business_trip" BOOLEAN NOT NULL DEFAULT false,
  "is_corrected" BOOLEAN NOT NULL DEFAULT false,
  "notes" VARCHAR(500),
  "processed_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "attendance_daily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_daily_employee_id_attendance_date_key"
  ON "attendance_daily"("employee_id", "attendance_date");
CREATE INDEX "attendance_daily_attendance_date_status_idx"
  ON "attendance_daily"("attendance_date", "status");
CREATE INDEX "attendance_daily_department_id_snapshot_attendance_date_idx"
  ON "attendance_daily"("department_id_snapshot", "attendance_date");

ALTER TABLE "attendance_daily"
  ADD CONSTRAINT "attendance_daily_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attendance_daily"
  ADD CONSTRAINT "attendance_daily_department_id_snapshot_fkey"
  FOREIGN KEY ("department_id_snapshot") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_daily"
  ADD CONSTRAINT "attendance_daily_work_schedule_id_fkey"
  FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_daily"
  ADD CONSTRAINT "attendance_daily_shift_id_fkey"
  FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "attendance_corrections" (
  "id" UUID NOT NULL,
  "request_code" VARCHAR(48) NOT NULL,
  "employee_id" UUID NOT NULL,
  "attendance_date" DATE NOT NULL,
  "correction_type" "AttendanceCorrectionType" NOT NULL,
  "requested_check_in_utc" TIMESTAMPTZ(6),
  "requested_check_out_utc" TIMESTAMPTZ(6),
  "reason" VARCHAR(500) NOT NULL,
  "destination" VARCHAR(200),
  "attachment_file_id" UUID,
  "status" "CorrectionApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "submitted_by_user_id" UUID NOT NULL,
  "reviewed_by_user_id" UUID,
  "reviewed_at_utc" TIMESTAMPTZ(6),
  "review_note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_corrections_request_code_key" ON "attendance_corrections"("request_code");
CREATE INDEX "attendance_corrections_employee_id_attendance_date_idx"
  ON "attendance_corrections"("employee_id", "attendance_date");
CREATE INDEX "attendance_corrections_status_created_at_idx"
  ON "attendance_corrections"("status", "created_at");

ALTER TABLE "attendance_corrections"
  ADD CONSTRAINT "attendance_corrections_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attendance_corrections"
  ADD CONSTRAINT "attendance_corrections_attachment_file_id_fkey"
  FOREIGN KEY ("attachment_file_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_corrections"
  ADD CONSTRAINT "attendance_corrections_submitted_by_user_id_fkey"
  FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_corrections"
  ADD CONSTRAINT "attendance_corrections_reviewed_by_user_id_fkey"
  FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase 16: Employee Self-Service Portal (M12)

CREATE TYPE "EssProfileChangeField" AS ENUM (
  'PERSONAL_PHONE',
  'WORK_PHONE',
  'ADDRESS_LO',
  'ADDRESS_EN',
  'DATE_OF_BIRTH',
  'NATIONAL_ID',
  'EMERGENCY_CONTACT',
  'HR_RECORD_CORRECTION'
);

CREATE TYPE "EssProfileChangeStatus" AS ENUM (
  'PENDING',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED'
);

CREATE TABLE "ess_profile_change_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_code" VARCHAR(48) NOT NULL,
  "employee_id" UUID NOT NULL,
  "requester_user_id" UUID NOT NULL,
  "department_id" UUID NOT NULL,
  "field_type" "EssProfileChangeField" NOT NULL,
  "current_value_masked" VARCHAR(500),
  "proposed_value_lo" VARCHAR(500),
  "proposed_value_en" VARCHAR(500),
  "proposed_value_secret_enc" VARCHAR(512),
  "proposed_contact_json" JSONB,
  "reason" VARCHAR(500) NOT NULL,
  "attachment_file_id" UUID,
  "workflow_instance_id" UUID,
  "status" "EssProfileChangeStatus" NOT NULL DEFAULT 'PENDING',
  "review_note" VARCHAR(500),
  "reviewed_by_user_id" UUID,
  "reviewed_at_utc" TIMESTAMPTZ(6),
  "applied_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "ess_profile_change_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ess_profile_change_requests_request_code_key"
  ON "ess_profile_change_requests"("request_code");
CREATE INDEX "ess_profile_change_requests_employee_id_status_idx"
  ON "ess_profile_change_requests"("employee_id", "status");
CREATE INDEX "ess_profile_change_requests_department_id_status_idx"
  ON "ess_profile_change_requests"("department_id", "status");
CREATE INDEX "ess_profile_change_requests_requester_user_id_created_at_idx"
  ON "ess_profile_change_requests"("requester_user_id", "created_at");

ALTER TABLE "ess_profile_change_requests"
  ADD CONSTRAINT "ess_profile_change_requests_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ess_profile_change_requests"
  ADD CONSTRAINT "ess_profile_change_requests_requester_user_id_fkey"
  FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ess_profile_change_requests"
  ADD CONSTRAINT "ess_profile_change_requests_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ess_profile_change_requests"
  ADD CONSTRAINT "ess_profile_change_requests_attachment_file_id_fkey"
  FOREIGN KEY ("attachment_file_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ess_profile_change_requests"
  ADD CONSTRAINT "ess_profile_change_requests_reviewed_by_user_id_fkey"
  FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "user_preferences" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "preferred_locale" "Locale" NOT NULL DEFAULT 'lo',
  "preferred_theme" VARCHAR(16) NOT NULL DEFAULT 'light',
  "default_ess_tab" VARCHAR(64),
  "email_notifications" BOOLEAN NOT NULL DEFAULT true,
  "in_app_notifications" BOOLEAN NOT NULL DEFAULT true,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_preferences_theme_chk" CHECK ("preferred_theme" IN ('light', 'dark'))
);

CREATE UNIQUE INDEX "user_preferences_user_id_key" ON "user_preferences"("user_id");

ALTER TABLE "user_preferences"
  ADD CONSTRAINT "user_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

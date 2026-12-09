-- Phase 18: Reports and Analytics Center (M13)

CREATE TYPE "ReportFormat" AS ENUM (
  'XLSX',
  'PDF'
);

CREATE TYPE "ReportJobStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED'
);

CREATE TYPE "ReportScheduleFrequency" AS ENUM (
  'DAILY',
  'WEEKLY',
  'MONTHLY'
);

CREATE TABLE "report_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(64) NOT NULL,
  "module_code" VARCHAR(16) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "description_lo" VARCHAR(500) NOT NULL,
  "description_en" VARCHAR(500) NOT NULL,
  "required_permission" VARCHAR(96) NOT NULL,
  "secondary_permission" VARCHAR(96),
  "available_columns_json" JSONB NOT NULL,
  "default_columns_json" JSONB NOT NULL,
  "default_sort_by" VARCHAR(64) NOT NULL DEFAULT 'date',
  "default_sort_dir" VARCHAR(8) NOT NULL DEFAULT 'desc',
  "default_group_by" VARCHAR(64),
  "is_implemented" BOOLEAN NOT NULL DEFAULT true,
  "pending_open_questions_json" JSONB,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "run_count" INTEGER NOT NULL DEFAULT 0,
  "last_run_at_utc" TIMESTAMPTZ(6),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "report_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "report_templates_code_key" ON "report_templates"("code");
CREATE INDEX "report_templates_module_code_is_active_idx" ON "report_templates"("module_code", "is_active");
CREATE INDEX "report_templates_run_count_idx" ON "report_templates"("run_count");

CREATE TABLE "report_schedules" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "schedule_code" VARCHAR(48) NOT NULL,
  "template_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "department_scope_id" UUID,
  "title_lo" VARCHAR(200) NOT NULL,
  "title_en" VARCHAR(200) NOT NULL,
  "frequency" "ReportScheduleFrequency" NOT NULL,
  "day_of_week" INTEGER,
  "day_of_month" INTEGER,
  "time_local" VARCHAR(8) NOT NULL DEFAULT '08:00',
  "format" "ReportFormat" NOT NULL DEFAULT 'XLSX',
  "locale" "Locale" NOT NULL DEFAULT 'lo',
  "filters_json" JSONB,
  "selected_columns_json" JSONB,
  "group_by" VARCHAR(64),
  "sort_by" VARCHAR(64),
  "sort_dir" VARCHAR(8),
  "recipient_user_ids_json" JSONB NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_run_at_utc" TIMESTAMPTZ(6),
  "next_run_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "report_schedules_day_of_week_chk" CHECK ("day_of_week" IS NULL OR ("day_of_week" BETWEEN 0 AND 6)),
  CONSTRAINT "report_schedules_day_of_month_chk" CHECK ("day_of_month" IS NULL OR ("day_of_month" BETWEEN 1 AND 28))
);

CREATE UNIQUE INDEX "report_schedules_schedule_code_key" ON "report_schedules"("schedule_code");
CREATE INDEX "report_schedules_is_active_next_run_at_utc_idx" ON "report_schedules"("is_active", "next_run_at_utc");
CREATE INDEX "report_schedules_owner_user_id_is_active_idx" ON "report_schedules"("owner_user_id", "is_active");

ALTER TABLE "report_schedules"
  ADD CONSTRAINT "report_schedules_template_id_fkey"
  FOREIGN KEY ("template_id") REFERENCES "report_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_schedules"
  ADD CONSTRAINT "report_schedules_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_schedules"
  ADD CONSTRAINT "report_schedules_department_scope_id_fkey"
  FOREIGN KEY ("department_scope_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "report_export_jobs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "job_code" VARCHAR(48) NOT NULL,
  "template_id" UUID NOT NULL,
  "schedule_id" UUID,
  "requested_by_user_id" UUID NOT NULL,
  "format" "ReportFormat" NOT NULL,
  "locale" "Locale" NOT NULL DEFAULT 'lo',
  "is_background" BOOLEAN NOT NULL DEFAULT false,
  "filters_json" JSONB,
  "selected_columns_json" JSONB,
  "group_by" VARCHAR(64),
  "sort_by" VARCHAR(64),
  "sort_dir" VARCHAR(8),
  "status" "ReportJobStatus" NOT NULL DEFAULT 'PENDING',
  "total_rows" INTEGER NOT NULL DEFAULT 0,
  "file_object_id" UUID,
  "export_log_id" UUID,
  "error_message" VARCHAR(1000),
  "started_at_utc" TIMESTAMPTZ(6),
  "completed_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "report_export_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "report_export_jobs_job_code_key" ON "report_export_jobs"("job_code");
CREATE INDEX "report_export_jobs_requested_by_user_id_created_at_idx" ON "report_export_jobs"("requested_by_user_id", "created_at");
CREATE INDEX "report_export_jobs_status_created_at_idx" ON "report_export_jobs"("status", "created_at");
CREATE INDEX "report_export_jobs_template_id_created_at_idx" ON "report_export_jobs"("template_id", "created_at");

ALTER TABLE "report_export_jobs"
  ADD CONSTRAINT "report_export_jobs_template_id_fkey"
  FOREIGN KEY ("template_id") REFERENCES "report_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_export_jobs"
  ADD CONSTRAINT "report_export_jobs_schedule_id_fkey"
  FOREIGN KEY ("schedule_id") REFERENCES "report_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "report_export_jobs"
  ADD CONSTRAINT "report_export_jobs_requested_by_user_id_fkey"
  FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_export_jobs"
  ADD CONSTRAINT "report_export_jobs_file_object_id_fkey"
  FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "report_export_jobs"
  ADD CONSTRAINT "report_export_jobs_export_log_id_fkey"
  FOREIGN KEY ("export_log_id") REFERENCES "export_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

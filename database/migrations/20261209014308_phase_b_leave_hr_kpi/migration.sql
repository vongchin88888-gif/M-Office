-- CreateEnum
CREATE TYPE "LeaveAccrualMode" AS ENUM ('UPFRONT_ANNUAL', 'MONTHLY_PRO_RATA', 'UNLIMITED');

-- CreateEnum
CREATE TYPE "LeavePortion" AS ENUM ('FULL', 'AM', 'PM');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveLedgerTxType" AS ENUM ('GRANT', 'CARRYOVER', 'ACCRUAL', 'RESERVE', 'RELEASE_RESERVE', 'DEDUCT', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "KpiCycleStatus" AS ENUM ('DRAFT', 'OPEN', 'REVIEWING', 'CLOSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EmployeeKpiReviewStatus" AS ENUM ('DRAFT', 'SELF_SUBMITTED', 'MANAGER_REVIEWED', 'PENDING_APPROVAL', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "KpiMetricCategory" AS ENUM ('OPERATIONAL', 'STRATEGIC', 'COMPLIANCE', 'ATTENDANCE_QUALITY', 'DEVELOPMENT');

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name_lo" VARCHAR(160) NOT NULL,
    "name_en" VARCHAR(160) NOT NULL,
    "description_lo" VARCHAR(500),
    "description_en" VARCHAR(500),
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "allow_half_day" BOOLEAN NOT NULL DEFAULT true,
    "is_deductible" BOOLEAN NOT NULL DEFAULT true,
    "requires_attachment" BOOLEAN NOT NULL DEFAULT false,
    "attachment_required_after_days" INTEGER,
    "default_annual_quota_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "max_carryover_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrual_mode" "LeaveAccrualMode" NOT NULL DEFAULT 'UPFRONT_ANNUAL',
    "min_advance_days" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_placeholder" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policies" (
    "id" UUID NOT NULL,
    "code" VARCHAR(48) NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "department_id" UUID,
    "name_lo" VARCHAR(200) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "annual_quota_days" DECIMAL(6,2) NOT NULL,
    "accrual_mode" "LeaveAccrualMode" NOT NULL DEFAULT 'UPFRONT_ANNUAL',
    "max_carryover_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "min_tenure_months" INTEGER NOT NULL DEFAULT 0,
    "requires_attachment_after_days" INTEGER,
    "effective_from_year" INTEGER NOT NULL DEFAULT 2026,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balances" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "entitled_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "carried_over_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "accrued_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "adjusted_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "pending_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "used_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance_ledger" (
    "id" UUID NOT NULL,
    "leave_balance_id" UUID NOT NULL,
    "leave_request_id" UUID,
    "tx_type" "LeaveLedgerTxType" NOT NULL,
    "delta_days" DECIMAL(7,2) NOT NULL,
    "balance_after_days" DECIMAL(7,2) NOT NULL,
    "reason" VARCHAR(400) NOT NULL,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_balance_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "request_code" VARCHAR(32) NOT NULL,
    "employee_id" UUID NOT NULL,
    "requester_user_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "start_date_local" VARCHAR(10) NOT NULL,
    "end_date_local" VARCHAR(10) NOT NULL,
    "start_portion" "LeavePortion" NOT NULL DEFAULT 'FULL',
    "end_portion" "LeavePortion" NOT NULL DEFAULT 'FULL',
    "total_days" DECIMAL(6,2) NOT NULL,
    "reason_lo" VARCHAR(500) NOT NULL,
    "reason_en" VARCHAR(500) NOT NULL,
    "delegate_employee_id" UUID,
    "handover_notes" VARCHAR(1000),
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "workflow_instance_id" UUID,
    "submitted_at_utc" TIMESTAMPTZ(6),
    "decided_at_utc" TIMESTAMPTZ(6),
    "cancelled_at_utc" TIMESTAMPTZ(6),
    "cancelled_by_user_id" UUID,
    "cancellation_reason" VARCHAR(400),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request_attachments" (
    "id" UUID NOT NULL,
    "leave_request_id" UUID NOT NULL,
    "file_object_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_request_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_cycles" (
    "id" UUID NOT NULL,
    "cycle_code" VARCHAR(32) NOT NULL,
    "year" INTEGER NOT NULL,
    "name_lo" VARCHAR(200) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "start_date_local" VARCHAR(10) NOT NULL,
    "end_date_local" VARCHAR(10) NOT NULL,
    "status" "KpiCycleStatus" NOT NULL DEFAULT 'DRAFT',
    "department_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kpi_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_metric_templates" (
    "id" UUID NOT NULL,
    "cycle_id" UUID NOT NULL,
    "code" VARCHAR(48) NOT NULL,
    "title_lo" VARCHAR(200) NOT NULL,
    "title_en" VARCHAR(200) NOT NULL,
    "description_lo" VARCHAR(500),
    "description_en" VARCHAR(500),
    "category" "KpiMetricCategory" NOT NULL DEFAULT 'OPERATIONAL',
    "weight_pct" DECIMAL(5,2) NOT NULL,
    "target_value" DECIMAL(12,2) NOT NULL,
    "unit_label" VARCHAR(48) NOT NULL DEFAULT '%',
    "department_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kpi_metric_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_evaluations" (
    "id" UUID NOT NULL,
    "evaluation_code" VARCHAR(32) NOT NULL,
    "cycle_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "reviewer_employee_id" UUID,
    "status" "EmployeeKpiReviewStatus" NOT NULL DEFAULT 'DRAFT',
    "self_total_score" DECIMAL(5,2),
    "final_total_score" DECIMAL(5,2),
    "rating_band" VARCHAR(24),
    "employee_comment" VARCHAR(1000),
    "manager_comment" VARCHAR(1000),
    "hr_comment" VARCHAR(1000),
    "workflow_instance_id" UUID,
    "submitted_at_utc" TIMESTAMPTZ(6),
    "reviewed_at_utc" TIMESTAMPTZ(6),
    "completed_at_utc" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kpi_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_evaluation_items" (
    "id" UUID NOT NULL,
    "evaluation_id" UUID NOT NULL,
    "template_id" UUID,
    "title_lo" VARCHAR(200) NOT NULL,
    "title_en" VARCHAR(200) NOT NULL,
    "category" "KpiMetricCategory" NOT NULL DEFAULT 'OPERATIONAL',
    "weight_pct" DECIMAL(5,2) NOT NULL,
    "target_value" DECIMAL(12,2) NOT NULL,
    "unit_label" VARCHAR(48) NOT NULL DEFAULT '%',
    "self_actual_value" DECIMAL(12,2),
    "self_score" DECIMAL(5,2),
    "manager_actual_value" DECIMAL(12,2),
    "manager_score" DECIMAL(5,2),
    "notes" VARCHAR(500),
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "kpi_evaluation_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_code_key" ON "leave_types"("code");

-- CreateIndex
CREATE INDEX "leave_types_is_active_sort_order_idx" ON "leave_types"("is_active", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policies_code_key" ON "leave_policies"("code");

-- CreateIndex
CREATE INDEX "leave_policies_leave_type_id_department_id_is_active_idx" ON "leave_policies"("leave_type_id", "department_id", "is_active");

-- CreateIndex
CREATE INDEX "leave_balances_year_leave_type_id_idx" ON "leave_balances"("year", "leave_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balances_employee_id_leave_type_id_year_key" ON "leave_balances"("employee_id", "leave_type_id", "year");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_leave_balance_id_created_at_idx" ON "leave_balance_ledger"("leave_balance_id", "created_at");

-- CreateIndex
CREATE INDEX "leave_balance_ledger_leave_request_id_idx" ON "leave_balance_ledger"("leave_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_requests_request_code_key" ON "leave_requests"("request_code");

-- CreateIndex
CREATE INDEX "leave_requests_employee_id_status_start_date_local_end_date_idx" ON "leave_requests"("employee_id", "status", "start_date_local", "end_date_local");

-- CreateIndex
CREATE INDEX "leave_requests_department_id_status_start_date_local_idx" ON "leave_requests"("department_id", "status", "start_date_local");

-- CreateIndex
CREATE INDEX "leave_requests_workflow_instance_id_idx" ON "leave_requests"("workflow_instance_id");

-- CreateIndex
CREATE INDEX "leave_requests_deleted_at_created_at_idx" ON "leave_requests"("deleted_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_attachments_leave_request_id_file_object_id_key" ON "leave_request_attachments"("leave_request_id", "file_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_cycles_cycle_code_key" ON "kpi_cycles"("cycle_code");

-- CreateIndex
CREATE INDEX "kpi_cycles_year_status_idx" ON "kpi_cycles"("year", "status");

-- CreateIndex
CREATE INDEX "kpi_metric_templates_cycle_id_is_active_idx" ON "kpi_metric_templates"("cycle_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_metric_templates_cycle_id_code_key" ON "kpi_metric_templates"("cycle_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_evaluations_evaluation_code_key" ON "kpi_evaluations"("evaluation_code");

-- CreateIndex
CREATE INDEX "kpi_evaluations_department_id_status_idx" ON "kpi_evaluations"("department_id", "status");

-- CreateIndex
CREATE INDEX "kpi_evaluations_workflow_instance_id_idx" ON "kpi_evaluations"("workflow_instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_evaluations_cycle_id_employee_id_key" ON "kpi_evaluations"("cycle_id", "employee_id");

-- CreateIndex
CREATE INDEX "kpi_evaluation_items_evaluation_id_sort_order_idx" ON "kpi_evaluation_items"("evaluation_id", "sort_order");

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_ledger" ADD CONSTRAINT "leave_balance_ledger_leave_balance_id_fkey" FOREIGN KEY ("leave_balance_id") REFERENCES "leave_balances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_ledger" ADD CONSTRAINT "leave_balance_ledger_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance_ledger" ADD CONSTRAINT "leave_balance_ledger_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_requester_user_id_fkey" FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_delegate_employee_id_fkey" FOREIGN KEY ("delegate_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_workflow_instance_id_fkey" FOREIGN KEY ("workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_attachments" ADD CONSTRAINT "leave_request_attachments_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_attachments" ADD CONSTRAINT "leave_request_attachments_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_cycles" ADD CONSTRAINT "kpi_cycles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_cycles" ADD CONSTRAINT "kpi_cycles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_metric_templates" ADD CONSTRAINT "kpi_metric_templates_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "kpi_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_metric_templates" ADD CONSTRAINT "kpi_metric_templates_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluations" ADD CONSTRAINT "kpi_evaluations_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "kpi_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluations" ADD CONSTRAINT "kpi_evaluations_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluations" ADD CONSTRAINT "kpi_evaluations_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluations" ADD CONSTRAINT "kpi_evaluations_reviewer_employee_id_fkey" FOREIGN KEY ("reviewer_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluations" ADD CONSTRAINT "kpi_evaluations_workflow_instance_id_fkey" FOREIGN KEY ("workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluation_items" ADD CONSTRAINT "kpi_evaluation_items_evaluation_id_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "kpi_evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_evaluation_items" ADD CONSTRAINT "kpi_evaluation_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "kpi_metric_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase B PostgreSQL Integrity CHECK Constraints
ALTER TABLE "leave_types"
  ADD CONSTRAINT "chk_leave_types_quotas_nonneg" CHECK ("default_annual_quota_days" >= 0 AND "max_carryover_days" >= 0 AND "min_advance_days" >= 0),
  ADD CONSTRAINT "chk_leave_types_attachment_days" CHECK ("attachment_required_after_days" IS NULL OR "attachment_required_after_days" >= 1);

ALTER TABLE "leave_policies"
  ADD CONSTRAINT "chk_leave_policies_bounds" CHECK ("annual_quota_days" >= 0 AND "max_carryover_days" >= 0 AND "min_tenure_months" >= 0 AND "effective_from_year" BETWEEN 2020 AND 2100),
  ADD CONSTRAINT "chk_leave_policies_attachment_days" CHECK ("requires_attachment_after_days" IS NULL OR "requires_attachment_after_days" >= 1);

ALTER TABLE "leave_balances"
  ADD CONSTRAINT "chk_leave_balances_nonneg" CHECK ("year" BETWEEN 2020 AND 2100 AND "entitled_days" >= 0 AND "carried_over_days" >= 0 AND "accrued_days" >= 0 AND "pending_days" >= 0 AND "used_days" >= 0);

ALTER TABLE "leave_requests"
  ADD CONSTRAINT "chk_leave_requests_dates" CHECK ("end_date_local" >= "start_date_local" AND "total_days" > 0 AND "start_date_local" ~ '^\d{4}-\d{2}-\d{2}$' AND "end_date_local" ~ '^\d{4}-\d{2}-\d{2}$');

ALTER TABLE "kpi_cycles"
  ADD CONSTRAINT "chk_kpi_cycles_dates" CHECK ("year" BETWEEN 2020 AND 2100 AND "end_date_local" >= "start_date_local" AND "start_date_local" ~ '^\d{4}-\d{2}-\d{2}$' AND "end_date_local" ~ '^\d{4}-\d{2}-\d{2}$');

ALTER TABLE "kpi_metric_templates"
  ADD CONSTRAINT "chk_kpi_metric_templates_bounds" CHECK ("weight_pct" > 0 AND "weight_pct" <= 100 AND "target_value" >= 0);

ALTER TABLE "kpi_evaluations"
  ADD CONSTRAINT "chk_kpi_evaluations_scores" CHECK (("self_total_score" IS NULL OR ("self_total_score" >= 0 AND "self_total_score" <= 100)) AND ("final_total_score" IS NULL OR ("final_total_score" >= 0 AND "final_total_score" <= 100)));

ALTER TABLE "kpi_evaluation_items"
  ADD CONSTRAINT "chk_kpi_evaluation_items_bounds" CHECK ("weight_pct" > 0 AND "weight_pct" <= 100 AND "target_value" >= 0 AND ("self_score" IS NULL OR ("self_score" >= 0 AND "self_score" <= 100)) AND ("manager_score" IS NULL OR ("manager_score" >= 0 AND "manager_score" <= 100)));

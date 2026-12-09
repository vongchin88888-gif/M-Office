-- Additive Phase B Completion Migration (Leave Entitlements, Holiday Calendars, Policy Approval & Overtime Management)

-- CreateEnum
CREATE TYPE "LeaveEntitlementStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "OvertimeRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OvertimeCategory" AS ENUM ('WEEKDAY_AFTER_SHIFT', 'WEEKEND_OFF_DAY', 'PUBLIC_HOLIDAY', 'UNSPECIFIED');

-- AlterEnum
ALTER TYPE "LeaveLedgerTxType" ADD VALUE IF NOT EXISTS 'EXPIRE';
ALTER TYPE "LeaveLedgerTxType" ADD VALUE IF NOT EXISTS 'REFUND';

-- AlterEnum
ALTER TYPE "LeaveRequestStatus" ADD VALUE IF NOT EXISTS 'CANCELLATION_PENDING';

-- AlterTable
ALTER TABLE "holidays" ADD COLUMN "calendar_id" UUID;

-- AlterTable
ALTER TABLE "leave_balances" ADD COLUMN "carryover_expires_at_local" VARCHAR(10),
ADD COLUMN "expired_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
ADD COLUMN "expires_at_local" VARCHAR(10);

-- AlterTable
ALTER TABLE "leave_policies" ADD COLUMN "approved_at_utc" TIMESTAMPTZ(6),
ADD COLUMN "approved_by_user_id" UUID,
ADD COLUMN "carryover_expiry_day" INTEGER,
ADD COLUMN "carryover_expiry_month" INTEGER,
ADD COLUMN "entitlement_expires_on" VARCHAR(10),
ADD COLUMN "is_approved_policy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "is_placeholder" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "is_active" SET DEFAULT false;

-- Mark previously auto-seeded placeholder policies inactive until HR approval unless already explicitly customized
UPDATE "leave_policies"
SET "is_placeholder" = true, "is_approved_policy" = false, "is_active" = false
WHERE "code" LIKE 'POL-%-GLOBAL-%';

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN "cancellation_workflow_instance_id" UUID;

-- CreateTable
CREATE TABLE "holiday_calendars" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "year" INTEGER NOT NULL,
    "name_lo" VARCHAR(200) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "department_id" UUID,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Vientiane',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "holiday_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_entitlements" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "leave_policy_id" UUID,
    "year" INTEGER NOT NULL,
    "entitled_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "carried_over_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "expired_days" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "valid_from_local" VARCHAR(10) NOT NULL,
    "expires_at_local" VARCHAR(10),
    "status" "LeaveEntitlementStatus" NOT NULL DEFAULT 'ACTIVE',
    "granted_by_user_id" UUID,
    "note" VARCHAR(400),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_requests" (
    "id" UUID NOT NULL,
    "request_code" VARCHAR(32) NOT NULL,
    "employee_id" UUID NOT NULL,
    "requester_user_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "overtime_date_local" VARCHAR(10) NOT NULL,
    "start_time_local" VARCHAR(5) NOT NULL,
    "end_time_local" VARCHAR(5) NOT NULL,
    "requested_minutes" INTEGER NOT NULL,
    "actual_verified_minutes" INTEGER,
    "approved_payable_minutes" INTEGER,
    "category" "OvertimeCategory" NOT NULL DEFAULT 'UNSPECIFIED',
    "reason_lo" VARCHAR(500) NOT NULL,
    "reason_en" VARCHAR(500) NOT NULL,
    "status" "OvertimeRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "workflow_instance_id" UUID,
    "verified_by_user_id" UUID,
    "verified_at_utc" TIMESTAMPTZ(6),
    "submitted_at_utc" TIMESTAMPTZ(6),
    "decided_at_utc" TIMESTAMPTZ(6),
    "cancelled_at_utc" TIMESTAMPTZ(6),
    "cancellation_reason" VARCHAR(400),
    "payroll_policy_note" VARCHAR(300),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "overtime_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "holiday_calendars_code_key" ON "holiday_calendars"("code");

-- CreateIndex
CREATE INDEX "holiday_calendars_year_is_active_idx" ON "holiday_calendars"("year", "is_active");

-- CreateIndex
CREATE INDEX "leave_entitlements_year_status_expires_at_local_idx" ON "leave_entitlements"("year", "status", "expires_at_local");

-- CreateIndex
CREATE UNIQUE INDEX "leave_entitlements_employee_id_leave_type_id_year_key" ON "leave_entitlements"("employee_id", "leave_type_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_requests_request_code_key" ON "overtime_requests"("request_code");

-- CreateIndex
CREATE INDEX "overtime_requests_employee_id_overtime_date_local_status_idx" ON "overtime_requests"("employee_id", "overtime_date_local", "status");

-- CreateIndex
CREATE INDEX "overtime_requests_department_id_status_overtime_date_local_idx" ON "overtime_requests"("department_id", "status", "overtime_date_local");

-- CreateIndex
CREATE INDEX "overtime_requests_workflow_instance_id_idx" ON "overtime_requests"("workflow_instance_id");

-- CreateIndex
CREATE INDEX "overtime_requests_deleted_at_created_at_idx" ON "overtime_requests"("deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "holidays_calendar_id_idx" ON "holidays"("calendar_id");

-- CreateIndex
CREATE INDEX "leave_policies_is_approved_policy_is_active_idx" ON "leave_policies"("is_approved_policy", "is_active");

-- AddForeignKey
ALTER TABLE "holiday_calendars" ADD CONSTRAINT "holiday_calendars_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "holiday_calendars"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_leave_policy_id_fkey" FOREIGN KEY ("leave_policy_id") REFERENCES "leave_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_granted_by_user_id_fkey" FOREIGN KEY ("granted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancellation_workflow_instance_id_fkey" FOREIGN KEY ("cancellation_workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_requester_user_id_fkey" FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_workflow_instance_id_fkey" FOREIGN KEY ("workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_verified_by_user_id_fkey" FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddCheckConstraints
ALTER TABLE "leave_policies" ADD CONSTRAINT "chk_leave_policies_carryover_month" CHECK ("carryover_expiry_month" IS NULL OR ("carryover_expiry_month" >= 1 AND "carryover_expiry_month" <= 12));
ALTER TABLE "leave_policies" ADD CONSTRAINT "chk_leave_policies_carryover_day" CHECK ("carryover_expiry_day" IS NULL OR ("carryover_expiry_day" >= 1 AND "carryover_expiry_day" <= 31));
ALTER TABLE "leave_balances" ADD CONSTRAINT "chk_leave_balances_expired_nonneg" CHECK ("expired_days" >= 0);
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "chk_leave_entitlements_days_nonneg" CHECK ("entitled_days" >= 0 AND "carried_over_days" >= 0 AND "expired_days" >= 0);
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "chk_leave_entitlements_dates" CHECK ("expires_at_local" IS NULL OR "expires_at_local" >= "valid_from_local");
ALTER TABLE "overtime_requests" ADD CONSTRAINT "chk_overtime_requested_minutes" CHECK ("requested_minutes" > 0 AND "requested_minutes" <= 960);
ALTER TABLE "overtime_requests" ADD CONSTRAINT "chk_overtime_verified_nonneg" CHECK ("actual_verified_minutes" IS NULL OR "actual_verified_minutes" >= 0);
ALTER TABLE "overtime_requests" ADD CONSTRAINT "chk_overtime_payable_nonneg" CHECK ("approved_payable_minutes" IS NULL OR "approved_payable_minutes" >= 0);

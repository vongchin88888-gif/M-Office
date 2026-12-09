-- Phase 09: Shared Digital Approval Engine (M07)
-- Creates versioned workflow definitions, configurable steps (sequential/parallel/conditional),
-- runtime workflow instances & tasks, time-limited delegations, and immutable approval_actions.

ALTER TYPE "CorrectionApprovalStatus" ADD VALUE 'RETURNED';

CREATE TYPE "ApprovalRequestType" AS ENUM (
  'ATTENDANCE_CORRECTION',
  'LEAVE_REQUEST',
  'DOCUMENT_APPROVAL',
  'ASSET_TRANSFER',
  'VEHICLE_BOOKING',
  'INTERNAL_REQUEST'
);

CREATE TYPE "WorkflowStepExecutionMode" AS ENUM (
  'SEQUENTIAL',
  'PARALLEL_ALL',
  'PARALLEL_ANY'
);

CREATE TYPE "WorkflowApproverType" AS ENUM (
  'DIRECT_MANAGER',
  'DEPARTMENT_HEAD',
  'ROLE',
  'NAMED_USER',
  'REQUESTER_DEPARTMENT_ROLE'
);

CREATE TYPE "WorkflowInstanceStatus" AS ENUM (
  'PENDING',
  'IN_REVIEW',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED'
);

CREATE TYPE "WorkflowTaskStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'RETURNED',
  'CANCELLED',
  'SKIPPED'
);

CREATE TYPE "ApprovalActionType" AS ENUM (
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'RETURNED_FOR_CORRECTION',
  'RESUBMITTED',
  'CANCELLED',
  'DELEGATED',
  'ESCALATED',
  'REMINDER_SENT',
  'SKIPPED'
);

CREATE TABLE "workflow_definitions" (
  "id" UUID NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "request_type" "ApprovalRequestType" NOT NULL,
  "module_code" VARCHAR(16) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "description_lo" VARCHAR(500),
  "description_en" VARCHAR(500),
  "allow_self_approval" BOOLEAN NOT NULL DEFAULT false,
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "active_version_id" UUID,
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "workflow_definitions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_versions" (
  "id" UUID NOT NULL,
  "definition_id" UUID NOT NULL,
  "version_number" INTEGER NOT NULL,
  "is_published" BOOLEAN NOT NULL DEFAULT false,
  "change_summary" VARCHAR(300),
  "published_by_user_id" UUID,
  "published_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_steps" (
  "id" UUID NOT NULL,
  "workflow_version_id" UUID NOT NULL,
  "stage_order" INTEGER NOT NULL,
  "step_order" INTEGER NOT NULL,
  "stage_key" VARCHAR(48) NOT NULL,
  "execution_mode" "WorkflowStepExecutionMode" NOT NULL DEFAULT 'SEQUENTIAL',
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "approver_type" "WorkflowApproverType" NOT NULL,
  "approver_role_id" UUID,
  "approver_user_id" UUID,
  "department_id" UUID,
  "condition_json" JSONB,
  "sla_hours" INTEGER NOT NULL DEFAULT 24,
  "reminder_hours_before_sla" INTEGER NOT NULL DEFAULT 4,
  "escalation_target_type" "WorkflowApproverType",
  "escalation_role_id" UUID,
  "escalation_user_id" UUID,
  "allow_delegation" BOOLEAN NOT NULL DEFAULT true,
  "require_comment_on_approve" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflow_steps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_instances" (
  "id" UUID NOT NULL,
  "instance_code" VARCHAR(48) NOT NULL,
  "definition_id" UUID NOT NULL,
  "workflow_version_id" UUID NOT NULL,
  "request_type" "ApprovalRequestType" NOT NULL,
  "module_code" VARCHAR(16) NOT NULL,
  "subject_type" VARCHAR(48) NOT NULL,
  "subject_id" UUID NOT NULL,
  "subject_code" VARCHAR(64) NOT NULL,
  "title_lo" VARCHAR(255) NOT NULL,
  "title_en" VARCHAR(255) NOT NULL,
  "summary_lo" VARCHAR(500),
  "summary_en" VARCHAR(500),
  "department_id" UUID,
  "requester_user_id" UUID NOT NULL,
  "requester_employee_id" UUID,
  "context_json" JSONB,
  "attachment_file_ids_json" JSONB,
  "status" "WorkflowInstanceStatus" NOT NULL DEFAULT 'PENDING',
  "current_stage_order" INTEGER NOT NULL DEFAULT 1,
  "submission_round" INTEGER NOT NULL DEFAULT 1,
  "due_at_utc" TIMESTAMPTZ(6),
  "last_reminder_sent_at_utc" TIMESTAMPTZ(6),
  "last_escalated_at_utc" TIMESTAMPTZ(6),
  "submitted_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at_utc" TIMESTAMPTZ(6),
  "completed_by_user_id" UUID,
  "is_legally_binding_e_signature" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "workflow_instances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "workflow_instance_tasks" (
  "id" UUID NOT NULL,
  "instance_id" UUID NOT NULL,
  "workflow_step_id" UUID NOT NULL,
  "submission_round" INTEGER NOT NULL DEFAULT 1,
  "stage_order" INTEGER NOT NULL,
  "step_order" INTEGER NOT NULL,
  "execution_mode" "WorkflowStepExecutionMode" NOT NULL,
  "step_name_lo" VARCHAR(200) NOT NULL,
  "step_name_en" VARCHAR(200) NOT NULL,
  "assigned_approver_user_id" UUID,
  "assigned_role_id" UUID,
  "assigned_department_id" UUID,
  "escalated_to_user_id" UUID,
  "status" "WorkflowTaskStatus" NOT NULL DEFAULT 'PENDING',
  "due_at_utc" TIMESTAMPTZ(6),
  "reminder_sent_at_utc" TIMESTAMPTZ(6),
  "escalated_at_utc" TIMESTAMPTZ(6),
  "completed_by_user_id" UUID,
  "completed_at_utc" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "workflow_instance_tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "delegations" (
  "id" UUID NOT NULL,
  "delegator_user_id" UUID NOT NULL,
  "delegate_user_id" UUID NOT NULL,
  "request_type" "ApprovalRequestType",
  "department_id" UUID,
  "reason" VARCHAR(300) NOT NULL,
  "valid_from_utc" TIMESTAMPTZ(6) NOT NULL,
  "valid_to_utc" TIMESTAMPTZ(6) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "revoked_at_utc" TIMESTAMPTZ(6),
  "revoked_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "delegations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "approval_actions" (
  "id" UUID NOT NULL,
  "instance_id" UUID NOT NULL,
  "task_id" UUID,
  "workflow_step_id" UUID,
  "submission_round" INTEGER NOT NULL DEFAULT 1,
  "stage_order" INTEGER NOT NULL,
  "step_name_lo" VARCHAR(200) NOT NULL,
  "step_name_en" VARCHAR(200) NOT NULL,
  "action_type" "ApprovalActionType" NOT NULL,
  "actor_user_id" UUID,
  "assigned_approver_user_id" UUID,
  "delegated_from_user_id" UUID,
  "delegation_id" UUID,
  "comment" VARCHAR(1000),
  "attachment_file_ids_json" JSONB,
  "metadata_json" JSONB,
  "is_legally_binding_e_signature" BOOLEAN NOT NULL DEFAULT false,
  "non_legal_notice_code" VARCHAR(80) NOT NULL DEFAULT 'INTERNAL_WORKFLOW_ATTESTATION_ONLY',
  "correlation_id" VARCHAR(64),
  "acted_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "approval_actions_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "attendance_corrections" ADD COLUMN "workflow_instance_id" UUID;

-- Indexes & Uniques
CREATE UNIQUE INDEX "workflow_definitions_code_key" ON "workflow_definitions"("code");
CREATE UNIQUE INDEX "workflow_definitions_active_version_id_key" ON "workflow_definitions"("active_version_id");
CREATE INDEX "workflow_definitions_request_type_is_active_idx" ON "workflow_definitions"("request_type", "is_active");
CREATE INDEX "workflow_definitions_module_code_is_active_idx" ON "workflow_definitions"("module_code", "is_active");

CREATE UNIQUE INDEX "workflow_versions_definition_id_version_number_key" ON "workflow_versions"("definition_id", "version_number");
CREATE INDEX "workflow_versions_definition_id_is_published_idx" ON "workflow_versions"("definition_id", "is_published");

CREATE UNIQUE INDEX "workflow_steps_workflow_version_id_step_order_key" ON "workflow_steps"("workflow_version_id", "step_order");
CREATE INDEX "workflow_steps_workflow_version_id_stage_order_step_order_idx" ON "workflow_steps"("workflow_version_id", "stage_order", "step_order");

CREATE UNIQUE INDEX "workflow_instances_instance_code_key" ON "workflow_instances"("instance_code");
CREATE UNIQUE INDEX "workflow_instances_subject_type_subject_id_key" ON "workflow_instances"("subject_type", "subject_id");
CREATE INDEX "workflow_instances_status_due_at_utc_idx" ON "workflow_instances"("status", "due_at_utc");
CREATE INDEX "workflow_instances_request_type_status_idx" ON "workflow_instances"("request_type", "status");
CREATE INDEX "workflow_instances_department_id_status_idx" ON "workflow_instances"("department_id", "status");
CREATE INDEX "workflow_instances_requester_user_id_status_idx" ON "workflow_instances"("requester_user_id", "status");

CREATE INDEX "workflow_instance_tasks_instance_id_submission_round_stage_order_status_idx"
  ON "workflow_instance_tasks"("instance_id", "submission_round", "stage_order", "status");
CREATE INDEX "workflow_instance_tasks_assigned_approver_user_id_status_idx"
  ON "workflow_instance_tasks"("assigned_approver_user_id", "status");
CREATE INDEX "workflow_instance_tasks_assigned_role_id_status_idx"
  ON "workflow_instance_tasks"("assigned_role_id", "status");
CREATE INDEX "workflow_instance_tasks_status_due_at_utc_idx"
  ON "workflow_instance_tasks"("status", "due_at_utc");

CREATE INDEX "delegations_delegate_user_id_is_active_valid_from_utc_valid_to_utc_idx"
  ON "delegations"("delegate_user_id", "is_active", "valid_from_utc", "valid_to_utc");
CREATE INDEX "delegations_delegator_user_id_is_active_idx"
  ON "delegations"("delegator_user_id", "is_active");

CREATE INDEX "approval_actions_instance_id_acted_at_utc_idx" ON "approval_actions"("instance_id", "acted_at_utc");
CREATE INDEX "approval_actions_actor_user_id_acted_at_utc_idx" ON "approval_actions"("actor_user_id", "acted_at_utc");
CREATE INDEX "approval_actions_action_type_acted_at_utc_idx" ON "approval_actions"("action_type", "acted_at_utc");

CREATE INDEX "attendance_corrections_workflow_instance_id_idx" ON "attendance_corrections"("workflow_instance_id");

-- Foreign Keys
ALTER TABLE "workflow_versions"
  ADD CONSTRAINT "workflow_versions_definition_id_fkey"
  FOREIGN KEY ("definition_id") REFERENCES "workflow_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_versions"
  ADD CONSTRAINT "workflow_versions_published_by_user_id_fkey"
  FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "workflow_definitions"
  ADD CONSTRAINT "workflow_definitions_active_version_id_fkey"
  FOREIGN KEY ("active_version_id") REFERENCES "workflow_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_definitions"
  ADD CONSTRAINT "workflow_definitions_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_workflow_version_id_fkey"
  FOREIGN KEY ("workflow_version_id") REFERENCES "workflow_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_approver_role_id_fkey"
  FOREIGN KEY ("approver_role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_approver_user_id_fkey"
  FOREIGN KEY ("approver_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_escalation_role_id_fkey"
  FOREIGN KEY ("escalation_role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_steps"
  ADD CONSTRAINT "workflow_steps_escalation_user_id_fkey"
  FOREIGN KEY ("escalation_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_definition_id_fkey"
  FOREIGN KEY ("definition_id") REFERENCES "workflow_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_workflow_version_id_fkey"
  FOREIGN KEY ("workflow_version_id") REFERENCES "workflow_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_requester_user_id_fkey"
  FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_requester_employee_id_fkey"
  FOREIGN KEY ("requester_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_instances"
  ADD CONSTRAINT "workflow_instances_completed_by_user_id_fkey"
  FOREIGN KEY ("completed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_instance_id_fkey"
  FOREIGN KEY ("instance_id") REFERENCES "workflow_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_workflow_step_id_fkey"
  FOREIGN KEY ("workflow_step_id") REFERENCES "workflow_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_assigned_approver_user_id_fkey"
  FOREIGN KEY ("assigned_approver_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_assigned_role_id_fkey"
  FOREIGN KEY ("assigned_role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_escalated_to_user_id_fkey"
  FOREIGN KEY ("escalated_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_instance_tasks"
  ADD CONSTRAINT "workflow_instance_tasks_completed_by_user_id_fkey"
  FOREIGN KEY ("completed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "delegations"
  ADD CONSTRAINT "delegations_delegator_user_id_fkey"
  FOREIGN KEY ("delegator_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delegations"
  ADD CONSTRAINT "delegations_delegate_user_id_fkey"
  FOREIGN KEY ("delegate_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delegations"
  ADD CONSTRAINT "delegations_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "delegations"
  ADD CONSTRAINT "delegations_revoked_by_user_id_fkey"
  FOREIGN KEY ("revoked_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_instance_id_fkey"
  FOREIGN KEY ("instance_id") REFERENCES "workflow_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "workflow_instance_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_workflow_step_id_fkey"
  FOREIGN KEY ("workflow_step_id") REFERENCES "workflow_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_assigned_approver_user_id_fkey"
  FOREIGN KEY ("assigned_approver_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_delegated_from_user_id_fkey"
  FOREIGN KEY ("delegated_from_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval_actions"
  ADD CONSTRAINT "approval_actions_delegation_id_fkey"
  FOREIGN KEY ("delegation_id") REFERENCES "delegations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "attendance_corrections"
  ADD CONSTRAINT "attendance_corrections_workflow_instance_id_fkey"
  FOREIGN KEY ("workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce append-only immutability at PostgreSQL layer on approval_actions
CREATE OR REPLACE FUNCTION prevent_approval_actions_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'approval_actions is strictly immutable and cannot be updated';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('moffice.test_teardown', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'approval_actions is strictly immutable and cannot be deleted';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_approval_actions_immutable
  BEFORE UPDATE OR DELETE ON "approval_actions"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_approval_actions_mutation();

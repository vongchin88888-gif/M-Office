-- Phase 11: Task & Project Management (M06)
-- Creates projects, project_members, configurable task_statuses, tasks,
-- task_assignees, task_subtasks, task_dependencies, task_comments,
-- task_attachments, and immutable task_activities ledger.

CREATE TYPE "ProjectStatus" AS ENUM (
  'PLANNING',
  'ACTIVE',
  'ON_HOLD',
  'COMPLETED',
  'CANCELLED'
);

CREATE TYPE "ProjectMemberRole" AS ENUM (
  'LEAD',
  'MEMBER',
  'VIEWER'
);

CREATE TYPE "TaskPriority" AS ENUM (
  'LOW',
  'MEDIUM',
  'HIGH',
  'URGENT'
);

CREATE TYPE "TaskStatusCategory" AS ENUM (
  'TODO',
  'IN_PROGRESS',
  'IN_REVIEW',
  'COMPLETED'
);

CREATE TYPE "TaskDependencyType" AS ENUM (
  'FINISH_TO_START',
  'START_TO_START',
  'FINISH_TO_FINISH'
);

CREATE TYPE "TaskRecurrenceRule" AS ENUM (
  'NONE',
  'DAILY',
  'WEEKLY',
  'MONTHLY'
);

CREATE TYPE "TaskActivityAction" AS ENUM (
  'CREATED',
  'UPDATED',
  'STATUS_CHANGED',
  'PROGRESS_CHANGED',
  'ASSIGNED',
  'UNASSIGNED',
  'SUBTASK_ADDED',
  'SUBTASK_TOGGLED',
  'DEPENDENCY_ADDED',
  'DEPENDENCY_REMOVED',
  'COMMENTED',
  'ATTACHMENT_ADDED',
  'RECURRENCE_SPAWNED',
  'OVERDUE_NOTIFIED'
);

CREATE TABLE "projects" (
  "id" UUID NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "name_lo" VARCHAR(200) NOT NULL,
  "name_en" VARCHAR(200) NOT NULL,
  "description_lo" VARCHAR(1000),
  "description_en" VARCHAR(1000),
  "department_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL,
  "owner_employee_id" UUID,
  "status" "ProjectStatus" NOT NULL DEFAULT 'ACTIVE',
  "start_date" DATE NOT NULL,
  "target_date" DATE,
  "is_restricted" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "projects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "projects_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "projects_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "projects_owner_employee_id_fkey" FOREIGN KEY ("owner_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "projects_code_key" ON "projects"("code");
CREATE INDEX "projects_department_id_status_idx" ON "projects"("department_id", "status");
CREATE INDEX "projects_owner_user_id_status_idx" ON "projects"("owner_user_id", "status");
CREATE INDEX "projects_is_restricted_deleted_at_idx" ON "projects"("is_restricted", "deleted_at");

CREATE TABLE "project_members" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "user_id" UUID,
  "role" "ProjectMemberRole" NOT NULL DEFAULT 'MEMBER',
  "added_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_members_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "project_members_added_by_user_id_fkey" FOREIGN KEY ("added_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "project_members_project_id_employee_id_key" ON "project_members"("project_id", "employee_id");
CREATE INDEX "project_members_user_id_idx" ON "project_members"("user_id");

CREATE TABLE "task_statuses" (
  "id" UUID NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "name_lo" VARCHAR(120) NOT NULL,
  "name_en" VARCHAR(120) NOT NULL,
  "category" "TaskStatusCategory" NOT NULL,
  "color_hex" VARCHAR(16) NOT NULL DEFAULT '#64748B',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "task_statuses_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "task_statuses_code_key" ON "task_statuses"("code");
CREATE INDEX "task_statuses_is_active_sort_order_idx" ON "task_statuses"("is_active", "sort_order");
CREATE INDEX "task_statuses_category_is_active_idx" ON "task_statuses"("category", "is_active");

CREATE TABLE "tasks" (
  "id" UUID NOT NULL,
  "task_code" VARCHAR(48) NOT NULL,
  "project_id" UUID,
  "department_id" UUID NOT NULL,
  "linked_document_id" UUID,
  "status_id" UUID NOT NULL,
  "title_lo" VARCHAR(255) NOT NULL,
  "title_en" VARCHAR(255) NOT NULL,
  "description_lo" VARCHAR(2000),
  "description_en" VARCHAR(2000),
  "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
  "progress_pct" INTEGER NOT NULL DEFAULT 0,
  "start_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "due_at_utc" TIMESTAMPTZ(6),
  "completed_at_utc" TIMESTAMPTZ(6),
  "created_by_user_id" UUID NOT NULL,
  "created_by_employee_id" UUID,
  "recurrence_rule" "TaskRecurrenceRule" NOT NULL DEFAULT 'NONE',
  "recurrence_interval" INTEGER NOT NULL DEFAULT 1,
  "recurrence_end_date" DATE,
  "parent_recurring_task_id" UUID,
  "next_recurrence_at_utc" TIMESTAMPTZ(6),
  "last_overdue_notified_at_utc" TIMESTAMPTZ(6),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tasks_progress_pct_chk" CHECK ("progress_pct" >= 0 AND "progress_pct" <= 100),
  CONSTRAINT "tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tasks_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_linked_document_id_fkey" FOREIGN KEY ("linked_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tasks_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "task_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tasks_created_by_employee_id_fkey" FOREIGN KEY ("created_by_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tasks_parent_recurring_task_id_fkey" FOREIGN KEY ("parent_recurring_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "tasks_task_code_key" ON "tasks"("task_code");
CREATE INDEX "tasks_department_id_status_id_due_at_utc_idx" ON "tasks"("department_id", "status_id", "due_at_utc");
CREATE INDEX "tasks_project_id_status_id_idx" ON "tasks"("project_id", "status_id");
CREATE INDEX "tasks_due_at_utc_completed_at_utc_idx" ON "tasks"("due_at_utc", "completed_at_utc");
CREATE INDEX "tasks_recurrence_rule_next_recurrence_at_utc_idx" ON "tasks"("recurrence_rule", "next_recurrence_at_utc");

CREATE TABLE "task_assignees" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "user_id" UUID,
  "is_lead" BOOLEAN NOT NULL DEFAULT false,
  "assigned_by_user_id" UUID NOT NULL,
  "assigned_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_assignees_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_assignees_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_assignees_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_assignees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "task_assignees_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "task_assignees_task_id_employee_id_key" ON "task_assignees"("task_id", "employee_id");
CREATE INDEX "task_assignees_employee_id_idx" ON "task_assignees"("employee_id");
CREATE INDEX "task_assignees_user_id_idx" ON "task_assignees"("user_id");

CREATE TABLE "task_subtasks" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "title_lo" VARCHAR(255) NOT NULL,
  "title_en" VARCHAR(255) NOT NULL,
  "is_completed" BOOLEAN NOT NULL DEFAULT false,
  "assignee_employee_id" UUID,
  "completed_by_user_id" UUID,
  "completed_at_utc" TIMESTAMPTZ(6),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "task_subtasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_subtasks_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_subtasks_assignee_employee_id_fkey" FOREIGN KEY ("assignee_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "task_subtasks_completed_by_user_id_fkey" FOREIGN KEY ("completed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "task_subtasks_task_id_sort_order_idx" ON "task_subtasks"("task_id", "sort_order");

CREATE TABLE "task_dependencies" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "depends_on_task_id" UUID NOT NULL,
  "dependency_type" "TaskDependencyType" NOT NULL DEFAULT 'FINISH_TO_START',
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_dependencies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_dependencies_no_self_chk" CHECK ("task_id" <> "depends_on_task_id"),
  CONSTRAINT "task_dependencies_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_dependencies_depends_on_task_id_fkey" FOREIGN KEY ("depends_on_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_dependencies_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "task_dependencies_task_id_depends_on_task_id_key" ON "task_dependencies"("task_id", "depends_on_task_id");
CREATE INDEX "task_dependencies_depends_on_task_id_idx" ON "task_dependencies"("depends_on_task_id");

CREATE TABLE "task_comments" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "author_user_id" UUID NOT NULL,
  "body" VARCHAR(2000) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_comments_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "task_comments_task_id_created_at_idx" ON "task_comments"("task_id", "created_at");

CREATE TABLE "task_attachments" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "file_object_id" UUID NOT NULL,
  "label" VARCHAR(160) NOT NULL,
  "uploaded_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_attachments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_attachments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_attachments_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_attachments_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "task_attachments_task_id_idx" ON "task_attachments"("task_id");

CREATE TABLE "task_activities" (
  "id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "action_type" "TaskActivityAction" NOT NULL,
  "field_name" VARCHAR(64),
  "old_value" VARCHAR(255),
  "new_value" VARCHAR(255),
  "summary_lo" VARCHAR(300) NOT NULL,
  "summary_en" VARCHAR(300) NOT NULL,
  "correlation_id" VARCHAR(64),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_activities_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_activities_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_activities_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "task_activities_task_id_created_at_idx" ON "task_activities"("task_id", "created_at");

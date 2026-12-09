-- Phase 10: Document Management System (M05)
-- Creates configurable doc_categories, collision-free doc_registries sequence locks,
-- documents, document_versions, document_attachments, document_routings,
-- document_recipients, access-controlled document_qr_tokens, and document_access_logs.

CREATE TYPE "DocumentDirection" AS ENUM (
  'INCOMING',
  'OUTGOING',
  'INTERNAL_MEMO'
);

CREATE TYPE "DocumentConfidentiality" AS ENUM (
  'PUBLIC',
  'INTERNAL',
  'DEPARTMENT_RESTRICTED',
  'CONFIDENTIAL',
  'SECRET'
);

CREATE TYPE "DocumentStatus" AS ENUM (
  'DRAFT',
  'SUBMITTED',
  'REVIEWING',
  'APPROVED',
  'DISPATCHED',
  'RETURNED',
  'REJECTED',
  'ARCHIVED'
);

CREATE TYPE "MalwareScanStatus" AS ENUM (
  'PENDING',
  'CLEAN',
  'INFECTED',
  'REJECTED'
);

CREATE TYPE "DocumentRoutingDirective" AS ENUM (
  'FOR_ACTION',
  'FOR_REVIEW',
  'FOR_INFORMATION',
  'FOR_SIGNATURE',
  'FOR_ARCHIVE'
);

CREATE TYPE "DocumentAccessType" AS ENUM (
  'VIEW_METADATA',
  'PREVIEW_PDF',
  'DOWNLOAD',
  'VERIFY_QR',
  'ROUTED',
  'ACKNOWLEDGED',
  'EXPORT'
);

CREATE TABLE "doc_categories" (
  "id" UUID NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "name_lo" VARCHAR(160) NOT NULL,
  "name_en" VARCHAR(160) NOT NULL,
  "default_confidentiality" "DocumentConfidentiality" NOT NULL DEFAULT 'INTERNAL',
  "retention_years" INTEGER NOT NULL DEFAULT 5,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "doc_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "doc_registries" (
  "id" UUID NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "direction" "DocumentDirection" NOT NULL,
  "name_lo" VARCHAR(160) NOT NULL,
  "name_en" VARCHAR(160) NOT NULL,
  "prefix_pattern" VARCHAR(48) NOT NULL,
  "fiscal_year" INTEGER NOT NULL,
  "pad_length" INTEGER NOT NULL DEFAULT 4,
  "next_seq" INTEGER NOT NULL DEFAULT 1,
  "department_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "doc_registries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "documents" (
  "id" UUID NOT NULL,
  "registry_number" VARCHAR(64) NOT NULL,
  "registry_id" UUID,
  "direction" "DocumentDirection" NOT NULL,
  "category_id" UUID NOT NULL,
  "confidentiality" "DocumentConfidentiality" NOT NULL DEFAULT 'INTERNAL',
  "title_lo" VARCHAR(255) NOT NULL,
  "title_en" VARCHAR(255) NOT NULL,
  "summary_lo" VARCHAR(1000),
  "summary_en" VARCHAR(1000),
  "external_ref_number" VARCHAR(120),
  "external_party" VARCHAR(200),
  "document_date" DATE NOT NULL,
  "due_at_utc" TIMESTAMPTZ(6),
  "owner_department_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "created_by_employee_id" UUID,
  "workflow_instance_id" UUID,
  "current_version_no" INTEGER NOT NULL DEFAULT 0,
  "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT',
  "malware_scan_status" "MalwareScanStatus" NOT NULL DEFAULT 'PENDING',
  "submitted_at_utc" TIMESTAMPTZ(6),
  "approved_at_utc" TIMESTAMPTZ(6),
  "dispatched_at_utc" TIMESTAMPTZ(6),
  "archived_at_utc" TIMESTAMPTZ(6),
  "archive_code" VARCHAR(64),
  "retention_until" DATE,
  "physical_location" VARCHAR(160),
  "metadata_keywords" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_versions" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "version_no" INTEGER NOT NULL,
  "file_object_id" UUID NOT NULL,
  "change_note" VARCHAR(300),
  "malware_scan_status" "MalwareScanStatus" NOT NULL DEFAULT 'PENDING',
  "malware_scanner_engine" VARCHAR(64),
  "malware_scan_detail" VARCHAR(300),
  "malware_scan_at_utc" TIMESTAMPTZ(6),
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_attachments" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "file_object_id" UUID NOT NULL,
  "label" VARCHAR(160) NOT NULL,
  "malware_scan_status" "MalwareScanStatus" NOT NULL DEFAULT 'PENDING',
  "uploaded_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_routings" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "step_no" INTEGER NOT NULL,
  "from_user_id" UUID NOT NULL,
  "from_department_id" UUID,
  "to_department_id" UUID,
  "to_employee_id" UUID,
  "directive" "DocumentRoutingDirective" NOT NULL DEFAULT 'FOR_ACTION',
  "note" VARCHAR(500),
  "due_at_utc" TIMESTAMPTZ(6),
  "status" VARCHAR(32) NOT NULL DEFAULT 'SENT',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_routings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_recipients" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "routing_id" UUID,
  "recipient_department_id" UUID,
  "recipient_user_id" UUID,
  "recipient_employee_id" UUID,
  "is_read" BOOLEAN NOT NULL DEFAULT false,
  "read_at_utc" TIMESTAMPTZ(6),
  "is_acknowledged" BOOLEAN NOT NULL DEFAULT false,
  "acknowledged_at_utc" TIMESTAMPTZ(6),
  "acknowledgment_note" VARCHAR(300),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_recipients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_qr_tokens" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "token_hash" VARCHAR(128) NOT NULL,
  "token_prefix" VARCHAR(16) NOT NULL,
  "expires_at_utc" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at_utc" TIMESTAMPTZ(6),
  "created_by_user_id" UUID NOT NULL,
  "last_verified_at_utc" TIMESTAMPTZ(6),
  "verify_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_qr_tokens_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_access_logs" (
  "id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "user_id" UUID,
  "access_type" "DocumentAccessType" NOT NULL,
  "granted" BOOLEAN NOT NULL DEFAULT true,
  "reason" VARCHAR(300),
  "ip_address" VARCHAR(64),
  "correlation_id" VARCHAR(64),
  "accessed_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_access_logs_pkey" PRIMARY KEY ("id")
);

-- Indexes & Uniques
CREATE UNIQUE INDEX "doc_categories_code_key" ON "doc_categories"("code");

CREATE UNIQUE INDEX "doc_registries_code_key" ON "doc_registries"("code");
CREATE UNIQUE INDEX "doc_registries_direction_fiscal_year_department_id_key" ON "doc_registries"("direction", "fiscal_year", "department_id");
CREATE INDEX "doc_registries_direction_is_active_idx" ON "doc_registries"("direction", "is_active");

CREATE UNIQUE INDEX "documents_registry_number_key" ON "documents"("registry_number");
CREATE INDEX "documents_direction_status_owner_department_id_idx" ON "documents"("direction", "status", "owner_department_id");
CREATE INDEX "documents_confidentiality_status_idx" ON "documents"("confidentiality", "status");
CREATE INDEX "documents_document_date_idx" ON "documents"("document_date");
CREATE INDEX "documents_due_at_utc_status_idx" ON "documents"("due_at_utc", "status");
CREATE INDEX "documents_workflow_instance_id_idx" ON "documents"("workflow_instance_id");

CREATE UNIQUE INDEX "document_versions_document_id_version_no_key" ON "document_versions"("document_id", "version_no");
CREATE INDEX "document_attachments_document_id_idx" ON "document_attachments"("document_id");

CREATE INDEX "document_routings_document_id_step_no_idx" ON "document_routings"("document_id", "step_no");
CREATE INDEX "document_routings_to_department_id_status_idx" ON "document_routings"("to_department_id", "status");
CREATE INDEX "document_routings_to_employee_id_status_idx" ON "document_routings"("to_employee_id", "status");

CREATE INDEX "document_recipients_document_id_recipient_department_id_idx" ON "document_recipients"("document_id", "recipient_department_id");
CREATE INDEX "document_recipients_recipient_user_id_is_read_idx" ON "document_recipients"("recipient_user_id", "is_read");
CREATE INDEX "document_recipients_recipient_employee_id_is_acknowledged_idx" ON "document_recipients"("recipient_employee_id", "is_acknowledged");

CREATE UNIQUE INDEX "document_qr_tokens_token_hash_key" ON "document_qr_tokens"("token_hash");
CREATE INDEX "document_qr_tokens_document_id_expires_at_utc_idx" ON "document_qr_tokens"("document_id", "expires_at_utc");

CREATE INDEX "document_access_logs_document_id_accessed_at_utc_idx" ON "document_access_logs"("document_id", "accessed_at_utc");
CREATE INDEX "document_access_logs_user_id_accessed_at_utc_idx" ON "document_access_logs"("user_id", "accessed_at_utc");

-- Foreign Keys
ALTER TABLE "doc_registries"
  ADD CONSTRAINT "doc_registries_department_id_fkey"
  FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_registry_id_fkey"
  FOREIGN KEY ("registry_id") REFERENCES "doc_registries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_category_id_fkey"
  FOREIGN KEY ("category_id") REFERENCES "doc_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_owner_department_id_fkey"
  FOREIGN KEY ("owner_department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_created_by_employee_id_fkey"
  FOREIGN KEY ("created_by_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_workflow_instance_id_fkey"
  FOREIGN KEY ("workflow_instance_id") REFERENCES "workflow_instances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "document_versions"
  ADD CONSTRAINT "document_versions_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_versions"
  ADD CONSTRAINT "document_versions_file_object_id_fkey"
  FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_versions"
  ADD CONSTRAINT "document_versions_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "document_attachments"
  ADD CONSTRAINT "document_attachments_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_attachments"
  ADD CONSTRAINT "document_attachments_file_object_id_fkey"
  FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_attachments"
  ADD CONSTRAINT "document_attachments_uploaded_by_user_id_fkey"
  FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "document_routings"
  ADD CONSTRAINT "document_routings_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_routings"
  ADD CONSTRAINT "document_routings_from_user_id_fkey"
  FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_routings"
  ADD CONSTRAINT "document_routings_from_department_id_fkey"
  FOREIGN KEY ("from_department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_routings"
  ADD CONSTRAINT "document_routings_to_department_id_fkey"
  FOREIGN KEY ("to_department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_routings"
  ADD CONSTRAINT "document_routings_to_employee_id_fkey"
  FOREIGN KEY ("to_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_routing_id_fkey"
  FOREIGN KEY ("routing_id") REFERENCES "document_routings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_recipient_department_id_fkey"
  FOREIGN KEY ("recipient_department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_recipient_user_id_fkey"
  FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_recipients"
  ADD CONSTRAINT "document_recipients_recipient_employee_id_fkey"
  FOREIGN KEY ("recipient_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "document_qr_tokens"
  ADD CONSTRAINT "document_qr_tokens_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_qr_tokens"
  ADD CONSTRAINT "document_qr_tokens_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "document_access_logs"
  ADD CONSTRAINT "document_access_logs_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_access_logs"
  ADD CONSTRAINT "document_access_logs_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

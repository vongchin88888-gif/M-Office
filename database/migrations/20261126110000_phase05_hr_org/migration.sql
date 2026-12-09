-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- CreateEnum
CREATE TYPE "EmploymentHistoryEventType" AS ENUM ('HIRED', 'PROMOTED', 'TRANSFERRED', 'CONTRACT_RENEWED', 'STATUS_CHANGED', 'MANAGER_CHANGED', 'DEACTIVATED', 'REACTIVATED');

-- CreateEnum
CREATE TYPE "ContractType" AS ENUM ('PERMANENT', 'FIXED_TERM', 'PROBATION', 'CONSULTANT');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "EmployeeDocType" AS ENUM ('NATIONAL_ID', 'CV', 'CONTRACT', 'CERTIFICATE', 'PHOTO', 'OTHER');

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "description_en" VARCHAR(500),
ADD COLUMN     "description_lo" VARCHAR(500);

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "address_en" VARCHAR(500),
ADD COLUMN     "address_lo" VARCHAR(500),
ADD COLUMN     "date_of_birth" DATE,
ADD COLUMN     "deactivation_reason" VARCHAR(255),
ADD COLUMN     "gender" "Gender",
ADD COLUMN     "national_id_enc" VARCHAR(512),
ADD COLUMN     "national_id_masked" VARCHAR(64),
ADD COLUMN     "personal_phone" VARCHAR(48),
ADD COLUMN     "salary_grade_note" VARCHAR(120),
ADD COLUMN     "terminated_at" DATE,
ADD COLUMN     "work_phone" VARCHAR(48);

-- CreateTable
CREATE TABLE "employment_history" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "event_type" "EmploymentHistoryEventType" NOT NULL,
    "from_department_id" UUID,
    "to_department_id" UUID,
    "from_position_id" UUID,
    "to_position_id" UUID,
    "from_status" "EmploymentStatus",
    "to_status" "EmploymentStatus",
    "effective_date" DATE NOT NULL,
    "note" VARCHAR(500),
    "changed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_contracts" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "contract_no" VARCHAR(64) NOT NULL,
    "contract_type" "ContractType" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "status" "ContractStatus" NOT NULL DEFAULT 'ACTIVE',
    "file_object_id" UUID,
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_documents" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "doc_type" "EmployeeDocType" NOT NULL,
    "title_lo" VARCHAR(200) NOT NULL,
    "title_en" VARCHAR(200) NOT NULL,
    "file_object_id" UUID NOT NULL,
    "issued_at" DATE,
    "expires_at" DATE,
    "is_confidential" BOOLEAN NOT NULL DEFAULT true,
    "uploaded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_contacts" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "contact_name" VARCHAR(160) NOT NULL,
    "relationship_lo" VARCHAR(80) NOT NULL,
    "relationship_en" VARCHAR(80) NOT NULL,
    "phone" VARCHAR(48) NOT NULL,
    "alternate_phone" VARCHAR(48),
    "email" VARCHAR(180),
    "address" VARCHAR(300),
    "is_emergency" BOOLEAN NOT NULL DEFAULT true,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employment_history_employee_id_effective_date_idx" ON "employment_history"("employee_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_contracts_contract_no_key" ON "employee_contracts"("contract_no");

-- CreateIndex
CREATE INDEX "employee_contracts_employee_id_end_date_idx" ON "employee_contracts"("employee_id", "end_date");

-- CreateIndex
CREATE INDEX "employee_contracts_status_end_date_idx" ON "employee_contracts"("status", "end_date");

-- CreateIndex
CREATE INDEX "employee_documents_employee_id_doc_type_idx" ON "employee_documents"("employee_id", "doc_type");

-- CreateIndex
CREATE INDEX "employee_contacts_employee_id_is_emergency_idx" ON "employee_contacts"("employee_id", "is_emergency");

-- CreateIndex
CREATE INDEX "departments_head_employee_id_idx" ON "departments"("head_employee_id");

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_head_employee_id_fkey" FOREIGN KEY ("head_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_from_department_id_fkey" FOREIGN KEY ("from_department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_to_department_id_fkey" FOREIGN KEY ("to_department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_from_position_id_fkey" FOREIGN KEY ("from_position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_to_position_id_fkey" FOREIGN KEY ("to_position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_history" ADD CONSTRAINT "employment_history_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_contacts" ADD CONSTRAINT "employee_contacts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

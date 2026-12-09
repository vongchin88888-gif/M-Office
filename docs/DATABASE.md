# docs/DATABASE.md — Database Architecture, ER Diagrams & Data Dictionary

**DBMS:** PostgreSQL 16 (`TIMESTAMPTZ` UTC storage; business date columns evaluated in `Asia/Vientiane`)  
**ORM:** Prisma ORM (`database/prisma/schema.prisma`, migrations in `database/migrations/`, seeds in `database/seeds/`)  
**Implemented Migrations:**

- `20261126071711_init_foundation` (Phase 02 baseline: `organizations`, `departments`, `job_grades`, `positions`, `employees`, `users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_sessions`, `file_objects`, `audit_logs`, `system_configs`).
- `20261126074000_phase03_auth_rbac` (Phase 03 auth/RBAC: `DataScope` `TEAM_DIRECT -> ASSIGNED`, `PermissionAction` 10-action enum, `SecuritySeverity`, `AuthTokenType`, `refresh_tokens`, `auth_tokens`, `security_events`, `export_logs`, user lock/MFA fields).  
  **Department Strategy:** 5 configurable placeholders (`DEPT_01`–`DEPT_05`) in `departments`; zero hardcoded real staff records.

---

## 1. Conceptual Entity-Relationship Diagram

```mermaid
erDiagram
    ORGANIZATION_SETTINGS ||--o{ DEPARTMENTS : configures
    DEPARTMENTS ||--o{ EMPLOYEES : contains
    EMPLOYEES ||--o| USERS : authenticates_as
    USERS ||--o{ USER_ROLES : holds
    ROLES ||--o{ USER_ROLES : grants
    ROLES ||--o{ ROLE_PERMISSIONS : maps
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : defines

    EMPLOYEES ||--o{ EMPLOYEE_CONTRACTS : signs
    EMPLOYEES ||--o{ DEVICE_USER_MAPPINGS : enrolled_in
    BIOMETRIC_DEVICES ||--o{ DEVICE_USER_MAPPINGS : registers
    BIOMETRIC_DEVICES ||--o{ ATTENDANCE_RAW_LOGS : emits
    EMPLOYEES ||--o{ ATTENDANCE_DAILY_RECORDS : accrues
    SHIFT_POLICIES ||--o{ ATTENDANCE_DAILY_RECORDS : governs

    EMPLOYEES ||--o{ LEAVE_BALANCES : owns
    LEAVE_TYPES ||--o{ LEAVE_BALANCES : categorizes
    EMPLOYEES ||--o{ LEAVE_REQUESTS : submits
    APPROVAL_WORKFLOWS ||--o{ APPROVAL_INSTANCES : instantiates
    APPROVAL_INSTANCES ||--o{ APPROVAL_STEP_ACTIONS : records

    DOCUMENTS ||--o{ DOCUMENT_VERSIONS : versions
    DOCUMENTS ||--o{ DOCUMENT_ROUTINGS : routes
    DEPARTMENTS ||--o{ DOCUMENT_ROUTINGS : receives
    DOCUMENTS ||--o{ TASKS : spawns
    PROJECTS ||--o{ TASKS : groups
    EMPLOYEES ||--o{ TASK_ASSIGNEES : executes

    EMPLOYEES ||--o{ ASSET_ASSIGNMENTS : holds
    ASSETS ||--o{ ASSET_ASSIGNMENTS : assigned_via
    VEHICLES ||--o{ VEHICLE_REQUESTS : reserved_by
    MEETING_ROOMS ||--o{ ROOM_BOOKINGS : hosts
    MEETINGS ||--o{ MEETING_MINUTES : documents
    ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_READS : acknowledged_by
    USERS ||--o{ AUDIT_LOGS : audited_for
    FILE_OBJECTS ||--o{ DOCUMENT_ATTACHMENTS : backs
```

---

## 2. Logical ER Diagrams (Domain Groups)

### 2.1 Workforce, Auth, Attendance & Leave (`M02`, `M03`, `M04`, `M14`, `M15`)

```mermaid
erDiagram
    DEPARTMENTS {
        uuid id PK
        varchar code UK
        varchar name_lo
        varchar name_en
        uuid parent_id FK
        uuid head_employee_id FK
        int sort_order
        boolean is_active
    }
    EMPLOYEES {
        uuid id PK
        varchar employee_code UK
        varchar full_name_lo
        varchar full_name_en
        uuid department_id FK
        uuid position_id FK
        uuid manager_id FK
        uuid shift_policy_id FK
        varchar employment_status
        date hire_date
    }
    USERS {
        uuid id PK
        uuid employee_id FK
        varchar username UK
        varchar email UK
        varchar password_hash
        boolean is_active
        timestamptz locked_until
    }
    BIOMETRIC_DEVICES {
        uuid id PK
        varchar device_code UK
        varchar model
        varchar transport_mode
        varchar timezone
        boolean is_active
        timestamptz last_heartbeat_at
    }
    ATTENDANCE_RAW_LOGS {
        uuid id PK
        uuid device_id FK
        varchar biometric_pin
        timestamptz punch_time_utc
        varchar verify_mode
        varchar mapping_status
    }
    ATTENDANCE_DAILY_RECORDS {
        uuid id PK
        uuid employee_id FK
        date attendance_date
        uuid shift_policy_id FK
        timestamptz first_in_utc
        timestamptz last_out_utc
        int late_minutes
        varchar status
    }
    LEAVE_REQUESTS {
        uuid id PK
        varchar request_code UK
        uuid employee_id FK
        uuid leave_type_id FK
        uuid delegate_employee_id FK
        uuid approval_instance_id FK
        date start_date
        date end_date
        decimal total_days
        varchar status
    }

    DEPARTMENTS ||--o{ EMPLOYEES : assigns
    EMPLOYEES ||--o| USERS : links
    BIOMETRIC_DEVICES ||--o{ ATTENDANCE_RAW_LOGS : produces
    EMPLOYEES ||--o{ ATTENDANCE_DAILY_RECORDS : summarizes
    EMPLOYEES ||--o{ LEAVE_REQUESTS : requests
```

### 2.2 Documents, Tasks, Approvals & Operations (`M05`–`M11`)

```mermaid
erDiagram
    DOCUMENTS {
        uuid id PK
        varchar registry_number UK
        varchar direction
        varchar confidentiality
        varchar title_lo
        varchar title_en
        uuid owner_department_id FK
        uuid approval_instance_id FK
        varchar status
    }
    DOCUMENT_ROUTINGS {
        uuid id PK
        uuid document_id FK
        uuid from_employee_id FK
        uuid to_department_id FK
        uuid to_employee_id FK
        varchar directive
        timestamptz due_at
        varchar status
    }
    APPROVAL_INSTANCES {
        uuid id PK
        varchar instance_code UK
        varchar source_module
        uuid source_record_id
        uuid workflow_id FK
        uuid initiator_employee_id FK
        int current_step_order
        varchar status
    }
    TASKS {
        uuid id PK
        varchar task_code UK
        uuid project_id FK
        uuid linked_document_id FK
        uuid department_id FK
        varchar priority
        timestamptz due_at
        int progress_pct
        varchar status
    }
    VEHICLE_REQUESTS {
        uuid id PK
        varchar request_code UK
        uuid requester_id FK
        uuid vehicle_id FK
        uuid driver_id FK
        uuid approval_instance_id FK
        timestamptz departure_at
        timestamptz return_at
        varchar status
    }
    ROOM_BOOKINGS {
        uuid id PK
        varchar booking_code UK
        uuid room_id FK
        uuid organizer_id FK
        uuid approval_instance_id FK
        timestamptz start_at
        timestamptz end_at
        varchar status
    }

    DOCUMENTS ||--o{ DOCUMENT_ROUTINGS : distributes
    DOCUMENTS ||--o{ TASKS : triggers
    APPROVAL_INSTANCES ||--o{ DOCUMENTS : approves
    APPROVAL_INSTANCES ||--o{ VEHICLE_REQUESTS : approves
    APPROVAL_INSTANCES ||--o{ ROOM_BOOKINGS : approves
```

---

## 3. Configurable 5-Department Placeholder Seed Specification

No official department names are invented. Initial Phase 03 seeding inserts configurable placeholders editable via `M15`:

| Code      | `name_lo` (Placeholder) | `name_en` (Placeholder)      | `sort_order` | `is_active` | Note                |
| --------- | ----------------------- | ---------------------------- | ------------ | ----------- | ------------------- |
| `DEPT_01` | ພະແນກທີ 01 (ຕັ້ງຄ່າໄດ້)      | Department 01 (Configurable) | 1            | `true`      | Pending `OQ-ORG-01` |
| `DEPT_02` | ພະແນກທີ 02 (ຕັ້ງຄ່າໄດ້)      | Department 02 (Configurable) | 2            | `true`      | Pending `OQ-ORG-01` |
| `DEPT_03` | ພະແນກທີ 03 (ຕັ້ງຄ່າໄດ້)      | Department 03 (Configurable) | 3            | `true`      | Pending `OQ-ORG-01` |
| `DEPT_04` | ພະແນກທີ 04 (ຕັ້ງຄ່າໄດ້)      | Department 04 (Configurable) | 4            | `true`      | Pending `OQ-ORG-01` |
| `DEPT_05` | ພະແນກທີ 05 (ຕັ້ງຄ່າໄດ້)      | Department 05 (Configurable) | 5            | `true`      | Pending `OQ-ORG-01` |

---

## 4. Complete Database Dictionary (All 15 Modules)

### Shared Platform & `M15` System Administration + `M14` Security & Audit

| Table Name              | Owner      | Purpose & Key Columns                                                                                                                                                                         | Key Indexes / Constraints                                                     | Sensitivity       |
| ----------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------- |
| `organization_settings` | `M15`      | Singleton LHSE org config (`org_name_lo`, `org_name_en`, `default_locale='lo'`, `timezone='Asia/Vientiane'`, `logo_file_id`).                                                                 | PK `id`; singleton guard                                                      | Internal          |
| `departments`           | `M15`      | Configurable departments (`id`, `code`, `name_lo`, `name_en`, `parent_id`, `head_employee_id`, `sort_order`, `is_active`, `deleted_at`).                                                      | UK `(code)`, IDX `(parent_id, is_active)`                                     | Internal          |
| `roles`                 | `M15`      | RBAC roles (`id`, `code`, `name_lo`, `name_en`, `default_scope`, `is_system`, `is_active`).                                                                                                   | UK `(code)`                                                                   | Restricted        |
| `permissions`           | `M15`      | Granular capabilities (`id`, `code` e.g. `hr:employee:read`, `module_code`, `description_en`, `description_lo`).                                                                              | UK `(code)`                                                                   | Restricted        |
| `role_permissions`      | `M15`      | Role-to-permission + allowed data scope (`role_id`, `permission_id`, `data_scope`).                                                                                                           | PK `(role_id, permission_id)`                                                 | Restricted        |
| `user_roles`            | `M15`      | Role assignments (`user_id`, `role_id`, `department_scope_id` nullable).                                                                                                                      | UK `(user_id, role_id, department_scope_id)`                                  | Restricted        |
| `system_configs`        | `M15`      | Dynamic key-value settings (`key`, `value_json`, `is_encrypted`, `updated_by`).                                                                                                               | UK `(key)`                                                                    | Restricted        |
| `i18n_overrides`        | `M15`      | Admin UI dictionary overrides (`locale`, `message_key`, `value`).                                                                                                                             | UK `(locale, message_key)`                                                    | Internal          |
| `file_objects`          | `Core/M15` | Private S3 object metadata (`id`, `bucket`, `object_key`, `original_name`, `mime_type`, `size_bytes`, `sha256`, `status`, `uploaded_by`, `module_code`).                                      | UK `(object_key)`, IDX `(module_code, status)`                                | Private / Signed  |
| `users`                 | `M14`      | Auth principals (`id`, `employee_id`, `username`, `email`, `password_hash`, `mfa_enabled`, `mfa_secret_enc`, `failed_attempts`, `locked_until`, `is_active`, `last_login_at`).                | UK `(username)`, UK `(email)`, UK `(employee_id)`                             | High PII / Secret |
| `user_sessions`         | `M14`      | Active login sessions (`id`, `user_id`, `ip_address`, `user_agent`, `expires_at`, `revoked_at`, `revoke_reason`).                                                                             | IDX `(user_id, revoked_at)`                                                   | Security          |
| `refresh_tokens`        | `M14`      | Rotating refresh token family (`id`, `session_id`, `token_hash`, `family_id`, `replaced_by_id`, `expires_at`, `revoked_at`).                                                                  | UK `(token_hash)`, IDX `(family_id)`                                          | Secret            |
| `audit_logs`            | `M14`      | Immutable audit trail (`id`, `occurred_at`, `actor_user_id`, `actor_role`, `module_code`, `action`, `entity_type`, `entity_id`, `ip_address`, `correlation_id`, `before_json`, `after_json`). | Append-only; IDX `(module_code, occurred_at)`, IDX `(entity_type, entity_id)` | Audit             |
| `security_events`       | `M14`      | Auth failures, RBAC denials, anomaly events (`id`, `event_type`, `severity`, `user_id`, `ip_address`, `details_json`, `occurred_at`).                                                         | IDX `(severity, occurred_at)`                                                 | Audit             |
| `export_logs`           | `M14`      | Permission-aware export audit (`id`, `user_id`, `module_code`, `format`, `filters_json`, `row_count`, `file_object_id`, `created_at`).                                                        | IDX `(user_id, created_at)`                                                   | Audit             |

### `M01` Master Dashboard & `M02` Human Resources & `M12` ESS _(M02 Implemented Phase 05 migration `20261126110000_phase05_hr_org`)_

| Table Name                    | Owner | Purpose & Key Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Key Indexes / Constraints                                                                              | Sensitivity                      |
| ----------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `dashboard_snapshots`         | `M01` | Optional periodic/cached summary snapshots (`id`, `snapshot_date`, `department_id`, `metrics_json`, `computed_at`).                                                                                                                                                                                                                                                                                                                                                                            | UK `(snapshot_date, department_id)`                                                                    | Internal                         |
| `job_grades`                  | `M02` | Configurable grades (`id`, `code`, `name_lo`, `name_en`, `rank_order`).                                                                                                                                                                                                                                                                                                                                                                                                                        | UK `(code)`                                                                                            | Internal                         |
| `positions`                   | `M02` | Job titles (`id`, `code`, `title_lo`, `title_en`, `department_id`, `job_grade_id`, `is_active`).                                                                                                                                                                                                                                                                                                                                                                                               | UK `(code)`                                                                                            | Internal                         |
| `employees`                   | `M02` | Master employee profiles (`id`, `employee_code`, `full_name_lo`, `full_name_en`, `gender`, `date_of_birth`, `national_id_enc`, `national_id_masked`, `personal_phone`, `work_phone`, `work_email`, `address_lo`, `address_en`, `salary_grade_note`, `department_id`, `position_id`, `manager_id`, `employment_status`, `hire_date`, `terminated_at`, `deactivation_reason`, `is_demo_record`, `deleted_at`). _(Note: `departments.head_employee_id` links department heads to `employees.id`)_ | UK `(employee_code)`, IDX `(department_id, employment_status)`, IDX `(manager_id)`, IDX `(deleted_at)` | High PII (`hr:pii:read` / `OWN`) |
| `employee_contracts`          | `M02` | Employment contracts (`id`, `employee_id`, `contract_no`, `contract_type`, `start_date`, `end_date`, `status`, `notes`, `file_object_id`).                                                                                                                                                                                                                                                                                                                                                     | UK `(employee_id, contract_no)`, IDX `(employee_id, end_date)`                                         | High PII                         |
| `employee_documents`          | `M02` | HR dossier attachments (`id`, `employee_id`, `doc_type`, `title_lo`, `title_en`, `file_object_id`, `issued_at`, `expires_at`, `is_confidential`, `uploaded_by_id`).                                                                                                                                                                                                                                                                                                                            | IDX `(employee_id)`                                                                                    | High PII / Confidential          |
| `employee_contacts`           | `M02` | Emergency & personal contacts (`id`, `employee_id`, `contact_name`, `relationship`, `phone`, `is_primary`).                                                                                                                                                                                                                                                                                                                                                                                    | IDX `(employee_id)`                                                                                    | High PII                         |
| `employment_history`          | `M02` | Career lifecycle log (`id`, `employee_id`, `event_type`, `from_dept_id`, `to_dept_id`, `from_pos_id`, `to_pos_id`, `effective_date`, `reason`, `changed_by_id`).                                                                                                                                                                                                                                                                                                                               | IDX `(employee_id, effective_date)`                                                                    | PII / Audit                      |
| `ess_profile_change_requests` | `M12` | Self-service profile correction requests routed to M07 _(Phase 16 migration `20261129060000_phase16_ess`)_ (`id`, `request_code`, `employee_id`, `requester_user_id`, `department_id`, `field_type`, `current_value_masked`, `proposed_value_lo`, `proposed_value_en`, `proposed_value_secret_enc`, `proposed_contact_json`, `reason`, `attachment_file_id`, `workflow_instance_id`, `status`, `review_note`, `reviewed_by_user_id`, `reviewed_at_utc`, `applied_at_utc`, `deleted_at`). | UK `(request_code)`, IDX `(employee_id, status)`, IDX `(department_id, status)` | PII / M07 Governed |
| `kpi_cycles` | `M02` | Weighted KPI evaluation cycles _(Phase B migration `20261209014308_phase_b_leave_hr_kpi`)_ (`id`, `cycle_code`, `year`, `name_lo`, `name_en`, `start_date_local`, `end_date_local`, `department_id`, `status`, `created_by_user_id`, `deleted_at`). | UK `(cycle_code)`, IDX `(year, status)` | Internal |
| `kpi_metric_templates` | `M02` | Weighted KPI metric definitions (`id`, `cycle_id`, `code`, `title_lo`, `title_en`, `category`, `weight_pct`, `target_value`, `unit_label`, `department_id`, `is_active`). | UK `(cycle_id, code)`, CHECK `(weight_pct > 0 AND weight_pct <= 100)` | Internal |
| `kpi_evaluations` | `M02` | Confidential employee KPI evaluations & M07 workflow (`id`, `evaluation_code`, `cycle_id`, `employee_id`, `department_id`, `reviewer_employee_id`, `self_total_score`, `final_total_score`, `rating_band`, `status`, `workflow_instance_id`, `employee_comment`, `manager_comment`, `hr_comment`, `deleted_at`). | UK `(evaluation_code)`, UK `(cycle_id, employee_id)`, IDX `(department_id, status)` | Confidential HR PII |
| `kpi_evaluation_items` | `M02` | Itemized KPI targets, self & manager scores (`id`, `evaluation_id`, `template_id`, `title_lo`, `title_en`, `category`, `weight_pct`, `target_value`, `unit_label`, `self_actual_value`, `self_score`, `manager_actual_value`, `manager_score`, `notes`). | IDX `(evaluation_id)` | Confidential HR PII |

### `M03` Attendance Management & `M04` Leave Management

| Table Name                                 | Owner | Purpose & Key Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Key Indexes / Constraints                                                                                             | Sensitivity |
| ------------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------- |
| `work_schedules`                           | `M03` | Configurable schedule policies without hardcoded LHSE hours (`id`, `code`, `name_lo`, `name_en`, `timezone`, `working_days_json`, `evaluation_cutoff_local`, `duplicate_debounce_seconds`, `overtime_min_minutes`, `overtime_max_daily_minutes`, `department_id`, `is_placeholder`, `is_default`, `is_active`).                                                                                                                                                                                                                     | UK `(code)`, IDX `(is_default, is_active)`, IDX `(department_id)`                                                     | Internal    |
| `shifts`                                   | `M03` | Shift windows & break/grace rules (`id`, `work_schedule_id`, `code`, `name_lo`, `name_en`, `start_time_local`, `end_time_local`, `is_overnight`, `break_start_local`, `break_end_local`, `break_minutes`, `grace_late_minutes`, `grace_early_leave_minutes`, `missing_checkout_cutoff_minutes`, `standard_work_minutes`, `overtime_enabled`, `is_placeholder`, `is_active`).                                                                                                                                                        | UK `(code)`, IDX `(work_schedule_id, is_active)`                                                                      | Internal    |
| `employee_shifts`                          | `M03` | Dated employee schedule/shift assignments (`id`, `employee_id`, `work_schedule_id`, `shift_id`, `effective_from`, `effective_to`, `note`, `assigned_by_user_id`).                                                                                                                                                                                                                                                                                                                                                                   | IDX `(employee_id, effective_from, effective_to)`, IDX `(shift_id)`                                                   | Internal    |
| `holidays`                                 | `M03` | Configurable public/org/department holidays linked optionally to `holiday_calendars` (`id`, `calendar_id`, `holiday_date`, `year`, `name_lo`, `name_en`, `scope`, `department_id`, `is_paid`, `is_recurring`, `is_active`).                                                                                                                                                                                                                                                                                                 | IDX `(holiday_date, is_active)`, IDX `(year, scope)`, IDX `(calendar_id)`                                            | Internal    |
| `overtime_requests`                        | `M03` | Employee overtime requests, attendance punch reconciliation & M07 links _(Phase B completion migration `20261209031239_phase_b_completion`)_ (`id`, `request_code`, `employee_id`, `requester_user_id`, `department_id`, `overtime_date_local`, `start_time_local`, `end_time_local`, `requested_minutes`, `actual_verified_minutes`, `approved_payable_minutes`, `category`, `reason_lo`, `reason_en`, `status`, `workflow_instance_id`, `verified_by_user_id`, `verified_at_utc`, `payroll_policy_note`, `deleted_at`). | UK `(request_code)`, IDX `(employee_id, overtime_date_local, status)`, `CHECK (requested_minutes BETWEEN 1 AND 960)` | Internal / PII |
| `attendance_raw_logs`                      | `M03` | Strictly append-only raw punches enforced by PostgreSQL trigger `trg_attendance_raw_logs_immutable` (`id`, `employee_id`, `biometric_device_id`, `employee_code_raw`, `device_user_id`, `raw_device_timestamp`, `punch_time_utc`, `punch_type`, `verify_mode`, `source`, `source_ref`, `dedupe_key`, `raw_payload_json`, `created_by_user_id`, `created_at`).                                                                                                                                      | UK `(dedupe_key)`, IDX `(employee_id, punch_time_utc)`, IDX `(biometric_device_id, punch_time_utc)`, IDX `(punch_time_utc)` | Internal    |
| `attendance_daily`                         | `M03` | Reconciled daily evaluation in UTC + `Asia/Vientiane` day key (`id`, `employee_id`, `attendance_date`, `department_id_snapshot`, `work_schedule_id`, `shift_id`, `scheduled_start_utc`, `scheduled_end_utc`, `evaluation_cutoff_utc`, `first_in_utc`, `last_out_utc`, `break_minutes`, `worked_minutes`, `regular_minutes`, `late_minutes`, `early_leave_minutes`, `overtime_minutes`, `raw_punch_count`, `deduped_punch_count`, `status`, `is_scheduled`, `has_approved_leave`, `is_holiday`, `is_business_trip`, `is_corrected`). | UK `(employee_id, attendance_date)`, IDX `(attendance_date, status)`, IDX `(department_id_snapshot, attendance_date)`     | Internal    |
| `attendance_corrections`                   | `M03` | Missed-punch corrections & business trip requests (`id`, `request_code`, `employee_id`, `attendance_date`, `correction_type`, `requested_check_in_utc`, `requested_check_out_utc`, `reason`, `destination`, `attachment_file_id`, `status`, `submitted_by_user_id`, `reviewed_by_user_id`, `reviewed_at_utc`, `review_note`).                                                                                                                                                                       | UK `(request_code)`, IDX `(employee_id, attendance_date)`, IDX `(status, created_at)`                                     | Internal    |
| `biometric_devices`                        | `M03` | ZKTeco K50 registry (`id`, `device_code`, `manufacturer`, `model`, `serial_number`, `connection_mode`, `endpoint_host_enc`, `endpoint_host_masked`, `endpoint_port`, `comm_key_enc`, `credential_key_id`, `api_key_hash`, `hmac_secret_enc`, `tls_required`, `timezone`, `polling_interval_sec`, `reconciliation_interval_sec`, `clock_drift_threshold_sec`, `firmware_version`, `sdk_version`, `hardware_compatibility_status`, `read_only_commands_verified`, `is_real_hardware_authorized`, `health_status`, `total_imported_logs`). | UK `(device_code)`, UK `(credential_key_id)`, IDX `(is_active, health_status)`                                            | Restricted  |
| `device_user_mappings`                     | `M03` | Explicit employee-to-device-user-ID mapping (`id`, `device_id`, `device_user_id`, `device_user_name_raw`, `employee_id`, `is_active`, `mapped_by_user_id`).                                                                                                                                                                                                                                                                                                                                       | UK `(device_id, device_user_id)`, IDX `(employee_id)`                                                                     | Internal    |
| `device_sync_jobs`                         | `M03` | Sync & reconciliation telemetry (`id`, `device_id`, `trigger_type`, `adapter_type`, `status`, `started_at_utc`, `finished_at_utc`, `cursor_from_utc`, `cursor_to_utc`, `fetched_count`, `inserted_count`, `duplicate_count`, `quarantined_count`, `failed_count`, `clock_drift_sec`, `queue_pending_count`, `error_message`).                                                                                                                                                                        | IDX `(device_id, started_at_utc)`, IDX `(status, started_at_utc)`                                                         | Operational |
| `attendance_quarantine_events`             | `M03` | Unknown device-user quarantine (`id`, `device_id`, `sync_job_id`, `device_user_id`, `device_user_name_raw`, `punch_time_utc`, `raw_device_timestamp`, `verify_mode`, `in_out_state`, `dedupe_key`, `status`, `resolved_employee_id`, `resolved_by_user_id`, `raw_log_id`).                                                                                                                                                                                                                      | UK `(dedupe_key)`, IDX `(device_id, status)`, IDX `(device_id, device_user_id, status)`                                   | Internal    |
| `device_failed_events`                     | `M03` | Failed ingestion records for retry/dismissal (`id`, `device_id`, `sync_job_id`, `external_event_id`, `device_user_id`, `raw_payload_json`, `error_code`, `error_message`, `retry_count`, `status`, `last_attempt_at_utc`).                                                                                                                                                                                                                                                                        | IDX `(device_id, status)`, IDX `(status, created_at)`                                                                     | Operational |
| `device_ingest_nonces`                     | `M03` | Single-use anti-replay nonces paired with Redis NX cache (`id`, `device_id`, `nonce`, `expires_at_utc`).                                                                                                                                                                                                                                                                                                                                                                                           | UK `(device_id, nonce)`, IDX `(expires_at_utc)`                                                                           | Security    |
| `leave_types`                              | `M04` | Configurable leave taxonomy _(Phase B migrations `15` & `16`)_ (`id`, `code`, `name_lo`, `name_en`, `allow_half_day`, `is_deductible`, `requires_attachment`, `attachment_required_after_days`, `default_annual_quota_days`, `max_carryover_days`, `accrual_mode`, `min_advance_days`, `is_placeholder`, `is_active`). | UK `(code)`, IDX `(is_active, sort_order)` | Internal    |
| `leave_policies`                           | `M04` | Effective-dated & explicitly HR-approved leave quota/carryover rules (`id`, `code`, `leave_type_id`, `department_id`, `name_lo`, `name_en`, `annual_quota_days`, `accrual_mode`, `max_carryover_days`, `carryover_expiry_month`, `carryover_expiry_day`, `entitlement_expires_on`, `is_placeholder`, `is_approved_policy`, `approved_by_user_id`, `approved_at_utc`, `is_active`). | UK `(code)`, IDX `(is_approved_policy, is_active)`, `chk_leave_policies_carryover_month/day` | Internal    |
| `leave_entitlements`                       | `M04` | Annual employee leave entitlement grants & expiry tracking (`id`, `employee_id`, `leave_type_id`, `leave_policy_id`, `year`, `entitled_days`, `carried_over_days`, `expired_days`, `valid_from_local`, `expires_at_local`, `status`, `granted_by_user_id`, `note`). | UK `(employee_id, leave_type_id, year)`, IDX `(year, status, expires_at_local)`, `chk_leave_entitlements_*` | PII         |
| `leave_balances`                           | `M04` | Yearly per-employee leave counters (`id`, `employee_id`, `leave_type_id`, `year`, `entitled_days`, `carried_over_days`, `accrued_days`, `adjusted_days`, `expired_days`, `pending_days`, `used_days`, `expires_at_local`, `carryover_expires_at_local`). | UK `(employee_id, leave_type_id, year)`, `chk_leave_balances_expired_nonneg` | PII         |
| `leave_balance_ledger`                     | `M04` | Idempotent append-only balance transaction ledger (`id`, `leave_balance_id`, `leave_request_id`, `tx_type` `GRANT`/`CARRYOVER`/`ACCRUAL`/`RESERVE`/`RELEASE_RESERVE`/`DEDUCT`/`REVERSAL`/`EXPIRE`/`REFUND`/`ADJUSTMENT`, `delta_days`, `balance_after_days`, `reason`, `idempotency_key`, `actor_user_id`). | UK `(idempotency_key)`, IDX `(leave_balance_id, created_at)`, IDX `(leave_request_id)` | PII / Audit |
| `leave_requests`                           | `M04` | Leave submissions, post-approval cancellation & M07 links (`id`, `request_code`, `employee_id`, `requester_user_id`, `department_id`, `leave_type_id`, `start_date_local`, `end_date_local`, `start_portion`, `end_portion`, `total_days`, `reason_lo`, `reason_en`, `delegate_employee_id`, `handover_notes`, `workflow_instance_id`, `cancellation_workflow_instance_id`, `status`, `deleted_at`). | UK `(request_code)`, IDX `(employee_id, status, start_date_local, end_date_local)` | PII         |
| `leave_request_attachments`                | `M04` | Private supporting documents (`id`, `leave_request_id`, `file_object_id`, `uploaded_by_user_id`). | IDX `(leave_request_id)` | Private     |
| `holiday_calendars`                        | `M04` | Named `Asia/Vientiane` holiday calendar headers (`id`, `code`, `year`, `name_lo`, `name_en`, `department_id`, `timezone`, `is_default`, `is_active`). | UK `(code)`, IDX `(year, is_active)` | Internal    |

### `M05` Document Management _(Implemented Phase 10)_, `M06` Tasks _(Implemented Phase 11)_ & `M07` Digital Approval Center _(Implemented Phase 09)_

| Table Name                | Owner | Purpose & Key Columns                                                                                                                                                                                                                                   | Key Indexes / Constraints                                                      | Sensitivity  |
| ------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------ |
| `doc_categories`          | `M05` | Configurable document taxonomy (`id`, `code`, `name_lo`, `name_en`, `default_confidentiality`, `retention_years`, `is_active`).                                                                                                                           | UK `(code)`                                                                    | Internal     |
| `doc_registries`          | `M05` | Fiscal numbering books with `SELECT ... FOR UPDATE` row locks (`id`, `code`, `direction`, `name_lo`, `name_en`, `prefix_pattern`, `fiscal_year`, `pad_length`, `next_seq`, `department_id`, `is_active`).                                               | UK `(code)`, UK `(direction, fiscal_year, department_id)`                      | Internal     |
| `documents`               | `M05` | E-Doc master (`id`, `registry_number`, `registry_id`, `direction`, `category_id`, `confidentiality`, `title_lo`, `title_en`, `external_ref_number`, `external_party`, `document_date`, `due_at_utc`, `owner_department_id`, `created_by_user_id`, `workflow_instance_id`, `current_version_no`, `status`, `malware_scan_status`, `archived_at_utc`, `archive_code`, `retention_until`, `physical_location`). | UK `(registry_number)`, IDX `(direction, status, owner_department_id)`, IDX `(confidentiality, status)` | Variable ACL |
| `document_versions`       | `M05` | Malware-scanned file version ledger (`id`, `document_id`, `version_no`, `file_object_id`, `change_note`, `malware_scan_status`, `malware_scanner_engine`, `malware_scan_at_utc`, `created_by_user_id`).                                                   | UK `(document_id, version_no)`                                                 | Variable ACL |
| `document_attachments`    | `M05` | Malware-scanned supplemental files (`id`, `document_id`, `file_object_id`, `label`, `malware_scan_status`, `uploaded_by_user_id`).                                                                                                                      | IDX `(document_id)`                                                            | Variable ACL |
| `document_routings`       | `M05` | Inter-department/staff routing log (`id`, `document_id`, `step_no`, `from_user_id`, `from_department_id`, `to_department_id`, `to_employee_id`, `directive`, `note`, `due_at_utc`, `status`).                                                           | IDX `(document_id, step_no)`, IDX `(to_department_id, status)`, IDX `(to_employee_id, status)` | Variable ACL |
| `document_recipients`     | `M05` | Per-recipient read & acknowledgment tracking (`id`, `document_id`, `routing_id`, `recipient_department_id`, `recipient_user_id`, `recipient_employee_id`, `is_read`, `read_at_utc`, `is_acknowledged`, `acknowledged_at_utc`).                          | IDX `(document_id, recipient_department_id)`, IDX `(recipient_user_id, is_read)` | Variable ACL |
| `document_qr_tokens`      | `M05` | Hashed expiring QR verification tokens (`id`, `document_id`, `token_hash`, `token_prefix`, `expires_at_utc`, `revoked_at_utc`, `created_by_user_id`, `last_verified_at_utc`, `verify_count`).                                                          | UK `(token_hash)`, IDX `(document_id, expires_at_utc)`                         | Security     |
| `document_access_logs`    | `M05` | Document view/preview/download/QR audit trail (`id`, `document_id`, `user_id`, `access_type`, `granted`, `reason`, `ip_address`, `correlation_id`, `accessed_at_utc`).                                                                                | IDX `(document_id, accessed_at_utc)`, IDX `(user_id, accessed_at_utc)`         | Audit        |
| `projects`                | `M06` | Workstreams/initiatives (`id`, `code`, `name_lo`, `name_en`, `description_lo`, `description_en`, `department_id`, `owner_user_id`, `owner_employee_id`, `status`, `start_date`, `target_date`, `is_restricted`, `deleted_at`).                            | UK `(code)`, IDX `(department_id, status)`, IDX `(owner_user_id, status)`      | Internal/ACL |
| `project_members`         | `M06` | Project roster & role assignments (`id`, `project_id`, `employee_id`, `user_id`, `role`, `added_by_user_id`).                                                                                                                                            | UK `(project_id, employee_id)`, IDX `(user_id)`                                | Internal     |
| `task_statuses`           | `M06` | Configurable workflow/Kanban columns (`id`, `code`, `name_lo`, `name_en`, `category`, `color_hex`, `sort_order`, `is_default`, `is_system`, `is_active`).                                                                                              | UK `(code)`, IDX `(is_active, sort_order)`                                     | Internal     |
| `tasks`                   | `M06` | Actionable tasks (`id`, `task_code`, `project_id`, `department_id`, `linked_document_id`, `status_id`, `title_lo`, `title_en`, `priority`, `progress_pct`, `start_at_utc`, `due_at_utc`, `completed_at_utc`, `recurrence_rule`, `recurrence_interval`, `recurrence_end_date`, `parent_recurring_task_id`, `next_recurrence_at_utc`, `last_overdue_notified_at_utc`, `created_by_user_id`, `deleted_at`). | UK `(task_code)`, `tasks_progress_pct_chk` (`0..100`), IDX `(department_id, status_id, due_at_utc)` | Internal     |
| `task_assignees`          | `M06` | Multi-assignee mapping (`id`, `task_id`, `employee_id`, `user_id`, `is_lead`, `assigned_by_user_id`, `assigned_at_utc`).                                                                                                                                | UK `(task_id, employee_id)`, IDX `(employee_id)`, IDX `(user_id)`              | Internal     |
| `task_subtasks`           | `M06` | Checklist items driving proportional completion (`id`, `task_id`, `title_lo`, `title_en`, `is_completed`, `assignee_employee_id`, `completed_by_user_id`, `completed_at_utc`, `sort_order`).                                                               | IDX `(task_id, sort_order)`                                                    | Internal     |
| `task_dependencies`       | `M06` | Predecessor links (`id`, `task_id`, `depends_on_task_id`, `dependency_type`, `created_by_user_id`).                                                                                                                                                      | UK `(task_id, depends_on_task_id)`, `task_dependencies_no_self_chk`            | Internal     |
| `task_comments`           | `M06` | Discussion thread (`id`, `task_id`, `author_user_id`, `body`, `created_at`, `deleted_at`).                                                                                                                                                               | IDX `(task_id, created_at)`                                                    | Internal     |
| `task_attachments`        | `M06` | Private storage deliverables (`id`, `task_id`, `file_object_id`, `label`, `uploaded_by_user_id`).                                                                                                                                                         | IDX `(task_id)`                                                                | Private      |
| `task_activities`         | `M06` | Chronological bilingual task audit log (`id`, `task_id`, `actor_user_id`, `action_type`, `field_name`, `old_value`, `new_value`, `summary_lo`, `summary_en`, `correlation_id`, `created_at`).                                                            | IDX `(task_id, created_at)`                                                    | Audit        |
| `workflow_definitions`    | `M07` | Versioned approval rule headers (`id`, `code`, `request_type`, `module_code`, `name_lo`, `name_en`, `allow_self_approval`, `is_system`, `is_active`, `active_version_id`, `created_by_user_id`).                                                        | UK `(code)`, UK `(active_version_id)`, IDX `(request_type, is_active)`         | Restricted   |
| `workflow_versions`       | `M07` | Immutable workflow revisions (`id`, `definition_id`, `version_number`, `is_published`, `change_summary`, `published_by_user_id`, `published_at_utc`).                                                                                                   | UK `(definition_id, version_number)`, IDX `(definition_id, is_published)`      | Restricted   |
| `workflow_steps`          | `M07` | Sequential/parallel conditional stage rules (`id`, `workflow_version_id`, `stage_order`, `step_order`, `stage_key`, `execution_mode`, `approver_type`, `approver_role_id`, `approver_user_id`, `condition_json`, `sla_hours`, `escalation_target_type`).  | UK `(workflow_version_id, step_order)`, IDX `(workflow_version_id, stage_order, step_order)` | Restricted   |
| `workflow_instances`      | `M07` | Runtime approval execution pinned to `workflow_version_id` (`id`, `instance_code`, `definition_id`, `workflow_version_id`, `request_type`, `module_code`, `subject_type`, `subject_id`, `status`, `current_stage_order`, `submission_round`, `is_legally_binding_e_signature`). | UK `(instance_code)`, UK `(subject_type, subject_id)`, IDX `(status, due_at_utc)` | Internal     |
| `workflow_instance_tasks` | `M07` | Active & completed per-step approver assignments (`id`, `instance_id`, `workflow_step_id`, `submission_round`, `stage_order`, `step_order`, `execution_mode`, `assigned_approver_user_id`, `assigned_role_id`, `status`, `due_at_utc`, `escalated_at_utc`). | IDX `(instance_id, submission_round, stage_order, status)`, IDX `(assigned_approver_user_id, status)` | Internal     |
| `approval_actions`        | `M07` | Trigger-immutable (`trg_approval_actions_immutable`) action history (`id`, `instance_id`, `task_id`, `action_type`, `actor_user_id`, `delegated_from_user_id`, `delegation_id`, `comment`, `is_legally_binding_e_signature`, `non_legal_notice_code`, `acted_at_utc`). | IDX `(instance_id, acted_at_utc)`, IDX `(actor_user_id, acted_at_utc)`         | Audit        |
| `delegations`             | `M07` | Time-bounded acting delegation authority (`id`, `delegator_user_id`, `delegate_user_id`, `request_type`, `department_id`, `reason`, `valid_from_utc`, `valid_to_utc`, `is_active`, `revoked_at_utc`).                                                   | IDX `(delegate_user_id, is_active, valid_from_utc, valid_to_utc)`              | Restricted   |

### `M08` Assets, `M09` Vehicles, `M10` Meetings, `M11` Announcements, `M13` Reports

| Table Name                 | Owner | Purpose & Key Columns                                                                                                                                                                                                                | Key Indexes / Constraints                                        | Sensitivity |
| -------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ----------- |
| `asset_categories`         | `M08` | Asset taxonomy (`id`, `code`, `name_lo`, `name_en`).                                                                                                                                                                                 | UK `(code)`                                                      | Internal    |
| `assets`                   | `M08` | Fixed/IT assets (`id`, `asset_tag`, `serial_number`, `category_id`, `name_lo`, `name_en`, `department_id`, `purchase_date`, `purchase_cost`, `warranty_until`, `condition`, `status`).                                               | UK `(asset_tag)`, IDX `(department_id, status)`                  | Internal    |
| `asset_assignments`        | `M08` | Custody log (`id`, `asset_id`, `employee_id`, `department_id`, `assigned_at`, `returned_at`, `handover_note`, `return_condition`).                                                                                                   | IDX `(asset_id, returned_at)`                                    | Internal    |
| `asset_maintenance_logs`   | `M08` | Service/repair history (`id`, `asset_id`, `maintenance_date`, `vendor`, `cost`, `notes`, `next_due_date`).                                                                                                                           | IDX `(asset_id)`                                                 | Internal    |
| `asset_disposals`          | `M08` | Retirement requests (`id`, `asset_id`, `reason`, `approval_instance_id`, `disposed_at`, `status`).                                                                                                                                   | UK `(asset_id)`                                                  | Audit       |
| `vehicles`                 | `M09` | Fleet master _(Phase 13 migration `20261207100000_phase13_vehicles`)_ (`id`, `vehicle_code`, `plate_number`, `make`, `model`, `year`, `vehicle_type`, `fuel_type`, `capacity_seats`, `department_id`, `odometer_km`, `registration_expiry_date`, `insurance_expiry_date`, `inspection_expiry_date`, `next_maintenance_date`, `next_maintenance_km`, `status`, `gps_tracking_enabled` default `false`, `deleted_at`). | UK `(vehicle_code)`, UK `(plate_number)`, `CHECK (odometer_km >= 0)`, `CHECK (capacity_seats > 0)` | Internal    |
| `drivers`                  | `M09` | Driver registry _(Phase 13)_ (`id`, `driver_code`, `employee_id`, `license_number`, `license_category`, `license_expiry_date`, `is_available`, `notes`, `deleted_at`).                                                                                            | UK `(driver_code)`, UK `(employee_id)`, IDX `(is_available)` | PII         |
| `vehicle_requests`         | `M09` | Dispatch bookings & M07 links _(Phase 13)_ (`id`, `request_code`, `requester_user_id`, `requester_employee_id`, `department_id`, `vehicle_id`, `driver_id`, `purpose_lo`, `purpose_en`, `destination_lo`, `destination_en`, `passenger_count`, `requires_driver`, `departure_at_utc`, `return_at_utc`, `departure_date_local`, `return_date_local`, `status`, `workflow_instance_id`, `dispatched_at_utc`, `returned_at_utc`). | UK `(request_code)`, UK `(workflow_instance_id)`, IDX `(vehicle_id, departure_at_utc, return_at_utc)`, `CHECK (return_at_utc > departure_at_utc)` | Internal    |
| `vehicle_trip_logs`        | `M09` | Completed trip telemetry without employee GPS tracking _(Phase 13)_ (`id`, `trip_code`, `vehicle_request_id`, `vehicle_id`, `driver_id`, `start_odometer_km`, `end_odometer_km`, `distance_km`, `actual_departure_at_utc`, `actual_return_at_utc`, `condition_notes`). | UK `(trip_code)`, UK `(vehicle_request_id)`, `CHECK (start_odometer_km >= 0)`, `CHECK (end_odometer_km IS NULL OR end_odometer_km >= start_odometer_km)`, `CHECK (distance_km >= 0)` | Internal    |
| `vehicle_maintenance_logs` | `M09` | Fleet servicing & expenses _(Phase 13)_ (`id`, `maintenance_code`, `vehicle_id`, `maintenance_type`, `status`, `scheduled_date_local`, `completed_date_local`, `vendor_name`, `description_lo`, `description_en`, `odometer_km`, `next_service_km`, `cost_amount`, `receipt_file_id`). | UK `(maintenance_code)`, IDX `(vehicle_id, scheduled_date_local)`, `CHECK (cost_amount >= 0)` | Internal    |
| `vehicle_fuel_logs`        | `M09` | Refuel records _(Phase 13)_ (`id`, `fuel_code`, `vehicle_id`, `vehicle_request_id`, `trip_log_id`, `driver_id`, `fueled_at_utc`, `fueled_date_local`, `odometer_km`, `liters`, `unit_price`, `total_cost`, `fuel_type`, `station_name`, `receipt_file_id`).       | UK `(fuel_code)`, IDX `(vehicle_id, fueled_date_local)`, `CHECK (liters > 0)`, `CHECK (total_cost >= 0)` | Internal    |
| `meeting_rooms`            | `M10` | Room inventory _(Phase 14 migration `20261127040000_phase14_meetings`)_ (`id`, `room_code`, `name_lo`, `name_en`, `location_lo`, `location_en`, `floor`, `capacity`, `equipment_json`, `description_lo`, `description_en`, `requires_approval`, `is_active`, `deleted_at`). | UK `(room_code)`, IDX `(is_active, deleted_at)` | Internal |
| `meeting_series`           | `M10` | Recurring meeting templates _(Phase 14)_ (`id`, `series_code`, `room_id`, `department_id`, `organizer_user_id`, `title_lo`, `title_en`, `meeting_mode`, `recurrence_rule`, `recurrence_interval`, `recurrence_end_date`, `start_time_local`, `end_time_local`, `timezone` `Asia/Vientiane`, `is_cancelled`). | UK `(series_code)`, IDX `(room_id, is_cancelled)` | Internal |
| `room_bookings`            | `M10` | Reservations & occurrence slots _(Phase 14)_ (`id`, `booking_code`, `room_id`, `series_id`, `occurrence_index`, `occurrence_date_local`, `is_exception_override`, `rescheduled_from_start_utc`, `department_id`, `organizer_user_id`, `title_lo`, `title_en`, `meeting_mode`, `start_at_utc`, `end_at_utc`, `expected_attendees`, `status`, `workflow_instance_id`, `cancellation_reason`, `deleted_at`). | UK `(booking_code)`, IDX `(room_id, start_at_utc, end_at_utc, status)`, IDX `(series_id, occurrence_index)` | Internal |
| `meetings`                 | `M10` | Agenda & chairperson metadata _(Phase 14)_ (`id`, `booking_id`, `chairperson_employee_id`, `chairperson_user_id`, `agenda_markdown`, `agenda_items_json`). | UK `(booking_id)` | Internal |
| `meeting_attendees`        | `M10` | Invited participants, RSVPs & check-in _(Phase 14)_ (`id`, `meeting_id`, `employee_id`, `user_id`, `role`, `rsvp_status`, `rsvp_note`, `rsvp_responded_at_utc`, `attended`, `attendance_marked_at_utc`). | UK `(meeting_id, employee_id)`, IDX `(user_id, rsvp_status)` | Internal |
| `meeting_minutes`          | `M10` | Bilingual minutes & decisions _(Phase 14)_ (`id`, `meeting_id`, `summary_lo`, `summary_en`, `decisions_json`, `status` `DRAFT`/`PUBLISHED`, `published_at_utc`, `published_by_user_id`). | UK `(meeting_id)` | Internal |
| `meeting_attachments`      | `M10` | Private storage meeting attachments _(Phase 14)_ (`id`, `meeting_id`, `file_object_id`, `label`, `uploaded_by_user_id`). | IDX `(meeting_id)` | Internal |
| `meeting_action_items`     | `M10` | Follow-ups linked to `M06` tasks _(Phase 14)_ (`id`, `meeting_id`, `title_lo`, `title_en`, `assignee_employee_id`, `due_date`, `priority`, `linked_task_id`, `linked_task_code`, `created_by_user_id`). | UK `(linked_task_id)`, IDX `(meeting_id)`, IDX `(assignee_employee_id)` | Internal |
| `announcements`            | `M11` | Notices (`id`, `code`, `title_lo`, `title_en`, `body_lo`, `body_en`, `priority`, `is_pinned`, `require_ack`, `published_at`, `expires_at`, `author_id`, `status`).                                                                   | UK `(code)`, IDX `(status, published_at)`                        | Internal    |
| `announcement_targets`     | `M11` | Target audience (`id`, `announcement_id`, `target_type` `ALL`/`DEPARTMENT`/`ROLE`, `target_id`).                                                                                                                                     | IDX `(announcement_id)`                                          | Internal    |
| `announcement_reads`       | `M11` | Read compliance (`announcement_id`, `employee_id`, `read_at`).                                                                                                                                                                       | PK `(announcement_id, employee_id)`                              | Internal    |
| `notifications`            | `M11` | Per-user alert feed _(Phase 04 migration `20261126090000_phase04_ui_framework`)_ (`id`, `user_id`, `module_code`, `title_lo`, `title_en`, `message_lo`, `message_en`, `severity`, `link_route`, `is_read`, `read_at`, `created_at`). | IDX `(user_id, is_read, created_at)`                             | Private     |
| `user_widget_preferences`  | `M15` | Per-user saved dashboard widget preferences _(Phase 04 migration `20261126090000_phase04_ui_framework`)_ (`id`, `user_id`, `module_code`, `preferences_json`, `updated_at`).                                                         | UK `(user_id, module_code)`                                      | Private     |
| `user_preferences`         | `M12` | Per-user language (`lo`/`en`), theme (`light`/`dark`), default ESS route & alert prefs _(Phase 16 migration `20261129060000_phase16_ess`)_ (`id`, `user_id`, `preferred_locale`, `preferred_theme`, `default_ess_tab`, `email_notifications`, `in_app_notifications`, `updated_at`). | UK `(user_id)`, `user_preferences_theme_chk` | Private     |
| `notification_preferences` | `M11` | Channel/mute prefs (`user_id`, `module_code`, `in_app_enabled`, `email_enabled`).                                                                                                                                                    | PK `(user_id, module_code)`                                      | Private     |
| `report_templates`         | `M13` | Registered reports (`id`, `code`, `module_code`, `name_lo`, `name_en`, `required_permission`, `query_spec_json`).                                                                                                                    | UK `(code)`                                                      | Restricted  |
| `report_schedules`         | `M13` | Cron schedules (`id`, `template_id`, `cron_expr`, `timezone`, `format`, `owner_user_id`, `is_active`).                                                                                                                               | IDX `(is_active)`                                                | Restricted  |
| `report_export_jobs`       | `M13` | Async export job queue (`id`, `template_id`, `requested_by_id`, `format`, `filters_json`, `status`, `file_object_id`, `error_message`, `created_at`, `completed_at`).                                                                | IDX `(requested_by_id, created_at)`                              | Restricted  |

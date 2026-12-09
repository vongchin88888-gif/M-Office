# SmartOffice-LHSE — PostgreSQL & Prisma Database Baseline (`DATABASE-BASELINE`)

**Audit Date:** 2026-12-09 (`Asia/Vientiane`)  
**DBMS:** PostgreSQL `16.15` (`TIMESTAMPTZ` UTC storage, business date checks in `Asia/Vientiane`)  
**ORM & Config:** Prisma `6.19.3`, [database/prisma/schema.prisma](file:///C:/M-Office/database/prisma/schema.prisma) (`2,880` lines), [database/prisma.config.ts](file:///C:/M-Office/database/prisma.config.ts) (`migrations.path = 'migrations'`, `seed = 'tsx seeds/seed.ts'`)

---

## 1. Inventory of All 14 Applied Baseline Migrations

| #   | Migration Directory                         | SQL Lines | Scope & Key Entities                                                                                                                                                                                                         |
| --- | ------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `20261126071711_init_foundation`            | 365       | Foundation core (`organizations`, `departments`, `job_grades`, `positions`, `employees`, `users`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_sessions`, `file_objects`, `audit_logs`, `system_configs`) |
| 2   | `20261126074000_phase03_auth_rbac`          | 117       | `DataScope` (`ASSIGNED`), 10-action `PermissionAction`, `refresh_tokens`, `auth_tokens`, `security_events`, `export_logs`, MFA/lockout columns                                                                               |
| 3   | `20261126090000_phase04_ui_framework`       | 40        | `notifications`, `user_widget_preferences`                                                                                                                                                                                   |
| 4   | `20261126110000_phase05_hr_org`             | 163       | `employment_history`, `employee_contracts`, `employee_documents`, `employee_contacts`, department parent/head extensions                                                                                                     |
| 5   | `20261126140000_phase06_attendance`         | 327       | `work_schedules`, `shifts`, `employee_shifts`, `holidays`, `attendance_raw_logs`, `attendance_daily`, `attendance_corrections`, `trg_attendance_raw_logs_immutable`                                                          |
| 6   | `20261126170000_phase07_zkteco_integration` | 290       | `biometric_devices`, `device_sync_jobs`, `device_user_mappings`, `device_quarantines`, gateway telemetry                                                                                                                     |
| 7   | `20261127010000_phase09_approval_engine`    | 389       | `workflow_definitions`, `workflow_versions`, `workflow_steps`, `workflow_instances`, `workflow_instance_tasks`, `approval_actions`, `delegations`, `trg_approval_actions_immutable`                                          |
| 8   | `20261127020000_phase10_documents`          | 326       | `doc_categories`, `doc_registries`, `documents`, `document_versions`, `document_attachments`, `document_routings`, `document_recipients`, `document_qr_tokens`, `document_access_logs`                                       |
| 9   | `20261127030000_phase11_tasks`              | 278       | `projects`, `project_members`, `task_statuses`, `tasks`, `task_assignees`, `task_subtasks`, `task_dependencies`, `task_comments`, `task_attachments`, `task_activities`                                                      |
| 10  | `20261127040000_phase14_meetings`           | 216       | `meeting_rooms`, `meeting_series`, `room_bookings`, `meetings`, `meeting_attendees`, `meeting_minutes`, `meeting_attachments`, `meeting_action_items`                                                                        |
| 11  | `20261129060000_phase16_ess`                | 90        | `ess_profile_change_requests`, `user_preferences`                                                                                                                                                                            |
| 12  | `20261201120000_phase18_reports`            | 141       | `report_templates`, `report_schedules`, `report_export_jobs`                                                                                                                                                                 |
| 13  | `20261203060000_phase19_security_perf`      | 124       | `backup_policies`, `backup_jobs`, composite performance indexes, `trg_audit_logs_immutable`, `trg_security_events_immutable`, `trg_export_logs_immutable`                                                                    |
| 14  | `20261207100000_phase13_vehicles`           | 245       | `vehicles`, `drivers`, `vehicle_requests`, `vehicle_trip_logs`, `vehicle_fuel_logs`, `vehicle_maintenance_logs`, mileage/window `CHECK` constraints, `gps_tracking_enabled = false`                                          |

---

## 2. Isolated Fresh-Database Validation Results (A4)

Executed against a clean ephemeral PostgreSQL database `moffice_phase_a_verify` (`task-6895`; `moffice_dev` untouched, zero `prisma migrate reset` invoked):

- `npx prisma validate`: **PASS**
- `npx prisma migrate deploy` (all 14 migrations from empty database): **PASS**
- `npx prisma migrate status`: **`14 migrations found in prisma/migrations` -> `Database schema is up to date!`** (Zero schema drift)
- **PostgreSQL Catalog Checks (`psql`):**
  - Domain tables (`public`, excluding `_prisma_migrations`): **`84`** tables (1:1 match with `84` Prisma models; `65` Prisma enums)
  - Foreign Key constraints (`FOREIGN KEY`): **`231`**
  - Check / Not-Null constraints (`CHECK`): **`829`**
  - Non-internal Triggers (`pg_trigger`): **`5`** append-only immutability triggers (`trg_approval_actions_immutable`, `trg_attendance_raw_logs_immutable`, `trg_audit_logs_immutable`, `trg_export_logs_immutable`, `trg_security_events_immutable`)
- **Repeatable Core Seed (`npx tsx seeds/seed.ts` x2 consecutively on isolated DB):** **PASS** (both runs succeeded idempotently: `{"organizationCode":"LHSE","departmentsCount":5,"rolesCount":10,"permissionsCount":87,"devUsersSeeded":9}`)
- Temporary database `moffice_phase_a_verify` dropped cleanly after verification.

---

## 3. Mandatory Additive Migration Policy (Phases B–H)

1. **Immutable History Rule:** Never edit, delete, squash, or run `prisma migrate reset` against any of the 14 baseline migration directories (`20261126071711` through `20261207100000`).
2. **Additive-Only DDL:** Phases B–H schema updates MUST create new timestamped Prisma migrations (`prisma migrate dev --create-only` reviewed before applying, deployed via `prisma migrate deploy`) using `ADD TABLE`, `ADD COLUMN` (nullable or with safe `DEFAULT`), `CREATE INDEX`, and `CHECK` constraints that preserve existing data.
3. **Preserve Triggers & Singletons:** Never drop or alter `prevent_immutable_security_log_mutation()` triggers, and never create duplicate `users`, `employees`, `departments`, `workflow_instances`, or `audit_logs` tables — link new Phase B–H records by foreign key (`@relation`) back to existing `M02`, `M07`, `M15`, and `FileObject` tables.
4. **Data Backfill & Seed Idempotency:** Any new permissions, workflow definitions, report templates, or lookup categories added in Phases B–H MUST extend `database/seeds/seed.ts` idempotently (`upsert` / `skipDuplicates`), never load `demo-103.ts` in staging/production, and verify double-run safety in CI (`pnpm db:seed && pnpm db:seed`).
5. **CI Verification:** Every PR must pass clean-database `migrate:deploy` + `migrate:status` + trigger check in `.github/workflows/ci.yml`.

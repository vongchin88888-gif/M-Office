# docs/ARCHITECTURE.md — System Architecture & Module Boundaries (M-Office / LHSE)

**Pattern:** Modular Monolith with Bounded Domains + Shared Event/Queue Spine  
**Target Scale:** 103 initial employees, 5 configurable departments (`DEPT_01`–`DEPT_05`), expandable  
**Timezone:** `Asia/Vientiane` (`UTC+7`)  

---

## 1. High-Level System Architecture

M-Office adopts a **Modular Monolith** architecture combining clear domain isolation with single-deployment operational simplicity behind Nginx and Docker Compose.

```mermaid
flowchart TD
    Users["Desktop, Tablet & Mobile Browsers (Lao / English)"] --> Nginx["Nginx Reverse Proxy (TLS, Security Headers, Routing)"]
    ZKTeco["ZKTeco K50 Terminals (e.g., LHSE-FSCAN.008) on Isolated VLAN/VPN"] -->|ADMS Push or Authorized Sync| WorkerGate["Attendance Collector Adapter (M03)"]

    Nginx -->|Web Routes| NextWeb["Next.js Web App (apps/web - TS, Tailwind, shadcn/ui, ECharts, TanStack)"]
    Nginx -->|/api/v1 & /api/sse| NestAPI["NestJS Modular Monolith API (apps/api - REST, OpenAPI, RBAC, SSE/WS)"]

    NextWeb -->|REST JSON + SSE| NestAPI
    WorkerGate --> NestAPI

    NestAPI -->|Prisma ORM| Postgres[("PostgreSQL 16 (Primary Relational Store)")]
    NestAPI -->|Cache, Sessions, Pub/Sub| Redis[("Redis (Cache, Rate Limit, SSE Bus, BullMQ Broker)")]
    NestAPI -->|Enqueue Jobs| BullMQ["BullMQ Background Workers (Sync, Exports, Reminders, Reports)"]
    BullMQ --> Postgres
    BullMQ --> Redis
    BullMQ --> S3[("S3-Compatible Private Object Storage (MinIO / S3)")]
    NestAPI -->|Presigned URLs & Stream Proxy| S3
```

---

## 2. Technology Stack & Compatibility Policy

| Layer | Technology | Role & Design Notes |
| --- | --- | --- |
| **Frontend** | Next.js (App Router), TypeScript | SSR/CSR hybrid, route-level RBAC guards, localized `lo` (default) & `en` UI |
| **UI & Icons** | Tailwind CSS, shadcn/ui, Lucide Icons | Design tokens: `#0057B8` primary, `#10233F` sidebar navy, `#0EA5E9` accent, `#F1F5F9` canvas, `Noto Sans Lao`, Light/Dark |
| **Charts & Tables** | Apache ECharts, TanStack Table, TanStack Query | Interactive charts with click cross-filtering, server-side table sorting/pagination, query caching & SSE invalidation |
| **Backend** | NestJS, TypeScript, OpenAPI 3.1 | Clean module encapsulation (`M01`–`M15`), class-validator/Zod DTOs, Swagger docs |
| **Database & ORM** | PostgreSQL 16, Prisma ORM | Strict relational integrity, migrations, transactional boundaries (`$transaction`), UTC `TIMESTAMPTZ` |
| **Queues & Cache** | Redis, BullMQ | ZKTeco sync jobs, leave/task SLA reminders, scheduled reports, async heavy `.xlsx`/`.pdf` exports, SSE event fan-out |
| **Object Storage** | S3-Compatible (MinIO / S3) | Private bucket only, SHA-256 verification, short-lived signed downloads |
| **Live Updates** | Server-Sent Events (SSE) + WebSocket fallback | Real-time attendance punches, approval inbox updates, notifications, dashboard refresh timestamps |
| **Infrastructure** | Docker Compose, Nginx, Git | Reproducible environments, TLS termination, security headers, container isolation |

---

## 3. Modular Monolith Structure & 15 Module Boundaries

### 3.1 Backend & Monorepo Layout
```text
apps/
├── web/                  # Next.js frontend (app shell, design tokens, 15 module UIs)
└── api/
    └── src/
        ├── common/       # Correlation ID middleware, RFC 7807 ProblemDetailsExceptionFilter
        ├── platform/     # PrismaService, Redis/BullMQ, PrivateStorageService (S3 & local-private)
        ├── health/       # /api/v1/health & /api/v1/health/ready
        ├── foundation/   # /api/v1/foundation/overview (Phase 02 live org/dept/module verification)
        └── modules/      # M01..M15 bounded NestJS modules (Phase 03+)
services/
└── attendance-gateway/   # ZKTeco K50 ADMS/TCP collector microservice (Phase 02 skeleton -> Phase 05 sync)
packages/
├── ui/                   # Shared UI primitives & M-Office design tokens
├── types/                # Shared TypeScript API/domain contracts
├── validation/           # Shared Zod env & DTO schemas
└── config/               # Shared ESLint, Asia/Vientiane helpers & Lao/English dictionaries
database/
├── prisma/schema.prisma  # PostgreSQL Prisma schema
├── migrations/           # Versioned SQL migrations
└── seeds/                # Repeatable core seed & optional 103-demo dataset
infrastructure/
├── docker/               # Dockerfiles for web, api, attendance-gateway
└── nginx/                # Reverse proxy config with security headers & SSE buffering off
```

### 3.2 Module Boundaries & Allowed Dependency Matrix

> **Boundary Rule:** A module MAY only mutate tables it owns. Cross-module reads use exported service facades or parameterized read contracts; cross-module side effects use domain events or explicit orchestrating transactions via `M07` Digital Approval Center.

| Module | Owned Domain Entities | Incoming Dependencies (Reads / Facades) | Emitted Domain Events |
| --- | --- | --- | --- |
| **M01 Master Dashboard** | `dashboard_snapshots` (optional cache/materialized views) | Read-only aggregation contracts from `M02`–`M11` | `dashboard.refreshed` |
| **M02 Human Resources** | `employees`, `employee_contracts`, `positions`, `job_grades`, `employee_documents`, `employee_status_history` | `M15` (`departments`), `platform.storage`, `M14` (`audit`) | `hr.employee.created`, `hr.employee.transferred`, `hr.employee.offboarded` |
| **M03 Attendance Management** | `biometric_devices`, `device_sync_jobs`, `device_user_mappings`, `attendance_raw_logs`, `attendance_daily_records`, `shift_policies` | `M02` (active roster), `M04` (approved leaves & holidays), `M07` (corrections) | `attendance.punch.ingested`, `attendance.daily.reconciled`, `attendance.device.alert` |
| **M04 Leave Management** | `leave_types`, `leave_policies`, `leave_balances`, `leave_requests`, `leave_attachments`, `holiday_calendars` | `M02` (employee/dept), `M07` (approval engine), `platform.storage` | `leave.request.submitted`, `leave.request.approved`, `leave.request.rejected` |
| **M05 Document Management** | `doc_registries`, `documents`, `document_versions`, `document_attachments`, `document_routings`, `document_archives` | `M02` (staff/recipients), `M15` (departments), `M07` (document signoff), `platform.storage` | `document.registered`, `document.routed`, `document.approved`, `document.archived` |
| **M06 Task & Project Mgmt** | `projects`, `tasks`, `task_assignees`, `task_comments`, `task_attachments`, `task_dependencies` | `M02` (assignees), `M05` (optional doc link), `M10` (meeting action link), `platform.storage` | `task.assigned`, `task.status.changed`, `task.overdue` |
| **M07 Digital Approval Center** | `approval_workflows`, `approval_workflow_steps`, `approval_instances`, `approval_step_actions`, `approval_delegations` | `M02` (org hierarchy), `M15` (roles); dispatches outcome callbacks to `M03`/`M04`/`M05`/`M08`/`M09`/`M10` | `approval.instance.created`, `approval.step.acted`, `approval.instance.completed` |
| **M08 Asset Management** | `asset_categories`, `assets`, `asset_assignments`, `asset_maintenance_logs`, `asset_disposals` | `M02` (custodians), `M15` (departments), `M07` (disposals) | `asset.assigned`, `asset.returned`, `asset.maintenance.due` |
| **M09 Vehicle Management** | `vehicles`, `drivers`, `vehicle_requests`, `vehicle_trip_logs`, `vehicle_maintenance_logs`, `vehicle_fuel_logs` | `M02` (requesters), `M07` (trip approval), `M15` (departments) | `vehicle.requested`, `vehicle.dispatched`, `vehicle.trip.completed` |
| **M10 Meeting & Room Booking** | `meeting_rooms`, `room_bookings`, `meetings`, `meeting_attendees`, `meeting_minutes` | `M02` (attendees), `M07` (restricted rooms), `M06` (follow-up task creation) | `meeting.booked`, `meeting.cancelled`, `meeting.minutes.published` |
| **M11 Announcements & Notif.** | `announcements`, `announcement_targets`, `announcement_reads`, `notifications`, `notification_preferences` | Subscribes to domain events from `M02`–`M10`, `M14`; uses `platform.sse` | `announcement.published`, `notification.dispatched` |
| **M12 Employee Self-Service** | `ess_profile_change_requests` | Scoped `OWN` facade over `M02`–`M11` | `ess.profile_change.requested` |
| **M13 Reports & Analytics** | `report_templates`, `report_schedules`, `report_export_jobs` | Read-only scoped aggregation across `M01`–`M12`, `M14`, `platform.export`, `platform.storage` | `report.export.completed` |
| **M14 Security & Audit** | `users`, `user_sessions`, `refresh_tokens`, `audit_logs`, `security_events`, `export_logs` | `platform.auth`, `M15` (role bindings) | `security.login.failed`, `security.session.revoked`, `security.anomaly.detected` |
| **M15 System Administration** | `organization_settings`, `departments`, `roles`, `permissions`, `role_permissions`, `user_roles`, `system_configs`, `i18n_overrides`, `file_objects` | `M14` (audit), `platform.health` | `admin.department.updated`, `admin.rbac.updated`, `admin.config.updated` |

---

## 4. Core Data Flow & Workflow Diagrams

### 4.1 Unified Digital Approval Workflow (`M04` / `M05` / `M09` -> `M07` -> `M11`)

```mermaid
sequenceDiagram
    actor Staff as Employee / Initiator
    participant Domain as Source Module (e.g., M04 Leave / M05 Doc / M09 Vehicle)
    participant Approval as M07 Approval Engine
    participant DB as PostgreSQL (Transaction)
    participant Notify as M11 + SSE Bus
    actor Approver as Approver / Delegate

    Staff->>Domain: Submit request (DTO validated)
    Domain->>Approval: Create approval instance from active workflow rule
    Approval->>DB: TX: Insert request (PENDING) + approval_instance + Step 1 + audit_log
    DB-->>Approval: Committed
    Approval-->>Notify: Emit approval.instance.created
    Notify-->>Approver: Real-time SSE notification & inbox badge update

    Approver->>Approval: Act (APPROVE / REJECT / RETURN)
    Approval->>DB: TX: Verify active step + scope/delegation -> update step_action + advance or finalize
    alt Final Step Approved
        Approval->>Domain: Execute domain finalization callback inside same/linked TX (e.g., deduct leave balance, mark attendance ON_LEAVE, book vehicle)
        Approval->>DB: Commit final state + audit_log
    else Rejected or Returned
        Approval->>Domain: Mark source record REJECTED / RETURNED
    end
    Approval-->>Notify: Emit approval.instance.completed
    Notify-->>Staff: Real-time SSE update + dashboard cache invalidation
```

### 4.2 Biometric Attendance Ingestion to Live Dashboard (`M03` -> `M01`)

```mermaid
flowchart LR
    K50["ZKTeco K50 (LHSE-FSCAN.008)"] -->|Push ADMS / Encrypted Sync| Collector["M03 Ingestion Endpoint / Worker"]
    Collector -->|Deduplicate by device+pin+ts| Raw["attendance_raw_logs"]
    Raw -->|Enqueue BullMQ Job| Reconciler["Shift Reconciler (Asia/Vientiane)"]
    Shift["shift_policies + holiday_calendars + M04 approved leave"] --> Reconciler
    Reconciler -->|Upsert TX| Daily["attendance_daily_records"]
    Daily -->|Invalidate Redis + Emit Event| SSE["SSE Stream (/api/v1/sse/events)"]
    SSE -->|QueryClient Invalidate| Dash["M03 Attendance & M01 Master Dashboards"]
```

### 4.3 Private S3 File Upload & RBAC-Scoped Download (`M05` / `M02` / `M04`)

```mermaid
sequenceDiagram
    actor User as Authenticated User
    participant Web as Next.js Client
    participant API as NestJS API + RBACGuard
    participant S3 as Private S3 / MinIO
    participant DB as PostgreSQL

    User->>Web: Select file to attach
    Web->>API: POST /api/v1/files/presign-upload (filename, mime, size)
    API->>API: Validate RBAC permission, MIME whitelist, max size
    API-->>Web: Short-lived presigned PUT URL + fileObjectId (PENDING)
    Web->>S3: Direct PUT binary to private bucket
    Web->>API: POST /api/v1/files/{id}/confirm (checksum)
    API->>S3: HeadObject / verify size & SHA-256
    API->>DB: Mark file_objects status=ACTIVE + audit_log

    User->>Web: Click Download / Preview
    Web->>API: GET /api/v1/documents/{docId}/files/{fileId}/download
    API->>API: Enforce RBAC + Dept Scope + Document Confidentiality Tier
    API->>DB: Insert audit_log (FILE_ACCESSED)
    API-->>Web: Short-lived (<=300s) signed GET URL (or authorized stream)
```

### 4.4 Document Lifecycle State Machine (`M05`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Created / Uploaded
    DRAFT --> REGISTERED: Assign Registry Number
    REGISTERED --> ROUTED: Send to Dept / Officer
    ROUTED --> IN_APPROVAL: Trigger M07 Workflow
    IN_APPROVAL --> ROUTED: Returned for Revision
    IN_APPROVAL --> APPROVED: Final Digital Approval
    IN_APPROVAL --> REJECTED: Rejected
    APPROVED --> ARCHIVED: Retention / Archive Action
    REJECTED --> ARCHIVED: Closed & Archived
    ARCHIVED --> [*]
```

---

## 5. Frontend Architecture & Design System Integration

- **Shell Structure (Implemented Phase 04):**
  - Collapsible left navy sidebar (`#10233F`, desktop `lg:w-72` / `lg:w-20` persisted state) on Desktop, and responsive slide-over drawer (`< lg`) on Tablet & Mobile (`AppShell` in `apps/web/src/components/app-shell.tsx`).
  - Sticky header with dynamic hierarchical breadcrumbs, live SSE indicator, `Ctrl+K` permission-aware Global Search (`GET /api/v1/search`), real-time Bell Notification Center (`GET /api/v1/notifications`), `lo`/`en` language toggle, Light/Dark mode toggle, and User Profile Menu.
- **Zero Hardcoded Strings:**
  - Typed translation dictionaries under `packages/config/src/index.ts` (`loDictionary` default, `enDictionary` secondary) verified for 100% key parity by `packages/config/src/config.spec.ts`.
- **Dashboard & Chart Component Kit (`@moffice/ui` & `apps/web/src/components/dashboard`):**
  - Reusable primitives: `DashboardLayout`, `KpiCard`, `DateRangeFilter`, `DepartmentFilter`, `DataTable` (`@tanstack/react-table`), `StatusBadge`, `FormDialog`, `ConfirmationDialog`, `FileUploader` (`/api/v1/storage/presign-upload` + PUT + `/confirm`), `AuditTimeline`, `ApprovalTimeline`, `EmptyState`, `ErrorState`, `SkeletonLoader`, and `ExportMenu`.
  - Apache ECharts suite (`charts.tsx` & `chart-options.ts`): `InteractiveChart`, `LineChart`, `BarChart`, `StackedBarChart`, `AreaChart`, `DonutChart`, `HeatmapChart`, `GaugeChart`, and `CalendarHeatmapChart`, with URL-persisted filters (`use-url-filters.ts`) and per-user saved widget preferences (`PUT/GET /api/v1/preferences/widgets/:moduleCode`). See [DASHBOARDS.md](DASHBOARDS.md) for all 15 module definitions.

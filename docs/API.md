# docs/API.md — REST API Conventions, Error Format & Endpoint Inventory

**Protocol:** REST JSON over HTTPS (OpenAPI 3.1 at `/api/docs`) + Server-Sent Events (`/api/v1/sse/events`)  
**Base Prefix:** `/api/v1`  
**Timestamps:** ISO-8601 UTC strings (`2026-11-26T06:48:24.000Z`); business date filters interpreted in `Asia/Vientiane` (`UTC+7`).

---

## 1. HTTP Conventions & Request Headers

| Header             | Required                               | Purpose                                                                                                     |
| ------------------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Authorization`    | Protected routes                       | `Bearer <access_jwt>` (short-lived token; refresh handled via `HttpOnly` cookie)                            |
| `Accept-Language`  | Optional (`lo` default)                | Determines localized server message fallback (`lo` or `en`)                                                 |
| `X-Correlation-Id` | Recommended (auto-generated if absent) | End-to-end request tracing across Web -> API -> BullMQ -> Audit Log                                         |
| `Idempotency-Key`  | State-creating retries                 | UUID key preventing duplicate creation on leave submissions, approvals, vehicle bookings, or device retries |

---

## 2. Standard Pagination, Filtering & Dashboard Query Contract

### 2.1 Standard List Query Parameters

```text
?page=1&pageSize=20&sortBy=createdAt&sortDir=desc&search=...&departmentId=DEPT_01&from=2026-11-01&to=2026-11-30
```

- `page` (int >= 1, default `1`), `pageSize` (int `1..100`, default `20`)
- `sortDir`: `asc | desc`
- `departmentId`: UUID or department code (`DEPT_01`–`DEPT_05`), further intersected with caller's RBAC `data_scope` (unauthorized `departmentId` returns `403 RBAC_SCOPE_DENIED`).
- `from` / `to`: Inclusive `YYYY-MM-DD` dates interpreted as `Asia/Vientiane` day boundaries converted to UTC ranges on the server.
- `crossFilterKey` / `crossFilterValue`: Passed when user clicks an ECharts chart element to cross-filter the TanStack Table.

### 2.2 Standard Success Envelope (CRUD / List)

```json
{
  "data": [],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 103,
    "totalPages": 6,
    "lastUpdatedUtc": "2026-11-26T06:48:24.000Z",
    "timezone": "Asia/Vientiane",
    "correlationId": "8f2b0d2c-1c7a-4b1b-9a21-6f3b0d6a1201"
  }
}
```

### 2.3 Standard Server-Side Dashboard Aggregation Contract

Every module `M01`–`M15` exposes `GET /api/v1/<module>/dashboard`:

```json
{
  "data": {
    "kpis": [
      {
        "key": "active_staff",
        "labelKey": "hr.kpi.activeStaff",
        "value": 103,
        "unit": "count",
        "deltaPct": 1.9,
        "trend": "up",
        "sparkline": [100, 101, 101, 102, 103],
        "drillDownRoute": "/hr/employees?status=ACTIVE"
      }
    ],
    "charts": {
      "byDepartment": {
        "chartType": "bar",
        "crossFilterKey": "departmentCode",
        "series": [{ "key": "DEPT_01", "labelKey": "dept.DEPT_01", "value": 24 }]
      }
    },
    "table": {
      "items": [],
      "page": 1,
      "pageSize": 20,
      "total": 103
    }
  },
  "meta": {
    "lastUpdatedUtc": "2026-11-26T06:48:24.000Z",
    "timezone": "Asia/Vientiane",
    "appliedScope": "GLOBAL",
    "appliedFilters": {
      "departmentId": null,
      "from": "2026-11-01",
      "to": "2026-11-26"
    },
    "correlationId": "8f2b0d2c-1c7a-4b1b-9a21-6f3b0d6a1201"
  }
}
```

---

## 3. Standard Error Response Format (RFC 7807 Aligned)

All non-2xx responses use `application/problem+json` (or consistent JSON error body) with structured codes, localized translation keys, field-level validation issues, and never expose stack traces or secrets in production:

```json
{
  "type": "https://m-office.lhse.internal/errors/VALIDATION_FAILED",
  "title": "Validation Failed",
  "status": 422,
  "code": "VALIDATION_FAILED",
  "messageKey": "errors.validation.failed",
  "detail": "One or more request fields failed validation.",
  "correlationId": "8f2b0d2c-1c7a-4b1b-9a21-6f3b0d6a1201",
  "timestampUtc": "2026-11-26T06:48:24.000Z",
  "errors": [
    {
      "field": "endDate",
      "code": "DATE_RANGE_INVALID",
      "messageKey": "leave.errors.endDateBeforeStartDate"
    }
  ]
}
```

### Canonical Domain Error Codes

| HTTP Status | Code                                                         | Description                                                                     |
| ----------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `400`       | `BAD_REQUEST`                                                | Malformed JSON or unsupported query syntax                                      |
| `401`       | `AUTH_UNAUTHORIZED` / `AUTH_TOKEN_EXPIRED`                   | Missing, expired, or revoked access/refresh token                               |
| `403`       | `RBAC_PERMISSION_DENIED` / `RBAC_SCOPE_DENIED`               | Missing module permission or unauthorized department/confidentiality tier       |
| `404`       | `RESOURCE_NOT_FOUND`                                         | Record missing or outside caller's permitted visibility scope                   |
| `409`       | `CONFLICT_STATE` / `CONFLICT_BOOKING` / `CONFLICT_DUPLICATE` | Optimistic lock mismatch, room/vehicle overlap, or duplicate unique key         |
| `422`       | `VALIDATION_FAILED` / `POLICY_VIOLATION`                     | DTO schema invalid or business rule violation (e.g. insufficient leave balance) |
| `423`       | `AUTH_ACCOUNT_LOCKED`                                        | Temporary lockout after repeated failed login attempts                          |
| `429`       | `RATE_LIMIT_EXCEEDED`                                        | Redis rate limiter triggered                                                    |
| `502`       | `DEVICE_SYNC_FAILED` / `STORAGE_UNAVAILABLE`                 | Upstream ZKTeco terminal or S3 storage error                                    |

---

## 4. Real-Time SSE & Export Contracts

### 4.1 SSE Event Stream (`GET /api/v1/sse/events`)

- Authenticated via session/cookie or short-lived SSE ticket; server filters outbound events so users ONLY receive events permitted for their `userId` and `departmentId` scope.
- Event payload format:
  ```text
  event: module.invalidate
  id: evt_01JDR92K...
  data: {"module":"attendance","event":"attendance.punch.ingested","departmentId":"DEPT_01","occurredAtUtc":"2026-11-26T06:48:24.000Z"}
  ```

### 4.2 Permission-Aware Export Endpoint (`POST /api/v1/<module>/export`)

- Body: `{ "format": "xlsx" | "pdf", "filters": { ... }, "locale": "lo" | "en" }`
- Requires `<module>:export` permission; enforces caller data scope (`GLOBAL`/`DEPARTMENT`/`OWN`) and logs every export in `export_logs`.

---

## 5. Complete Endpoint Inventory (15 Modules + Shared Core)

| Domain                   | Endpoints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Core / Auth / Files**  | `GET /api/v1/health`, `GET /api/v1/health/ready`, `GET /api/v1/health/maintenance` _(Phase 20 live)_, `GET /api/v1/health/prometheus` _(Phase 20 bearer-gated)_, `GET /api/v1/foundation/overview`, `POST /api/v1/auth/login` _(Phase 03 live)_, `POST /api/v1/auth/mfa/verify` _(Phase 03 live)_, `POST /api/v1/auth/refresh` _(Phase 03 live)_, `POST /api/v1/auth/logout` _(Phase 03 live)_, `GET /api/v1/auth/me` _(Phase 03 live)_, `POST /api/v1/auth/activate` _(Phase 03 live)_, `POST /api/v1/auth/password-reset/request` _(Phase 03 live)_, `POST /api/v1/auth/password-reset/confirm` _(Phase 03 live)_, `POST /api/v1/auth/change-password` _(Phase 03 live)_, `POST /api/v1/auth/mfa/setup` & `confirm` & `disable` _(Phase 03 live)_, `GET/DELETE /api/v1/auth/sessions` _(Phase 03 live)_, `GET/POST /api/v1/storage/*` & `POST /api/v1/storage/:id/confirm` & `GET /api/v1/storage/:id/download` _(Phase 04 live)_, `GET /api/v1/search` _(Phase 04 live)_, `GET /api/v1/notifications` & `PATCH /api/v1/notifications/:id/read` & `POST /api/v1/notifications/read-all` _(Phase 04 live)_, `GET/PUT /api/v1/preferences/widgets/:moduleCode` _(Phase 04 live)_, `GET /api/v1/sse/events` _(Phase 03 live)_ |
| **M01 Master Dashboard** | `GET /api/v1/master-dashboard/dashboard` _(Phase 17 live)_, `POST /api/v1/master-dashboard/export` _(Phase 17 live — `.xlsx` / `.pdf`)_ |
| **M02 Human Resources**  | `GET /api/v1/hr/dashboard` _(Phase 05 live)_, `POST /api/v1/hr/export` _(Phase 05 live)_, `GET/POST /api/v1/hr/employees` _(Phase 05 live)_, `GET/PATCH /api/v1/hr/employees/:id` _(Phase 05 live)_, `POST /api/v1/hr/employees/:id/deactivate` / `reactivate` / `contracts` / `documents` / `contacts` _(Phase 05 live)_, `PATCH /api/v1/hr/contracts/:id` _(Phase 05 live)_, `GET /api/v1/hr/documents/:id/download` _(Phase 05 live)_, `DELETE /api/v1/hr/contacts/:id` _(Phase 05 live)_, `GET /api/v1/hr/employees/import/template` & `POST /api/v1/hr/employees/import/preview` / `commit` _(Phase 05 live)_, `GET/POST/PATCH /api/v1/hr/departments` _(Phase 05 live)_, `GET /api/v1/hr/job-grades` _(Phase 05 live)_, `GET/POST/PATCH /api/v1/hr/positions` _(Phase 05 live)_, `GET /api/v1/hr/org-chart` _(Phase 05 live)_, `GET /api/v1/hr/kpi/dashboard` & `POST /api/v1/hr/kpi/export` & `GET/POST/PATCH /api/v1/hr/kpi/cycles|templates` & `POST/GET /api/v1/hr/kpi/evaluations` & `GET /api/v1/hr/kpi/history/:employeeId` & `POST .../self-assessment|manager-review` _(Phase B live)_ |
| **M03 Attendance**       | `GET /api/v1/attendance/dashboard` _(Phase 06 live)_, `POST /api/v1/attendance/export` _(Phase 06 live)_, `POST /api/v1/attendance/punches` _(Phase 06 live)_, `POST /api/v1/attendance/process` _(Phase 06 live)_, `GET /api/v1/attendance/timesheets` _(Phase 06 live)_, `GET/POST /api/v1/attendance/schedules` & `PATCH .../schedules/:id` _(Phase 06 live)_, `GET/POST /api/v1/attendance/shifts` & `PATCH .../shifts/:id` _(Phase 06 live)_, `GET/POST /api/v1/attendance/employee-shifts` & `POST .../bulk-department` _(Phase 06 live)_, `GET/POST /api/v1/attendance/holidays` & `PATCH .../holidays/:id` _(Phase 06 live)_, `GET/POST /api/v1/attendance/corrections`, `POST .../corrections/:id/approve` / `reject` / `cancel` _(Phase 06 live, synced with M07 in Phase 09)_, `GET /api/v1/attendance/import/template` & `POST .../preview` / `commit` _(Phase 06 live)_, `GET /api/v1/attendance/devices/dashboard` _(Phase 07 live)_, `POST /api/v1/attendance/devices/export` _(Phase 07 live)_, `POST/PATCH /api/v1/attendance/devices/:id`, `POST .../rotate-credentials`, `.../precheck`, `.../authorize-physical`, `.../sync`, `.../usb-import`, `POST /api/v1/attendance/devices/queue/flush`, `POST/DELETE /api/v1/attendance/devices/mappings`, `POST .../quarantine/:id/resolve` / `ignore`, `POST .../failed/:id/retry` / `dismiss`, `POST /api/v1/integrations/attendance/events` & `GET /api/v1/integrations/attendance/gateway-config` _(Phase 07 live)_, `GET /api/v1/overtime/dashboard`, `POST /api/v1/overtime/export`, `GET /api/v1/overtime/payroll-interface`, `GET/POST/PATCH /api/v1/overtime/requests`, `POST /api/v1/overtime/requests/:id/submit|decide|verify-actual|cancel` _(Phase B live)_ |
| **M04 Leave**            | `GET /api/v1/leave/dashboard`, `GET /api/v1/leave/calendar`, `GET/POST/PATCH /api/v1/leave/requests`, `POST /api/v1/leave/requests/:id/submit|decide|cancel|cancel-request`, `GET /api/v1/leave/requests/:id/attachments/:fileId`, `GET /api/v1/leave/balances` & `POST .../balances/initialize|adjust`, `GET/POST /api/v1/leave/entitlements` & `POST .../expire-sweep`, `GET /api/v1/leave/transactions`, `GET/POST/PATCH /api/v1/leave/types`, `GET/POST/PATCH /api/v1/leave/policies` & `POST .../policies/:id/approve`, `GET/POST /api/v1/leave/holiday-calendars`, `GET /api/v1/leave/payroll-interface`, `POST /api/v1/leave/export` _(Phase B live)_ |
| **M05 Documents**        | `GET /api/v1/documents/dashboard` _(Phase 10 live)_, `POST /api/v1/documents/export` _(Phase 10 live)_, `POST /api/v1/documents/categories` _(Phase 10 live)_, `POST /api/v1/documents/registries` _(Phase 10 live)_, `POST /api/v1/documents/verify-qr` _(Phase 10 live)_, `POST /api/v1/documents` _(Phase 10 live)_, `GET/PATCH /api/v1/documents/:id` _(Phase 10 live)_, `POST /api/v1/documents/:id/versions` _(Phase 10 live)_, `POST /api/v1/documents/:id/attachments` _(Phase 10 live)_, `POST /api/v1/documents/:id/submit` _(Phase 10 live)_, `POST /api/v1/documents/:id/route` _(Phase 10 live)_, `POST /api/v1/documents/:id/acknowledge` _(Phase 10 live)_, `POST /api/v1/documents/:id/dispatch` _(Phase 10 live)_, `POST /api/v1/documents/:id/archive` _(Phase 10 live)_, `POST /api/v1/documents/:id/qr-token` _(Phase 10 live)_, `GET /api/v1/documents/:id/preview` _(Phase 10 live)_, `GET /api/v1/documents/:id/download` _(Phase 10 live)_ |
| **M06 Tasks & Projects** | `GET /api/v1/tasks/dashboard` _(Phase 11 live)_, `POST /api/v1/tasks/export` _(Phase 11 live)_, `POST /api/v1/tasks/automation/sweep` _(Phase 11 live)_, `GET/POST /api/v1/tasks/statuses` & `PATCH .../statuses/:id` _(Phase 11 live)_, `POST /api/v1/tasks/projects` _(Phase 11 live)_, `GET/PATCH /api/v1/tasks/projects/:id` _(Phase 11 live)_, `PUT /api/v1/tasks/projects/:id/members` _(Phase 11 live)_, `POST /api/v1/tasks` _(Phase 11 live)_, `GET/PATCH/DELETE /api/v1/tasks/:id` _(Phase 11 live)_, `PATCH /api/v1/tasks/:id/status` _(Phase 11 live)_, `PUT /api/v1/tasks/:id/assignees` _(Phase 11 live)_, `POST /api/v1/tasks/:id/subtasks` & `PATCH .../subtasks/:subtaskId` _(Phase 11 live)_, `POST /api/v1/tasks/:id/dependencies` & `DELETE .../dependencies/:depId` _(Phase 11 live)_, `POST /api/v1/tasks/:id/comments` _(Phase 11 live)_, `POST /api/v1/tasks/:id/attachments` & `GET .../attachments/:attachmentId/download` _(Phase 11 live)_ |
| **M07 Approval Center**  | `GET /api/v1/approvals/dashboard` _(Phase 09 live)_, `POST /api/v1/approvals/export` _(Phase 09 live)_, `POST /api/v1/approvals/instances` _(Phase 09 live)_, `GET /api/v1/approvals/instances/:id` _(Phase 09 live)_, `POST /api/v1/approvals/instances/:id/act` / `resubmit` / `cancel` _(Phase 09 live)_, `GET /api/v1/approvals/instances/:id/attachments/:fileId/download` _(Phase 09 live)_, `GET/POST /api/v1/approvals/workflows` _(Phase 09 live)_, `POST /api/v1/approvals/workflows/:id/versions` _(Phase 09 live)_, `GET/POST /api/v1/approvals/delegations` & `DELETE /api/v1/approvals/delegations/:id` _(Phase 09 live)_, `POST /api/v1/approvals/escalations/sweep` _(Phase 09 live)_ |
| **M08 Assets**           | `GET /api/v1/assets/dashboard`, `GET/POST/PATCH /api/v1/assets`, `POST /api/v1/assets/:id/assign`, `POST /api/v1/assets/:id/return`, `POST /api/v1/assets/:id/maintenance`, `POST /api/v1/assets/:id/dispose`, `POST /api/v1/assets/export`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **M09 Vehicles**         | `GET /api/v1/vehicles/dashboard` _(Phase 13 live)_, `POST /api/v1/vehicles/export` _(Phase 13 live — `.xlsx` / `.pdf`)_, `GET /api/v1/vehicles/availability` _(Phase 13 live — `Asia/Vientiane` occupancy slots)_, `GET/POST /api/v1/vehicles` & `GET/PATCH /api/v1/vehicles/:id` _(Phase 13 live)_, `GET /api/v1/vehicles/drivers/list` & `POST /api/v1/vehicles/drivers` & `PATCH .../drivers/:id` _(Phase 13 live — PII-masked license)_, `GET/POST /api/v1/vehicles/requests` & `PATCH .../requests/:id` & `POST .../requests/:id/assign` / `resubmit` / `cancel` / `dispatch` / `return` _(Phase 13 live — `pg_advisory_xact_lock` conflict check & `M07` sync)_, `POST /api/v1/vehicles/fuel` _(Phase 13 live)_, `POST/PATCH /api/v1/vehicles/maintenance` _(Phase 13 live)_, `POST /api/v1/vehicles/reminders/sweep` _(Phase 13 live)_ |
| **M10 Meetings & Rooms** | `GET /api/v1/meetings/dashboard` _(Phase 14 live)_, `POST /api/v1/meetings/export` _(Phase 14 live)_, `GET /api/v1/meetings/availability` _(Phase 14 live)_, `GET/POST /api/v1/meetings/rooms` & `PATCH .../rooms/:roomId` _(Phase 14 live)_, `POST /api/v1/meetings/bookings` _(Phase 14 live)_, `GET/PATCH /api/v1/meetings/:id` _(Phase 14 live)_, `POST /api/v1/meetings/:id/cancel` _(Phase 14 live)_, `POST /api/v1/meetings/:id/rsvp` _(Phase 14 live)_, `POST /api/v1/meetings/:id/attendance` _(Phase 14 live)_, `PUT /api/v1/meetings/:id/minutes` _(Phase 14 live)_, `POST /api/v1/meetings/:id/attachments` & `GET .../attachments/:attachmentId/download` _(Phase 14 live)_, `POST /api/v1/meetings/:id/action-items` _(Phase 14 live)_ |
| **M11 Announcements**    | `GET /api/v1/announcements/dashboard`, `GET/POST/PATCH /api/v1/announcements`, `POST /api/v1/announcements/:id/acknowledge`, `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `PUT /api/v1/notifications/preferences`, `POST /api/v1/announcements/export`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **M12 Self-Service**     | `GET /api/v1/ess/dashboard` _(Phase 16 live)_, `POST /api/v1/ess/export` _(Phase 16 live)_, `GET /api/v1/ess/profile` _(Phase 16 live)_, `GET/POST /api/v1/ess/profile-requests` _(Phase 16 live)_, `POST /api/v1/ess/profile-requests/:id/cancel` _(Phase 16 live)_, `POST /api/v1/ess/profile-requests/:id/review` _(Phase 16 live)_, `GET /api/v1/ess/approvals` _(Phase 16 live)_, `GET/PUT /api/v1/ess/preferences` _(Phase 16 live)_ |
| **M13 Reports**          | `GET /api/v1/reports/dashboard` _(Phase 18 live)_, `POST /api/v1/reports/preview` _(Phase 18 live)_, `POST /api/v1/reports/export` _(Phase 18 live — `.xlsx` / `.pdf`)_, `POST /api/v1/reports/run` _(Phase 18 live — BullMQ background / sync jobs)_, `GET /api/v1/reports/jobs/:id` & `/download` & `/retry` _(Phase 18 live)_, `POST/PATCH/DELETE /api/v1/reports/schedules` & `/:id/run-now` _(Phase 18 live)_ |
| **M14 Security & Audit** | `GET /api/v1/security/audit/dashboard` _(Phase 03 live; extended Phase 19 with `sourceFilter`, `auditActivity`, `integrationHealth`, `backupStatus`)_, `POST /api/v1/security/audit/export` _(Phase 03 live)_, `GET /api/v1/security/sessions` _(Phase 03 live)_, `DELETE /api/v1/security/sessions/:id` _(Phase 03 live)_, `POST /api/v1/security/sessions/revoke-user/:userId` _(Phase 03 live)_, `POST /api/v1/security/backups/run`, `POST /api/v1/security/backups/restore-drill`, `PATCH /api/v1/security/backups/policy` _(Phase 19 live — `security:backup:manage`)_                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **M15 System Admin**     | `GET /api/v1/admin/users/dashboard` _(Phase 03 live)_, `POST /api/v1/admin/users/export` _(Phase 03 live)_, `GET/POST/PATCH /api/v1/admin/users` _(Phase 03 live)_, `PUT /api/v1/admin/users/:id/roles` _(Phase 03 live)_, `POST /api/v1/admin/users/:id/lock` / `unlock` / `activation-token` / `reset-token` _(Phase 03 live)_, `GET/POST/PATCH /api/v1/admin/roles` _(Phase 03 live)_, `GET /api/v1/admin/permissions` _(Phase 03 live)_, `PUT /api/v1/admin/roles/:id/permissions` _(Phase 03 live)_, `GET /api/v1/admin/departments` _(Phase 03 live)_, `GET /api/v1/admin/operations/status`, `PATCH /api/v1/admin/operations/maintenance`, `POST /api/v1/admin/operations/monitor-check` _(Phase 20 live)_ |

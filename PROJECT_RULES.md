# PROJECT_RULES.md — M-Office (LHSE) Global Engineering & Governance Rules

**Project:** M-Office Enterprise Digital Office System  
**Organization:** Lao State Enterprise Holding (LHSE)  
**Timezone:** `Asia/Vientiane` (`UTC+7`)  
**Languages:** Lao (`lo`, default), English (`en`, secondary)  
**Target Scale:** 103 employees initially, 5 configurable departments (expandable)  
**Last Updated:** 2026-11-26  

---

## 1. Non-Negotiable Architecture Rules

1. **Modular Monolith Discipline:**
   - The backend (`apps/api`, NestJS) is organized into 15 strictly bounded domain modules (`M01`–`M15`) plus a thin shared platform core.
   - Modules MUST NOT reach directly into another module's database tables via raw SQL or cross-module ORM table joins on write paths. Cross-module interactions MUST go through exported module service contracts, read-only query views/facades, or domain events.
   - Business logic belongs in NestJS domain services and shared pure packages (`packages/shared`), never inside Next.js UI components or database triggers.
2. **Technology Stack (Mutually Compatible Stable Versions):**
   - **Frontend:** Next.js (App Router), TypeScript (strict), Tailwind CSS, shadcn/ui, Lucide Icons, Apache ECharts, TanStack Table, TanStack Query.
   - **Backend:** NestJS, TypeScript (strict), REST API, OpenAPI 3.1 (Swagger), Prisma ORM.
   - **Data & Async:** PostgreSQL, Redis, BullMQ, S3-compatible private object storage (MinIO/S3).
   - **Realtime:** Server-Sent Events (SSE) for unidirectional live dashboard/notification streams and WebSocket gateway where bidirectional presence/sync is required.
   - **Infrastructure:** Docker Compose, Nginx reverse proxy, Git version control.
3. **Configurable Organization & Policy Design:**
   - Never hardcode department names, work schedules, leave quotas, approval hierarchies, or biometric device IP addresses in source code.
   - All 5 initial LHSE departments (`DEPT_01`–`DEPT_05` placeholders until configured), shift policies, leave rules, approval workflows, and device records MUST be database-driven via `M15` System Administration and `M03`/`M04`/`M07` settings.

---

## 2. Design System & Localization Rules

1. **Visual Tokens:**
   - Primary Brand Blue: `#0057B8`
   - Sidebar Navy: `#10233F`
   - Accent Blue: `#0EA5E9`
   - App Background (Light): `#F1F5F9`
   - Primary Typography: `Noto Sans Lao` (paired with clean Latin fallback `Inter` / system sans for English/numbers)
   - Theme Support: Light and Dark modes (`class`-based theme tokens with accessible contrast ratios)
2. **Responsive Breakpoints:**
   - Must support Desktop (`>=1280px`), Tablet (`768px–1279px`), and Mobile (`<768px`) across modern Chromium, Firefox, Safari, and Edge browsers.
   - Responsive sidebar (collapsible desktop rail, tablet drawer/compact rail, mobile drawer + bottom quick-nav).
3. **Zero Hardcoded UI Strings:**
   - Every visible label, button, column header, chart title/tooltip, validation error, toast, and empty/error state MUST come from typed `lo` (default) and `en` translation dictionaries.
   - Code reviews and CI checks reject raw hardcoded UI text literals.
4. **Timezone & Formatting Discipline:**
   - Persist all timestamps in PostgreSQL as UTC (`TIMESTAMPTZ`).
   - Convert and display all business dates, shift boundaries, attendance cutoffs, and export timestamps in `Asia/Vientiane` (`UTC+7`).

---

## 3. Mandatory 10 Requirements for Every Module Dashboard

Every single module (`M01`–`M15`) that exposes a workspace/dashboard MUST implement all 10 requirements via shared platform primitives:

1. **KPI Cards with Drill-Down Actions:** Clicking a KPI card filters the module view or routes to the filtered list.
2. **Interactive Charts & Tooltips:** Built with Apache ECharts, localized tooltips, and light/dark theme synchronization.
3. **Department & Date-Range Filters:** Global/module filter bar supporting the 5 configurable departments and `Asia/Vientiane` date presets/custom ranges.
4. **Chart-to-Table Cross-Filtering:** Clicking a chart bar, slice, or series point filters the module's TanStack Table (and updates URL state) with a visible clear-filter pill.
5. **Searchable, Sortable, Paginated Tables:** Built with TanStack Table backed by server-side pagination, sorting, and search.
6. **Loading, Error & Empty States:** Skeleton loaders, localized retryable error cards, and actionable empty states.
7. **Permission-Aware Excel & PDF Exports:** Server-generated `.xlsx` and `.pdf` exports filtered by the caller's RBAC permissions and department scope, logged in `export_logs` / `audit_logs`.
8. **Live Data Refresh & Last-Updated Timestamp:** SSE/WebSocket invalidation + manual refresh button + explicit localized `Asia/Vientiane` timestamp.
9. **Responsive Layouts:** Clean reflow without horizontal overflow across Desktop, Tablet, and Mobile.
10. **Server-Side Aggregated Dashboard APIs:** Dedicated `/dashboard` endpoints computing KPIs and chart buckets in SQL/backend services—never aggregating full raw tables on the client.

---

## 4. Engineering, Security & Data Privacy Rules

1. **Real Software Only:**
   - Every visible button, link, filter, and form must perform real backend-validated behavior backed by PostgreSQL/Redis/S3.
   - No fake API `200 OK` success responses or silent no-ops.
   - Mock/sample data is strictly forbidden in production code and allowed ONLY when explicitly toggled in non-production demo mode (`DEMO_MODE=true` / `SEED_DEMO_DATA=true`) or isolated test fixtures.
2. **No Invented Real Employee Records:**
   - Never fabricate real-looking employee identities or personal PII as official LHSE staff records.
   - Real employee onboarding uses authenticated admin bulk import (`.xlsx`/`.csv`) or manual HR creation in `M02`.
3. **Authentication, RBAC & Data Scopes:**
   - Every protected API endpoint MUST verify authentication, explicit module permission (`module:resource:action`), and row-level data scope (`GLOBAL`, `DEPARTMENT`, `TEAM_DIRECT`, `OWN`).
   - Passwords hashed with Argon2id; short-lived access JWT paired with rotating `HttpOnly`, `Secure`, `SameSite=Lax` refresh cookies tracked in `user_sessions`.
   - Validate all inputs on both frontend (form feedback) and backend (strict DTO/Zod validation with whitelisted fields).
4. **Private Files & Secrets:**
   - Never store sensitive documents, attachments, or biometric templates in public web directories.
   - Private files reside in S3-compatible storage and are served only via short-lived signed URLs or authenticated RBAC-checked proxy streams.
   - Never commit secrets, device communication keys, JWT secrets, or DB passwords into source code, docs, or logs. Mask sensitive fields in all logs.
5. **Transactions & Audit Trails:**
   - Use `prisma.$transaction` for all multi-step business mutations (approvals, leave balance deductions, document numbering/routing, asset/vehicle assignment, attendance reconciliation).
   - Write immutable audit log entries (`audit_logs`) for authentication events, RBAC changes, exports, approvals, document status transitions, deletions, and device sync actions.
6. **Hardware & Production Safety:**
   - Never probe, connect to, or modify live ZKTeco K50 devices (`LHSE-FSCAN.008` or any LHSE network endpoint) or production databases without explicit written authorization and configured credentials.
   - Never execute destructive database operations (`DROP`, `TRUNCATE`, schema reset on non-empty DB) without explicit approval.

---

## 5. Phase Execution & Documentation Rules

1. Read existing repository files, `PROJECT_RULES.md`, and `PROJECT_STATUS.md` before coding any phase.
2. Implement **only** the requested phase; do not start subsequent phases automatically.
3. Produce an implementation plan and identify risks before modifying/building features; request explicit approval for risky or destructive actions.
4. Preserve completed features, existing migrations, and non-demo data across phases.
5. Write and execute applicable unit, integration, and E2E tests plus lint, type checks, builds, and responsive browser verification (using the browser agent once UI exists).
6. Never claim tests passed if they were not executed; document actual errors, skipped/unapplicable checks, and blocked requirements honestly.
7. Maintain continuously:
   - `PROJECT_RULES.md`
   - `PROJECT_STATUS.md`
   - `CHANGELOG.md`
   - `docs/ARCHITECTURE.md`
   - `docs/DATABASE.md`
   - `docs/API.md`
   - `docs/SECURITY.md`
   - `docs/TESTING.md`
   - `docs/DEPLOYMENT.md`
   - `docs/OPEN_QUESTIONS.md`
8. Stop after completing the requested phase and deliver the 9-point Phase Handoff Report.

# M-Office Enterprise Digital Office System (LHSE)

Enterprise paperless office, HR, ZKTeco K50 biometric attendance, leave, E-Document, approval, asset, vehicle, meeting, and executive analytics platform for **Lao State Enterprise Holding (LHSE)**.

- **Primary Language:** Lao (`lo`), secondary English (`en`)
- **Timezone:** `Asia/Vientiane` (`UTC+7`)
- **Architecture:** Modular Monolith (`apps/web`, `apps/api`, `services/attendance-gateway`, `packages/*`, `database/*`)

---

## Repository Structure

```text
C:\M-Office\
├── apps/
│   ├── web/                       # Next.js 15 App Router frontend (Port 3010)
│   └── api/                       # NestJS 11 modular backend + OpenAPI + BullMQ (Port 4010)
├── services/
│   └── attendance-gateway/        # ZKTeco K50 attendance collector service (Port 4020)
├── packages/
│   ├── ui/                        # Shared UI primitives & M-Office design tokens
│   ├── types/                     # Shared TypeScript domain & API envelope contracts
│   ├── validation/                # Shared Zod env & DTO schemas
│   └── config/                    # Shared ESLint, timezone, and Lao/English i18n dictionaries
├── database/
│   ├── prisma/schema.prisma       # Core Prisma schema (PostgreSQL)
│   ├── migrations/                # Versioned Prisma SQL migrations
│   └── seeds/                     # Repeatable baseline & optional 103-demo seeds
├── infrastructure/
│   ├── docker/                    # Multi-stage Dockerfiles
│   └── nginx/                     # Reverse proxy with security headers & SSE support
├── docs/                          # Phase 01+ SRS, Architecture, DB, API, Security & Ops docs
├── tests/                         # Integration and E2E verification suites
├── docker-compose.yml
├── .env.example
├── PROJECT_RULES.md
└── PROJECT_STATUS.md
```

---

## Prerequisites

- **Node.js** `>= 22` (verified on `v24.22.1`)
- **pnpm** `10.12.1`
- **PostgreSQL** `16` (or Docker Compose)
- **Redis** `7` (or Docker Compose)
- **Docker & Docker Compose** (optional for full containerized stack + MinIO + Nginx)

---

## Local Setup (Reproducible Steps)

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` to set `DATABASE_URL`, `REDIS_URL`, and random 32+ character secrets for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `STORAGE_SIGNING_SECRET`, `DEVICE_CREDENTIAL_KEY`, and `GATEWAY_INTERNAL_TOKEN`.

2. **Install dependencies & generate Prisma Client:**
   ```bash
   pnpm install
   pnpm db:generate
   ```

3. **Run PostgreSQL migrations:**
   ```bash
   pnpm db:migrate:deploy
   ```

4. **Seed core baseline data (repeatable / idempotent):**
   ```bash
   pnpm db:seed
   ```
   Seeds:
   - **LHSE Organization** (`organization_settings`)
   - **5 Configurable Placeholder Departments** (`DEPT_01`–`DEPT_05`)
   - **Core Positions, Permissions & RBAC Roles** (`SUPER_ADMIN`, `EXECUTIVE`, `DEPT_HEAD`, `UNIT_LEAD`, `HR_ADMIN`, `DOC_CONTROLLER`, `FLEET_ASSET_OFFICER`, `AUDITOR`, `EMPLOYEE`)
   - **Development-only test users** (automatically skipped if `NODE_ENV=production`; uses `DEV_SEED_PASSWORD` or runtime CSPRNG generation—never fixed hardcoded passwords).

   Optional explicit demo dataset (103 synthetic non-PII demo employees):
   ```bash
   SEED_DEMO_DATA=true pnpm db:seed:demo
   ```

5. **Run quality checks & tests:**
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm build
   pnpm test
   ```

6. **Start development services:**
   ```bash
   pnpm dev
   ```
   - Web UI: `http://localhost:3010`
   - Core API: `http://localhost:4010/api/v1/health`
   - OpenAPI / Swagger Docs: `http://localhost:4010/api/docs`
   - Attendance Gateway: `http://localhost:4020/health`

---

## Docker Compose Stack

```bash
docker compose up -d --build
```
Exposes Nginx reverse proxy on `http://localhost:${NGINX_PORT:-8080}`, PostgreSQL, Redis, MinIO S3, API, Web, and Attendance Gateway.

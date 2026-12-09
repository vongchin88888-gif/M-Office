# SmartOffice-LHSE — Baseline Audit V2 (`BASELINE-AUDIT-V2`)

**Organization:** Lao Holding State Enterprise (LHSE)  
**Audit Scope:** SmartOffice-LHSE Master Prompt V2.0 — Phase A Baseline Verification & Recovery  
**Audit Date:** 2026-12-09 (`Asia/Vientiane`)  
**Audited Branch:** `chore/phase-a-baseline-ci-recovery` (branched cleanly from verified `main` at `9966a53`)

---

## 1. Repository & Identity Summary

- **Authorized Repository URL:** https://github.com/vongchin88888-gif/M-Office (`origin`: `https://github.com/vongchin88888-gif/M-Office.git`)
- **Baseline Commit SHA on `main`:** `9966a5323821b3f679848153ed167390e97e0a30` (`9966a53`)
- **GitHub Account Verified (`gh api user --jq .login`):** `vongchin88888-gif` (git email configured as `vongchin88888@gmail.com`)
- **Unrelated Workspace Isolation:** Verified that `vongchin88888-gif/Smart-Office-SVANHR` and `vongchin88888-gif/Smart-Office-Complex` are separate GitHub repositories not mixed with `C:\M-Office`.

---

## 2. Host Toolchain & Environment Verification (A3)

| Component                 | Required / Configured                                        | Observed Host Value                                                                                                           | Status              |
| ------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **Node.js**               | `>= 22.0.0` (`package.json`)                                 | `v24.22.1`                                                                                                                    | **PASS**            |
| **Package Manager**       | `pnpm@10.12.1` (`packageManager`)                            | `10.12.1` (`pnpm-lock.yaml` v9.0)                                                                                             | **PASS**            |
| **PostgreSQL**            | PostgreSQL `16`                                              | `postgres (PostgreSQL) 16.15` on `127.0.0.1:5432`                                                                             | **PASS**            |
| **Redis**                 | Redis `7`                                                    | Running daemon on `127.0.0.1:6379`                                                                                            | **PASS**            |
| **Docker Compose Config** | [docker-compose.yml](file:///C:/M-Office/docker-compose.yml) | Defines `postgres`, `redis`, `minio`, `minio-init`, `api`, `attendance-gateway`, `web`, `nginx`                               | **CONFIG VERIFIED** |
| **Docker CLI Binary**     | Container execution runtime                                  | Not installed on Windows host (`Get-Command docker` empty)                                                                    | **HOST LIMITATION** |
| **DB Isolation**          | Never connect tests to prod DB                               | Local `.env` targets `moffice_dev`; Phase A migration checks ran on ephemeral `moffice_phase_a_verify` and dropped it cleanly | **PASS**            |

---

## 3. Master Prompt V2.0 Audit Findings Verification

| Audit Finding                                              | Verification Result in `C:\M-Office`                                                                                                                                                                                                                                                                                                                                                        | Impact & Phase Ownership                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **1. GitHub Actions absent on remote**                     | **CONFIRMED:** `gh api repos/vongchin88888-gif/M-Office/actions/workflows` returned `{"total_count":0,"workflows":[]}`. Restored locally onto `chore/phase-a-baseline-ci-recovery` via `.github/workflows/ci.yml`, `security.yml`, and `e2e.yml`. Remote push remains blocked until host `gh` token receives `workflow` scope.                                                              | Phase A (Recovered locally; pending authorized workflow push) |
| **2. Leave Management route placeholder**                  | **CONFIRMED:** [apps/web/src/app/leave/page.tsx](file:///C:/M-Office/apps/web/src/app/leave/page.tsx) renders `<ModulePlaceholderPage moduleCode="M04" />`. `M07` (`WF_LEAVE_REQUEST_DEFAULT`), `M13` (`RPT-LEAVE-SUMMARY`), and `ApprovedLeaveIntegrationPort` exist as integration hooks.                                                                                                 | **Phase B**                                                   |
| **3. Asset Management route placeholder**                  | **CONFIRMED:** [apps/web/src/app/assets/page.tsx](file:///C:/M-Office/apps/web/src/app/assets/page.tsx) renders `<ModulePlaceholderPage moduleCode="M08" />`.                                                                                                                                                                                                                               | **Phase E**                                                   |
| **4. Announcements route placeholder**                     | **CONFIRMED:** [apps/web/src/app/announcements/page.tsx](file:///C:/M-Office/apps/web/src/app/announcements/page.tsx) renders `<ModulePlaceholderPage moduleCode="M11" />`.                                                                                                                                                                                                                 | **Phase G**                                                   |
| **5. Default leave adapter relies on HR status/overrides** | **CONFIRMED:** [default-leave.adapter.ts](file:///C:/M-Office/apps/api/src/modules/attendance/default-leave.adapter.ts) checks `EmploymentStatus.ON_LEAVE` and in-memory `registeredTestLeaves`.                                                                                                                                                                                            | Replaced in **Phase B**                                       |
| **6. Built-in malware scanner limitations**                | **CONFIRMED:** [default-malware-scanner.adapter.ts](file:///C:/M-Office/apps/api/src/modules/documents/default-malware-scanner.adapter.ts) checks EICAR test pattern, PE/ELF/shebang binaries, MIME magic bytes, and 25 MB limit (`DocumentsService` only). Not full antivirus scanning.                                                                                                    | ClamAV/ICAP adapter planned in **Phase H**                    |
| **7. 103 demo employee count non-authoritative**           | **CONFIRMED:** [demo-103.ts](file:///C:/M-Office/database/seeds/demo-103.ts) seeds 103 synthetic employees only when `SEED_DEMO_DATA=true`. `ops:import` blocks demo data from production.                                                                                                                                                                                                  | External HR package & **Phase B/H**                           |
| **8. Hardware & UAT pending in `PROJECT_STATUS.md`**       | **CONFIRMED:** `LHSE-FSCAN.008` remains `PENDING_PHYSICAL_TEST`; 5-department UAT ([UAT_CHECKLIST.md](file:///C:/M-Office/docs/UAT_CHECKLIST.md)) and handover ([HANDOVER_CHECKLIST.md](file:///C:/M-Office/docs/HANDOVER_CHECKLIST.md)) remain blocked on customer gates; Phase 13 (`M09`) interactive Chrome DevTools audit also remains blocked on host (`DevToolsActivePort` `ENOENT`). | External gates / **Phase H**                                  |

---

## 4. Risk Register

| ID       | Risk Description                                                                                                                                            | Likelihood       | Impact | Mitigation / Action                                                                                                                                          |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RSK-01` | `.github/workflows/*.yml` cannot be pushed with current `gh` OAuth scopes (`workflow` missing)                                                              | High (Immediate) | Medium | Authorize `gh auth refresh -h github.com -s workflow` or upload via PAT/GitHub UI with `workflow` scope after PR review.                                     |
| `RSK-02` | Public repo `M-Office` currently tracks `HR-E-doc_Smart Office-LHSE.docx` and `.pdf` from root baseline `9966a53`                                           | Medium           | Medium | Review whether spec `.docx`/`.pdf` contain confidential LHSE details; switch repo visibility to private or remove specs from public history if needed.       |
| `RSK-03` | `/api/v1/storage/:id/download` permits `SUPER_ADMIN` / `IT_ADMIN` bypass and lacks global malware scan hook outside `M05`                                   | Medium           | High   | Restrict raw `/storage/:id/download` bypasses and enforce `MalwareScannerPort` across storage confirmation + integrate ClamAV/ICAP before Phase H go-live.   |
| `RSK-04` | `pnpm audit --prod` shows 7 remaining non-critical transitive advisories (`4 high`, `3 moderate`) across `zod`, `exceljs>uuid`, `echarts`, `@prisma/config` | Low              | Medium | Mitigated by existing schema validation caps, JSON-only ECharts rendering, and tracking major version upgrades intentionally; zero critical prod advisories. |
| `RSK-05` | Docker CLI absent on Windows host prevents local container stack smoke tests                                                                                | Medium           | Low    | Verified `docker-compose.yml` statically and tested against local PostgreSQL 16.15 + Redis 7; CI runs containerized Postgres/Redis services cleanly.         |
| `RSK-06` | Duplicate UI confirmation modal patterns could emerge when integrating SweetAlert2 in Phase G                                                               | Medium           | Medium | Standardize one shared confirmation/toast abstraction in `@moffice/ui` in Phase G (`ConfirmationDialog` vs SweetAlert2 wrapper).                             |

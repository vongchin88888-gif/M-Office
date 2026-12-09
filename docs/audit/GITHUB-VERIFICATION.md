# SmartOffice-LHSE — GitHub Repository & CI/CD Verification (`GITHUB-VERIFICATION`)

**Verification Date:** 2026-12-09 (`Asia/Vientiane`)  
**Feature Branch Prepared:** `chore/phase-a-baseline-ci-recovery` (not pushed or merged; awaiting human gate)

---

## 1. Repository & Identity Verification Commands (A1)

| Command                                                     | Observed Output                                                                                                                                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git remote -v`                                             | `origin https://github.com/vongchin88888-gif/M-Office.git (fetch)` / `(push)`                                                                                                         |
| `gh api user --jq .login`                                   | `vongchin88888-gif`                                                                                                                                                                   |
| `gh auth status`                                            | Logged in to `github.com` as `vongchin88888-gif` (active, HTTPS, keyring); token scopes: `'gist', 'read:org', 'repo'` _(secondary keyring entry `nokohn` inactive)_                   |
| `git rev-parse HEAD` (prior to creating feature branch)     | `9966a5323821b3f679848153ed167390e97e0a30`                                                                                                                                            |
| `git log -5 --oneline`                                      | `9966a53 feat(m-office): synchronize LHSE Enterprise Digital Office platform (phases 01-20 & phase 13 M09)`                                                                           |
| `git branch -a`                                             | `* main` -> branched cleanly to `chore/phase-a-baseline-ci-recovery`                                                                                                                  |
| `gh api repos/vongchin88888-gif/M-Office/actions/workflows` | `{"total_count":0,"workflows":[]}`                                                                                                                                                    |
| `gh api repos/vongchin88888-gif/M-Office/contents`          | Confirmed `M-Office` monorepo (`apps/`, `packages/`, `database/`, `services/`, `tests/`, `pnpm-lock.yaml`). Confirmed distinct from `Smart-Office-SVANHR` and `Smart-Office-Complex`. |

---

## 2. GitHub Actions Recovery Findings (A5)

- **Root Cause Confirmed:** `origin/main` (`9966a53`) genuinely has `0` workflows (`{"total_count":0,"workflows":[]}`), and `.github/workflows/ci.yml` sat untracked locally (`?? .github/`) because the active `gh` OAuth token (`gist`, `read:org`, `repo`) lacks `workflow` scope required by GitHub to create/update `.github/workflows/*.yml`.
- **Recovered Quality Gate Assets on Feature Branch `chore/phase-a-baseline-ci-recovery`:**
  1. [.github/workflows/ci.yml](file:///C:/M-Office/.github/workflows/ci.yml): Least-privilege (`permissions: contents: read`), concurrency cancellation, frozen lockfile (`pnpm install --frozen-lockfile`), `lint-typecheck` (`pnpm db:generate`, `@moffice/database validate`, `format:check`, `lint`, `typecheck`), `unit-tests` (`pnpm test:unit`), `db-and-integration` (Postgres 16 + Redis 7 services, `migrate:deploy`, `migrate:status`, verification of `>= 5` `trg_*_immutable` PostgreSQL triggers, 2x idempotent `pnpm db:seed`, `pnpm test:integration`), and `production-build` (`pnpm build`).
  2. [.github/workflows/security.yml](file:///C:/M-Office/.github/workflows/security.yml): Least-privilege (`permissions: contents: read`), weekly cron + push/PR triggers, automated secret scan (`pnpm security:scan`), tracked artifact hygiene guard (rejecting `.env`, `.env.local`, `.pem`/`.key`/`.p12`/`.pfx`/`.rdb`/`.enc`, `Employ_Data*`), and `pnpm audit --prod --audit-level=critical` + visibility report.
  3. [.github/workflows/e2e.yml](file:///C:/M-Office/.github/workflows/e2e.yml): Least-privilege (`permissions: contents: read`), Chromium Playwright install, ephemeral CI test password (`openssl rand`), Postgres 16 + Redis 7 migration/seed, production build, live API/Web boot check, and `pnpm exec playwright test --project=google-chrome`.
  4. [.github/pull_request_template.md](file:///C:/M-Office/.github/pull_request_template.md): 14-point SmartOffice-LHSE Quality Gate checklist for human PR review.
  5. [playwright.config.ts](file:///C:/M-Office/playwright.config.ts): Updated safely so Linux CI runners execute Chromium without hardcoding `C:\Program Files\...`, while retaining Chrome and Edge on Windows.

---

## 3. Tracked Confidential & Spec Artifact Observation

Running `git ls-files` against `9966a53` confirmed:

- Zero `.env`, `.env.local`, `dump.rdb`, `.local-storage/`, `.gateway-queue/`, `.key`, or `.pem` files are tracked in Git.
- Two specification documents ARE tracked in public commit `9966a53`: `HR-E-doc_Smart Office-LHSE.docx` and `HR-E-doc_Smart Office-LHSE.pdf`. Recommend verifying they contain no sensitive customer/employee data or making `M-Office` private / scrubbing them if restricted.

---

## 4. Push & Merge Status

- Per Phase A instructions (**"Do not push or merge without authorization"**), branch `chore/phase-a-baseline-ci-recovery` has **NOT** been pushed or merged to `origin/main`.
- **Important GitHub Prerequisite for Workflow Push:** Before pushing `.github/workflows/{ci,security,e2e}.yml` to GitHub, the repository owner must authorize the `workflow` OAuth scope:
  ```powershell
  gh auth refresh -h github.com -s workflow
  ```

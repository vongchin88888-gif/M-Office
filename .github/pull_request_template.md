## SmartOffice-LHSE / M-Office Pull Request Quality Gate

### Summary

- **Target Phase (A–H):**
- **Impacted Modules (`M01`–`M19`):**
- **Additive Migrations Included?** Yes / No (never edit or drop historical applied migrations)

### Mandatory Quality Gate Checklist

Verify and record actual command results (`PASS` / `FAIL` / `BLOCKED` / `NOT RUN`):

- [ ] GitHub repository & baseline commit verified against `origin/main`
- [ ] Existing preserved modules (`M01`–`M03`, `M05`–`M07`, `M09`–`M10`, `M12`–`M15`) regression checked
- [ ] ESLint (`pnpm lint`) & Prettier (`pnpm format:check`) passed
- [ ] TypeScript (`pnpm typecheck`) passed across all workspace packages/apps
- [ ] Unit tests (`pnpm test:unit`) passed
- [ ] Integration tests (`pnpm test:integration`) passed
- [ ] Production build (`pnpm build`) passed
- [ ] Database migrations (`migrate:deploy` & `migrate:status`) and repeatable seeds (`pnpm db:seed`) verified
- [ ] RBAC permissions and department data-scope isolation verified
- [ ] Security scans (`pnpm security:scan` & `pnpm audit --prod --audit-level=critical`) verified
- [ ] Responsive UI verified (Desktop / Tablet / Mobile, light & dark modes)
- [ ] Lao (`lo`) & English (`en`) translations complete (no hardcoded UI strings)
- [ ] Playwright smoke tests (`pnpm test:e2e:playwright`) passed
- [ ] Pull Request human review requested/approved (`PROJECT_STATUS.md` & `CHANGELOG.md` updated without overwriting prior phase history)

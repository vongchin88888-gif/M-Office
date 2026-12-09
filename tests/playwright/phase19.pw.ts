import { expect, test } from '@playwright/test';

const ADMIN_USER = process.env.PW_ADMIN_USER || 'dev.admin';
const ADMIN_PASS = process.env.PW_ADMIN_PASS || 'Phase19Pw!Password9';

test.describe('Phase 19 E2E, Cross-Browser, Responsive & Lao Rendering Verification', () => {
  test('enforces unauthenticated redirect, executes real login, renders Lao typography & verifies responsive security/reports/master dashboards', async ({
    page,
  }) => {
    const serverErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Protected route blocks unauthenticated access and offers sign-in navigation
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/security');
    await expect(
      page.getByRole('heading', { name: /ທ່ານບໍ່ມີສິດທິເຂົ້າເຖິງໜ້ານີ້|Access Denied/i }),
    ).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('BKP-DAILY-0200')).toHaveCount(0);
    await page.getByTestId('signin-link').click();
    await page.waitForURL('**/login**');

    // 2. Real cookie-backed authentication
    await page.getByTestId('login-identifier').fill(ADMIN_USER);
    await page.getByTestId('login-password').fill(ADMIN_PASS);
    await page.getByTestId('login-submit').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));

    // 3. Lao (lo) language & Noto Sans Lao typography check
    const localeBtn = page.getByTestId('locale-toggle');
    await expect(localeBtn).toBeVisible({ timeout: 15_000 });
    if ((await page.locator('html').getAttribute('lang')) !== 'lo') {
      await localeBtn.click();
    }
    const htmlLang = await page.locator('html').getAttribute('lang');
    expect(htmlLang).toBe('lo');
    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(bodyFont.toLowerCase()).toContain('noto');

    // 4. Desktop (1440x900): Security Dashboard (/security) renders Audit Activity, Integration Health & Backups
    await page.goto('/security');
    await expect(page.getByText(/PostgreSQL|Redis/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/BKP-DAILY-0200|AES-256-GCM/i).first()).toBeVisible({
      timeout: 15_000,
    });
    const secOverflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(secOverflowDesktop).toBe(false);

    // Language toggle lo -> en -> lo on Security Dashboard
    await localeBtn.click();
    await expect(
      page.getByText('Encrypted Backups, Retention Policy & Restore Drills'),
    ).toBeVisible({
      timeout: 10_000,
    });
    await localeBtn.click();
    await expect(page.getByText(/ແຜງກວດສອບຄວາມປອດໄພ/i).first()).toBeVisible({ timeout: 10_000 });

    // 5. Reports (/reports), Master Dashboard (/dashboard), & Operations (/admin/operations) on Desktop
    await page.goto('/reports');
    await expect(page.getByText(/RPT-HR-DIRECTORY/i).first()).toBeVisible({ timeout: 15_000 });
    await page.goto('/dashboard');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await page.goto('/admin/operations');
    await expect(page.getByText(/NOT declared production-ready|ລະບົບຍັງບໍ່ພ້ອມ/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId('enable-maintenance-btn').click();
    await expect(page.getByTestId('maintenance-banner')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('disable-maintenance-btn').click();
    await expect(page.getByTestId('maintenance-banner')).toHaveCount(0, { timeout: 10_000 });

    // 6. Tablet responsive viewport (768x1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    for (const route of ['/security', '/reports', '/dashboard', '/admin/operations']) {
      await page.goto(route);
      await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      expect(overflow).toBe(false);
    }

    // 7. Mobile responsive viewport (375x812)
    await page.setViewportSize({ width: 375, height: 812 });
    for (const route of ['/security', '/reports', '/ess', '/admin/operations']) {
      await page.goto(route);
      await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      expect(overflow).toBe(false);
    }

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });
});

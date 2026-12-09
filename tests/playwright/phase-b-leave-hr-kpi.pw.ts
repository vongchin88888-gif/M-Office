import { expect, test } from '@playwright/test';

const ADMIN_USER = process.env.PW_ADMIN_USER || 'dev.admin';
const ADMIN_PASS = process.env.PW_ADMIN_PASS || 'Phase19Pw!Password9';

test.describe('Phase B: Leave Management (M04), ESS Leave & HR KPI E2E Verification', () => {
  test('renders Leave, ESS Leave & HR KPI pages across Desktop/Tablet/Mobile in lo/en without console or 5xx errors', async ({
    page,
  }) => {
    const serverErrors: string[] = [];
    const pageErrors: string[] = [];
    const postLoginConsoleErrors: string[] = [];
    const postLoginHttpErrors: string[] = [];
    let loggedIn = false;

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (loggedIn && msg.type() === 'error') {
        postLoginConsoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      } else if (loggedIn && res.status() >= 400) {
        postLoginHttpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.getByTestId('login-identifier').fill(ADMIN_USER);
    await page.getByTestId('login-password').fill(ADMIN_PASS);
    await page.getByTestId('login-submit').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    loggedIn = true;

    // 1. /leave in Lao mode
    const localeBtn = page.getByTestId('locale-toggle');
    await expect(localeBtn).toBeVisible({ timeout: 15_000 });
    if ((await page.locator('html').getAttribute('lang')) !== 'lo') {
      await localeBtn.click();
    }

    await page.goto('/leave');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('new-leave-request-btn')).toBeVisible({ timeout: 15_000 });
    const leaveDesktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(leaveDesktopOverflow).toBe(false);

    // Switch across Leave tabs (Calendar, Balances, Types & Policies)
    await page.getByRole('button', { name: /ປະຕິທິນການລາ|Leave Calendar/i }).click();
    await expect(page.getByText('Sun')).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: /ຍອດມື້ລາພັກ|Leave Balances/i }).click();
    await page.getByRole('button', { name: /ປະເພດ & ນະໂຍບາຍ|Types & Policies/i }).click();
    await expect(page.getByText('ANNUAL').first()).toBeVisible({ timeout: 10_000 });

    // Open New Leave Request dialog and close cleanly
    await page.getByTestId('new-leave-request-btn').click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 });
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /ຍົກເລີກ|Cancel/i })
      .first()
      .click();

    // 2. /hr/kpi in English mode
    await localeBtn.click();
    await page.goto('/hr/kpi');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole('button', { name: /Cycles & Metric Templates|ຮອບປະເມີນ/i }),
    ).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Cycles & Metric Templates|ຮອບປະເມີນ/i }).click();
    await expect(page.getByText('KPI-TPL-DELIVERY').first()).toBeVisible({ timeout: 10_000 });

    // Restore Lao locale so user preference stays consistent for subsequent checks
    await page.getByTestId('locale-toggle').click();

    // 3. Tablet & Mobile responsiveness on /ess/leave & /ess/leave/requests
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/ess/leave');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    const tabletOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(tabletOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/ess/leave/requests');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(mobileOverflow).toBe(false);

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
    expect(postLoginConsoleErrors).toEqual([]);
    expect(postLoginHttpErrors).toEqual([]);
  });
});

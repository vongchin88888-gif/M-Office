import { expect, test } from '@playwright/test';

const ADMIN_USER = process.env.PW_ADMIN_USER || 'dev.admin';
const ADMIN_PASS = process.env.PW_ADMIN_PASS || 'Phase19Pw!Password9';

test.describe('Phase 13 Vehicle Management (M09) E2E, Responsive & Lao Rendering Verification', () => {
  test('renders Vehicles dashboard, availability calendar, booking modal, detail page & mobile ESS portal with zero console/5xx errors', async ({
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

    // 1. Authenticate via UI
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.getByTestId('login-identifier').fill(ADMIN_USER);
    await page.getByTestId('login-password').fill(ADMIN_PASS);
    await page.getByTestId('login-submit').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    loggedIn = true;

    // 2. Navigate to /vehicles in Lao mode
    const localeBtn = page.getByTestId('locale-toggle');
    await expect(localeBtn).toBeVisible({ timeout: 15_000 });
    if ((await page.locator('html').getAttribute('lang')) !== 'lo') {
      await localeBtn.click();
    }

    await page.goto('/vehicles');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/GPS/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole('button', { name: /ພາຫະນະທັງໝົດ|Total Vehicles/i }).first(),
    ).toBeVisible({
      timeout: 15_000,
    });

    const vehOverflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(vehOverflowDesktop).toBe(false);

    // Verify localized dropdown filters (no raw ALL / MY / DEPT) & Lao calendar headers
    await expect(page.locator('option', { hasText: /ທຸກສະຖານະ/ })).toHaveCount(1);
    await expect(page.locator('option', { hasText: /ຄຳຂໍຂອງຂ້ອຍ/ })).toHaveCount(1);
    await expect(page.locator('option', { hasText: /^ALL$|^DEPT$/ })).toHaveCount(0);
    await expect(page.getByText('ອາ', { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    // Toggle 7-day Fleet Availability view & switch through M09 tabs
    await page.getByRole('button', { name: /ຕາຕະລາງຄວາມພ້ອມລົດ|Fleet Availability/i }).click();
    await expect(
      page
        .locator('table')
        .getByText(/ກກ 1001/i)
        .first(),
    ).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole('button', { name: /^ທະບຽນພາຫະນະ ແລະ ຄົນຂັບ$|^Fleet & Drivers$/i }).click();
    await expect(page.getByText('VEH-001').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /ແກ້ໄຂຂໍ້ມູນຄົນຂັບ/i }).first()).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole('button', { name: /^ການເດີນທາງ ແລະ ນ້ຳມັນ$|^Trips & Fuel$/i }).click();
    await page
      .getByRole('button', { name: /^ບຳລຸງຮັກສາ ແລະ ແຈ້ງເຕືອນ$|^Maintenance & Alerts$/i })
      .click();

    // Verify ?tab=maintenance deep-link sync
    await page.goto('/vehicles?tab=maintenance');
    await expect(
      page.getByRole('button', { name: /ກວດສອບການໝົດອາຍຸ|Check Expiry Reminders/i }).first(),
    ).toBeVisible({ timeout: 10_000 });

    // Verify English toggle updates filters cleanly, then return to Lao
    await page.getByTestId('locale-toggle').click();
    await expect(page.locator('option', { hasText: /All statuses/i })).toHaveCount(1);
    await expect(page.locator('option', { hasText: /My requests/i })).toHaveCount(1);
    await page.getByTestId('locale-toggle').click();

    // Open & close Booking Request modal
    await page
      .getByRole('button', { name: /ຂໍຈອງພາຫະນະ|Book Vehicle/i })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10_000 });
    await page
      .getByRole('button', { name: /ປິດ|Close/i })
      .first()
      .click();

    // Open Vehicle Detail page via Fleet card link
    await page.getByRole('button', { name: /^ທະບຽນພາຫະນະ ແລະ ຄົນຂັບ$|^Fleet & Drivers$/i }).click();
    await page
      .getByRole('link', { name: /ລາຍລະອຽດລົດ|Vehicle Detail/i })
      .first()
      .click();
    await page.waitForURL('**/vehicles/**');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/VEH-001|GPS/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('ຖ້ຽວເດີນທາງ').first()).toBeVisible({ timeout: 10_000 });

    // 3. Tablet viewport (768x1024) on /vehicles
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/vehicles');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2),
    ).toBe(false);

    // 4. Mobile viewport (375x812) on /ess/vehicles
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/ess/vehicles');
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('ACTIVE').first()).toBeVisible({ timeout: 15_000 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2),
    ).toBe(false);

    expect(postLoginConsoleErrors).toEqual([]);
    expect(postLoginHttpErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });
});

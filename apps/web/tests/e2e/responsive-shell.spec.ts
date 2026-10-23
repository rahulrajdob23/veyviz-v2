import { expect, test, type Page } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

async function expectNoHorizontalOverflow(page: Page) {
  const hasOverflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth > window.innerWidth + 1;
  });
  expect(hasOverflow).toBeFalsy();
}

async function openAuthenticatedPage(page: Page, path: string) {
  await seedLocalSession(page.context(), 'admin');
  await page.route('**/web-api/iam/me**', (route) => {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        principalType: 'user',
        principalIds: ['responsive-admin@example.test'],
        roles: ['admin'],
        permissions: [
          'dashboard.snapshots.read',
          'alerts.alerts.read',
          'analytics.history.read',
          'analytics.global_kpis.read',
          'topology.agents.read',
        ],
        scopedPermissions: [],
      }),
    });
  });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('domcontentloaded').catch(() => undefined);
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByLabel('Open profile menu')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
}

test.describe('responsive shell regression', () => {
  test('dashboard shell stays usable across viewport classes without horizontal overflow', async ({
    page,
  }) => {
    await openAuthenticatedPage(page, '/');

    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const viewportWidth = page.viewportSize()?.width ?? 0;
    if (viewportWidth >= 1280) {
      await expect(page.getByRole('button', { name: 'Collapse alerts panel' })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: /^alerts/i })).toBeVisible();
    }
  });

  test('alerts shell keeps navigation and options reachable without page overflow', async ({
    page,
  }) => {
    await openAuthenticatedPage(page, '/alerts');

    await expectNoHorizontalOverflow(page);

    const navTrigger = page.getByLabel('Toggle navigation');
    const desktopNav = page.getByRole('navigation', { name: 'Main navigation' });
    if (await navTrigger.isVisible().catch(() => false)) {
      await navTrigger.click();
      await expect(desktopNav).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(navTrigger).toHaveAttribute('aria-expanded', 'false');
    } else {
      await expect(desktopNav).toBeVisible();
    }

    const optionsTrigger = page.getByLabel('Toggle options panel');
    if (await optionsTrigger.isVisible().catch(() => false)) {
      await optionsTrigger.click();
      await expect(page.getByRole('heading', { name: 'Options' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(optionsTrigger).toHaveAttribute('aria-expanded', 'false');
    }

    await expectNoHorizontalOverflow(page);
  });

  test('desktop navigation leaves Analytics controls clickable at common desktop widths', async ({
    page,
  }) => {
    await openAuthenticatedPage(page, '/alerts');

    for (const width of [1366, 1536]) {
      await page.setViewportSize({ width, height: 900 });

      const nav = page.getByRole('navigation', { name: 'Main navigation' });
      if (!(await nav.isVisible().catch(() => false))) {
        await page.getByLabel('Toggle navigation').click();
      }
      await nav.getByRole('link', { name: 'Analytics' }).click();
      await expect(page).toHaveURL(/\/analytics(?:[?#]|$)/, { timeout: 15_000 });
      await expectNoHorizontalOverflow(page);

      const weekRange = page.getByRole('button', { name: 'Last 7 days' });
      await expect(weekRange).toBeVisible();
      await weekRange.click();
      await expect(weekRange).toHaveClass(/bg-primary/);

      if (width !== 1536) {
        await nav.getByRole('link', { name: 'Alert Notifications' }).click();
        await expect(page).toHaveURL(/\/alerts(?:[?#]|$)/, { timeout: 15_000 });
      }
    }
  });

  test('settings scope dialog closes cleanly and restores focus to the trigger', async ({
    page,
  }) => {
    await openAuthenticatedPage(page, '/');
    await expectNoHorizontalOverflow(page);

    const profileButton = page.getByLabel('Open profile menu');
    await profileButton.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(profileButton).toBeFocused();
  });
});

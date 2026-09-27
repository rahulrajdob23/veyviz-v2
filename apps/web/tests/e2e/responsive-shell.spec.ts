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

    await expect(page.getByRole('heading', { name: 'Veyviz Mall' })).toBeVisible();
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

  test('desktop navigation leaves page controls clickable after route change', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) !== 1366);
    await openAuthenticatedPage(page, '/alerts');

    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.locator('main').click({ position: { x: 300, y: 100 }, timeout: 3_000 });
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

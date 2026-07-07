import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signInAs } from '@/tests/e2e/helpers/local-auth';

type AxePage = NonNullable<ConstructorParameters<typeof AxeBuilder>[0]>['page'];

async function expectNoSeriousA11yViolations(page: unknown, selector: string) {
  const results = await new AxeBuilder({ page: page as AxePage })
    .include(selector)
    .disableRules(['color-contrast'])
    .analyze();
  const violations = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  );
  expect(
    violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
    })),
  ).toEqual([]);
}

test.describe('accessibility smoke', () => {
  test('login error state exposes retry guidance and no serious axe violations', async ({ page }) => {
    await page.goto('/login?error=SessionExpired');

    await expect(page.getByText('Your secure session expired. Sign in again to continue.')).toBeVisible();
    await expect(page.getByRole('button', { name: /continue to secure sign in/i })).toBeVisible();

    await expectNoSeriousA11yViolations(page, 'main');
  });

  test('dashboard workspace has no serious axe violations', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /open profile menu/i })).toBeVisible();
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await page.waitForTimeout(500);

    await expectNoSeriousA11yViolations(page, 'main');
  });

  test('settings workspace has no serious axe violations', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await page.waitForTimeout(250);

    await expectNoSeriousA11yViolations(page, 'main');
  });
});

import { expect, test, type Page } from '@playwright/test';

/**
 * PLAN & FEATURES, IN A REAL BROWSER, AGAINST THE LIVE CELL.
 *
 * WHY THIS FILE EXISTS AND WHAT IT IS THE ONLY PROOF OF. `apps/web`'s jest cannot import a `.tsx` at
 * all — measured on this tree, not assumed: `jsx: preserve`, a `node` environment with no jsdom, and
 * `testMatch: **\/*.spec.ts`, so there is not one `.spec.tsx` in the repository and NO component in
 * this application is render-tested. `lib/platform/plan-features.spec.ts` proves the rules are right;
 * it cannot prove a single one of those rules reaches a screen. Nothing else covers `/platform` in
 * Playwright either. So until this ran, "the operator can compose a customer" rested entirely on
 * pure functions and on reading the JSX.
 *
 * IT IS DELIBERATELY ONE TEST. Every extra scenario is another sign-in against a live cell and
 * another chance to leave a real customer changed; the cheap thing that closes most of the gap is one
 * walk that proves the section is there, that D15b's rule is expressed in the markup rather than only
 * in a function, and that a save round-trips.
 *
 * IT PUTS THE CUSTOMER BACK. The tick is applied, proven, and then reversed and saved again, so the
 * composition ends as it was found. If the reversal fails the test fails loudly rather than quietly
 * leaving a customer sold something nobody chose.
 *
 * CREDENTIALS COME FROM THE OPERATOR ENVIRONMENT AND NEVER FROM THE REPOSITORY, which is `AGENTS.md`'s
 * rule for every live check. Absent, this SKIPS with the variable names in the message rather than
 * failing — a red test for an unset local variable teaches people to ignore red tests.
 *
 *   E2E_WEB_BASE_URL=https://staging.veyviz.com
 *   E2E_PLATFORM_OPERATOR_USERNAME / E2E_PLATFORM_OPERATOR_PASSWORD
 *   E2E_PLATFORM_OPERATOR_REALM   (default `veyviz-operators`)
 *   E2E_PLATFORM_TENANT_ID        (optional; otherwise the first ACTIVE customer is used)
 */

const BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://staging.veyviz.com';
const OPERATOR_USERNAME = process.env.E2E_PLATFORM_OPERATOR_USERNAME;
const OPERATOR_PASSWORD = process.env.E2E_PLATFORM_OPERATOR_PASSWORD;
const OPERATOR_REALM = process.env.E2E_PLATFORM_OPERATOR_REALM ?? 'veyviz-operators';

type PlanFeaturesPayload = {
  moduleSet: string[];
  moduleRevision: number;
  moduleAccessState: 'converged' | 'applying' | 'failed';
  baseTools: string[];
  offers: { module: string; held: boolean }[];
};

/**
 * Sign in on the OPERATOR realm and hand back a page holding the session.
 *
 * Written here rather than reusing `helpers/prod-auth-bootstrap.cjs`, and the reason is not
 * duplication-blindness: that helper decides a session is ready by asking `/web-api/iam/me` for
 * roles, and the platform realm guard's inverse fence refuses every customer API to an operator — so
 * the shared helper's readiness signal is one an operator can never satisfy. The operator's own
 * readiness signal is the platform list answering, which is what this waits for. Changing the shared
 * helper instead would put two live checks the deploy depends on at risk for one new test.
 */
async function signInAsOperator(page: Page): Promise<void> {
  const base = new URL(BASE_URL);
  await page.context().addCookies([
    {
      name: 'vv_tenant',
      value: OPERATOR_REALM,
      domain: base.hostname,
      path: '/',
      sameSite: 'Lax',
      secure: base.protocol === 'https:',
      httpOnly: false,
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]);

  await page.goto(`${BASE_URL}/offline.html`, { waitUntil: 'domcontentloaded' });
  const csrfToken = await page.evaluate(async () => {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
    const payload = (await response.json()) as { csrfToken?: string };
    if (!response.ok || !payload?.csrfToken) throw new Error(`CSRF failed: ${response.status}`);
    return payload.csrfToken;
  });

  const action = new URL('/api/auth/signin/keycloak', BASE_URL);
  action.searchParams.set('tenant', OPERATOR_REALM);
  await Promise.all([
    page.waitForURL((url) => /keycloak|realms|openid-connect/i.test(url.toString()), {
      timeout: 90_000,
    }),
    page.evaluate(
      ({ url, token }) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = url;
        form.style.display = 'none';
        for (const [name, value] of Object.entries({ csrfToken: token, callbackUrl: '/en' })) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      },
      { url: action.toString(), token: csrfToken },
    ),
  ]);

  await page
    .locator('input[name="username"], input[type="email"]')
    .first()
    .fill(OPERATOR_USERNAME!);
  await page
    .locator('input[name="password"], input[type="password"]')
    .first()
    .fill(OPERATOR_PASSWORD!);
  await page.locator('button[type="submit"], input[type="submit"]').first().click({ force: true });
  await page.waitForURL((url) => !/keycloak|realms|openid-connect/i.test(url.toString()), {
    timeout: 90_000,
  });

  // The operator's readiness signal: the platform list answers. `/web-api/iam/me` never will.
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const response = await fetch('/web-api/platform/tenants', { credentials: 'include' });
          return response.status;
        }),
      { timeout: 90_000 },
    )
    .toBe(200);
}

async function readPlanFeatures(page: Page, tenantId: string): Promise<PlanFeaturesPayload> {
  return page.evaluate(async (id) => {
    const response = await fetch(`/web-api/platform/tenants/${id}/plan-features`, {
      credentials: 'include',
    });
    if (!response.ok) throw new Error(`plan-features read failed: ${response.status}`);
    return response.json();
  }, tenantId);
}

test.describe('the operator composes a customer from the console', () => {
  test.skip(
    !OPERATOR_USERNAME || !OPERATOR_PASSWORD,
    'Set E2E_PLATFORM_OPERATOR_USERNAME and E2E_PLATFORM_OPERATOR_PASSWORD from the operator environment.',
  );
  test.setTimeout(240_000);

  test('the Plan & Features section is on the screen, and a tick round-trips', async ({ page }) => {
    await signInAsOperator(page);

    const tenantId =
      process.env.E2E_PLATFORM_TENANT_ID ??
      (await page.evaluate(async () => {
        const response = await fetch('/web-api/platform/tenants', { credentials: 'include' });
        const rows = (await response.json()) as { id: string; lifecycleState: string }[];
        return rows.find((row) => row.lifecycleState === 'ACTIVE')?.id ?? '';
      }));
    expect(tenantId, 'no ACTIVE customer on this cell to compose').toBeTruthy();

    const before = await readPlanFeatures(page, tenantId);
    // A module this customer does NOT hold, so the tick is an addition and the reversal is exact.
    const target = before.offers.find((offer) => !offer.held)?.module;
    expect(target, 'every sellable module is already held; nothing left to tick').toBeTruthy();

    await page.goto(`${BASE_URL}/en/platform/tenants/${tenantId}`, {
      waitUntil: 'domcontentloaded',
    });
    const section = page.getByTestId('plan-features-section');
    await expect(section).toBeVisible({ timeout: 60_000 });

    // D15b IN THE MARKUP, not merely in a pure function: a base tool has no checkbox anywhere near
    // it, because a checkbox asserts that a customer without it can exist and no such customer can.
    for (const baseTool of before.baseTools) {
      const row = page.getByTestId(`plan-features-base-${baseTool}`);
      await expect(row).toBeVisible();
      await expect(row.locator('input[type=checkbox]')).toHaveCount(0);
    }
    // And every sellable module has exactly one.
    for (const offer of before.offers) {
      const row = page.getByTestId(`plan-features-module-${offer.module}`);
      await expect(row).toBeVisible();
      await expect(row.locator('input[type=checkbox]')).toHaveCount(1);
    }

    const save = page.getByTestId('plan-features-save');
    await expect(save).toBeDisabled();

    const targetRow = page.getByTestId(`plan-features-module-${target}`);
    await targetRow.locator('input[type=checkbox]').check();
    await expect(save).toBeEnabled();
    await save.click();

    // THE SAVE IS PROVEN ON THE SERVER, not on the screen it just drew. A console asserting its own
    // optimistic state back at itself is exactly the shape this whole round exists to remove.
    await expect
      .poll(async () => (await readPlanFeatures(page, tenantId)).moduleSet, { timeout: 60_000 })
      .toContain(target!);

    // And it survives a reload, which is what says the tick is stored rather than held in a draft.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(section).toBeVisible({ timeout: 60_000 });
    await expect(targetRow.locator('input[type=checkbox]')).toBeChecked({ timeout: 60_000 });

    // PUT THE CUSTOMER BACK. Through the screen, so the reversal is proven by the same path.
    await targetRow.locator('input[type=checkbox]').uncheck();
    await expect(save).toBeEnabled();
    await save.click();
    await expect
      .poll(async () => (await readPlanFeatures(page, tenantId)).moduleSet.sort().join(','), {
        timeout: 60_000,
      })
      .toBe([...before.moduleSet].sort().join(','));
  });
});

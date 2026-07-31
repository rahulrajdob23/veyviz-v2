#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const { createRequire } = require('node:module');
const { join } = require('node:path');

const requireRoot = process.env.PHASE12O_PLAYWRIGHT_REQUIRE_ROOT || process.cwd();
const requireFromPackage = createRequire(join(requireRoot, 'package.json'));
const { chromium, devices } = requireFromPackage('@playwright/test');

const SENSITIVE_PARAMS = new Set([
  'code',
  'state',
  'session_state',
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  'session_code',
  'tab_id',
  'client_data',
  'nonce',
  'code_challenge',
]);

function requiredEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function redactUrl(value) {
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAMS.has(key.toLowerCase()) || /token|secret|password/i.test(key)) {
        url.searchParams.set(key, '<redacted>');
      }
    }
    return `${url.origin}${url.pathname}${url.search}`;
  } catch {
    return '<unparseable-url>';
  }
}

function classifyUrl(value) {
  if (/\/api\/auth\/callback\/keycloak/i.test(value)) return 'nextauth-callback';
  if (/\/api\/auth\/error/i.test(value)) return 'nextauth-error';
  if (/\/keycloak\/realms\/[^/]+\/login-actions/i.test(value)) return 'keycloak-login-action';
  if (/\/keycloak\/realms\/[^/]+\/protocol\/openid-connect\/auth/i.test(value)) {
    return 'keycloak-authorization';
  }
  if (/\/keycloak/i.test(value)) return 'keycloak-other';
  if (/\/en(\/|$)/i.test(value)) return 'veyviz-app';
  return 'other';
}

async function startKeycloakSignin(page, baseURL, tenant) {
  await page.goto('/offline.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const csrfToken = await page.evaluate(async () => {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
    const payload = await response.json();
    if (!response.ok || !payload?.csrfToken) {
      throw new Error(`CSRF request failed with status ${response.status}`);
    }
    return payload.csrfToken;
  });

  const actionUrl = new URL('/api/auth/signin/keycloak', baseURL);
  actionUrl.searchParams.set('tenant', tenant);

  await Promise.all([
    page.waitForURL((url) => /keycloak|realms|protocol\/openid-connect/i.test(url.toString()), {
      timeout: 90_000,
    }),
    page.evaluate(
      ({ action, token }) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = action;
        form.style.display = 'none';
        const fields = { csrfToken: token, callbackUrl: '/en' };
        for (const [name, value] of Object.entries(fields)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      },
      { action: actionUrl.toString(), token: csrfToken },
    ),
  ]);
}

async function main() {
  const baseURL = process.env.E2E_WEB_BASE_URL || 'https://hub.veyviz.com';
  const tenant = process.env.E2E_DEFAULT_TENANT || 'qa-tenant-a';
  const username = requiredEnv('E2E_PROD_ADMIN_USERNAME');
  const password = requiredEnv('E2E_PROD_ADMIN_PASSWORD');
  const ignoreHTTPSErrors = process.env.E2E_IGNORE_HTTPS_ERRORS === '1';

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL,
    ignoreHTTPSErrors,
  });

  const observations = {
    tenant,
    navigation: [],
    authResponses: [],
    consoleErrors: [],
    pageErrors: [],
  };

  try {
    const page = await context.newPage();
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        const url = frame.url();
        observations.navigation.push({
          class: classifyUrl(url),
          url: redactUrl(url),
        });
      }
    });
    page.on('response', (response) => {
      const url = response.url();
      if (/\/api\/auth\/|\/keycloak\/realms\//i.test(url)) {
        observations.authResponses.push({
          class: classifyUrl(url),
          status: response.status(),
          url: redactUrl(url),
        });
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error') {
        observations.consoleErrors.push(message.text().slice(0, 240));
      }
    });
    page.on('pageerror', (error) => {
      observations.pageErrors.push(String(error.message || error).slice(0, 240));
    });

    const base = new URL(baseURL);
    await context.addCookies([
      {
        name: 'vv_tenant',
        value: tenant,
        domain: base.hostname,
        path: '/',
        sameSite: 'Lax',
        secure: base.protocol === 'https:',
        httpOnly: false,
        expires: Math.floor(Date.now() / 1000) + 86_400,
      },
    ]);

    await startKeycloakSignin(page, baseURL, tenant);
    await page
      .locator('input[name="username"], input[autocomplete="username"], input[type="email"]')
      .first()
      .fill(username);
    await page
      .locator(
        'input[name="password"], input[autocomplete="current-password"], input[type="password"]',
      )
      .first()
      .fill(password);

    const submit = page.getByRole('button', { name: /sign in|log in/i }).first();
    if (await submit.isVisible().catch(() => false)) {
      await submit.click({ force: true });
    } else {
      await page.locator('input[type="submit"], button[type="submit"]').first().click({
        force: true,
      });
    }

    await page.waitForTimeout(Number(process.env.PHASE12O_LOGIN_DIAGNOSTIC_WAIT_MS || 25_000));

    const currentUrl = page.url();
    const loginErrorText = await page
      .locator('.kc-feedback-text, .alert-error, [class*="error"], #input-error')
      .first()
      .textContent({ timeout: 2_000 })
      .catch(() => '');
    const usernameVisible = await page
      .locator('input[name="username"], input[autocomplete="username"], input[type="email"]')
      .first()
      .isVisible()
      .catch(() => false);
    const passwordVisible = await page
      .locator(
        'input[name="password"], input[autocomplete="current-password"], input[type="password"]',
      )
      .first()
      .isVisible()
      .catch(() => false);
    const sessionStatus = await page
      .evaluate(async () => {
        const response = await fetch('/api/auth/session', { credentials: 'include' });
        const payload = await response.json().catch(() => ({}));
        return {
          status: response.status,
          hasUser: Boolean(payload?.user),
          hasRoles: Boolean(payload?.roles || payload?.permissions || payload?.scopedPermissions),
        };
      })
      .catch((error) => ({
        status: 0,
        errorClass: String(error?.message || error).includes('Failed to fetch')
          ? 'fetch-failed'
          : 'session-fetch-error',
      }));

    const summary = {
      finalUrlClass: classifyUrl(currentUrl),
      finalUrl: redactUrl(currentUrl),
      stillOnKeycloak: /\/keycloak/i.test(currentUrl),
      usernameFieldVisible: usernameVisible,
      passwordFieldVisible: passwordVisible,
      keycloakLoginErrorObserved: Boolean(loginErrorText && loginErrorText.trim()),
      keycloakLoginErrorClass: loginErrorText ? loginErrorText.trim().slice(0, 160) : '',
      sessionStatus,
      authResponses: observations.authResponses.slice(-20),
      navigation: observations.navigation.slice(-20),
      consoleErrorCount: observations.consoleErrors.length,
      pageErrorCount: observations.pageErrors.length,
      consoleErrors: observations.consoleErrors.slice(-5),
      pageErrors: observations.pageErrors.slice(-5),
    };

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ errorClass: 'diagnostic-failed', message })}\n`);
  process.exit(1);
});

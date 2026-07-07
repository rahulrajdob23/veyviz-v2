#!/usr/bin/env node
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const webRequire = createRequire(
  path.join(repoRoot, 'apps', 'web', 'package.json'),
);
const { chromium, request: playwrightRequest } = webRequire('@playwright/test');

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    baseUrl: process.env.ASVS_BASE_URL || 'https://hub.localtest.me',
    username: process.env.ASVS_AUTH_USER || 'admin',
    password: process.env.ASVS_AUTH_PASS || 'admin123!',
    tenant: process.env.ASVS_AUTH_TENANT || 'demo',
    callbackUrl: process.env.ASVS_AUTH_CALLBACK_URL || '/',
  };
}

function normalizeBaseUrl(baseUrl) {
  return baseUrl.replace(/\/$/, '');
}

function shouldIgnoreTls(baseUrl) {
  return baseUrl.includes('localtest.me');
}

function cookieHeader(cookies, origin) {
  const target = new URL(origin);
  return cookies
    .filter((cookie) => {
      const domain = cookie.domain.startsWith('.')
        ? cookie.domain.slice(1)
        : cookie.domain;
      return (
        target.hostname === domain || target.hostname.endsWith(`.${domain}`)
      );
    })
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

async function submitLegacyLogin(page, options) {
  await page.locator('input[autocomplete="username"]').fill(options.username);
  await page.locator('input[autocomplete="current-password"]').fill(options.password);
  await page.getByRole('button', { name: /sign in/i }).click();
}

async function submitKeycloakLogin(page, options) {
  const usernameField = page
    .locator('#username, input[name="username"], input[autocomplete="username"]')
    .first();
  const passwordField = page
    .locator('#password, input[name="password"], input[type="password"]')
    .first();
  await usernameField.waitFor({ state: 'visible', timeout: 15_000 });
  await usernameField.fill(options.username);
  await passwordField.fill(options.password);

  const submit = page
    .locator('#kc-login, button[type="submit"], input[type="submit"]')
    .first();
  await submit.click();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ignoreHTTPSErrors: shouldIgnoreTls(baseUrl),
  });
  const page = await context.newPage();

  try {
    const loginUrl = new URL('/login', baseUrl);
    loginUrl.searchParams.set('tenant', options.tenant);
    loginUrl.searchParams.set('callbackUrl', options.callbackUrl);
    await page.goto(loginUrl.toString(), { waitUntil: 'networkidle' });

    const legacyUsername = page.locator('input[autocomplete="username"]');
    const legacyPassword = page.locator('input[autocomplete="current-password"]');
    const continueButton = page.getByRole('button', {
      name: /continue to secure sign in/i,
    });

    if (
      (await legacyUsername.count()) > 0 &&
      (await legacyPassword.count()) > 0 &&
      (await continueButton.count()) === 0
    ) {
      await submitLegacyLogin(page, options);
    } else {
      if ((await continueButton.count()) > 0) {
        await continueButton.click();
      }
      await submitKeycloakLogin(page, options);
    }

    await page.waitForURL(
      (url) => url.toString().startsWith(baseUrl) && !url.pathname.startsWith('/login'),
      { timeout: 30_000 },
    );

    const cookies = await context.cookies(baseUrl);
    const cookie = cookieHeader(cookies, baseUrl);
    const requestContext = await playwrightRequest.newContext({
      baseURL: baseUrl,
      ignoreHTTPSErrors: shouldIgnoreTls(baseUrl),
      extraHTTPHeaders: cookie ? { cookie } : undefined,
    });
    const sessionResponse = await requestContext.get('/api/auth/session');
    const session = await sessionResponse.json();
    await requestContext.dispose();

    const payload = {
      ok: true,
      baseUrl,
      cookieHeader: cookie,
      cookies,
      session,
      finalUrl: page.url(),
      generatedAtUtc: new Date().toISOString(),
    };

    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`ok cookieCount=${cookies.length} finalUrl=${page.url()}`);
    }
  } catch (error) {
    const payload = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      finalUrl: page.url(),
      generatedAtUtc: new Date().toISOString(),
    };

    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.error(payload.error);
    }
    process.exitCode = 1;
  } finally {
    await context.close();
    await browser.close();
  }
}

main();

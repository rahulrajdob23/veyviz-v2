#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium, expect } = webRequire('@playwright/test');
const execFileAsync = promisify(execFile);
const authBootstrap = resolve('apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs');

async function bootstrapCookies({ tenantId, username, password }, baseURL) {
  const { stdout } = await execFileAsync('node', [authBootstrap], {
    cwd: resolve('apps/web'), timeout: 240_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, E2E_WEB_BASE_URL: baseURL, E2E_IGNORE_HTTPS_ERRORS: '1',
      E2E_DEFAULT_TENANT: tenantId, E2E_PROD_ADMIN_USERNAME: '', E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username, E2E_PROD_PASSWORD: password },
  });
  return JSON.parse(stdout);
}

const baseURL = 'https://staging.veyviz.com';
const clientId = 'n100-local-ai-gated-community';
const expected = {
  connectorDeviceId: 'n100-gated-community-media',
  connectorAgentId: 'n100-edge',
  cameraRefs: ['replay-package', 'replay-parking', 'replay-lpr', 'replay-watchlist'],
};
const outputDir = '/workspace/mqtt-ui-output';
const receiptPath = `${outputDir}/mqtt-ui-current-config.actual.json`;
const screenshotPath = `${outputDir}/mqtt-ui-current-config.png`;
const receipt = {
  schema: 'mqtt-ui-current-config-v1',
  target: 'veyviz-staging',
  clientId,
  route: `/en/settings/service-clients/${clientId}`,
  assertion: 'Admin saves the exact registered MQTT connector, agent and camera scope in the staging UI and a fresh UI reload returns it enabled.',
};

function scopeFrom(payload) {
  const row = payload?.data ?? payload;
  return {
    version: row?.topologySyncAssociation?.associationVersion,
    enabled: row?.topologySyncAssociation?.enabled === true,
    binding: row?.topologySyncBinding ?? null,
  };
}

function exactScope(scope) {
  return Number.isSafeInteger(scope.version) && scope.version > 0 && scope.enabled === true &&
    scope.binding?.connectorDeviceId === expected.connectorDeviceId &&
    scope.binding?.connectorAgentId === expected.connectorAgentId &&
    JSON.stringify([...scope.binding.cameraRefs].sort()) === JSON.stringify([...expected.cameraRefs].sort());
}

async function readScope(request) {
  const response = await request.get(`${baseURL}/web-api/service-clients/${clientId}`);
  const payload = await response.json();
  return { status: response.status(), scope: scopeFrom(payload) };
}

async function main() {
  const password = process.env.MQTT_UI_ADMIN_PASSWORD?.trim();
  if (!password) throw new Error('MQTT_UI_ADMIN_PASSWORD is required');
  mkdirSync(outputDir, { recursive: true });
  const cookies = await bootstrapCookies({
    tenantId: 'gated-community',
    username: 'kgf-studio-admin@veyviz.com',
    password,
  }, baseURL);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addCookies(cookies);
  try {
    const legal = await context.request.get(`${baseURL}/web-api/legal/me`);
    const legalPayload = await legal.json();
    receipt.actor = { legalStatus: legal.status(), productAccessAllowed: legalPayload?.productAccessAllowed === true };
    if (legal.status() !== 200 || legalPayload?.productAccessAllowed !== true) {
      throw new Error('The admitted staging Admin does not currently have product access');
    }

    const before = await readScope(context.request);
    receipt.before = before;
    if (before.status !== 200 || !exactScope(before.scope)) {
      throw new Error('The current MQTT scope is not the exact expected preimage');
    }

    const page = await context.newPage();
    await page.goto(`${baseURL}/en/settings/service-clients/${clientId}`, {
      waitUntil: 'domcontentloaded', timeout: 90_000,
    });
    await expect(page.getByRole('heading', { name: 'Topology notice scope' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Scope bound and enabled', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(`Scope version: ${before.scope.version}`, { exact: true })).toBeVisible();
    await expect(page.getByText(new RegExp(`Saved connector: ${expected.connectorDeviceId}.*Agent: ${expected.connectorAgentId}`))).toBeVisible();
    for (const cameraId of expected.cameraRefs) {
      await expect(page.getByText(cameraId, { exact: true })).toBeVisible();
    }

    const save = page.getByRole('button', { name: 'Save scope' });
    await expect(save).toBeEnabled();
    const responsePromise = page.waitForResponse((response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === `/web-api/service-clients/${clientId}`,
    );
    await save.click();
    const response = await responsePromise;
    receipt.save = { status: response.status() };
    if (response.status() !== 200) throw new Error(`UI scope save returned ${response.status()}`);
    await expect(page.getByText('Scope saved. The status above shows whether it is enabled.', { exact: true })).toBeVisible({ timeout: 30_000 });

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    await expect(page.getByRole('heading', { name: 'Topology notice scope' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Scope bound and enabled', { exact: true })).toBeVisible({ timeout: 30_000 });
    const after = await readScope(context.request);
    receipt.after = after;
    if (after.status !== 200 || !exactScope(after.scope) || after.scope.version !== before.scope.version + 1) {
      throw new Error('Fresh UI reload did not return the exact enabled scope at the next version');
    }
    await expect(page.getByText(`Scope version: ${after.scope.version}`, { exact: true })).toBeVisible();
    await page.screenshot({ path: screenshotPath, fullPage: true });
    receipt.completed = true;
    receipt.result = 'PASS';
  } catch (error) {
    receipt.completed = false;
    receipt.result = 'FAIL';
    receipt.failure = String(error?.message ?? error).replace(/https?:\/\/\S+/g, '[URL omitted]').slice(0, 800);
    process.exitCode = 1;
  } finally {
    receipt.observedAtUtc = new Date().toISOString();
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(JSON.stringify(receipt));
    await context.close();
    await browser.close();
  }
}

await main();

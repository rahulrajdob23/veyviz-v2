'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { encode } = require('next-auth/jwt');

module.exports.run = async function run(input) {
  const { webUrl, tenantId, proof } = input;
  let browser;
  let context;
  try {
    browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
    context = await browser.newContext({ baseURL: webUrl, viewport: { width: 1280, height: 1000 }, serviceWorkers: 'block' });
    const token = await encode({
      secret: 'playwright-smoke-secret-2026', maxAge: 28800,
      token: { sub: 'e2e-admin', name: 'E2E Admin', email: 'admin@local.test', preferredUsername: 'admin', tenant: tenantId, roles: ['admin'], accessToken: 'local-e2e-access-token-admin', idToken: 'local-e2e-id-token-admin', accessTokenExpires: Date.now() + 28800000, authMode: 'local-e2e' },
    });
    await context.addCookies([
      { name: 'vv_tenant', value: tenantId, domain: '127.0.0.1', path: '/' },
      { name: 'next-auth.session-token', value: token, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const api = `/web-api/topology/cameras/${encodeURIComponent(input.registryId)}/calibration`;
    const initialGet = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === 'GET');
    await page.goto(`/en/admin/tools/drawing?cameraId=${encodeURIComponent(input.registryId)}`, { waitUntil: 'domcontentloaded' });
    assert.equal((await initialGet).status(), 200, 'fresh actual calibration GET');
    proof.D16Postcommit = await require('./D16-postcommit-resume-browser.cjs').run({ ...input, page });
  } finally {
    await context?.close();
    await browser?.close();
    proof.browserCloses = (proof.browserCloses ?? 0) + 1;
  }
};

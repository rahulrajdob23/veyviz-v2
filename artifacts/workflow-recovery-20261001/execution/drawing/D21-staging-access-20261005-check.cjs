'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { chromium } = createRequire('E:/vw/veyviz-mobile-app-v2/apps/web/package.json')('@playwright/test');
const base = 'https://staging.veyviz.com';
const output = __filename.replace('-check.cjs', '-corrected-' + Date.now() + '.json');
function safeError(error, secrets = []) {
  let message = String(error.message || error);
  for (const secret of secrets.filter(Boolean)) message = message.split(secret).join('[redacted]');
  message = message.replace(/https?:\/\/[^\s'"<>]+/g, value => {
    try { const url = new URL(value); return url.origin + url.pathname; } catch { return '[url]'; }
  }).replace(/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]+\b/g, '[token]');
  return { errorClass: error.name || 'Error', message: message.slice(0, 1000), classification:
    /Execution context was destroyed/i.test(message) ? 'navigation_context_destroyed' :
    /ERR_ABORTED/i.test(message) ? 'navigation_aborted' :
    /Timeout/i.test(message) ? 'timeout' : /Failed to fetch/i.test(message) ? 'failed_fetch' : 'other' };
}
if (process.argv.includes('--self-check')) {
  const result = safeError(new Error('net::ERR_ABORTED https://example.com/callback?code=private credential-secret'), ['credential-secret']);
  assert.equal(result.classification, 'navigation_aborted');
  assert(!result.message.includes('private') && !result.message.includes('credential-secret'));
  console.log('D21 error sanitizer self-check passed');
} else {
  const receipt = { checkedAt: new Date().toISOString(), target: base, correctedAttempt: true,
    signInAttempts: 0, complete: false, acceptancePromotion: false, businessWrites: 0,
    securityWrites: 0, externalMessages: 0, stages: [], requests: [], blockedNonGet: [], checks: {} };
  let browser, stage = 'credential-admission', secrets = [];
  const enter = name => { stage = name; receipt.stages.push(name); };
  const fail = message => { throw new Error(message); };
  (async () => {
    try {
      const blocks = []; let block;
      for (const line of fs.readFileSync('C:/secure/staging-creds.txt', 'utf8').split(/\r?\n/)) {
        const match = line.match(/^\s*(tenant|username|password)\s*:\s*(.*?)\s*$/i);
        if (!match) continue;
        const key = match[1].toLowerCase();
        if (key === 'tenant') { block = { tenant: match[2] }; blocks.push(block); }
        else if (block) block[key] = match[2];
      }
      const cred = blocks.find(value => /gated|community/i.test(value.tenant));
      if (!cred?.username || !cred?.password) fail('Authorized Gated Community credential block missing');
      secrets = [cred.username, cred.password];
      if (!cred.username.includes('@')) fail('Protected discovery requires work email; supplied username is not an email');
      enter('browser-launch');
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage(); page.setDefaultTimeout(18000);
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        const auth = url.origin === base && /^\/api\/auth\/(discovery|csrf|signin\/keycloak)/.test(url.pathname) ||
          /\/realms\/[^/]+\/login-actions\/authenticate/.test(url.pathname);
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !auth) {
          receipt.blockedNonGet.push({ method: request.method(), path: url.pathname });
          return route.abort();
        }
        return route.continue();
      });
      page.on('response', response => {
        const url = new URL(response.url());
        if (url.origin === base && /^\/(web-api|api\/auth)\//.test(url.pathname)) {
          receipt.requests.push({ via: 'browser', method: response.request().method(), path: url.pathname, status: response.status() });
        }
      });
      enter('sign-in-discovery');
      await page.goto(base + '/en/login?callbackUrl=%2Fen', { waitUntil: 'domcontentloaded' });
      await page.getByLabel(/work email/i).fill(cred.username);
      await page.getByRole('button', { name: /continue/i }).click();
      await page.locator('input[name="password"]').waitFor({ state: 'visible' });
      enter('sign-in-submit');
      await page.locator('input[name="username"]').fill(cred.username);
      await page.locator('input[name="password"]').fill(cred.password);
      receipt.signInAttempts = 1;
      await page.locator('input[type="submit"],button[type="submit"]').first().click();
      await page.waitForURL(url => url.origin === base && !/login|api\/auth/.test(url.pathname), { timeout: 25000 });
      async function read(path) {
        const response = await context.request.get(base + path, { maxRedirects: 0, timeout: 18000 });
        receipt.requests.push({ via: 'authenticated-context', method: 'GET', path: path.split('?')[0], status: response.status() });
        if (response.status() !== 200) fail('Protected GET ' + path.split('?')[0] + ' returned HTTP ' + response.status());
        return response.json();
      }
      enter('signed-session-read');
      const session = await read('/api/auth/session');
      receipt.checks.session = { signedUserPresent: !!session.user, signedAdmin: session.roles?.includes('admin') === true,
        tenantPresent: !!session.tenant, authMode: session.authMode === 'oidc' ? 'oidc' : 'other', sessionErrorPresent: !!session.error };
      if (!session.user || session.error) fail('Protected session response lacks valid signed user or exposes session error');
      enter('iam-read');
      const iam = await read('/web-api/iam/me');
      receipt.checks.iam = { principalType: ['user', 'client', 'device'].includes(iam.principalType) ? iam.principalType : 'unknown',
        iamAdmin: iam.roles?.includes('admin') === true, directPolygonWrite: iam.permissions?.includes('topology.polygons.write') === true,
        scopedPolygonWrite: iam.scopedPermissions?.includes('topology.polygons.write') === true };
      receipt.checks.requiredAdminAndDirectPolygonWrite = (receipt.checks.session.signedAdmin || receipt.checks.iam.iamAdmin) && receipt.checks.iam.directPolygonWrite;
      if (!receipt.checks.requiredAdminAndDirectPolygonWrite) fail('Signed access does not satisfy admin plus DIRECT topology.polygons.write');
      enter('permitted-camera-read');
      const cameras = await read('/web-api/live/cameras');
      const list = Array.isArray(cameras.data) ? cameras.data : [];
      receipt.checks.permittedCameraCount = list.length;
      if (!list.length) fail('Actual authorized camera inventory is empty');
      enter('drawing-navigation');
      const navigation = await page.goto(base + '/en/admin/tools/drawing', { waitUntil: 'domcontentloaded' });
      receipt.checks.drawingNavigationStatus = navigation?.status();
      enter('drawing-observation');
      await page.getByTestId('drawing-tool-tabs').waitFor({ state: 'visible', timeout: 18000 });
      receipt.checks.drawingPageVisible = true;
      const camera = page.locator('.drawing-calibration-tool').getByRole('combobox').filter({ hasText: /^Select Camera$/ });
      if (await camera.count() !== 1) fail('Drawing camera placeholder does not identify one registered-camera selector');
      await camera.click();
      const options = page.getByRole('option');
      await options.first().waitFor({ state: 'visible', timeout: 12000 });
      receipt.checks.cameraOptionCount = await options.count();
      if (!receipt.checks.cameraOptionCount) fail('Drawing has no selectable authorized camera');
      await options.first().click();
      enter('drawing-camera-observation');
      await page.getByTestId('drawing-interaction-canvas').waitFor({ state: 'visible', timeout: 18000 });
      receipt.checks.drawingCanvasVisible = true;
      receipt.checks.readinessVisible = await page.getByTestId('measurement-readiness-review').isVisible();
      receipt.checks.readOnlyAccessPassed = true;
    } catch (error) {
      receipt.blocker = { stage, ...safeError(error, secrets) };
    } finally {
      receipt.finalStage = stage;
      if (browser) await browser.close();
      fs.writeFileSync(output, JSON.stringify(receipt, null, 2));
      console.log(JSON.stringify(receipt));
    }
  })();
}

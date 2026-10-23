'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const BASE = 'https://staging.veyviz.com';
const TARGET = '/en/alerts?severity=high';
const CREDENTIALS = 'C:\\secure\\staging-creds.txt';
const OUT = path.join(__dirname, 'B03-staging-auth-navigation-20261003.json');
const repo = process.cwd();
const credentialText = fs.readFileSync(CREDENTIALS, "utf8");
const creds = Object.fromEntries(credentialText.split(/\r?\n/).map(line => { const m=line.match(/^\s*(Tenant|username|password)\s*:\s*(.*?)\s*$/i); if(!m)return null; const key=m[1].toLowerCase() === "tenant" ? "Tenant" : m[1].toLowerCase(); return [key,m[2].replace(/^(['""])(.*)\1$/, '$2')]; }).filter(Boolean));
assert.ok(typeof creds.username === 'string' && creds.username.length > 0);
assert.ok(typeof creds.password === 'string' && creds.password.length > 0);
assert.ok(typeof creds.Tenant === 'string' && creds.Tenant.length > 0);

const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const startedAt = new Date().toISOString();
const proof = {
  schema: 'veyviz.b03.staging-auth-navigation.v1',
  status: 'running',
  environment: 'staging.veyviz.com',
  mode: 'fresh isolated Playwright browser context; real OIDC; read-only protected route',
  startedAt,
  targetPath: TARGET,
  redirectChecks: [],
  authChecks: [],
  safeReadResponses: [],
  signOuts: [],
  buildQualification: { captured: [], sourceMapping: 'not established unless staging exposes a release/commit identifier' },
  limitations: ['No natural token/session clock expiry was waited for or asserted.'],
};
const targetUrl = new URL(TARGET, BASE);
function safeRoute(input) {
  const u = new URL(input, BASE);
  const permitted = new URLSearchParams();
  if (u.searchParams.has('severity')) permitted.set('severity', u.searchParams.get('severity'));
  return u.pathname + (permitted.size ? '?' + permitted.toString() : '');
}
function isTarget(u) {
  return u.origin === BASE && u.pathname === targetUrl.pathname &&
    u.searchParams.get('severity') === targetUrl.searchParams.get('severity');
}
async function waitForLoginOrTarget(page) {
  await Promise.race([
    page.waitForURL(isTarget, { timeout: 60000 }),
    page.locator('#username, input[name="username"]').first().waitFor({ state: 'visible', timeout: 60000 }),
  ]);
}
async function enterCredentialsIfPrompted(page) {
  const user = page.locator('#username, input[name="username"]').first();
  if (await user.isVisible().catch(() => false)) {
    const pass = page.locator('#password, input[name="password"]').first();
    await user.fill(creds.username);
    await pass.fill(creds.password);
    const submit = page.locator('#kc-login, button[type="submit"], input[type="submit"]').first();
    await Promise.all([
      page.waitForURL(isTarget, { timeout: 60000 }),
      submit.click(),
    ]);
  } else {
    await page.waitForURL(isTarget, { timeout: 60000 });
  }
}
async function completeLogin(page, label) {
  const login = new URL(page.url());
  assert.equal(login.origin, BASE);
  assert.equal(login.pathname, '/en/login');
  const callback = login.searchParams.get('callbackUrl');
  proof.redirectChecks.push({
    step: label,
    loginPath: safeRoute(page.url()),
    callbackPath: callback ? safeRoute(callback) : null,
    callbackMatchesTarget: callback ? safeRoute(callback) === TARGET : false,
  });
  assert.ok(callback && safeRoute(callback) === TARGET, 'Protected-route callback did not retain the intended destination');

  const email = page.getByLabel(/work email/i);
  await email.waitFor({ state: 'visible', timeout: 20000 });
  await email.fill(creds.username);
  await page.getByRole('button', { name: /continue/i }).click();
  await waitForLoginOrTarget(page);
  await enterCredentialsIfPrompted(page);
  await page.waitForURL(isTarget, { timeout: 60000 });
  proof.redirectChecks[proof.redirectChecks.length - 1].returnedPath = safeRoute(page.url());
  proof.redirectChecks[proof.redirectChecks.length - 1].returnMatched = isTarget(new URL(page.url()));
  assert.ok(isTarget(new URL(page.url())), 'Sign-in did not return to the intended protected route');

  const sessionResponse = await context.request.get(BASE + '/api/auth/session');
  const session = await sessionResponse.json().catch(() => null);
  const sessionUserPresent = Boolean(session && typeof session === 'object' && session.user && typeof session.user === 'object');
  proof.authChecks.push({
    step: label,
    sessionStatus: sessionResponse.status(),
    authenticatedSessionPresent: sessionResponse.ok() && sessionUserPresent,
  });
  assert.ok(sessionResponse.ok() && sessionUserPresent, 'Real staging auth session was not readable after sign-in');
}

async function signOut(page, label) {
  await page.getByRole('button', { name: /open profile menu/i }).click();
  await page.getByRole('menuitem', { name: /sign out/i }).click();
  await page.waitForURL(u => u.origin === BASE && /\/login$/.test(u.pathname), { timeout: 45000 });
  const sessionResponse = await context.request.get(BASE + '/api/auth/session');
  const session = await sessionResponse.json().catch(() => null);
  const sessionUserPresent = Boolean(session && typeof session === 'object' && session.user && typeof session.user === 'object');
  proof.signOuts.push({
    step: label,
    returnedToLogin: true,
    sessionStatus: sessionResponse.status(),
    authenticatedSessionPresent: sessionUserPresent,
    method: 'application profile-menu sign out; Keycloak RP-initiated logout may follow if enabled',
  });
  assert.ok(!sessionUserPresent, 'Application logout left the isolated browser auth session active');
}

let context;
let browser;
let stage = 'startup';
(async () => {
  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'Asia/Kolkata', viewport: { width: 1366, height: 900 } });
    context.on('response', async response => {
      const u = new URL(response.url());
      const method = response.request().method();
      if (u.origin === BASE && method === 'GET' &&
          ['/api/auth/session', '/web-api/iam/me', '/web-api/alerts'].includes(u.pathname)) {
        proof.safeReadResponses.push({ path: u.pathname, method, status: response.status() });
      }
      if (u.origin === BASE && /\/_next\/static\/([^/]+)\//.test(u.pathname)) {
        const buildId = u.pathname.match(/\/_next\/static\/([^/]+)\//)?.[1];
        if (buildId && !proof.buildQualification.captured.includes(buildId)) proof.buildQualification.captured.push(buildId);
      }
      const headers = await response.allHeaders().catch(() => ({}));
      for (const name of ['x-veyviz-release', 'x-veyviz-revision', 'x-build-id', 'x-nextjs-cache']) {
        if (headers[name]) proof.buildQualification[name] = headers[name];
      }
    });
    const page = await context.newPage();
    const health = await context.request.get(BASE + '/api/healthz');
    proof.buildQualification.healthStatus = health.status();
    const healthJson = await health.json().catch(() => null);
    if (healthJson && typeof healthJson === 'object') {
      for (const [key, value] of Object.entries(healthJson)) {
        if (/^(version|revision|commit|buildId|build_id)$/i.test(key) && ['string', 'number'].includes(typeof value)) {
          proof.buildQualification[key] = value;
        }
      }
    }

    stage = 'initial-direct-protected-route';
    const first = await page.goto(BASE + TARGET, { waitUntil: 'domcontentloaded', timeout: 45000 });
    proof.initialProtectedStatus = first?.status() ?? null;
    await page.waitForURL(u => u.origin === BASE && u.pathname === '/en/login', { timeout: 30000 });
    await completeLogin(page, 'initial protected-route sign-in');

    stage = 'first-own-session-logout';
    await signOut(page, 'initial isolated session');

    stage = 'post-logout-direct-protected-route';
    const second = await page.goto(BASE + TARGET, { waitUntil: 'domcontentloaded', timeout: 45000 });
    proof.postLogoutProtectedStatus = second?.status() ?? null;
    await page.waitForURL(u => u.origin === BASE && u.pathname === '/en/login', { timeout: 30000 });
    await completeLogin(page, 'post-logout reauthentication and destination return');

    stage = 'final-own-session-logout';
    await signOut(page, 'final isolated session');
    proof.status = 'passed';
    proof.completedAt = new Date().toISOString();
  } catch (error) {
    proof.status = 'incomplete';
    proof.failureStage = stage;
    proof.failureClass = error && typeof error === 'object' && 'name' in error ? String(error.name) : 'Error';
    proof.completedAt = new Date().toISOString();
  } finally {
    try { if (context) await context.close(); } catch {}
    try { if (browser) await browser.close(); } catch {}
    fs.writeFileSync(OUT, JSON.stringify(proof, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    const summary = {
      status: proof.status,
      failureStage: proof.failureStage ?? null,
      redirectChecks: proof.redirectChecks.map(x => ({ step: x.step, callbackMatchesTarget: x.callbackMatchesTarget, returnMatched: x.returnMatched ?? false })),
      authChecks: proof.authChecks,
      signOuts: proof.signOuts,
      buildQualification: proof.buildQualification,
      receipt: path.basename(OUT),
      browserClosed: Boolean(context && browser),
    };
    process.stdout.write(JSON.stringify(summary) + '\n');
    if (proof.status !== 'passed') process.exitCode = 1;
  }
})();


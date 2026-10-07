const { chromium } = require(require.resolve('@playwright/test', { paths: [`${process.cwd()}/apps/web`] }));

const baseURL = process.env.E2E_WEB_BASE_URL;
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
assert.equal(process.env.ROOT_POSTROLLOUT_READONLY,'approved');
assert.equal(baseURL,'https://staging.veyviz.com');
assert.equal(process.env.E2E_DEFAULT_TENANT,'gated-community');
const sessionPath='C:/secure/desktop-accessibility-20261007-session.dpapi.json',sessionHash='7bbf600a3e34cbdff00b75b3e84a781ed1c62e200f5bbc0bf91f1ad884b0962c',sealed=fs.readFileSync(sessionPath);
assert.equal(crypto.createHash('sha256').update(sealed).digest('hex'),sessionHash);
const envelope=JSON.parse(sealed);assert.equal(envelope.kind,'desktop-staging-browser-storage-state');assert.equal(envelope.protection,'DPAPI-CurrentUser');
const clear=custody.protect(Buffer.from(envelope.protectedBase64,'base64'),true);let storageState;try{storageState=JSON.parse(clear.toString());}finally{clear.fill(0);}

const routes = [
  ['Dashboard', '/'],
  ['Alerts', '/alerts'],
  ['LPR', '/lnpr'],
  ['Drawing', '/admin/tools/drawing'],
  ['AI sync', '/devices'],
  ['Notifications', '/settings'],
  ['Watchlist', '/watchlist'],
  ['Recordings', '/recordings'],
  ['Face Search', '/forensics'],
  ['Analytics', '/analytics'],
  ['Reports', '/reports'],
];

function safePath(value) {
  return value
    .replace(/\/[a-z\d:_-]{24,}(?=\/|$)/gi, '/:id')
    .replace(/\/[\da-f-]{16,}(?=\/|$)/gi, '/:id')
    .replace(/\/\d{3,}(?=\/|$)/g, '/:id');
}

function errorLabels(text) {
  const found = [];
  if (/access denied|forbidden/i.test(text)) found.push('Access denied');
  if (/unauthorized|sign in required|authentication required/i.test(text)) found.push('Authentication required');
  if (/not found/i.test(text)) found.push('Not found');
  if (/error|failed|unavailable/i.test(text)) found.push('Error visible');
  return [...new Set(found)];
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL,
    storageState,
    ignoreHTTPSErrors: process.env.E2E_IGNORE_HTTPS_ERRORS === '1',
  });
  const mutationsBlocked = [];
  const failedResponses = [];
  const apiResponses = [];
  let activeDiscipline = null;
  storageState=null;
  await context.route('**/*', (route) => {
    const method = route.request().method().toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) && new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();
    mutationsBlocked.push(method);
    return route.abort('blockedbyclient');
  });
  context.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== new URL(baseURL).origin) return;
    const request = response.request();
    const item = { status: response.status(), path: safePath(url.pathname) };
    if (request.resourceType() === 'document' && response.status() >= 400) {
      failedResponses.push(item);
    } else if (url.pathname.startsWith('/web-api/')) {
      apiResponses.push({ ...item, discipline: activeDiscipline, method: request.method() });
    }
  });

  try {
    const page = await context.newPage();
    const legalResponse = await page.goto('/web-api/legal/me', { waitUntil: 'domcontentloaded' });
    let legalState = 'unknown';
    if (legalResponse?.ok()) {
      const legal = await legalResponse.json().catch(() => null);
      legalState = legal?.productAccessAllowed === true ? 'allowed' : 'pending';
    } else {
      legalState = 'unavailable';
    }

    const results = [];
    if (legalState === 'allowed') {
      for (const [discipline, path] of routes) {
        activeDiscipline = discipline;
        let response = null;
        let navigationError = null;
        try {
          response = await page.goto(`/en${path}`, { waitUntil: 'domcontentloaded', timeout: 45_000 });
          await page.locator('main').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => undefined);
          await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
          await page.locator('[aria-busy="true"], [role="progressbar"], [data-loading="true"]')
            .waitFor({ state: 'hidden', timeout: 8_000 }).catch(() => undefined);
        } catch {
          navigationError = 'Navigation failed';
        }
        const alerts = await page.locator('[role="alert"]').allTextContents().catch(() => []);
        results.push({
          discipline,
          requestedPath: path,
          status: response?.status() ?? null,
          finalPath: safePath(new URL(page.url()).pathname),
          mainVisible: await page.locator('main').isVisible().catch(() => false),
          loadingVisible: await page.locator('[aria-busy="true"], [role="progressbar"], [data-loading="true"]')
            .isVisible().catch(() => false),
          headingCount: await page.getByRole('heading').count().catch(() => 0),
          apiResponses: apiResponses.filter((item) => item.discipline === discipline),
          visibleErrorLabels: [...new Set(alerts.flatMap(errorLabels))],
          navigationError,
        });
      }
    }

    process.stdout.write(JSON.stringify({
      kind:'genuine-postrollout-readonly-one-human-route-observation',
      familyAccepted:false,
      duplicateLoginFlows:0,
      session:{path:sessionPath,sha256:sessionHash},
      nativeStorageStateReused:true,
      noSessionOrRoleMutation:true,
      noNaturalExpiryOrWriteRecoveryClaim:true,
      baseURL,
      tenant: process.env.E2E_DEFAULT_TENANT,
      legalState,
      routesChecked: results.length,
      results,
      apiResponses: [...new Set(apiResponses.map((item) => JSON.stringify(item)))].map(JSON.parse),
      failedResponses: [...new Set(failedResponses.map((item) => JSON.stringify(item)))].map(JSON.parse),
      mutationsBlocked: mutationsBlocked.length,
    }, null, 2) + '\n');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch(() => {
  process.stdout.write(JSON.stringify({ error: 'Route sweep failed before completing.' }) + '\n');
  process.exitCode = 1;
});

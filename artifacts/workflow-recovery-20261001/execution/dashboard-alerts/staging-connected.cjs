const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');

// Reuse the actual pure Web display helpers rather than inventing fixture labels.
function loadDisplayHelpers() {
  const ts = require(path.resolve('node_modules/typescript'));
  const load = (relative, dependencies = {}) => {
    const filename = path.resolve(relative);
    const module = new Module(filename);
    module.filename = filename;
    module.require = (name) => {
      assert.ok(Object.hasOwn(dependencies, name), 'Undeclared display-helper dependency');
      return dependencies[name];
    };
    module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, filename);
    return module.exports;
  };
  return load('apps/web/lib/location-label.ts', { '@/lib/normalize-id': load('apps/web/lib/normalize-id.ts') });
}

const base = 'https://staging.veyviz.com';
const directory = __dirname;
const fixture = JSON.parse(fs.readFileSync(path.join(directory, '../owners/staging-machine-recording.json'), 'utf8'));
assert.equal(fixture.completed, true);
assert.equal(fixture.tenantId, 'gated-community');
assert.equal(fixture.prefix, 'workflow-owner-20261002-fde507d6');
const { siteId, floorId, zoneId, cameraId } = fixture.fixture;
for (const value of [siteId, floorId, zoneId, cameraId]) assert.ok(value.startsWith(`${fixture.prefix}-`));
const readOnlyUi = process.argv.includes('--read-only-ui');
const batch = readOnlyUi || process.argv.includes('--second-batch') ? 'second' : 'initial';
const batchSuffix = batch === 'second' ? '-second' : '';
const typeKey = `${fixture.prefix}-alerts${batchSuffix}`;
const label = `${fixture.prefix}${batchSuffix} isolated muted alert`;
const typeBody = {
  key: typeKey, label, category: 'operational', defaultSeverity: 'high', isDefault: false, enabled: true,
  scope: { siteIds: [siteId], cameraIds: [cameraId] },
  notifications: { whatsapp: [], email: [], notifyOnSeverities: [] },
};
const manifestPath = path.join(directory, `owned-alert-manifest${batchSuffix}.json`);
const receiptPath = path.join(directory, readOnlyUi ? 'staging-ui-second-readonly.json' : `staging-connected${batchSuffix}.json`);

function verifyMuted(row) {
  assert.equal(row.key, typeKey);
  assert.equal(row.label, label);
  assert.equal(row.category, 'operational');
  assert.equal(row.defaultSeverity, 'high');
  assert.equal(row.enabled, true);
  assert.equal(row.isDefault, false);
  assert.deepEqual(row.scope, typeBody.scope);
  assert.deepEqual(row.notifications, typeBody.notifications);
  assert.equal(row.alertTypeKey, undefined, 'Remapped type refused');
  assert.equal(row.thresholds, undefined, 'Unexpected severity policy refused');
  assert.equal(row.schedule, undefined, 'Unexpected schedule refused');
}

function eventBodies(ts) {
  return [0, 1].map((offset) => ({
    id: `${fixture.prefix}-alerts${batchSuffix}-event-${offset + 1}`,
    cameraId, agentId: floorId, floorId, siteId, zoneId,
    ts: ts + offset * 1000, type: typeKey, severity: 'high',
    payload: { summary: label, workflowFixture: fixture.prefix },
  }));
}

function allowWrite(method, url, body, events) {
  assert.equal(readOnlyUi, false, 'Read-only followup refuses every business mutation');
  assert.equal(method, 'POST', 'Only fixture creation/replay is authorized');
  if (url === '/web-api/alert-types') assert.deepEqual(body, typeBody);
  else {
    assert.equal(url, '/web-api/alerts', 'Unscoped mutation refused');
    assert.ok(events.some((event) => event.id === body?.id), 'Unowned alert ID refused');
    assert.deepEqual(body, events.find((event) => event.id === body.id), 'Altered fixture body refused');
  }
}

function rows(payload) {
  const result = Array.isArray(payload) ? payload : payload?.data ?? payload?.items;
  assert.ok(Array.isArray(result), 'Source list envelope differs; no guessed payload');
  return result;
}

function unwrap(payload) { return payload?.data && !Array.isArray(payload.data) ? payload.data : payload; }
function members(values) { return [...values].sort(); }
function query(params) { return new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString(); }

function selfCheck() {
  const events = eventBodies(1000);
  verifyMuted(typeBody);
  for (const body of [
    { ...typeBody, notifications: {} },
    { ...typeBody, notifications: { ...typeBody.notifications, email: ['synthetic@example.invalid'] } },
    { ...typeBody, scope: { cameraIds: [cameraId] } },
    { ...typeBody, alertTypeKey: 'watchlist_match' },
  ]) assert.throws(() => verifyMuted(body));
  if (readOnlyUi) {
    assert.throws(() => allowWrite('POST', '/web-api/alert-types', typeBody, events));
    for (const event of events) assert.throws(() => allowWrite('POST', '/web-api/alerts', event, events));
    console.log('Read-only mutation refusal self-check passed; no browser or network used.');
    return;
  }
  allowWrite('POST', '/web-api/alert-types', typeBody, events);
  allowWrite('POST', '/web-api/alerts', events[0], events);
  for (const [method, url, body] of [
    ['PUT', '/web-api/alerts/notification-routing', {}],
    ['POST', '/web-api/alerts', { ...events[0], watchlistPersonId: 'synthetic-person' }],
    ['POST', '/web-api/alerts', { ...events[0], payload: { watchlistPersonId: 'synthetic-person' } }],
    ['POST', '/web-api/alert-types', { ...typeBody, notifications: { email: ['synthetic@example.invalid'] } }],
    ['DELETE', `/web-api/alerts/${events[0].id}`, {}],
  ]) assert.throws(() => allowWrite(method, url, body, events));
  console.log('Mute and owned-write self-check passed; no browser or network used.');
}

async function main() {
  assert.equal(process.env.STAGING_QA_WRITES, readOnlyUi ? 'none' : 'owned-muted-alerts', 'Selected write authority does not match harness mode');
  if (readOnlyUi) {
    assert.ok(fs.existsSync(manifestPath), 'Read-only followup requires the existing second manifest');
    assert.equal(fs.existsSync(receiptPath), false, 'Preserve the independent followup receipt before rerunning');
  }
  const { humanizeLocationLabel, humanizeCameraLabel } = loadDisplayHelpers();
  const cookies = JSON.parse(process.env.STAGING_QA_COOKIES ?? 'null');
  assert.ok(Array.isArray(cookies) && cookies.length > 0, 'Authenticated memory cookies required');
  const { chromium, expect } = require(path.resolve('apps/web/node_modules/@playwright/test'));
  const proof = {
    status: 'running', tenantId: fixture.tenantId, prefix: fixture.prefix, batch,
    fixture: { siteId, floorId, zoneId, cameraId, typeKey },
    startedAt: new Date().toISOString(), mode: readOnlyUi ? 'actual-staging-read-only-ui-followup' : 'actual-staging-owner-browser', businessWritesAllowed: !readOnlyUi, connectedResponses: 0, productDataFulfilled: false,
    checks: [], steps: [], uiSteps: [], browserResponses: [], socket: { ownedFrames: [], paths: [] }, blockedBrowserMutations: [],
    limitations: [
      'Synthetic POST alerts prove persistence/presentation, not inference or published Drawing evaluation.',
      'Dashboard has measurement/history sockets; owned alert IDs are proved on the Alerts socket and Dashboard REST/cold read.',
      'Analytics queue-breaches hardcodes ai_rule_queue_threshold and excludes this isolated custom type.',
      'Analytics infrastructure exposes aggregate detection counts, not source IDs or arbitrary from/to; membership proof stops at its Alerts owner scope.',
      'No viewer credentials, native device, deployment, provider delivery, rollback, DST, retention or historical-completeness proof.',
    ],
  };
  if (readOnlyUi) proof.limitations.push('No new broadcast/replay/Dashboard KPI proof requested; use the preserved second-batch receipt for those outcomes.');
  function save() { fs.writeFileSync(receiptPath, JSON.stringify(proof, null, 2) + '\n'); }
  function failure(error) {
    return {
      errorType: error.name, step: proof.currentStep ?? 'startup',
      harnessFrames: String(error.stack ?? '').split('\n').filter((line) => /\bat\s/.test(line) && line.includes('staging-connected.cjs:')).slice(0, 3).map((line) => line.trim().slice(0, 400)),
      ...(error.name === 'AssertionError' ? { operator: error.operator } : {}),
      ...(typeof error.actual === 'number' ? { actual: error.actual } : {}),
      ...(typeof error.expected === 'number' ? { expected: error.expected } : {}),
    };
  }
  function step(name, detail) { proof.currentStep = name; proof.uiSteps.push({ name, ...(detail ? { detail } : {}) }); save(); }
  function captureResponse(target, predicate) {
    // Attach rejection handling immediately while navigation/click is pending.
    return target.waitForResponse(predicate, { timeout: 30000 }).catch((diagnosticError) => ({ diagnosticError }));
  }
  async function requireResponse(pending) {
    const value = await pending;
    if (value.diagnosticError) throw value.diagnosticError;
    return value;
  }
  async function check(name, action) {
    step(name);
    try { const result = await action(); proof.checks.push({ name, status: 'pass', result }); }
    catch (error) {
      proof.checks.push({ name, status: 'failed', ...failure(error) });
      process.exitCode = 1;
    }
    save();
  }
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'Asia/Kolkata', viewport: { width: 1536, height: 960 }, serviceWorkers: 'block' });
  await context.addCookies(cookies);
  let events;
  async function call(method, url, body) {
    if (method !== 'GET') allowWrite(method, url, body, events);
    const response = await context.request.fetch(`${base}${url}`, {
      method, data: body, headers: { Origin: base, 'Cache-Control': 'no-cache' }, maxRedirects: 0, timeout: 30000,
    });
    proof.steps.push({ method, path: url.split('?')[0], status: response.status(), ...(body ? { ownedId: body.id ?? body.key } : {}) });
    save();
    assert.ok(response.ok(), `Owner request returned HTTP ${response.status()}`);
    proof.connectedResponses += 1;
    return response.json();
  }
  async function coldType() {
    const matches = rows(await call('GET', '/web-api/alert-types')).filter((row) => row.key === typeKey);
    assert.equal(matches.length, 1, 'Unique owned type required');
    verifyMuted(matches[0]);
    proof.muteInvariant = { coldReadAt: new Date().toISOString(), key: typeKey, scope: matches[0].scope, notifications: matches[0].notifications, watchlistInputs: false };
    save();
  }
  async function page() {
    const result = await context.newPage();
    const diagnosticPaths = new Set(['/web-api/agents', '/web-api/cameras/registry', '/web-api/analytics/infrastructure', '/web-api/alerts']);
    result.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== base || !diagnosticPaths.has(url.pathname) || proof.browserResponses.length >= 150) return;
      proof.browserResponses.push({ path: url.pathname, status: response.status(), method: response.request().method(),
        scopedToOwnedFloor: url.searchParams.get('agentId') === floorId,
        scopedToOwnedAlert: url.searchParams.get('alertId') === events?.[1]?.id,
      });
    });
    result.on('requestfailed', (request) => {
      const url = new URL(request.url());
      if (url.origin === base && diagnosticPaths.has(url.pathname) && proof.browserResponses.length < 150) proof.browserResponses.push({ path: url.pathname, status: null, method: request.method(), failed: true });
    });
    await result.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
      // Auth discovery reads and one-time socket ticket issuance do not mutate business records.
      if (url.origin === base && request.method() === 'POST' && ['/api/auth/discovery', '/web-api/ws-ticket'].includes(url.pathname)) return route.continue();
      proof.blockedBrowserMutations.push({ method: request.method(), path: url.pathname });
      return route.abort();
    });
    result.on('websocket', (socket) => {
      const socketPath = new URL(socket.url()).pathname;
      if (!proof.socket.paths.includes(socketPath)) proof.socket.paths.push(socketPath);
      socket.on('framereceived', (frame) => {
        try {
          const value = JSON.parse(String(frame.payload));
          // RealtimeWsService unwraps the internal kind/payload envelope and
          // broadcasts the Alert payload itself. Match only exact owned IDs.
          if (socketPath === '/ws/alerts' && value && !Array.isArray(value) && events?.some((event) => event.id === value.id) && value.cameraId === cameraId && value.type === typeKey) {
            proof.socket.ownedFrames.push({ path: socketPath, id: value.id, cameraId: value.cameraId, type: value.type, incidentId: value.incidentId, incidentDetectionCount: value.incidentDetectionCount });
          }
        } catch { /* Only owned, parsed alert envelopes enter the receipt. */ }
      });
    });
    return result;
  }
  async function selectSite(target, siteName) {
    const control = target.locator('header').getByRole('combobox').first();
    await expect(control).toBeEnabled({ timeout: 30000 });
    await control.click();
    await target.getByRole('option', { name: siteName, exact: true }).click();
  }
  try {
    const site = rows(await call('GET', '/web-api/sites')).find((row) => row.id === siteId);
    const camera = rows(await call('GET', '/web-api/cameras/registry')).find((row) => row.id === cameraId);
    const floor = rows(await call('GET', '/web-api/agents?limit=200')).find((row) => row.id === floorId);
    assert.ok(site && camera && floor, 'Owned fixture cold read incomplete');
    assert.equal(site.name, `${fixture.prefix} synthetic media site`);
    assert.equal(camera.cameraId, cameraId);
    assert.equal(camera.site, siteId);
    assert.equal(camera.agentId, floorId);
    assert.equal(floor.siteId, siteId);
    proof.checks.push({ name: 'Cold topology reads match existing owned fixture', status: 'pass' });

    const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { prefix: fixture.prefix, tenantId: fixture.tenantId, batch, typeKey, events: eventBodies(Math.floor(Date.now() / 60000) * 60000 - 4000) };
    assert.equal(manifest.prefix, fixture.prefix);
    assert.equal(manifest.tenantId, fixture.tenantId);
    if (batch === 'second') { assert.equal(manifest.batch, batch); assert.equal(manifest.typeKey, typeKey); }
    events = manifest.events;
    assert.deepEqual(events, eventBodies(events[0].ts), 'Fixture manifest changed');
    assert.ok(events[1].ts < Date.now());
    if (!fs.existsSync(manifestPath)) fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    proof.events = events;
    const allTypes = rows(await call('GET', '/web-api/alert-types'));
    if (!allTypes.some((row) => row.key === typeKey)) {
      assert.equal(readOnlyUi, false, 'Existing owned type missing; no read-only repair writes');
      await call('POST', '/web-api/alert-types', typeBody);
    }
    await coldType();

    const dashboard = readOnlyUi ? null : await page();
    const alerts = readOnlyUi ? null : await page();
    const scope = { siteId, cameraId, type: typeKey, from: events[0].ts, to: events[1].ts, page: 1, limit: 100 };
    const scopeUrl = `${base}/en/alerts?${query({ ...scope, view: 'incidents', timeBasis: 'detection_event_time' })}`;
    if (!readOnlyUi) {
    await dashboard.goto(`${base}/en`, { waitUntil: 'domcontentloaded' });
    await selectSite(dashboard, site.name);
    await alerts.goto(scopeUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => proof.socket.paths.includes('/ws/alerts'), { timeout: 30000 }).toBe(true);
    proof.initialPublicIdsCreated = [];
    for (const event of events) {
      await coldType();
      const existing = rows(await call('GET', `/web-api/alerts?${query({ ...scope, view: 'events', alertId: event.id })}`));
      assert.ok(existing.length <= 1);
      if (!existing.length) { await call('POST', '/web-api/alerts', event); proof.initialPublicIdsCreated.push(event.id); }
      else {
        assert.equal(existing[0].id, event.id);
        assert.equal(existing[0].cameraId, cameraId);
        assert.equal(existing[0].type, typeKey);
        assert.equal(Number(existing[0].ts), event.ts);
      }
    }
    await coldType();
    // Same public ID is replayed once. The real owner/outbox must deduplicate it.
    await call('POST', '/web-api/alerts', events[0]);
    } else {
      await check('Existing second-batch IDs cold-read with no replay or fixture write', async () => {
        for (const event of events) {
          const actual = rows(await call('GET', `/web-api/alerts?${query({ ...scope, view: 'events', alertId: event.id })}`));
          assert.equal(actual.length, 1);
          assert.equal(actual[0].id, event.id);
          assert.equal(actual[0].cameraId, cameraId);
          assert.equal(actual[0].type, typeKey);
          assert.equal(Number(actual[0].ts), event.ts);
        }
        return { sourceEventIds: events.map((event) => event.id), writes: 0 };
      });
    }
    const expectedIds = members(events.map((event) => event.id));
    if (!readOnlyUi) {
    await check('Actual Alerts socket carries owned event IDs', async () => {
      assert.deepEqual(members(proof.initialPublicIdsCreated), expectedIds, 'Deduped recovery cannot prove the initial broadcast; keep its original receipt');
      await expect.poll(() => members(new Set(proof.socket.ownedFrames.map((frame) => frame.id))), { timeout: 30000 }).toEqual(expectedIds);
      assert.ok(proof.socket.ownedFrames.every((frame) => frame.cameraId === cameraId));
      return proof.socket.ownedFrames;
    });
    let incident;
    await check('Alerts events, grouped incident and detail reconcile exact public IDs after replay', async () => {
      const actualEvents = rows(await call('GET', `/web-api/alerts?${query({ ...scope, view: 'events' })}`));
      assert.deepEqual(members(actualEvents.map((row) => row.id)), expectedIds);
      const grouped = rows(await call('GET', `/web-api/alerts?${query({ ...scope, view: 'incidents', timeBasis: 'detection_event_time' })}`));
      assert.equal(grouped.length, 1);
      incident = grouped[0];
      assert.equal(incident.detectionCount, 2);
      assert.deepEqual(members(incident.sourceEventIds), expectedIds);
      const detail = unwrap(await call('GET', `/web-api/alerts/incidents/${incident.incidentId}`));
      assert.equal(detail.detectionCount, 2);
      assert.deepEqual(members(detail.sourceEventIds), expectedIds);
      assert.deepEqual(members(detail.sourceEvents.map((event) => event.id)), expectedIds);
      return { incidentId: incident.incidentId, sourceEventIds: expectedIds, detections: 2, incidents: 1 };
    });
    await check('Interval endpoints use inclusive milliseconds and exact event members', async () => {
      const selected = [];
      for (const [from, to, expected] of [[events[0].ts, events[0].ts, [events[0].id]], [events[0].ts + 1, events[1].ts, [events[1].id]], [events[1].ts + 1, events[1].ts + 1000, []]]) {
        const actual = rows(await call('GET', `/web-api/alerts?${query({ ...scope, view: 'events', from, to })}`));
        assert.deepEqual(members(actual.map((row) => row.id)), members(expected));
        selected.push({ from, to, sourceEventIds: expected });
      }
      return selected;
    });
    await check('Scoped Dashboard KPI and real drilldown match same owner members', async () => {
      await dashboard.reload({ waitUntil: 'domcontentloaded' });
      await selectSite(dashboard, site.name);
      const link = dashboard.locator('main a[href*="/alerts?"][href*="view=incidents"]').first();
      await expect(link).toBeVisible({ timeout: 30000 });
      const href = new URL(await link.getAttribute('href'), base);
      assert.equal(href.searchParams.get('siteId'), siteId);
      const from = Number(href.searchParams.get('from')), to = Number(href.searchParams.get('to'));
      assert.ok(events.every((event) => from <= event.ts && event.ts <= to), 'Dashboard period excludes owned fixture; no manufactured counts');
      const stats = unwrap(await call('GET', `/web-api/alerts/stats?${query({ siteId, from, to, view: 'incidents' })}`));
      const list = rows(await call('GET', `/web-api/alerts?${query({ siteId, from, to, view: 'incidents', timeBasis: 'detection_event_time', page: 1, limit: 200 })}`));
      assert.equal(stats.total, list.length);
      const own = list.find((row) => row.incidentId === incident?.incidentId);
      assert.ok(own);
      assert.deepEqual(members(own.sourceEventIds), expectedIds);
      const total = link.locator('.tabular-nums').first();
      await expect(total).toHaveText(String(stats.total));
      await link.click();
      await expect(dashboard).toHaveURL(/\/en\/alerts\?/);
      assert.equal(new URL(dashboard.url()).searchParams.get('siteId'), siteId);
      return { from, to, metric: stats.metric, incidents: stats.total, sourceEventIds: expectedIds };
    });
    await check('Owned alerts have no delivery job recipients', async () => {
      for (const event of events) {
        const deliveries = rows(await call('GET', `/web-api/alerts/${event.id}/deliveries`));
        assert.equal(deliveries.length, 0, 'Unexpected delivery record; stop all subsequent fixture writes');
      }
      return { rows: 0, recipients: 0, providerDeliveryProved: false };
    });
    }
    await check('Analytics floor scoped detection counts match same Alerts owner scope', async () => {
      // Infrastructure uses owner stats' default event-time day and all severity
      // categories. Read that authority's bounds and floor IDs independently.
      const severity = 'critical,high,medium,low,attention';
      step('Analytics: read independent owner scope/counts');
      const ownerStats = unwrap(await call('GET', `/web-api/alerts/stats?${query({ siteId, severity, view: 'detections' })}`));
      assert.ok(Number.isFinite(ownerStats.from) && Number.isFinite(ownerStats.to), 'Owner stats must expose its actual event-time interval');
      const ownerPayload = await call('GET', `/web-api/alerts?${query({ siteId, floorId, from: ownerStats.from, to: ownerStats.to, severity, view: 'events', page: 1, limit: 200 })}`);
      const ownerEvents = rows(ownerPayload);
      assert.ok(Number.isFinite(ownerPayload.meta?.total), 'Owner list must expose completeness through its total');
      assert.equal(ownerPayload.meta.total, ownerEvents.length, 'Owner list is truncated; count oracle is incomplete');
      assert.ok(ownerEvents.every((event) => event.cameraId === cameraId));
      const infrastructure = unwrap(await call('GET', `/web-api/analytics/infrastructure?${query({ agentId: floorId })}`));
      const authorityGroups = ownerStats.byFloorCategory.filter((group) => group.floorId === floorId && group.category === 'operational');
      const names = new Set(authorityGroups.map((group) => group.floorName ?? group.floorId));
      const actualGroups = infrastructure.alertsByFloor.filter((group) => names.has(group.name) && group.category === 'operational');
      const floorCount = actualGroups.reduce((sum, group) => sum + group.count, 0);
      const ownerCount = ownerEvents.filter((event) => event.category === 'operational').length;
      proof.analyticsReconciliation = { floorId, topologyName: floor.name, ownerInterval: { from: ownerStats.from, to: ownerStats.to }, authorityGroups: authorityGroups.map(({ floorId, floorName, category, count }) => ({ floorId, floorName, category, count })), actualGroups, actual: floorCount, expected: ownerCount }; save();
      assert.equal(authorityGroups.reduce((sum, group) => sum + group.count, 0), ownerCount);
      assert.equal(floorCount, ownerCount);
      assert.ok(ownerEvents.filter((event) => event.type === typeKey).length === 2);
      const analytics = await page();
      const floorDisplayName = humanizeLocationLabel(floor.name ?? floor.id, 'Agent');
      proof.analyticsSelectors = { floorId, rawOwnedName: floor.name, displayedOwnedName: floorDisplayName };
      step('Analytics: navigate to real page and await inventory response');
      const inventoryResponse = captureResponse(analytics, (response) => new URL(response.url()).pathname === '/web-api/agents');
      await analytics.goto(`${base}/en/analytics`, { waitUntil: 'domcontentloaded' });
      const inventory = await requireResponse(inventoryResponse);
      proof.analyticsInventory = { status: inventory.status(), ownedRowFound: false, finalPath: new URL(analytics.url()).pathname };
      save();
      assert.equal(inventory.status(), 200);
      const ownedAgent = rows(await inventory.json()).find((row) => row.id === floorId);
      assert.ok(ownedAgent, 'Real browser inventory must include the owned floor');
      proof.analyticsInventory.ownedRowFound = true;
      assert.equal(humanizeLocationLabel(ownedAgent.name ?? ownedAgent.id, 'Agent'), floorDisplayName);
      step('Analytics: select actual humanized owned floor button', { expectedLabel: floorDisplayName });
      const floorButton = analytics.getByRole('button', { name: floorDisplayName, exact: true });
      proof.analyticsSelectors.floorButtonCountBeforeWait = await floorButton.count(); save();
      await expect(floorButton).toBeVisible({ timeout: 30000 });
      const scopedInfrastructureResponse = captureResponse(analytics, (response) => { const url = new URL(response.url()); return url.pathname === '/web-api/analytics/infrastructure' && url.searchParams.get('agentId') === floorId; });
      await floorButton.click();
      step('Analytics: await browser infrastructure response for exact owned floor');
      const scopedInfrastructure = await requireResponse(scopedInfrastructureResponse);
      proof.analyticsBrowserInfrastructure = { status: scopedInfrastructure.status(), agentId: floorId }; save();
      assert.equal(scopedInfrastructure.status(), 200);
      const browserInfrastructure = unwrap(await scopedInfrastructure.json());
      const browserOwnedGroups = browserInfrastructure.alertsByFloor.filter((group) => names.has(group.name) && group.category === 'operational');
      proof.analyticsBrowserInfrastructure.actualGroups = browserOwnedGroups;
      proof.analyticsBrowserInfrastructure.actual = browserOwnedGroups.reduce((sum, group) => sum + group.count, 0);
      proof.analyticsBrowserInfrastructure.expected = ownerCount; save();
      assert.equal(proof.analyticsBrowserInfrastructure.actual, ownerCount);
      step('Analytics: select Operational category');
      await analytics.getByRole('button', { name: 'Operational', exact: true }).click();
      for (const name of names) {
        const count = actualGroups.filter((group) => group.name === name).reduce((sum, group) => sum + group.count, 0);
        step('Analytics: assert owned owner-label and count rendered', { expectedLabel: `${name} (${count})` });
        await expect(analytics.getByText(`${name} (${count})`, { exact: false }).last()).toBeVisible({ timeout: 30000 });
      }
      return { metric: 'detections', scopedCount: floorCount, ownEventIds: expectedIds, arbitraryIntervalSupported: false, sourceIdsExposedByAnalytics: false };
    });
    await check('Cold alert detail, Escape and explicit scope at desktop/phone/Arabic', async () => {
      for (const variant of [{ locale: 'en', width: 1366 }, { locale: 'en', width: 390 }, { locale: 'ar', width: 390 }]) {
        // Each variant is a genuinely cold page; opening refs/live state are not reused.
        const coldAlerts = await page();
        await coldAlerts.setViewportSize({ width: variant.width, height: 844 });
        const variantStep = `Cold detail ${variant.locale}/${variant.width}`;
        step(`${variantStep}: navigate to owned deep link and await response`);
        const linked = `${base}/${variant.locale}/alerts?${query({ ...scope, alertId: events[1].id, view: 'events' })}`;
        const ownedResponse = captureResponse(coldAlerts, (response) => { const url = new URL(response.url()); return url.pathname === '/web-api/alerts' && url.searchParams.get('alertId') === events[1].id; });
        await coldAlerts.goto(linked, { waitUntil: 'domcontentloaded' });
        const response = await requireResponse(ownedResponse);
        const url = new URL(response.url());
        const detailDiagnostic = { locale: variant.locale, width: variant.width, ownedId: events[1].id, status: response.status(), finalPath: new URL(coldAlerts.url()).pathname,
          requestScope: Object.fromEntries(['alertId', 'siteId', 'cameraId', 'type', 'from', 'to', 'view'].map((key) => [key, url.searchParams.get(key)])),
        };
        (proof.coldDetailDiagnostics ??= []).push(detailDiagnostic); save();
        step(`${variantStep}: verify browser response exact owned membership`);
        assert.equal(response.status(), 200);
        const source = rows(await response.json());
        detailDiagnostic.sourceEventIds = source.filter((event) => events.some((own) => own.id === event.id)).map((event) => event.id);
        detailDiagnostic.responseRows = source.length; save();
        assert.deepEqual(source.map((event) => event.id), [events[1].id]);
        assert.ok(source.every((event) => event.cameraId === cameraId && event.type === typeKey));
        const dialog = coldAlerts.getByRole('dialog');
        step(`${variantStep}: assert exactly one owned deep-link dialog`);
        detailDiagnostic.dialogCountBeforeWait = await dialog.count(); save();
        await expect(dialog).toHaveCount(1, { timeout: 30000 });
        step(`${variantStep}: assert dialog visible`);
        await expect(dialog).toBeVisible({ timeout: 30000 });
        const cameraDisplayName = humanizeCameraLabel(camera.name ?? camera.cameraId ?? camera.id, { siteName: humanizeLocationLabel(camera.site, ''), floorName: humanizeLocationLabel(camera.agentId, ''), zoneName: humanizeLocationLabel(camera.zoneId, '') });
        step(`${variantStep}: assert actual registry display camera label`, { expectedLabel: cameraDisplayName });
        await expect(dialog).toContainText(cameraDisplayName, { timeout: 30000 });
        // Capture text only after the exact owned response and camera label establish ownership.
        (proof.ownedDialogEvidence ??= []).push({ locale: variant.locale, width: variant.width, ownedId: events[1].id, title: (await dialog.getByRole('heading').first().textContent())?.trim().slice(0,200), cameraMatched: true }); save();
        step(`${variantStep}: verify direction, Escape and retained link`);
        if (variant.locale === 'ar') await expect(coldAlerts.locator('html')).toHaveAttribute('dir', 'rtl');
        await coldAlerts.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        assert.equal(new URL(coldAlerts.url()).searchParams.get('alertId'), events[1].id);
        await coldAlerts.close();
      }
      return { timezoneId: 'Asia/Kolkata', variants: 3, mockedResponses: 0 };
    });
    proof.status = proof.checks.every((item) => item.status === 'pass') ? 'completed-with-explicit-limits' : 'failed-connected-checks';
  } catch (error) {
    proof.status = 'held-or-failed';
    proof.failure = { ...failure(error), lastOwnerStep: proof.steps.at(-1), detailOmitted: 'Raw errors may include headers, recipient contacts or unrelated UI text' };
    process.exitCode = 1;
  } finally {
    proof.finishedAt = new Date().toISOString();
    proof.sourceHashes = Object.fromEntries(['services/alerts/src/app.service.ts', 'services/alerts/src/notification.service.ts', 'services/alerts/src/services/alert-types.service.ts', 'services/api-gateway/src/api/analytics/analytics.service.ts', 'apps/web/lib/location-label.ts', 'apps/web/lib/normalize-id.ts', 'apps/web/hooks/use-mock-data.ts', 'apps/web/app/[locale]/analytics/page.tsx', 'apps/web/app/[locale]/alerts/page.tsx'].map((file) => [file, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
    save();
    await browser.close();
    console.log(JSON.stringify({ status: proof.status, checks: proof.checks.map(({ name, status }) => ({ name, status })), receipt: path.relative(path.join(directory, '..'), receiptPath) }));
  }
}

if (process.argv.includes('--self-check')) selfCheck();
else main().catch((error) => { console.error(error.name); process.exitCode = 1; });

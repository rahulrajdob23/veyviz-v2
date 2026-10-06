'use strict';
// Compose with A02's existing graph/main sessions. No graph, fixture, grant, key or login creation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../../..');
const selectors = require('./Analytics-A02-ca3e0df5d-session-resume-all-labels-selectors-20261005.cjs');
const gaps = {
  A03: ['Per-metric floor/site/All-sites rollups, custom-type rendered reconciliation and full geometry applicability still need exact owner oracles; no inferred22 total.'],
  A07: ['Physical stream stop/reconnect, source removal/partial taxonomy and full unknown-versus-known-empty UI transitions remain unexecuted. No7/27/0 writes, reconstruction or reset are invoked.'],
  A09: ['Original LPR decisions/policy screen, original Watchlist interval1, Forensics screen, delivery screen and frozen-report/PDF parity remain distinct required assertions.'],
};
function callback(callbackProof, human) {
  assert.equal(callbackProof?.human, human.key);
  assert.equal(callbackProof.realm, human.realm);
  assert.equal(callbackProof.sub, human.sub);
  assert.equal(callbackProof.sessionFromNativeCallback, true);
  assert(callbackProof.exchangePaths.some(row => row.path === '/api/auth/callback/keycloak'));
}
async function run(input) {
  const { authorization, session, human, webUrl, measurement, businessOracle, receipt, callbackProof, cold = false } = input;
  callback(callbackProof, human);
  assert.equal(new URL(webUrl).hostname, '127.0.0.1');
  const helpers = require('./Analytics-A02-ca3e0df5d-session-resume-all-labels-browser-20261005.cjs');
  const { dataset: d } = require('./Analytics-golden-connected-execute-20261005.cjs').admit(authorization);
  const { expect } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const proof = { human: human.key, cold, completed: false, familyAccepted: false, checks: [], http: [], gaps };
  (receipt.parallelAnalyticsTail ??= []).push(proof);
  const get = async route => {
    const response = await session.context.request.get(new URL('web-api/' + route, webUrl).href, { timeout: 8000, maxRedirects: 0 });
    proof.http.push({ route, status: response.status() });
    assert.equal(response.status(), 200, 'native_read:' + route);
    return response.json();
  };
  try {
    // Reuse the original native business tail only after its exact unused named fixture calls complete.
    assert.equal(businessOracle?.lpr?.visits, 2, 'unused_approved_A09_fixture_tail_not_completed');
    assert.equal(businessOracle.forensics.length, 3);
    await helpers.runBusinessTail({ authorization, session, human, webUrl, measurement, businessOracle, receipt });
    if (human.key === 'foreign') { proof.completed = true; return proof; }
    const o = helpers.independentO3(d, measurement.anchor);
    const rows = (await get('analytics/perimeters')).items;
    for (const expected of o.vectors) {
      const actual = rows.find(row => row.id === expected.perimeterId);
      assert(actual); assert.equal(actual.latestCount, expected.value); assert.equal(actual.lastUpdated, expected.observedAt);
    }
    const camerasPayload = await get('cameras/registry');
    const cameras = Array.isArray(camerasPayload) ? camerasPayload : camerasPayload.items ?? camerasPayload.data ?? [];
    for (const camera of d.topology.newCameras) {
      const actual = cameras.find(row => row.id === camera.id);
      assert(actual); assert.equal(actual.agentId, camera.agentId); assert.equal(actual.site ?? actual.siteId, d.scope.siteId);
    }
    assert.equal(new Set(cameras.map(row => row.id)).size, cameras.length);
    const agents = selectors.rows(await get('agents'));
    const sitesPayload = await get('sites');
    const sites = Array.isArray(sitesPayload) ? sitesPayload : sitesPayload.items ?? sitesPayload.data ?? [];
    const site = sites.find(row => row.id === d.scope.siteId); assert(site);
    const page = session.page;
    await page.goto(new URL('en/analytics?from=' + measurement.from + '&to=' + measurement.to, webUrl).href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const picker = page.getByRole('combobox').first();
    await picker.click(); await page.getByRole('option', { name: selectors.siteLabel(site), exact: true }).click();
    const primary = d.topology.newCameras[0];
    await selectors.cameraRow(page,cameras,primary.id).click();
    const pane = page.locator('div.fixed.inset-y-0.z-50');
    await expect(pane).not.toHaveAttribute('inert', '');
    const before = await get('analytics/camera-analytics/' + primary.id);
    for (const expected of o.vectors.filter(row => row.cameraId === primary.id)) {
      const widget = before.livePerimeters.find(row => row.id === expected.perimeterId); assert(widget);
      assert.equal(widget.lastUpdated, expected.observedAt);
      assert.equal(widget.isStale, Date.now() - expected.observedAt > 300000);
      assert.equal(widget.directReading, widget.isStale ? null : expected.value);
      const card = pane.getByTestId('camera-measurement-' + expected.perimeterId);
      await expect(card.locator('time')).toHaveAttribute('datetime', new Date(expected.observedAt).toISOString());
      await expect(card.getByTestId('camera-direct-reading')).toHaveText(widget.isStale ? 'Unavailable' : expected.value + ' people');
    }
    await page.keyboard.press('Escape');
    for (const floor of d.topology.newFloors) {
      await selectors.floorButton(page, agents, floor.id).click();
      const actual = (await get('analytics/perimeters?agentId=' + encodeURIComponent(floor.id))).items;
      assert(actual.every(row => row.agentId === floor.id));
      assert.deepEqual(actual.filter(row => o.vectors.some(v => v.perimeterId === row.id)).map(row => row.id).sort(), o.vectors.filter(v => d.topology.newCameras.find(c => c.id === v.cameraId)?.agentId === floor.id).map(row => row.perimeterId).sort());
    }
    await page.getByRole('button', { name: /^All floors$/i }).click();
    await picker.click(); await page.getByRole('option', { name: /^All sites$/i }).click();
    for (const camera of d.topology.newCameras) await expect(selectors.cameraRow(page,cameras,camera.id)).toHaveCount(1);
    proof.checks.push({ family: 'A03', name: 'genuine camera/floor/site/All-sites metadata and exact admitted source-vector membership', passed: true });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await expect(picker).toContainText(/All sites/i);
    const after = await get('analytics/camera-analytics/' + primary.id);
    await selectors.cameraRow(page,cameras,primary.id).click();
    for (const expected of o.vectors.filter(row => row.cameraId === primary.id)) {
      const a = before.livePerimeters.find(row => row.id === expected.perimeterId), b = after.livePerimeters.find(row => row.id === expected.perimeterId);
      assert.equal(b.lastUpdated, a.lastUpdated); assert.equal(b.lastUpdated, expected.observedAt);
      assert.equal(b.isStale, Date.now() - expected.observedAt > 300000);
      assert.equal(b.directReading, b.isStale ? null : expected.value);
      const card = pane.getByTestId('camera-measurement-' + expected.perimeterId);
      await expect(card.locator('time')).toHaveAttribute('datetime', new Date(expected.observedAt).toISOString());
      await expect(card.getByTestId('camera-direct-reading')).toHaveText(b.isStale ? 'Unavailable' : expected.value + ' people');
    }
    const missingResponse = await session.context.request.get(new URL('web-api/analytics/camera-analytics/' + d.topology.unknownCameraId, webUrl).href, { timeout: 8000, maxRedirects: 0 });
    assert([200, 403, 404].includes(missingResponse.status()));
    if (missingResponse.status() === 200) { const unknown = await missingResponse.json(); assert.deepEqual(unknown.livePerimeters, []); assert.equal(unknown.crossingTotals.status, 'unavailable'); }
    proof.checks.push({ family: 'A07', name: 'retained source time/readings through real reload and unknown camera without fabricated zero', passed: true, missingCameraStatus: missingResponse.status(), reconnectExecuted: false });
    proof.completed = true; return proof;
  } catch (error) { proof.error = { name: error.name, message: String(error.message).slice(0, 300) }; throw error; }
  finally { proof.finishedAt = new Date().toISOString(); }
}
async function runCold(input) {
  const helpers = require('./Analytics-A02-ca3e0df5d-session-resume-all-labels-browser-20261005.cjs'); helpers.validateSessionInput(input);
  const { chromium } = require(path.join(root, 'apps/web/node_modules/@playwright/test'));
  const browser = await chromium.launch({ headless: true });
  const receipt = { kind: 'A03-A07-A09-parallel-tail-independent-cold', completed: false, familyAccepted: false, auth: [] };
  try {
    receipt.independentO3Bson = await helpers.independentColdBson(input.authorization, input.measurement.anchor);
    for (const human of input.humans) {
      const saved = input.coldSessions[human.key];
      const session = await require('../lpr-watchlist/W06-chain-browser.cjs').resumeGenuineSession({ browser, human, ...input.http, keycloakBase: input.keycloakBase, receipt, ...saved });
      try { await helpers.run({ ...input, session, human, webUrl: input.http.webUrl, receipt, cold: true, phase: 'a02' }); await run({ ...input, session, human, webUrl: input.http.webUrl, receipt, callbackProof: saved.callbackProof, cold: true }); }
      finally { await session.context.close(); delete input.coldSessions[human.key]; }
    }
    receipt.completed = true; return receipt;
  } catch (error) { receipt.error = { name: error.name, message: String(error.message).slice(0, 300) }; return receipt; }
  finally { await browser.close(); receipt.cleanupClosed = true; }
}
module.exports = { run, runCold, callback, gaps };
if (require.main === module) {
  if (process.argv.includes('--self-check')) {
    assert.throws(() => callback({}, { key: 'viewer', realm: 'realm', sub: 'sub' }));
    callback({ human: 'viewer', realm: 'realm', sub: 'sub', sessionFromNativeCallback: true, exchangePaths: [{ path: '/api/auth/callback/keycloak' }] }, { key: 'viewer', realm: 'realm', sub: 'sub' });
    console.log(JSON.stringify({ selfCheck: true, effects: 0, authenticationFlows: 0, familyAccepted: false }));
  } else if (process.argv.includes('--cold-private-stdin')) {
    let bytes = 0, chunks = [];
    process.stdin.on('data', chunk => { bytes += chunk.length; if (bytes > 1048576) process.stdin.destroy(); else chunks.push(chunk); });
    process.stdin.on('end', async () => {
      try { const input = JSON.parse(Buffer.concat(chunks).toString()); chunks = []; const receipt = await runCold(input); const file = path.join(__dirname, 'A03-A07-A09-parallel-tail-cold-' + new Date().toISOString().replaceAll(':', '-') + '.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ file: path.basename(file), completed: receipt.completed, familyAccepted: false })); if (!receipt.completed) process.exitCode = 1; }
      catch (error) { console.error(JSON.stringify({ name: error.name, message: String(error.message).slice(0, 300) })); process.exitCode = 1; }
    });
  } else console.log(JSON.stringify({ executeSupported: false, required: 'root-held genuine graph/session or bounded private cold stdin after lease admission', effects: 0 }));
}

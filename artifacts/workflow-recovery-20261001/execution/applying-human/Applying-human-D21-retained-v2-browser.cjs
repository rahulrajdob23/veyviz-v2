'use strict';
const assert = require('node:assert/strict'), path = require('node:path'), c = require('./Applying-human-common.cjs'), r = require('../ai-sync/runtime.cjs'), { expect } = require(path.join(c.root, 'apps/web/node_modules/@playwright/test'));
const saved = require('./Applying-human-D21-retained-v2-context.cjs'), leaf = require('./Applying-human-D21-taxonomy-browser.cjs'), checks = require('../dashboard-alerts/DA06-D21-parallel-assertions.cjs');
async function read(session, fixture, webUrl, onRead = () => {}) {
  const result = {}, base = '/web-api/topology/cameras/' + encodeURIComponent(fixture.camera.id);
  for (const [key, suffix] of [['calibration', '/calibration'], ['readiness', '/calibration-readiness'], ['criteria', '/ai-rule-criteria']]) {
    const response = await session.context.request.get(new URL(base + suffix, webUrl).href, { timeout: 15000, maxRedirects: 0 }), bytes = await response.body(); let body; try { body = JSON.parse(bytes); } catch { body = bytes.toString(); }
    onRead({ key, path: base + suffix, status: response.status(), bytes: bytes.length, rawSHA256: c.sha(bytes), body }); assert.equal(response.status(), 200, key + ' actual retained human read'); result[key] = body;
  }
  assert(result.calibration.data && Array.isArray(result.readiness.data?.items) && Array.isArray(result.criteria.data)); return result;
}
async function run({ session, graph, receipt, guard, save }) {
  const retained = saved.retained(), { fixture, worker } = graph, page = session.page, old = retained.prior.d21, draftName = old.actualSelectionAfter.name, responses = [], pending = [];
  receipt.d21 = { ...structuredClone(old), correctedApply: retained.currentApplication.readiness.body, draftName, productDataFulfilled: false, editorStayedOpen: false, independentColdMatched: false, completedV1DirtyPartialProofJoined: retained.reference, replayedPublishedVersions: [], newCriteriaActivations: 0 };
  receipt.d21Tail = { snapshots: [], responses, firstException: null, actualReadinessPollBudgetMs: 15000, existingV2ApplicationCallbackReplayed: false };
  const route = '/web-api/topology/cameras/' + encodeURIComponent(fixture.camera.id) + '/calibration-readiness'; let resolveApplied, rejectApplied;
  const applied = new Promise((resolve, reject) => { resolveApplied = resolve; rejectApplied = reject; }); const timer = setTimeout(() => rejectApplied(Error('D21 native v2 readiness GET not observed within 15000ms')), 15000); applied.catch(() => {});
  const capture = async phase => { receipt.d21Tail.snapshots.push({ phase, at: new Date().toISOString(), url: page.url(), fullDOMText: await page.locator('body').innerText({ timeout: 2000 }).catch(() => null), reviewText: await page.getByTestId('measurement-readiness-review').innerText({ timeout: 2000 }).catch(() => null), actualSelection: await leaf.selection(page).catch(error => ({ selectionError: error.message })) }); save(); };
  const response = value => {
    if (new URL(value.url()).pathname !== route || value.request().method() !== 'GET') return;
    const row = { at: new Date().toISOString(), url: value.url(), method: 'GET', status: value.status(), headers: Object.fromEntries(Object.entries(value.headers()).filter(([key]) => ['content-type', 'x-request-id'].includes(key.toLowerCase()))) }; responses.push(row); save();
    pending.push((async () => { const bytes = await r.deadline((async () => { await value.finished(); return value.body(); })(), 'D21 readiness response body', 15000); row.bytes = bytes.length; row.rawSHA256 = c.sha(bytes); try { row.body = JSON.parse(bytes); } catch { row.body = bytes.toString(); } save(); await capture('actual-readiness-response-before-assert'); const items = row.body?.data?.items; if (row.status === 200 && Array.isArray(items) && items.some(report => report.calibrationVersion === 2 && report.appliedAt && report.processorGeneration)) resolveApplied(row); })().catch(error => { row.bodyReadError = error.message; save(); rejectApplied(error); }));
  };
  page.on('response', response);
  try {
    receipt.stage = 'D21-retained-v2-native-readiness-GET-and-full-DOM-before-assert'; save();
    await page.goto(new URL('en/admin/tools/drawing?cameraId=' + encodeURIComponent(fixture.camera.id) + '&ruleId=' + encodeURIComponent(old.selectedRuleAfter), graph.http.webUrl).href, { waitUntil: 'domcontentloaded' }); await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible({ timeout: 15000 }); await page.getByLabel('Select drawing rule', { exact: true }).selectOption(fixture.geometryIds[1]);
    const native = await applied; clearTimeout(timer); receipt.d21Tail.exactSuccessfulNativeReadiness = native; await capture('native-v2-observed-before-literal-UI-check');
    await expect(page.getByTestId('measurement-readiness-review')).toContainText('Last application receipt: v2', { timeout: 15000 }); await checks.d21Page(page, { publishedVersion: 2, draftName, ruleNames: [fixture.ruleNames[0], draftName], report: retained.currentApplication.readiness.body, applicationVersion: 2 });
    const selected = await leaf.selection(page); assert.equal(selected.selectedRuleId, old.selectedRuleAfter); assert.equal(selected.name, draftName); receipt.d21Tail.actualRetainedSelection = selected; receipt.d21.browserAppliedVersion = 2; receipt.d21.editorStayedOpen = true; guard.assert();
    receipt.stage = 'D21-retained-stale-v1-native-ACK-and-owner-exact'; save(); const ownersBefore = await require('./Applying-human-D21-owners.cjs').snapshot(graph.connection); assert.deepEqual(ownersBefore, receipt.protectedD21OwnersBefore);
    const association = graph.machine.association, originalApplication = { tenantId: association.tenantId, connectorAgentId: fixture.agent.id, serviceClientId: graph.machine.clientId, associationVersion: association.associationVersion, family: 'topology', revision: 'config_' + retained.firstApplication.appliedRevision, cursor: retained.firstApplication.appliedCursor, status: 'applied' };
    receipt.d21Tail.staleInput = { ...originalApplication, provenance: 'reconstructed exact successful v1 aggregate cursor/revision from retained native worker receipt; no v1 application or owner replay' }; save(); const stale = await worker.send('stale', { originalApplication }), ownersAfter = await require('./Applying-human-D21-owners.cjs').snapshot(graph.connection); receipt.d21.stale = stale; receipt.d21.staleResponseStatus = stale.nativeStatus; receipt.d21.nativeBeforeStaleHash = checks.hash(ownersBefore); receipt.d21.nativeAfterStaleHash = checks.hash(ownersAfter); save(); assert.equal(stale.nativeStatus, 409); assert.deepEqual(ownersAfter, ownersBefore);
    receipt.d21Tail.nativeFinalReads = []; receipt.d21.finalReads = await read(session, fixture, graph.http.webUrl, row => { receipt.d21Tail.nativeFinalReads.push(row); save(); }); receipt.d21.finalWorker = await worker.send('observe'); receipt.d21.finalOwner = ownersAfter; await capture('tail-completed'); return receipt.d21;
  } catch (error) { receipt.d21Tail.firstException = { name: error.name, message: String(error.message), stack: String(error.stack) }; save(); await capture('first-exception-full-DOM'); throw error; }
  finally { clearTimeout(timer); await Promise.all(pending); page.off('response', response); save(); }
}
module.exports = { run, read };

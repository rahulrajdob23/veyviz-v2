'use strict';
// Preparation only: no owner startup, fixture write, session fabrication or authentication flow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const execution = path.resolve(__dirname, '..');
const root = path.resolve(execution, '../../..');
const read = relative => JSON.parse(fs.readFileSync(path.join(execution, relative)));
const decisions = ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved'];
const labels = ['Denied entry', 'Authorized once', 'Authorized by manager', 'False read', 'Escalated', 'Resolved'];
const mediaStates = ['None', 'Processing', 'Available', 'Expired', 'Denied', 'Missing'];
const originals = {
  sixDecisions: 'lpr-watchlist/lp01-final-2026-10-02T19-56-59.148Z-cd1f1896-0d52-432c-ac87-e3b89f9d9d5a-browser.json',
  noAttachments: 'lpr-watchlist/LP08-connected-2026-10-03T10-29-19.004Z-06c67adf-d635-4dd5-a3d2-a5a883098393-post-native-recognition-whole-owner.json',
  recovery: 'lpr-effects/LP06-resume-main-2026-10-04T07-21-05.226Z-5dca3228-3be8-4b02-a05e-3ba6bc67d908.json',
  policy: 'lpr-watchlist/LP07-policy-lifecycle-2026-10-02T23-43-36.493Z-8bbf3c89-983d-4aaa-b465-3eafaf3f5ef3.json',
  report: 'reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json',
};
function genuine(proof, human) {
  assert.equal(proof?.human, human.key); assert.equal(proof.realm, human.realm); assert.equal(proof.sub, human.sub);
  assert.equal(proof.sessionFromNativeCallback, true);
  assert(proof.exchangePaths.some(row => row.path === '/api/auth/callback/keycloak'));
}
function routes(visitId, policyId) {
  assert(visitId && policyId);
  return {
    detail: '/web-api/lpr/visit-sessions/' + encodeURIComponent(visitId),
    decision: '/web-api/lpr/visit-sessions/' + encodeURIComponent(visitId) + '/decision',
    policies: '/web-api/lpr/vehicle-policies',
    policy: '/web-api/lpr/vehicle-policies/' + encodeURIComponent(policyId),
    analytics: '/web-api/analytics/lpr-visit-sessions/' + encodeURIComponent(visitId),
  };
}
async function directDenials({ authorization, runtimeAdmission, callbackProof, human, session, webUrl, accessProof, requests, readOwner }) {
  assert.equal(runtimeAdmission?.c04Released, true, 'C04_runtime_lease_not_released');
  assert.equal(runtimeAdmission.directDenialCallsAdmitted, true, 'direct_route_effect_custody_required');
  const { dataset } = require('../analytics/Analytics-golden-connected-execute-20261005.cjs').admit(authorization);
  genuine(callbackProof, human);
  assert.equal(accessProof?.sub, human.sub); assert(accessProof.nativeIamReceipt && accessProof.nativeRealmReceipt);
  assert(Array.isArray(accessProof.roles) && Array.isArray(accessProof.permissions));
  assert.equal(new URL(webUrl).hostname, '127.0.0.1');
  const endpoints = routes(dataset.a09.lpr.visitIds[0], dataset.scope.prefix + '-policy-0');
  const permittedRoutes = new Set(Object.values(endpoints));
  const before = await readOwner(); const observations = [];
  for (const request of requests) {
    assert(permittedRoutes.has(request.route)); assert(['GET', 'POST', 'PUT', 'DELETE'].includes(request.method));
    assert([401, 403, 404].includes(request.expectedStatus), 'only_denial_requests_are_prepared');
    const response = await session.context.request.fetch(new URL(request.route, webUrl).href, {
      method: request.method, data: request.body, headers: request.headers,
      timeout: 8000, maxRedirects: 0,
    });
    const body = await response.text();
    observations.push({ method: request.method, route: request.route, status: response.status(), bodySha256: createHash('sha256').update(body).digest('hex') });
    // Verify owner state even if the route unexpectedly accepts the request.
    assert.deepEqual(await readOwner(), before, 'denied_direct_route_changed_visit_policy_or_history');
    assert.equal(response.status(), request.expectedStatus);
    if (request.method === 'GET') for (const value of request.forbiddenValues ?? []) assert(!body.includes(value), 'denied_read_leaked_history');
  }
  return { human: human.key, actualRoles: accessProof.roles, actualPermissions: accessProof.permissions, observations, acceptance: false };
}
// Caller opens the exact visit with an existing genuine session. The inspector's Visit fact
// validates identity: the original two A02 rows share one plate, so a plate-only row is unsafe.
async function keyboardCancel({ authorization, runtimeAdmission, callbackProof, human, page, visitId, plateText, expect, readOwner }) {
  assert.equal(runtimeAdmission?.c04Released, true, 'C04_runtime_lease_not_released');
  require('../analytics/Analytics-golden-connected-execute-20261005.cjs').admit(authorization);
  genuine(callbackProof, human);
  const before = await readOwner(visitId);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const [i, decision] of decisions.entries()) {
      const trigger = page.getByRole('button', { name: labels[i], exact: true });
      await trigger.focus(); await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Confirm visit decision', exact: true });
      await expect(dialog).toBeVisible();
      const facts = await dialog.locator('dl > div').evaluateAll(nodes => nodes.map(node => node.querySelector('dd')?.textContent));
      assert.equal(facts.length, 5); assert.equal(facts[0], plateText); assert.equal(facts[1], visitId); assert.equal(facts[2], labels[i]);
      assert(facts[4].includes('does not change vehicle policy or operate a gate'));
      for (let tab = 0; tab < 8; tab++) {
        await page.keyboard.press('Tab');
        assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true, 'confirmation_focus_escaped:' + decision);
      }
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
      await cancel.focus(); await page.keyboard.press('Enter'); await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused(); assert.deepEqual(await readOwner(visitId), before, 'cancel_changed_owner');
    }
  }
  return { visitId, sixDecisions: true, desktopAndPhone: true, keyboardCancelNoWrite: true, acceptance: false };
}
// Verify actual collected owner/media responses; absent recordings alone do not prove owner404.
// Metadata state, expiry, tenant/camera/time and openability must come from native observations.
function mediaProof(cases, tenantId) {
  assert.deepEqual(cases.map(row => row.name).sort(), [...mediaStates].sort());
  for (const row of cases) {
    assert.equal(row.tenantId, tenantId); assert(row.visitId && row.cameraId && row.ownerReceipt && row.browserReceipt);
    if (row.name === 'None') { assert.equal(row.recording, undefined); assert.equal(row.openAttempts, 0); }
    if (row.name === 'Processing') { assert.equal(row.recording.state, 'processing'); assert.equal(row.openAttempts, 0); }
    if (row.name === 'Denied') { assert.equal(row.recording.state, 'restricted'); assert.equal(row.ownerHttpStatus, 403); assert.equal(row.opened, false); }
    if (row.name === 'Missing') { assert.equal(row.recording.state, 'missing'); assert.equal(row.ownerHttpStatus, 404); assert.equal(row.opened, false); }
    if (row.name === 'Available' || row.name === 'Expired') {
      assert(row.recordingRef && row.interval?.from && row.interval?.to);
      const expected = '/web-api/media/recordings/' + encodeURIComponent(row.recordingRef) + '/clip';
      assert.equal(new URL(row.href, 'http://127.0.0.1').pathname, expected);
      assert.equal(row.openedRecordingRef, row.recordingRef); assert.equal(row.openedTenantId, tenantId);
      assert.equal(row.openedCameraId, row.cameraId); assert.deepEqual(row.openedInterval, row.interval);
      assert.equal(row.finalOwnerHttpStatus, 200); assert.equal(row.unrelatedFallbacks, 0);
    }
    if (row.name === 'Expired') {
      assert.equal(row.initialOwnerHttpStatus, 410); assert.equal(row.ownerRefreshes, 1);
      assert(row.expiredBadgeReceipt && row.refreshedMetadataReceipt);
    }
  }
  return { actualStates: 6, acceptance: false };
}
function joinedProof({ tenantId, visitId, decisions: rows, policy, effect, clip, analytics, report }) {
  assert.equal(rows.length, 6); assert.deepEqual(rows.map(row => row.decision).sort(), [...decisions].sort());
  assert.equal(new Set(rows.map(row => row.actionId)).size, 6);
  for (const row of rows) { assert.equal(row.tenantId, tenantId); assert.equal(row.visitId, visitId); assert(row.actorId && row.at); }
  for (const row of [policy, effect, clip, analytics, report]) { assert.equal(row.tenantId, tenantId); assert.equal(row.visitId, visitId); assert(row.nativeReceipt && row.browserReceipt && row.coldReceipt); }
  assert(policy.create && policy.edit && policy.disable && policy.delete && policy.priorHistoryUnchanged);
  const escalated = rows.find(row => row.decision === 'escalated');
  assert.equal(effect.actionId, escalated.actionId); assert(effect.commandId && effect.alertId);
  assert(effect.failureReceipt && effect.restartReceipt); assert.equal(effect.durableAlertCount, 1);
  assert.equal(effect.physicalGateClaim, false); assert.equal(effect.externalMessages, 0);
  assert(clip.recordingRef && clip.ownerOpenReceipt); assert.equal(clip.openedRecordingRef, clip.recordingRef);
  assert.deepEqual(analytics.actionIds.slice().sort(), rows.map(row => row.actionId).sort());
  assert.deepEqual(report.actionIds.slice().sort(), analytics.actionIds.slice().sort());
  assert(report.runId && report.snapshotSha256 && report.pdfReceipt); assert.deepEqual(report.interval, analytics.interval);
  assert.equal(report.scopeId, analytics.scopeId); assert.equal(report.currentPolicyInventory, analytics.currentPolicyInventory);
  assert.deepEqual(report.deliveryStates, effect.deliveryStates);
  return { tenantId, visitId, actionIds: rows.map(row => row.actionId), alertId: effect.alertId, recordingRef: clip.recordingRef, reportRunId: report.runId, acceptance: false };
}
function selfCheck() {
  require('reflect-metadata');
  const dto = require(path.join(root, 'services/api-gateway/dist/dto/lpr.dto.js'));
  const { LprController } = require(path.join(root, 'services/api-gateway/dist/api/lpr/lpr.controller.js'));
  const six = read(originals.sixDecisions);
  assert.equal(six.status, 'passed-lp01-six-actions');
  assert.deepEqual(six.checks.map(row => row.result.exactDecision).sort(), [...decisions].sort());
  for (const row of six.checks) dto.LprVisitDecisionCreateSchema.parse({ decision: row.result.exactDecision });
  assert.equal(dto.LprVisitDecisionCreateSchema.safeParse({ decision: 'open_gate' }).success, false);
  const guards = [
    ['recordVisitDecision', ['admin', 'viewer'], ['lpr.visits.annotate']],
    ['listVehiclePolicies', ['admin', 'viewer'], ['lpr.policies.read']],
    ['createVehiclePolicy', ['admin'], ['lpr.policies.write']],
    ['updateVehiclePolicy', ['admin'], ['lpr.policies.write']],
    ['deleteVehiclePolicy', ['admin'], ['lpr.policies.write']],
  ];
  for (const [method, roles, permissions] of guards) {
    assert.deepEqual(Reflect.getMetadata('roles', LprController.prototype[method]), roles);
    assert.deepEqual(Reflect.getMetadata('permissions', LprController.prototype[method]), permissions);
  }
  const noAttachments = read(originals.noAttachments).lpr_visit_sessions;
  assert.equal(noAttachments.length, 3); assert(noAttachments.every(row => !row.recording && !row.recordingId && row.snapshots.length === 0));
  const report = read(originals.report); assert.equal(report.expected.decisionEvents, 6);
  assert.deepEqual(Object.keys(report.expected.byDecision).filter(key => key !== 'unknown').sort(), [...decisions].sort());
  const recovery = read(originals.recovery); assert.equal(recovery.completed, true); assert(recovery.checks.every(row => row.pass));
  assert.notEqual(recovery.fixture.tenantId, report.tenantId, 'independent_receipts_are_not_a_joined_chain');
  assert.throws(() => genuine({ sessionFromNativeCallback: false }, { key: 'operator' }));
  assert.throws(() => mediaProof([], report.tenantId));
  return { preparationOnly: true, schemaPositiveCases: 6, reflectedGuards: 5, retainedNoAttachmentVisits: 3, retainedRecoveryChecks: recovery.checks.length, joinedChain: false, runtimeRequests: 0, fixtureEffects: 0, authenticationFlows: 0, acceptance: false,
    originals: Object.fromEntries(Object.entries(originals).map(([key, relative]) => [key, { path: relative, sha256: createHash('sha256').update(fs.readFileSync(path.join(execution, relative))).digest('hex') }])) };
}
module.exports = { genuine, routes, directDenials, keyboardCancel, mediaProof, joinedProof, selfCheck, originals };
if (require.main === module) {
  try {
    assert(process.argv.includes('--self-check'), 'only_offline_self_check_supported');
    const proof = selfCheck();
    if (process.argv.includes('--write-offline-receipt')) fs.writeFileSync(path.join(__dirname, 'LP09-LP10-C03-parallel-offline-20261005.json'), JSON.stringify(proof, null, 2) + '\n');
    console.log(JSON.stringify(proof));
  } catch (error) { console.error(JSON.stringify({ name: error.name, message: error.message })); process.exitCode = 1; }
}

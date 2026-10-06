'use strict';
// Actual native guard checks. No Analytics owner, frame intake or retained episode sweep.
const assert = require('node:assert/strict'), c = require('./Applying-human-common.cjs'), owners = require('./Applying-human-graph.cjs');
async function setup({ gatewayPort, cleanup, receipt, guard }) {
  const machine = await require('./Applying-human-machine.cjs').prepare({ cleanup, receipt }); guard.assert();
  const tls = await require('./Applying-human-tls.cjs').start({ machine, gatewayPort, cleanup, receipt });
  return { machine, tls };
}
async function run({ graph, session, receipt, cleanup, guard, save }) {
  assert.equal(typeof session.bearer, 'string', 'actual callback server-side bearer required');
  const { machine, tls } = graph.joined, before = await owners.protectedSnapshot(graph.connection), wholeBefore = await c.whole(graph.connection);
  receipt.p04 = { completed: false, actualRegisteredRoutes: true, analyticsOwnerStarted: false, measurementIntakeCalls: 0, checks: [], retainedOwnersBefore: before, wholeOwnedBefore: wholeBefore };
  const unchanged = async () => { assert.deepEqual(await owners.protectedSnapshot(graph.connection), before, 'retained episode/detection/incident/job owners byte exact'); assert.equal(await c.whole(graph.connection), wholeBefore, 'whole Mongo native owner rows unchanged by P04'); };
  const checked = async (name, route, options, expected) => {
    guard.assert(); const reply = await tls.request(route, options), observation = receipt.tls.requests.at(-1);
    receipt.p04.checks.push({ name, route, status: reply.status, responseSHA: reply.responseSHA, nativeResponse: reply.status >= 400 ? reply.body : undefined, authorizedTlsPeer: observation?.authorizedTlsPeer, retainedOwnersUnchanged: false }); save();
    assert(expected.includes(reply.status), name + ': native guard expected ' + expected.join('/') + ' received ' + reply.status);
    if (options.workerCertificate) assert.equal(observation?.authorizedTlsPeer, true, name + ': actual registered worker TLS peer');
    await unchanged(); receipt.p04.checks.at(-1).retainedOwnersUnchanged = true; save(); return reply;
  };
  const route = '/api/topology/snapshot', positive = await checked('registered-machine-native-snapshot', route, { workerCertificate: true }, [200]);
  assert(Array.isArray(positive.body?.data?.cameras), 'native snapshot data.cameras DTO'); assert(positive.body.data.cameras.some(camera => camera.id === c.selected.registryId), 'native snapshot retained camera membership');
  const lastPositiveAt = Date.now(); receipt.p04.positiveSnapshot = { at: lastPositiveAt, responseSHA: positive.responseSHA, cameras: positive.body.data.cameras.length };
  await checked('machine-cannot-act-as-human', '/api/topology/cameras/' + encodeURIComponent(c.selected.registryId) + '/calibration/publish', { workerCertificate: true, body: {} }, [401, 403]);
  await checked('genuine-human-cannot-act-as-machine', '/api/topology/ai-sync/readiness', { bearer: session.bearer, body: {} }, [401, 403]);
  // Owned copy only. The native update computes association enabled/runtime permissions.
  let attempted = false;
  cleanup.push(async () => { if (!attempted) return; const restored = (await machine.authority.serviceClientUpdate(c.selected.tenantId, machine.clientId, { requestedPurposes: machine.originalPurposes }, 'isolated-local-test-producer')).data; assert.deepEqual(restored.requestedPurposes, machine.originalPurposes); assert.deepEqual(restored.topologySyncAssociation, machine.association); receipt.p04.ownedAssociationRestoredNatively = true; });
  attempted = true;
  const revoked = (await machine.authority.serviceClientUpdate(c.selected.tenantId, machine.clientId, { requestedPurposes: [] }, 'isolated-local-test-producer')).data;
  assert.equal(revoked.topologySyncAssociation.enabled, false); assert(!revoked.effectiveRuntimePermissions.includes('topology.sync.read'));
  receipt.p04.nativeAssociationRemoval = { clientId: machine.clientId, requestedPurposes: revoked.requestedPurposes, topologySyncAssociation: revoked.topologySyncAssociation, effectiveRuntimePermissions: revoked.effectiveRuntimePermissions, ownedIdentityOnly: true }; save(); await unchanged();
  const waitUntil = lastPositiveAt + 31000; receipt.p04.cacheExpiry = { defaultTTLms: 30000, lastPositiveAt, waitUntil, cacheOverride: false }; save();
  while (Date.now() < waitUntil) { guard.assert(); await new Promise(resolve => setTimeout(resolve, Math.min(1000, waitUntil - Date.now()))); }
  receipt.p04.cacheExpiry.observedWaitms = Date.now() - lastPositiveAt;
  await checked('revoked-machine-association-same-native-endpoint', route, { workerCertificate: true }, [401, 403]);
  receipt.p04.retainedOwnersAfter = await owners.protectedSnapshot(graph.connection); receipt.p04.wholeOwnedAfter = await c.whole(graph.connection); receipt.p04.completed = true; save();
}
module.exports = { setup, run };

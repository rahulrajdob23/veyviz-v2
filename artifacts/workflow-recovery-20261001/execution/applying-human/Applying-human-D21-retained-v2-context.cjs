'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), c = require('./Applying-human-common.cjs');
const reference = { path: 'artifacts/workflow-recovery-20261001/execution/applying-human/Applying-human-D21-taxonomy-main-2026-10-06T01-02-11.289Z.json', sha256: '62b399fe001ecb9d8626da5c8075be8c5241c4a8b0626601dfa722bb62be6a58' };
function retained() {
  const bytes = fs.readFileSync(path.join(c.root, reference.path)); assert.equal(c.sha(bytes), reference.sha256); const prior = JSON.parse(bytes);
  assert(prior.allCleanupPassed && prior.resourcesClosed && prior.exclusiveKCReleased); assert.equal(prior.completed, false); assert.equal(prior.error.stage, 'D21-real-corrected-publication-and-apply');
  const applications = prior.d21Worker.messages.filter(row => row.operation === 'apply'); assert.equal(applications.length, 2); for (const row of applications) { assert.equal(row.data.aggregateNativeStatus, 201); assert.equal(row.data.readiness.nativeStatus, 201); }
  assert.equal(applications[0].data.readiness.body.calibrationVersion, 1); assert.equal(applications[1].data.readiness.body.calibrationVersion, 2);
  const fixture = require('./Applying-human-D21-taxonomy-fixture.cjs').plan(prior.d21Fixture.database), stateDirectory = path.join(c.root, prior.d21Worker.freshOwnedStateDirectory), stateFile = path.join(stateDirectory, 'active-config.json'), stateBytes = fs.readFileSync(stateFile), state = JSON.parse(stateBytes);
  const hash = require('../dashboard-alerts/DA06-D21-parallel-assertions.cjs').hash; assert.equal(hash(state.active), applications[1].data.activeSHA); assert.equal(state.appliedCursor, applications[1].data.appliedCursor); assert.equal(state.appliedRevision, applications[1].data.appliedRevision); assert.equal(state.appliedAt, applications[1].data.appliedAt);
  return { reference, prior, fixture, stateDirectory, stateFile, stateSHA256: c.sha(stateBytes), firstApplication: applications[0].data, currentApplication: applications[1].data };
}
async function bindExistingScope({ connection, fixture, receipt }) {
  const saved = retained(); assert.equal(connection.name, saved.fixture.database); assert.equal(fixture.database, saved.fixture.database); assert.equal(await c.whole(connection), saved.prior.ownedWholeAfterCleanup);
  const records = {}; for (const [name, id] of [['sites', fixture.site.id], ['agents', fixture.agent.id], ['cameras', fixture.camera.id]]) { const row = await connection.db.collection(name).findOne({ tenantId: fixture.scope.tenantId, id }); assert(row); records[name] = row; }
  assert.equal(records.agents.siteId, records.sites.id); assert.equal(records.cameras.siteId, records.sites.id); assert.equal(records.cameras.agentId, records.agents.id); assert.equal(records.cameras.cameraId, fixture.camera.cameraId);
  Object.assign(fixture, { site: records.sites, agent: records.agents, camera: records.cameras }); receipt.d21Fixture = { ...saved.prior.d21Fixture, retainedExistingNamespace: true, scopeSeedCalls: 0, draftFrameTaxonomySeedCalls: 0 };
  receipt.retainedBoundaryProof = { ...saved.reference, nativeV1AndDirtyPartialReplayed: false, nativeV2AlreadyApplied: true, workerStateFileSHA256: saved.stateSHA256 };
  receipt.protectedD21OwnersBefore = await require('./Applying-human-D21-owners.cjs').snapshot(connection);
}
module.exports = { retained, bindExistingScope, reference };

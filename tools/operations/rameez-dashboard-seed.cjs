// Cloud-only seed utility. Reuses deployed owners; never invents a human approval or publisher.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');

const TARGET = Object.freeze({ tenantId: 'rameez-supermarket', siteId: 'Supermarket-UK' });
const PUBLISHER = 'rameez-dashboard-demo';
const iso = value => new Date(value).toISOString();
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

function validatePlan(plan) {
  assert.equal(plan.version, 1, 'Unsupported seed plan');
  assert.equal(plan.tenantId, TARGET.tenantId, 'Wrong tenant');
  assert.equal(plan.siteId, TARGET.siteId, 'Wrong site');
  assert.match(plan.seedId, /^dashboard-demo-[a-z0-9-]{1,60}$/);
  assert.equal(iso(plan.from), plan.from, 'Invalid start');
  assert.equal(iso(plan.to), plan.to, 'Invalid end');
  assert.ok(Date.parse(plan.to) > Date.parse(plan.from), 'Empty seed range');
  assert.ok(Date.parse(plan.to) - Date.parse(plan.from) <= 24 * 3600000, 'Maximum range: 24 hours');
  assert.ok(Number.isSafeInteger(plan.points) && plan.points >= 3 && plan.points <= 120, 'Points must be 3..120');
  assert.ok((Date.parse(plan.to) - Date.parse(plan.from)) >= plan.points, 'Interval too short');
  return plan;
}

function selectSetup(snapshot, config) {
  assert.equal(snapshot.authority.tenantId, TARGET.tenantId, 'Owner tenant mismatch');
  assert.equal(snapshot.authority.siteId, TARGET.siteId, 'Owner site mismatch');
  const policy = snapshot.authority.policy;
  const sets = snapshot.authority.boundarySets.filter(row =>
    row.scope?.kind === 'site' && row.scope.id === TARGET.siteId);
  const blockers = [];
  if (!policy) blockers.push('Confirm the site reporting-time policy.');
  if (sets.length !== 1) blockers.push('Publish and apply person-counting exterior entrance/exit lines for this site.');
  const set = sets.length === 1 ? sets[0] : null;
  const approval = set && snapshot.approvals.find(row => row.boundarySetId === set.id);
  if (!approval || !approval.completeExteriorCoverage || !approval.nonOverlapping || !approval.openingBaseline ||
      approval.timePolicyVersion !== policy?.version) {
    blockers.push('A real tenant administrator must approve the current exterior set and opening count in site People counting.');
  }
  if (!config || config.contractVersion !== 2) {
    blockers.push('Enable exact-crossing v2 through the approved staging Helm release; live config is disabled or not v2.');
  }
  const assignments = set ? set.assignments.map(pair => ({ pair,
    source: config?.assignments.find(row => row.tenantId === TARGET.tenantId &&
      row.canonicalCameraId === pair.cameraId && row.boundaryId === pair.boundaryId),
  })) : [];
  if (set && (!assignments.length || assignments.some(row => !row.source || row.source.publisherId !== PUBLISHER))) {
    blockers.push('Configure every approved exterior boundary for the dedicated rameez-dashboard-demo publisher; never reuse a real AI publisher.');
  }
  return { policy, set, approval, assignments, blockers };
}

function observations(plan, setup, sequenceStart = 1) {
  validatePlan(plan);
  assert.equal(setup.blockers.length, 0, setup.blockers.join(' '));
  assert.equal(plan.from, setup.approval.openingBaseline.asOf,
    'Plan must start at the approved opening baseline; gaps must not be fabricated');
  assert.ok(Number.isSafeInteger(sequenceStart) && sequenceStart >= 1);
  const start = Date.parse(plan.from), end = Date.parse(plan.to);
  let balance = setup.approval.openingBaseline.value;
  assert.ok(Number.isSafeInteger(balance) && balance >= 0, 'Invalid opening count');
  const rows = [];
  for (let index = 0; index < plan.points; index++) {
    const from = Math.floor(start + (end - start) * index / plan.points);
    const through = Math.floor(start + (end - start) * (index + 1) / plan.points);
    // A fixed pattern makes retries identical. Other doors report zero synthetic crossings.
    const entries = index % 8 < 4 ? 3 : 0;
    const exits = index % 8 >= 4 ? Math.min(2, balance) : 0;
    balance += entries - exits;
    assert.ok(Number.isSafeInteger(balance) && balance >= 0, 'Synthetic count exceeds safe bounds');
    for (let door = 0; door < setup.assignments.length; door++) {
      const { source, pair } = setup.assignments[door];
      const key = digest([plan.seedId, pair.cameraId, pair.boundaryId, index]).slice(0, 32);
      rows.push({ cameraId: pair.cameraId, boundaryId: pair.boundaryId,
        publisherId: source.publisherId, publisherGeneration: source.publisherGeneration,
        sourceStream: source.sourceStream, itemKey: source.itemKey,
        timestamp: from,
        item: { line_entrance_id: source.itemKey, name: 'SYNTHETIC DASHBOARD DEMO',
          in: door === 0 ? entries : 0, out: door === 0 ? exits : 0,
          sourceEventId: `${plan.seedId}:${key}`, observationSequence: sequenceStart + index,
          progress: { processedFrom: plan.from, completeThrough: iso(through), unknownIntervals: [] } },
      });
    }
  }
  return { rows, expectedFinalValue: balance };
}

async function cloudMain(options) {
  assert.ok(process.env.KUBERNETES_SERVICE_HOST, 'Run only inside the Cloud-selected Analytics pod');
  const { createConnection } = require('mongoose');
  const { resolveServiceMongoAuthority } = require('@veyviz/shared/dist/config/service-mongo');
  const { TopologyOperatorFactConfigurationOwner } = require('./dist/operator-facts/topology-operator-fact-configuration.owner');
  const { loadExactCrossingAdapterConfig, ExactCrossingBridgeAdapter } = require('./dist/operator-first/exact-crossing-bridge-adapter');
  const { buildSiteEstimateHistoryReader } = require('./dist/operator-facts/topology-operator-fact-runtime');
  const owner = new TopologyOperatorFactConfigurationOwner();
  let connection;
  let attempted = 0;
  try {
    const snapshot = await owner.read(TARGET);
    const config = loadExactCrossingAdapterConfig(process.env);
    const setup = selectSetup(snapshot, config);
    const end = Date.now() - 5000;
    const baseline = setup.approval?.openingBaseline;
    if (baseline && (Date.parse(baseline.asOf) >= end || end - Date.parse(baseline.asOf) > 24 * 3600000)) {
      setup.blockers.push('Approve an opening baseline within the last 24 hours before generating this bounded demo.');
    }
    const suggestedPlan = setup.blockers.length ? null : { version: 1, ...TARGET,
      seedId: `dashboard-demo-${baseline.asOf.replace(/[^0-9]/g, '')}`,
      from: baseline.asOf, to: iso(end), points: 60 };
    const summary = { kind: 'rameez-dashboard-seed-v1', mode: options.execute ? 'execute' : 'inspect',
      observedAt: iso(Date.now()), ...TARGET, timezone: setup.policy?.ianaTimezone ?? null,
      businessDayStartsAt: setup.policy?.businessDayStartsAt ?? null,
      exteriorSets: snapshot.authority.boundarySets, approved: Boolean(setup.approval),
      openingBaseline: setup.approval?.openingBaseline ?? null,
      exactCrossingEnabled: Boolean(config), contractVersion: config?.contractVersion ?? null,
      ready: setup.blockers.length === 0, blockers: setup.blockers, writesAttempted: 0,
      synthetic: true, affectsAnalyticsAndReports: true, suggestedPlan };
    if (!options.execute) { console.log(JSON.stringify(summary)); return; }
    assert.equal(setup.blockers.length, 0, setup.blockers.join(' '));
    const plan = validatePlan(options.plan);
    assert.ok(Date.parse(plan.to) <= Date.now() - 1000, 'Seed cannot include future observations');
    assert.ok(Date.parse(plan.to) >= Date.now() - 24 * 3600000, 'Seed is outside dashboard rolling 24-hour range');
    assert.ok(plan.points * setup.assignments.length <= config.limits.maxAggregateEvents,
      'Seed exceeds configured event bound');
    assert.ok(Date.parse(plan.to) - Date.parse(plan.from) <= config.limits.maxRangeMs,
      'Seed exceeds the deployed history range limit');
    const authority = resolveServiceMongoAuthority({ serviceName: 'analytics', envPrefix: 'ANALYTICS',
      defaultDatabase: 'veyviz_prod_analytics', env: process.env,
      readFile: path => fs.readFileSync(path, 'utf8') });
    assert.equal(authority.dbName, config.ownerDatabaseName);
    connection = await createConnection(authority.uri, { dbName: authority.dbName,
      serverSelectionTimeoutMS: 10000, autoIndex: false }).asPromise();
    const scope = { tenantId: TARGET.tenantId, $or: setup.assignments.map(({ pair }) =>
      ({ cameraId: pair.cameraId, boundaryId: pair.boundaryId })) };
    const existing = await connection.db.collection('operator_first_exact_crossings').find(scope,
      { projection: { publisherId: 1, producerGeneration: 1, sourceEventId: 1 }, maxTimeMS: 5000 }).limit(config.limits.maxAggregateEvents + 1).toArray();
    assert.ok(existing.length <= config.limits.maxAggregateEvents, 'Seed history limit reached');
    assert.ok(existing.every(row => row.publisherId === PUBLISHER &&
      row.producerGeneration === setup.assignments[0].source.publisherGeneration && row.sourceEventId.startsWith(plan.seedId + ':')),
      'Dedicated demo publisher already has another seed; preserve it and use an explicitly activated new publisher generation');
    assert.equal(await connection.db.collection('occupancy_corrections').countDocuments(TARGET, { maxTimeMS: 5000 }),
      0, 'Site has occupancy corrections; do not mix this seed with corrected customer history');
    const generated = observations(plan, setup);
    const expectedIds = new Set(generated.rows.map(row => row.item.sourceEventId));
    assert.ok(existing.every(row => expectedIds.has(row.sourceEventId)), 'Existing seed differs from plan');
    const adapter = await ExactCrossingBridgeAdapter.initialize(config, connection);
    // Recheck authoritative configuration immediately before the first possible write.
    assert.equal(digest(await owner.read(TARGET)), digest(snapshot), 'Site setup changed during preflight');
    for (let index = 0; index < generated.rows.length; index++) {
      const row = generated.rows[index];
      attempted++;
      await adapter.acceptFootfallItems([
        'publisher_id', row.publisherId, 'publisher_generation', row.publisherGeneration,
        'source_stream', row.sourceStream, 'source_message_id', `${Date.parse(plan.from)}-${index}`,
      ], { ...TARGET, canonicalCameraId: row.cameraId }, [row.item], row.timestamp);
    }
    const reader = buildSiteEstimateHistoryReader(owner, connection);
    assert.ok(reader, 'Dashboard history reader unavailable');
    const history = await reader.read({ ...TARGET, from: plan.from, to: iso(Date.now()), limit: 500 });
    assert.ok(history.points.some(point => point.value !== null), 'Writes finished but dashboard history is empty');
    assert.equal(history.points.filter(point => point.value !== null).at(-1).value,
      generated.expectedFinalValue, 'Dashboard final value differs from seed');
    console.log(JSON.stringify({ ...summary, seedId: plan.seedId, planSha256: digest(plan),
      writesAttempted: attempted, sampleEvents: generated.rows.length,
      historyPoints: history.points.length, expectedFinalValue: generated.expectedFinalValue,
      chartHistoryVerified: true, from: plan.from, to: plan.to }));
  } catch (error) {
    // Driver/transport errors can contain credential-bearing URLs. Emit only controlled assertions.
    console.error(JSON.stringify({ kind: 'rameez-dashboard-seed-failed', ...TARGET,
      writesAttempted: attempted, error: error.name,
      reason: error.code === 'ERR_ASSERTION' ? error.message : 'Owner/runtime operation failed; inspect Cloud logs without exposing credentials.',
      automaticRetry: false }));
    process.exitCode = 1;
  } finally {
    if (connection) await connection.close();
    await owner.onModuleDestroy();
  }
}

module.exports = { TARGET, PUBLISHER, validatePlan, selectSetup, observations };
if (process.argv[1] === '--cloud') {
  cloudMain(JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8')))
    .catch(() => { console.error('Seed did not complete; check saved Cloud receipt.'); process.exitCode = 1; });
}

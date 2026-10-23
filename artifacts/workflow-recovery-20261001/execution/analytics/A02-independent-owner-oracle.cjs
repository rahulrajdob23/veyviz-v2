'use strict';
// Actual native writes/queries; synthetic business inputs, no human identity or grant.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const root = path.resolve(__dirname, '../../../..'), id = randomUUID();
const receipt = path.join(__dirname, `A02-independent-owner-oracle-${new Date().toISOString().replaceAll(':', '-')}-${id}.json`);
const proof = { family: 'A02', completed: false, familyAccepted: false, tenantId: `workflow-a02-${id}`, dbName: `workflow_a02_${id.replaceAll('-', '')}`, checks: [], pins: [], fixtures: [], limits: ['Direct actual controller/service APIs and native Mongo; no TCP/Gateway/browser/mTLS/inference acceptance.', 'Legacy stream accumulation uses the actual consumer/flush without Redis transport. Realtime leaf records emissions only; threshold effects disabled, no sends.', 'Saved-window exact site occupancy/crossings and full UI freshness still require operator-facts/UI owners.'] };
const sha = b => createHash('sha256').update(b).digest('hex');
let connection, cold, runtime, maximumRssMiB = 0, stage = 'native_loading', stopping = false;
const deadline = (work, name, ms = 5000) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(Error(`deadline:${name}`)), ms); Promise.resolve(work).then(resolve, reject).finally(() => clearTimeout(t)); });
const load = file => { const source = path.join(root, 'services/analytics/src', file + '.ts'), dist = path.join(root, 'services/analytics/dist', file + '.js'); assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `stale:${file}`); proof.pins.push({ source: path.relative(root, source), dist: path.relative(root, dist), sourceSha: sha(fs.readFileSync(source)), distSha: sha(fs.readFileSync(dist)) }); return require(dist); };
const check = (name, run, evidence = {}) => { run(); proof.checks.push({ name, passed: true, ...evidence }); };
const fail = e => { proof.error = { name: e.name, message: String(e.message).replace(/mongodb:\/\/\S+/g, '[mongo]').slice(0, 400) }; process.exitCode = 1; };
async function finish() { if (stopping) return; stopping = true; clearInterval(monitor); clearTimeout(watchdog); for (const client of [runtime?.alertsClient, runtime?.topologyClient, runtime?.lprClient]) client?.close(); for (const c of [cold, connection]) if (c) await deadline(c.close(), 'close').catch(e => { (proof.cleanupErrors ||= []).push(e.message); process.exitCode = 1; }); proof.stage = stage; proof.cleanupClosed = !(proof.cleanupErrors?.length); proof.maximumRssMiB = maximumRssMiB; proof.capturedAt = new Date().toISOString(); fs.writeFileSync(receipt, JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ receipt: path.basename(receipt), completed: proof.completed, checks: proof.checks.length, maximumRssMiB, error: proof.error })); }
const monitor = setInterval(() => { maximumRssMiB = Math.max(maximumRssMiB, Math.ceil(process.memoryUsage().rss / 1048576)); if (maximumRssMiB > 192) { fail(Error('rss_above_192MiB')); finish().finally(() => process.exit(1)); } }, 100);
const watchdog = setTimeout(() => { fail(Error('work_deadline_55seconds')); finish().finally(() => process.exit(1)); }, 55000);
async function main() {
  try {
    process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TOKEN ||= randomUUID();
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.ANALYTICS_EXACT_CROSSING_ENABLED = 'false';
    connection = await deadline(mongoose.createConnection(process.env.A02_MONGO_URI || 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: proof.dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 3000 }).asPromise(), 'mongo');
    const model = (file, name) => connection.model(name + 'Entity', load('models/' + file)[name + 'Schema']);
    const m = {};
    for (const [key, file, name] of [['perimeters','perimeter.model','Perimeter'], ['events','perimeter-event.model','PerimeterEvent'], ['cameras','camera.model','Camera'], ['agents','agent.model','Agent'], ['zones','zone.model','Zone'], ['lnpr','lnpr-event.model','LnprEvent'], ['visits','lpr-visit-session.model','LprVisitSession'], ['policies','lpr-vehicle-policy.model','LprVehiclePolicy'], ['purposes','lpr-purpose.model','LprPurpose'], ['alerts','alert.model','Alert']]) m[key] = model(file, name);
    for (const key of ['perimeters', 'events']) await m[key].createCollection();
    const tenantId = proof.tenantId, agentId = 'a02-floor', siteId = 'a02-site', registryId = 'a02-registry', cameraId = 'a02-video';
    await m.agents.create({ id: agentId, tenantId, siteId, name: 'Synthetic A02 floor', lastSeen: Date.now() });
    await m.cameras.create({ id: registryId, cameraId, tenantId, agentId, siteId, name: 'Synthetic A02 camera', rtspUrl: 'rtsp://invalid.local/never-opened', permitted: true });
    const { AnalyticsService } = load('services/analytics.service');
    const broadcasts = [];
    runtime = new AnalyticsService(m.perimeters, m.events, m.cameras, m.agents, m.zones, m.lnpr, m.visits, m.policies, { broadcast: (body, tenant) => broadcasts.push({ kind: body.kind, tenant }) }, undefined, m.alerts, connection);
    const { AnalyticsQueriesService } = load('services/analytics-queries.service'), { AnalyticsDomainService } = load('domains/analytics/analytics.service'), { AnalyticsCoreController } = load('domains/analytics-core/analytics-core.controller');
    const queries = new AnalyticsQueriesService(m.perimeters, m.events, m.alerts, m.agents, m.cameras, m.lnpr, m.visits, m.policies, m.purposes, runtime);
    const controller = new AnalyticsCoreController(new AnalyticsDomainService(queries, runtime));
    const scope = { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, allowedCameraIds: [registryId, cameraId] };
    const at = Date.now() - 1000;
    const vectors = [
      { kind: 'count_data', intent: 'count_zone', occupancy: 17, subjectCount: 17, expected: 17 },
      { kind: 'queue_data', intent: 'queue_zone', queueDepth: 8, occupancy: 23, subjectCount: 23, expected: 8 },
      { kind: 'dwell_data', intent: 'dwell_zone', dwellSeconds: 90, subjectCount: 3, expected: 3 },
      { kind: 'restricted_presence_data', intent: 'restricted_zone', occupancy: 4, subjectCount: 4, dwellSeconds: 15, expected: 4 },
    ];
    stage = 'measurement_owner_writes';
    for (const [n, v] of vectors.entries()) {
      const { expected, ...metrics } = v, geometryId = `a02-geometry-${n}`;
      const body = { ...metrics, tenantId, siteId, agentId, registryId, cameraId, objectClass: 'person', calibrationVersion: 1, topologyCursor: 'A02-1', geometryId, ruleId: `a02-rule-${n}`, criteriaRevisionId: 'A02-criteria', criteriaHash: 'sha256:' + 'a'.repeat(64), eventId: `a02-event-${n}`, occurredAt: new Date(at).toISOString(), sourceStreamName: 'a02-synthetic-business', sourceMessageId: String(n) };
      const result = await deadline(controller.analyticsIngestAiRuleMeasurement({ ...scope, body, criteria: { enabled: false } }), 'measurement');
      proof.fixtures.push({ body, expected, ownerResult: result });
      const rows = await controller.analyticsPerimeters({ ...scope, query: {} });
      const row = rows.items.find(p => p.id === `ai:${registryId}:${geometryId}:1:person:${v.intent}`);
      check(`native ${v.intent} independent count and source time`, () => { assert(row); assert.equal(row.latestCount, expected); assert.equal(row.lastUpdated, at); assert.equal(row.aiRuleIntent, v.intent); if (v.intent === 'dwell_zone') assert.equal(row.dwellSeconds, 90); if (v.intent === 'restricted_zone') assert.equal(row.dwellSeconds, 15); }, { metric: v.intent, expected, observedAt: at, unit: 'people', ...(v.dwellSeconds === undefined ? {} : { dwellSeconds: v.dwellSeconds, dwellUnit: 'seconds' }) });
    }
    // Queue and crowd share an observation: occupancy23 differs deliberately from queue depth8.
    const queue = proof.fixtures[1].body;
    await assert.rejects(controller.analyticsIngestAiRuleMeasurement({ ...scope, body: { ...queue, ruleId: 'a02-crowd-rule' }, criteria: { enabled: false, contributesToOccupancy: true } }), /conflicts/);
    const all = await controller.analyticsPerimeters({ ...scope, query: {} });
    const crowd = all.items.find(p => p.aiRuleIntent === 'queue_zone');
    // Same event/perimeter identity is an immutable observation; occupancy aggregation cannot relabel it.
    check('shared queue/crowd observation retains measured8/23 and rejects conflicting reinterpretation', () => { assert.equal(crowd.latestCount, 8); assert.equal(crowd.queueDepth, 8); assert.equal(crowd.occupancy, 23); }, { queueDepth: 8, measuredOccupancy: 23, source: 'same immutable input, not physical density' });
    stage = 'legacy_native_stream_writes';
    await runtime.refreshRegistry(true);
    const lines = [{ line_entrance_id: 1, name: 'a02_hot', in: 12, out: 3, is_passage: true }, { line_entrance_id: 2, name: 'a02_cold', in: 2, out: 1, is_passage: true }];
    await runtime.accumulate(['meta', JSON.stringify({ tenant_id: tenantId, agent_id: agentId, camera_id: cameraId, kind: 'footfall_data', ts: at, data: lines })], 'footfall');
    await runtime.flush();
    const directory = await controller.analyticsDirectory(scope), hotCold = await controller.analyticsHotColdZones(scope);
    check('independent crossings and hot/cold oracle uses event deltas, not occupancy', () => { assert.deepEqual(directory.passages.map(p => [p.name, p.entries, p.exits]).sort(), [['A02 Cold',2,1],['A02 Hot',12,3]]); assert.equal(hotCold.hot.name, 'A02 Hot'); assert.equal(hotCold.hot.traffic, '12'); assert.equal(hotCold.cold.name, 'A02 Cold'); assert.equal(hotCold.cold.traffic, '2'); }, { crossingInputs: lines, unit: 'crossings' });
    const trends = await controller.analyticsTrends({ ...scope, range: 'day', perimeterId: `${registryId}_f1` });
    check('trend crossing sum independently matches hot input12/3', () => { assert.equal(trends.data.reduce((s, r) => s + (r.entries ?? 0), 0), 12); assert.equal(trends.data.reduce((s, r) => s + (r.exits ?? 0), 0), 3); assert.equal(trends.quality.status, 'legacy_sampled'); });
    const kpis = await controller.analyticsKpis(scope), rankings = await controller.analyticsLeaderboards(scope), camera = await controller.analyticsCameraAnalytics({ ...scope, cameraId: registryId });
    check('no invented complete occupancy/dwell/crossing total or physical density', () => { assert.equal(kpis.totalVisitors, null); assert.equal(kpis.currentOccupancy, null); assert.equal(kpis.avgDwellMinutes, null); assert.equal(kpis.crossingTotals.status, 'unavailable'); assert(rankings.directAreaReadings.every(p => p.unit === 'people')); assert(!JSON.stringify({ kpis, rankings, hotCold }).includes('people/m')); });
    check('camera widgets preserve independently measured fresh count/time', () => { const p = camera.livePerimeters.find(p => p.id === `ai:${registryId}:a02-geometry-0:1:person:count_zone`); assert.equal(p.directReading, 17); assert.equal(p.lastUpdated, at); assert.equal(p.isStale, false); });
    stage = 'independent_cold_owner_read';
    cold = await mongoose.createConnection(process.env.A02_MONGO_URI || 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: proof.dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 3000 }).asPromise();
    const coldEvents = await cold.db.collection('perimeter_events').find({ tenantId }).toArray();
    check('independent actual cold BSON and original expected measurement/crossing events', () => { assert.equal(coldEvents.length, 6); assert(coldEvents.every(e => e.tsDate instanceof Date && e.ts === at)); assert.deepEqual(coldEvents.filter(e => e.type === 'perimeter').map(e => e.count).sort((a,b) => a-b), [3,4,8,17]); assert.deepEqual(coldEvents.filter(e => e.type === 'footfall').map(e => [e.countIn,e.countOut]).sort((a,b) => a[0]-b[0]), [[2,1],[12,3]]); }, { count: coldEvents.length, coldConnection: 'separate native Mongo connection' });
    for (const pin of proof.pins) { assert.equal(sha(fs.readFileSync(path.join(root,pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root,pin.dist))), pin.distSha); }
    proof.broadcasts = broadcasts; proof.completed = true;
  } catch (e) { fail(e); } finally { await finish(); }
}
main();

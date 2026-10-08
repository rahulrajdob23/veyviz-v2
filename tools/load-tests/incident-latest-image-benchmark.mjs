// Local Mongo enrichment benchmark, not connected product acceptance.
// Run only under the acceptance host lease; fixtures and complete explains are retained.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const uri = process.env.INCIDENT_BENCH_MONGO_URI;
assert(uri, 'INCIDENT_BENCH_MONGO_URI must identify the admitted local Mongo fixture host');
assert(
  /^mongodb:\/\/(?:[^@/]+@)?(?:127\.0\.0\.1|localhost):\d+(?:[/?]|$)/.test(uri),
  'Only an explicit loopback Mongo host is allowed',
);
const output = resolve(
  process.env.INCIDENT_BENCH_OUTPUT || resolve(root, 'artifacts/incident-enrichment', randomUUID()),
);
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'services/alerts/package.json'));
require('ts-node').register({
  project: process.env.TS_NODE_PROJECT || resolve(root, 'services/alerts/tsconfig.json'),
  transpileOnly: false,
  files: true,
});
require('reflect-metadata');
const mongoose = require('mongoose');
const { AppService } = require(resolve(root, 'services/alerts/src/app.service.ts'));
const { AlertSchema } = require(resolve(root, 'services/alerts/src/models/alert.model.ts'));
const { AlertIncidentSchema } = require(
  resolve(root, 'services/alerts/src/models/alert-incident.model.ts'),
);
const indexName = 'alerts_incident_latest_v1';
const dbName = `incident_enrichment_${randomUUID().replaceAll('-', '')}`;
const connection = await mongoose
  .createConnection(uri, { dbName, autoIndex: false, serverSelectionTimeoutMS: 5000 })
  .asPromise();
const alerts = connection.model('BenchmarkAlert', AlertSchema);
const incidents = connection.model('BenchmarkIncident', AlertIncidentSchema);
const service = Object.assign(Object.create(AppService.prototype), {
  alertModel: alerts,
  incidentModel: incidents,
});
const tenantId = 'benchmark-tenant';
const now = Date.now();
const pageIds = Array.from({ length: 110 }, (_, i) => `incident-${String(i).padStart(3, '0')}`);
const objectId = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const selected = new Map();
const fixtureIncidents = [];
let eventCount = 0;
let pending = [];
const receipt = {
  kind: 'local-mongo-incident-enrichment',
  dbName,
  indexName,
  completed: false,
  source: Object.fromEntries(
    [
      'services/alerts/src/app.service.ts',
      'services/alerts/src/app.service.alert-list.spec.ts',
      'services/alerts/src/models/alert.model.ts',
      'services/alerts/src/models/alert-incident.model.ts',
      'tools/load-tests/scenarios/app-veyviz-auth.js',
      'tools/load-tests/incident-latest-image-benchmark.mjs',
    ].map((file) => [
      file,
      createHash('sha256')
        .update(readFileSync(resolve(root, file)))
        .digest('hex'),
    ]),
  ),
  limitations: [
    'Local fixture and actual source/model calls only; no Gateway/BFF/real-session, staging or load-profile acceptance.',
    'No image bytes or signing/storage availability are checked; only existing image pointer selection and safe media path.',
  ],
  checks: [],
};
const save = (name, value) =>
  writeFileSync(resolve(output, `${name}.json`), JSON.stringify(value, null, 2));
const flush = async () => {
  if (pending.length) await alerts.collection.insertMany(pending);
  pending = [];
};
const pipeline = (ids, candidate) => [
  { $match: { tenantId, incidentId: { $in: ids } } },
  { $sort: candidate ? { incidentId: 1, ts: -1, _id: -1 } : { ts: -1, _id: -1 } },
  { $group: { _id: '$incidentId', alert: { $first: '$$ROOT' } } },
];
const canonicalRows = (rows) => rows.sort((a, b) => a._id.localeCompare(b._id));
const summarizePlan = (explain) => {
  const cursor = explain.stages?.find((stage) => stage.$cursor)?.$cursor || explain;
  const stages = [];
  const indexes = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.stage) stages.push(node.stage);
    if (node.indexName) indexes.push(node.indexName);
    for (const child of Object.values(node)) visit(child);
  };
  visit(cursor.queryPlanner?.winningPlan);
  return {
    stages,
    indexes,
    aggregateStages: explain.stages?.map((stage) => Object.keys(stage)[0]) || [],
    nReturned: cursor.executionStats?.nReturned,
    totalKeysExamined: cursor.executionStats?.totalKeysExamined,
    totalDocsExamined: cursor.executionStats?.totalDocsExamined,
    executionTimeMillis: cursor.executionStats?.executionTimeMillis,
  };
};
const timed = async (candidate) => {
  const timings = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    await alerts.aggregate(pipeline(pageIds.slice(0, 50), candidate)).exec();
    timings.push(performance.now() - start);
  }
  const sorted = [...timings].sort((a, b) => a - b);
  return { timingsMs: timings, p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
};
const snapshotIncidents = () => incidents.find({}).sort({ _id: 1 }).lean().exec();
try {
  // Recreate existing indexes first; do not give the baseline the candidate index.
  for (const [key, options] of AlertSchema.indexes()) {
    if (options.name !== indexName) await alerts.collection.createIndex(key, options);
  }
  for (const [key, options] of AlertIncidentSchema.indexes())
    await incidents.collection.createIndex(key, options);
  for (let i = 0; i < pageIds.length; i++) {
    const incidentId = pageIds[i];
    const detections = i < 50 ? 920 : 5;
    const lastSeenAt = now - Math.floor(i / 2) * 1000;
    const base = (i + 1) * 10000;
    // The two newest detections share a timestamp but arrive in reverse _id order.
    // An arrival-order latestEventId must not replace the ts/_id oracle.
    for (let j = detections - 1; j >= 0; j--) {
      const event = {
        _id: objectId(base + j),
        id: `event-${i}-${j}`,
        dedupeKey: `event-${i}-${j}`,
        tenantId,
        incidentId,
        cameraId: 'camera-allowed',
        siteId: 'site-allowed',
        type: 'benchmark',
        severity: 'high',
        status: 'new',
        ts: j >= detections - 2 ? lastSeenAt : lastSeenAt - (detections - j) * 10,
        payload: { sequence: j, fixturePadding: 'x'.repeat(512) },
        ...(j === 0
          ? {
              snapshotBucket:
                process.env.GCS_ALERTS_BUCKET ||
                process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS?.split(',')[0]?.trim() ||
                'fixture',
              snapshotObjectKey: `tenants/${tenantId}/${incidentId}.jpg`,
            }
          : {}),
      };
      if (i % 2 === 0 && j === 0) event.id = event._id.toString();
      // The existing sparse tenant/id unique index permits one missing id per tenant.
      if (i === 0 && j === detections - 1) delete event.id;
      if (j === detections - 1)
        selected.set(incidentId, { id: event.id || event._id.toString(), sequence: j });
      pending.push(event);
      eventCount++;
      if (pending.length === 1000) await flush();
    }
    fixtureIncidents.push({
      _id: objectId(2000000 - i),
      id: incidentId,
      tenantId,
      activeMatchKey: incidentId,
      cameraId: 'camera-allowed',
      siteId: 'site-allowed',
      status: 'active',
      severity: 'high',
      severityRank: 2,
      type: 'benchmark',
      ruleId: 'fixture-rule',
      firstSeenAt: lastSeenAt - 10000,
      lastSeenAt,
      detectionCount: detections,
      latestEventId: `event-${i}-${detections - 2}`,
      latestEventAt: lastSeenAt,
      latestImageEventId: i % 2 === 0 ? objectId(base).toString() : `event-${i}-0`,
      latestImageAt: lastSeenAt - detections * 10,
      sourceEventIds: [],
      alertTags: [],
    });
  }
  await flush();
  assert(eventCount >= 46000);
  // Same incident IDs in another tenant must never win enrichment.
  await alerts.collection.insertMany(
    pageIds.slice(0, 50).map((incidentId, i) => ({
      _id: objectId(3000000 + i),
      id: `foreign-${i}`,
      dedupeKey: `foreign-${i}`,
      tenantId: 'foreign-tenant',
      incidentId,
      cameraId: 'camera-foreign',
      ts: now + 100000,
      type: 'benchmark',
      severity: 'high',
      payload: { foreign: true },
    })),
  );
  await incidents.collection.insertMany([
    ...fixtureIncidents,
    ...['foreign-tenant', 'other-site', 'other-camera'].map((scope, i) => ({
      ...fixtureIncidents[0],
      _id: objectId(4000000 + i),
      id: `excluded-${i}`,
      activeMatchKey: `excluded-${i}`,
      tenantId: scope === 'foreign-tenant' ? scope : tenantId,
      siteId: scope === 'other-site' ? scope : 'site-allowed',
      cameraId: scope === 'other-camera' ? scope : 'camera-allowed',
      lastSeenAt: now + 100000,
    })),
  ]);
  const before = await snapshotIncidents();
  save('fixture-manifest', {
    dbName,
    scopedDetectionCount: eventCount,
    alertCount: await alerts.countDocuments(),
    incidentCount: before.length,
    pageIds,
    indexes: await alerts.collection.indexes(),
  });
  const ids = pageIds.slice(0, 50);
  const baselineExplain = await alerts.aggregate(pipeline(ids, false)).explain('executionStats');
  save('baseline-before-index-executionStats', baselineExplain);
  receipt.baselinePlan = summarizePlan(baselineExplain);
  const baselineRows = canonicalRows(await alerts.aggregate(pipeline(ids, false)).exec());
  save('baseline-rows', baselineRows);
  receipt.baseline = await timed(false);
  const index = AlertSchema.indexes().find(([, options]) => options.name === indexName);
  assert(index, 'Candidate schema index must exist');
  await alerts.collection.createIndex(index[0], index[1]);
  // Unhinted explains prove the actual planner choice; both complete plans remain on disk.
  save(
    'baseline-with-index-executionStats',
    await alerts.aggregate(pipeline(ids, false)).explain('executionStats'),
  );
  const candidateExplain = await alerts.aggregate(pipeline(ids, true)).explain('executionStats');
  save('candidate-executionStats', candidateExplain);
  receipt.candidatePlan = summarizePlan(candidateExplain);
  assert(
    receipt.candidatePlan.indexes.includes(indexName),
    'Unhinted candidate winning plan must use the candidate index',
  );
  assert(
    !receipt.candidatePlan.stages.includes('SORT') &&
      !receipt.candidatePlan.aggregateStages.includes('$sort'),
    'Unhinted candidate must avoid a blocking sort',
  );
  const candidateRows = canonicalRows(await alerts.aggregate(pipeline(ids, true)).exec());
  save('candidate-rows', candidateRows);
  assert.deepEqual(candidateRows, baselineRows);
  receipt.checks.push(
    'Complete selected alert documents match original sort/group for 50 incidents with 46,000 scoped detections, timestamp ties and foreign-tenant collisions',
  );
  receipt.candidate = await timed(true);
  assert(
    receipt.candidatePlan.totalDocsExamined <= receipt.baselinePlan.totalDocsExamined / 10,
    'Candidate must examine at least 90% fewer documents on the actual fixture',
  );
  assert(
    receipt.candidate.p95Ms < receipt.baseline.p95Ms,
    'Candidate observed p95 must improve on baseline',
  );
  receipt.checks.push(
    'Actual unhinted candidate uses the named index without blocking sort, examines at least 90% fewer documents and improves measured p95',
  );
  for (const page of [1, 2, 3, 4]) {
    const result = await service.list(
      { view: 'incidents', page, limit: 50, siteId: 'site-allowed', cameraIds: ['camera-allowed'] },
      tenantId,
    );
    assert.deepEqual(result.meta, { page, limit: 50, total: 110 });
    const expectedIds = pageIds.slice((page - 1) * 50, page * 50);
    assert.deepEqual(
      result.data.map((row) => row.incidentId),
      expectedIds,
    );
    for (const row of result.data) {
      const expected = selected.get(row.incidentId);
      const incident = fixtureIncidents.find((entry) => entry.id === row.incidentId);
      assert.equal(row.id, expected.id);
      assert.equal(row.payload.sequence, expected.sequence);
      assert.notEqual(row.id, incident.latestEventId);
      assert.equal(row.latestImage.sourceEventId, incident.latestImageEventId);
      assert.equal(row.latestImage.capturedAt, incident.latestImageAt);
      assert.equal(row.snapshotUrl, `/web-api/media/alerts/${incident.latestImageEventId}/preview`);
    }
    save(`service-page-${page}`, result);
  }
  for (const query of [
    { cameraIds: [] },
    { cameraIds: ['absent'] },
    { siteId: 'absent', cameraIds: ['camera-allowed'] },
  ]) {
    assert.deepEqual(await service.listIncidents({ page: 1, limit: 50, ...query }, tenantId), {
      data: [],
      meta: { page: 1, limit: 50, total: 0 },
    });
  }
  receipt.checks.push(
    'Actual service/model tenant/site/camera scopes, empty scope, count, four pages, incident tie order, ObjectId fallback and separate latest-image pointers',
  );
  const cold = await mongoose
    .createConnection(uri, { dbName, autoIndex: false, serverSelectionTimeoutMS: 5000 })
    .asPromise();
  try {
    const after = await cold.db.collection('alert_incidents').find({}).sort({ _id: 1 }).toArray();
    assert.deepEqual(after, before);
    save('cold-unchanged-incidents', after);
  } finally {
    await cold.close();
  }
  receipt.checks.push(
    'Independent cold Mongo reader confirms every incident row unchanged after all service reads',
  );
  // A hinted explain can diagnose eligibility but must not replace the unhinted evidence.
  save(
    'candidate-hinted-executionStats',
    await alerts.aggregate(pipeline(ids, true)).hint(indexName).explain('executionStats'),
  );
  receipt.completed = true;
} catch (error) {
  receipt.error = {
    name: error.name,
    message: String(error.message).replaceAll(uri, '[mongo-uri]'),
  };
  process.exitCode = 1;
} finally {
  save('receipt', receipt);
  await connection.close();
  console.log(
    JSON.stringify({
      completed: receipt.completed,
      dbName,
      output,
      checks: receipt.checks,
      baseline: receipt.baseline,
      candidate: receipt.candidate,
    }),
  );
}

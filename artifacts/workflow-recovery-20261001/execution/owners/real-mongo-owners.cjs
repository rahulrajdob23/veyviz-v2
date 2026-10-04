const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.NODE_ENV = 'test';
process.env.INTERNAL_SERVICE_TOKEN = 'workflow-recovery-owner-local-test-only';
process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', experimentalDecorators: true, emitDecoratorMetadata: true } });
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { of, firstValueFrom, timeout } = require('rxjs');
const root = process.cwd();
const source = (file) => require(path.join(root, file.startsWith('services/') ? file.replace('/src/', '/dist/').replace(/\.ts$/, '.js') : file));
const { LprReadService } = source('services/lpr/src/domains/lpr-read.service.ts');
const { LprReadController } = source('services/lpr/src/domains/lpr-read.controller.ts');
const { LprAuthorityService } = source('services/lpr/src/domains/lpr-authority.service.ts');
const { WatchlistStore } = source('services/watchlist/src/services/watchlist.store.ts');
const { WatchlistService } = source('services/watchlist/src/services/watchlist.service.ts');
const { WatchlistDomainService } = source('services/watchlist/src/domains/watchlist/watchlist.service.ts');
const { WatchlistDomainController } = source('services/watchlist/src/domains/watchlist/watchlist.controller.ts');
const { RecordingsService } = source('services/recordings/src/services/recordings.service.ts');
const { RecordingsDomainService } = source('services/recordings/src/domains/recordings/recordings.service.ts');
const { RecordingsDomainController } = source('services/recordings/src/domains/recordings/recordings.controller.ts');
const { CamerasService } = source('services/topology/src/services/cameras.service.ts');
const { SitesService } = source('services/topology/src/services/sites.service.ts');
const { TopologyDomainService } = source('services/topology/src/domains/topology/topology.service.ts');
const { TopologyDomainController } = source('services/topology/src/domains/topology/topology.controller.ts');
const { reportOwnerSummaryRequestSchema, recordingsReportSummarySchema, watchlistReportSummarySchema } = source('libs/contracts/dist/report-owner-summary.js');

async function main() {
  const dbName = `workflow_owner_r2_${randomUUID().replaceAll('-', '')}`;
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const model = (name) => connection.model(name, new mongoose.Schema({ id: String }, { strict: false, versionKey: false, id: false }), name);
  const cameras = model('cameras'), sites = model('sites'), visits = model('lpr_visit_sessions'), policies = model('lpr_vehicle_policies');
  const purposes = model('lpr_purposes'), events = model('lnpr_events'), profiles = model('watchlist_people'), matches = model('watchlist_matches'), recordings = model('recordings');
  let app, topology;
  const checks = [];
  try {
    await sites.insertMany([{ id: 'site-a', tenantId: 'tenant-a', name: 'Synthetic A' }, { id: 'site-b', tenantId: 'tenant-a', name: 'Synthetic B' }, { id: 'site-empty', tenantId: 'tenant-a' }, { id: 'site-a', tenantId: 'tenant-b' }]);
    await cameras.insertMany([{ id: 'resource-a', cameraId: 'local-a', siteId: 'site-a', tenantId: 'tenant-a', name: 'Tie' },
      { id: 'resource-b', cameraId: 'local-b', siteId: 'site-a', tenantId: 'tenant-a', name: 'Tie' },
      { id: 'resource-other-site', cameraId: 'local-other-site', siteId: 'site-b', tenantId: 'tenant-a' },
      { id: 'foreign-camera', cameraId: 'local-foreign', siteId: 'site-a', tenantId: 'tenant-b' }]);
    const topologyDomain = new TopologyDomainService(undefined, new CamerasService(cameras), new SitesService(sites));
    class LocalTopologyModule {}
    Module({ controllers: [TopologyDomainController], providers: [{ provide: TopologyDomainService, useValue: topologyDomain }] })(LocalTopologyModule);
    const port = 52_000 + Math.floor(Math.random() * 8_000);
    app = await NestFactory.createMicroservice(LocalTopologyModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false });
    await app.listen();
    topology = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const rpc = async (cmd, payload) => firstValueFrom(topology.send({ cmd }, { ...payload, internalToken: process.env.INTERNAL_SERVICE_TOKEN }).pipe(timeout(3000)));
    const listed = await rpc('cameras.list', { tenantId: 'tenant-a', query: { siteId: 'site-a', page: 1, limit: 200 } });
    assert.deepEqual(listed.data.map((row) => row.id), ['resource-a', 'resource-b']);
    checks.push('Connected actual Topology Nest TCP cameras.list + real Mongo tenant/site filter and duplicate-name tie-breaker');
    const substitutedEffects = { send: () => of({ ok: true }) };
    const read = new LprReadController(new LprReadService(events, visits, policies, purposes, {}, substitutedEffects, substitutedEffects, topology));
    const authority = new LprAuthorityService(visits, policies, purposes, substitutedEffects);
    const watchlist = new WatchlistDomainController(new WatchlistDomainService(new WatchlistService(new WatchlistStore(profiles, matches), {}), {}, {}, topology));
    let storageProbes = 0;
    const storage = { inspectObjectAvailability: async (_bucket, key) => { storageProbes++; return key.endsWith('/first') || key.endsWith('/third') ? 'available' : 'unknown'; } };
    const recording = new RecordingsDomainController(new RecordingsDomainService(new RecordingsService(recordings, {}, storage), topology));
    const request = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['local-a'], allowedCameraIds: ['resource-a'], from: 100, to: 200, internalToken: process.env.INTERNAL_SERVICE_TOKEN };
    for (const plateText of ['SYNTHETIC 01', 'SYNTHETIC 02']) await authority.upsertVehiclePolicy({ tenantId: 'tenant-a', body: { plateText } });
    await policies.insertMany([{ tenantId: 'tenant-b', mode: 'restrict' }]);
    let result = await read.reportSummary(request);
    assert.equal(result.policies.total, 2); assert.equal(result.visits.total, 0); assert.equal(result.decisions.events, 0);
    assert.equal(result.policies.attribution, 'tenant_wide'); assert.equal(result.visits.completeness, 'partial'); assert.equal(result.visits.dataThrough, null);
    await visits.insertMany([{ id: 'before-window', tenantId: 'tenant-a', cameraId: 'local-a', siteId: 'site-a', entryAt: 90, plateText: 'SYNTHETIC 01', operatorActions: [] },
      { id: 'inside-window', tenantId: 'tenant-a', cameraId: 'resource-a', siteId: 'site-a', entryAt: 150, operatorActions: [] },
      { id: 'other-tenant', tenantId: 'tenant-b', cameraId: 'local-a', entryAt: 150 },
      { id: 'other-camera', tenantId: 'tenant-a', cameraId: 'local-other-site', entryAt: 150 }]);
    const now = Date.now;
    Date.now = () => 150;
    try {
      const decision = { tenantId: 'tenant-a', id: 'before-window', allowedCameraIds: ['local-a'], principalId: 'synthetic-operator', idempotencyKey: 'first', body: { decision: 'denied_entry' } };
      await Promise.all([authority.recordVisitDecision(decision), authority.recordVisitDecision(decision)]);
      await authority.recordVisitDecision({ ...decision, idempotencyKey: 'second', body: { decision: 'authorized_once' } });
      await assert.rejects(authority.recordVisitDecision({ ...decision, body: { decision: 'resolved' } }), /conflict|different/i);
      result = await read.reportSummary(request);
      assert.equal(result.decisions.events, 2); assert.equal(result.decisions.distinctVisits, 1); assert.equal(result.visits.total, 1);
      assert.equal(result.decisions.byDecision.denied_entry, 1); assert.equal(result.decisions.byDecision.authorized_once, 1);
      const beforeOnly = await read.reportSummary({ ...request, from: 151 });
      assert.equal(beforeOnly.visits.total, 0); assert.equal(beforeOnly.decisions.events, 0);
    } finally { Date.now = now; }
    await visits.updateOne({ id: 'before-window', tenantId: 'tenant-a' }, { $push: { operatorActions: { id: 'exact-to', action: 'visit_decision', decision: 'resolved', createdAt: 200 } } });
    result = await read.reportSummary(request); assert.equal(result.decisions.events, 2);
    Date.now = () => 160;
    try {
      for (const decision of ['denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved']) {
        await authority.recordVisitDecision({ tenantId: 'tenant-a', id: 'inside-window', allowedCameraIds: ['resource-a'],
          principalId: 'synthetic-operator', idempotencyKey: `golden-${decision}`, body: { decision } });
      }
    } finally { Date.now = now; }
    result = await read.reportSummary(request); assert.equal(result.decisions.events, 8); assert.equal(result.decisions.distinctVisits, 2);
    for (const count of Object.values(result.decisions.byDecision).slice(0, 6)) assert.ok(count >= 1);
    checks.push('LPR real policy upsert/read, separate entry-time visits/decision-time events, concurrent decision idempotency, altered-payload conflict, six decision categories and exact-to exclusion');
    await profiles.insertMany([1, 2, 3].map((i) => ({ tenantId: 'tenant-a', personId: `synthetic-profile-${i}`, person: {} })).concat([{ tenantId: 'tenant-b', personId: 'foreign-profile' }]));
    await matches.insertMany([{ tenantId: 'tenant-a', matchId: 'm1', personId: 'synthetic-profile-1', occurredAt: new Date(150), match: { cameraId: 'local-a', decision: 'matched' } },
      { tenantId: 'tenant-a', matchId: 'm2', personId: 'synthetic-profile-1', occurredAt: new Date(160), match: { cameraResourceId: 'resource-a', decision: 'matched' } },
      { tenantId: 'tenant-b', matchId: 'foreign', occurredAt: new Date(150), match: { cameraId: 'local-a', decision: 'matched' } },
      ...['below_threshold', 'indeterminate', 'vendor_unknown'].map((decision, i) => ({ tenantId: 'tenant-a', matchId: `other-${i}`, occurredAt: new Date(170), match: { cameraId: 'local-a', decision } })),
      { tenantId: 'tenant-a', matchId: 'exact-to', occurredAt: new Date(200), match: { cameraId: 'local-a', decision: 'matched' } }]);
    const wl = await watchlist.reportSummary(request);
    assert.equal(wl.profiles.total, 3); assert.equal(wl.counts.matched, 2); assert.equal(wl.counts.belowThreshold, 1);
    assert.equal(wl.counts.indeterminate, 1); assert.equal(wl.counts.unknownDecision, 1); assert.equal(wl.matches.completeness, 'partial');
    assert.equal(wl.profiles.attribution, 'tenant_wide');
    assert.equal(watchlistReportSummarySchema.safeParse({ ...wl, counts: { ...wl.counts, matched: 99 } }).success, false);
    checks.push('Watchlist real current profile inventory separate from retained decisions, local/canonical camera aliases, tenant isolation, category separation, exact-to and conflicting duplicated counts');
    await recordings.insertMany([[90, 130, 'first'], [120, 160, 'second'], [180, 220, 'third'], [90, 130, 'first'], [80, 100, 'boundary'], [200, 230, 'boundary']].map(([tStart, tEnd, object]) =>
      ({ tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'local-a', id: randomUUID(), tStart, tEnd, storageBucket: 'synthetic-bucket', vaultKey: `tenants/tenant-a/${object}` }))
      .concat([{ tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'resource-b', id: 'camera-b', tStart: 100, tEnd: 150 }, { tenantId: 'tenant-b', siteId: 'site-a', cameraId: 'local-a', id: 'foreign', tStart: 100, tEnd: 200 }]));
    const rec = await recording.reportSummary({ ...request, cameraIds: ['local-a', 'resource-b'], allowedCameraIds: ['resource-a', 'local-b'] });
    assert.deepEqual(rec.indexed.cameras, [{ cameraId: 'resource-a', durationMs: 80, gapsMs: 20 }, { cameraId: 'resource-b', durationMs: 50, gapsMs: 50 }]);
    assert.deepEqual(rec.mediaAvailable.cameras, [{ cameraId: 'resource-a', durationMs: 50, gapsMs: 50 }, { cameraId: 'resource-b', durationMs: 0, gapsMs: 100 }]);
    assert.equal(rec.mediaAvailable.unknownSegments, 2); assert.equal(rec.playback.completeness, 'unavailable');
    assert.equal(recordingsReportSummarySchema.safeParse({ ...rec, indexed: { ...rec.indexed, cameras: [{ cameraId: 'resource-a', durationMs: 500, gapsMs: 0 }] } }).success, false);
    checks.push('Recordings real index query, half-open clipping, per-camera union80/media50, duplicate/boundary exclusion, independent camera, unknown availability, no pointer/URL/playback inference');
    for (const controller of [read, watchlist, recording]) {
      const empty = await controller.reportSummary({ ...request, siteId: 'site-empty', cameraIds: [], allowedCameraIds: [] });
      assert.deepEqual(empty.scope.cameraIds, []);
      await assert.rejects(controller.reportSummary({ ...request, siteId: 'missing', cameraIds: [], allowedCameraIds: [] }));
      await assert.rejects(controller.reportSummary({ ...request, cameraIds: ['foreign-camera'], allowedCameraIds: ['foreign-camera'] }));
      await assert.rejects(controller.reportSummary({ ...request, cameraIds: ['resource-other-site'], allowedCameraIds: ['resource-other-site'] }));
      await assert.rejects(controller.reportSummary({ ...request, allowedCameraIds: [] }));
      await assert.rejects(async () => controller.reportSummary({ ...request, internalToken: 'wrong' }));
    }
    assert.equal(reportOwnerSummaryRequestSchema.safeParse({ ...request, to: request.from }).success, false);
    assert.equal(reportOwnerSummaryRequestSchema.safeParse({ ...request, cameraIds: ['local-a', ' local-a '] }).success, false);
    assert.equal(reportOwnerSummaryRequestSchema.safeParse({ ...request, to: Number.MAX_SAFE_INTEGER }).success, false);
    checks.push('All three owner authenticated controller paths: canonical scope echo, empty existing site, nonexistent site, unauthorized/foreign camera and tenant/site refusal, strict interval and normalized duplicate validation');
    const evidence = { capturedAt: new Date().toISOString(), status: 'PASS', dbName, fixturesRetained: true,
      checks, topology: 'Connected actual source Topology Nest TCP owner routes with real local Mongo; test plaintext only.',
      substitutions: ['Storage metadata adapter returns fixture availability; no connected storage acceptance.', 'LPR alert effects substituted; no delivery or connected alert/ledger acceptance.', 'Unused owner dependencies omitted; no broad app bootstrap acceptance.'], storageProbes };
    fs.writeFileSync(path.join(__dirname, 'real-mongo-owners.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    if (topology) await topology.close();
    if (app) await app.close();
    await connection.close();
  }
}
main().catch((error) => { console.error(error.stack); process.exitCode = 1; });

'use strict';
// Synthetic recognition/principal inputs only; all command replies and rows are native.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const root = process.cwd(), r = require('../lpr-effects/runtime.cjs');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const { LprReadController } = r.product('lpr', 'domains/lpr-read.controller');
const { LprReadService } = r.product('lpr', 'domains/lpr-read.service');
const { LprWriteController } = r.product('lpr', 'domains/lpr-write.controller');
const { LprOutboxService } = r.product('lpr', 'domains/lpr-outbox.service');
const { LprRecognitionMaterializer } = r.product('lpr', 'domains/lpr-recognition-materializer.service');
const { LprAuthorityService } = r.product('lpr', 'domains/lpr-authority.service');
const { LprTenantPurgeService } = r.product('lpr', 'domains/lpr-tenant-purge.service');
const { Module } = require('@nestjs/common'), { NestFactory } = require('@nestjs/core');
const { LprWorkflowStore, LprWorkflowOutboxSchema, LprReadModelProjectionSchema } = r.product('lpr', 'workflow/lpr-workflow.store');
// Load the same owners/models before sealing all transitive native source/dist pairs.
r.product('lpr', 'domains/lpr-read.schemas');
r.product('lpr', 'domains/lpr-outbox.schemas');
r.product('alerts', 'http-rpc-exception.filter');
const {createLprLnprEventSchema}=r.product('lpr','domains/lpr-read.schemas');
const {TopologyDomainService}=r.product('topology','domains/topology/topology.service'),{TopologyDomainController}=r.product('topology','domains/topology/topology.controller');
const {CamerasService}=r.product('topology','services/cameras.service'),{SitesService}=r.product('topology','services/sites.service');
const {CameraSchema}=r.product('topology','models/camera.model'),{SiteSchema}=r.product('topology','models/site.model');
const pinPath = path.join(__dirname, 'R04-LP07-compatible-pins.json');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function loadedPairs() {
  const pairs = new Map();
  for (const file of Object.keys(require.cache)) {
    const rel = path.relative(root, file).replaceAll('\\', '/');
    let match = rel.match(/^services\/([^/]+)\/dist\/(.+)\.js$/), source;
    if (match) {
      const suffix = match[2].replace(new RegExp(`^services/${match[1]}/src/`), '');
      source = `services/${match[1]}/src/${suffix}.ts`;
    } else {
      match = rel.match(/^libs\/([^/]+)\/dist\/(.+)\.js$/);
      if (match) source = `libs/${match[1]}/src/${match[2]}.ts`;
    }
    if (source && fs.existsSync(path.join(root, source))) pairs.set(source, { source, dist: rel });
  }
  return [...pairs.values()].sort((a, b) => a.source.localeCompare(b.source));
}
function freshness(row) {
  assert.ok(fs.statSync(path.join(root, row.dist)).mtimeMs >= fs.statSync(path.join(root, row.source)).mtimeMs,
    `Stale native output: ${row.dist}`);
}
if (process.argv.includes('--prepare')) {
  assert.ok(!fs.existsSync(pinPath), 'Existing proof pins are immutable; prepare a new reviewed driver instead');
  const old=JSON.parse(fs.readFileSync(path.join(__dirname,'../lpr-watchlist/LP07-policy-lifecycle-pins.json')));
  const hit=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-HIT-FOCUSED-SOURCE-FREEZE.json'))),core=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-core-camera-after-reviewed-pins.json')));
  const advances={'services/lpr/src/domains/lpr-read.service.ts':hit.sources.find(x=>x.path==='services/lpr/src/domains/lpr-read.service.ts').afterSha256,
    'libs/contracts/src/report-owner-summary.ts':hit.sources.find(x=>x.path==='libs/contracts/src/report-owner-summary.ts').afterSha256,
    'services/lpr/src/domains/lpr-read.schemas.ts':core['services/lpr/src/domains/lpr-read.schemas.ts'],
    'services/lpr/src/domains/lpr-recognition-materializer.service.ts':core['services/lpr/src/domains/lpr-recognition-materializer.service.ts']};
  const pairs = loadedPairs().map(row => { freshness(row); return { ...row, sourceHash: sha(path.join(root, row.source)), distHash: sha(path.join(root, row.dist)) }; });
  for(const prior of old.pairs){const current=pairs.find(x=>x.source===prior.source);assert.ok(current,'missing original pair '+prior.source);
    assert.equal(current.sourceHash,advances[prior.source]??prior.sourceHash);if(!Object.hasOwn(advances,prior.source))assert.equal(current.distHash,prior.distHash);}
  assert.ok(!pairs.some(x=>x.source==='services/alerts/src/app.service.ts'||x.source==='services/api-gateway/src/analytics/analytics.service.ts'),'A04 active source guard loaded');
  fs.writeFileSync(path.join(__dirname,'R04-LP07-compatible-pin-advancement.json'),JSON.stringify({originalLoadedPairs:45,reviewedAdvancements:advances,originalUnchangedPairs:41,addedActualTopologyOwnerPairs:pairs.filter(x=>!old.pairs.some(y=>y.source===x.source)),allPairsFresh:true},null,2)+'\n');
  fs.writeFileSync(pinPath, JSON.stringify({ pairs, helper: { file: '../lpr-effects/runtime.cjs', hash: sha(path.resolve(__dirname, '../lpr-effects/runtime.cjs')) }, driverHash: sha(__filename) }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ prepared: true, pairs: pairs.length, driverHash: sha(__filename), pinsHash: sha(pinPath) }));
  process.exit(0);
}
const id = randomUUID(), dbName = `lp07_${id.replaceAll('-', '')}`, tenantId = `lp07-${id}`, foreignTenant = `lp07-other-${id}`;
const receipt = path.join(__dirname, `R04-LP07-compatible-${new Date().toISOString().replaceAll(':', '-')}-${id}.json`);
const proof = { status: 'running', tenantId, foreignTenant, dbName, fixturesRetained: true, checks: [], stages: [], observations: [], limitations: [
  'Native internally authenticated LPR TCP controllers, actual Mongo policies/recognitions/visits/outbox and independent cold owner reads; synthetic principal and trusted camera scope are input leaves.',
  'No Gateway/browser, human IAM/OIDC, device mTLS, physical recognition, gate actuation or notification/provider delivery claim.',
  'Policy associations are creation-time visit snapshots; policy inventory is current tenant-wide state, distinct from saved operator decisions.',
  'Secondary endpoints are genuinely unserved loopback. Outbox commands remain pending; no dispatcher or fake secondary ACK is used.',
  'Real clock only; no Date override or host clock change. All fixtures are UUID isolated and retained.'
] };
const clients = [], apps = [], services = [], connections = [], history = [], recognitionInputs = [];
let pins;
function guard() {
  pins ??= JSON.parse(fs.readFileSync(pinPath));
  assert.equal(sha(__filename), pins.driverHash); assert.equal(sha(path.resolve(__dirname, pins.helper.file)), pins.helper.hash);
  assert.deepEqual(loadedPairs(), pins.pairs.map(({ source, dist }) => ({ source, dist })));
  for (const row of pins.pairs) { freshness(row); assert.equal(sha(path.join(root, row.source)), row.sourceHash, row.source); assert.equal(sha(path.join(root, row.dist)), row.distHash, row.dist); }
  proof.sourcePins = pins.pairs; proof.driverHash = pins.driverHash; proof.pinsHash = sha(pinPath);
}
function mark(stage) { proof.stage = stage; proof.stages.push({ stage, at: new Date().toISOString() }); }
function check(name, actual) { proof.checks.push({ name, passed: true, actual }); }
async function freePort() {
  const server = net.createServer(); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
function client(port) { const c = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); clients.push(c); return c; }
async function serveWrite(owner) {
  class FixtureModule {}
  Module({ controllers: [LprWriteController], providers: [
    { provide: LprOutboxService, useValue: owner.outbox },
    { provide: LprRecognitionMaterializer, useValue: owner.materializer },
    { provide: LprAuthorityService, useValue: owner.authority },
    { provide: LprTenantPurgeService, useValue: owner.purge },
  ] })(FixtureModule);
  const port = await freePort(), app = await r.deadline(NestFactory.createMicroservice(FixtureModule,
    { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }), 'write_owner_create');
  apps.push(app); const { HttpRpcExceptionFilter } = r.product('alerts', 'http-rpc-exception.filter');
  app.useGlobalFilters(new HttpRpcExceptionFilter()); await r.deadline(app.listen(), 'write_owner_listen'); return { port };
}
function rpc(c, cmd, payload) { return r.deadline(firstValueFrom(c.send({ cmd }, { internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...payload }).pipe(timeout(7000))), cmd, 9000); }
function readOwner(models, secondary, connection) {
  const workflow = new LprWorkflowStore(connection.model('LP07WorkflowOutbox', LprWorkflowOutboxSchema), connection.model('LP07Projection', LprReadModelProjectionSchema));
  const owner = new LprReadService(models.recognitions, models.visits, models.policies, models.purposes, workflow, secondary, secondary, secondary);
  services.push(owner); return owner;
}
async function main() {
  const watchdog = setTimeout(() => { proof.status = 'deadline_failed'; fs.writeFileSync(receipt, JSON.stringify(proof, null, 2)); process.exit(1); }, 90000); watchdog.unref();
  try {
    mark('freshness'); guard(); assert.ok(dbName.length <= 63);
    const unavailablePort = await freePort(), secondary = client(unavailablePort);
    const conn = await r.connection(dbName); connections.push(conn); const models = r.lprModels(conn);models.recognitions=conn.model('LP07NativeLnprV1',createLprLnprEventSchema(),'lnpr_events');
    const sites=conn.model('LP07TopologySite',SiteSchema),cameras=conn.model('LP07TopologyCamera',CameraSchema);
    await Promise.all([sites,cameras].map(m=>m.createIndexes()));
    await sites.create({tenantId,id:'site-owned',name:'LP07 declared owned input site'});
    await cameras.create({tenantId,id:'registry-camera',cameraId:'local-camera',agentId:'fixture-agent',siteId:'site-owned',name:'LP07 declared owned input camera',rtspUrl:'rtsp://example.invalid/unused'});
    const topology=await r.serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(topology.port);
    await Promise.all([models.outbox, models.visits, models.recognitions, models.policies].map(m => m.createIndexes()));
    const owner = r.lprOwner(models, secondary);services.push(owner.materializer,owner.authority);const write = await serveWrite(owner);
    const writeClient = client(write.port);
    const readService = readOwner(models, secondary, conn), read = await r.serve(LprReadController, LprReadService, readService); apps.push(read.app); const readClient = client(read.port);
    const plate = 'SYNLP0701', scope = { tenantId, allowedCameraIds: ['registry-camera'] };
    const nativeRows = async () => ({ visits: await models.visits.find({ tenantId }).sort({ sourceEventId: 1 }).lean(), recognitions: await models.recognitions.find({ tenantId }).sort({ sourceEventId: 1 }).lean() });
    async function preserve() { for (const h of history) { assert.deepEqual(await models.visits.findOne({ tenantId, sourceEventId: h.id }).lean(), h.rawVisit); assert.deepEqual(await models.recognitions.findOne({ tenantId, sourceEventId: h.id }).lean(), h.rawRecognition); assert.deepEqual(await rpc(readClient, 'lpr.visit_session', { ...scope, id: h.id }), h.publicVisit); } }
    async function recognition(label, expectedMode, expectedToggles, policyId, decision) {
      const sourceEventId = `lp07-${label}-${randomUUID()}`, payload = { tenantId, sourceEventId, idempotencyKey: sourceEventId, registryId: 'registry-camera', cameraId: 'registry-camera', siteId: 'site-owned', plateText: plate, ts: Date.now() };
      recognitionInputs.push(payload); const ack = await rpc(writeClient, 'lpr.recognitions.ingest', payload); proof.observations.push({ stage: label, recognitionAck: ack });
      assert.equal(ack.accepted, true); assert.equal(ack.materialized.materialized, true);
      const initial = await models.visits.findOne({ tenantId, sourceEventId }).lean(); assert.equal(initial.policyStatus, expectedMode);
      assert.equal(initial.policyId, policyId); for (const [k, v] of Object.entries(expectedToggles)) assert.equal(initial[k], v, `${label}:${k}`);
      assert.equal(initial.operatorActions.length, 0); // policy is not an operator decision or gate result
      const decisionInput = { ...scope, principalId: 'synthetic-trusted-human', visitId: sourceEventId, idempotencyKey: `decision:${sourceEventId}`, body: { decision, note: 'Synthetic LP07 saved history' } };
      const action = await rpc(writeClient, 'lpr.visit_sessions.decision', decisionInput); assert.equal(action.status, 'recorded'); assert.equal(action.replayed, false);
      const publicVisit = await rpc(readClient, 'lpr.visit_session', { ...scope, id: sourceEventId });
      const rawVisit = await models.visits.findOne({ tenantId, sourceEventId }).lean(), rawRecognition = await models.recognitions.findOne({ tenantId, sourceEventId }).lean();
      assert.equal(rawVisit.operatorActions.length, 1); assert.equal(rawVisit.operatorActions[0].id, action.actionId); assert.equal(rawVisit.operatorActions[0].decision, decision);
      history.push({ id: sourceEventId, rawVisit, rawRecognition, publicVisit, decisionInput, action }); await preserve();
      check(`${label}: native new recognition uses ${expectedMode}, separate operator decision and prior history preserved`, { visitId: sourceEventId, policyStatus: initial.policyStatus, toggles: expectedToggles, policyId: initial.policyId, actionId: action.actionId, decision });
    }
    const emptyToggles = { alertOnDetection: false, automateGateAccess: false, restrictEntry: false };
    mark('baseline_recognition'); await recognition('before', 'unconfigured', emptyToggles, undefined, 'resolved');
    mark('create'); const created = await rpc(writeClient, 'lpr.vehicle_policies.upsert', { tenantId, plateText: plate, principalId: 'synthetic-trusted-human', idempotencyKey: `create:${id}`, body: { plateText: plate, mode: 'restrict', enabled: true, notes: 'LP07 original policy' } }); proof.observations.push({ created });
    assert.equal(created.mode, 'restrict'); assert.ok(created.id); assert.equal(created.enabled, true);
    let inventory = await rpc(readClient, 'lpr.vehicle_policies.list', { tenantId }); assert.equal(inventory.data.length, 1); assert.equal(inventory.data[0].id, created.id); await preserve();
    await recognition('created', 'restrict', { alertOnDetection: true, automateGateAccess: false, restrictEntry: true }, created.id, 'denied_entry');
    mark('edit'); const edited = await rpc(writeClient, 'lpr.vehicle_policies.upsert', { tenantId, id: created.id, idempotencyKey: `edit:${id}`, body: { id: created.id, mode: 'auto_allow', notes: 'LP07 edited policy' } });
    assert.equal(edited.id, created.id); assert.equal(edited.plateText, plate); assert.equal(edited.mode, 'auto_allow'); assert.equal(edited.restrictEntry, false); await preserve();
    await recognition('edited', 'auto_allow', { alertOnDetection: false, automateGateAccess: true, restrictEntry: false }, created.id, 'authorized_once');
    mark('disable'); const disabled = await rpc(writeClient, 'lpr.vehicle_policies.upsert', { tenantId, id: created.id, idempotencyKey: `disable:${id}`, body: { id: created.id, enabled: false } });
    assert.equal(disabled.id, created.id); assert.equal(disabled.enabled, false); inventory = await rpc(readClient, 'lpr.vehicle_policies.list', { tenantId }); assert.equal(inventory.data.length, 1); assert.equal(inventory.data[0].enabled, false); await preserve();
    await recognition('disabled', 'unconfigured', emptyToggles, undefined, 'resolved');
    mark('delete'); const deleted = await rpc(writeClient, 'lpr.vehicle_policies.delete', { tenantId, id: created.id, idempotencyKey: `delete:${id}` }); assert.equal(deleted.deleted, true);
    inventory = await rpc(readClient, 'lpr.vehicle_policies.list', { tenantId }); assert.deepEqual(inventory.data, []); await preserve();
    const foreign = await rpc(writeClient, 'lpr.vehicle_policies.upsert', { tenantId: foreignTenant, plateText: plate, idempotencyKey: `foreign:${id}`, body: { plateText: plate, mode: 'restrict', enabled: true } });
    const foreignBefore = await models.policies.find({ tenantId: foreignTenant }).lean(); assert.equal(foreignBefore.length, 1);
    await recognition('deleted', 'unconfigured', emptyToggles, undefined, 'resolved');
    check('native current inventory is empty while five historical visits/decisions survive; same-plate foreign policy does not match', { inventory: 0, visits: history.length, foreignPolicyId: foreign.id });
    mark('replay_after_delete'); const beforeReplay = await nativeRows(), outboxBefore = await models.outbox.countDocuments({ tenantId });
    for (const payload of recognitionInputs) await rpc(writeClient, 'lpr.recognitions.ingest', payload);
    for (const h of history) { const replay = await rpc(writeClient, 'lpr.visit_sessions.decision', h.decisionInput); assert.equal(replay.replayed, true); assert.equal(replay.actionId, h.action.actionId); }
    assert.deepEqual(await nativeRows(), beforeReplay); assert.equal(await models.outbox.countDocuments({ tenantId }), outboxBefore); await preserve();
    check('identical recognition and decision replay after policy deletion preserves exact original rows/actions/outbox cardinality', { visits: 5, recognitions: 5, decisionActions: 5, outbox: outboxBefore, rawSha256: createHash('sha256').update(JSON.stringify(beforeReplay)).digest('hex') });
    mark('cold_owner'); const cold = await r.connection(dbName); connections.push(cold); const cm = r.lprModels(cold), coldService = readOwner(cm, secondary, cold);
    const coldServer = await r.serve(LprReadController, LprReadService, coldService); apps.push(coldServer.app); const coldClient = client(coldServer.port);
    for (const h of history) { assert.deepEqual(await rpc(coldClient, 'lpr.visit_session', { ...scope, id: h.id }), h.publicVisit); assert.deepEqual(await cm.visits.findOne({ tenantId, sourceEventId: h.id }).lean(), h.rawVisit); assert.deepEqual(await cm.recognitions.findOne({ tenantId, sourceEventId: h.id }).lean(), h.rawRecognition); }
    assert.deepEqual((await rpc(coldClient, 'lpr.vehicle_policies.list', { tenantId })).data, []); assert.deepEqual(await cm.policies.find({ tenantId: foreignTenant }).lean(), foreignBefore);
    const outboxRows = await cm.outbox.find({ tenantId }).lean(); assert.ok(outboxRows.length); assert.ok(outboxRows.every(row => row.status === 'pending')); assert.ok(outboxRows.every(row => row.occurredAt instanceof Date && row.nextAttemptAt instanceof Date));
    assert.ok(history.every(h => !h.rawVisit.operatorActions[0].notificationIntent));
    check('independent cold native owner retains exact policy associations/decisions/recognitions; no physical side effect fabricated', { visits: 5, decisions: 5, currentPolicies: 0, foreignPolicyUnchanged: true, pendingOutboxRows: outboxRows.length, physicalGateAndProviderCalls: 0 });
    mark('auth_refusal'); const coldBefore = await nativeRows(); await assert.rejects(rpc(writeClient, 'lpr.vehicle_policies.upsert', { tenantId, internalToken: 'wrong-token', plateText: 'BADLP0701', body: { plateText: 'BADLP0701', mode: 'restrict' } }), e => Number(e.statusCode ?? e.status) === 403);
    assert.deepEqual(await nativeRows(), coldBefore); assert.equal(await cm.policies.countDocuments({ tenantId }), 0);
    check('native internal authentication refuses unauthorized policy write before persisted policy/history changes', { status: 403 });
    guard(); proof.status = 'passed'; proof.historyHashes = history.map(h => ({ visitId: h.id, sha256: createHash('sha256').update(JSON.stringify({ visit: h.rawVisit, recognition: h.rawRecognition })).digest('hex') }));
  } catch (error) { proof.status = 'failed'; proof.error = r.safeError(error); proof.failureStage = proof.stage; proof.error.stack = String(error.stack || '').split('\n').slice(0, 7).join('\n'); process.exitCode = 1; }
  finally {
    clearTimeout(watchdog); const cleanup = await Promise.allSettled([...clients.map(c => Promise.resolve().then(() => c.close())), ...apps.map(a => a.close()), ...services.map(s => Promise.resolve().then(() => s.onModuleDestroy?.())), ...connections.map(c => c.close())]);
    proof.cleanup = { ownedResourcesClosed: cleanup.every(x => x.status === 'fulfilled'), resources: cleanup.length }; if (!proof.cleanup.ownedResourcesClosed) { proof.status = 'cleanup_failed'; process.exitCode = 1; }
    proof.capturedAt = new Date().toISOString(); fs.writeFileSync(receipt, JSON.stringify(proof, null, 2) + '\n', { flag: 'wx' }); console.log(JSON.stringify({ receipt, status: proof.status, checks: proof.checks.length, cleanup: proof.cleanup, error: proof.error }));
  }
}
main();

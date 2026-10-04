'use strict';
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { EJSON } = require('bson');
const r = require('../ai-sync/runtime.cjs');
const root = r.root;
const sha = value => createHash('sha256').update(value).digest('hex');
const sourceDb = 'workflow_basic_aa0a87613e174ac5bdb61d3b23156eb2';
const tenantId = 'drawing-basic-aa0a8761-3e17-4ac5-bdb6-1d3b23156eb2';
const registryId = 'coordinate-camera';
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const clone = value => JSON.parse(JSON.stringify(value));
const payload = draft => Object.fromEntries(['frame','entranceLines','perimeterPolygons','ignoreRegions','detectionGate','drawingRuleSet','validationErrors'].filter(k => draft[k] !== undefined).map(k => [k, clone(draft[k])]));
const cleanup = [];
const proof = { id: randomUUID(), tenantId, sourceDb, registryId, status: 'pending', checks: [], limits: ['Unchanged native Drawing/Topology transaction owners and real Mongo collection validation errors in a new owned clone.', 'No browser, deployed worker application, provider delivery, or full Docker-stack claim. Existing original fixture is read only.'] };
const output = path.join(__dirname, 'D18-native-transaction-' + new Date().toISOString().replaceAll(':','-') + '-' + proof.id + '.json');
const check = name => proof.checks.push({ name, passed: true });
const load = (owner, file) => r.product(owner, file + '.js');
async function whole(c) {
  const result = {};
  for (const {name} of (await c.db.listCollections({}, {nameOnly:true}).toArray()).sort((a,b) => a.name.localeCompare(b.name))) result[name] = EJSON.serialize(await c.db.collection(name).find({}).sort({_id:1}).toArray(), {relaxed:false});
  return result;
}
async function connect(dbName) {
  const c = await r.deadline(mongoose.createConnection(uri, {dbName, serverSelectionTimeoutMS:5000, socketTimeoutMS:12000, autoIndex:false, autoCreate:false, maxPoolSize:3, monitorCommands:true}).asPromise(), 'connect');
  cleanup.push(() => c.close());
  return c;
}
function models(c) {
  const result = {};
  for (const [key,file,entity] of [['cameras','camera','Camera'],['sites','site','Site'],['zones','zone','Zone'],['agents','agent','Agent'],['calibrations','camera-calibration','CameraCalibration'],['frames','camera-calibration-frame','CameraCalibrationFrame'],['criteria','ai-rule-criteria','AiRuleCriteria'],['events','topology-sync-event','TopologySyncEvent'],['counters','sync-counter','SyncCounter']]) result[key] = c.model('D18' + entity, load('topology','models/' + file + '.model')[entity + 'Schema']);
  const schemas = load('topology','models/drawing-revisions.model');
  for (const [key,name] of [['drawingRules','DrawingRuleRevision'],['geometries','DrawingGeometryRevision'],['bindings','MeasurementBindingRevision'],['projections','MeasurementConfigProjectionOutbox']]) result[key] = c.model('D18' + name, schemas[name + 'Schema']);
  result.fences = c.model('D18TaxonomyFence',load('topology','models/taxonomy-fence.model').TaxonomyFenceSchema);
  return result;
}
function readOwner(m) {
  const {CameraCalibrationsService} = load('topology','services/camera-calibrations.service');
  return new CameraCalibrationsService(m.calibrations,m.cameras,undefined,undefined,undefined);
}
function syncOwner(m) {
  const {TopologySyncService} = load('topology','services/topology-sync.service');
  return new TopologySyncService(m.sites,m.zones,m.cameras,m.calibrations,m.agents,m.events,m.criteria);
}
function writeOwner(m) {
  const {CameraCalibrationFramesService} = load('topology','services/camera-calibration-frames.service');
  const {TopologySyncOutboxService} = load('topology','services/topology-sync-outbox.service');
  const {AiRuleCriteriaService} = load('topology','services/ai-rule-criteria.service');
  const {TaxonomyFenceService} = load('topology','services/taxonomy-fence.service');
  const {DrawingRevisionsService} = load('topology','services/drawing-revisions.service');
  const {MeasurementConfigDeliveryService} = load('topology','services/measurement-config-delivery.service');
  const {CameraCalibrationsService} = load('topology','services/camera-calibrations.service');
  const frames = new CameraCalibrationFramesService(m.frames,m.cameras);
  const outbox = new TopologySyncOutboxService(m.events,m.counters,m.agents);
  const taxonomy = new TaxonomyFenceService(m.fences,m.calibrations,m.drawingRules,m.criteria,outbox);
  const criteria = new AiRuleCriteriaService(m.criteria,m.cameras,m.calibrations,outbox);
  const delivery = new MeasurementConfigDeliveryService(m.projections);
  cleanup.push(() => taxonomy.onModuleDestroy(), () => delivery.onModuleDestroy());
  const drawing = new DrawingRevisionsService(m.geometries,m.bindings,m.drawingRules,m.criteria,m.projections,m.cameras,m.calibrations,m.counters,outbox,delivery,taxonomy);
  return new CameraCalibrationsService(m.calibrations,m.cameras,frames,outbox,criteria,m.agents,m.zones,drawing,taxonomy);
}
async function views(c) {
  const m = models(c);
  return {public:clone((await readOwner(m).getForCamera(tenantId,registryId)).data), snapshot:clone((await syncOwner(m).getSnapshot(tenantId)).data), changes:clone((await syncOwner(m).listChanges(tenantId,'0',500)).data)};
}
async function cold() {
  const mainPath = path.resolve(process.argv[3]);
  const main = JSON.parse(fs.readFileSync(mainPath));
  assert.equal(main.status,'pass');
  assert.match(main.dbName,/^workflow_d18_[a-f0-9]{32}$/);
  proof.main = {path:path.relative(root,mainPath), sha:sha(fs.readFileSync(mainPath))};
  for (const [file,hash] of Object.entries(main.pins)) assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'current source:' + file);
  const original = await connect(sourceDb);
  const c = await connect(main.dbName);
  const originalNow = await whole(original);
  assert.deepEqual(originalNow,main.originalAfter);
  assert.deepEqual(await whole(c),main.cloneAfter);
  check('independent whole original and cloned database read agrees with retained tail');
  const actual = await views(c);
  assert.deepEqual(actual,main.finalViews);
  assert.equal(actual.public.published.calibrationVersion,main.targetVersion);
  const committed = await c.db.collection(models(c).calibrations.collection.name).findOne({tenantId,registryId,status:'published',calibrationVersion:main.targetVersion});
  assert.equal(committed.reviewedPublication.publishRequestId,main.reviewed.publishRequestId);
  check('fresh native owner snapshot feed and exact reviewed publication agree after recovery');
  assert.deepEqual(await whole(c),main.cloneAfter);
  assert.deepEqual(await whole(original),originalNow);
  check('independent read causes no state changes and current source pins match');
}
async function main() {
  if (process.argv[2] === '--cold') return cold();
  proof.dbName = 'workflow_d18_' + proof.id.replaceAll('-','');
  assert.notEqual(proof.dbName,sourceDb);
  assert.equal(proof.dbName.length,45);
  Object.assign(process.env,{NODE_ENV:'test',MEASUREMENT_V2_INGEST_ENABLED:'true',MEASUREMENT_V2_RULE_ENGINE_MODE:'active',MEASUREMENT_V2_TENANT_ALLOWLIST:tenantId,INTERNAL_SERVICE_TOKEN:randomUUID(),INTERNAL_SERVICE_TLS_ENABLED:'false',TOPOLOGY_SYNC_MQTT_ENABLED:'false',TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK:'false',ALERTS_SERVICE_HOST:'127.0.0.1',ALERTS_SERVICE_TLS_ENABLED:'false',ANALYTICS_SERVICE_HOST:'127.0.0.1',ANALYTICS_SERVICE_TLS_ENABLED:'false'});
  const original = await connect(sourceDb);
  proof.originalBefore = await whole(original);
  const c = await connect(proof.dbName);
  assert.equal((await c.db.listCollections().toArray()).length,0,'new clone only');
  for (const spec of await original.db.listCollections().toArray()) {
    await c.db.createCollection(spec.name,spec.options);
    const rows = await original.db.collection(spec.name).find({}).toArray();
    if (rows.length) await c.db.collection(spec.name).insertMany(rows);
    const indexes = (await original.db.collection(spec.name).indexes()).filter(i => i.name !== '_id_').map(({v,ns,...i}) => i);
    if (indexes.length) await c.db.collection(spec.name).createIndexes(indexes);
  }
  assert.deepEqual(await whole(c),proof.originalBefore);
  check('new owned clone exact rows and retained indexes before any owner writes');
  const m = models(c);
  const typeModel = c.model('D18AlertType',load('alerts','models/alert-type.model').AlertTypeSchema);
  const {AlertTypesService} = load('alerts','services/alert-types.service');
  const {AlertsDomainService} = load('alerts','domains/alerts/alerts.service');
  const {AlertsDomainController} = load('alerts','domains/alerts/alerts.controller');
  const alertsPort = await r.freePort(); process.env.ALERTS_SERVICE_PORT=String(alertsPort);
  const alertApp = await r.tcpOwner([AlertsDomainController],[{provide:AlertsDomainService,useValue:new AlertsDomainService(undefined,new AlertTypesService(typeModel))}],alertsPort,new (load('alerts','http-rpc-exception.filter').HttpRpcExceptionFilter)());
  cleanup.push(() => alertApp.close());
  const analytics = await connect(proof.dbName + '_a');
  const {MeasurementV2Service} = load('analytics','services/measurement-v2.service');
  const {AnalyticsDomainService} = load('analytics','domains/analytics/analytics.service');
  const {AnalyticsCoreController} = load('analytics','domains/analytics-core/analytics-core.controller');
  const measurement = new MeasurementV2Service(analytics);
  const analyticsPort = await r.freePort(); process.env.ANALYTICS_SERVICE_PORT=String(analyticsPort);
  const analyticsApp = await r.tcpOwner([AnalyticsCoreController],[{provide:AnalyticsDomainService,useValue:new AnalyticsDomainService()},{provide:MeasurementV2Service,useValue:measurement}],analyticsPort,new (load('analytics','http-rpc-exception.filter').HttpRpcExceptionFilter)());
  cleanup.push(() => analyticsApp.close()); measurement.onModuleDestroy();
  let owner = writeOwner(m);
  const initial = (await owner.getForCamera(tenantId,registryId)).data;
  assert.equal(initial.published.calibrationVersion,4);
  assert(initial.draft.drawingRuleSet.rules.length >= 2);
  const next = payload(initial.draft);
  const secondRule = next.drawingRuleSet.rules[1];
  proof.targetVersion=5;
  const geometry = [...next.entranceLines,...next.perimeterPolygons].find(g => g.id === secondRule.geometryId);
  assert(geometry,'second rule geometry exists');
  next.drawingRuleSet.rules[0].name += ' D18 recovery';
  next.expectedDraftUpdatedAt=initial.draft.audit.updatedAt;
  const saved = await owner.saveDraft(tenantId,registryId,next,{actorId:'owned-D18-fixture-operator'});
  proof.reviewed={expectedDraftUpdatedAt:saved.data.audit.updatedAt,publishRequestId:'D18-'+proof.id,changeReason:'native storage rollback and exact reviewed recovery'};
  proof.initialViews = await views(c);
  proof.savedDraft=clone(saved.data);
  check('native saved complete multi-rule draft and actual taxonomy capability admission');
  const draftRow = await m.calibrations.findOne({tenantId,registryId,status:'draft'}).lean();
  assert(draftRow,'owned draft located');
  const malformed = clone(draftRow.drawingRuleSet);
  malformed.rules[1].geometryId='missing-D18-geometry';
  await c.db.collection(m.calibrations.collection.name).updateOne({_id:draftRow._id},{$set:{drawingRuleSet:malformed}});
  const invalidBefore=await whole(c);
  await assert.rejects(owner.publishDraft(tenantId,registryId,{actorId:'owned-D18-fixture-operator'},undefined,proof.reviewed),e => e.getStatus?.() === 400);
  assert.deepEqual(await whole(c),invalidBefore,'invalid second rule makes no partial publication');
  assert.deepEqual((await views(c)).snapshot,proof.initialViews.snapshot);
  assert.deepEqual((await views(c)).changes,proof.initialViews.changes);
  await c.db.collection(m.calibrations.collection.name).replaceOne({_id:draftRow._id},draftRow);
  check('native publish rejects actually stored dangling second rule and retains complete published snapshot and feed');
  proof.storageFailures=[];
  for (const [label,collection,validator] of [
    ['second_rule_storage',m.drawingRules.collection.name,{$nor:[{calibrationVersion:5,ruleId:secondRule.ruleId}]}],
    ['measurement_outbox_storage',m.projections.collection.name,{$nor:[{calibrationVersion:5}]}],
    ['topology_outbox_storage',m.events.collection.name,{$nor:[{type:'topology.cameraCalibration.upsert',entityType:'cameraCalibration',entityVersion:5}]}]
  ]) {
    proof.stage=label;
    await c.db.command({collMod:collection,validator,validationLevel:'strict',validationAction:'error'});
    const before=await whole(c);
    let failed;
    try { await owner.publishDraft(tenantId,registryId,{actorId:'owned-D18-fixture-operator'},undefined,proof.reviewed); } catch(e) { failed=e; }
    assert(failed,'actual Mongo storage failure required:' + label);
    const code=failed.code ?? failed.cause?.code ?? failed.errorResponse?.code;
    assert.equal(code,121,'Mongo DocumentValidationFailure:' + label);
    assert.deepEqual(await whole(c),before,'all transaction rows/counters unchanged:' + label);
    const actual=await views(c);
    assert.deepEqual(actual,proof.initialViews,'native full snapshot/feed/draft stay previous complete revision:' + label);
    proof.storageFailures.push({label,collection,code,validator,allRowsUnchanged:true,nativeViewsUnchanged:true});
    await c.db.command({collMod:collection,validator:{},validationLevel:'strict',validationAction:'error'});
    check('real Mongo rollback after ' + label + ' leaves no half publication or feed event');
  }
  proof.stage='recreate_owners_and_retry_exact_reviewed_request';
  owner=writeOwner(m);
  const published=await owner.publishDraft(tenantId,registryId,{actorId:'owned-D18-fixture-operator'},undefined,proof.reviewed);
  assert.equal(published.data.calibrationVersion,5);
  proof.afterRecovery=await whole(c);
  const duplicate=await owner.publishDraft(tenantId,registryId,{actorId:'owned-D18-fixture-operator'},undefined,proof.reviewed);
  assert.deepEqual(duplicate,published);
  assert.deepEqual(await whole(c),proof.afterRecovery);
  assert.equal(await m.calibrations.countDocuments({tenantId,registryId,status:'published',calibrationVersion:5}),1);
  assert.equal(await m.projections.countDocuments({tenantId,registryId,calibrationVersion:5}),1);
  assert.equal(await m.events.countDocuments({tenantId,entityType:'cameraCalibration',entityVersion:5,type:'topology.cameraCalibration.upsert'}),1);
  proof.finalViews=await views(c);
  assert.equal(proof.finalViews.public.published.calibrationVersion,5);
  check('recreated native owners exact retry commits one complete revision and replay adds no effects');
  proof.cloneAfter=await whole(c);
  proof.originalAfter=await whole(original);
  assert.deepEqual(proof.originalAfter,proof.originalBefore);
  check('entire original database preserved while all changes remain in named owned clone');
}
(async()=>{try{await main();proof.status='pass';}catch(e){proof.status='fail';proof.error=r.safeError(e);proof.errorCode=e.code;process.exitCode=1;}finally{for(const close of cleanup.reverse())try{await r.deadline(Promise.resolve().then(close),'cleanup',12000);}catch(e){(proof.cleanupErrors??=[]).push(r.safeError(e));proof.status='fail';process.exitCode=1;}proof.pins=Object.fromEntries(Object.keys(require.cache).filter(f=>f.startsWith(root)&&f.includes(path.sep+'services'+path.sep)&&f.includes(path.sep+'dist'+path.sep)&&f.endsWith('.js')).flatMap(file=>{const source=file.replace(path.sep+'dist'+path.sep,path.sep+'src'+path.sep).replace(/\.js$/,'.ts');return [file,...(fs.existsSync(source)?[source]:[])].map(f=>[path.relative(root,f),sha(fs.readFileSync(f))]);}));proof.pins[path.relative(root,__filename)]=sha(fs.readFileSync(__filename));fs.writeFileSync(output,JSON.stringify(proof,null,2),{flag:'wx'});console.log(JSON.stringify({receipt:path.basename(output),status:proof.status,stage:proof.stage,checks:proof.checks.length,error:proof.error,errorCode:proof.errorCode,cleanup:proof.cleanupErrors??[]}));}})();

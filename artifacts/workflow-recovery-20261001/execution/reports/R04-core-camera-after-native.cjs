'use strict';
// Real owner code/Mongo/Topology; isolated initial rows and bounded Mongo scheduling/validator faults only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash,randomUUID}=require('node:crypto');
const root=process.cwd(),dir=__dirname,runId=randomUUID(),started=new Date().toISOString(),dbName='workflow_r04_core_'+runId.replaceAll('-','');
const tenantId='core-'+runId,foreignTenant='foreign-'+runId,siteId='owned-site',cameraId='registry-owned',agentId='agent-owned';
const prefix='R04-core-camera-after-'+started.replaceAll(':','-')+'-'+runId,receipt=path.join(dir,prefix+'.json');
const sha=x=>createHash('sha256').update(x).digest('hex'),hash=p=>sha(fs.readFileSync(path.join(root,p)));
const proof={status:'running',runId,dbName,tenantId,fixturesRetained:true,checks:[],faults:[
  'Owned Mongo visit collection validator refuses one new visit after actual LNPR event commit; removed after retained evidence read.',
  'Two bounded pre-query scheduling barriers on actual owned Mongo event models hold competing real policy reads before event commit; values/results remain native.',
  'A separate owned collection intentionally has no versioned identity index; no shared index/data changed.',
],limitations:['Synthetic initial camera/site/recognition inputs; no device/mTLS/human IAM/physical policy effects.',
  'Core authority only; Reports/contracts/actor aggregate unchanged and full R04 remains open.']};
const r=require('../lpr-effects/runtime.cjs'),apps=[],owners=[],connections=[];
const check=(name,actual)=>proof.checks.push({name,actual});
const bound=(p,name)=>r.deadline(p,name,15000);
function product(service,file){return r.product(service,file);}
const pairs=[['lpr','domains/lpr-recognition-materializer.service'],['lpr','domains/lpr-read.schemas'],['lpr','lpr.module'],
  ['lpr','domains/lpr-write.controller'],['lpr','domains/lpr-authority.service'],['lpr','domains/lpr-outbox.service'],['lpr','domains/lpr-outbox.schemas'],
  ['lpr','domains/lpr-tenant-purge.service'],['lpr','common/internal-tcp-client'],['lpr','auth/internal-auth'],
  ['topology','domains/topology/topology.service'],['topology','domains/topology/topology.controller'],['topology','services/cameras.service'],
  ['topology','services/sites.service'],['topology','models/camera.model'],['topology','models/site.model'],['alerts','http-rpc-exception.filter']];
function preflight(){
  const pins=JSON.parse(fs.readFileSync(path.join(dir,'R04-core-camera-after-reviewed-pins.json'),'utf8'));
  assert.deepEqual(Object.keys(pins).sort(),pairs.map(([s,f])=>'services/'+s+'/src/'+f+'.ts').sort());
  proof.sources=pairs.map(([s,f])=>{const source='services/'+s+'/src/'+f+'.ts',dist='services/'+s+'/dist/'+f+'.js';
    assert.equal(hash(source),pins[source],'source changed '+source);assert.ok(fs.statSync(path.join(root,dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,'stale '+dist);
    return {source,dist,sourceSha256:pins[source],distSha256:hash(dist)};});
  const freeze=JSON.parse(fs.readFileSync(path.join(dir,'R04-CORE-CAMERA-SOURCE-FREEZE.json'),'utf8'));
  for(const x of freeze.sources)assert.equal(hash(x.path),x.afterSha256);
  for(const x of freeze.frozen)assert.equal(hash(x.path),x.sha256);
  proof.harnessSha256=hash(path.relative(root,__filename));proof.helperSha256=hash(path.relative(root,path.join(dir,'../lpr-effects/runtime.cjs')));
}
function unchanged(){for(const x of proof.sources){assert.equal(hash(x.source),x.sourceSha256);assert.equal(hash(x.dist),x.distSha256);}}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function main(){let conn,cold;try{
  preflight();conn=await r.connection(dbName);cold=await r.connection(dbName);connections.push(conn,cold);
  const {createLprLnprEventSchema,createLprLooseSchema,LPR_POLICY_EVALUATION_INDEX}=product('lpr','domains/lpr-read.schemas');
  const {LprRecognitionMaterializer}=product('lpr','domains/lpr-recognition-materializer.service');
  const {LprAuthorityService}=product('lpr','domains/lpr-authority.service'),{LprOutboxService}=product('lpr','domains/lpr-outbox.service');
  const {LprWriteController}=product('lpr','domains/lpr-write.controller'),{LprOutboxEventSchema}=product('lpr','domains/lpr-outbox.schemas');
  const {TopologyDomainController}=product('topology','domains/topology/topology.controller'),{TopologyDomainService}=product('topology','domains/topology/topology.service');
  const {CamerasService}=product('topology','services/cameras.service'),{SitesService}=product('topology','services/sites.service');
  const sites=conn.model('CoreSite',product('topology','models/site.model').SiteSchema),cameras=conn.model('CoreCamera',product('topology','models/camera.model').CameraSchema);
  await Promise.all([sites,cameras].map(m=>m.createIndexes()));
  await sites.create([{tenantId,id:siteId,name:'Owned fixture'},{tenantId,id:'other-site',name:'Other fixture'},{tenantId:foreignTenant,id:siteId,name:'Foreign fixture'}]);
  await cameras.create([{tenantId,id:cameraId,cameraId:'local-owned',agentId,siteId,name:'Owned',rtspUrl:'rtsp://example.invalid/unused'},
    {tenantId,id:'other-registry',cameraId:'other-local',agentId,siteId:'other-site',name:'Other',rtspUrl:'rtsp://example.invalid/unused'},
    {tenantId,id:'ambig-a',cameraId:'ambiguous-local',agentId:'ambig-agent-a',siteId,name:'A',rtspUrl:'rtsp://example.invalid/unused'},
    {tenantId,id:'ambig-b',cameraId:'ambiguous-local',agentId:'ambig-agent-b',siteId,name:'B',rtspUrl:'rtsp://example.invalid/unused'},
    {tenantId:foreignTenant,id:'foreign-only',cameraId:'foreign-local',agentId:'foreign-agent',siteId,name:'Foreign',rtspUrl:'rtsp://example.invalid/unused'}]);
  const topo=await r.serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));apps.push(topo.app);
  process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(topo.port);
  function models(connection,eventSchema=createLprLnprEventSchema(),suffix=''){
    eventSchema.set('autoIndex',false);
    const loose=(name,collection)=>connection.models[name]??connection.model(name,createLprLooseSchema(),collection);
    return {recognitions:connection.model('CoreEvent'+suffix,eventSchema,'lnpr_events'),visits:loose('CoreVisit','lpr_visit_sessions'),
      policies:loose('CorePolicy','lpr_vehicle_policies'),purposes:loose('CorePurpose','lpr_purpose_catalog'),
      outbox:connection.models.CoreOutbox??connection.model('CoreOutbox',LprOutboxEventSchema,'lpr_outbox_events')};
  }
  const m=models(conn),cm=models(cold);
  await Promise.all([m.recognitions,m.visits,m.policies,m.outbox].map(model=>model.createCollection()));
  await Promise.all([m.recognitions,m.outbox].map(model=>model.createIndexes()));
  const index=(await m.recognitions.collection.indexes()).find(x=>x.name===LPR_POLICY_EVALUATION_INDEX);
  assert.equal(index.unique,true);assert.deepEqual(index.partialFilterExpression,{'policyEvaluation.schemaVersion':1});
  check('Actual native LNPR schema creates the versioned partial unique tenant/source identity index',{name:index.name,key:index.key,partial:index.partialFilterExpression});
  function owner(mm,policy=mm.policies){const materializer=new LprRecognitionMaterializer(mm.recognitions,mm.visits,policy),authority=new LprAuthorityService(mm.visits,mm.policies,mm.purposes);
    const outbox=new LprOutboxService(mm.outbox),controller=new LprWriteController(outbox,materializer,authority);const result={materializer,authority,controller};owners.push(result);return result;}
  const owned=owner(m),coldOwner=owner(cm),token=process.env.INTERNAL_SERVICE_TOKEN,ts=Date.now()-3600000;
  const input=(id,plate='PRIVATE99',extra={})=>({tenantId,internalToken:token,sourceEventId:id,idempotencyKey:'recognition:'+id,
    cameraId:'local-owned',agentId,plateText:plate,ts,...extra});
  const policy=async(plate,mode,id)=>owned.controller.upsertVehiclePolicy({tenantId,internalToken:token,idempotencyKey:randomUUID(),body:{plateText:plate,mode,...(id?{id}:{})}});
  const outcomes=[];
  for(const [i,mode]of ['log_only','monitor','restrict','auto_allow'].entries()){
    const plate='PRIVATE'+i,configured=await policy(plate,mode),id='mode-'+mode;
    await owned.controller.ingestRecognition(input(id,plate,{policyEvaluation:{schemaVersion:1,policyStatus:'spoof',evaluatedAt:'1900-01-01T00:00:00.000Z'}}));
    const row=await cm.recognitions.findOne({tenantId,sourceEventId:id}).lean();assert.equal(row.policyEvaluation.policyStatus,mode);assert.equal(row.policyEvaluation.policyId,configured.id);
    assert.equal(row.policyEvaluation.outcome,'matched');assert.equal(row.ts,ts);assert.equal(row.cameraId,cameraId);assert.equal(row.siteId,siteId);
    assert.equal(row.policyEvaluation.basis,'current_policy_at_first_recognition_commit');assert.ok(Date.parse(row.policyEvaluation.evaluatedAt)>ts);
    outcomes.push({mode,sourceEventId:id,evaluationSha256:sha(JSON.stringify(row.policyEvaluation))});
  }
  await owned.controller.ingestRecognition(input('no-match','NO_MATCH'));const noMatch=await cm.recognitions.findOne({sourceEventId:'no-match',tenantId}).lean();
  assert.equal(noMatch.policyEvaluation.outcome,'no_match');assert.equal(noMatch.policyEvaluation.policyStatus,'unconfigured');assert.equal(noMatch.policyEvaluation.policyId,undefined);
  check('Four actual supported policy modes and successful no-match commit owner snapshots; supplied evidence is ignored, source time unchanged and native canonical scope retained',{outcomes,noMatch:noMatch.policyEvaluation.outcome});
  const first=await policy('FAULT99','monitor'),faultId='event-commit-visit-failure';
  await conn.db.command({collMod:'lpr_visit_sessions',validator:{id:{$ne:faultId}},validationLevel:'strict',validationAction:'error'});
  await assert.rejects(owned.controller.ingestRecognition(input(faultId,'FAULT99')));
  const committed=await cm.recognitions.findOne({tenantId,sourceEventId:faultId}).lean(),before=JSON.stringify(committed);assert.ok(committed);assert.equal(await cm.visits.countDocuments({tenantId,id:faultId}),0);
  await conn.db.command({collMod:'lpr_visit_sessions',validator:{}});await policy('FAULT99','restrict',first.id);
  const repaired=await owned.controller.ingestRecognition(input(faultId,'FAULT99'));assert.equal(repaired.materialized.lnprUpserted,0);
  assert.equal(JSON.stringify(await cm.recognitions.findOne({tenantId,sourceEventId:faultId}).lean()),before);
  const visit=await cm.visits.findOne({tenantId,id:faultId}).lean();assert.equal(visit.policyStatus,'monitor');assert.equal(visit.policyId,first.id);
  check('Actual Mongo visit validator failure occurs after event commit; policy mutation and supported retry repair from original durable snapshot',{eventSha256:sha(before),visitMode:visit.policyStatus});
  const pendingA=deferred(),pendingB=deferred(),releaseA=deferred(),releaseB=deferred(),raceId='race-first-commit';
  function raceSchema(entered,release){const schema=createLprLnprEventSchema();schema.pre('findOneAndUpdate',async function(){
    if(this.getQuery().sourceEventId===raceId){entered.resolve();await bound(release.promise,'owned-race-barrier');}});return schema;}
  const ra=owner(models(conn,raceSchema(pendingA,releaseA),'RaceA')),rb=owner(models(conn,raceSchema(pendingB,releaseB),'RaceB'));
  const rp=await policy('RACE99','monitor');const a=ra.controller.ingestRecognition(input(raceId,'RACE99'));await bound(pendingA.promise,'candidate-A-read');
  await policy('RACE99','restrict',rp.id);const b=rb.controller.ingestRecognition(input(raceId,'RACE99'));await bound(pendingB.promise,'candidate-B-read');
  releaseB.resolve();const winnerReply=await b;releaseA.resolve();const loserReply=await a;
  const winner=await cm.recognitions.findOne({tenantId,sourceEventId:raceId}).lean();assert.equal(winner.policyEvaluation.policyStatus,'restrict');
  assert.equal(winnerReply.materialized.lnprUpserted,1);assert.equal(loserReply.materialized.lnprUpserted,0);assert.equal(await cm.recognitions.countDocuments({tenantId,sourceEventId:raceId}),1);
  assert.equal((await cm.visits.findOne({tenantId,id:raceId}).lean()).policyStatus,'restrict');
  check('Two real policy candidates race against actual Mongo partial uniqueness; first successful event commit wins and both visits use the persisted winner',{winnerMode:'restrict',events:1,winnerUpserts:1,loserUpserts:0});
  const concurrentId='concurrent-same-input';
  const concurrent=await Promise.all(Array.from({length:12},()=>owned.materializer.materialize(input(concurrentId,'RACE99'))));
  assert.equal(concurrent.reduce((n,x)=>n+x.lnprUpserted,0),1);assert.equal(await cm.recognitions.countDocuments({tenantId,sourceEventId:concurrentId}),1);
  assert.equal(await cm.visits.countDocuments({tenantId,sourceEventId:concurrentId}),1);
  check('Twelve actual concurrent core calls yield one event identity and one winner-based visit projection',{calls:12,eventCommits:1,visits:1});
  const baseline=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  await assert.rejects(owned.controller.ingestRecognition(input(raceId,'RACE99',{ts:ts+1})),/conflicts/);
  await assert.rejects(owned.controller.ingestRecognition(input('site-conflict','NO_MATCH',{siteId:'wrong-site'})),/conflicts/);
  await assert.rejects(owned.controller.ingestRecognition(input('ambiguous','NO_MATCH',{cameraId:'ambiguous-local',agentId:undefined})),/ambiguous/);
  await assert.rejects(owned.controller.ingestRecognition(input('foreign-camera','NO_MATCH',{cameraId:'foreign-only',agentId:undefined})),/missing/);
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),baseline);
  check('Source-ID conflict, wrong site, ambiguous alias and foreign camera refuse attributed evaluation without changing durable recognition evidence',{refused:4});
  const unwired=new LprRecognitionMaterializer(m.recognitions,m.visits,undefined);owners.push({materializer:unwired});
  await assert.rejects(unwired.materialize(input('unwired')),/not wired/);assert.equal(await cm.recognitions.countDocuments({sourceEventId:'unwired'}),0);
  const isolatedSchema=createLprLnprEventSchema();isolatedSchema.set('autoIndex',false);const missing=conn.model('CoreMissingIndex',isolatedSchema,'r04_owned_missing_index');await missing.createCollection();
  const missingOwner=new LprRecognitionMaterializer(missing,m.visits,m.policies);owners.push({materializer:missingOwner});
  await assert.rejects(missingOwner.materialize(input('missing-index')),/index is unavailable/);assert.equal(await missing.countDocuments({}),0);
  const realPort=process.env.TOPOLOGY_SERVICE_PORT;process.env.TOPOLOGY_SERVICE_PORT=String(await require('../ai-sync/runtime.cjs').freePort());
  const transportUnavailable=new LprRecognitionMaterializer(m.recognitions,m.visits,m.policies);owners.push({materializer:transportUnavailable});process.env.TOPOLOGY_SERVICE_PORT=realPort;
  await assert.rejects(transportUnavailable.materialize(input('topology-unavailable')));assert.equal(await cm.recognitions.countDocuments({sourceEventId:'topology-unavailable'}),0);
  check('Actual missing version index, missing policy owner and unserved native Topology transport never become successful no-match evidence',{refused:3});
  const legacyId='declared-initial-legacy';await m.recognitions.collection.insertOne({tenantId,sourceEventId:legacyId,ts,cameraId,agentId,siteId,plateText:'LEGACY99',normalizedPlateText:'LEGACY99'});
  const legacyBefore=JSON.stringify(await cm.recognitions.findOne({tenantId,sourceEventId:legacyId}).lean());await policy('LEGACY99','monitor');
  await owned.controller.ingestRecognition(input(legacyId,'LEGACY99',{cameraId,siteId}));
  assert.equal(JSON.stringify(await cm.recognitions.findOne({tenantId,sourceEventId:legacyId}).lean()),legacyBefore);
  assert.equal((await cm.recognitions.findOne({tenantId,sourceEventId:legacyId}).lean()).policyEvaluation,undefined);
  const eventBeforeRebuild=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  await owned.controller.deleteVehiclePolicy({tenantId,internalToken:token,id:first.id,idempotencyKey:randomUUID()});
  await owned.controller.rebuildVisitSessions({tenantId,internalToken:token,idempotencyKey:randomUUID(),cameraId,clearExisting:true});
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),eventBeforeRebuild);
  assert.equal((await cm.visits.findOne({tenantId,id:faultId}).lean()).policyStatus,'monitor');assert.equal((await cm.visits.findOne({tenantId,id:raceId}).lean()).policyStatus,'restrict');
  assert.equal((await cm.recognitions.findOne({tenantId,sourceEventId:legacyId}).lean()).policyEvaluation,undefined);
  check('Owned scoped rebuild after policy mutation/deletion preserves original v1 evaluations and readonly legacy rows never gain snapshots',{snapshotSha256:sha(eventBeforeRebuild),legacySha256:sha(legacyBefore)});
  const coldReplay=await coldOwner.controller.ingestRecognition(input(faultId,'FAULT99'));assert.equal(coldReplay.materialized.lnprUpserted,0);
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),eventBeforeRebuild);
  check('Independent cold Mongo owner replay preserves the whole retained event set and first evaluation',{snapshotSha256:sha(eventBeforeRebuild)});

  // Additive exact capacity and ambiguity oracles; all original nine core checks above remain.
  await cameras.insertMany(Array.from({length:801},(_,i)=>({tenantId,id:'unrelated-'+i,cameraId:'local-unrelated-'+i,agentId,siteId,name:'Unrelated '+i,rtspUrl:'rtsp://example.invalid/unused'})));
  for(const [id,extra]of [['large-local-agent',{}],['large-canonical-agentless',{cameraId,agentId:undefined}],['large-local-agentless',{agentId:undefined}],['large-canonical-agent',{cameraId}]]){
    const result=await owned.controller.ingestRecognition(input(id,'CAPACITY99',extra));assert.equal(result.materialized.lnprUpserted,1);
    const row=await cm.recognitions.findOne({tenantId,sourceEventId:id}).lean();assert.equal(row.cameraId,cameraId);assert.equal(row.agentId,agentId);assert.equal(row.siteId,siteId);assert.equal(row.policyEvaluation.outcome,'no_match');
  }
  check('Over 800 unrelated cameras do not affect four exact native local/canonical and agent-present/absent recognition forms',{unrelatedCameras:801,committed:4});
  const exactBefore=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  for(const [id,extra]of [['exact-missing',{cameraId:'missing-local'}],['exact-foreign',{cameraId:'foreign-only',agentId:undefined}],['exact-wrong-agent',{agentId:'wrong-agent'}],['exact-ambiguous-local',{cameraId:'ambiguous-local',agentId:undefined}],['exact-wrong-site',{siteId:'other-site'}]]){
    await assert.rejects(owned.controller.ingestRecognition(input(id,'CAPACITY99',extra)),/missing|ambiguous|conflicts/);
  }
  await cameras.create({tenantId,id:'canonical-local-collision',cameraId,agentId,siteId,name:'Collision',rtspUrl:'rtsp://example.invalid/unused'});
  await assert.rejects(owned.controller.ingestRecognition(input('exact-cross-collision','CAPACITY99',{cameraId})),/ambiguous/);
  await cameras.collection.insertOne({tenantId,id:'malformed-exact',cameraId:'malformed-local',agentId,siteId:'',name:'Declared malformed initial control'});
  await assert.rejects(owned.controller.ingestRecognition(input('exact-malformed','CAPACITY99',{cameraId:'malformed-local'})),/malformed/);
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),exactBefore);
  check('Exact lookup rejects missing, foreign, wrong agent/site, true local and canonical/local collision, and malformed authority without committing evidence',{refused:7,retainedSha256:sha(exactBefore)});
  unchanged();proof.status='passed';
}catch(error){proof.status='failed';proof.failure=r.safeError(error);process.exitCode=1;}
finally{for(const owner of owners.reverse()){owner.materializer?.onModuleDestroy();owner.authority?.onModuleDestroy();}
  for(const app of apps.reverse())await bound(app.close(),'close-native-owner');for(const connection of connections.reverse())await connection.close();
  proof.cleanup={ownedAppsClosed:apps.length,ownerInstancesClosed:owners.length,mongoConnectionsClosed:connections.length};proof.finishedAt=new Date().toISOString();
  fs.writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({status:proof.status,checks:proof.checks.length,receipt:path.relative(root,receipt),failure:proof.failure}));}}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});

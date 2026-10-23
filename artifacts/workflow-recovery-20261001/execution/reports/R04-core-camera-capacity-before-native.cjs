'use strict';
// Real owner code/Mongo/Topology; isolated initial rows and bounded Mongo scheduling/validator faults only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash,randomUUID}=require('node:crypto');
const root=process.cwd(),dir=__dirname,runId=randomUUID(),started=new Date().toISOString(),dbName='workflow_r04_core_'+runId.replaceAll('-','');
const tenantId='core-'+runId,foreignTenant='foreign-'+runId,siteId='owned-site',cameraId='registry-owned',agentId='agent-owned';
const prefix='R04-core-camera-capacity-'+started.replaceAll(':','-')+'-'+runId,receipt=path.join(dir,prefix+'.json');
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
  const pins=JSON.parse(fs.readFileSync(path.join(dir,'R04-core-native-reviewed-pins.json'),'utf8'));
  assert.deepEqual(Object.keys(pins).sort(),pairs.map(([s,f])=>'services/'+s+'/src/'+f+'.ts').sort());
  proof.sources=pairs.map(([s,f])=>{const source='services/'+s+'/src/'+f+'.ts',dist='services/'+s+'/dist/'+f+'.js';
    assert.equal(hash(source),pins[source],'source changed '+source);assert.ok(fs.statSync(path.join(root,dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,'stale '+dist);
    return {source,dist,sourceSha256:pins[source],distSha256:hash(dist)};});
  const freeze=JSON.parse(fs.readFileSync(path.join(dir,'R04-CORE-SOURCE-FREEZE.json'),'utf8'));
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

  const before = await owned.controller.ingestRecognition(input('small-local','CAPACITY99'));
  const canonicalBefore = await owned.controller.ingestRecognition(input('small-canonical','CAPACITY99',{cameraId,agentId:undefined}));
  assert.equal(before.materialized.lnprUpserted,1); assert.equal(canonicalBefore.materialized.lnprUpserted,1);
  check('Actual native small-inventory local and canonical recognition controls commit successfully', {local:true,canonical:true});
  await cameras.insertMany(Array.from({length:801},(_,i)=>({tenantId,id:'unrelated-'+i,cameraId:'local-unrelated-'+i,agentId,siteId,name:'Unrelated '+i,rtspUrl:'rtsp://example.invalid/unused'})));
  const prior=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  const failures=[];
  for (const [id,extra] of [['large-local',{}],['large-canonical',{cameraId,agentId:undefined}]]) {
    try {await owned.controller.ingestRecognition(input(id,'CAPACITY99',extra));throw new Error('Expected reproduced capacity rejection');}
    catch(error) {assert.match(error.message,/enumeration is truncated/);failures.push({id,message:error.message});}
  }
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),prior);
  check('Unrelated inventory above 800 incorrectly refuses both valid local-agent and canonical-agentless native recognitions without committing evidence',{unrelatedCameras:801,failures,retainedSha256:sha(prior)});
  unchanged(); throw new Error('Reproduced ingestion capacity defect: unrelated camera inventory prevents exact valid recognition resolution');
}catch(error){proof.status='failed';proof.failure=r.safeError(error);process.exitCode=1;}
finally{for(const owner of owners.reverse()){owner.materializer?.onModuleDestroy();owner.authority?.onModuleDestroy();}
  for(const app of apps.reverse())await bound(app.close(),'close-native-owner');for(const connection of connections.reverse())await connection.close();
  proof.cleanup={ownedAppsClosed:apps.length,ownerInstancesClosed:owners.length,mongoConnectionsClosed:connections.length};proof.finishedAt=new Date().toISOString();
  fs.writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({status:proof.status,checks:proof.checks.length,receipt:path.relative(root,receipt),failure:proof.failure}));}}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});

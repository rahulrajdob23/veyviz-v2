'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {PublisherError,initialState,validateState,prepareTick,deliverPending,attachHttpCrossing,validateCrossingReply,
  validateAssociation,selectSnapshot,applyChanges,syncConfiguration,readinessReport,machineRequest}=require('./local-mock-publisher.cjs');
// Cloud qualification builds both owner contract packages before running this client suite.
const {ExactCrossingObservationV1Schema,ExactCrossingObservationReceiptV1Schema}=require('../../../libs/shared/dist/domain/exact-crossing-observation');
const {AiConfigurationAppliedRequestSchema,AiAssignmentReadinessSchema}=require('../../../libs/contracts/dist/ai-wakeup-v1');
const start='2026-10-29T12:00:00.000Z';
const config=()=>({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',
  zoneId:'kgf-studio-entrance',publisherId:'local-mock',publisherGeneration:'gen_mock',doorId:'gated-dashboard-demo-door',
  sourceStream:'tenant:gated-community:publisher:redis_mock:analytics:footfall',startAt:start,openingBalance:10,
  httpsEndpoint:'https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2'});
const association=()=>({tenantId:'gated-community',serviceClientId:'local-mock',connectorAgentId:'kgf-studio',associationVersion:1,enabled:true});
function projection(seq=6){
  const scope={tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',calibrationVersion:1};
  return {...scope,projectionSeq:seq,rules:[],bindings:[
    {...scope,geometryId:'gated-dashboard-demo-area',measurementBindingId:'occupancy',bindingRevisionId:'occupancy-v'+seq,
      bindingHash:'sha256:'+'a'.repeat(64),enabled:true,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,measurementKind:'occupancy',objectClass:'person',intent:'count_zone'},
    {...scope,geometryId:'gated-dashboard-demo-door',measurementBindingId:'crossings',bindingRevisionId:'crossings-v'+seq,
      bindingHash:'sha256:'+'b'.repeat(64),enabled:true,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,measurementKind:'line_crossing',objectClass:'person',intent:'entry_line'}],
    geometries:[{...scope,geometryId:'gated-dashboard-demo-door',geometryRevisionId:'line-v1',geometryType:'line',points:[{x:.1,y:.5},{x:.9,y:.5}]}],
    geometryRevisionIdByMeasurementBindingId:{crossings:'line-v1'}};
}
function snapshot(seq=6,cursor='10'){
  const c=config();
  return {data:{nextCursor:cursor,sites:[{id:c.siteId,status:'active'}],cameras:[{id:c.registryId,cameraId:c.cameraId,agentId:c.agentId,siteId:c.siteId,permitted:true}],
    cameraCalibrations:[{id:'published-1',tenantId:c.tenantId,registryId:c.registryId,cameraId:c.cameraId,agentId:c.agentId,siteId:c.siteId,
      status:'published',calibrationVersion:1,entranceLines:[{id:c.doorId,enabled:true,points:[{x:.1,y:.5},{x:.9,y:.5}]}],measurementConfigProjection:projection(seq)}]}};
}
const receipt=body=>({data:{contractVersion:'analytics.crossing-observation.receipt.v1',status:'accepted',sourceEventId:body.sourceEventId,
  registryId:body.registryId,boundaryId:body.boundaryId,observationSequence:body.observationSequence,observedAt:body.observedAt,completeThrough:body.progress.completeThrough}});
function requests(options={}){
  const calls=[];
  const request=async(method,url,body)=>{
    calls.push({method,url,body:structuredClone(body)});
    if(url.endsWith('/association'))return association();
    if(url.includes('/snapshot?'))return options.snapshot??snapshot();
    if(url.includes('/changes?'))return options.changes?.(url)??{data:{changes:[],nextCursor:'10'}};
    if(url.endsWith('/applied'))return {accepted:true,idempotent:false};
    throw new Error('Unexpected test request');
  };
  return {request,calls};
}

test('fetches actual machine snapshot, persists selected configuration before applied ACK and sends no result first',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),saved=[],io=requests();
  const p=await syncConfiguration(c,s,x=>saved.push(structuredClone(x)),async(method,url,body)=>{
    if(url.endsWith('/applied')){assert.equal(saved.at(-1).sync.appliedAcknowledged,false);assert.equal(saved.at(-1).sync.cursor,'10');}
    return io.request(method,url,body);
  },Date.parse(start));
  assert.deepEqual(p,projection());assert.equal(s.sync.appliedAcknowledged,true);
  assert.deepEqual(io.calls.map(c=>c.url),['/api/topology/ai-sync/association','/api/topology/snapshot?includeMeasurementConfig=true','/api/topology/ai-sync/applied']);
  assert.equal(io.calls.at(-1).body.serviceClientId,c.publisherId);assert.equal(io.calls.at(-1).body.family,'topology');
  assert.equal(s.sequence,0);assert.equal(s.pending,null);
});

test('requires current enabled association and refuses missing purposes/auth rather than granting them',async()=>{
  for(const update of [{enabled:false},{tenantId:'foreign'},{serviceClientId:'another'},{connectorAgentId:'foreign'},{associationVersion:0}])
    assert.throws(()=>validateAssociation(config(),{...association(),...update}),{code:'sync_association_invalid'});
  const s=initialState(config(),projection(),Date.parse(start));
  await assert.rejects(syncConfiguration(config(),s,()=>{},async()=>{throw new PublisherError('sync_authorization_rejected');}),{code:'sync_authorization_rejected'});
  assert.equal(s.sync,undefined);
});

test('unknown applied ACK retains the fetched revision and retries its identical report before any result',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),io=requests(),bodies=[];let first=true;
  const request=async(method,url,body)=>{
    if(url.endsWith('/applied')){bodies.push(structuredClone(body));if(first){first=false;throw new PublisherError('sync_temporarily_unavailable',true);}}
    return io.request(method,url,body);
  };
  await assert.rejects(syncConfiguration(c,s,()=>{},request,Date.parse(start)),{code:'sync_temporarily_unavailable'});
  assert.equal(s.sync.appliedAcknowledged,false);assert.equal(s.sequence,0);
  await syncConfiguration(c,s,()=>{},request,Date.parse(start)+1000);
  assert.deepEqual(bodies[0],bodies[1]);assert.equal(s.sync.appliedAcknowledged,true);
  assert.equal(io.calls.filter(c=>c.url.includes('/snapshot?')).length,1);
});

test('replays an unknown applied revision before fetching a newer configuration',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),io=requests();
  await assert.rejects(syncConfiguration(c,s,()=>{},async(method,url,body)=>{
    if(url.endsWith('/applied'))throw new PublisherError('sync_timeout',true);
    return io.request(method,url,body);
  }),{code:'sync_timeout'});
  const original=structuredClone(s.sync.appliedBody),order=[];
  await syncConfiguration(c,s,()=>{},async(method,url,body)=>{
    order.push({url,body:structuredClone(body)});
    if(url.includes('/changes?'))return {data:{nextCursor:'11',changes:[{cursor:'11',entityType:'cameraCalibration',
      entityId:'published-1',payload:snapshot(7).data.cameraCalibrations[0]}]}};
    return io.request(method,url,body);
  });
  assert.deepEqual(order[1].body,original);assert.ok(order[1].url.endsWith('/applied'));
  assert.ok(order[2].url.includes('/changes?'));assert.equal(s.sync.projection.projectionSeq,7);
});

test('HTTPS fallback derives only camera routing from fetched scope when current association has no connector binding',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),io=requests();
  const request=async(method,url,body)=>{
    if(url.endsWith('/association')){const a=association();delete a.connectorAgentId;return a;}
    return io.request(method,url,body);
  };
  await syncConfiguration(c,s,()=>{},request,Date.parse(start));
  assert.equal(s.sync.association.connectorAgentId,undefined);
  assert.equal(s.sync.appliedBody.connectorAgentId,c.agentId);
  const report=readinessReport(s,Date.parse(start));
  assert.equal(report.association.connectorAgentId,c.agentId);
  assert.equal(report.mqttSubscription.state,'unknown');assert.equal(report.connector.state,'unknown');
  assert.equal(report.effectiveMode,'https_fallback');
});

test('refuses occupancy-only, disabled, ambiguous, foreign and unpublished source configuration',()=>{
  const changes=[s=>s.data.cameraCalibrations[0].measurementConfigProjection.bindings.pop(),
    s=>s.data.cameraCalibrations[0].measurementConfigProjection.bindings[1].enabled=false,
    s=>s.data.cameraCalibrations[0].measurementConfigProjection.bindings.push({...s.data.cameraCalibrations[0].measurementConfigProjection.bindings[1]}),
    s=>s.data.cameraCalibrations[0].measurementConfigProjection.bindings[1].tenantId='foreign',
    s=>s.data.cameraCalibrations[0].status='draft',s=>s.data.cameras[0].siteId='foreign',
    s=>s.data.sites[0].status='archived',s=>s.data.cameraCalibrations[0].entranceLines=[]];
  for(const change of changes){const s=snapshot();change(s);assert.throws(()=>selectSnapshot(config(),s));}
});

test('follows every change page and applies only its approved published camera',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),io=requests();
  await syncConfiguration(c,s,()=>{},io.request,Date.parse(start));
  let pages=0;
  const update=requests({changes:()=>++pages===1?{data:{changes:Array.from({length:100},(_,i)=>({cursor:String(11+i),entityType:'camera',entityId:'other-camera',payload:{id:'other-camera'}})),nextCursor:'110'}}:
    {data:{changes:[{cursor:'111',entityType:'cameraCalibration',entityId:'published-1',payload:snapshot(7).data.cameraCalibrations[0]}],nextCursor:'111'}}});
  await syncConfiguration(c,s,()=>{},update.request,Date.parse(start)+1000);
  assert.equal(pages,2);assert.equal(s.sync.cursor,'111');assert.equal(s.sync.projection.projectionSeq,7);
  assert.equal(s.configurationHistory.length,1);assert.equal(s.sequence,0);
});

test('expired sync cursor forces authenticated snapshot and backward or nonprogressing pages fail closed',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start));
  await syncConfiguration(c,s,()=>{},requests().request,Date.parse(start));
  const io=requests({snapshot:snapshot(7,'30'),changes:()=>{throw new PublisherError('sync_cursor_expired');}});
  await syncConfiguration(c,s,()=>{},io.request,Date.parse(start)+1000);
  assert.ok(io.calls.some(c=>c.url.includes('/snapshot?')));assert.equal(s.sync.cursor,'30');
  for(const page of [{nextCursor:'29',changes:[]},{nextCursor:'30',changes:[{cursor:'30'}]}])
    assert.throws(()=>applyChanges(c,{selected:s.sync.selected,cursor:'30'},page),{code:'sync_changes_invalid'});
});

test('an expired applied cursor retains its WAL and forces a new snapshot instead of replaying forever',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start)),io=requests();
  await assert.rejects(syncConfiguration(c,s,()=>{},async(method,url,body)=>{
    if(url.endsWith('/applied'))throw new PublisherError('sync_cursor_expired');
    return io.request(method,url,body);
  }),error=>error.code==='sync_cursor_expired'&&error.retryable);
  assert.equal(s.sync.forceSnapshot,true);assert.equal(s.sync.appliedAcknowledged,false);assert.equal(s.sequence,0);
  const recovered=requests({snapshot:snapshot(7,'30')});
  await syncConfiguration(c,s,()=>{},recovered.request);
  assert.equal(recovered.calls[1].url,'/api/topology/snapshot?includeMeasurementConfig=true');
  assert.equal(s.sync.appliedAcknowledged,true);assert.equal(s.sync.cursor,'30');
});

test('changed revision with a pending event cannot rewrite immutable WAL or cross under a new issued tuple',async()=>{
  const c=config(),s=initialState(c,projection(),Date.parse(start));
  await syncConfiguration(c,s,()=>{},requests().request,Date.parse(start));
  prepareTick(c,projection(),s,Date.parse(start)+10000,{entries:2,exits:1});attachHttpCrossing(c,projection(),s);
  const original=structuredClone(s.pending);
  const io=requests({changes:()=>({data:{nextCursor:'11',changes:[{cursor:'11',entityType:'cameraCalibration',entityId:'published-1',payload:snapshot(7).data.cameraCalibrations[0]}]}})});
  await assert.rejects(syncConfiguration(c,s,()=>{},io.request),{code:'pending_configuration_change_requires_review'});
  assert.deepEqual(s.pending,original);assert.equal(s.sync.projection.projectionSeq,6);
  assert.throws(()=>attachHttpCrossing(c,projection(7),s),{code:'pending_crossing_configuration_changed'});
});

test('HTTP crossing preserves zero and source identity, excludes claimed authority, and validates every receipt correlation',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:1});
  const original=structuredClone(s.pending.footfall),body=attachHttpCrossing(c,p,s);
  assert.equal(body.sourceEventId,original.data[0].sourceEventId);assert.equal(body.entryDelta,0);assert.equal(body.exitDelta,1);
  assert.equal(body.geometryRevisionId,'line-v1');assert.equal(body.bindingRevisionId,'crossings-v6');
  for(const field of ['tenantId','publisherId','publisherGeneration','sourceStream','source_message_id'])assert.equal(body[field],undefined);
  validateCrossingReply(body,receipt(body));
  for(const [field,value]of [['sourceEventId','other'],['registryId','other'],['boundaryId','other'],['observationSequence',2],['observedAt',start],['completeThrough',start],['status','duplicate']]){
    const reply=receipt(body);reply.data[field]=value;assert.throws(()=>validateCrossingReply(body,reply));
  }
  assert.deepEqual(s.pending.footfall,original);
  const zeroConfig={...c,openingBalance:0},zero=initialState(zeroConfig,p,Date.parse(start));
  prepareTick(zeroConfig,p,zero,Date.parse(start)+10000,{entries:0,exits:0});
  const zeroBody=attachHttpCrossing(zeroConfig,p,zero);
  assert.equal(zero.pending.frame.observations[0].occupancy,0);
  assert.equal(zeroBody.entryDelta,0);assert.equal(zeroBody.exitDelta,0);
  assert.equal(zeroBody.progress.completeThrough,zero.pending.through);
  ExactCrossingObservationV1Schema.parse(zeroBody);
});

test('generated crossing, receipt, applied ACK and truthful readiness match the actual shared receiver contracts',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  await syncConfiguration(c,s,()=>{},requests().request,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:1});
  const body=attachHttpCrossing(c,p,s);
  assert.deepEqual(ExactCrossingObservationV1Schema.parse(body),body);
  assert.deepEqual(ExactCrossingObservationReceiptV1Schema.parse(receipt(body).data),receipt(body).data);
  assert.deepEqual(AiConfigurationAppliedRequestSchema.parse(s.sync.appliedBody),s.sync.appliedBody);
  const readiness=readinessReport(s,Date.parse(start)+10000);
  assert.deepEqual(AiAssignmentReadinessSchema.parse(readiness),readiness);
});

test('unknown HTTP owner ACK retries identical crossing and ignores obsolete Redis acknowledgement',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:1,exits:0});s.pending.redisAcknowledged=true;
  const body=structuredClone(attachHttpCrossing(c,p,s));let disk=structuredClone(s),calls=0,measurement=0;
  const transport={measurement:async()=>{measurement++;return {result:'accepted'};},crossing:async value=>{
    assert.deepEqual(value,body);if(++calls===1)throw new PublisherError('crossing_timeout',true);return validateCrossingReply(value,receipt(value));
  }};
  await assert.rejects(deliverPending(s,x=>{disk=structuredClone(x);},transport),{code:'crossing_timeout'});
  assert.equal(disk.pending.crossingAcknowledged,false);assert.equal(disk.sequence,0);
  await deliverPending(disk,()=>{},transport);
  assert.equal(calls,2);assert.equal(measurement,1);assert.equal(disk.sequence,1);
  assert.equal(disk.lastHttpResult.crossingReceipt.sourceEventId,body.sourceEventId);
  validateState(c,p,disk);
});

test('readiness never invents physical camera or MQTT health for an HTTPS simulated source',async()=>{
  const s=initialState(config(),projection(),Date.parse(start));await syncConfiguration(config(),s,()=>{},requests().request,Date.parse(start));
  const report=readinessReport(s,Date.parse(start)+1000);
  assert.equal(report.effectiveMode,'https_fallback');assert.equal(report.cameraInput.state,'unavailable');
  for(const key of ['connector','mqttSubscription','localRelay','evidence'])assert.notEqual(report[key].state,'ready');
  assert.equal(report.appliedConfiguration.state,'ready');assert.equal(report.result.state,'unknown');
});

function httpsFixture(status,reply,seen){
  return (url,options,callback)=>{
    const request=new EventEmitter();request.setTimeout=()=>{};request.destroy=error=>request.emit('error',error);
    request.end=body=>{seen.push({url:String(url),options,body:body?JSON.parse(body):undefined});queueMicrotask(()=>{
      const response=new EventEmitter();response.statusCode=status;response.destroy=()=>{};callback(response);
      response.emit('data',Buffer.from(JSON.stringify(reply)));response.emit('end');
    });};return request;
  };
}
test('real HTTPS helper retains mTLS verification and handles accepted, forbidden, retryable and expired-cursor responses',async()=>{
  const seen=[],credentials={cert:'test-cert',key:'encrypted-test-key',passphrase:'test-passphrase'};
  const result=await machineRequest(config(),credentials,'POST','/api/topology/crossing-observations/v1',{example:true},httpsFixture(201,{data:{status:'accepted'}},seen));
  assert.equal(result.data.status,'accepted');assert.equal(seen[0].url,'https://ingest-staging.veyviz.com/ingest-api/api/topology/crossing-observations/v1');
  assert.equal(seen[0].options.cert,credentials.cert);assert.equal(seen[0].options.rejectUnauthorized,true);assert.equal(seen[0].options.minVersion,'TLSv1.2');
  for(const [status,path,code,retryable]of [[403,'/api/topology/ai-sync/association','sync_authorization_rejected',false],
    [503,'/api/topology/crossing-observations/v1','crossing_temporarily_unavailable',true],
    [410,'/api/topology/changes?after=1','sync_cursor_expired',false],
    [410,'/api/topology/ai-sync/applied','sync_cursor_expired',false]]){
    await assert.rejects(machineRequest(config(),credentials,'GET',path,undefined,httpsFixture(status,{},[])),error=>error.code===code&&error.retryable===retryable);
  }
  assert.throws(()=>machineRequest({...config(),httpsEndpoint:'https://attacker.invalid/'},credentials,'GET','/api/topology/snapshot',undefined,httpsFixture(200,{},[])),{code:'machine_target_invalid'});
});

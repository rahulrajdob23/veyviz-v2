'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PublisherError,validateConfig,validateProjection,initialState,validateState,prepareTick,deliverPending,crossingAssignment,classifyFailure,validateMeasurementReply,addGap}=require('./local-mock-publisher.cjs');
const start='2026-10-29T12:00:00.000Z';
const config=()=>({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',zoneId:'kgf-studio-entrance',
  publisherId:'local-mock',publisherGeneration:'gen_mock',doorId:'gated-dashboard-demo-door',sourceStream:'tenant:gated-community:publisher:redis_mock:analytics:footfall',
  httpsEndpoint:'https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2',certificatePath:'C:/secure/mock/client.crt.pem',encryptedKeyPath:'C:/secure/mock/client.key.pem',
  keyPassphraseDpapiPath:'C:/secure/mock/client.passphrase.dpapi',projectionPath:'C:/secure/mock/projection.json',statePath:'C:/secure/mock/state.json',startAt:start,openingBalance:10,
  redis:{host:'veyviz-staging-redis-publisher.tail4507f4.ts.net',port:16379,username:'redis_mock',db:0,passwordDpapiPath:'C:/secure/mock/redis.password.dpapi',caCertificatePath:'C:/secure/mock/redis.ca.pem'}});
const projection=()=>({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',calibrationVersion:1,projectionSeq:3,rules:[],
  bindings:[{tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',calibrationVersion:1,geometryId:'gated-dashboard-demo-area',
    measurementBindingId:'gated-dashboard-demo-occupancy',bindingRevisionId:'binding-v3',bindingHash:'sha256:'+'a'.repeat(64),enabled:true,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,
    measurementKind:'occupancy',objectClass:'person',intent:'count_zone'}]});

test('fixed staging tenant/camera, protected paths and transport authorities cannot drift',()=>{
  validateConfig(config());
  for(const mutate of [c=>c.tenantId='other',c=>c.registryId='other',c=>c.httpsEndpoint='https://staging.veyviz.com/api/topology/measurement-frames/v2',
    c=>c.httpsEndpoint='https://ingest-staging.veyviz.com/api/topology/measurement-frames/v2',c=>c.redis.db=1,c=>c.sourceStream='analytics:footfall',c=>c.redis.host='example.com',c=>c.encryptedKeyPath='C:/temp/key',c=>c.statePath='C:/secure/../temp/state']) {
    const c=config();mutate(c);assert.throws(()=>validateConfig(c));
  }
});
test('only one approved person occupancy binding with complete issued correlation is published',()=>{
  validateProjection(config(),projection());
  for(const mutate of [p=>p.tenantId='other',p=>p.bindings[0].bindingHash='bad',p=>p.bindings.push({...p.bindings[0]}),p=>p.rules.push({enabled:true}),p=>p.bindings[0].historyAnalyticsEnabled=false]){
    const p=projection();mutate(p);assert.throws(()=>validateProjection(config(),p));
  }
});
test('samples carry canonical V2 and exact publisher data without forged bridge stamps',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const tick=prepareTick(c,p,s,Date.parse(start)+10000,{entries:3,exits:1});
  assert.equal(tick.value,12);assert.equal(tick.frame.observations[0].bindingHash,p.bindings[0].bindingHash);
  assert.equal(tick.frame.projectionSeq,3);assert.deepEqual(tick.frame.ruleTargets,[]);
  assert.equal(tick.footfall.data[0].progress.processedFrom,start);
  assert.ok(tick.footfall.ts<Date.parse(tick.footfall.data[0].progress.completeThrough));
  assert.equal(tick.footfall.physicalCameraMeasurements,false);
  assert.equal(tick.footfall.publisher_id,undefined);assert.equal(tick.footfall.source_message_id,undefined);
  assert.equal(crossingAssignment(c).sourceStream,c.sourceStream);
});
test('partial delivery retries immutable pending event and commits sequence only after both acknowledgements',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const tick=prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:0});
  const saved=[];let frames=0,crossings=0;
  await assert.rejects(deliverPending(s,x=>saved.push(structuredClone(x)),{measurement:async()=>{frames++;},crossing:async()=>{crossings++;throw new PublisherError('transport_interrupted',true);}}));
  assert.equal(s.sequence,0);assert.equal(s.pending.frameAcknowledged,true);assert.equal(s.pending.redisAcknowledged,false);
  const resumed=JSON.parse(JSON.stringify(s));
  assert.deepEqual(prepareTick(c,p,resumed,Date.parse(start)+20000,{entries:4,exits:0}).footfall,tick.footfall);
  await deliverPending(resumed,()=>{},{measurement:async()=>{frames++;},crossing:async()=>{crossings++;}});
  assert.equal(frames,1);assert.equal(crossings,2);assert.equal(resumed.sequence,1);assert.equal(resumed.balance,12);assert.equal(resumed.pending,null);
});
test('unknown write outcome replays same IDs rather than creating new facts',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const tick=prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0});
  const before=JSON.stringify(tick);
  const disk=JSON.parse(JSON.stringify(s));
  await deliverPending(s,()=>{throw new Error('simulated persistence interruption');},{measurement:async()=>{},crossing:async()=>{}}).catch(()=>{});
  assert.equal(JSON.stringify(prepareTick(c,p,disk,Date.parse(start)+20000)),before);
  assert.equal(disk.pending.frame.eventId,tick.frame.eventId);
});
test('recorded zero survives and invalid negative balance is rejected',()=>{
  const c={...config(),openingBalance:0},p=projection(),s=initialState(c,p,Date.parse(start));
  assert.equal(prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0}).frame.observations[0].occupancy,0);
  s.pending=null;assert.throws(()=>prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:1}));
});
test('processing gaps persist cumulatively across resume and never become complete coverage',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  addGap(s,start,'2026-10-29T12:00:15.000Z');
  const tick=prepareTick(c,p,s,Date.parse(start)+40000,{entries:1,exits:0});
  assert.deepEqual(tick.footfall.data[0].progress.unknownIntervals,[{fromInclusive:start,toExclusive:'2026-10-29T12:00:39.999Z'}]);
  assert.equal(tick.footfall.data[0].progress.processedFrom,start);
});
test('configuration, generation and pending correlation changes require operator review',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  assert.throws(()=>validateState({...c,publisherGeneration:'different'},p,s));
  assert.throws(()=>validateState({...c,openingBalance:99},p,s));
  assert.throws(()=>validateState(c,{...p,projectionSeq:4},s));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0});s.pending.frame.eventId='other';assert.throws(()=>validateState(c,p,s));
});
test('authorization, TLS and owner rejections do not become endless transport retries',()=>{
  assert.equal(classifyFailure(new Error('WRONGPASS bad credentials')).retryable,false);
  assert.equal(classifyFailure({code:'ERR_TLS_CERT_ALTNAME_INVALID'}).retryable,false);
  assert.equal(classifyFailure(new PublisherError('measurement_owner_rejected')).retryable,false);
  assert.equal(classifyFailure({code:'ECONNRESET'}).retryable,true);
});
test('accepted history with source handover or stale reason never counts as a live reading',()=>{
  const frame={eventId:'event-1'};
  validateMeasurementReply(frame,{data:{eventId:'event-1',result:'accepted'}});
  validateMeasurementReply(frame,{data:{eventId:'event-1',result:'duplicate'}});
  for(const reason of ['source_handover_required','stale_replay','configuration_stale']) {
    assert.throws(()=>validateMeasurementReply(frame,{data:{eventId:'event-1',result:'accepted',reason}}),{code:`measurement_${reason}`});
  }
  assert.throws(()=>validateMeasurementReply(frame,{data:{eventId:'other',result:'accepted'}}));
  assert.throws(()=>validateMeasurementReply(frame,{data:{eventId:'event-1',result:'conflict'}}));
});

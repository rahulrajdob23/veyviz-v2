'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PublisherError,validateConfig,validateProjection,initialState,validateState,prepareTick,preparePositiveZeroHoldTick,publishingIntervalMs,prepareRecoveryFrame,deliverPending,deliverWithRetryCycles,writeState,crossingAssignment,classifyFailure,validateMeasurementReply,addGap,attachHttpCrossing}=require('./local-mock-publisher.cjs');
const start='2026-10-29T12:00:00.000Z';
const config=()=>({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',agentId:'kgf-studio',zoneId:'kgf-studio-entrance',
  publisherId:'local-mock',publisherGeneration:'gen_mock',doorId:'gated-dashboard-demo-door',sourceStream:'tenant:gated-community:publisher:redis_mock:analytics:footfall',
  httpsEndpoint:'https://ingest-staging.veyviz.com/ingest-api/api/topology/measurement-frames/v2',certificatePath:'C:/secure/mock/client.crt.pem',encryptedKeyPath:'C:/secure/mock/client.key.pem',
  keyPassphraseDpapiPath:'C:/secure/mock/client.passphrase.dpapi',projectionPath:'C:/secure/mock/projection.json',statePath:'C:/secure/mock/state.json',startAt:start,openingBalance:10,
  redis:{host:'veyviz-staging-redis-publisher.tail4507f4.ts.net',port:16379,username:'redis_mock',db:0,passwordDpapiPath:'C:/secure/mock/redis.password.dpapi',caCertificatePath:'C:/secure/mock/redis.ca.pem'}});
const projection=()=>({tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',calibrationVersion:1,projectionSeq:3,rules:[],
  bindings:[{tenantId:'gated-community',siteId:'aluva-ekm',registryId:'kgf-studio-cam-05',cameraId:'cam-05',calibrationVersion:1,geometryId:'gated-dashboard-demo-area',
    measurementBindingId:'gated-dashboard-demo-occupancy',bindingRevisionId:'binding-v3',bindingHash:'sha256:'+'a'.repeat(64),enabled:true,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,
    measurementKind:'occupancy',objectClass:'person',intent:'count_zone',freshnessThresholdSeconds:30}]});
function httpProjection(){
  const p=projection(),scope={tenantId:p.tenantId,siteId:p.siteId,registryId:p.registryId,cameraId:p.cameraId,calibrationVersion:p.calibrationVersion};
  p.bindings.push({...p.bindings[0],geometryId:config().doorId,measurementBindingId:'crossings',bindingRevisionId:'crossings-v3',
    measurementKind:'line_crossing',intent:'entry_line'});
  p.geometries=[{...scope,geometryId:config().doorId,geometryRevisionId:'line-v1',geometryType:'line',points:[{x:.1,y:.5},{x:.9,y:.5}]}];
  p.geometryRevisionIdByMeasurementBindingId={crossings:'line-v1'};
  return p;
}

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

test('a controlled zero drains the existing simulated balance through acknowledged HTTPS events',async()=>{
  const c={...config(),openingBalance:290},p=httpProjection(),s=initialState(c,p,Date.parse(start));
  const pending=prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:1});
  assert.equal(prepareTick(c,p,s,Date.parse(start)+20000,{entries:0,exits:s.balance}),pending);
  attachHttpCrossing(c,p,s);
  await deliverPending(s,()=>{},{measurement:async()=>{},crossing:async()=>{}});
  const zero=prepareTick(c,p,s,Date.parse(start)+20000,{entries:0,exits:s.balance});
  const body=attachHttpCrossing(c,p,s);
  assert.equal(zero.frame.observations[0].occupancy,0);
  assert.equal(body.entryDelta,0);assert.equal(body.exitDelta,291);
  assert.equal(zero.sequence,2);assert.equal(body.progress.processedFrom,start);
  await deliverPending(s,()=>{},{measurement:async()=>{},crossing:async()=>{}});
  assert.equal(s.balance,0);assert.equal(s.sequence,2);assert.equal(s.pending,null);
  assert.equal(s.lastCompleteThrough,zero.through);
});

test('positive-to-zero scenario generates acknowledged HTTPS zero payloads spanning over five minutes',async()=>{
  const c={...config(),openingBalance:0},p=httpProjection(),s=initialState(c,p,Date.parse(start));
  addGap(s,start,new Date(Date.parse(start)+5000).toISOString());
  const retainedGaps=structuredClone(s.unknownIntervals),frames=[],crossings=[];
  const transport={measurement:async frame=>frames.push(structuredClone(frame)),crossing:async body=>crossings.push(structuredClone(body))};
  let positiveAcknowledgements=0;
  for(let tick=1;tick<=43;tick++){
    const pending=preparePositiveZeroHoldTick(c,p,s,Date.parse(start)+tick*10000,positiveAcknowledgements);
    attachHttpCrossing(c,p,s);
    assert.equal(s.sequence,tick-1);
    assert.equal(pending.frame.observations[0].occupancy,pending.value);
    const delivered=await deliverPending(s,()=>{},transport);
    if(delivered.value>0 && positiveAcknowledgements<6)positiveAcknowledgements++;
    assert.equal(s.balance,tick<=6?1:0);
    assert.deepEqual(s.unknownIntervals,retainedGaps);
  }
  assert.deepEqual(frames.map(frame=>frame.observations[0].occupancy),[...Array(6).fill(1),...Array(37).fill(0)]);
  assert.equal(crossings.reduce((sum,body)=>sum+body.entryDelta,0),1);
  assert.equal(crossings.reduce((sum,body)=>sum+body.exitDelta,0),1);
  assert.equal(new Set(frames.map(frame=>frame.eventId)).size,43);
  assert.equal(new Set(crossings.map(body=>body.sourceEventId)).size,43);
  for(let index=0;index<crossings.length;index++){
    const body=crossings[index];
    assert.equal(body.observationSequence,index+1);
    assert.equal(body.progress.processedFrom,start);
    assert.deepEqual(body.progress.unknownIntervals,retainedGaps);
    assert.equal(Date.parse(body.observedAt)+1,Date.parse(body.progress.completeThrough));
    if(index)assert.equal(Date.parse(body.progress.completeThrough)-Date.parse(crossings[index-1].progress.completeThrough),10000);
  }
  assert.ok(Date.parse(frames.at(-1).occurredAt)-Date.parse(frames[6].occurredAt)>300000);
  assert.equal(s.sequence,43);assert.equal(s.pending,null);assert.equal(s.balance,0);
});

test('positive-to-zero transition preserves exact HTTPS pending WAL through a lost crossing acknowledgement',async()=>{
  const c={...config(),openingBalance:290},p=httpProjection(),s=initialState(c,p,Date.parse(start));
  let measurements=0,crossingCalls=0;
  const accepted=new Map();
  const transport={measurement:async()=>{measurements++;},crossing:async body=>{
    const id=body.sourceEventId;
    if(accepted.has(id))assert.deepEqual(accepted.get(id),body);else accepted.set(id,structuredClone(body));
    if(++crossingCalls===7)throw new PublisherError('transport_interrupted',true);
  }};
  for(let tick=1;tick<=6;tick++){
    preparePositiveZeroHoldTick(c,p,s,Date.parse(start)+tick*10000,tick-1);attachHttpCrossing(c,p,s);
    await deliverPending(s,()=>{},transport);
  }
  preparePositiveZeroHoldTick(c,p,s,Date.parse(start)+70000,6);attachHttpCrossing(c,p,s);
  const zero=structuredClone(s.pending);
  await assert.rejects(deliverPending(s,()=>{},transport),{code:'transport_interrupted'});
  assert.equal(s.sequence,6);assert.equal(s.balance,290);assert.equal(s.pending.frameAcknowledged,true);
  assert.equal(s.pending.crossingAcknowledged,false);
  assert.equal(preparePositiveZeroHoldTick(c,p,s,Date.parse(start)+80000,0),s.pending);
  assert.deepEqual(s.pending.frame,zero.frame);assert.deepEqual(attachHttpCrossing(c,p,s),zero.crossing);
  const resumed=structuredClone(s);
  await deliverPending(resumed,()=>{},{measurement:async()=>{throw new Error('already acknowledged');},crossing:async()=>{}});
  const firstPositive=preparePositiveZeroHoldTick(c,p,resumed,Date.parse(start)+90000,0);
  assert.equal(firstPositive.value,1);assert.equal(firstPositive.entries,1);assert.equal(firstPositive.exits,0);
  await deliverPending(s,()=>{},transport);
  assert.equal(measurements,7);assert.equal(accepted.size,7);assert.equal(crossingCalls,8);
  assert.equal(s.sequence,7);assert.equal(s.balance,0);assert.equal(s.pending,null);
  const hold=preparePositiveZeroHoldTick(c,p,s,Date.parse(start)+90000,6);
  assert.equal(hold.value,0);assert.equal(hold.entries,0);assert.equal(hold.exits,0);
  assert.equal(hold.sequence,8);assert.deepEqual(hold.footfall.data[0].progress.unknownIntervals,[]);
});

test('publishing cadence follows each issued freshness threshold without extending it',()=>{
  const c=config(),binding=projection().bindings[0];
  assert.equal(publishingIntervalMs(c,binding),10000);
  assert.equal(publishingIntervalMs(c,{...binding,freshnessThresholdSeconds:4}),2000);
  assert.equal(publishingIntervalMs(c,{...binding,freshnessThresholdSeconds:1}),500);
  for(const freshnessThresholdSeconds of [undefined,0,-1,1.5,86401,Infinity])
    assert.throws(()=>publishingIntervalMs(c,{...binding,freshnessThresholdSeconds}),{code:'binding_freshness_invalid'});
  assert.equal(binding.freshnessThresholdSeconds,30);
});
test('processing gaps persist cumulatively across resume and never become complete coverage',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  addGap(s,start,'2026-10-29T12:00:15.000Z');
  const tick=prepareTick(c,p,s,Date.parse(start)+40000,{entries:1,exits:0});
  assert.deepEqual(tick.footfall.data[0].progress.unknownIntervals,[{fromInclusive:start,toExclusive:'2026-10-29T12:00:15.000Z'}]);
  assert.equal(tick.footfall.data[0].progress.processedFrom,start);
});

test('slow delivery preserves the virtual event sequence without inventing lost input',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const original=structuredClone(prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:1}));
  assert.deepEqual(prepareTick(c,p,s,Date.parse(start)+90000),original);
  await deliverPending(s,()=>{},{measurement:async()=>{},crossing:async()=>{}});
  assert.equal(s.balance,11);assert.equal(s.sequence,1);
  const next=prepareTick(c,p,s,Date.parse(start)+90000,{entries:0,exits:0});
  assert.equal(next.sequence,2);assert.equal(next.value,11);
  assert.deepEqual(next.footfall.data[0].progress.unknownIntervals,[]);
  assert.equal(next.footfall.data[0].progress.completeThrough,'2026-10-29T12:01:30.000Z');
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
  assert.throws(()=>validateMeasurementReply(frame,{data:{eventId:'other',result:'accepted',reason:'stale_replay'}}),{code:'measurement_owner_rejected'});
  assert.throws(()=>validateMeasurementReply(frame,{data:{eventId:'event-1',result:'conflict'}}));
});

test('legacy durable pending stale frame recovers without changing its crossing or source identity',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:1});
  delete s.measurementSequence; // Actual schemaVersion1 files predate the independent sequence.
  const original=structuredClone(s.pending),crossings=[],frames=[];
  addGap(s,s.pending.through,'2026-10-29T12:02:00.000Z');
  await deliverPending(s,()=>{}, {
    measurement:async frame=>{frames.push(structuredClone(frame));if(frame.eventId===original.frame.eventId)throw new PublisherError('measurement_stale_replay');},
    crossing:async body=>crossings.push(structuredClone(body)),
  },{config:c,projection:p,now:()=>Date.parse(start)+120000});
  assert.equal(s.sequence,1);assert.equal(s.measurementSequence,2);assert.equal(s.balance,11);
  assert.deepEqual(crossings,[original.footfall]);assert.deepEqual(s.recoveryHistory[0].frame,original.frame);
  assert.equal(s.recoveryHistory[0].payloadHash,original.payloadHash);
  assert.equal(frames[1].sequence,2);assert.equal(frames[1].sourceInstanceId,original.frame.sourceInstanceId);
  assert.equal(frames[1].observations[0].occupancy,11);assert.equal(frames[1].occurredAt,'2026-10-29T12:01:59.999Z');
  const next=prepareTick(c,p,s,Date.parse(start)+130000,{entries:0,exits:0});
  assert.equal(next.sequence,2);assert.equal(next.frame.sequence,3);assert.equal(next.footfall.data[0].observationSequence,2);
  assert.ok(next.footfall.data[0].progress.unknownIntervals.length>0);
  validateState(c,p,s);
});

test('unknown replacement acknowledgment resumes same persisted gauge ID before original crossing delivery',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:3,exits:0});
  let disk=structuredClone(s),firstReplacement=true;
  const measurements=new Map(),crossings=new Map();
  const transport={measurement:async frame=>{
    if(frame.sequence===1)throw new PublisherError('measurement_stale_replay');
    const prior=measurements.get(frame.eventId);if(prior)assert.deepEqual(prior,frame);else measurements.set(frame.eventId,structuredClone(frame));
    if(firstReplacement){firstReplacement=false;throw new PublisherError('transport_interrupted',true);}
  },crossing:async body=>crossings.set(body.data[0].sourceEventId,structuredClone(body))};
  const options={config:c,projection:p,now:()=>Date.parse(start)+120000};
  await assert.rejects(deliverPending(s,next=>{disk=structuredClone(next);},transport,options),{code:'transport_interrupted'});
  assert.equal(disk.sequence,0);assert.equal(disk.pending.frameAcknowledged,false);
  const replacement=structuredClone(disk.pending.recoveryFrames[0].frame);
  await deliverPending(disk,()=>{},transport,options);
  assert.equal(measurements.size,1);assert.deepEqual([...measurements.values()][0],replacement);
  assert.equal(crossings.size,1);assert.equal(disk.sequence,1);assert.equal(disk.balance,13);
});

test('unknown original acceptance and unknown crossing ACK neither lose nor double-count a pending event',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:4,exits:2});
  const original=structuredClone(s.pending),measurements=new Map(),crossings=new Map();let disk=structuredClone(s),first=true,crossingCalls=0;
  const transport={measurement:async frame=>{
    if(frame.sequence===1){measurements.set(frame.eventId,structuredClone(frame));if(first){first=false;throw new PublisherError('transport_interrupted',true);}throw new PublisherError('measurement_stale_replay');}
    measurements.set(frame.eventId,structuredClone(frame));
  },crossing:async body=>{crossingCalls++;const id=body.data[0].sourceEventId;const prior=crossings.get(id);if(prior)assert.deepEqual(prior,body);else crossings.set(id,structuredClone(body));if(crossingCalls===1)throw new PublisherError('transport_interrupted',true);}};
  const options={config:c,projection:p,now:()=>Date.parse(start)+120000};
  const persist=next=>{disk=structuredClone(next);};
  await assert.rejects(deliverPending(s,persist,transport,options));
  await assert.rejects(deliverPending(disk,persist,transport,options));
  await deliverPending(disk,persist,transport,options);
  assert.equal(measurements.size,2);assert.deepEqual(measurements.get(original.frame.eventId),original.frame);
  assert.equal(crossings.size,1);assert.deepEqual([...crossings.values()][0],original.footfall);
  assert.equal(disk.balance,12);assert.equal(disk.sequence,1);assert.equal(disk.measurementSequence,2);
});

test('stale replacement advances only measurement sequence and retains all immutable recovery frames',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0});let now=Date.parse(start)+120000;
  const seen=[],crossings=[];
  await deliverPending(s,()=>{},{measurement:async frame=>{seen.push(frame.sequence);if(frame.sequence<3)throw new PublisherError('measurement_stale_replay');},crossing:async body=>crossings.push(body)},
    {config:c,projection:p,now:()=>now+=10000});
  assert.deepEqual(seen,[1,2,3]);assert.equal(s.sequence,1);assert.equal(s.measurementSequence,3);
  assert.equal(crossings.length,1);assert.equal(crossings[0].data[0].observationSequence,1);
  assert.equal(s.recoveryHistory[0].recoveryFrames.length,2);
});

test('recovery WAL is persisted before sends and corruption fails closed',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:1,exits:0});let disk=structuredClone(s),sentReplacement=false;
  await assert.rejects(deliverPending(s,next=>{disk=structuredClone(next);if(next.pending?.recoveryFrames?.length)throw new Error('disk full');},
    {measurement:async frame=>{if(frame.sequence===1)throw new PublisherError('measurement_stale_replay');sentReplacement=true;},crossing:async()=>{throw new Error('unexpected crossing');}},
    {config:c,projection:p,now:()=>Date.parse(start)+120000}));
  assert.equal(sentReplacement,false);assert.equal(disk.pending.recoveryFrames.length,1);
  disk.pending.recoveryFrames[0].frame.observations[0].occupancy=999;
  assert.throws(()=>validateState(c,p,disk),{code:'recovery_state_changed'});
});

test('configuration/auth rejections remain fatal and repeated stale outcomes are bounded',async()=>{
  const c=config(),p=projection(),options={config:c,projection:p,now:()=>Date.now()};
  for(const code of ['measurement_configuration_stale','measurement_source_handover_required','measurement_authorization_rejected']){
    const s=initialState(c,p,Date.parse(start));prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0});
    await assert.rejects(deliverPending(s,()=>{},{measurement:async()=>{throw new PublisherError(code);},crossing:async()=>{throw new Error('unexpected crossing');}},options),{code});
    assert.equal(s.pending.recoveryFrames,undefined);assert.equal(s.sequence,0);
  }
  const s=initialState(c,p,Date.parse(start));prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0});let calls=0,now=Date.parse(start)+100000;
  await assert.rejects(deliverPending(s,()=>{},{measurement:async()=>{calls++;throw new PublisherError('measurement_stale_replay');},crossing:async()=>{}},
    {config:c,projection:p,now:()=>now+=10000}),{code:'recovery_review_required'});
  assert.equal(calls,9);assert.equal(s.pending.recoveryFrames.length,8);assert.equal(s.sequence,0);
});

test('exhausted transient cycle waits and resumes identical pending payload until transport recovers',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const original=structuredClone(prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:1}));
  let now=Date.parse(start)+10000,calls=0;const sleeps=[],seen=[],logs=[],crossings=[];
  const delivered=await deliverWithRetryCycles(s,()=>{},{measurement:async frame=>{seen.push(structuredClone(frame));if(++calls<=7)throw new PublisherError('measurement_temporarily_unavailable',true);},crossing:async body=>crossings.push(structuredClone(body))},
    {config:c,projection:p,now:()=>now},{stopped:()=>false,now:()=>now,log:(kind)=>logs.push(kind),sleep:async ms=>{sleeps.push(ms);now+=ms;}});
  assert.equal(calls,8);assert.ok(sleeps.includes(30000));assert.equal(logs.filter(kind=>kind==='local-mock-wait').length,1);
  assert.ok(seen.every(frame=>JSON.stringify(frame)===JSON.stringify(original.frame)));
  assert.deepEqual(crossings,[original.footfall]);assert.equal(delivered.sequence,1);assert.equal(s.sequence,1);assert.equal(s.balance,11);
});

test('continuous transient retry stops at fixed expiry without clearing or renumbering pending WAL',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const original=structuredClone(prepareTick(c,p,s,Date.parse(start)+10000,{entries:1,exits:0}));
  let now=Date.parse(start)+10000,calls=0;s.expiresAt=new Date(now+5000).toISOString();
  const result=await deliverWithRetryCycles(s,()=>{},{measurement:async()=>{calls++;throw new PublisherError('transport_interrupted',true);},crossing:async()=>{throw new Error('unexpected crossing');}},
    {config:c,projection:p,now:()=>now},{stopped:()=>false,now:()=>now,sleep:async ms=>{now+=ms;}});
  assert.equal(result,null);assert.equal(now,Date.parse(s.expiresAt));assert.equal(calls,3);
  assert.deepEqual(s.pending,original);assert.equal(s.sequence,0);
});

test('operator stop interrupts a transient cycle, while permanent rejection bypasses retry sleep',async()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  const original=structuredClone(prepareTick(c,p,s,Date.parse(start)+10000,{entries:0,exits:0}));
  let stopped=false,calls=0;
  const result=await deliverWithRetryCycles(s,()=>{},{measurement:async()=>{calls++;throw new PublisherError('transport_interrupted',true);},crossing:async()=>{}},
    {config:c,projection:p},{stopped:()=>stopped,now:()=>Date.parse(start)+10000,sleep:async()=>{stopped=true;}});
  assert.equal(result,null);assert.equal(calls,1);assert.deepEqual(s.pending,original);
  let slept=false;
  await assert.rejects(deliverWithRetryCycles(s,()=>{},{measurement:async()=>{throw new PublisherError('measurement_authorization_rejected');},crossing:async()=>{}},
    {config:c,projection:p},{stopped:()=>false,now:()=>Date.parse(start)+10000,sleep:async()=>{slept=true;}}),{code:'measurement_authorization_rejected'});
  assert.equal(slept,false);assert.deepEqual(s.pending,original);
});

test('Windows sharing retries preserve one exact temporary WAL until atomic replacement succeeds',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:2,exits:1});
  const committed='previous committed state',files=new Map([['state.json',committed]]),sleeps=[];let writes=0,renames=0;
  const io={mkdirSync:()=>{},writeFileSync:(file,bytes)=>{writes++;files.set(file,bytes);},renameSync:(from,to)=>{
    assert.equal(files.get('state.json'),committed);assert.equal(JSON.parse(files.get(from)).pending.payloadHash,s.pending.payloadHash);
    if(++renames<=2)throw Object.assign(new Error('private path withheld'),{code:renames===1?'EPERM':'EBUSY'});
    files.set(to,files.get(from));files.delete(from);
  }};
  writeState('state.json',s,{fs:io,platform:'win32',sleep:ms=>sleeps.push(ms)});
  assert.equal(writes,1);assert.equal(renames,3);assert.deepEqual(sleeps,[25,50]);
  assert.deepEqual(JSON.parse(files.get('state.json')),s);assert.equal(files.has('state.json.tmp'),false);
});

test('exhausted Windows rename retry keeps both committed state and prepared pending WAL for review',()=>{
  const c=config(),p=projection(),s=initialState(c,p,Date.parse(start));
  prepareTick(c,p,s,Date.parse(start)+10000,{entries:1,exits:0});
  const files=new Map([['state.json','prior']]),sleeps=[];let renames=0,writes=0;
  const io={mkdirSync:()=>{},writeFileSync:(file,bytes)=>{writes++;files.set(file,bytes);},renameSync:()=>{renames++;throw Object.assign(new Error('secret:path'),{code:'EACCES'});}};
  assert.throws(()=>writeState('state.json',s,{fs:io,platform:'win32',sleep:ms=>sleeps.push(ms)}),{code:'state_rename_eacces'});
  assert.equal(renames,8);assert.equal(writes,1);assert.equal(sleeps.reduce((sum,ms)=>sum+ms,0),1125);
  assert.equal(files.get('state.json'),'prior');assert.deepEqual(JSON.parse(files.get('state.json.tmp')),s);
});

test('disk and non-Windows permission errors remain fatal without retry or state deletion',()=>{
  for(const [platform,code]of [['win32','ENOSPC'],['win32','EIO'],['win32','EROFS'],['linux','EPERM']]){
    let renames=0,sleeps=0;
    const io={mkdirSync:()=>{},writeFileSync:()=>{},renameSync:()=>{renames++;throw Object.assign(new Error('private-secret'),{code});}};
    assert.throws(()=>writeState('state.json',{pending:{id:'stable'}},{fs:io,platform,sleep:()=>sleeps++}),{code:`state_rename_${code.toLowerCase()}`});
    assert.equal(renames,1);assert.equal(sleeps,0);
  }
  let renamed=false;
  const io={mkdirSync:()=>{},writeFileSync:()=>{throw Object.assign(new Error('private-password'),{code:'ENOSPC'});},renameSync:()=>{renamed=true;}};
  assert.throws(()=>writeState('state.json',{}, {fs:io,platform:'win32'}),{code:'state_write_enospc'});
  assert.equal(renamed,false);
});

test('only exact known uncoded ioredis transport messages are retryable; diagnostics expose no raw error',()=>{
  for(const message of ['Command timed out','Connection is closed.']){
    const classified=classifyFailure(new Error(message));assert.equal(classified.retryable,true);assert.equal(classified.code,'redis_transport_interrupted');
  }
  for(const message of ['Command timed out password=secret','Connection is closed. NOPERM','unrecognized private path','ERR invalid command']){
    const classified=classifyFailure(new Error(message));assert.equal(classified.retryable,false);assert.ok(!classified.message.includes('secret'));assert.ok(!classified.message.includes('private'));
  }
  assert.equal(classifyFailure({code:'ERR_TLS_CERT_ALTNAME_INVALID',message:'TLS certificate mismatch'}).retryable,false);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MeasurementWorkClient,createMtlsTransport} from './measurement-work-client.mjs';
const scope={tenantId:'tenant-a',registryId:'camera-a',assignmentId:'work-a',workGeneration:3,publisherId:'worker-a'};
const frame={tenantId:'tenant-a',registryId:'camera-a',eventId:'event-1',sourceInstanceId:'source-a',observations:[{measurementBindingId:'queue'},{measurementBindingId:'entrance'}]};
const claim={version:1,assignmentId:'work-a',workGeneration:3,installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a'};
const bindings=[{measurementBindingId:'queue',status:'current_applied'},{measurementBindingId:'entrance',status:'history_only'}];
function fixture(responses){let pending=null,receipt=null;const calls=[];const storage={load:async()=>pending,save:async v=>{pending=structuredClone(v);},commit:async(p,r)=>{assert.deepEqual(p,pending);receipt=structuredClone(r);pending=null;}};
 const transport=async(...args)=>{calls.push(args);const value=responses.shift();if(value instanceof Error)throw value;return value;};
 return {client:new MeasurementWorkClient({storage,transport,tenantId:scope.tenantId,publisherId:scope.publisherId}),calls,pending:()=>pending,receipt:()=>receipt};}
const response=(result='accepted',extra={})=>({status:200,body:{data:{scope,receipt:{eventId:'event-1',result},bindings,...extra}}});
test('fresh owner commit distinguishes current applied and history-only bindings',async()=>{const f=fixture([response()]);assert.equal((await f.client.buffer(frame,claim)).state,'buffered');const r=await f.client.retry();assert.equal(r.state,'owner_committed');assert.deepEqual(r.newlyAppliedBindingIds,['queue']);assert.equal(f.pending(),null);assert.deepEqual(f.receipt(),r);assert.deepEqual(JSON.parse(Buffer.from(f.calls[0][2]['x-veyviz-measurement-work'],'base64url').toString('utf8')),claim);});
test('202 without owner proof stays buffered',async()=>{const f=fixture([{status:202,body:{data:{accepted:true}}}]);await f.client.buffer(frame,claim);await assert.rejects(f.client.retry(),/unconfirmed/);assert.equal(f.pending().frame.eventId,'event-1');});
test('lost reply retries same event and duplicate never claims new live application',async()=>{const f=fixture([new Error('lost reply'),response('duplicate')]);await f.client.buffer(frame,claim);await assert.rejects(f.client.retry());const r=await f.client.retry();assert.equal(r.state,'owner_committed_replay');assert.deepEqual(r.newlyAppliedBindingIds,[]);assert.equal(f.calls[0][1].eventId,f.calls[1][1].eventId);assert.deepEqual(f.calls[0][2],f.calls[1][2]);});
test('history-only commit never claims current application',async()=>{const f=fixture([{status:200,body:{data:{scope,receipt:{eventId:'event-1',result:'accepted'},bindings:bindings.map(item=>({...item,status:'history_only'}))}}}]);await f.client.buffer(frame,claim);assert.deepEqual((await f.client.retry()).newlyAppliedBindingIds,[]);});
test('wrong tenant, camera, assignment, publisher or event cannot clear buffered frame',async()=>{for(const wrong of [{tenantId:'other'},{registryId:'other'},{assignmentId:'other'},{workGeneration:4},{publisherId:'other'}]){const f=fixture([{status:200,body:{data:{scope:{...scope,...wrong},receipt:{eventId:'event-1',result:'accepted'},bindings}}}]);await f.client.buffer(frame,claim);await assert.rejects(f.client.retry(),/invalid owner/);assert.ok(f.pending());}const f=fixture([{status:200,body:{data:{scope,receipt:{eventId:'wrong',result:'accepted'},bindings}}}]);await f.client.buffer(frame,claim);await assert.rejects(f.client.retry());assert.ok(f.pending());});
test('incomplete bindings cannot clear buffered frame and non-HTTPS transport is refused',async()=>{const f=fixture([{status:200,body:{data:{scope,receipt:{eventId:'event-1',result:'accepted'},bindings:[bindings[0]]}}}]);await f.client.buffer(frame,claim);await assert.rejects(f.client.retry(),/incomplete/);assert.ok(f.pending());assert.throws(()=>createMtlsTransport('http://example.invalid',{cert:'x',key:'x',ca:'x'}));});

test('owner rejection is not owner commit and leaves the exact frame buffered',async()=>{const f=fixture([{status:200,body:{data:{scope,receipt:{eventId:'event-1',result:'rejected',reason:'capability_disabled'},bindings:[]}}}]);await f.client.buffer(frame,claim);const result=await f.client.retry();assert.equal(result.state,'buffered');assert.deepEqual(f.pending(),{frame,claim});});


function freshFixture({loseFirst=false,failPromote=false,wrongChallenge=false,expired=false}={}) {
 let pending=null;const calls=[];let sent=0;
 const storage={load:async()=>pending,save:async value=>{if(pending)throw new Error('occupied');pending=structuredClone(value);},
  reserve:async value=>{if(pending)return false;pending=structuredClone(value);return true;},
  promote:async (reservation,value)=>{assert.deepEqual(pending,reservation);if(failPromote)throw new Error('durable storage failed');pending=structuredClone(value);return true;},
  commit:async (value)=>{assert.deepEqual(pending,value);pending=null;}};
 const transport=async(path,body,headers)=>{calls.push({path,body:structuredClone(body),headers:structuredClone(headers)});
  if(path.endsWith('/capture-challenge'))return {status:200,body:{data:{version:1,eventId:body.eventId,nonce:'a'.repeat(64),tenantId:scope.tenantId,publisherId:scope.publisherId,registryId:wrongChallenge?'foreign':body.registryId,measurementBindingIds:body.measurementBindingIds,
   fence:{...scope,measurementBindingIds:['entrance','queue'],installationRef:claim.installationRef,sessionEpoch:claim.sessionEpoch,sourceInstanceId:claim.sourceInstanceId,state:'active',expiresAt:expired==='fence'?'2000-01-01T00:00:00.000Z':'2030-01-01T00:00:00.000Z'},projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,expiresAt:expired==='challenge'?'2000-01-01T00:00:00.000Z':'2030-01-01T00:00:00.000Z'}}};
  assert.equal(path,'/api/topology/measurement-frames/v2/assigned/fresh');assert.equal(pending.kind,'fresh');sent++;if(loseFirst&&sent===1)throw new Error('lost response');
  return {status:200,body:{data:{scope,receipt:{eventId:body.frame.eventId,result:sent>1?'duplicate':'accepted'},bindings:bindings.filter(item=>body.frame.observations.some(obs=>obs.measurementBindingId===item.measurementBindingId))}}};};
 const make=()=>new MeasurementWorkClient({storage,transport,tenantId:scope.tenantId,publisherId:scope.publisherId});
 return {make,storage,calls,pending:()=>pending};
}
const freshFrame={schemaVersion:2,tenantId:'tenant-a',registryId:'camera-a',sourceInstanceId:'source-a',sequence:1,occurredAt:'2026-01-01T00:00:00.000Z',emittedAt:'2026-01-01T00:00:00.000Z',calibrationVersion:1,projectionSeq:1,deliveryMode:'live',observations:[{geometryId:'entrance',measurementBindingId:'entrance',measurementKind:'occupancy',objectClass:'person',occupancy:1},{geometryId:'queue',measurementBindingId:'queue',measurementKind:'occupancy',objectClass:'person',occupancy:1}]};
const freshInput={registryId:'camera-a',measurementBindingIds:['entrance','queue'],claim};
test('fresh capture reserves event before challenge, captures only after response, then persists before submit',async()=>{
 const f=freshFixture();let captured=0;const result=await f.make().captureFresh({...freshInput,capture:async challenge=>{captured++;assert.equal(f.calls.length,1);assert.equal(f.calls[0].body.eventId,challenge.eventId);return {...freshFrame,eventId:challenge.eventId};}});
 assert.equal(captured,1);assert.equal(result.state,'owner_committed');assert.equal(f.calls.length,2);assert.equal(f.calls[1].body.frame.eventId,f.calls[0].body.eventId);assert.equal(f.calls[1].body.nonce,'a'.repeat(64));assert.equal(f.pending(),null);
});
test('lost fresh acknowledgement and restart retry the exact stored frame and nonce without recapture',async()=>{
 const f=freshFixture({loseFirst:true});let captured=0;await assert.rejects(f.make().captureFresh({...freshInput,capture:async challenge=>{captured++;return {...freshFrame,eventId:challenge.eventId};}}),/lost response/);
 const pending=structuredClone(f.pending());assert.equal(pending.kind,'fresh');const result=await f.make().retry();assert.equal(result.state,'owner_committed_replay');assert.equal(captured,1);assert.deepEqual(f.calls[1].body,f.calls[2].body);assert.deepEqual(f.calls[1].headers,f.calls[2].headers);assert.equal(f.calls.filter(call=>call.path.endsWith('/capture-challenge')).length,1);
});
test('capture or durable promotion failure retains the reservation and cannot recapture or submit',async()=>{
 const f=freshFixture({failPromote:true});let captured=0;await assert.rejects(f.make().captureFresh({...freshInput,capture:async challenge=>{captured++;return {...freshFrame,eventId:challenge.eventId};}}),/durable storage failed/);
 assert.equal(f.pending().kind,'fresh-reservation');await assert.rejects(f.make().retry(),/reservation requires recovery/);await assert.rejects(f.make().captureFresh({...freshInput,capture:async()=>{captured++;}}),/already buffered/);assert.equal(captured,1);assert.equal(f.calls.length,1);
});
test('scope-mismatched challenge or captured frame never reaches fresh submit',async()=>{
 const bad=freshFixture({wrongChallenge:true});let captured=0;await assert.rejects(bad.make().captureFresh({...freshInput,capture:async()=>{captured++;}}),/challenge scope mismatch/);assert.equal(captured,0);assert.equal(bad.calls.length,1);
 const f=freshFixture();await assert.rejects(f.make().captureFresh({...freshInput,capture:async challenge=>({...freshFrame,eventId:challenge.eventId,registryId:'foreign'})}),/frame scope mismatch/);assert.equal(f.calls.length,1);assert.equal(f.pending().kind,'fresh-reservation');
});
test('fresh capture cannot replace a buffered legacy frame or run without atomic reservation support',async()=>{
 const f=freshFixture();await f.make().buffer(frame,claim);await assert.rejects(f.make().captureFresh({...freshInput,capture:async()=>frame}),/already buffered/);assert.deepEqual(f.pending(),{frame,claim});assert.equal(f.calls.length,0);
 const ordinary=fixture([]);await assert.rejects(ordinary.client.captureFresh({...freshInput,capture:async()=>frame}),/atomic fresh reservation storage required/);
});

test('expired owner challenge never invokes the trusted capture callback',async()=>{
 for(const expired of ['challenge','fence']){const f=freshFixture({expired});let captures=0;await assert.rejects(f.make().captureFresh({...freshInput,capture:async()=>{captures++;return freshFrame;}}),/challenge scope mismatch/);
  assert.equal(captures,0);assert.equal(f.calls.length,1);assert.equal(f.pending().kind,'fresh-reservation');}
});
test('an authorized binding subset of the complete assignment can capture and submit',async()=>{
 const f=freshFixture();const result=await f.make().captureFresh({...freshInput,measurementBindingIds:['entrance'],capture:async challenge=>({...freshFrame,eventId:challenge.eventId,observations:[freshFrame.observations[0]]})});
 assert.equal(result.state,'owner_committed');assert.deepEqual(f.calls[0].body.measurementBindingIds,['entrance']);assert.deepEqual(f.calls[1].body.frame.observations,[freshFrame.observations[0]]);
});
test('malformed and wrong-projection captured frames cannot be promoted or submitted',async()=>{
 for(const change of [{schemaVersion:3},{projectionSeq:2},{calibrationVersion:2}]){
  const f=freshFixture();await assert.rejects(f.make().captureFresh({...freshInput,capture:async challenge=>({...freshFrame,...change,eventId:challenge.eventId})}));
  assert.equal(f.pending().kind,'fresh-reservation');assert.equal(f.calls.length,1);
 }
});

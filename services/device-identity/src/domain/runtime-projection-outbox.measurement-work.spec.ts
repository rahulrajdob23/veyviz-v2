// Candidate target: services/device-identity/src/domain/runtime-projection-outbox.measurement-work.spec.ts
import assert from 'node:assert/strict';
import {afterEach,beforeEach,mock,test} from 'node:test';
import {RuntimeProjectionOutboxWorker} from './runtime-projection-outbox.worker';
import {SignalingPublisherControlClient} from './signaling-publisher-control.client';
beforeEach(()=>{mock.method(SignalingPublisherControlClient.prototype,'listAiSessions',async()=>[]);mock.method(SignalingPublisherControlClient.prototype,'reconcileAiCertificates',async()=>({applied:true}));});
afterEach(()=>mock.restoreAll());
const event={tenantId:'tenant',eventId:'wake',action:'measurement-work',attempts:1};
function fixture(count=2){
  const pending=Array.from({length:count},(_,i)=>({authorityEventId:`event-${i}`,payloadHash:String(i).padStart(64,'0'),expectedGeneration:0,
    fence:{tenantId:'tenant',registryId:'camera',assignmentId:`assignment-${i}`,measurementBindingIds:[`binding-${i}`],publisherId:'worker',installationRef:'install',
      sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active',expiresAt:new Date(Date.now()+60_000).toISOString()}}));
  let delivered=0,failed=0,claimed=false;const acks:string[]=[];
  const store={claimRuntimeProjectionEvents:async()=>claimed?[]:(claimed=true,[event]),listDevices:async()=>[],
    listPendingMeasurementWork:async(_tenant:string,limit:number)=>pending.slice(0,limit),
    acknowledgeMeasurementWork:async(ack:any)=>{const first=pending[0];assert.equal(ack.data.authorityEventId,first.authorityEventId);assert.equal(ack.data.payloadHash,first.payloadHash);assert.deepEqual(ack.data.fence,first.fence);acks.push(first.authorityEventId);pending.shift();},
    markRuntimeProjectionDelivered:async()=>{delivered++;},markRuntimeProjectionFailed:async()=>{failed++;}};
  const writer={install:async(install:any)=>({data:{authorityEventId:install.authorityEventId,payloadHash:install.payloadHash,fence:install.fence}})};
  const worker=new RuntimeProjectionOutboxWorker(store as never,{requestRuntimeConfigAclProjection:async()=>({data:{tenantId:'tenant',eventId:'wake',generation:1}})} as never,{} as never,writer as never);
  return {worker,writer,pending,acks,delivered:()=>delivered,failed:()=>failed};
}
test('full exact writer ACKs precede coalesced ACL delivery; lost/partial ACK stays pending',async()=>{
  const f=fixture();let calls=0;
  const original=f.writer.install;
  f.writer.install=async input=>{if(++calls===2)throw new Error('ACK lost');return original(input);};
  await f.worker.drainOnce();assert.equal(f.delivered(),0);assert.equal(f.failed(),1);assert.equal(f.pending.length,1);assert.deepEqual(f.acks,['event-0']);
});
test('forged ACK and remaining bounded work never mark tenant wake delivered',async()=>{
  const forged=fixture(1);forged.writer.install=async input=>({data:{...input,authorityEventId:'wrong'}} as any);
  await forged.worker.drainOnce();assert.equal(forged.delivered(),0);assert.equal(forged.pending.length,1);
  const bounded=fixture(101);await bounded.worker.drainOnce();assert.equal(bounded.acks.length,100);assert.equal(bounded.pending.length,1);assert.equal(bounded.delivered(),0);
});
test('busy and shutdown prevent a second concurrent drain or new projections',async()=>{
  const f=fixture(1);let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});const original=f.writer.install;
  f.writer.install=async input=>{await gate;return original(input);};
  const first=f.worker.drainOnce();assert.equal(await f.worker.drainOnce(),0);
  const shutdown=f.worker.onModuleDestroy();release();await first;await shutdown;
  assert.equal(await f.worker.drainOnce(),0);
});
test('total new assignment install work is bounded across all claimed tenants in one drain',async()=>{
  const pending=new Map<string,any[]>(Array.from({length:20},(_,i)=>[`tenant-${i}`,Array.from({length:10},(_,j)=>({authorityEventId:`event-${i}-${j}`,payloadHash:'a'.repeat(64),fence:{tenantId:`tenant-${i}`}}))] as [string,any[]]));
  let installs=0,delivered=0;
  const store={claimRuntimeProjectionEvents:async()=>Array.from(pending.keys()).map(tenantId=>({...event,tenantId,eventId:tenantId})),
    listPendingMeasurementWork:async(tenantId:string,limit:number)=>pending.get(tenantId)!.slice(0,limit),listDevices:async()=>[],
    acknowledgeMeasurementWork:async(ack:any)=>{pending.get(ack.data.fence.tenantId)!.shift();},markRuntimeProjectionFailed:async()=>{},markRuntimeProjectionDelivered:async()=>{delivered++;}};
  const worker=new RuntimeProjectionOutboxWorker(store as never,{} as never,{} as never,{install:async(input:any)=>{installs++;return {data:input};}} as never);
  await worker.drainOnce();assert.equal(installs,100);assert.equal(delivered,0);
  assert.equal([...pending.values()].reduce((sum,rows)=>sum+rows.length,0),100);
});

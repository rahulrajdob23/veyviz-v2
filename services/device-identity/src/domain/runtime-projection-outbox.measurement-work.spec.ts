// Candidate target: services/device-identity/src/domain/runtime-projection-outbox.measurement-work.spec.ts
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {measurementWorkCanonical} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {afterEach,beforeEach,mock,test} from 'node:test';
import {RuntimeProjectionOutboxWorker} from './runtime-projection-outbox.worker';
import {SignalingPublisherControlClient} from './signaling-publisher-control.client';
beforeEach(()=>{mock.method(SignalingPublisherControlClient.prototype,'listAiSessions',async()=>[]);mock.method(SignalingPublisherControlClient.prototype,'reconcileAiCertificates',async()=>({applied:true}));});
afterEach(()=>mock.restoreAll());
const event={tenantId:'tenant',eventId:'wake',action:'measurement-work',attempts:1};
function fixture(count=2,controls:any[]=[]){
  const pending=Array.from({length:count},(_,i)=>({authorityEventId:`event-${i}`,payloadHash:String(i).padStart(64,'0'),expectedGeneration:0,
    fence:{tenantId:'tenant',registryId:'camera',assignmentId:`assignment-${i}`,measurementBindingIds:[`binding-${i}`],publisherId:'worker',installationRef:'install',
      sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active',expiresAt:new Date(Date.now()+60_000).toISOString()}}));
  let delivered=0,failed=0,claimed=false,commercialEnabled=controls.length===0;const acks:string[]=[],controlAcks:string[]=[],order:string[]=[];
  const controlReceipts=new Map<string,any>();
  const store={claimRuntimeProjectionEvents:async()=>claimed?[]:(claimed=true,[event]),listDevices:async()=>[],
    listPendingMeasurementPlanControl:async()=>controls.slice(0,1),
    acknowledgeMeasurementPlanControl:async(ack:any)=>{
      const first=controls[0];const {expectedGeneration:_expected,...data}=first;
      assert.deepEqual(ack.analytics.data,data);assert.deepEqual(ack.alerts,ack.analytics);controlAcks.push(first.authorityEventId);order.push('control-ack');
      commercialEnabled=first.fence.state==='enabled';controls.shift();
    },
    assertMeasurementWorkInstallAdmissible:async()=>{if(!commercialEnabled)throw new Error('commercial debt parked');},
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork:async(_tenant:string,limit:number)=>pending.slice(0,limit),
    acknowledgeMeasurementWork:async(ack:any)=>{const first=pending[0];assert.deepEqual(ack.alerts,ack.analytics);assert.equal(ack.analytics.data.authorityEventId,first.authorityEventId);assert.equal(ack.analytics.data.payloadHash,first.payloadHash);assert.deepEqual(ack.analytics.data.fence,first.fence);acks.push(first.authorityEventId);pending.shift();},
    markRuntimeProjectionDelivered:async()=>{delivered++;},markRuntimeProjectionFailed:async()=>{failed++;}};
  const writer={installAlertsPlanControl:async(install:any)=>{order.push('alerts-control-install');const {expectedGeneration:_,...data}=install;return {data:structuredClone(data)};},
    installAlertsWork:async(install:any)=>{order.push('alerts-bundle-install');const {expectedGeneration:_,...data}=install;return {data:structuredClone(data)};},
    installPlanControl:async(install:any)=>{
    order.push('control-install');const {expectedGeneration:_expected,...data}=install;
    if(!controlReceipts.has(install.authorityEventId))controlReceipts.set(install.authorityEventId,{data:structuredClone(data)});
    return controlReceipts.get(install.authorityEventId);
  },install:async(install:any)=>(order.push('bundle-install'),{data:{authorityEventId:install.authorityEventId,payloadHash:install.payloadHash,fence:install.fence}})};
  const worker=new RuntimeProjectionOutboxWorker(store as never,{requestRuntimeConfigAclProjection:async()=>({data:{tenantId:'tenant',eventId:'wake',generation:1}})} as never,{} as never,writer as never);
  return {worker,writer,store,pending,controls,acks,controlAcks,controlReceipts,order,reclaim:()=>{claimed=false;},delivered:()=>delivered,failed:()=>failed};
}
test('full exact writer ACKs precede coalesced ACL delivery; lost/partial ACK stays pending',async()=>{
  const f=fixture();let calls=0;
  const original=f.writer.install;
  f.writer.install=async input=>{if(++calls===2)throw new Error('ACK lost');return original(input);};
  await f.worker.drainOnce();assert.equal(f.delivered(),0);assert.equal(f.failed(),1);assert.equal(f.pending.length,1);assert.deepEqual(f.acks,['event-0']);
});
test('Alerts failure prevents Analytics install; Analytics failure leaves exact event pending for both-owner replay',async()=>{
 const f=fixture(1),first=structuredClone(f.pending[0]);let firstAlerts=true;
 const alerts=f.writer.installAlertsWork,analytics=f.writer.install;
 f.writer.installAlertsWork=async input=>{assert.deepEqual(input,first);if(firstAlerts){firstAlerts=false;throw new Error('Alerts unavailable');}return alerts(input);};
 await f.worker.drainOnce();assert.deepEqual(f.order,[]);assert.equal(f.pending.length,1);assert.equal(f.acks.length,0);
 f.reclaim();let analyticsLost=true;
 f.writer.install=async input=>{assert.deepEqual(input,first);const ack=await analytics(input);if(analyticsLost){analyticsLost=false;throw new Error('Analytics ACK lost');}return ack;};
 await f.worker.drainOnce();assert.equal(f.pending.length,1);assert.equal(f.acks.length,0);assert.equal(f.delivered(),0);
 f.reclaim();await f.worker.drainOnce();assert.deepEqual(f.acks,[first.authorityEventId]);assert.equal(f.pending.length,0);assert.equal(f.delivered(),1);
 assert.deepEqual(f.order,['alerts-bundle-install','bundle-install','alerts-bundle-install','bundle-install']);
});
test('Alerts commercial failure cannot reach Analytics or finalize a control',async()=>{
 const f=fixture(0,[control()]);f.writer.installAlertsPlanControl=async()=>{throw new Error('Alerts control unavailable');};
 await f.worker.drainOnce();assert.deepEqual(f.order,[]);assert.equal(f.controls.length,1);assert.equal(f.controlAcks.length,0);assert.equal(f.failed(),1);assert.equal(f.delivered(),0);
});
test('certificate withdrawal staged after the predecessor ACK keeps the outbox retryable',async()=>{
 const f=fixture(1),first=f.pending[0];
 const retirement={...first,authorityEventId:'retirement',expectedGeneration:1,
   fence:{...first.fence,state:'revoked',workGeneration:2}};
 let staged=false;
 f.store.stageMeasurementCertificateWithdrawals=async()=>{
   if(staged||f.pending.length)return 0;
   staged=true;f.pending.push(retirement);return 1;
 };
 await f.worker.drainOnce();
 assert.deepEqual(f.acks,[first.authorityEventId]);assert.equal(f.failed(),1);assert.equal(f.delivered(),0);
 f.reclaim();await f.worker.drainOnce();
 assert.deepEqual(f.acks,[first.authorityEventId,'retirement']);assert.equal(f.delivered(),1);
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
    listPendingMeasurementPlanControl:async()=>[],assertMeasurementWorkInstallAdmissible:async()=>undefined,
    stageMeasurementCertificateWithdrawals: async () => 0,
    listPendingMeasurementWork:async(tenantId:string,limit:number)=>pending.get(tenantId)!.slice(0,limit),listDevices:async()=>[],
    acknowledgeMeasurementWork:async(ack:any)=>{assert.deepEqual(ack.alerts,ack.analytics);pending.get(ack.analytics.data.fence.tenantId)!.shift();},markRuntimeProjectionFailed:async()=>{},markRuntimeProjectionDelivered:async()=>{delivered++;}};
  const worker=new RuntimeProjectionOutboxWorker(store as never,{} as never,{} as never,{installAlertsWork:async(input:any)=>({data:input}),install:async(input:any)=>{installs++;return {data:input};}} as never);
  await worker.drainOnce();assert.equal(installs,100);assert.equal(delivered,0);
  assert.equal([...pending.values()].reduce((sum,rows)=>sum+rows.length,0),100);
});

function control(generation=1,state:'enabled'|'disabled'='enabled',tenantId='tenant'){
 const payload={version:1,authorityEventId:'control-'+tenantId+'-'+generation,expectedGeneration:generation-1,
  fence:{tenantId,planGeneration:generation,state,actorId:'admin',sourceOperationId:'operation-'+generation,
   decision:{version:1,tenantId,planId:'synthetic',planRevision:1,entitlementRevision:1,status:state==='enabled'?'eligible':'ineligible',reason:state==='enabled'?'plan_includes_ai':'plan_excludes_ai'}}};
 return {...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')};
}
test('commercial exact ACK is drained independently of coalesced action and before every bundle/ACL',async()=>{
 const install=control(),before=structuredClone(install),f=fixture(1,[install]);
 f.store.claimRuntimeProjectionEvents=async()=>[{...event,action:'coalesced-acl-only'}];
 await f.worker.drainOnce();
 assert.deepEqual(f.order,['alerts-control-install','control-install','control-ack','alerts-bundle-install','bundle-install']);
 assert.deepEqual(f.controlAcks,[install.authorityEventId]);assert.equal(f.acks.length,1);assert.equal(f.delivered(),1);
 assert.deepEqual(install,before);
});
test('lost commercial ACK replays identical authority event/hash after restart without a second writer install receipt',async()=>{
 const install=control(),f=fixture(1,[install]);const original=f.writer.installPlanControl;let first=true;
 f.writer.installPlanControl=async value=>{const ack=await original(value);if(first){first=false;throw new Error('commercial ACK lost');}return ack;};
 await f.worker.drainOnce();assert.equal(f.controlAcks.length,0);assert.equal(f.pending.length,1);assert.equal(f.delivered(),0);
 assert.equal(f.controlReceipts.size,1);f.reclaim();await f.worker.drainOnce();
 assert.equal(f.controlReceipts.size,1);assert.deepEqual(f.controlAcks,[install.authorityEventId]);assert.equal(f.acks.length,1);
});
test('disabled and queued withdrawal control ACKs never activate parked old bundle debt',async()=>{
 const f=fixture(1,[control(),control(2,'disabled')]);
 await f.worker.drainOnce();
 assert.equal(f.controlAcks.length,2);assert.equal(f.acks.length,0);assert.equal(f.pending.length,1);assert.equal(f.delivered(),0);
 assert.deepEqual(f.order,['alerts-control-install','control-install','control-ack','alerts-control-install','control-install','control-ack']);
});
test('commercial and bundle installs share the existing 100-work total across twenty tenants',async()=>{
 const rows=new Map<string,any[]>(Array.from({length:20},(_,i)=>['tenant-'+i,Array.from({length:10},(_,j)=>({authorityEventId:'work-'+j,fence:{tenantId:'tenant-'+i}}))] as [string,any[]]));
 const controls=new Map<string,any[]>(Array.from(rows.keys()).map(tenantId=>[tenantId,[control(1,'enabled',tenantId)]] as [string,any[]]));
 let controlWrites=0,workWrites=0;
 const store={claimRuntimeProjectionEvents:async()=>Array.from(rows.keys()).map(tenantId=>({...event,tenantId,eventId:tenantId})),
  listDevices:async()=>[],listPendingMeasurementPlanControl:async(tenantId:string)=>controls.get(tenantId)!,
  acknowledgeMeasurementPlanControl:async(ack:any)=>{assert.deepEqual(ack.alerts,ack.analytics);controls.get(ack.analytics.data.fence.tenantId)!.shift();},
  stageMeasurementCertificateWithdrawals: async () => 0,
  listPendingMeasurementWork:async(tenantId:string,limit:number)=>rows.get(tenantId)!.slice(0,limit),
  assertMeasurementWorkInstallAdmissible:async()=>undefined,
  acknowledgeMeasurementWork:async(ack:any)=>{assert.deepEqual(ack.alerts,ack.analytics);rows.get(ack.analytics.data.fence.tenantId)!.shift();},
  markRuntimeProjectionFailed:async()=>{},markRuntimeProjectionDelivered:async()=>{throw new Error('work remains');}};
 const writer={installAlertsPlanControl:async(install:any)=>({data:install}),installAlertsWork:async(install:any)=>({data:install}),
  installPlanControl:async(install:any)=>{controlWrites++;return {data:install};},
  install:async(install:any)=>{workWrites++;return {data:install};}};
 await new RuntimeProjectionOutboxWorker(store as never,{} as never,{} as never,writer as never).drainOnce();
 assert.equal(controlWrites,20);assert.equal(workWrites,80);assert.equal(controlWrites+workWrites,100);
});
test('shutdown during a commercial install permits only its exact in-flight ACK and no next bundle',async()=>{
 const f=fixture(1,[control()]);let release!:()=>void;
 const wait=new Promise<void>(resolve=>{release=resolve;}),original=f.writer.installPlanControl;
 f.writer.installPlanControl=async install=>{await wait;return original(install);};
 const draining=f.worker.drainOnce();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await f.worker.drainOnce(),0);
 const stopped=f.worker.onModuleDestroy();release();await draining;await stopped;
 assert.equal(f.controlAcks.length,1);assert.equal(f.acks.length,0);assert.equal(await f.worker.drainOnce(),0);
});


test('parked measurement debt does not starve certificate and ACL invalidation, and wake stays pending',async()=>{
 const f=fixture(1,[control(1,'disabled')]); const calls:string[]=[];
 (f.worker as any).liveControl={listAiSessions:async()=>[],reconcileAiCertificates:async()=>{calls.push('certificates');}};
 (f.worker as any).topology={requestRuntimeConfigAclProjection:async()=>{calls.push('acl');return {data:{tenantId:'tenant',eventId:'wake',generation:1}};}};
 await f.worker.drainOnce();
 assert.deepEqual(calls,['certificates','acl']);assert.equal(f.pending.length,1);assert.equal(f.failed(),1);assert.equal(f.delivered(),0);
});

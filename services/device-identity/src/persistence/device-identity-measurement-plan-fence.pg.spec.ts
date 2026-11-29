/* eslint-disable @typescript-eslint/no-explicit-any -- Real PG transaction race/failure injection uses native query ports. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Pool} from 'pg';
import {measurementWorkCanonical,type MeasurementWorkTransition} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {planIdSchema} from '@veyviz/contracts/dist/billing-entitlements';
import {MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {DeviceIdentityStore} from './device-identity.store';

const uri=process.env.DEVICE_IDENTITY_D1_PG_TEST_URI;
function install(tenantId:string,generation:number,state:'enabled'|'disabled',suffix=''){
 const payload={version:1,authorityEventId:'owner-'+tenantId+'-'+generation+suffix,expectedGeneration:generation-1,
  fence:{tenantId,planGeneration:generation,state,actorId:'fixture-admin',sourceOperationId:'owner-operation-'+generation,
   decision:{version:1 as const,tenantId,planId:planIdSchema.parse('synthetic-unit-plan'),planRevision:1,entitlementRevision:1,
    status:state==='enabled'?'eligible':'ineligible',reason:state==='enabled'?'plan_includes_ai':'plan_excludes_ai'}}};
 return {...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')};
}
const ack=(value:any)=>{const {expectedGeneration:_expected,...data}=value;return {data};};
const stamp=(value:any)=>({version:1,planGeneration:value.fence.planGeneration,authorityEventId:value.authorityEventId,payloadHash:value.payloadHash});

test('REAL PG D1 commercial CAS, queued withdrawal, immutable intent, active ACK race and replay',{skip:!uri,timeout:60_000},async()=>{
 const location=new URL(uri!);
 assert.ok(['postgres:','postgresql:'].includes(location.protocol));
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(location.hostname),'job-owned loopback PG only');
 assert.match(location.pathname,/^\/veyviz_d1_test_[a-f0-9]{32}$/);
 const schema='d1_plan_'+randomUUID().replaceAll('-','');assert.match(schema,/^d1_plan_[a-f0-9]{32}$/);
 const admin=new Pool({connectionString:uri,max:1});let pool:Pool|undefined;
 try{
  await admin.query('create schema '+schema);
  pool=new Pool({connectionString:uri,options:'-c search_path='+schema,max:6});
  for(const file of ['001_device_identity_authority.sql','002_service_client_ai_assignment_audit.sql','003_measurement_work_assignments.sql','004_measurement_plan_control.sql'])
   await pool.query(readFileSync(resolve(process.cwd(),'migrations',file),'utf8'));
  let failOutbox=false,activeTransactions=0;
  const db={query:(sql:string,values:any[]=[])=>pool!.query(sql,values),transaction:async(work:any)=>{
   const client=await pool!.connect();try{await client.query('begin');activeTransactions++;
    const result=await work({query:async(sql:string,values:any[]=[])=>{
     if(failOutbox&&sql.includes('insert into device_identity_runtime_projection_outbox'))throw new Error('isolated commercial outbox failure');
     return client.query(sql,values);
    }});await client.query('commit');return result;
   }catch(error){await client.query('rollback');throw error;}finally{activeTransactions--;client.release();}
  }};
  const one=new DeviceIdentityStore(db as never),two=new DeviceIdentityStore(db as never);
  const enabled=install('tenant-a',1,'enabled');
  assert.deepEqual(await one.readMeasurementPlanControlAck('tenant-a'),{data:null});
  assert.deepEqual(await one.readMeasurementPlanControlReceipt(enabled),{data:null});
  await one.acceptMeasurementPlanControl(enabled,async(tenant,event)=>{
   assert.equal(activeTransactions,0,'owner network proof must precede PG critical section');assert.equal(tenant,'tenant-a');assert.equal(event,enabled.authorityEventId);return enabled;
  });
  assert.deepEqual(await one.readMeasurementPlanControlAck('tenant-a'),{data:null});
  const restart=new DeviceIdentityStore(db as never);
  const intentRead={kind:'plan',tenantId:'tenant-a',authorityEventId:enabled.authorityEventId,payloadHash:enabled.payloadHash};
  assert.deepEqual(await restart.readRuntimeProjectionIntent(intentRead),{data:{kind:'plan',install:enabled,disposition:'current_pending'}});
  assert.deepEqual(await restart.readRuntimeProjectionIntent({...intentRead,tenantId:'tenant-b'}),{data:null});
  assert.deepEqual(await restart.readRuntimeProjectionIntent({...intentRead,payloadHash:'0'.repeat(64)}),{data:null});
  await assert.rejects(one.acknowledgeMeasurementPlanControl(ack(enabled)));
  await assert.rejects(one.acknowledgeMeasurementPlanControl({analytics:ack(enabled)}));
  await assert.rejects(one.acknowledgeMeasurementPlanControl({analytics:ack(enabled),
    alerts:{data:{...ack(enabled).data,authorityEventId:'wrong-alerts-event'}}}),/Alerts ACK/);
  assert.deepEqual(await one.readMeasurementPlanControlAck('tenant-a'),{data:null});
  const originalCommands=(await pool.query('select document from device_identity_measurement_plan_commands')).rows;
  const recovered=await restart.readMeasurementPlanControlReceipt(enabled);
  assert.deepEqual(recovered.data?.install,enabled);
  assert.equal(recovered.data?.result,'pending_writer_ack');
  assert.deepEqual(await restart.readMeasurementPlanControlReceipt({...enabled,payloadHash:'0'.repeat(64)}),{data:null});
  assert.deepEqual(await restart.readMeasurementPlanControlReceipt(install('tenant-b',1,'enabled')),{data:null});
  await restart.acceptMeasurementPlanControl(enabled,async()=>enabled);
  assert.deepEqual((await pool.query('select document from device_identity_measurement_plan_commands')).rows,originalCommands);
  await assert.rejects(one.acknowledgeMeasurementPlanControl(destinationAcks({data:{...ack(enabled).data,payloadHash:'0'.repeat(64)}})),/complete pending commercial/);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(enabled)));
  assert.deepEqual(await restart.readRuntimeProjectionIntent(intentRead),{data:{kind:'plan',install:enabled,disposition:'current_acknowledged'}});
  assert.deepEqual(await restart.readMeasurementPlanControlAck('tenant-a'),ack(enabled));
  assert.deepEqual((await one.listMeasurementWorkForScopes('tenant-a',[{registryId:'camera',measurementBindingIds:[]}])).legacyEligibleRegistryIds,[]);
  const authority={actorId:'fixture-admin',principalType:'user' as const,permissionId:'topology.service_identity.configure' as const,reason:'approved test work',allowedRegistryIds:['camera'],measurementEntitled:true as const};
  const activeAuthority=<T extends 'grant'|'renew'|'takeover'>(plan:any,action:T)=>({...authority,version:2 as const,action,planDecision:plan.fence.decision});
  const request:MeasurementWorkTransition={tenantId:'tenant-a',registryId:'camera',assignmentId:'queue',measurementBindingIds:['queue'],commandId:'grant-a',action:'grant',expectedGeneration:0,
   holder:{publisherId:'worker-a',installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a',expiresAt:new Date(Date.now()+120_000).toISOString()}};
  await assert.rejects(one.transitionMeasurementWork(request,authority));
  await assert.rejects(one.transitionMeasurementWork({...request,tenantId:'missing-plan'},activeAuthority(enabled,'grant')),/has not been installed|authority/);
  await assert.rejects(one.transitionMeasurementWork(request,{...activeAuthority(enabled,'grant'),planDecision:{...enabled.fence.decision,status:'eligible' as const,reason:'plan_includes_ai' as const,entitlementRevision:2}},undefined,stamp(enabled)),/decision|authority/);
  const raced=await Promise.allSettled([
   one.transitionMeasurementWork(request,activeAuthority(enabled,'grant'),undefined,stamp(enabled)),
   two.transitionMeasurementWork({...request,commandId:'competing-grant'},activeAuthority(enabled,'grant'),undefined,stamp(enabled)),
  ]);
  assert.equal(raced.filter(x=>x.status==='fulfilled').length,1);
  const queue=(raced.find(x=>x.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  assert.equal(queue.install.version,2);await one.acknowledgeMeasurementWork(destinationAcks(ack(queue.install)));
  assert.deepEqual((await one.getAuthorizedMeasurementWork('tenant-a','camera','queue'))!.effectiveCommercialAuthority,stamp(enabled));
  assert.equal((await one.listMeasurementWorkForScopes('tenant-a',[{registryId:'camera',measurementBindingIds:['queue']}])).rows.length,1);
  const entrance:any=await one.transitionMeasurementWork({...request,commandId:'entrance',assignmentId:'entrance',measurementBindingIds:['entrance']},activeAuthority(enabled,'grant'),undefined,stamp(enabled));
  const pendingOriginal=measurementWorkCanonical((await one.getMeasurementWork('tenant-a','camera','entrance'))!.install);
  await one.transitionMeasurementWork({...request,commandId:'parked-debt',assignmentId:'debt',measurementBindingIds:['debt']},activeAuthority(enabled,'grant'),undefined,stamp(enabled));
  const off=install('tenant-a',2,'disabled'),competingOff=install('tenant-a',2,'disabled','-other');
  const withdrawn=await Promise.allSettled([
   one.acceptMeasurementPlanControl(off,async()=>off),
   two.acceptMeasurementPlanControl(competingOff,async()=>competingOff),
   two.acknowledgeMeasurementWork(destinationAcks(ack(entrance.install))),
  ]);
  assert.equal(withdrawn.slice(0,2).filter(x=>x.status==='fulfilled').length,1);
  const disabled=(withdrawn.slice(0,2).find(x=>x.status==='fulfilled') as PromiseFulfilledResult<any>).value.install;
  assert.deepEqual(await restart.readRuntimeProjectionIntent(intentRead),{data:null});
  assert.deepEqual(await one.readMeasurementPlanControlAck('tenant-a'),{data:null});
  await assert.rejects(one.getAuthorizedMeasurementWork('tenant-a','camera','queue'),/held/);
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'pre-writer-ack-grant'},activeAuthority(enabled,'grant'),undefined,stamp(enabled)),/held/);
  await assert.rejects(one.acknowledgeMeasurementWork(destinationAcks(ack(entrance.install))),/held/);
  assert.equal(measurementWorkCanonical((await one.getMeasurementWork('tenant-a','camera','entrance'))!.install),pendingOriginal);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(disabled)));
  await assert.rejects(one.getAuthorizedMeasurementWork('tenant-a','camera','queue'),/held/);
  await assert.rejects(one.listMeasurementWorkForScopes('tenant-a',[{registryId:'camera',measurementBindingIds:['queue']}]),/held/);
  assert.deepEqual(await restart.readMeasurementPlanControlAck('tenant-a'),ack(disabled));
  assert.deepEqual(await restart.readMeasurementPlanControlReceipt(enabled),recovered,'old receipt remains readable without reopening admission');
  await assert.rejects(one.assertMeasurementWorkInstallAdmissible(entrance.install),/held/);
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'closed-grant'},activeAuthority(enabled,'grant'),undefined,stamp(enabled)),/held/);
  const again=install('tenant-a',3,'enabled');await one.acceptMeasurementPlanControl(again,async()=>again);await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(again)));
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'bad-renew',action:'renew',expectedGeneration:1,
   holder:{...request.holder!,expiresAt:new Date(Date.now()+180_000).toISOString()}},activeAuthority(again,'renew'),undefined,stamp(again)),/new bundle work generation/);
  await assert.rejects(one.getAuthorizedMeasurementWork('tenant-a','camera','queue'),/not current/);
  const taken:any=await one.transitionMeasurementWork({...request,commandId:'new-work-generation',action:'takeover',expectedGeneration:1},activeAuthority(again,'takeover'),undefined,stamp(again));
  assert.deepEqual((await one.getMeasurementWork('tenant-a','camera','queue'))!.effectiveCommercialAuthority,stamp(enabled));
  await assert.rejects(one.getAuthorizedMeasurementWork('tenant-a','camera','queue'),/not current/);
  assert.equal(taken.install.fence.workGeneration,2);await one.acknowledgeMeasurementWork(destinationAcks(ack(taken.install)));
  assert.deepEqual((await one.getAuthorizedMeasurementWork('tenant-a','camera','queue'))!.effectiveCommercialAuthority,stamp(again));
  // Debt remains explicit; no assumption that the old writer applied or did not apply the entrance install.
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'debt-replacement',assignmentId:'debt',measurementBindingIds:['debt'],action:'takeover',expectedGeneration:1},activeAuthority(again,'takeover'),undefined,stamp(again)),/pending/);

  const pendingEnable=install('parked',1,'enabled'),pendingOff=install('parked',2,'disabled');
  await one.acceptMeasurementPlanControl(pendingEnable,async()=>pendingEnable);
  await one.acceptMeasurementPlanControl(pendingOff,async()=>pendingOff);
  assert.deepEqual(await one.readMeasurementPlanControlAck('parked'),{data:null});
  assert.deepEqual((await one.getMeasurementPlanControl('parked'))!.install,pendingEnable);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(pendingEnable)));
  assert.deepEqual(await one.readMeasurementPlanControlAck('parked'),{data:null});
  assert.deepEqual((await one.getMeasurementPlanControl('parked'))!.install,pendingOff);
  await assert.rejects(one.currentMeasurementCommercialAuthority('parked'),/held/);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(pendingOff)));
  assert.deepEqual(await restart.readMeasurementPlanControlAck('parked'),ack(pendingOff));
  await assert.rejects(one.acknowledgeMeasurementPlanControl(destinationAcks(ack(pendingEnable))),/complete pending commercial/);
  await assert.rejects(one.acceptMeasurementPlanControl(pendingEnable,async()=>pendingOff),/current Tenancy/);

  failOutbox=true;const failed=install('failed-plan',1,'enabled');
  await assert.rejects(one.acceptMeasurementPlanControl(failed,async()=>failed),/isolated commercial outbox failure/);failOutbox=false;
  for(const table of ['device_identity_measurement_plan_control','device_identity_measurement_plan_commands'])
   assert.equal((await pool.query('select count(*)::int as n from '+table+' where tenant_id=$1',['failed-plan'])).rows[0].n,0);
  await assert.rejects(pool.query('update device_identity_measurement_plan_commands set document=document'),(error:any)=>error.code==='55000');
  const other=install('tenant-b',1,'enabled');await one.acceptMeasurementPlanControl(other,async()=>other);await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(other)));
  assert.deepEqual(await one.readMeasurementPlanControlAck('tenant-b'),ack(other));
  await pool.query("update device_identity_measurement_plan_control set document=jsonb_set(document,'{effectivePayloadHash}',to_jsonb($2::text)) where tenant_id=$1",['tenant-b','0'.repeat(64)]);
  assert.deepEqual(await restart.readMeasurementPlanControlAck('tenant-b'),{data:null});
  const disabledAgain=install('tenant-a',4,'disabled');
  await one.acceptMeasurementPlanControl(disabledAgain,async()=>disabledAgain);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(disabledAgain)));
  const {measurementEntitled:_entitled,...scope}=authority;
  const revokeAuthority={...scope,version:2 as const,action:'revoke' as const};
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'forged-action'},revokeAuthority),/authority/);
  const revoked:any=await one.transitionMeasurementWork({...request,commandId:'revoke-while-disabled',action:'revoke',expectedGeneration:2,holder:undefined},revokeAuthority);
  assert.equal(revoked.install.fence.state,'revoked');
  await one.acknowledgeMeasurementWork(destinationAcks(ack(revoked.install)));
  assert.equal(((await one.getMeasurementWork('tenant-a','camera','queue'))!.effective as any).state,'revoked');
  const savedMarker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  try { process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true'; await assert.rejects(one.currentMeasurementCommercialAuthority('missing-plan'),/held/);
    process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='invalid'; await assert.rejects(one.currentMeasurementCommercialAuthority('tenant-b'),/held/);
  } finally { if(savedMarker===undefined) delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED; else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=savedMarker; }
  await assert.rejects(one.acceptMeasurementPlanControl(install('tenant-a',4,'disabled'),async()=>install('tenant-b',4,'disabled')),/current Tenancy/);
  assert.equal(((await one.getMeasurementPlanControl('tenant-b'))!.effective as any).planGeneration,1);
  await pool.query("insert into device_identity_tenant_cutoffs(tenant_id,purge_id) values ('removed','fixture-cutoff')");
  const removed=install('removed',1,'disabled');
  await assert.rejects(one.acceptMeasurementPlanControl(removed,async()=>removed),(error:any)=>error.code==='55000');
  const lastRead={kind:'plan',tenantId:'tenant-a',authorityEventId:disabledAgain.authorityEventId,payloadHash:disabledAgain.payloadHash};
  assert.equal((await one.readRuntimeProjectionIntent(lastRead)).data?.disposition,'current_acknowledged');
  await pool.query("insert into device_identity_tenant_cutoffs(tenant_id,purge_id) values ('tenant-a','retained-read-cutoff')");
  assert.deepEqual(await one.readRuntimeProjectionIntent(lastRead),{data:null},'cutoff refuses intent read even before physical row cleanup');

  const withdrawalTenant='certificate-withdrawal';
  const withdrawalPlan=install(withdrawalTenant,1,'enabled');
  await one.acceptMeasurementPlanControl(withdrawalPlan,async()=>withdrawalPlan);
  await one.acknowledgeMeasurementPlanControl(destinationAcks(ack(withdrawalPlan)));
  const connector={deviceId:'connector-withdrawal'};
  await pool.query('insert into device_identity_devices(tenant_id,device_id,document) values($1,$2,$3)',
    [withdrawalTenant,connector.deviceId,connector]);
  const addSender=async(clientId:string)=>{
    const client={clientId},certificate={validTo:new Date(Date.now()+120_000).toISOString()};
    await pool!.query('insert into device_identity_service_clients(tenant_id,client_id,document) values($1,$2,$3)',
      [withdrawalTenant,clientId,client]);
    await pool!.query('insert into device_identity_service_client_certificates(tenant_id,client_id,serial,document) values($1,$2,$3,$4)',
      [withdrawalTenant,clientId,clientId,certificate]);
    return {client,connector,certificate};
  };
  const first=await addSender('withdrawn-sender'),successor=await addSender('successor-sender');
  const automatic={version:1 as const,principalType:'device_identity_reconciler' as const,action:'grant' as const,
    calibrationVersion:1,projectionSeq:1,publisherId:first.client.clientId};
  const firstGrant={...request,tenantId:withdrawalTenant,commandId:'withdrawal-pending-grant',
    holder:{...request.holder!,publisherId:first.client.clientId}};
  const firstIntent=MeasurementPlanWorkInstallV2Schema.parse(
    (await one.transitionMeasurementWork(firstGrant,automatic,first,stamp(withdrawalPlan))).install);
  const revokeCert={tenantId:withdrawalTenant,kind:'service_client' as const,subjectId:first.client.clientId,
    actorId:'fixture-admin',reason:'revoked'};
  failOutbox=true;
  await assert.rejects(one.revokeActiveCertificate(revokeCert),/outbox failure/);
  failOutbox=false;
  assert.ok(await one.getActiveCertificate(withdrawalTenant,'service_client',first.client.clientId));
  assert.equal((await one.getMeasurementWork(withdrawalTenant,'camera','queue'))?.certificateWithdrawal,undefined);
  await one.revokeActiveCertificate(revokeCert);
  assert.equal(await one.getActiveCertificate(withdrawalTenant,'service_client',first.client.clientId),null);
  assert.equal(await one.stageMeasurementCertificateWithdrawals(withdrawalTenant,1),0);
  assert.deepEqual(await one.listPendingMeasurementWork(withdrawalTenant),[firstIntent]);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(firstIntent)));
  const staged=await Promise.all([one.stageMeasurementCertificateWithdrawals(withdrawalTenant,1),
    two.stageMeasurementCertificateWithdrawals(withdrawalTenant,1)]);
  assert.equal(staged[0]+staged[1],1);
  const [retirement]=await one.listPendingMeasurementWork(withdrawalTenant);
  assert.equal(retirement.fence.state,'revoked');
  assert.equal(retirement.fence.workGeneration,2);
  assert.deepEqual(await one.listMeasurementCameraHolders(withdrawalTenant,'camera'),[first.client.clientId]);
  const takeAuthority={...automatic,action:'takeover' as const,publisherId:successor.client.clientId};
  const takeover={...firstGrant,action:'takeover' as const,commandId:'withdrawal-successor',expectedGeneration:2,
    holder:{...firstGrant.holder,publisherId:successor.client.clientId,sourceInstanceId:'successor-runtime'}};
  await assert.rejects(one.transitionMeasurementWork(takeover,takeAuthority,successor,stamp(withdrawalPlan)),/different measurement holder/);
  await assert.rejects(one.acknowledgeMeasurementWork({analytics:ack(retirement)}));
  await one.acknowledgeMeasurementWork(destinationAcks(ack(retirement)));
  assert.deepEqual(await one.listMeasurementCameraHolders(withdrawalTenant,'camera'),[]);
  const after=MeasurementPlanWorkInstallV2Schema.parse(
    (await one.transitionMeasurementWork(takeover,takeAuthority,successor,stamp(withdrawalPlan))).install);
  assert.equal(after.fence.workGeneration,3);
  assert.deepEqual(after.fence.measurementBindingIds,firstIntent.fence.measurementBindingIds);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(after)));
  assert.equal((await one.getMeasurementWork(withdrawalTenant,'camera','queue'))?.certificateWithdrawal,undefined);

  const adminHold=(await one.transitionMeasurementWork({...takeover,action:'revoke',commandId:'explicit-hold',
    expectedGeneration:3,holder:undefined},revokeAuthority)).install;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(adminHold)));
  await assert.rejects(one.transitionMeasurementWork({...takeover,commandId:'reopen-explicit-hold',expectedGeneration:4},
    takeAuthority,successor,stamp(withdrawalPlan)),/requires acknowledged certificate withdrawal/);
 }finally{
  await pool?.end();assert.match(schema,/^d1_plan_[a-f0-9]{32}$/);
  await admin.query('drop schema if exists '+schema+' cascade');await admin.end();
 }
});

function destinationAcks<T>(ack:T){return {analytics:ack,alerts:structuredClone(ack)};}

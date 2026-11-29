/* eslint-disable @typescript-eslint/no-explicit-any -- Transaction failure injection wraps the real PG client. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Pool} from 'pg';
import {DeviceIdentityStore} from './device-identity.store';
import {DeviceIdentityTenantPurgeService} from '../domain/device-identity-tenant-purge.service';
import type {MeasurementWorkInstall, MeasurementWorkTransition} from '@veyviz/contracts/dist/ai-measurement-work-v1';

// Cloud disposable PostgreSQL only. Root must require this test to EXECUTE, not count a skip as proof.
const uri=process.env.DEVICE_IDENTITY_D1_PG_TEST_URI;
test('REAL PG D1 concurrent generation CAS, rollback, immutable receipts, cutoff and scoped purge',{skip:!uri,timeout:60_000},async()=>{
 const location=new URL(uri!); assert.ok(['postgres:','postgresql:'].includes(location.protocol));
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(location.hostname),'job-owned loopback PG only');
 assert.match(location.pathname,/^\/veyviz_d1_test_[a-f0-9]{32}$/);
 const schema=`d1_assignment_${randomUUID().replaceAll('-','')}`;
 assert.match(schema,/^d1_assignment_[a-f0-9]{32}$/);
 const admin=new Pool({connectionString:uri,max:1});let pool:Pool|undefined;
 try{
  await admin.query(`create schema ${schema}`);
  pool=new Pool({connectionString:uri,options:`-c search_path=${schema}`,max:4});
  for(const file of ['001_device_identity_authority.sql','002_service_client_ai_assignment_audit.sql','003_measurement_work_assignments.sql','004_measurement_plan_control.sql','005_generic_observation_grants.sql'])
   await pool.query(readFileSync(resolve(process.cwd(),'migrations',file),'utf8'));
  let failOutbox=false;
  const db={query:(sql:string,values:any[]=[])=>pool!.query(sql,values),transaction:async(work:any)=>{
   const client=await pool!.connect();try{await client.query('begin');
    const result=await work({query:async(sql:string,values:any[]=[])=>{
     if(failOutbox&&sql.includes('insert into device_identity_runtime_projection_outbox'))throw new Error('injected-outbox-failure');
     return client.query(sql,values);
    }});await client.query('commit');return result;
   }catch(error){await client.query('rollback');throw error;}finally{client.release();}
  }};
  const one=new DeviceIdentityStore(db as never),two=new DeviceIdentityStore(db as never);
  const authority={actorId:'admin',principalType:'user' as const,permissionId:'topology.service_identity.configure' as const,reason:'approved',allowedRegistryIds:['registry','registry-b','failure','expiry-registry','recovery-registry'],measurementEntitled:true as const};
  const request:MeasurementWorkTransition={tenantId:'tenant-a',registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],commandId:'grant-a',action:'grant',expectedGeneration:0,
   holder:{publisherId:'worker-a',installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a',expiresAt:new Date(Date.now()+120_000).toISOString()}};
  await one.assertLegacyMeasurementScope('tenant-a','registry',[]);
  assert.deepEqual((await one.listMeasurementWorkForScopes('tenant-a',[{registryId:'registry',measurementBindingIds:[]}])).legacyEligibleRegistryIds,['registry']);
  const priorMarker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
  try {process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';await assert.rejects(one.assertLegacyMeasurementScope('tenant-a','registry',[]),/held/);await assert.rejects(one.listMeasurementWorkForScopes('tenant-a',[{registryId:'registry',measurementBindingIds:[]}]),/held/);}
  finally {if(priorMarker===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=priorMarker;}
  const raced=await Promise.allSettled([one.transitionMeasurementWork(request,authority),two.transitionMeasurementWork({...request,commandId:'grant-b'},authority)]);
  await assert.rejects(one.assertLegacyMeasurementScope('tenant-a','registry',[]),/held/);
  assert.deepEqual((await one.listMeasurementWorkForScopes('tenant-a',[{registryId:'registry',measurementBindingIds:[]}])).legacyEligibleRegistryIds,[]);
  assert.equal(raced.filter(row=>row.status==='fulfilled').length,1);
  const granted=(raced.find(row=>row.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  assert.equal((await one.getMeasurementWork('tenant-a','registry','queue'))?.effective,null);
  const ack=(install:any)=>({data:{authorityEventId:install.authorityEventId,payloadHash:install.payloadHash,fence:install.fence}});
  const intentRead={kind:'work',tenantId:'tenant-a',registryId:'registry',assignmentId:'queue',
    authorityEventId:granted.install.authorityEventId,payloadHash:granted.install.payloadHash};
  assert.deepEqual(await one.readRuntimeProjectionIntent(intentRead),{data:{kind:'work',install:granted.install,disposition:'current_pending'}});
  for(const mutation of [{tenantId:'tenant-b'},{registryId:'other-camera'},{assignmentId:'other-work'},
    {authorityEventId:'invented-event'},{payloadHash:'0'.repeat(64)}])
    assert.deepEqual(await one.readRuntimeProjectionIntent({...intentRead,...mutation}),{data:null});
  await assert.rejects(one.readRuntimeProjectionIntent({...intentRead,callerInstall:granted.install}));
  await assert.rejects(one.acknowledgeMeasurementWork(ack(granted.install)));
  await assert.rejects(one.acknowledgeMeasurementWork({analytics:ack(granted.install)}));
  await assert.rejects(one.acknowledgeMeasurementWork({analytics:ack(granted.install),
    alerts:{data:{...ack(granted.install).data,authorityEventId:'wrong-alerts-event'}}}),/Alerts ACK/);
  assert.equal((await one.getMeasurementWork('tenant-a','registry','queue'))?.pending,true);
  await assert.rejects(one.acknowledgeMeasurementWork(destinationAcks({data:{...ack(granted.install).data,payloadHash:'0'.repeat(64)}})));
  await one.acknowledgeMeasurementWork(destinationAcks(ack(granted.install)));
  assert.deepEqual((await one.getMeasurementWork('tenant-a','registry','queue'))?.destinationAcks,destinationAcks(ack(granted.install)));
  assert.deepEqual(await one.readRuntimeProjectionIntent(intentRead),{data:{kind:'work',install:granted.install,disposition:'current_acknowledged'}});
  const commandBefore=(await pool.query('select document from device_identity_measurement_work_commands order by command_id')).rows;
  const take={...request,action:'takeover' as const,expectedGeneration:1};
  const taken=await Promise.allSettled([one.transitionMeasurementWork({...take,commandId:'take-a'},authority),two.transitionMeasurementWork({...take,commandId:'take-b',holder:{...request.holder!,publisherId:'worker-b',sourceInstanceId:'source-b'}},authority)]);
  assert.equal(taken.filter(row=>row.status==='fulfilled').length,1);
  const intent=(taken.find(row=>row.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  assert.equal(intent.install.fence.workGeneration,2);
  assert.deepEqual(await one.readRuntimeProjectionIntent(intentRead),{data:null},'historical receipt cannot restore an older head');
  assert.equal((await one.getMeasurementWork('tenant-a','registry','queue'))?.pending,true);
  assert.equal(((await one.getMeasurementWork('tenant-a','registry','queue'))?.effective as any).workGeneration,1);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(intent.install)));
  assert.deepEqual((await pool.query('select document from device_identity_measurement_work_commands where command_id=$1',[granted.request.commandId])).rows,commandBefore);

  failOutbox=true;
  await assert.rejects(one.transitionMeasurementWork({...request,registryId:'failure',assignmentId:'failure',commandId:'failure'},authority),/injected-outbox-failure/);
  failOutbox=false;
  for(const table of ['device_identity_measurement_work','device_identity_measurement_work_members'])
   assert.equal((await pool.query(`select count(*)::int as n from ${table} where registry_id='failure'`)).rows[0].n,0);
  assert.equal((await pool.query("select count(*)::int as n from device_identity_measurement_work_commands where command_id='failure'")).rows[0].n,0);
  await assert.rejects(pool.query('update device_identity_measurement_work_commands set document=document'),(error:any)=>error.code==='55000');
  await assert.rejects(pool.query('update device_identity_measurement_work_members set assignment_id=assignment_id'),(error:any)=>error.code==='55000');
  const {measurementEntitled:_entitled,...scope}=authority;
  const withdrawal=<T extends 'revoke'|'expire'>(action:T)=>({...scope,version:2 as const,action});
  const revoked:any=await one.transitionMeasurementWork({...request,commandId:'revoke',action:'revoke',expectedGeneration:2,holder:undefined},withdrawal('revoke'));
  await one.acknowledgeMeasurementWork(destinationAcks(ack(revoked.install)));
  await assert.rejects(one.transitionMeasurementWork({...request,commandId:'illegal-reset'},authority),/Historical/);
  const snapshot=await one.listMeasurementWorkForScopes('tenant-a',[{registryId:'registry',measurementBindingIds:[]}]);
  assert.deepEqual(snapshot.rows,[]);assert.deepEqual(snapshot.historyRegistryIds,['registry']);
  const dueAt=Date.now()+5000;
  const expiring:MeasurementWorkTransition={...request,registryId:'expiry-registry',assignmentId:'expiring',commandId:'expiring-grant',
   holder:{...request.holder!,expiresAt:new Date(dueAt).toISOString()}};
  const lease:any=await one.transitionMeasurementWork(expiring,authority);await one.acknowledgeMeasurementWork(destinationAcks(ack(lease.install)));
  if(Date.now()<dueAt)await assert.rejects(one.transitionMeasurementWork({...expiring,commandId:'premature-expire',action:'expire',expectedGeneration:1,holder:undefined},withdrawal('expire')),/not due/);
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,dueAt-Date.now()+20)));
  const expiryRace=await Promise.allSettled([
   one.transitionMeasurementWork({...expiring,commandId:'due-expire',action:'expire',expectedGeneration:1,holder:undefined},withdrawal('expire')),
   two.transitionMeasurementWork({...expiring,commandId:'due-takeover',action:'takeover',expectedGeneration:1,holder:{...request.holder!,publisherId:'replacement',expiresAt:new Date(Date.now()+120_000).toISOString()}},authority),
  ]);
  assert.equal(expiryRace.filter(row=>row.status==='fulfilled').length,1);
  const expiryIntent=(expiryRace.find(row=>row.status==='fulfilled') as PromiseFulfilledResult<any>).value;
  assert.equal(expiryIntent.install.fence.workGeneration,2);
  assert.equal(((await one.getMeasurementWork('tenant-a','expiry-registry','expiring'))?.effective as any).workGeneration,1);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(expiryIntent.install)));
  await assert.rejects(one.transitionMeasurementWork({...expiring,commandId:'expiry-reset'},authority),/Historical/);
  await pool.query("insert into device_identity_tenant_cutoffs(tenant_id,purge_id) values ('removed','purge-proof')");
  await assert.rejects(one.transitionMeasurementWork({...request,tenantId:'removed',commandId:'removed'},authority),(error:any)=>error.code==='55000');
  await one.transitionMeasurementWork({...request,tenantId:'tenant-b',registryId:'registry-b',commandId:'other-tenant'},authority);
  const automatic = { version: 1 as const, principalType: 'device_identity_reconciler' as const, action: 'grant' as const,
    calibrationVersion: 1, projectionSeq: 1, publisherId: 'worker-a' };
  const credential = { client: { clientId: 'worker-a', measurementRuntimeSession: {
    state: 'active', installationRef: 'install-a', sessionEpoch: 1, sourceInstanceId: 'source-a',
  } }, connector: { deviceId: 'device-a' },
    certificate: { validTo: new Date(Date.now() + 120_000).toISOString() } };
  await pool.query('insert into device_identity_devices(tenant_id,device_id,document) values($1,$2,$3)', ['tenant-a','device-a',credential.connector]);
  await pool.query('insert into device_identity_service_clients(tenant_id,client_id,document) values($1,$2,$3)', ['tenant-a','worker-a',credential.client]);
  await pool.query('insert into device_identity_service_client_certificates(tenant_id,client_id,serial,document) values($1,$2,$3,$4)', ['tenant-a','worker-a','serial-a',credential.certificate]);
  const grant = { ...request, registryId: 'count-registry', assignmentId: 'count-1', commandId: 'automatic-one',
    measurementBindingIds: ['count-1'], holder: { ...request.holder!, expiresAt: new Date(Date.now() + 30_000).toISOString() } };
  const both = await Promise.all([
    one.transitionMeasurementWork(grant, automatic, credential),
    two.transitionMeasurementWork(grant, automatic, credential),
  ]);
  assert.deepEqual(both[0], both[1], 'an identical concurrent command replays one immutable intent');
  assert.equal((await one.getMeasurementWork('tenant-a', 'count-registry', 'count-1'))?.effective, null);
  const installed = (both[0] as any).install;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(installed)));
  const renewal = await one.transitionMeasurementWork({
    ...grant, action: 'renew', commandId: 'automatic-renew', expectedGeneration: 1,
    holder: { ...grant.holder, expiresAt: credential.certificate.validTo },
  }, { ...automatic, action: 'renew' }, credential);
  const renewing = await one.getAuthorizedMeasurementWork('tenant-a', 'count-registry', 'count-1');
  assert.equal(renewing?.pending, true);
  assert.deepEqual(renewing?.effective, installed.fence, 'unacknowledged renewal retains the exact previous lease');
  const renewedInstall = (renewal as any).install;
  assert.equal(renewedInstall.fence.workGeneration, 1);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(renewedInstall)));
  assert.deepEqual((await one.getAuthorizedMeasurementWork('tenant-a', 'count-registry', 'count-1'))?.effective, renewedInstall.fence);
  const second = { ...grant, assignmentId: 'count-2', commandId: 'automatic-two', measurementBindingIds: ['count-2'] };
  await one.transitionMeasurementWork(second, automatic, credential);
  assert.equal((await one.getAuthorizedMeasurementWork('tenant-a','count-registry','count-1'))?.pending,false);
  assert.equal((await one.getMeasurementWork('tenant-a','count-registry','count-2'))?.pending,true);

  const cutoff = Date.now() + 2500;
  const short = { ...grant, registryId:'recovery-registry', assignmentId:'recovered', commandId:'expire-naturally',
    measurementBindingIds:['recovered'], holder:{ ...grant.holder, expiresAt:new Date(cutoff).toISOString() } };
  const held = { ...short, assignmentId:'held', commandId:'expire-explicitly', measurementBindingIds:['held'] };
  const original = (await one.transitionMeasurementWork(short, automatic, credential)).install as MeasurementWorkInstall;
  const heldOriginal = (await one.transitionMeasurementWork(held, automatic, credential)).install as MeasurementWorkInstall;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(original)));
  await one.acknowledgeMeasurementWork(destinationAcks(ack(heldOriginal)));
  await new Promise(resolve => setTimeout(resolve, Math.max(0, cutoff - Date.now() + 15)));

  const retirement = (await one.transitionMeasurementWork({ ...held, commandId:'explicit-expiry', action:'expire',
    expectedGeneration:1, holder:undefined }, withdrawal('expire'))).install as MeasurementWorkInstall;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(retirement)));
  const restore = { ...short, commandId:'natural-recovery', action:'takeover' as const, expectedGeneration:1,
    holder:{ ...short.holder, expiresAt:credential.certificate.validTo } };
  const autoTakeover = { ...automatic, action:'takeover' as const };
  await assert.rejects(one.transitionMeasurementWork({ ...restore, assignmentId:held.assignmentId,
    measurementBindingIds:held.measurementBindingIds, commandId:'blocked-recovery', expectedGeneration:2 }, autoTakeover, credential), /recoverable/);
  const previous = (await one.getMeasurementWork('tenant-a',short.registryId,short.assignmentId))!;
  assert.equal(await one.canRecoverAutomaticMeasurementWork({ ...previous, destinationAcks:{ analytics:ack(original) } },restore.holder,credential.client),false);
  assert.equal(await one.canRecoverAutomaticMeasurementWork(previous,{ ...restore.holder,sourceInstanceId:'different' },credential.client),false);
  const recovered = await Promise.all([one.transitionMeasurementWork(restore,autoTakeover,credential),
    two.transitionMeasurementWork(restore,autoTakeover,credential)]);
  assert.deepEqual(recovered[0],recovered[1]);
  const replacement = recovered[0].install as MeasurementWorkInstall;
  assert.deepEqual(replacement.fence.measurementBindingIds, original.fence.measurementBindingIds);
  assert.equal(replacement.fence.workGeneration,2);
  assert.equal((await one.getMeasurementWork('tenant-a',short.registryId,short.assignmentId))?.pending,true);
  await assert.rejects(one.acknowledgeMeasurementWork(destinationAcks(ack(original))), /complete pending intent/);
  await assert.rejects(one.acknowledgeMeasurementWork({ analytics:ack(replacement),alerts:ack(original) }), /Alerts ACK/);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(replacement)));
  assert.deepEqual((await one.getAuthorizedMeasurementWork('tenant-a',short.registryId,short.assignmentId))?.effective,replacement.fence);
  const closed = (await one.transitionMeasurementWork({ ...short, commandId:'close-recovery-fixture', action:'revoke',
    expectedGeneration:2,holder:undefined }, withdrawal('revoke'))).install as MeasurementWorkInstall;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(closed)));

  await one.revokeActiveCertificate({tenantId:'tenant-a',kind:'service_client',subjectId:'worker-a',actorId:'admin',reason:'revoked'});
  assert.equal(await one.stageMeasurementCertificateWithdrawals('tenant-a',2),1,'only acknowledged work can retire');
  const firstRetirement=(await one.listPendingMeasurementWork('tenant-a')).find(row=>row.fence.assignmentId==='count-1')!;
  assert.equal(firstRetirement.fence.state,'revoked');
  await one.acknowledgeMeasurementWork(destinationAcks(ack(firstRetirement)));
  const legacyTombstone=(await one.getMeasurementWork('tenant-a','count-registry','count-1'))!;
  assert.equal(legacyTombstone.certificateWithdrawal,'manual','legacy writer payload has no admission discriminator');
  assert.equal(await one.canTakeOverCertificateWithdrawal(legacyTombstone),true);
  assert.equal(await one.canTakeOverCertificateWithdrawal({...legacyTombstone,pending:true}),false);
  assert.equal(await one.canTakeOverCertificateWithdrawal((await one.getMeasurementWork('tenant-a','registry','queue'))!),false);

  const secondActive=(await one.listPendingMeasurementWork('tenant-a')).find(row=>row.fence.assignmentId==='count-2')!;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(secondActive)));
  assert.equal(await one.stageMeasurementCertificateWithdrawals('tenant-a',2),1);
  const secondRetirement=(await one.listPendingMeasurementWork('tenant-a')).find(row=>row.fence.assignmentId==='count-2')!;
  await one.acknowledgeMeasurementWork(destinationAcks(ack(secondRetirement)));
  const successor={...credential,client:{clientId:'legacy-successor'}};
  await pool.query('insert into device_identity_service_clients(tenant_id,client_id,document) values($1,$2,$3)',
    ['tenant-a',successor.client.clientId,successor.client]);
  await pool.query('insert into device_identity_service_client_certificates(tenant_id,client_id,serial,document) values($1,$2,$3,$4)',
    ['tenant-a',successor.client.clientId,'successor-serial',successor.certificate]);
  const takeover=(await one.transitionMeasurementWork({...grant,commandId:'legacy-successor',action:'takeover',expectedGeneration:2,
    holder:{...grant.holder,publisherId:successor.client.clientId,sourceInstanceId:'successor-source'}},
    {...automatic,action:'takeover',publisherId:successor.client.clientId},successor)).install as typeof firstRetirement;
  assert.equal(takeover.fence.workGeneration,3);
  assert.deepEqual(takeover.fence.measurementBindingIds,firstRetirement.fence.measurementBindingIds);
  await one.acknowledgeMeasurementWork(destinationAcks(ack(takeover)));
  const purge=new DeviceIdentityTenantPurgeService(db as never);
  assert.equal((await purge.purgeTenant('tenant-a')).ok,true);
  assert.deepEqual(await one.readRuntimeProjectionIntent(intentRead),{data:null});
  for(const table of ['device_identity_measurement_work','device_identity_measurement_work_members','device_identity_measurement_work_commands']){
   assert.equal((await pool.query(`select count(*)::int as n from ${table} where tenant_id='tenant-a'`)).rows[0].n,0);
   assert.ok((await pool.query(`select count(*)::int as n from ${table} where tenant_id='tenant-b'`)).rows[0].n>0);
  }
 }finally{
  await pool?.end();
  // Only this verified, generated Cloud test schema is removed. No owner tenant database is selected here.
  assert.match(schema,/^d1_assignment_[a-f0-9]{32}$/);
  await admin.query(`drop schema if exists ${schema} cascade`);await admin.end();
 }
});

function destinationAcks<T>(ack:T){return {analytics:ack,alerts:structuredClone(ack)};}

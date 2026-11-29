/* eslint-disable @typescript-eslint/no-explicit-any -- Boundary fixtures intentionally include forged input. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeasurementWorkAdminChangeSchema } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { AiWorkerController } from './ai-worker.controller';
import { AiWorkerAuthorityService } from './ai-worker-authority.service';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';

const requestBody = { contractVersion:'measurement-runtime-session.v1', requestId:'8de6b5fa-b172-4c6a-a489-e6315f38e4d0', sourceInstanceId:'source', expectedSessionEpoch:0 };
const expiry = () => new Date(Date.now()+30_000).toISOString();

test('internal session command authenticates before forwarding the trusted identity and strict body', async () => {
  const previousToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  try {
    const calls: any[] = [];
    const session = { create: async (...args:any[]) => { calls.push(args); return { data:{ state:'active' } }; } };
    const authority = { reconcileMeasurementRuntimeWork: async (...args: any[]) => {
      calls.push(args); return { data: { session: { state: 'active' } } };
    } };
    const controller = new AiWorkerController(authority as never, undefined, undefined, session as never);
    const input = { tenantId:'tenant', clientId:'client', certificateFingerprint:'verified-fingerprint', body:requestBody };
    await assert.rejects(controller.createMeasurementRuntimeSession({ ...input, internalToken:'wrong' }));
    await assert.rejects(controller.createMeasurementRuntimeSession({ ...input, body:{ ...requestBody, clientId:'forged' }, internalToken:'test-internal-token' }));
    await assert.rejects(controller.createMeasurementRuntimeSession({ ...input, certificateFingerprint:undefined, internalToken:'test-internal-token' }));
    assert.equal(calls.length, 0);
    assert.deepEqual(await controller.createMeasurementRuntimeSession({ ...input, internalToken:'test-internal-token' }), { data:{ state:'active' } });
    assert.deepEqual(calls, [['tenant','client','verified-fingerprint',requestBody]]);
    const work = { contractVersion: 'measurement-runtime-work.v1', registryId: 'registry',
      requestId: requestBody.requestId, sourceInstanceId: requestBody.sourceInstanceId };
    await assert.rejects(controller.createMeasurementRuntimeSession({ ...input,
      body: { ...work, expectedSessionEpoch: 7 }, internalToken: 'test-internal-token' }));
    assert.deepEqual(await controller.createMeasurementRuntimeSession({ ...input, body: work, internalToken: 'test-internal-token' }),
      { data: { session: { state: 'active' } } });
    assert.deepEqual(calls[1], ['tenant', 'client', 'verified-fingerprint', work, session]);
  } finally {
    if (previousToken === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN; else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = previousToken;
    if (previousFile === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE; else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  }
});

test('work change accepts exactly one active holder source and rejects holders for inactive actions', () => {
  const base = { registryId:'registry', assignmentId:'queue', measurementBindingIds:['binding'], commandId:'command', action:'grant', expectedGeneration:0, reason:'approved' };
  const sessionLease = { expiresAt:expiry() }, holder = { installationRef:'installation', sessionEpoch:1, sourceInstanceId:'source', expiresAt:sessionLease.expiresAt };
  assert.equal(MeasurementWorkAdminChangeSchema.safeParse({ ...base, sessionLease }).success, true);
  assert.equal(MeasurementWorkAdminChangeSchema.safeParse({ ...base, holder }).success, true);
  assert.equal(MeasurementWorkAdminChangeSchema.safeParse(base).success, false);
  assert.equal(MeasurementWorkAdminChangeSchema.safeParse({ ...base, holder, sessionLease }).success, false);
  for (const action of ['revoke','expire']) {
    assert.equal(MeasurementWorkAdminChangeSchema.safeParse({ ...base, action, expectedGeneration:1, sessionLease }).success, false);
    assert.equal(MeasurementWorkAdminChangeSchema.safeParse({ ...base, action, expectedGeneration:1 }).success, true);
  }
});

test('holder derivation uses published camera proof and fresh IAM; revoked or expired state cannot fall back', async () => {
  const client:any = { tenantId:'tenant', clientId:'client', adminStatus:'active', requestedPurposes:['ai_rule_measurements_ingest'], topologySyncAssociationVersion:1,
    topologySyncBinding:{connectorDeviceId:'device',connectorAgentId:'agent',cameraRefs:['camera']},
    measurementRuntimeSession:{state:'active',installationRef:'installation',sessionEpoch:2,sourceInstanceId:'source',connectorDeviceId:'device',connectorAgentId:'agent',associationVersion:1,certificateFingerprint:'fp'} };
  const connector:any = {tenantId:'tenant',deviceId:'device',status:'active',cameras:[{cameraId:'camera',agentId:'agent'}]};
  const cert:any = {tenantId:'tenant',clientId:'client',fingerprint:'fp',validFrom:new Date(Date.now()-60_000).toISOString(),validTo:new Date(Date.now()+120_000).toISOString()};
  const proof:any = {tenantId:'tenant',registryId:'registry',measurementBindingIds:['binding'],cameraRef:'camera',connectorAgentId:'agent',siteId:'site',calibrationVersion:1,projectionSeq:1,enabled:true};
  const calls:any[]=[]; let allowed=true;
  const owner = new AiWorkerAuthorityService({getServiceClient:async()=>client,getDevice:async()=>connector,getActiveCertificate:async()=>cert} as never,
    {validateMeasurementWork:async(input:any)=>{calls.push(['proof',input]);return {...proof};}} as never,
    {assertCamera:async(...args:any[])=>{calls.push(['iam',...args]);if(!allowed)throw new Error('denied');}} as never);
  const until=expiry();
  assert.deepEqual(await owner.currentMeasurementHolder('tenant','client','registry',['binding'],until),
    {publisherId:'client',installationRef:'installation',sessionEpoch:2,sourceInstanceId:'source',expiresAt:until});
  assert.deepEqual(calls[0],['proof',{tenantId:'tenant',registryId:'registry',measurementBindingIds:['binding']}]);
  assert.deepEqual(calls[1],['iam','tenant','client','registry']);
  proof.measurementBindingIds=['other']; await assert.rejects(owner.currentMeasurementHolder('tenant','client','registry',['binding'],until)); proof.measurementBindingIds=['binding'];
  allowed=false; await assert.rejects(owner.currentMeasurementHolder('tenant','client','registry',['binding'],until)); allowed=true;
  await assert.rejects(owner.currentMeasurementHolder('tenant','client','registry',['binding'],new Date(Date.now()-1).toISOString()));
  cert.revokedAt=new Date().toISOString(); await assert.rejects(owner.currentMeasurementHolder('tenant','client','registry',['binding'],until)); delete cert.revokedAt;
  client.measurementRuntimeSession.state='revoked'; await assert.rejects(owner.currentMeasurementHolder('tenant','client','registry',['binding'],until));
});

test('client writes cannot inject owner session and reads omit the private record', async () => {
  const owner=Object.create(DeviceIdentityAuthorityService.prototype) as DeviceIdentityAuthorityService;
  const row={tenantId:'tenant',clientId:'client',adminStatus:'active',requestedPurposes:[],measurementRuntimeSession:{certificateFingerprint:'private-fingerprint',requestHash:'private-hash'}};
  Object.assign(owner,{store:{requireServiceClient:async()=>row,getActiveCertificate:async()=>null,listCertificates:async()=>[]},integrations:{isWatchlistSyncEnabled:async()=>false}});
  await assert.rejects(owner.serviceClientCreate('tenant',{clientId:'client',measurementRuntimeSession:{}},'admin'));
  await assert.rejects(owner.serviceClientUpdate('tenant','client',{measurementRuntimeSession:{}},'admin'));
  const result=await owner.serviceClientGet('tenant','client');
  assert.equal(Object.prototype.hasOwnProperty.call(result.data,'measurementRuntimeSession'),false);
  assert.doesNotMatch(JSON.stringify(result),/private-fingerprint|private-hash/);
});

test('human lease change obtains the holder from the owner and binds the routed client', async () => {
  const owner=Object.create(DeviceIdentityAuthorityService.prototype) as DeviceIdentityAuthorityService;
  const calls:any[]=[];
  const holder={publisherId:'client',installationRef:'installation',sessionEpoch:2,sourceInstanceId:'source',expiresAt:expiry()};
  Object.assign(owner,{store:{requireServiceClient:async()=>({clientId:'client'})},measurementWorkAuthority:{
    currentMeasurementHolder:async(...args:any[])=>{calls.push(['holder',...args]);return holder;},
    transitionMeasurementWork:async(...args:any[])=>{calls.push(['transition',...args]);return {data:{result:'pending_writer_ack'}};},
  }});
  const change={registryId:'registry',assignmentId:'queue',measurementBindingIds:['binding'],commandId:'command',action:'grant',expectedGeneration:0,reason:'approved',sessionLease:{expiresAt:holder.expiresAt}};
  const authority={actorId:'admin',principalType:'user',permissionId:'topology.service_identity.configure',reason:'approved',allowedRegistryIds:['registry'],measurementEntitled:true};
  const result=await owner.serviceClientUpdate('tenant','client',{measurementWorkAssignment:change},'admin',authority);
  assert.deepEqual(result,{data:{result:'pending_writer_ack'}});
  assert.deepEqual(calls[0],['holder','tenant','client','registry',['binding'],holder.expiresAt]);
  assert.deepEqual(calls[1][1].holder,holder);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[1][1],'sessionLease'),false);
});

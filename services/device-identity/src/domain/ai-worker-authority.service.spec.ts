/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiWorkerAuthorityService } from './ai-worker-authority.service';
import { AiWakeRuntimeSnapshotSchema } from '@veyviz/contracts';

test('measurement lifecycle requires current human scope, purpose, published bundle and explicit installation', async () => {
  const f = fixture();
  f.client.requestedPurposes = ['ai_rule_measurements_ingest'];
  f.client.aiWorkerAssignment.grant.scopeRefs = ['binding-1'];
  f.client.aiWorkerAssignment.scopeCameraRelations = [{cameraRef:'camera-1',scopeRef:'binding-1'}];
  const calls: any[] = [];
  const owner = new AiWorkerAuthorityService({...f.store, currentMeasurementCommercialAuthority: async () => undefined, transitionMeasurementWork: async (...args: any[]) => {calls.push(args);return {result:'pending_writer_ack'};}} as never,
    {validateMappings:async()=>({valid:true}), validateMeasurementWork:async()=>({tenantId:'tenant-a',registryId:'registry-1',measurementBindingIds:['binding-1'],cameraRef:'camera-1',connectorAgentId:'agent-1',siteId:'site-1',calibrationVersion:1,projectionSeq:1,enabled:true})} as never);
  const input = {tenantId:'tenant-a',registryId:'registry-1',assignmentId:'queue',measurementBindingIds:['binding-1'],commandId:'grant-1',action:'grant',expectedGeneration:0,
    holder:{publisherId:'ai-1',installationRef:'install-1',sessionEpoch:3,sourceInstanceId:'worker-process-1',expiresAt:new Date(Date.now()+30_000).toISOString()}};
  const authority = {actorId:'admin-a',principalType:'user',permissionId:'topology.service_identity.configure',reason:'approved',allowedRegistryIds:['registry-1'],measurementEntitled:true};
  for (const patch of [{actorId:''},{principalType:'service_client'},{allowedRegistryIds:[]},{measurementEntitled:false}])
    await assert.rejects(owner.transitionMeasurementWork(input,{...authority,...patch}));
  await assert.rejects(owner.transitionMeasurementWork({...input,actorId:'forged'},authority));
  await assert.rejects(owner.transitionMeasurementWork({...input,holder:{...input.holder,installationRef:'unbound'}},authority));
  assert.equal(calls.length,0);
  assert.equal((await owner.transitionMeasurementWork(input,authority)).data.result,'pending_writer_ack');
  assert.equal(calls.length,1);
  f.client.aiWorkerAssignment.grant.cameraRefs=['registry-1'];
  f.client.aiWorkerAssignment.scopeCameraRelations=[{cameraRef:'registry-1',scopeRef:'binding-1'}];
  f.connector.cameras=[{agentId:'agent-1',cameraId:'registry-1',siteId:'site-1'}];
  assert.equal((await owner.transitionMeasurementWork(input,authority)).data.result,'pending_writer_ack');
  assert.equal(calls.length,2);
  const wrongAgent=new AiWorkerAuthorityService({...f.store,transitionMeasurementWork:async()=>{throw new Error('must not write');}} as never,
    {validateMappings:async()=>({valid:true}),validateMeasurementWork:async()=>({tenantId:'tenant-a',registryId:'registry-1',measurementBindingIds:['binding-1'],cameraRef:'camera-1',connectorAgentId:'unrelated-agent',siteId:'site-1',calibrationVersion:1,projectionSeq:1,enabled:true})} as never);
  await assert.rejects(wrongAgent.transitionMeasurementWork(input,authority),/unauthorized/);
  f.connector.cameras=[{agentId:'agent-1',cameraId:'camera-1',siteId:'site-1'}];
  await assert.rejects(owner.transitionMeasurementWork(input,authority),/unauthorized/);
  f.client.requestedPurposes = ['ai_jobs'];
  await assert.rejects(owner.transitionMeasurementWork(input,authority),/unauthorized/);
  assert.equal(calls.length,2);
});

test('measurement resolve is read-only and rejects pending, revoked, expired and stale sessions', async () => {
  const f = fixture();
  f.client.requestedPurposes = ['ai_rule_measurements_ingest'];
  f.client.aiWorkerAssignment.grant.scopeRefs = ['binding-1'];
  f.client.aiWorkerAssignment.scopeCameraRelations = [{cameraRef:'camera-1',scopeRef:'binding-1'}];
  const request = {tenantId:'tenant-a',registryId:'registry-1',assignmentId:'queue',measurementBindingIds:['binding-1'],publisherId:'ai-1',installationRef:'install-1',sessionEpoch:3,sourceInstanceId:'source-1'};
  let effective: any = null;
  const store = {...f.store,getMeasurementWork:async()=>({effective,effectiveAuthorityEventId:'ack-1'}),getAuthorizedMeasurementWork:async()=>({effective,effectiveAuthorityEventId:'ack-1'})};
  const owner = new AiWorkerAuthorityService(store as never,{validateMappings:async()=>({valid:true}),validateMeasurementWork:async()=>({tenantId:'tenant-a',registryId:'registry-1',measurementBindingIds:['binding-1'],cameraRef:'camera-1',connectorAgentId:'agent-1',siteId:'site-1',calibrationVersion:1,projectionSeq:1,enabled:true})} as never);
  await assert.rejects(owner.resolveMeasurementWork(request),/unauthorized/);
  effective = {...request,workGeneration:1,state:'active',expiresAt:new Date(Date.now()+30_000).toISOString()};
  assert.equal((await owner.resolveMeasurementWork(request)).data.fence.workGeneration,1);
  for (const patch of [{state:'revoked'},{expiresAt:new Date(Date.now()-1).toISOString()},{sessionEpoch:2},{publisherId:'other'}]) {
    const before = effective; effective = {...effective,...patch};
    await assert.rejects(owner.resolveMeasurementWork(request),/unauthorized/); effective = before;
  }
});

test('complete current camera snapshot retains inactive/missing workers and supports 256 enabled bindings', async () => {
  const f=fixture(),ids=Array.from({length:256},(_,i)=>`binding-${String(i).padStart(3,'0')}`);
  f.client.requestedPurposes=['ai_rule_measurements_ingest'];f.client.aiWorkerAssignment.grant.scopeRefs=ids;
  f.client.aiWorkerAssignment.scopeCameraRelations=ids.map(scopeRef=>({scopeRef,cameraRef:'camera-1'}));
  const fence=(i:number)=>({tenantId:'tenant-a',registryId:'registry-1',assignmentId:`assignment-${i}`,measurementBindingIds:[ids[i]],publisherId:'ai-1',
    installationRef:'install-1',sessionEpoch:3,sourceInstanceId:'source',workGeneration:1,state:'active',expiresAt:new Date(Date.now()+30_000).toISOString()});
  const docs=Array.from({length:5},(_,i)=>({desired:fence(i),effective:fence(i),effectiveAuthorityEventId:`ack-${i}`,pending:false}));
  docs[1].effective.expiresAt=new Date(Date.now()-1).toISOString();docs[2].effective.state='revoked';docs[3].pending=true;docs[4].effective.publisherId='foreign';
  const reads:any[]=[];
  const service=new AiWorkerAuthorityService({...f.store,listMeasurementWorkForScopes:async(tenant:string,scopes:any[])=>{reads.push([tenant,scopes[0].registryId,scopes[0].measurementBindingIds]);return {rows:docs,historyRegistryIds:['registry-1'],legacyEligibleRegistryIds:[]};}} as never,
    {validateMappings:async()=>({valid:true}),validateMeasurementWork:async()=>({tenantId:'tenant-a',registryId:'registry-1',measurementBindingIds:ids,
      cameraRef:'camera-1',connectorAgentId:'agent-1',siteId:'site-1',calibrationVersion:7,projectionSeq:12,enabled:true})} as never);
  const result=await service.measurementWorkForCamera({tenantId:'tenant-a',registryId:'registry-1',measurementBindingIds:ids});
  assert.deepEqual(reads,[['tenant-a','registry-1',ids]]);
  assert.equal(result.data.complete,true);
  assert.equal(result.data.legacyEligible,false);
  assert.deepEqual(result.data.assignments.slice(0,5).map(item=>item.status),['active','expired','revoked','pending_writer_ack','unavailable']);
  assert.equal(result.data.assignments.filter(item=>item.status==='missing').flatMap(item=>item.measurementBindingIds as string[]).length,251);
  assert.equal((result.data.assignments[0].authority as any).projectionSeq,12);
  assert.equal(result.data.assignments[3].authority,undefined);
});

function topologyFixture() {
  const f = fixture();
  f.client.requestedPurposes = ['topology_sync'];
  f.client.topologySyncAssociationVersion = 17;
  f.client.topologySyncBinding = { connectorDeviceId: 'device-1', connectorAgentId: 'agent-1', cameraRefs: ['camera-1'] };
  delete f.client.aiWorkerAssignment;
  const notice = { ...f.notice, kind: 'ai.sync.changed', family: 'topology', associationVersion: 17 };
  return { ...f, topologyNotice: notice };
}

test('topology-only binding emits the HTTPS epoch and authorizes no AI jobs', async () => {
  const f = topologyFixture();
  assert.deepEqual((await f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'topology' })).data.aiWakeAssociations,
    [{ tenantId: 'tenant-a', serviceClientId: 'ai-1', connectorAgentId: 'agent-1', connectorDeviceId: 'device-1',
      associationVersion: 17, enabled: true, family: 'topology' }]);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.topologyNotice })).data.authorized, true);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.notice })).data.authorized, false);
  await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }), /unauthorized/);
  await assert.rejects(f.service.authorizeRequest({ tenantId: 'tenant-a', request: f.request }), /unauthorized/);
  assert.deepEqual((await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations, []);
});

test('topology binding denies stale epoch, wrong routing, revoked certificates and withdrawn authority', async () => {
  for (const mutate of [
    (f: ReturnType<typeof topologyFixture>) => { f.topologyNotice.associationVersion = 16; },
    (f: ReturnType<typeof topologyFixture>) => { f.topologyNotice.connectorAgentId = 'wrong-agent'; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.tenantId = 'other-tenant'; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.topologySyncBinding.connectorDeviceId = 'wrong-device'; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.topologySyncBinding.connectorAgentId = 'wrong-agent'; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.topologySyncBinding.cameraRefs = ['unknown-camera']; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.requestedPurposes = ['calibration_readiness']; },
    (f: ReturnType<typeof topologyFixture>) => { f.client.adminStatus = 'bootstrap_blocked'; },
    (f: ReturnType<typeof topologyFixture>) => { f.cert.revokedAt = new Date().toISOString(); },
    (f: ReturnType<typeof topologyFixture>) => { f.deviceCert.revokedAt = new Date().toISOString(); },
    (f: ReturnType<typeof topologyFixture>) => { f.deviceCert.validFrom = 'not-a-date'; },
    (f: ReturnType<typeof topologyFixture>) => { f.connector.status = 'revoked'; },
    (f: ReturnType<typeof topologyFixture>) => { f.connector.mqttIdentityEnabled = false; },
    (f: ReturnType<typeof topologyFixture>) => { delete f.client.topologySyncBinding; },
  ]) {
    const f = topologyFixture();
    mutate(f);
    assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.topologyNotice })).data.authorized, false);
  }
  const f = topologyFixture();
  await assert.rejects(f.service.authorizeNotice({ tenantId: 'other-tenant', notice: f.topologyNotice }), /invalid AI wake/);
  const invalidOwner = new AiWorkerAuthorityService(f.store as never, { validateMappings: async () => ({ valid: false }) } as never);
  assert.deepEqual((await invalidOwner.runtimeSnapshot({ tenantId: 'tenant-a', family: 'topology' })).data.aiWakeAssociations, []);
});

test('dual-purpose client retains separate topology and job epochs and notice authority', async () => {
  const f = fixture();
  f.client.requestedPurposes.push('topology_sync');
  f.client.topologySyncAssociationVersion = 17;
  f.client.topologySyncBinding = { connectorDeviceId: 'device-1', connectorAgentId: 'agent-1', cameraRefs: ['camera-1'] };
  const jobs = (await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations;
  const topology = (await f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'topology' })).data.aiWakeAssociations;
  assert.equal(jobs[0].associationVersion, 2);
  assert.equal(jobs[0].family, undefined);
  assert.equal(topology[0].associationVersion, 17);
  assert.equal(topology[0].family, 'topology');
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.notice })).data.authorized, true);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: {
    ...f.notice, kind: 'ai.sync.changed', family: 'observation_configuration',
  } })).data.authorized, true);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: { ...f.notice, kind: 'ai.sync.changed', family: 'topology' } })).data.authorized, false);
  assert.deepEqual((await f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'watchlist' })).data.aiWakeAssociations, []);
  await assert.rejects(f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'observation_configuration' }), /invalid AI association/);
});

function watchlistFixture() {
  const f = topologyFixture();
  f.client.requestedPurposes.push('watchlist_sync');
  return { ...f, watchlistNotice: { ...f.topologyNotice, family: 'watchlist' } };
}

test('Watchlist uses the current MQTT binding and independent sync permission without AI jobs', async () => {
  const f = watchlistFixture();
  const snapshot = (await f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'watchlist' })).data;
  assert.deepEqual(AiWakeRuntimeSnapshotSchema.parse(snapshot).aiWakeAssociations, [{
    tenantId: 'tenant-a', serviceClientId: 'ai-1', connectorAgentId: 'agent-1', connectorDeviceId: 'device-1',
    associationVersion: 17, enabled: true, family: 'watchlist',
  }]);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.watchlistNotice })).data.authorized, true);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.notice })).data.authorized, false);
  assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: {
    ...f.watchlistNotice, family: 'observation_configuration',
  } })).data.authorized, false);
  await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }), /unauthorized/);
  await assert.rejects(f.service.authorizeRequest({ tenantId: 'tenant-a', request: f.request }), /unauthorized/);
  assert.deepEqual((await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations, []);
});

test('Watchlist refuses withdrawn permission, invalid identities, certificates, transport and mappings', async () => {
  for (const mutate of [
    (f: ReturnType<typeof watchlistFixture>) => { f.client.requestedPurposes = ['topology_sync']; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.requestedPurposes = ['watchlist_sync']; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.adminStatus = 'bootstrap_blocked'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.clientId = 'foreign-client'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.tenantId = 'foreign-tenant'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.topologySyncTransport = 'webhook'; },
    (f: ReturnType<typeof watchlistFixture>) => { delete f.client.topologySyncBinding; },
    (f: ReturnType<typeof watchlistFixture>) => { f.client.topologySyncBinding.cameraRefs = ['unknown-camera']; },
    (f: ReturnType<typeof watchlistFixture>) => { f.connector.cameras = []; },
    (f: ReturnType<typeof watchlistFixture>) => { f.connector.status = 'revoked'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.cert.revokedAt = new Date().toISOString(); },
    (f: ReturnType<typeof watchlistFixture>) => { f.cert.clientId = 'foreign-client'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.cert.validTo = new Date(Date.now() - 1000).toISOString(); },
    (f: ReturnType<typeof watchlistFixture>) => { f.deviceCert.revokedAt = new Date().toISOString(); },
    (f: ReturnType<typeof watchlistFixture>) => { f.deviceCert.tenantId = 'foreign-tenant'; },
    (f: ReturnType<typeof watchlistFixture>) => { f.connector.mqttIdentityEnabled = false; },
  ]) {
    const f = watchlistFixture(); mutate(f);
    assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.watchlistNotice })).data.authorized, false);
    // Foreign candidate ownership is an error rather than a silently accepted row.
    if (f.client.tenantId === 'tenant-a')
      assert.deepEqual((await f.service.runtimeSnapshot({ tenantId: 'tenant-a', family: 'watchlist' })).data.aiWakeAssociations, []);
  }
  for (const patch of [{ associationVersion: 16 }, { serviceClientId: 'foreign-client' }, { connectorAgentId: 'foreign-agent' }]) {
    const f = watchlistFixture();
    assert.equal((await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: { ...f.watchlistNotice, ...patch } })).data.authorized, false);
  }
  const f = watchlistFixture();
  await assert.rejects(f.service.authorizeNotice({ tenantId: 'foreign-tenant', notice: f.watchlistNotice }), /invalid AI wake/);
  const invalidOwner = new AiWorkerAuthorityService(f.store as never, { validateMappings: async () => ({ valid: false }) } as never);
  assert.deepEqual((await invalidOwner.runtimeSnapshot({ tenantId: 'tenant-a', family: 'watchlist' })).data.aiWakeAssociations, []);
});

function fixture() {
  const grant = {
    association: {
      tenantId: 'tenant-a',
      connectorAgentId: 'agent-1',
      serviceClientId: 'ai-1',
      associationVersion: 2,
      enabled: true,
    },
    installationRef: 'install-1',
    sessionEpoch: 3,
    capabilities: { picture_review: 1 },
    cameraRefs: ['camera-1'],
    scopeRefs: ['zone-1'],
    kinds: ['observation_analysis'],
  };
  const client: Record<string, any> = {
    tenantId: 'tenant-a',
    clientId: 'ai-1',
    adminStatus: 'active',
    requestedPurposes: ['ai_jobs'],
    aiWorkerAssignment: {
      connectorDeviceId: 'device-1',
      state: 'active',
      scopeCameraRelations: [{ scopeRef: 'zone-1', cameraRef: 'camera-1' }],
      grant,
    },
  };
  const cert: Record<string, any> = {
    tenantId: 'tenant-a',
    clientId: 'ai-1',
    validFrom: new Date(Date.now() - 60000).toISOString(),
    validTo: new Date(Date.now() + 60000).toISOString(),
  };
  const deviceCert: Record<string, any> = { ...cert, clientId: undefined, deviceId: 'device-1' };
  const connector: Record<string, any> = {
    tenantId: 'tenant-a',
    deviceId: 'device-1',
    status: 'active',
    mqttIdentityEnabled: true,
    agents: ['agent-1'],
    cameras: [{ agentId: 'agent-1', cameraId: 'camera-1', siteId: 'site-1' }],
  };
  const reads: unknown[][] = [];
  const store = {
    listAiAssignmentCandidates: async () => [client],
    listTopologySyncCandidates: async () => [client],
    listAiAssignmentCandidateIdsForRequest: async () => ['ai-1'],
    getServiceClient: async (tenant: string, id: string) => {
      reads.push(['client', tenant, id]);
      return client;
    },
    getActiveCertificate: async (...args: unknown[]) => {
      reads.push(['certificate', ...args]);
      return args[1] === 'device' ? deviceCert : cert;
    },
    getDevice: async (tenant: string, id: string) => {
      reads.push(['device', tenant, id]);
      return connector;
    },
  };
  const topology = {
    validateMappings: async (...args: unknown[]) => {
      reads.push(['topology', ...args]);
      return { valid: true, aiScopeValid: true };
    },
  };
  const service = new AiWorkerAuthorityService(store as never, topology as never);
  const identity = {
    kind: 'service_client',
    tenantId: 'tenant-a',
    serviceClientId: 'ai-1',
    installationRef: 'install-1',
    sessionEpoch: 3,
  };
  const request = {
    schemaVersion: 'veyviz.ai-job.v1.target',
    requestId: 'request-1',
    kind: 'observation_analysis',
    binding: {
      ...grant.association,
      enabled: undefined,
      jobId: 'job-1',
      cameraRef: 'camera-1',
      scopeKind: 'zone',
      scopeRef: 'zone-1',
      sourceEpoch: 'epoch-1',
      configurationRevision: 'config-1',
      recipeVersion: 'recipe-1',
      providerVersion: 'provider-1',
      modelGeneration: 'model-1',
    },
    capability: 'picture_review',
    requestedInterval: {
      from: new Date(Date.now() - 1000).toISOString(),
      to: new Date().toISOString(),
    },
    createdAt: new Date().toISOString(),
    deadlineAt: new Date(Date.now() + 60000).toISOString(),
    priority: 1,
    costBudget: { maxRuntimeMs: 1000 },
    requester: { owner: 'alerts', referenceId: 'alert-1', generation: 1 },
  };
  delete (request.binding as any).enabled;
  const notice = {
    schemaVersion: 'veyviz.ai-wake.v1',
    noticeId: 'notice-1',
    kind: 'ai.jobs.available',
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-1',
    serviceClientId: 'ai-1',
    associationVersion: 2,
    createdAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  return {
    deviceCert,
    store,
    service,
    client,
    cert,
    connector,
    grant,
    identity,
    request,
    notice,
    reads,
    topology,
  };
}

test('resolves only the persisted own worker grant and validates current topology', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }), {
    data: f.grant,
  });
  assert.deepEqual(
    f.reads.find((row) => row[0] === 'certificate'),
    ['certificate', 'tenant-a', 'service_client', 'ai-1'],
  );
  assert.deepEqual(
    f.reads.find((row) => row[0] === 'topology'),
    [
      'topology',
      'tenant-a',
      ['agent-1'],
      [{ agentId: 'agent-1', cameraId: 'camera-1', siteId: 'site-1' }],
      undefined,
    ],
  );
});

test('fails closed for missing assignment, disabled client/purpose/cert/connector/mapping', async () => {
  const mutations: Array<(f: ReturnType<typeof fixture>) => void> = [
    (f) => {
      delete f.client.aiWorkerAssignment;
    },
    (f) => {
      f.client.adminStatus = 'disabled';
    },
    (f) => {
      f.client.requestedPurposes = [];
    },
    (f) => {
      f.cert.revokedAt = new Date().toISOString();
    },
    (f) => {
      f.cert.validTo = new Date(Date.now() - 1).toISOString();
    },
    (f) => {
      f.cert.clientId = 'other-client';
    },
    (f) => {
      f.connector.tenantId = 'tenant-b';
    },
    (f) => {
      f.connector.status = 'disabled';
    },
    (f) => {
      f.connector.cameras = [];
    },
    (f) => {
      f.connector.cameras[0].agentId = 'other-agent';
    },
    (f) => {
      f.grant.association.enabled = false;
    },
    (f) => {
      f.grant.association.serviceClientId = 'other-client';
    },
  ];
  for (const mutate of mutations) {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }));
  }
});

test('rejects body grants, cross-tenant identities, stale installation and session', async () => {
  const f = fixture();
  for (const identity of [
    { ...f.identity, tenantId: 'tenant-b' },
    { ...f.identity, kind: 'device' },
    { ...f.identity, installationRef: 'old' },
    { ...f.identity, sessionEpoch: 2 },
  ]) {
    await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity }));
  }
  await assert.rejects(
    f.service.resolve({ tenantId: 'tenant-a', identity: f.identity, grant: f.grant }),
  );
});

test('rechecks grants on every read rather than caching a revoked assignment', async () => {
  const f = fixture();
  await f.service.resolve({ tenantId: 'tenant-a', identity: f.identity });
  f.client.adminStatus = 'disabled';
  await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }));
});

test('source request authorization enforces camera, scope, capability, kind and association version', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.authorizeRequest({ tenantId: 'tenant-a', request: f.request }), {
    data: f.grant,
  });
  for (const binding of [
    { ...f.request.binding, cameraRef: 'other-camera' },
    { ...f.request.binding, scopeRef: 'other-scope' },
    { ...f.request.binding, associationVersion: 1 },
  ]) {
    await assert.rejects(
      f.service.authorizeRequest({ tenantId: 'tenant-a', request: { ...f.request, binding } }),
    );
  }
  for (const patch of [{ capability: 'unknown' }, { kind: 'read_investigation' }]) {
    await assert.rejects(
      f.service.authorizeRequest({ tenantId: 'tenant-a', request: { ...f.request, ...patch } }),
    );
  }
});

test('keeps typed scope additive for AI request kinds that predate the scope field', async () => {
  const f = fixture();
  const { scopeKind: _scopeKind, ...binding } = f.request.binding;
  assert.deepEqual(
    await f.service.authorizeRequest({
      tenantId: 'tenant-a',
      request: { ...f.request, binding },
    }),
    { data: f.grant },
  );
  assert.equal(
    f.reads.some((row) => row[0] === 'topology' && row[4] !== undefined),
    false,
  );
});

test('resolves exactly one current owner assignment for a typed camera scope', async () => {
  const f = fixture();
  assert.deepEqual(
    await f.service.resolveRequestAssignment({
      tenantId: 'tenant-a',
      cameraRef: 'camera-1',
      scopeKind: 'zone',
      scopeRef: 'zone-1',
      capability: 'picture_review',
      kind: 'observation_analysis',
    }),
    {
      data: {
        tenantId: 'tenant-a',
        serviceClientId: 'ai-1',
        connectorAgentId: 'agent-1',
        associationVersion: 2,
      },
    },
  );
  const currentScopeCheck = f.reads.find(
    (row) => row[0] === 'topology' && (row[1] as string) === 'tenant-a' && row.length === 5,
  );
  assert.deepEqual(currentScopeCheck?.[4], {
    cameraRef: 'camera-1',
    scopeKind: 'zone',
    scopeRef: 'zone-1',
    connectorAgentId: 'agent-1',
  });
});

test('refuses missing, stale, ambiguous, oversized and topology-unavailable assignment lookups', async () => {
  const request = {
    tenantId: 'tenant-a',
    cameraRef: 'camera-1',
    scopeKind: 'zone',
    scopeRef: 'zone-1',
    capability: 'picture_review',
    kind: 'observation_analysis',
  };
  const missing = fixture();
  missing.store.listAiAssignmentCandidateIdsForRequest = async () => [];
  await assert.rejects(missing.service.resolveRequestAssignment(request));

  const stale = fixture();
  stale.client.aiWorkerAssignment.scopeCameraRelations = [];
  await assert.rejects(stale.service.resolveRequestAssignment(request));

  const ambiguous = fixture();
  ambiguous.store.listAiAssignmentCandidateIdsForRequest = async () => ['ai-1', 'ai-1'];
  await assert.rejects(ambiguous.service.resolveRequestAssignment(request));

  const oversized = fixture();
  oversized.store.listAiAssignmentCandidateIdsForRequest = async () => Array(65).fill('ai-1');
  await assert.rejects(
    oversized.service.resolveRequestAssignment(request),
    (error: any) => error.getStatus() === 503,
  );

  const topologyUnavailable = fixture();
  topologyUnavailable.topology.validateMappings = async () => ({
    valid: true,
    aiScopeValid: false,
  });
  await assert.rejects(topologyUnavailable.service.resolveRequestAssignment(request));
});

test('notice authorization rejects stale, future, revoked or disabled MQTT assignments', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.notice }), {
    data: { authorized: true },
  });
  for (const patch of [
    { associationVersion: 1 },
    { createdAt: new Date(Date.now() + 1000).toISOString() },
    { expiresAt: new Date(Date.now() - 1).toISOString() },
  ]) {
    assert.deepEqual(
      await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: { ...f.notice, ...patch } }),
      { data: { authorized: false } },
    );
  }
  f.connector.mqttIdentityEnabled = false;
  assert.deepEqual(await f.service.authorizeNotice({ tenantId: 'tenant-a', notice: f.notice }), {
    data: { authorized: false },
  });
});

test('missing or unavailable topology proof cannot authorize the worker', async () => {
  const f = fixture();
  f.topology.validateMappings = async () => ({ valid: false, aiScopeValid: false });
  await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }));
  f.topology.validateMappings = async () => {
    throw new Error('topology unavailable');
  };
  await assert.rejects(f.service.resolve({ tenantId: 'tenant-a', identity: f.identity }));
});

test('wake snapshot checks both actual certificates and preserves HTTPS fallback', async () => {
  const f = fixture();
  assert.deepEqual(
    (await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations,
    [
      {
        tenantId: 'tenant-a',
        connectorDeviceId: 'device-1',
        connectorAgentId: 'agent-1',
        serviceClientId: 'ai-1',
        associationVersion: 2,
        enabled: true,
      },
    ],
  );
  f.deviceCert.revokedAt = new Date().toISOString();
  assert.deepEqual(
    (await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations,
    [],
  );
  assert.equal(
    (await f.service.resolve({ tenantId: 'tenant-a', identity: f.identity })).data.association
      .serviceClientId,
    'ai-1',
  );
});
test('pending or unlinked association cannot enter wake snapshot', async () => {
  const f = fixture();
  f.client.aiWorkerAssignment = { state: 'disabled', associationVersion: 3 };
  assert.deepEqual(
    (await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations,
    [],
  );
});
test('snapshot fails unavailable rather than returning a truncated or cross-tenant list', async () => {
  const f = fixture();
  f.store.listAiAssignmentCandidates = async () => Array(10001).fill(f.client);
  await assert.rejects(
    f.service.runtimeSnapshot({ tenantId: 'tenant-a' }),
    (e: any) => e.getStatus() === 503,
  );
  f.store.listAiAssignmentCandidates = async () => [{ ...f.client, tenantId: 'other' }];
  await assert.rejects(
    f.service.runtimeSnapshot({ tenantId: 'tenant-a' }),
    (e: any) => e.getStatus() === 503,
  );
});

for (const invalid of [
  { tenantId: 'other' },
  { deviceId: 'other' },
  { validFrom: '2099-01-01T00:00:00Z' },
  { validTo: '2020-01-01T00:00:00Z' },
]) {
  test(`wake snapshot excludes wrong or invalid Connector certificate ${JSON.stringify(invalid)}`, async () => {
    const f = fixture();
    Object.assign(f.deviceCert, invalid);
    assert.deepEqual(
      (await f.service.runtimeSnapshot({ tenantId: 'tenant-a' })).data.aiWakeAssociations,
      [],
    );
  });
}
test('snapshot propagates unavailable source rather than returning a partial grant set', async () => {
  const f = fixture();
  f.store.listAiAssignmentCandidates = async () => {
    throw new Error('owner unavailable');
  };
  await assert.rejects(f.service.runtimeSnapshot({ tenantId: 'tenant-a' }), /owner unavailable/);
});

test('reconciles eligible measurement work only for a single approved sender; retry discovers the same pending bundle', async () => {
  const tenantId = 'tenant-a', registryId = 'registry-a', publisherId = 'client-a';
  const actor = { tenantId, clientId: publisherId, adminStatus: 'active', requestedPurposes: ['ai_rule_measurements_ingest'],
    topologySyncBinding: { connectorDeviceId: 'device-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] },
    measurementRuntimeSession: { state: 'active', installationRef: 'installation-a', sessionEpoch: 1,
      sourceInstanceId: 'process-a', certificateFingerprint: 'fingerprint-a', connectorDeviceId: 'device-a',
      connectorAgentId: 'agent-a', associationVersion: 1 } };
  const connector = { tenantId, deviceId: 'device-a', status: 'active', cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }] };
  const cert = { tenantId, clientId: publisherId, fingerprint: 'fingerprint-a', validFrom: new Date(Date.now() - 60_000).toISOString(),
    validTo: new Date(Date.now() + 600_000).toISOString() };
  const issued = { tenantId, registryId, cameraRef: 'camera-a', connectorAgentId: 'agent-a', siteId: 'site-a',
    calibrationVersion: 2, projectionSeq: 3, enabled: true, measurementBindingIds: ['count-a'], countingBindingIds: ['count-a'],
    eligibleBindingIds: undefined as string[] | undefined };
  const rows: any[] = [];
  const changes: Array<{ action: string; expectedGeneration: number }> = [];
  const candidates = [actor, { ...actor, clientId: 'client-b' }];
  let decision: { reason: 'commissioning_grant'; status: 'eligible'; tenantId: string;
    commissioning: { clientId: string; issuedAt: string; expiresAt: string; scopes: Array<{ registryId: string; measurementBindingIds: string[] }> } } | undefined;
  let projectionSeq = 3, sessionCalls = 0, discoveryCalls = 0, allow = true, tenantActive = true;
  const store = {
    listMeasurementCameraHolders: async () => [...new Set(rows.filter(row => row.desired.state === 'active')
      .map(row => row.desired.publisherId))],
    listMeasurementCameraClients: async () => candidates,
    getServiceClient: async () => actor,
    getDevice: async () => connector,
    getActiveCertificate: async () => cert,
    listMeasurementWorkForCamera: async () => rows,
    canTakeOverCertificateWithdrawal: async (row: any) => row.certificateWithdrawal === 'reclaimable',
    canRecoverAutomaticMeasurementWork: async (row: any) => row.reconciliation?.principalType === 'device_identity_reconciler',
    listMeasurementWorkForScopes: async () => ({ rows, historyRegistryIds: rows.length ? [registryId] : [],
      legacyEligibleRegistryIds: rows.length ? [] : [registryId] }),
    currentMeasurementCommercialAuthority: async () => undefined,
    readMeasurementPlanControlAck: async () => ({ data: decision ? { fence: { decision } } : null }),
    transitionMeasurementWork: async ({ holder, tenantId, registryId, assignmentId, measurementBindingIds, action, expectedGeneration }: any, authority: any) => {
      assert.equal(authority.principalType, 'device_identity_reconciler');
      assert.equal(Object.prototype.hasOwnProperty.call(authority, 'actorId'), false);
      changes.push({ action, expectedGeneration });
      if (action === 'takeover') rows.pop();
      rows.push({ desired: { ...holder, tenantId, registryId, assignmentId, measurementBindingIds, state: 'active', workGeneration: 1 },
        pending: true, reconciliation: authority });
    },
  };
  const authority = new AiWorkerAuthorityService(store as never, {
    discoverMeasurementWork: async () => { discoveryCalls++; return issued; },
    validateMeasurementWork: async () => ({ ...issued, projectionSeq }),
  } as never, { allowsCamera: async () => allow, assertCamera: async () => undefined } as never,
  { assertCountingTenant: async () => { if (!tenantActive) throw Error('held'); } } as never);
  const sessions = { resumeForWork: async () => { sessionCalls++; const { installationRef, sessionEpoch, sourceInstanceId, state } =
    actor.measurementRuntimeSession; return { data: { installationRef, sessionEpoch, sourceInstanceId, state } }; } };
  const body = { contractVersion: 'measurement-runtime-work.v1', registryId,
    requestId: '66374c0c-aa48-47a0-b604-6f18d91d7f4d', sourceInstanceId: 'process-a' };
  const reconcile = (fingerprint = 'fingerprint-a', input = body) =>
    authority.reconcileMeasurementRuntimeWork(tenantId, publisherId, fingerprint, input, sessions as never);
  await assert.rejects(reconcile(), /Multiple eligible/);
  assert.equal(sessionCalls, 0);
  candidates.pop();
  await assert.rejects(reconcile('wrong-cert'), /unauthorized/);
  allow = false;
  const beforeDenied = discoveryCalls;
  await assert.rejects(reconcile(), /unauthorized/);
  assert.equal(discoveryCalls, beforeDenied, 'wrong camera scope must not read publication state');
  allow = true;
  tenantActive = false;
  await assert.rejects(reconcile(), /unauthorized/);
  tenantActive = true;
  projectionSeq++;
  await assert.rejects(reconcile(), /configuration changed/);
  assert.equal(rows.length, 0);
  projectionSeq--;
  const first = await reconcile();
  const retry = await reconcile();
  assert.equal(rows.length, 1);
  assert.deepEqual(first, retry);
  assert.equal(first.data.work.assignments[0].status, 'pending_writer_ack');
  assert.equal(first.data.work.assignments[0].authority, undefined);
  rows[0] = { desired: { ...rows[0].desired, state: 'revoked', publisherId: 'retired-sender', workGeneration: 2 }, pending: false };
  await reconcile();
  assert.deepEqual(changes, [{ action: 'grant', expectedGeneration: 0 }], 'an administrative revocation remains held');
  rows[0].certificateWithdrawal = 'reclaimable';
  await reconcile();
  assert.deepEqual(changes.at(-1), { action: 'takeover', expectedGeneration: 2 });
  const original = rows[0].desired;
  rows[0] = { ...rows[0], desired: { ...original, expiresAt: new Date(Date.now() - 1000).toISOString() }, pending: false };
  await reconcile();
  assert.deepEqual(changes.at(-1), { action: 'takeover', expectedGeneration: 1 });
  const beforeSecond = changes.length;
  issued.measurementBindingIds = ['count-a', 'dwell-a', 'queue-a'];
  issued.eligibleBindingIds = ['count-a', 'queue-a'];
  const withoutQueueAuthority = await reconcile();
  assert.equal(changes.length, beforeSecond);
  assert.ok(withoutQueueAuthority.data.work.assignments.some(row => row.status === 'missing' && row.measurementBindingIds.includes('queue-a')));
  const expiresAt = new Date(Date.now() + 180_000).toISOString();
  decision = { reason: 'commissioning_grant', status: 'eligible', tenantId, commissioning: {
    clientId: publisherId, issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt,
    scopes: [{ registryId, measurementBindingIds: ['queue-a'] }],
  } };
  const withQueue = await reconcile();
  assert.deepEqual(changes.slice(beforeSecond), [{ action: 'grant', expectedGeneration: 0 }]);
  assert.deepEqual(rows.map(row => row.desired.measurementBindingIds), [['count-a'], ['queue-a']]);
  assert.match(rows[1].desired.assignmentId, /^measurement:/);
  assert.ok(withQueue.data.work.assignments.some(row => row.status === 'missing' && row.measurementBindingIds.includes('dwell-a')));
  assert.equal(rows[1].reconciliation.requiresCommissioningScope, true);
  rows[1] = { ...rows[1], pending: false, effective: rows[1].desired, effectiveAuthorityEventId: 'old-queue-event' };
  const legacyQueue = await reconcile();
  assert.ok(legacyQueue.data.work.assignments.some(row => row.measurementBindingIds.includes('queue-a') && !row.authority));

  decision = { reason: 'commissioning_grant', status: 'eligible', tenantId, commissioning: {
    clientId: 'different-client', issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt,
    scopes: [{ registryId, measurementBindingIds: ['queue-c', 'queue-b'] }],
  } };
  issued.measurementBindingIds.push('queue-b', 'queue-c');
  issued.eligibleBindingIds.push('queue-b', 'queue-c');
  const rejectedScope = await reconcile();
  assert.equal(rows.length, 2);
  assert.ok(rejectedScope.data.work.assignments.some(row => row.status === 'missing' && row.measurementBindingIds.includes('queue-b')));
  decision.commissioning.clientId = publisherId;
  await reconcile();
  assert.deepEqual(rows[2].desired.measurementBindingIds, ['queue-b', 'queue-c']);
  assert.equal(rows[2].desired.expiresAt, expiresAt);
});

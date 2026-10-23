import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const c = require('../dist/ai-wakeup-v1.js');
const { resolveAiServiceDeploymentMode } = require('../dist/ai-service-deployment-mode.js');

test('sync binding has no model admission and runtime projection is unique per family', () => {
  const selection = { action: 'enable', expectedAssociationVersion: 17,
    connectorDeviceId: 'device', connectorAgentId: 'agent', cameraRefs: ['camera'] };
  assert.equal(c.TopologySyncBindingChangeSchema.safeParse(selection).success, true);
  for (const invalid of [{ ...selection, cameraRefs: [] }, { ...selection, cameraRefs: ['camera', 'camera'] },
    { ...selection, expectedAssociationVersion: 0 }, { ...selection, grant: { enabled: true } },
    { ...selection, connectorAgentId: '+' }])
    assert.equal(c.TopologySyncBindingChangeSchema.safeParse(invalid).success, false);
  const jobs = { tenantId: 'tenant', serviceClientId: 'client', connectorDeviceId: 'device',
    connectorAgentId: 'agent', associationVersion: 2, enabled: true };
  const topology = { ...jobs, family: 'topology', associationVersion: 17 };
  const watchlist = { ...topology, family: 'watchlist' };
  assert.equal(c.AiWakeRuntimeSnapshotSchema.safeParse({ aiWakeAssociations: [jobs, topology, watchlist] }).success, true);
  for (const rows of [[jobs, jobs], [topology, topology], [watchlist, watchlist],
    [{ ...topology, family: 'unknown' }], [{ ...topology, family: 'observation_configuration' }]])
    assert.equal(c.AiWakeRuntimeSnapshotSchema.safeParse({ aiWakeAssociations: rows }).success, false);
});

test('AI deployment defaults to on-premise and requires an explicit cloud opt-in', () => {
  for (const raw of [undefined, '', '  ', 'on_premise'])
    assert.equal(resolveAiServiceDeploymentMode(raw), 'on_premise');
  assert.equal(resolveAiServiceDeploymentMode('cloud'), 'cloud');
  for (const raw of ['onprem', 'CLOUD', 'false'])
    assert.throws(() => resolveAiServiceDeploymentMode(raw), /AI_SERVICE_DEPLOYMENT_MODE/);
});

test('generic inbox grant is bounded, strict and excludes free-form capabilities', () => {
  const grant = {
    association: {
      tenantId: 't',
      connectorAgentId: 'c',
      serviceClientId: 's',
      associationVersion: 1,
      enabled: true,
    },
    installationRef: 'i',
    sessionEpoch: 1,
    capabilities: { presence: 1 },
    cameraRefs: ['cam'],
    scopeRefs: ['scope'],
    kinds: ['observation_analysis'],
  };
  assert.equal(c.AiInboxGrantSchema.safeParse(grant).success, true);
  for (const extra of [
    { capabilities: {} },
    { capabilities: { presence: 33 } },
    { cameraRefs: [] },
    { scopeRefs: [] },
    { sessionEpoch: 0 },
    { kinds: ['configuration_write'] },
    { callbackUrl: 'https://evil' },
  ]) {
    assert.equal(c.AiInboxGrantSchema.safeParse({ ...grant, ...extra }).success, false);
  }
});

test('authority request binds tenant to separately authenticated worker identity', () => {
  const identity = {
    kind: 'service_client',
    tenantId: 't',
    serviceClientId: 's',
    installationRef: 'i',
    sessionEpoch: 1,
  };
  assert.equal(c.AiWorkerResolveRequestSchema.safeParse({ tenantId: 't', identity }).success, true);
  assert.equal(
    c.AiWorkerResolveRequestSchema.safeParse({ tenantId: 'other', identity }).success,
    false,
  );
  assert.equal(
    c.AiWorkerResolveRequestSchema.safeParse({
      tenantId: 't',
      identity: { ...identity, kind: 'device' },
    }).success,
    false,
  );
});

const route = {
  tenantId: 'v41_contracts_tenant',
  connectorAgentId: 'v41_contracts_box',
  serviceClientId: 'v41_contracts_ai',
};
const association = { ...route, associationVersion: 2, enabled: true };
const nowMs = Date.parse('2026-09-11T08:00:10Z');
const notice = {
  schemaVersion: 'veyviz.ai-wake.v1',
  noticeId: 'v41_contracts_notice',
  ...route,
  associationVersion: 2,
  kind: 'ai.jobs.available',
  createdAt: '2026-09-11T08:00:00Z',
  expiresAt: '2026-09-11T08:01:00Z',
};
const validate = (payload = notice, extra = {}) =>
  c.validateAiWakeNotice({
    topic: c.buildAiWakeTopic(route),
    payload: JSON.stringify(payload),
    currentAssociation: association,
    nowMs,
    ...extra,
  });

test('MQ-01: exact route round trips using existing tenant/agent namespace', () => {
  assert.equal(
    c.buildAiWakeTopic(route),
    'tenants/v41_contracts_tenant/agents/v41_contracts_box/ai-notices/v41_contracts_ai',
  );
  assert.deepEqual(c.parseAiWakeTopic(c.buildAiWakeTopic(route)), route);
  for (const id of ['/', '+', '#', 'a/b', 'a+b', 'a#b', '', 'x'.repeat(181), ' a', 'a\n', 'ü']) {
    for (const key of Object.keys(route))
      assert.throws(() => c.buildAiWakeTopic({ ...route, [key]: id }));
  }
});

test('MQ-01: topic parser refuses broad filters, suffixes and other control routes', () => {
  for (const topic of [
    'tenants/+/agents/+/ai-notices/+',
    `${c.buildAiWakeTopic(route)}/extra`,
    `${c.buildAiWakeTopic(route)}/`,
    'tenants/t/agents/a/cameras/c/hd/control',
    'tenants/t/agents/a/heartbeats',
  ]) {
    assert.equal(c.parseAiWakeTopic(topic), null);
  }
});

test('MQ-02: strict hints reject credentials, job content, callbacks and arbitrary URLs', () => {
  for (const key of [
    'credential',
    'token',
    'password',
    'certificate',
    'callbackUrl',
    'url',
    'job',
    'prompt',
    'image',
    'plate',
    'policy',
    'cursor',
  ]) {
    assert.throws(() => validate({ ...notice, [key]: 'forbidden' }));
  }
  assert.throws(() => validate({ ...notice, family: 'topology' }));
});

test('MQ-02: versioned job and sync hints have distinct exact shapes', () => {
  assert.deepEqual(validate(), notice);
  for (const family of ['topology', 'watchlist', 'observation_configuration']) {
    assert.equal(validate({ ...notice, kind: 'ai.sync.changed', family }).family, family);
  }
  assert.throws(() => validate({ ...notice, kind: 'ai.sync.changed' }));
  assert.throws(() => validate({ ...notice, kind: 'ai.sync.changed', family: 'execute' }));
  assert.throws(() => validate({ ...notice, schemaVersion: 'veyviz.ai-wake.v2' }));
});

test('MQ-03: trusted current tenant, installation, service and revision all bind routing', () => {
  for (const key of [...Object.keys(route), 'associationVersion']) {
    const changed = { ...notice, [key]: key === 'associationVersion' ? 3 : 'wrong' };
    assert.throws(() => validate(changed));
    if (key !== 'associationVersion')
      assert.throws(() =>
        validate(changed, { topic: c.buildAiWakeTopic({ ...route, [key]: 'wrong' }) }),
      );
  }
  assert.throws(() => validate(notice, { currentAssociation: { ...association, enabled: false } }));
  assert.throws(() =>
    validate(notice, { topic: c.buildAiWakeTopic({ ...route, tenantId: 'other' }) }),
  );
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validate({ ...notice, associationVersion: revision }));
  }
});

test('MQ-03: payload expiry and creation windows are enforced even without MQTT5', () => {
  for (const times of [
    { expiresAt: '2026-09-11T08:00:10Z' },
    { createdAt: '2026-09-11T08:00:11Z' },
    { expiresAt: notice.createdAt },
    { expiresAt: 'invalid' },
    { createdAt: '2026-13-11T08:00:00Z' },
  ])
    assert.throws(() => validate({ ...notice, ...times }));
  assert.throws(() => validate(notice, { nowMs: NaN }));
  assert.throws(() => validate(notice, { nowMs: Infinity }));
});

test('MQ-03: size counts bytes before parsing and rejects invalid UTF-8', () => {
  const encoded = JSON.stringify(notice);
  assert.deepEqual(validate(notice, { payload: new TextEncoder().encode(encoded) }), notice);
  assert.deepEqual(validate(notice, { payload: encoded.padEnd(c.AI_WAKE_MAX_BYTES, ' ') }), notice);
  assert.throws(() => validate(notice, { payload: encoded.padEnd(c.AI_WAKE_MAX_BYTES + 1, ' ') }));
  assert.throws(() => validate(notice, { payload: new Uint8Array([0xff]) }));
  assert.throws(() => validate(notice, { payload: '{' }));
  assert.throws(() => validate(notice, { payload: 'null' }));
});

test('MQ-32 contract only: scoped Connector subscribes but cannot publish or cross installation', () => {
  const topic = c.buildAiWakeTopic(route);
  const authorize = (action, principal, currentAssociation = association, customTopic = topic) =>
    c.isAiWakeTopicAuthorized({ action, principal, currentAssociation, topic: customTopic });
  const connector = {
    kind: 'connector',
    tenantId: route.tenantId,
    connectorAgentId: route.connectorAgentId,
  };
  assert.equal(authorize('subscribe', connector), true);
  assert.equal(authorize('publish', connector), false);
  assert.equal(authorize('subscribe', { ...connector, kind: 'user' }), false);
  assert.equal(authorize('subscribe', { ...connector, tenantId: 'wrong' }), false);
  assert.equal(authorize('subscribe', { ...connector, connectorAgentId: 'wrong' }), false);
  assert.equal(authorize('subscribe', connector, { ...association, enabled: false }), false);
  assert.equal(
    authorize('subscribe', connector, association, 'tenants/+/agents/+/ai-notices/+'),
    false,
  );
  assert.equal(authorize('publish', { kind: 'hub_publisher', allowedTopics: [topic] }), true);
  assert.equal(authorize('publish', { kind: 'hub_publisher', allowedTopics: ['#'] }), false);
  assert.equal(authorize('subscribe', { kind: 'hub_publisher', allowedTopics: [topic] }), false);
});

test('MQ-08/09 contract only: service identity and restricted manifest cannot carry credentials or endpoints', () => {
  const identity = {
    kind: 'service_client',
    tenantId: route.tenantId,
    serviceClientId: route.serviceClientId,
    installationRef: 'v41_contracts_installation',
    sessionEpoch: 1,
  };
  assert.equal(c.AiWorkerIdentitySchema.safeParse(identity).success, true);
  for (const kind of ['connector', 'device', 'user'])
    assert.equal(c.AiWorkerIdentitySchema.safeParse({ ...identity, kind }).success, false);
  const manifest = {
    schemaVersion: 'veyviz.ai-local-relay.v1.target',
    association,
    transport: 'windows_named_pipe',
    endpointRef: 'v41_contracts_pipe',
    allowedPeerRef: 'v41_contracts_worker',
    accessControlRequired: true,
  };
  assert.equal(c.AiLocalRelayManifestSchema.safeParse(manifest).success, true);
  for (const change of [
    { accessControlRequired: false },
    { endpointRef: 'http://0.0.0.0:1234' },
    { callbackUrl: 'http://localhost' },
    { certificate: 'secret' },
    { transport: 'tcp' },
  ]) {
    assert.equal(c.AiLocalRelayManifestSchema.safeParse({ ...manifest, ...change }).success, false);
  }
});

test('claim target preserves separate identity and bounds slots for MQTT and same-inbox fallback', () => {
  const claim = {
    waitSeconds: 0,
    maxJobs: 1,
    availableSlots: { person_presence_interval: 1 },
    installationRef: 'v41_contracts_installation',
    sessionEpoch: 3,
  };
  assert.equal(c.AiJobClaimRequestSchema.safeParse(claim).success, true);
  assert.equal(c.AiJobClaimRequestSchema.safeParse({ ...claim, waitSeconds: 20 }).success, true);
  for (const extra of [
    { tenantId: 'x' },
    { serviceClientId: 'x' },
    { waitSeconds: 31 },
    { maxJobs: 2 },
    { availableSlots: {} },
    { availableSlots: { person_presence_interval: -1 } },
    { sessionEpoch: 0 },
    { url: 'https://evil' },
  ]) {
    assert.equal(c.AiJobClaimRequestSchema.safeParse({ ...claim, ...extra }).success, false);
  }
});

const binding = {
  ...route,
  associationVersion: 2,
  jobId: 'v41_contracts_job',
  cameraRef: 'v41_contracts_camera',
  scopeRef: 'v41_contracts_scope',
  sourceEpoch: 'camera-v1',
  configurationRevision: 'config-v1',
  recipeVersion: 'recipe-v1',
  providerVersion: 'provider-v1',
  modelGeneration: 'model-v1',
};
const lease = {
  leaseToken: 'opaque',
  leaseEpoch: 3,
  installationRef: 'v41_contracts_installation',
  sessionEpoch: 3,
};
const result = {
  schemaVersion: 'veyviz.ai-job-result-boundary.v1.target',
  resultId: 'v41_contracts_result',
  binding,
  lease,
  status: 'completed',
  observedInterval: { from: notice.createdAt, to: notice.expiresAt },
  completeThrough: notice.expiresAt,
  coverageState: 'complete',
  evidenceRefs: ['v41_contracts_evidence'],
};

test('MQ-19 contract only: result identity fences all source/configuration/model/scope dimensions', () => {
  assert.deepEqual(c.assertAiResultBinding(binding, binding), binding);
  assert.equal(c.AiResultBindingSchema.safeParse(binding).success, true);
  assert.equal(
    c.AiResultBindingSchema.safeParse({ ...binding, scopeKind: 'camera' }).success,
    false,
  );
  for (const key of Object.keys(binding)) {
    assert.throws(() =>
      c.assertAiResultBinding(
        { ...binding, [key]: key === 'associationVersion' ? 3 : 'wrong' },
        binding,
      ),
    );
  }
  assert.throws(() => c.assertAiResultBinding({ ...binding, subjectRef: 'unexpected' }, binding));
});

test('result boundary requires exact intervals and truthful unknown coverage', () => {
  assert.equal(c.AiJobResultBoundarySchema.safeParse(result).success, true);
  for (const change of [
    { completeThrough: notice.createdAt },
    { completeThrough: '2026-09-11T09:00:00Z' },
    { coverageState: 'unavailable' },
    { status: 'unavailable' },
    { callbackUrl: 'https://evil' },
    { evidenceRefs: ['https://evil/image'] },
    { observedInterval: { from: notice.expiresAt, to: notice.createdAt } },
  ]) {
    assert.equal(c.AiJobResultBoundarySchema.safeParse({ ...result, ...change }).success, false);
  }
  assert.equal(
    c.AiJobResultBoundarySchema.safeParse({
      ...result,
      status: 'unavailable',
      coverageState: 'unavailable',
      unavailableReason: 'source_missing',
    }).success,
    true,
  );
});

test('Forensics claim input carries only registered-recording media over credential-free HTTPS', () => {
  const input = {
    schemaVersion: 'veyviz.forensics.face-search-input.v1',
    source: {
      type: 'registered_recording',
      recordingId: 'v41_contracts_recording',
      cameraRef: 'v41_contracts_camera',
      scopeRef: 'v41_contracts_scope',
      scopeKind: 'site',
      url: 'https://media.example.test/recording.mp4?token=short-lived',
      interval: { from: notice.createdAt, to: notice.expiresAt },
    },
    subject: {
      personRef: 'v41_contracts_person',
      faceUrl: 'https://media.example.test/face.jpg',
      minimumConfidence: 0.8,
    },
  };
  assert.equal(c.AiForensicsFaceSearchInputSchema.safeParse(input).success, true);
  for (const changed of [
    { source: { ...input.source, type: 'approved_url' } },
    { source: { ...input.source, url: 'http://media.example.test/recording.mp4' } },
    { subject: { ...input.subject, faceUrl: 'https://user:password@media.example.test/face.jpg' } },
    { subject: { ...input.subject, minimumConfidence: 1.1 } },
    { callbackUrl: 'https://evil.example.test/callback' },
  ]) {
    assert.equal(
      c.AiForensicsFaceSearchInputSchema.safeParse({ ...input, ...changed }).success,
      false,
    );
  }
});

test('MQ-15/17 contract only: configuration uses opaque cursor and exact applied/rejected revision', () => {
  assert.equal(
    c.AiConfigurationReadRequestSchema.safeParse({ family: 'topology', limit: 50 }).success,
    true,
  );
  assert.equal(
    c.AiConfigurationReadRequestSchema.safeParse({
      family: 'watchlist',
      cursor: 'opaque==cursor',
      limit: 50,
    }).success,
    true,
  );
  assert.equal(
    c.AiConfigurationReadRequestSchema.safeParse({ family: 'watchlist', cursor: 1, limit: 50 })
      .success,
    false,
  );
  const applied = {
    ...route,
    associationVersion: 2,
    family: 'topology',
    revision: 'config-v1',
    cursor: 'opaque',
    status: 'applied',
  };
  assert.equal(c.AiConfigurationAppliedRequestSchema.safeParse(applied).success, true);
  assert.equal(
    c.AiConfigurationAppliedRequestSchema.safeParse({ ...applied, status: 'rejected' }).success,
    false,
  );
  assert.equal(
    c.AiConfigurationAppliedRequestSchema.safeParse({
      ...applied,
      status: 'rejected',
      reason: 'missing_dependency',
    }).success,
    true,
  );
});

test('MQ-25 contract only: transport ACK cannot become absent worker/result/evidence readiness', () => {
  const observation = { state: 'ready', observedAt: notice.createdAt, staleAfterMs: 30000 };
  assert.equal(
    c.AiReadinessObservationSchema.safeParse({ ...observation, observedAt: null }).success,
    false,
  );
  const readiness = {
    association,
    connector: observation,
    mqttSubscription: observation,
    localRelay: { ...observation, state: 'unavailable' },
    aiWorker: { ...observation, state: 'unknown', observedAt: null },
    cameraInput: observation,
    appliedConfiguration: observation,
    result: { ...observation, state: 'waiting' },
    evidence: { ...observation, state: 'unavailable' },
    pendingJobs: 1,
    effectiveMode: 'https_fallback',
  };
  assert.equal(c.AiAssignmentReadinessSchema.safeParse(readiness).success, true);
  const { evidence: removed, ...missing } = readiness;
  assert.equal(c.AiAssignmentReadinessSchema.safeParse(missing).success, false);
  assert.deepEqual(c.AI_WAKE_MQTT_OPTIONS, { qos: 1, retain: false });
  assert.equal(c.AI_WAKE_CONTRACT_STATUS, 'TARGET_NOT_DEPLOYED');
});

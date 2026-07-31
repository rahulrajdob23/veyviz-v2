import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDirectRegistryFields,
  canonicalStreamPath,
  classifyHttpFailure,
  classifyProbeFailure,
  isCgnatHost,
  redactSensitive,
  runDirectModeProof,
  runHdAiProof,
} from './check-service-client-hd-ai-stream.mjs';

test('classifies ticket and stream failures into the stable contract', () => {
  assert.equal(classifyHttpFailure(401, ''), 'auth_failed');
  assert.equal(classifyHttpFailure(400, 'invalid ticket'), 'ticket_failed');
  assert.equal(classifyHttpFailure(404, ''), 'publisher_absent');
  assert.equal(classifyHttpFailure(503, ''), 'media_server_unavailable');
  assert.equal(classifyHttpFailure(504, ''), 'timeout');
  assert.equal(
    classifyProbeFailure({ stderr: 'Connection reset', hadSuccess: true }),
    'stream_source_offline',
  );
  assert.equal(
    classifyProbeFailure({ stderr: 'End of file', hadSuccess: false }),
    'publisher_absent',
  );
});

test('redacts tokens, credentials and ticket URLs from nested evidence', () => {
  const rendered = JSON.stringify(
    redactSensitive({
      authorization: 'Bearer sensitive-token',
      nested: {
        password: 'secret-password',
        rtspUrl: 'rtsp://jwt:signed-ticket@example.test/path',
        note: 'Bearer another-sensitive-token',
      },
    }),
  );
  assert.doesNotMatch(rendered, /sensitive-token|secret-password|signed-ticket/u);
  assert.match(rendered, /<redacted>/u);
});

test('emits safe per-camera HD_AI evidence for a five-camera matrix', async () => {
  const targets = Array.from({ length: 5 }, (_, index) => ({
    tenantId: 'kgf-studio',
    agentId: 'kgf-ground',
    cameraId: `cam-0${index + 1}`,
  }));
  const artifact = await runHdAiProof({
    baseUrl: 'https://app.example.test',
    bearerToken: 'must-not-appear',
    targets,
    durationMs: 0,
    ticketRequester: async ({ target }) => ({
      status: 'success',
      httpStatus: 200,
      ticket: {
        variant: 'hd_ai',
        rtspUrl: `rtsp://media.example.test/${target.cameraId}/hd_ai`,
        username: 'jwt',
        password: 'must-not-appear-ticket',
      },
    }),
    streamProber: async () => ({ status: 'success', codec: 'h264', width: 1920, height: 1080 }),
  });

  assert.equal(artifact.passed, true);
  assert.equal(artifact.streams.length, 5);
  assert.equal(artifact.streams[0].path, 'tenants/kgf-studio/agents/kgf-ground/cam-01/hd_ai');
  assert.equal(
    artifact.streams.every((stream) => stream.variant === 'hd_ai'),
    true,
  );
  assert.doesNotMatch(JSON.stringify(artifact), /must-not-appear/u);
});

test('supports sustained samples and reports a source that drops after success', async () => {
  let clock = Date.parse('2026-07-10T00:00:00.000Z');
  let probes = 0;
  const artifact = await runHdAiProof({
    baseUrl: 'https://app.example.test',
    bearerToken: 'hidden',
    targets: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'cam-01' }],
    durationMs: 10_000,
    intervalMs: 5_000,
    now: () => new Date(clock),
    sleep: async (ms) => {
      clock += ms;
    },
    ticketRequester: async () => ({
      status: 'success',
      ticket: { variant: 'hd_ai', rtspUrl: 'rtsp://host/path' },
    }),
    streamProber: async () => {
      probes += 1;
      return probes === 1 ? { status: 'success' } : { status: 'stream_source_offline' };
    },
  });

  assert.equal(artifact.streams[0].sampleCount, 2);
  assert.equal(artifact.streams[0].finalStatus, 'stream_source_offline');
  assert.equal(artifact.passed, false);
});

test('canonical paths encode tenant identity without embedding credentials', () => {
  assert.equal(
    canonicalStreamPath({ tenantId: 'tenant a', agentId: 'floor/one', cameraId: 'cam 1' }),
    'tenants/tenant%20a/agents/floor%2Fone/cam%201/hd_ai',
  );
});

test('CGNAT host check accepts only 100.64.0.0/10', () => {
  assert.equal(isCgnatHost('100.101.1.9'), true);
  assert.equal(isCgnatHost('100.64.0.1'), true);
  assert.equal(isCgnatHost('100.127.255.255'), true);
  assert.equal(isCgnatHost('100.63.0.1'), false);
  assert.equal(isCgnatHost('100.128.0.1'), false);
  assert.equal(isCgnatHost('10.0.0.5'), false);
  assert.equal(isCgnatHost(''), false);
});

test('direct-mode registry assertion enforces the cloud-path-dead invariant', () => {
  assert.deepEqual(
    assertDirectRegistryFields({
      aiHdDelivery: 'direct',
      aiHdUrl: 'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
      aiHdPath: '',
    }),
    [],
  );
  const errors = assertDirectRegistryFields({
    aiHdDelivery: 'cloud',
    aiHdUrl: '',
    aiHdPath: 'tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
  });
  assert.equal(errors.length, 3);
  assert.match(errors[0], /aiHdDelivery must be 'direct'/u);
  assert.match(errors[1], /aiHdUrl must be non-empty/u);
  assert.match(errors[2], /aiHdPath must be empty/u);
});

test('direct-mode proof fails registry fields still pointing at the cloud path', async () => {
  const artifact = await runDirectModeProof({
    baseUrl: 'https://app.example.test',
    bearerToken: 'must-not-appear',
    target: { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-1' },
    recordId: 'cam-1',
    redisClient: {
      hgetall: async () => ({
        aiHdDelivery: 'cloud',
        aiHdUrl: '',
        aiHdPath: 'tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
      }),
    },
    ticketRequester: async () => ({ status: 'success', ticket: { rtspUrl: 'rtsp://cloud/path' } }),
    streamProber: async () => ({ status: 'success' }),
  });
  assert.equal(artifact.passed, false);
  assert.equal(artifact.registryErrors.length, 3);
  assert.equal(artifact.cloudPublisherAbsent, false);
});

test('direct-mode proof passes when registry is direct and the cloud publisher is absent', async () => {
  const artifact = await runDirectModeProof({
    baseUrl: 'https://app.example.test',
    bearerToken: 'must-not-appear',
    target: { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-1' },
    recordId: 'cam-1',
    redisClient: {
      hgetall: async () => ({
        aiHdDelivery: 'direct',
        aiHdUrl: 'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
        aiHdPath: '',
      }),
    },
    ticketRequester: async () => ({ status: 'publisher_absent' }),
  });
  assert.equal(artifact.registryErrors.length, 0);
  assert.equal(artifact.cloudPublisherAbsent, true);
  assert.equal(artifact.passed, true);
  assert.equal(artifact.tailnetPullAttempted, false);
  assert.equal(artifact.tailnetPull, null);
});

test('direct-mode proof refuses to read a broken probe as cloud-publisher absence', async () => {
  const redisClient = {
    hgetall: async () => ({
      aiHdDelivery: 'direct',
      aiHdUrl: 'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
      aiHdPath: '',
    }),
  };
  for (const status of ['auth_failed', 'ticket_failed', 'media_server_unavailable', 'timeout']) {
    const artifact = await runDirectModeProof({
      baseUrl: 'https://app.example.test',
      bearerToken: 'must-not-appear',
      target: { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-1' },
      recordId: 'cam-1',
      redisClient,
      ticketRequester: async () => ({ status }),
    });
    assert.equal(artifact.registryErrors.length, 0);
    assert.equal(artifact.cloudPublisherStatus, status);
    assert.equal(artifact.cloudPublisherAbsent, false);
    assert.equal(artifact.cloudPublisherInconclusive, true);
    assert.equal(artifact.passed, false);
  }
});

test('direct-mode proof only pulls the tailnet feed when explicitly attempted', async () => {
  let pullCalled = 0;
  const artifact = await runDirectModeProof({
    baseUrl: 'https://app.example.test',
    bearerToken: 'hidden',
    target: { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-1' },
    recordId: 'cam-1',
    redisClient: {
      hgetall: async () => ({
        aiHdDelivery: 'direct',
        aiHdUrl: 'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
        aiHdPath: '',
      }),
    },
    ticketRequester: async () => ({ status: 'publisher_absent' }),
    streamProber: async ({ ticket }) => {
      pullCalled += 1;
      assert.equal(
        ticket.rtspUrl,
        'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
      );
      return { status: 'success', codec: 'h264' };
    },
    attemptTailnetPull: true,
  });
  assert.equal(pullCalled, 1);
  assert.equal(artifact.tailnetPullAttempted, true);
  assert.equal(artifact.tailnetPull.status, 'success');
  assert.equal(artifact.passed, true);
});

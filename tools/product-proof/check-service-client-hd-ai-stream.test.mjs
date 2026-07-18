import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalStreamPath,
  classifyHttpFailure,
  classifyProbeFailure,
  redactSensitive,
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

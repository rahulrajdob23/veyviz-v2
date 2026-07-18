import assert from 'node:assert/strict';
import test from 'node:test';
import { runSimultaneousProof } from './check-simultaneous-sd-hdai-streams.mjs';

test('keeps browser SD and service-client HD_AI separate for five cameras', async () => {
  const targets = Array.from({ length: 5 }, (_, index) => ({
    tenantId: 'kgf-studio',
    agentId: 'kgf-ground',
    cameraId: `cam-0${index + 1}`,
  }));
  const artifact = await runSimultaneousProof({
    targets,
    durationMs: 0,
    browserSdProbe: async () => ({ status: 'success', framesDecoded: 10, codec: 'video/H264' }),
    serviceClientHdAiProbe: async () => ({ status: 'success', codec: 'h264' }),
  });

  assert.equal(artifact.passed, true);
  assert.equal(artifact.streams.length, 5);
  assert.deepEqual(artifact.separation, {
    browser: { variant: 'sd', transport: 'whep_webrtc' },
    serviceClient: { variant: 'hd_ai', transport: 'rtsp_tcp' },
    browserHdAiAllowed: false,
  });
  assert.equal(
    artifact.streams.every((stream) => stream.sdPath.endsWith('/sd')),
    true,
  );
  assert.equal(
    artifact.streams.every((stream) => stream.hdAiPath.endsWith('/hd_ai')),
    true,
  );
});

test('identifies which side of a simultaneous camera pair failed', async () => {
  const target = { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'cam-01' };
  const sdFailure = await runSimultaneousProof({
    targets: [target],
    durationMs: 0,
    browserSdProbe: async () => ({ status: 'publisher_absent' }),
    serviceClientHdAiProbe: async () => ({ status: 'success' }),
  });
  assert.equal(sdFailure.streams[0].rootCauseClassification, 'browser_sd:publisher_absent');

  const hdFailure = await runSimultaneousProof({
    targets: [target],
    durationMs: 0,
    browserSdProbe: async () => ({ status: 'success' }),
    serviceClientHdAiProbe: async () => ({ status: 'auth_failed' }),
  });
  assert.equal(hdFailure.streams[0].rootCauseClassification, 'service_client_hd_ai:auth_failed');
});

test('never promotes credential-like fields into the combined artifact', async () => {
  const artifact = await runSimultaneousProof({
    targets: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'cam-01' }],
    durationMs: 0,
    browserSdProbe: async () => ({ status: 'success', token: 'browser-secret' }),
    serviceClientHdAiProbe: async () => ({ status: 'success', ticket: 'machine-secret' }),
  });
  assert.doesNotMatch(JSON.stringify(artifact), /browser-secret|machine-secret/u);
});

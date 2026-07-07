import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderLiveTranscoderManifest,
  renderMqttAclDocument,
  renderProcessorCameraManifest,
} from './renderers.mjs';

test('renderMqttAclDocument includes device and internal rules', () => {
  const result = renderMqttAclDocument({
    devices: [
      {
        tenantId: 'demo',
        deviceId: 'd1',
        mqttIdentityEnabled: true,
      },
    ],
    agentBindings: [{ tenantId: 'demo', deviceId: 'd1', agentId: 'a1' }],
    cameraBindings: [{ tenantId: 'demo', deviceId: 'd1', cameraId: 'cam-1', agentId: 'a1' }],
    cameras: [{ tenantId: 'demo', id: 'a1-cam-1', cameraId: 'cam-1', agentId: 'a1' }],
  });

  assert.match(result.text, /user d1/);
  assert.match(result.text, /topic write tenants\/demo\/agents\/a1\/heartbeats/);
  assert.match(result.text, /topic write tenants\/demo\/agents\/a1\/cameras\/cam-1\/sd\/frame/);
  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/proc\/state/);
  assert.match(result.text, /topic read tenants\/demo\/agents\/a1\/cameras\/cam-1\/proc\/state/);
  assert.match(
    result.text,
    /topic write tenants\/demo\/agents\/a1\/cameras\/cam-1\/sd\/fallback-demand/,
  );
  assert.doesNotMatch(result.text, /topic (?:read|write) agents\//);
  assert.match(result.text, /user veyviz-processor/);
});

test('renderMqttAclDocument grants bridge platform reads before cameras exist', () => {
  const result = renderMqttAclDocument({
    devices: [],
    agentBindings: [],
    cameraBindings: [],
    cameras: [],
  });

  assert.match(result.text, /user veyviz-bridge/);
  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/heartbeats/);
  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/state/);
  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/proc\/state/);
  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/sd\/frame/);
});

test('renderProcessorCameraManifest filters disabled and non-permitted cameras', () => {
  const result = renderProcessorCameraManifest({
    cameras: [
      { tenantId: 'demo', agentId: 'a1', cameraId: 'cam-1', permitted: true },
      {
        tenantId: 'demo',
        agentId: 'a1',
        cameraId: 'cam-2',
        permitted: false,
      },
      {
        tenantId: 'demo',
        agentId: 'a2',
        cameraId: 'cam-3',
        permitted: true,
        streamPolicy: { sdEnabled: false },
      },
      {
        agentId: 'a3',
        cameraId: 'cam-4',
        permitted: true,
      },
    ],
  });

  assert.deepEqual(result.items, [
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sdPath: 'tenants/demo/agents/a1/cam-1/sd',
    },
  ]);
  assert.equal(result.summary.tenantIds, 1);
});

test('renderLiveTranscoderManifest emits internal HD and demand SD H264 routes', () => {
  const result = renderLiveTranscoderManifest({
    cameras: [
      { tenantId: 'demo', agentId: 'a1', cameraId: 'cam-1', permitted: true },
      { tenantId: 'demo', agentId: 'a1', cameraId: 'cam-2', permitted: false },
      { tenantId: 'demo', agentId: 'a2', cameraId: 'cam-3', permitted: true },
    ],
  });

  assert.deepEqual(result.items, [
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/a1/cam-1/hd_source',
      targetPath: 'tenants/demo/agents/a1/cam-1/hd_hevc',
    },
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/a1/cam-1/sd',
      targetPath: 'tenants/demo/agents/a1/cam-1/sd_h264',
    },
    {
      tenantId: 'demo',
      agentId: 'a2',
      cameraId: 'cam-3',
      sourcePath: 'tenants/demo/agents/a2/cam-3/hd_source',
      targetPath: 'tenants/demo/agents/a2/cam-3/hd_hevc',
    },
    {
      tenantId: 'demo',
      agentId: 'a2',
      cameraId: 'cam-3',
      sourcePath: 'tenants/demo/agents/a2/cam-3/sd',
      targetPath: 'tenants/demo/agents/a2/cam-3/sd_h264',
    },
  ]);
});

test('renderLiveTranscoderManifest keeps viewer HD separate from hd_ai overrides', () => {
  const result = renderLiveTranscoderManifest(
    {
      cameras: [{ tenantId: 'demo', agentId: 'a1', cameraId: 'cam-1', permitted: true }],
    },
    {
      sourcePathTemplate: 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai',
      targetPathTemplate: 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai',
    },
  );

  assert.deepEqual(result.items, [
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/a1/cam-1/hd_source',
      targetPath: 'tenants/demo/agents/a1/cam-1/hd_hevc',
    },
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/a1/cam-1/sd',
      targetPath: 'tenants/demo/agents/a1/cam-1/sd_h264',
    },
  ]);
});

test('renderLiveTranscoderManifest can disable demand SD H264 routes', () => {
  const result = renderLiveTranscoderManifest(
    {
      cameras: [{ tenantId: 'demo', agentId: 'a1', cameraId: 'cam-1', permitted: true }],
    },
    {
      sdH264Enabled: false,
    },
  );

  assert.deepEqual(result.items, [
    {
      tenantId: 'demo',
      agentId: 'a1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/a1/cam-1/hd_source',
      targetPath: 'tenants/demo/agents/a1/cam-1/hd_hevc',
    },
  ]);
});

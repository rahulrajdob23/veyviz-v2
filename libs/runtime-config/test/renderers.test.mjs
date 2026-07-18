import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GENERATED_RUNTIME_CONFIG_MAPS,
  buildGeneratedRuntimeConfigMap,
  renderLiveTranscoderManifest,
  renderMqttAclDocument,
  renderProcessorCameraManifest,
  runtimeConfigHash,
} from '../dist/index.js';

const BRIDGE_BASELINE_RULES = [
  'topic read tenants/+/agents/+/heartbeats',
  'topic read tenants/+/agents/+/cameras/+/state',
  'topic read tenants/+/agents/+/cameras/+/proc/state',
  'topic read tenants/+/agents/+/cameras/+/sd/frame',
];

function rulesForUser(text, username) {
  const section = text.split(`user ${username}\n`)[1]?.split('\nuser ')[0] ?? '';
  return section.split('\n').filter((line) => line.startsWith('topic '));
}

test('renderMqttAclDocument emits deterministic device and internal ACL rules', () => {
  const topology = {
    devices: [{ tenantId: ' demo ', deviceId: 'device-a', mqttIdentityEnabled: true }],
    agentBindings: [{ tenantId: 'demo', deviceId: 'device-a', agentId: 'agent-1' }],
    cameraBindings: [
      { tenantId: 'demo', deviceId: 'device-a', cameraId: 'cam-2', agentId: 'agent-1' },
      { tenantId: 'demo', deviceId: 'device-a', cameraId: 'cam-1', agentId: 'agent-1' },
    ],
    cameras: [
      { tenantId: 'demo', id: 'camera-1', cameraId: 'cam-1', agentId: 'agent-1' },
      { tenantId: 'demo', id: 'camera-2', cameraId: 'cam-2', agentId: 'agent-1' },
    ],
  };

  const first = renderMqttAclDocument(topology);
  const second = renderMqttAclDocument(topology);

  assert.equal(first.text, second.text);
  assert.match(first.text, /user device-a/);
  assert.match(first.text, /topic write tenants\/demo\/agents\/agent-1\/heartbeats/);
  assert.match(first.text, /topic read tenants\/demo\/agents\/agent-1\/cameras\/cam-1\/policy/);
  assert.match(first.text, /user veyviz-processor/);
  assert.match(
    first.text,
    /user veyviz-signaling[\s\S]*topic write tenants\/demo\/agents\/agent-1\/cameras\/cam-1\/control/,
    'signaling can send a viewer-HD control command only to a concrete mapped camera',
  );
  assert.match(
    first.text,
    /topic read tenants\/demo\/agents\/agent-1\/cameras\/cam-1\/proc\/state/,
    'bridge can subscribe to scoped processor state telemetry after topology loads',
  );
  assert.match(
    first.text,
    /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/proc\/state/,
    'bridge keeps a tenant-prefixed wildcard read subscription because the MQTT client subscribes centrally',
  );
  assert.deepEqual(
    rulesForUser(first.text, 'veyviz-bridge').filter((rule) => rule.includes(' tenants/+')),
    BRIDGE_BASELINE_RULES,
  );
  const topologyScopedWrites = rulesForUser(first.text, 'veyviz-bridge').filter((rule) =>
    rule.startsWith('topic write '),
  );
  assert.ok(topologyScopedWrites.length > 0);
  assert.equal(
    topologyScopedWrites.every(
      (rule) =>
        !rule.includes('+') && rule.startsWith('topic write tenants/demo/agents/agent-1/cameras/'),
    ),
    true,
    'bridge writes remain topology-scoped to concrete cameras',
  );
  assert.doesNotMatch(first.text, /topic write tenants\/\+/);
  assert.doesNotMatch(first.text, /topic (?:read|write) agents\//);
  assert.equal(
    first.summary.some((entry) => entry.principal === 'device-a'),
    true,
  );
});

test('renderMqttAclDocument rejects duplicate device principals across tenants', () => {
  assert.throws(
    () =>
      renderMqttAclDocument({
        devices: [
          { tenantId: 'tenant-a', deviceId: 'shared-device', mqttIdentityEnabled: true },
          { tenantId: 'tenant-b', deviceId: 'shared-device', mqttIdentityEnabled: true },
        ],
      }),
    /duplicate MQTT device principal "shared-device" across tenants/,
  );
});

test('renderMqttAclDocument grants Signaling from an active device camera binding without inventory projection', () => {
  const result = renderMqttAclDocument({
    devices: [{ tenantId: 'tenant-a', deviceId: 'device-a', mqttIdentityEnabled: true }],
    cameraBindings: [
      {
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
      },
    ],
    cameras: [],
  });

  assert.match(
    result.text,
    /user veyviz-signaling[\s\S]*topic write tenants\/tenant-a\/agents\/agent-a\/cameras\/cam-a\/control/,
  );
  assert.doesNotMatch(result.text, /topic write tenants\/\+/);
});

test('renderMqttAclDocument never emits tenantless or wildcard-write legacy topics', () => {
  const result = renderMqttAclDocument(
    { cameras: [{ tenantId: 'demo', id: 'camera-1', cameraId: 'cam-1', agentId: 'agent-1' }] },
    { internalAclMode: 'legacy-wildcard' },
  );

  assert.match(result.text, /topic read tenants\/\+\/agents\/\+\/cameras\/\+\/state/);
  assert.doesNotMatch(result.text, /topic write tenants\/\+/);
  assert.doesNotMatch(result.text, /topic (?:read|write) agents\//);
  assert.doesNotMatch(result.text, /topic (?:read|write) alerts\//);
  assert.doesNotMatch(result.text, /topic (?:read|write) ai\//);
});

test('renderMqttAclDocument emits only bridge baseline reads without scoped topology', () => {
  const result = renderMqttAclDocument({});

  assert.match(result.text, /user veyviz-bridge/);
  assert.deepEqual(rulesForUser(result.text, 'veyviz-bridge'), BRIDGE_BASELINE_RULES);
  assert.equal(
    result.summary.find((entry) => entry.principal === 'veyviz-bridge')?.topics,
    BRIDGE_BASELINE_RULES.length,
  );
  assert.doesNotMatch(result.text, /topic write tenants\/\+/);
  assert.doesNotMatch(result.text, /topic (?:read|write) agents\//);
});

test('renderProcessorCameraManifest filters cameras and renders stable paths', () => {
  const result = renderProcessorCameraManifest({
    cameras: [
      { tenantId: 'tenant-b', agentId: 'agent-2', cameraId: 'cam-b', permitted: true },
      {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-a',
        permitted: true,
        sdPath: '/custom/sd',
      },
      { tenantId: 'tenant-a', agentId: 'agent-3', cameraId: 'cam-c', permitted: false },
      {
        tenantId: 'tenant-b',
        agentId: 'agent-4',
        cameraId: 'cam-d',
        streamPolicy: { sdEnabled: false },
      },
      { agentId: 'agent-5', cameraId: 'cam-no-tenant', permitted: true },
    ],
  });

  assert.deepEqual(result.items, [
    {
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-a',
      sdPath: 'tenants/tenant-a/agents/agent-1/cam-a/sd',
    },
    {
      tenantId: 'tenant-b',
      agentId: 'agent-2',
      cameraId: 'cam-b',
      sdPath: 'tenants/tenant-b/agents/agent-2/cam-b/sd',
    },
  ]);
  assert.equal(result.summary.tenantIds, 2);
  assert.equal(result.text.endsWith('\n'), true);
});

test('renderProcessorCameraManifest falls back from tenantless SD path templates', () => {
  const result = renderProcessorCameraManifest(
    {
      cameras: [{ tenantId: 'demo', agentId: 'agent-1', cameraId: 'cam-1', permitted: true }],
    },
    {
      sdPathTemplate: 'agents/{agentId}/{cameraId}/sd',
    },
  );

  assert.equal(result.items[0].sdPath, 'tenants/demo/agents/agent-1/cam-1/sd');
});

test('renderLiveTranscoderManifest emits internal HD and demand SD H264 routes', () => {
  const result = renderLiveTranscoderManifest({
    cameras: [
      { tenantId: 'tenant-b', agentId: 'agent-2', cameraId: 'cam-b', permitted: true },
      { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-a', permitted: true },
      { tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-disabled', permitted: false },
      {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-sd-disabled',
        permitted: true,
        streamPolicy: { sdEnabled: false },
      },
    ],
  });

  assert.deepEqual(result.items, [
    {
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-a',
      sourcePath: 'tenants/tenant-a/agents/agent-1/cam-a/hd_source',
      targetPath: 'tenants/tenant-a/agents/agent-1/cam-a/hd_hevc',
    },
    {
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-a',
      sourcePath: 'tenants/tenant-a/agents/agent-1/cam-a/sd',
      targetPath: 'tenants/tenant-a/agents/agent-1/cam-a/sd_h264',
    },
    {
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-sd-disabled',
      sourcePath: 'tenants/tenant-a/agents/agent-1/cam-sd-disabled/hd_source',
      targetPath: 'tenants/tenant-a/agents/agent-1/cam-sd-disabled/hd_hevc',
    },
    {
      tenantId: 'tenant-b',
      agentId: 'agent-2',
      cameraId: 'cam-b',
      sourcePath: 'tenants/tenant-b/agents/agent-2/cam-b/hd_source',
      targetPath: 'tenants/tenant-b/agents/agent-2/cam-b/hd_hevc',
    },
    {
      tenantId: 'tenant-b',
      agentId: 'agent-2',
      cameraId: 'cam-b',
      sourcePath: 'tenants/tenant-b/agents/agent-2/cam-b/sd',
      targetPath: 'tenants/tenant-b/agents/agent-2/cam-b/sd_h264',
    },
  ]);
});

test('renderLiveTranscoderManifest falls back from tenantless path templates', () => {
  const result = renderLiveTranscoderManifest(
    {
      cameras: [{ tenantId: 'demo', agentId: 'agent-1', cameraId: 'cam-1', permitted: true }],
    },
    {
      sourcePathTemplate: 'agents/{agentId}/{cameraId}/hd_source',
      targetPathTemplate: 'agents/{agentId}/{cameraId}/hd_hevc',
      sdH264SourcePathTemplate: 'agents/{agentId}/{cameraId}/sd',
      sdH264TargetPathTemplate: 'agents/{agentId}/{cameraId}/sd_h264',
    },
  );

  assert.deepEqual(result.items, [
    {
      tenantId: 'demo',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/agent-1/cam-1/hd_source',
      targetPath: 'tenants/demo/agents/agent-1/cam-1/hd_hevc',
    },
    {
      tenantId: 'demo',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/demo/agents/agent-1/cam-1/sd',
      targetPath: 'tenants/demo/agents/agent-1/cam-1/sd_h264',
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

test('buildGeneratedRuntimeConfigMap attaches stable target metadata and content hash', () => {
  const text = '[\n  { "cameraId": "cam-a" }\n]\n';
  const model = buildGeneratedRuntimeConfigMap({
    target: 'processor',
    generation: 42,
    text,
    controllerVersion: 'test-version',
  });

  assert.equal(model.name, GENERATED_RUNTIME_CONFIG_MAPS.processor.name);
  assert.equal(model.data[GENERATED_RUNTIME_CONFIG_MAPS.processor.key], text);
  assert.equal(model.annotations['runtime.veyviz.com/generated-generation'], '42');
  assert.equal(model.annotations['runtime.veyviz.com/target'], 'processor');
  assert.equal(model.annotations['runtime.veyviz.com/controller-version'], 'test-version');
  assert.equal(model.annotations['runtime.veyviz.com/config-hash'], runtimeConfigHash(text));
  assert.match(model.annotations['runtime.veyviz.com/config-hash'], /^sha256:[a-f0-9]{64}$/);
});

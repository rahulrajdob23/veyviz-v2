import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMqttAclDocument as renderRefresherMqttAclDocument } from '../../../services/runtime-config-refresher/src/renderers.mjs';
import {
  GENERATED_RUNTIME_CONFIG_MAPS,
  buildGeneratedRuntimeConfigMap,
  renderLiveTranscoderManifest,
  renderMqttAclDocument,
  renderProcessorCameraManifest,
  runtimeConfigHash,
} from '../dist/index.js';

const BRIDGE_BASELINE_RULES = [
  'topic read tenants/+/agents/+/cameras/+/ai-sessions/ack',
  'topic read tenants/+/agents/+/heartbeats',
  'topic read tenants/+/agents/+/cameras/+/state',
  'topic read tenants/+/agents/+/cameras/+/proc/state',
  'topic read tenants/+/agents/+/cameras/+/sd/frame',
];

function rulesForUser(text, username) {
  const section = text.split(`user ${username}\n`)[1]?.split('\nuser ')[0] ?? '';
  return section.split('\n').filter((line) => line.startsWith('topic '));
}

const aiAssociation = {
  tenantId: 'v41_acl_a',
  connectorDeviceId: 'v41_acl_device',
  connectorAgentId: 'v41_acl_agent',
  serviceClientId: 'v41_acl_ai',
  associationVersion: 2,
  enabled: true,
};
const aiSnapshot = () => ({
  devices: [
    {
      tenantId: aiAssociation.tenantId,
      deviceId: aiAssociation.connectorDeviceId,
      mqttIdentityEnabled: true,
    },
  ],
  agentBindings: [
    {
      tenantId: aiAssociation.tenantId,
      deviceId: aiAssociation.connectorDeviceId,
      agentId: aiAssociation.connectorAgentId,
    },
  ],
  aiWakeAssociations: [aiAssociation],
});
const aiTopic = 'tenants/v41_acl_a/agents/v41_acl_agent/ai-notices/v41_acl_ai';
test('dual-purpose epochs retain one exact ACL route and reject duplicates within a family', () => {
  const topology = { ...aiAssociation, family: 'topology', associationVersion: 17 };
  const snapshot = { ...aiSnapshot(), aiWakeAssociations: [aiAssociation, topology] };
  const { text } = renderMqttAclDocument(snapshot);
  assert.equal(rulesForUser(text, 'v41_acl_device').filter((rule) => rule === `topic read ${aiTopic}`).length, 1);
  assert.equal(rulesForUser(text, 'veyviz-bridge').filter((rule) => rule === `topic write ${aiTopic}`).length, 1);
  assert.equal(renderMqttAclDocument({ ...snapshot, aiWakeAssociations: [topology, aiAssociation] }).text, text);
  assert.throws(() => renderMqttAclDocument({ ...snapshot, aiWakeAssociations: [topology, topology] }), /duplicate AI/);
});
test('AI wake subscription belongs only to current Connector and publication only to existing Hub bridge', () => {
  const snapshot = aiSnapshot();
  snapshot.devices.push({
    tenantId: 'v41_acl_other',
    deviceId: 'v41_acl_otherdevice',
    mqttIdentityEnabled: true,
  });
  const { text } = renderMqttAclDocument(snapshot);
  assert.ok(rulesForUser(text, 'v41_acl_device').includes(`topic read ${aiTopic}`));
  assert.ok(!rulesForUser(text, 'v41_acl_device').includes(`topic write ${aiTopic}`));
  assert.ok(rulesForUser(text, 'veyviz-bridge').includes(`topic write ${aiTopic}`));
  for (const user of ['veyviz-signaling', 'veyviz-processor', 'v41_acl_otherdevice', 'v41_acl_ai'])
    assert.ok(!rulesForUser(text, user).some((rule) => rule.includes('/ai-notices/')));
  assert.ok(
    !text
      .split('\n')
      .filter((line) => line.includes('/ai-notices/'))
      .some((line) => /[+#]/.test(line)),
  );
  assert.ok(rulesForUser(text, 'v41_acl_device').some((rule) => rule.endsWith('/heartbeats')));
});
test('AI subscriptions disappear on unlink, missing device, disabled MQTT or changed agent binding', () => {
  for (const snapshot of [
    { ...aiSnapshot(), aiWakeAssociations: [] },
    { ...aiSnapshot(), devices: [] },
    { ...aiSnapshot(), devices: [{ ...aiSnapshot().devices[0], mqttIdentityEnabled: false }] },
    { ...aiSnapshot(), agentBindings: [] },
  ])
    assert.doesNotMatch(renderMqttAclDocument(snapshot).text, /ai-notices/);
});
test('AI ACL rejects forged routing, duplicate grant, disabled row and internal principal collision', () => {
  for (const row of [
    { ...aiAssociation, tenantId: 'v41_acl_a/+' },
    { ...aiAssociation, connectorAgentId: 'a\nuser attacker' },
    { ...aiAssociation, enabled: false },
    { ...aiAssociation, associationVersion: 0 },
    { ...aiAssociation, credential: 'private' },
  ])
    assert.throws(
      () => renderMqttAclDocument({ ...aiSnapshot(), aiWakeAssociations: [row] }),
      /invalid AI/,
    );
  assert.throws(
    () =>
      renderMqttAclDocument({
        ...aiSnapshot(),
        aiWakeAssociations: [aiAssociation, aiAssociation],
      }),
    /duplicate AI/,
  );
  assert.throws(
    () =>
      renderMqttAclDocument({
        devices: [
          {
            tenantId: aiAssociation.tenantId,
            deviceId: 'veyviz-bridge',
            mqttIdentityEnabled: true,
          },
        ],
        aiWakeAssociations: [{ ...aiAssociation, connectorDeviceId: 'veyviz-bridge' }],
      }),
    /collides/,
  );
});
test('AI ACL exact permission follows configured existing bridge principal', () => {
  const { text } = renderMqttAclDocument(aiSnapshot(), {
    internalUsers: ['custom-bridge', 'veyviz-signaling'],
    bridgeUser: 'custom-bridge',
  });
  assert.ok(rulesForUser(text, 'custom-bridge').includes(`topic write ${aiTopic}`));
  assert.ok(!rulesForUser(text, 'veyviz-signaling').some((rule) => rule.includes('/ai-notices/')));
});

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
  assert.ok(
    rulesForUser(first.text, 'device-a').includes(
      'topic read tenants/demo/agents/agent-1/webrtc/offer',
    ),
  );
  assert.ok(
    rulesForUser(first.text, 'device-a').includes(
      'topic write tenants/demo/agents/agent-1/webrtc/answer',
    ),
  );
  assert.ok(
    !rulesForUser(first.text, 'device-a').some((rule) =>
      rule.includes('tenants/+/agents/+/webrtc'),
    ),
  );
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
  const deviceRules = rulesForUser(result.text, 'device-a');
  assert.ok(deviceRules.includes('topic write tenants/tenant-a/agents/agent-a/heartbeats'));
  assert.ok(
    deviceRules.includes('topic read tenants/tenant-a/agents/agent-a/cameras/cam-a/webrtc/offer'),
  );
  assert.ok(
    deviceRules.includes('topic write tenants/tenant-a/agents/agent-a/cameras/cam-a/webrtc/answer'),
  );
  assert.ok(!deviceRules.some((rule) => /[+#]/.test(rule)));
  assert.ok(!deviceRules.some((rule) => rule.includes('/agents/agent-a/webrtc/')));
  assert.ok(!deviceRules.some((rule) => rule.includes('/cameras/cam-b/')));
  const signalingRules = rulesForUser(result.text, 'veyviz-signaling');
  assert.ok(signalingRules.includes('topic read tenants/+/agents/+/cameras/+/webrtc/answer'));
  assert.ok(
    signalingRules.includes(
      'topic write tenants/tenant-a/agents/agent-a/cameras/cam-a/webrtc/offer',
    ),
  );
});

test('camera heartbeat and signaling grants disappear when the binding or MQTT identity is removed', () => {
  const device = { tenantId: 'tenant-a', deviceId: 'device-a', mqttIdentityEnabled: true };
  const binding = {
    tenantId: 'tenant-a',
    deviceId: 'device-a',
    agentId: 'agent-a',
    cameraId: 'cam-a',
  };
  for (const snapshot of [
    { devices: [device], cameraBindings: [] },
    { devices: [{ ...device, mqttIdentityEnabled: false }], cameraBindings: [binding] },
    { devices: [device], cameraBindings: [{ ...binding, tenantId: 'other-tenant' }] },
  ])
    assert.deepEqual(rulesForUser(renderMqttAclDocument(snapshot).text, 'device-a'), []);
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
  assert.deepEqual(rulesForUser(result.text, 'veyviz-processor'), []);
});

test('both renderers grant only the processor central fallback-demand read and retain scoped writes', () => {
  const snapshot = {
    devices: [{ tenantId: 'tenant-a', deviceId: 'device-a', mqttIdentityEnabled: true }],
    cameras: [
      { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'cam-a' },
      { tenantId: 'tenant-b', agentId: 'agent-b', cameraId: 'cam-b' },
    ],
  };
  const demand = 'topic read tenants/+/agents/+/cameras/+/sd/fallback-demand';
  for (const options of [{}, {
    internalUsers: ['custom-bridge', 'custom-signaling', 'custom-processor', 'unknown-service'],
    bridgeUser: 'custom-bridge', signalingUser: 'custom-signaling', processorUser: 'custom-processor',
    internalAclMode: 'least-privilege',
  }]) {
    const processor = options.processorUser ?? 'veyviz-processor';
    const expected = [demand,
      'topic write tenants/tenant-a/agents/agent-a/cameras/cam-a/sd/frame',
      'topic write tenants/tenant-a/agents/agent-a/cameras/cam-a/proc/state',
      'topic write tenants/tenant-b/agents/agent-b/cameras/cam-b/sd/frame',
      'topic write tenants/tenant-b/agents/agent-b/cameras/cam-b/proc/state',
    ];
    for (const render of [renderMqttAclDocument, renderRefresherMqttAclDocument]) {
      const { text } = render(snapshot, options);
      assert.deepEqual(rulesForUser(text, processor), expected);
      for (const user of [options.bridgeUser ?? 'veyviz-bridge', options.signalingUser ?? 'veyviz-signaling', 'device-a', 'unknown-service'])
        assert.ok(!rulesForUser(text, user).includes(demand));
    }
  }
});

test('both processor renderers retain no-camera and legacy-mode denial', () => {
  const disabledBinding = {
    devices: [{ tenantId: 'tenant-a', deviceId: 'device-a', mqttIdentityEnabled: false }],
    cameraBindings: [{ tenantId: 'tenant-a', deviceId: 'device-a', agentId: 'agent-a', cameraId: 'cam-a' }],
  };
  for (const render of [renderMqttAclDocument, renderRefresherMqttAclDocument]) {
    for (const snapshot of [{}, disabledBinding, { cameras: [{ tenantId: 'tenant-a', agentId: 'agent-a' }] }])
      assert.deepEqual(rulesForUser(render(snapshot).text, 'veyviz-processor'), []);
    const snapshot = { cameras: [{ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'cam-a' }] };
    assert.deepEqual(rulesForUser(render(snapshot, { internalAclMode: 'legacy-wildcard' }).text, 'veyviz-processor'), []);
  }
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

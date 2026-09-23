import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderMqttAclDocument } from '../../../libs/runtime-config/src/renderers';
import {
  FallbackDemandAggregator,
  RedisFallbackDemandStore,
  buildFallbackDemandTopic,
  fallbackDemandTargetMatchesTicket,
  normalizeFallbackDemandParams,
  parseFallbackDemandTarget,
  BRIDGE_SUBSCRIPTIONS,
  parseCameraTopic,
} from './topic-routing';

const EXPECTED_BRIDGE_SUBSCRIPTIONS = [
  'tenants/+/agents/+/cameras/+/ai-sessions/ack',
  'tenants/+/agents/+/heartbeats',
  'tenants/+/agents/+/cameras/+/state',
  'tenants/+/agents/+/cameras/+/proc/state',
  'tenants/+/agents/+/cameras/+/sd/frame',
];

function sorted(values: string[]) {
  return [...values].sort();
}

function rulesForUser(text: string, username: string) {
  const section = text.split(`user ${username}\n`)[1]?.split('\nuser ')[0] ?? '';
  return section.split('\n').filter((line) => line.startsWith('topic '));
}

assert.deepEqual(
  sorted(BRIDGE_SUBSCRIPTIONS),
  sorted(EXPECTED_BRIDGE_SUBSCRIPTIONS),
  'bridge owns the declared tenant-prefixed platform subscriptions',
);

{
  const renderedRules = rulesForUser(renderMqttAclDocument({}).text, 'veyviz-bridge');
  const helmSkeleton = readFileSync(
    new URL(
      '../../../deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml',
      import.meta.url,
    ),
    'utf8',
  );
  const helmTopics = Array.from(
    helmSkeleton.matchAll(/topic read (tenants\/\+\/[^\\"]+)/g),
    (match) => match[1],
  );

  assert.deepEqual(
    sorted(renderedRules),
    sorted(BRIDGE_SUBSCRIPTIONS.map((topic) => `topic read ${topic}`)),
    'runtime ACL baseline matches bridge subscriptions before topology exists',
  );
  assert.deepEqual(
    sorted(helmTopics),
    sorted(BRIDGE_SUBSCRIPTIONS),
    'Helm bootstrap ACL matches the runtime bridge subscription contract',
  );
  assert.equal(
    renderedRules.some((rule) => rule.startsWith('topic write tenants/+')),
    false,
  );
  assert.equal(
    renderedRules.some((rule) => /topic (?:read|write) agents\//.test(rule)),
    false,
  );
}

assert.ok(
  BRIDGE_SUBSCRIPTIONS.includes('tenants/+/agents/+/cameras/+/proc/state'),
  'bridge subscribes to cloud-processor proc/state telemetry',
);

assert.deepEqual(parseCameraTopic('tenants/tenant-1/agents/agent-1/cameras/camera-1/proc/state'), {
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  camId: 'camera-1',
  leaf: 'proc/state',
  kind: 'state',
});

assert.deepEqual(parseCameraTopic('tenants/tenant-1/agents/agent-1/cameras/camera-1/state'), {
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  camId: 'camera-1',
  leaf: 'state',
  kind: 'state',
});

assert.deepEqual(parseCameraTopic('tenants/tenant-1/agents/agent-1/cameras/camera-1/sd/frame'), {
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  camId: 'camera-1',
  leaf: 'sd/frame',
  kind: 'sd-frame',
});

assert.deepEqual(
  normalizeFallbackDemandParams(
    new URLSearchParams({
      surface: 'fullscreen',
      priority: 'focused',
      targetFps: '99',
    }),
  ),
  {
    surface: 'fullscreen',
    priority: 'focused',
    targetFps: 5,
  },
  'fallback demand query params are allowlisted and clamped',
);

assert.deepEqual(
  normalizeFallbackDemandParams(
    new URLSearchParams({
      priority: 'thumbnail',
      targetFps: '0.05',
    }),
  ),
  {
    surface: 'live_grid',
    priority: 'thumbnail',
    targetFps: 0.1,
  },
  'fallback demand accepts thumbnail priority for low-rate previews',
);

assert.deepEqual(
  normalizeFallbackDemandParams(
    new URLSearchParams({
      surface: 'shell<script>',
      priority: 'urgent-admin',
      targetFps: '99',
    }),
  ),
  {
    surface: 'live_grid',
    priority: 'visible',
    targetFps: 5,
  },
  'fallback demand rejects unknown surface and priority values',
);

assert.deepEqual(
  normalizeFallbackDemandParams(new URLSearchParams()),
  {
    surface: 'live_grid',
    priority: 'visible',
    targetFps: 1,
  },
  'fallback demand query params have safe defaults',
);

assert.deepEqual(
  parseFallbackDemandTarget(new URLSearchParams({ agentId: 'agent-1', cameraId: 'camera-1' })),
  {
    key: 'agent-1:camera-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
  },
  'fallback demand target resolves agentId and cameraId query params',
);

assert.equal(
  parseFallbackDemandTarget(new URLSearchParams({ cameraId: 'camera-1' })),
  null,
  'fallback demand target requires explicit agentId with cameraId',
);

assert.equal(
  parseFallbackDemandTarget(new URLSearchParams({ cameraKey: 'agent-1:camera-1' })),
  null,
  'fallback demand target rejects legacy cameraKey for camera-scoped tickets',
);

assert.equal(
  fallbackDemandTargetMatchesTicket(
    { key: 'agent-1:camera-1', agentId: 'agent-1', cameraId: 'camera-1' },
    { agentId: 'agent-1', cameraId: 'camera-1' },
  ),
  true,
  'fallback demand target accepts matching ticket claims',
);

assert.equal(
  fallbackDemandTargetMatchesTicket(
    { key: 'agent-1:camera-1', agentId: 'agent-1', cameraId: 'camera-1' },
    { agentId: 'agent-1', cameraId: 'camera-2' },
  ),
  false,
  'fallback demand target rejects mismatched ticket claims',
);

assert.equal(
  parseCameraTopic('agents/agent-1/cameras/camera-1/sd/frame'),
  null,
  'tenantless machine topics are not accepted by the production parser',
);

assert.equal(
  buildFallbackDemandTopic('tenant-1', 'agent-1', 'camera-1'),
  'tenants/tenant-1/agents/agent-1/cameras/camera-1/sd/fallback-demand',
);

{
  const aggregator = new FallbackDemandAggregator(() => 1_000, 30_000);

  const first = aggregator.add('ws-1', {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    surface: 'live_grid',
    priority: 'background',
    targetFps: 0.5,
  });
  assert.deepEqual(first, {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    activeFallbackClients: 1,
    surface: 'live_grid',
    priority: 'background',
    targetFps: 0.5,
    lastDemandAt: 1_000,
    expiresAt: 31_000,
  });

  const second = aggregator.add('ws-2', {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    surface: 'live_grid',
    priority: 'focused',
    targetFps: 2,
  });
  assert.equal(second?.activeFallbackClients, 2);
  assert.equal(second?.priority, 'focused');
  assert.equal(second?.targetFps, 2);

  const afterFirstClose = aggregator.remove('ws-1');
  assert.equal(afterFirstClose?.activeFallbackClients, 1);
  assert.equal(afterFirstClose?.priority, 'focused');

  const afterLastClose = aggregator.remove('ws-2');
  assert.deepEqual(afterLastClose, {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    activeFallbackClients: 0,
    surface: 'live_grid',
    priority: 'focused',
    targetFps: 1,
    lastDemandAt: 1_000,
    expiresAt: 31_000,
  });

  assert.equal(aggregator.remove('ws-2'), null, 'closing same websocket twice is ignored');
}

class FakeFallbackDemandRedis {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();
  expiries = new Map<string, number>();

  async get(key: string) {
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string, mode: string, ttlMs: number) {
    assert.equal(mode, 'PX');
    this.strings.set(key, value);
    this.expiries.set(key, ttlMs);
  }

  async del(...keys: string[]) {
    for (const key of keys) {
      this.strings.delete(key);
      this.sets.delete(key);
      this.expiries.delete(key);
    }
  }

  async sadd(key: string, member: string) {
    let set = this.sets.get(key);
    if (!set) {
      set = new Set();
      this.sets.set(key, set);
    }
    set.add(member);
  }

  async srem(key: string, member: string) {
    const set = this.sets.get(key);
    set?.delete(member);
    if (set?.size === 0) {
      this.sets.delete(key);
    }
  }

  async smembers(key: string) {
    return Array.from(this.sets.get(key) ?? []);
  }

  async expire(key: string, ttlSeconds: number) {
    this.expiries.set(key, ttlSeconds * 1000);
  }

  async scan(cursor: string, matchKeyword: string, pattern: string, countKeyword: string) {
    assert.equal(cursor, '0');
    assert.equal(matchKeyword, 'MATCH');
    assert.equal(countKeyword, 'COUNT');
    const prefix = pattern.replace(/\*$/, '');
    return ['0', Array.from(this.sets.keys()).filter((key) => key.startsWith(prefix))] as [
      string,
      string[],
    ];
  }
}

void (async () => {
  const redis = new FakeFallbackDemandRedis();
  let now = 10_000;
  const replicaA = new RedisFallbackDemandStore(redis, () => now, 30_000, 'test:sd-demand');
  const replicaB = new RedisFallbackDemandStore(redis, () => now, 30_000, 'test:sd-demand');

  const first = await replicaA.add('replica-a:socket-1', {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    surface: 'live_grid',
    priority: 'background',
    targetFps: 0.5,
  });
  assert.equal(first.activeFallbackClients, 1);
  assert.equal(first.priority, 'background');
  assert.equal(first.expiresAt, 40_000);

  now = 11_000;
  const second = await replicaB.add('replica-b:socket-9', {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    cameraId: 'camera-1',
    surface: 'camera_detail',
    priority: 'focused',
    targetFps: 2,
  });
  assert.equal(second.activeFallbackClients, 2);
  assert.equal(second.priority, 'focused');
  assert.equal(second.targetFps, 2);

  assert.deepEqual(await replicaA.snapshotActiveTotals(), {
    activeFallbackCameras: 1,
    activeFallbackClients: 2,
  });

  const afterFirstClose = await replicaA.remove('replica-a:socket-1');
  assert.equal(afterFirstClose?.activeFallbackClients, 1);
  assert.equal(afterFirstClose?.priority, 'focused');
  assert.equal(
    await replicaA.remove('replica-a:socket-1'),
    null,
    'closing same websocket twice is ignored in Redis demand state',
  );

  const refreshed = await replicaB.touch('replica-b:socket-9');
  assert.equal(refreshed?.activeFallbackClients, 1);
  assert.equal(redis.expiries.get('test:sd-demand:session:replica-b%3Asocket-9'), 30_000);

  const afterLastClose = await replicaB.remove('replica-b:socket-9');
  assert.equal(afterLastClose?.activeFallbackClients, 0);
  assert.deepEqual(await replicaA.snapshotActiveTotals(), {
    activeFallbackCameras: 0,
    activeFallbackClients: 0,
  });
})().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

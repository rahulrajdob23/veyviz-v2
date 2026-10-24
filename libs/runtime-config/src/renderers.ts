import type {
  LiveTranscoderManifestItem,
  MqttAclRule,
  MqttAclSummaryEntry,
  ProcessorCameraManifestItem,
  RenderResult,
  RuntimeConfigRenderOptions,
  RuntimeConfigTopologySnapshot,
  RuntimeConfigAiWakeAssociation,
} from './types';

const DEFAULT_INTERNAL_USERS = ['veyviz-bridge', 'veyviz-signaling', 'veyviz-processor'];

export const MQTT_BRIDGE_BASELINE_READ_TOPICS = [
  'tenants/+/agents/+/cameras/+/ai-sessions/ack',
  'tenants/+/agents/+/heartbeats',
  'tenants/+/agents/+/cameras/+/state',
  'tenants/+/agents/+/cameras/+/proc/state',
  'tenants/+/agents/+/cameras/+/sd/frame',
] as const;

export function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set((values ?? []).filter(Boolean) as string[])];
}

function uniqueRules(rules: MqttAclRule[]): MqttAclRule[] {
  const deduped = new Map<string, MqttAclRule>();
  for (const rule of rules ?? []) {
    if (!rule?.access || !rule?.topic) continue;
    deduped.set(`${rule.access}:${rule.topic}`, rule);
  }
  return [...deduped.values()];
}

function bridgeBaselineReadRules(): MqttAclRule[] {
  return MQTT_BRIDGE_BASELINE_READ_TOPICS.map((topic) => ({ access: 'read', topic }));
}

function cameraPathFromTemplate(
  template: string,
  tenantId: string,
  agentId: string,
  cameraId: string,
): string {
  return template
    .split('{tenantId}')
    .join(tenantId)
    .split('{agentId}')
    .join(agentId)
    .split('{cameraId}')
    .join(cameraId)
    .replace(/^\/+/, '');
}

function hasTenantCameraPlaceholders(value: string): boolean {
  return (
    value.includes('{tenantId}') && value.includes('{agentId}') && value.includes('{cameraId}')
  );
}

function normalizeTenantCameraPathTemplate(
  value: string | null | undefined,
  fallback: string,
  requiredSuffix: string,
): string {
  const candidate = (clean(value) || fallback).replace(/^\/+/, '').replace(/\/+$/, '');
  if (!candidate.endsWith(requiredSuffix)) return fallback;
  if (!hasTenantCameraPlaceholders(candidate)) return fallback;
  return candidate;
}

function normalizeResolvedTenantCameraPath(
  value: string | null | undefined,
  tenantId: string,
  agentId: string,
  cameraId: string,
  fallbackTemplate: string,
  requiredSuffix: string,
): string {
  const fallback = cameraPathFromTemplate(fallbackTemplate, tenantId, agentId, cameraId);
  const candidate = clean(value).replace(/^\/+/, '').replace(/\/+$/, '');
  const expected = `tenants/${tenantId}/agents/${agentId}/${cameraId}${requiredSuffix}`;
  return candidate === expected ? candidate : fallback;
}

function uniqueTranscoderEntries(
  items: LiveTranscoderManifestItem[],
): LiveTranscoderManifestItem[] {
  const deduped = new Map<string, LiveTranscoderManifestItem>();
  for (const item of items) {
    deduped.set(`${item.tenantId}:${item.sourcePath}:${item.targetPath}`, item);
  }
  return [...deduped.values()];
}

function policyRulesForInternalUser(
  username: string,
  context: { agentTopics: string[]; cameraTopics: string[] },
  options: RuntimeConfigRenderOptions,
): MqttAclRule[] {
  if (!username) return [];

  const internalAclMode = clean(options.internalAclMode ?? 'least-privilege').toLowerCase();
  const bridgeUser = clean(options.bridgeUser ?? 'veyviz-bridge');
  const signalingUser = clean(options.signalingUser ?? 'veyviz-signaling');
  const processorUser = clean(options.processorUser ?? 'veyviz-processor');
  const scopedAgentTopics = unique(context.agentTopics);
  const scopedCameraTopics = unique(context.cameraTopics);

  if (internalAclMode === 'legacy-wildcard') {
    if (username === bridgeUser) {
      return bridgeBaselineReadRules();
    }
    if (username === signalingUser) {
      return [
        { access: 'read', topic: 'signaling/offer/results' },
        { access: 'read', topic: 'tenants/+/agents/+/webrtc/answer' },
        { access: 'read', topic: 'tenants/+/agents/+/cameras/+/webrtc/answer' },
        { access: 'read', topic: 'tenants/+/agents/+/webrtc/ice/from-agent' },
      ];
    }
    return [];
  }

  if (username === bridgeUser) {
    const rules = bridgeBaselineReadRules();
    for (const agentTopic of scopedAgentTopics) {
      rules.push({ access: 'read', topic: `${agentTopic}/heartbeats` });
    }
    for (const topic of scopedCameraTopics) {
      rules.push({ access: 'read', topic: `${topic}/state` });
      rules.push({ access: 'read', topic: `${topic}/proc/state` });
      rules.push({ access: 'read', topic: `${topic}/sd/frame` });
      rules.push({ access: 'write', topic: `${topic}/control` });
      rules.push({ access: 'write', topic: `${topic}/ptz/cmd` });
      rules.push({ access: 'write', topic: `${topic}/policy` });
      rules.push({ access: 'write', topic: `${topic}/ai-sessions/control` });
      rules.push({ access: 'write', topic: `${topic}/sd/fallback-demand` });
    }
    return rules;
  }

  if (username === signalingUser) {
    if (!scopedAgentTopics.length) {
      return [{ access: 'read', topic: 'signaling/offer/results' }];
    }
    const rules: MqttAclRule[] = [
      { access: 'read', topic: 'signaling/offer/results' },
      { access: 'read', topic: 'tenants/+/agents/+/webrtc/answer' },
      { access: 'read', topic: 'tenants/+/agents/+/cameras/+/webrtc/answer' },
      { access: 'read', topic: 'tenants/+/agents/+/webrtc/ice/from-agent' },
    ];
    for (const agentTopic of scopedAgentTopics) {
      rules.push({ access: 'read', topic: `${agentTopic}/webrtc/answer` });
      rules.push({
        access: 'read',
        topic: `${agentTopic}/webrtc/ice/from-agent`,
      });
      rules.push({ access: 'write', topic: `${agentTopic}/webrtc/offer` });
      rules.push({
        access: 'write',
        topic: `${agentTopic}/webrtc/ice/from-hub`,
      });
    }
    // Signaling owns the browser viewer-HD lease command. Devices subscribe to
    // the concrete camera control topic, so do not widen this to a wildcard.
    for (const topic of scopedCameraTopics) {
      rules.push({ access: 'write', topic: `${topic}/control` });
      rules.push({ access: 'write', topic: `${topic}/webrtc/offer` });
    }
    return rules;
  }

  if (username === processorUser) {
    if (!scopedCameraTopics.length) {
      return [];
    }
    const rules: MqttAclRule[] = [
      { access: 'read', topic: 'tenants/+/agents/+/cameras/+/sd/fallback-demand' },
    ];
    for (const topic of scopedCameraTopics) {
      rules.push({ access: 'write', topic: `${topic}/sd/frame` });
      rules.push({ access: 'write', topic: `${topic}/proc/state` });
    }
    return rules;
  }

  return [];
}

export function renderMqttAclDocument(
  {
    aiWakeAssociations = [],
    devices = [],
    agentBindings = [],
    cameraBindings = [],
    cameras = [],
  }: RuntimeConfigTopologySnapshot,
  options: RuntimeConfigRenderOptions = {},
): RenderResult<MqttAclSummaryEntry[]> {
  const internalUsers = unique(
    (options.internalUsers ?? DEFAULT_INTERNAL_USERS).map((entry) => clean(entry)),
  );
  // Defend the render boundary even when called without the wire-schema parser.
  const projected = validatedAiWakeAssociations(aiWakeAssociations);
  const currentAiWakeAssociations = projected.filter((row) => {
    const device = devices.find(
      (device) =>
        device.tenantId === row.tenantId &&
        device.deviceId === row.connectorDeviceId &&
        device.mqttIdentityEnabled === true,
    );
    if (!device) return false;
    if (internalUsers.includes(row.connectorDeviceId))
      throw new Error('AI Connector principal collides with internal MQTT principal');
    return (
      agentBindings.some(
        (binding) =>
          binding.tenantId === row.tenantId &&
          binding.deviceId === row.connectorDeviceId &&
          binding.agentId === row.connectorAgentId,
      ) ||
      cameraBindings.some(
        (binding) =>
          binding.tenantId === row.tenantId &&
          binding.deviceId === row.connectorDeviceId &&
          binding.agentId === row.connectorAgentId,
      )
    );
  });
  const activeDeviceOwners = new Set(
    devices
      .filter((device) => device.mqttIdentityEnabled !== false)
      .map((device) => {
        const tenantId = clean(device.tenantId);
        const deviceId = clean(device.deviceId);
        return tenantId && deviceId ? `${tenantId}:${deviceId}` : '';
      })
      .filter(Boolean),
  );
  const cameraAgentMap = new Map<string, string>();
  for (const camera of cameras) {
    const tenantId = clean(camera.tenantId);
    const agentId = clean(camera.agentId);
    const id = clean(camera.id);
    const cameraId = clean(camera.cameraId);
    if (!tenantId || !agentId) continue;
    if (id) cameraAgentMap.set(`${tenantId}:${id}`, agentId);
    if (cameraId) cameraAgentMap.set(`${tenantId}:${cameraId}`, agentId);
  }
  const activeBindingScopes = cameraBindings.flatMap((binding) => {
    const tenantId = clean(binding.tenantId);
    const deviceId = clean(binding.deviceId);
    const cameraId = clean(binding.cameraId);
    const agentId = clean(binding.agentId) || cameraAgentMap.get(`${tenantId}:${cameraId}`) || '';
    if (!tenantId || !deviceId || !cameraId || !agentId) return [];
    if (!activeDeviceOwners.has(`${tenantId}:${deviceId}`)) return [];
    return [{ tenantId, agentId, cameraId }];
  });
  const internalScopedAgentTopics = unique(
    [...cameras, ...activeBindingScopes].flatMap((camera) => {
      const tenantId = clean(camera.tenantId);
      const agentId = clean(camera.agentId);
      if (!tenantId || !agentId) return [];
      return [`tenants/${tenantId}/agents/${agentId}`];
    }),
  );
  const internalScopedCameraTopics = unique(
    [...cameras, ...activeBindingScopes].flatMap((camera) => {
      const tenantId = clean(camera.tenantId);
      const agentId = clean(camera.agentId);
      if (!tenantId || !agentId) return [];
      const cameraTopicIds = unique([
        clean(camera.cameraId),
        clean('id' in camera ? camera.id : undefined),
      ]);
      return cameraTopicIds
        .filter(Boolean)
        .map((cameraId) => `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}`);
    }),
  );

  const lines = [
    '# generated by @veyviz/runtime-config',
    '# do not edit manually; generated from topology state',
  ];
  const summary: MqttAclSummaryEntry[] = [];
  const mqttPrincipalOwners = new Map<string, string>();

  for (const device of devices) {
    const tenantId = clean(device.tenantId);
    const deviceId = clean(device.deviceId);
    const mqttIdentityEnabled =
      typeof device.mqttIdentityEnabled === 'boolean' ? device.mqttIdentityEnabled : true;
    const mqttPrincipal = deviceId;
    if (!tenantId || !deviceId || !mqttPrincipal || !mqttIdentityEnabled) continue;
    const ownerKey = `${tenantId}:${deviceId}`;
    const existingOwner = mqttPrincipalOwners.get(mqttPrincipal);
    if (existingOwner && existingOwner !== ownerKey) {
      throw new Error(
        `duplicate MQTT device principal "${mqttPrincipal}" across tenants: ${existingOwner}, ${ownerKey}`,
      );
    }
    mqttPrincipalOwners.set(mqttPrincipal, ownerKey);

    const deviceAgents = unique(
      agentBindings
        .filter((row) => clean(row.tenantId) === tenantId && clean(row.deviceId) === deviceId)
        .map((row) => clean(row.agentId)),
    );

    const perCameraRules: MqttAclRule[] = [];
    for (const row of cameraBindings) {
      if (clean(row.tenantId) !== tenantId || clean(row.deviceId) !== deviceId) {
        continue;
      }
      const cameraId = clean(row.cameraId);
      if (!cameraId) continue;
      const fromBinding = clean(row.agentId);
      const mappedAgent = fromBinding || cameraAgentMap.get(`${tenantId}:${cameraId}`) || '';
      if (!mappedAgent) continue;
      const topicBase = `tenants/${tenantId}/agents/${mappedAgent}/cameras/${cameraId}`;
      perCameraRules.push(
        { access: 'write', topic: `tenants/${tenantId}/agents/${mappedAgent}/heartbeats` },
        { access: 'read', topic: `${topicBase}/webrtc/offer` },
        { access: 'write', topic: `${topicBase}/webrtc/answer` },
        { access: 'write', topic: `${topicBase}/state` },
        { access: 'write', topic: `${topicBase}/sd/frame` },
        { access: 'write', topic: `${topicBase}/control/ack` },
        { access: 'read', topic: `${topicBase}/control` },
        { access: 'read', topic: `${topicBase}/policy` },
        { access: 'read', topic: `${topicBase}/ai-sessions/control` },
        { access: 'write', topic: `${topicBase}/ai-sessions/ack` },
      );
    }

    const perAgentRules = deviceAgents.flatMap((agentId) => {
      const agentTopic = `tenants/${tenantId}/agents/${agentId}`;
      return [
        { access: 'write' as const, topic: `${agentTopic}/heartbeats` },
        { access: 'read' as const, topic: `${agentTopic}/webrtc/offer` },
        { access: 'write' as const, topic: `${agentTopic}/webrtc/answer` },
        { access: 'read' as const, topic: `${agentTopic}/cameras/+/webrtc/offer` },
        { access: 'write' as const, topic: `${agentTopic}/cameras/+/webrtc/answer` },
        { access: 'write' as const, topic: `${agentTopic}/cameras/+/state` },
        { access: 'write' as const, topic: `${agentTopic}/cameras/+/sd/frame` },
        { access: 'write' as const, topic: `${agentTopic}/cameras/+/control/ack` },
        { access: 'read' as const, topic: `${agentTopic}/cameras/+/control` },
        { access: 'read' as const, topic: `${agentTopic}/cameras/+/policy` },
        { access: 'read' as const, topic: `${agentTopic}/cameras/+/ai-sessions/control` },
        { access: 'write' as const, topic: `${agentTopic}/cameras/+/ai-sessions/ack` },
      ];
    });

    const aiWakeRules = currentAiWakeAssociations
      .filter((row) => row.tenantId === tenantId && row.connectorDeviceId === deviceId)
      .map((row) => ({ access: 'read' as const, topic: aiWakeTopic(row) }));
    const rules = uniqueRules([...perAgentRules, ...perCameraRules, ...aiWakeRules]);
    lines.push('', `user ${mqttPrincipal}`);
    if (!rules.length) {
      lines.push('# no device topics generated for this identity');
    } else {
      for (const rule of rules) {
        lines.push(`topic ${rule.access} ${rule.topic}`);
      }
    }
    summary.push({
      kind: 'device',
      tenantId,
      principal: mqttPrincipal,
      topics: rules.length,
    });
  }

  for (const username of internalUsers) {
    if (!username) continue;
    const rules = policyRulesForInternalUser(
      username,
      {
        agentTopics: internalScopedAgentTopics,
        cameraTopics: internalScopedCameraTopics,
      },
      options,
    );
    if (username === clean(options.bridgeUser ?? 'veyviz-bridge')) {
      for (const topic of unique(currentAiWakeAssociations.map(aiWakeTopic)))
        rules.push({ access: 'write', topic });
    }
    lines.push('', `user ${username}`);
    if (!rules.length) {
      lines.push('# no internal service topics generated for this identity');
    } else {
      for (const rule of rules) {
        lines.push(`topic ${rule.access} ${rule.topic}`);
      }
    }
    summary.push({
      kind: 'internal',
      principal: username,
      topics: rules.length,
    });
  }

  return {
    text: `${lines.join('\n')}\n`,
    summary,
  };
}

function aiWakeTopic(row: RuntimeConfigAiWakeAssociation) {
  return `tenants/${row.tenantId}/agents/${row.connectorAgentId}/ai-notices/${row.serviceClientId}`;
}

function validatedAiWakeAssociations(
  rows: RuntimeConfigAiWakeAssociation[],
): RuntimeConfigAiWakeAssociation[] {
  if (!Array.isArray(rows) || rows.length > 10000)
    throw new Error('invalid AI runtime association list');
  const ids = ['tenantId', 'connectorDeviceId', 'connectorAgentId', 'serviceClientId'] as const;
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      !row ||
      typeof row !== 'object' ||
      Object.keys(row).some((key) => ![...ids, 'associationVersion', 'enabled', 'family'].includes(key)) ||
      (row.family !== undefined && row.family !== 'topology') ||
      ids.some(
        (key) =>
          typeof row[key] !== 'string' ||
          row[key].length > 180 ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row[key]),
      ) ||
      row.enabled !== true ||
      !Number.isSafeInteger(row.associationVersion) ||
      row.associationVersion < 1
    )
      throw new Error('invalid AI runtime association');
    const key = `${row.tenantId}:${row.serviceClientId}:${row.family ?? 'jobs'}`;
    if (seen.has(key)) throw new Error('duplicate AI runtime association');
    seen.add(key);
  }
  return rows;
}

export function renderProcessorCameraManifest(
  { cameras = [] }: RuntimeConfigTopologySnapshot,
  options: RuntimeConfigRenderOptions = {},
): RenderResult<{
  cameras: number;
  tenantIds: number;
  agentIds: number;
}> & { items: ProcessorCameraManifestItem[] } {
  const sdPathTemplate = normalizeTenantCameraPathTemplate(
    options.sdPathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd',
    '/sd',
  );
  const items = cameras
    .filter(
      (camera) =>
        camera && clean(camera.tenantId) && clean(camera.agentId) && clean(camera.cameraId),
    )
    .filter((camera) => camera.permitted !== false)
    .filter((camera) => camera.streamPolicy?.sdEnabled !== false)
    .map((camera) => {
      const tenantId = clean(camera.tenantId);
      const agentId = clean(camera.agentId);
      const cameraId = clean(camera.cameraId);
      const sdPath = normalizeResolvedTenantCameraPath(
        camera.sdPath,
        tenantId,
        agentId,
        cameraId,
        sdPathTemplate,
        '/sd',
      );
      return {
        tenantId,
        agentId,
        cameraId,
        sdPath: sdPath.replace(/^\/+/, ''),
      };
    })
    .sort((left, right) => {
      const leftKey = `${left.tenantId}:${left.agentId}:${left.cameraId}`;
      const rightKey = `${right.tenantId}:${right.agentId}:${right.cameraId}`;
      return leftKey.localeCompare(rightKey);
    });

  return {
    items,
    text: `${JSON.stringify(items, null, 2)}\n`,
    summary: {
      cameras: items.length,
      tenantIds: unique(items.map((item) => item.tenantId)).length,
      agentIds: unique(items.map((item) => item.agentId)).length,
    },
  };
}

export function renderLiveTranscoderManifest(
  { cameras = [] }: RuntimeConfigTopologySnapshot,
  options: RuntimeConfigRenderOptions = {},
): RenderResult<{
  cameras: number;
  tenantIds: number;
  agentIds: number;
}> & { items: LiveTranscoderManifestItem[] } {
  const sourcePathTemplate = normalizeTenantCameraPathTemplate(
    options.sourcePathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
    '/hd_source',
  );
  const targetPathTemplate = normalizeTenantCameraPathTemplate(
    options.targetPathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc',
    '/hd_hevc',
  );
  const sdH264Enabled = options.sdH264Enabled !== false;
  const sdH264SourcePathTemplate = normalizeTenantCameraPathTemplate(
    options.sdH264SourcePathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd',
    '/sd',
  );
  const sdH264TargetPathTemplate = normalizeTenantCameraPathTemplate(
    options.sdH264TargetPathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd_h264',
    '/sd_h264',
  );

  const baseItems = cameras
    .filter(
      (camera) =>
        camera && clean(camera.tenantId) && clean(camera.agentId) && clean(camera.cameraId),
    )
    .filter((camera) => camera.permitted !== false)
    .flatMap((camera) => {
      const tenantId = clean(camera.tenantId);
      const agentId = clean(camera.agentId);
      const cameraId = clean(camera.cameraId);
      const entries: LiveTranscoderManifestItem[] = [
        {
          tenantId,
          agentId,
          cameraId,
          sourcePath: cameraPathFromTemplate(sourcePathTemplate, tenantId, agentId, cameraId),
          targetPath: cameraPathFromTemplate(targetPathTemplate, tenantId, agentId, cameraId),
        },
      ];
      if (sdH264Enabled && camera.streamPolicy?.sdEnabled !== false) {
        entries.push({
          tenantId,
          agentId,
          cameraId,
          sourcePath: cameraPathFromTemplate(sdH264SourcePathTemplate, tenantId, agentId, cameraId),
          targetPath: cameraPathFromTemplate(sdH264TargetPathTemplate, tenantId, agentId, cameraId),
        });
      }
      return entries;
    });

  const items = uniqueTranscoderEntries(baseItems).sort((left, right) => {
    const leftKey = `${left.tenantId}:${left.agentId}:${left.cameraId}:${left.sourcePath}:${left.targetPath}`;
    const rightKey = `${right.tenantId}:${right.agentId}:${right.cameraId}:${right.sourcePath}:${right.targetPath}`;
    return leftKey.localeCompare(rightKey);
  });

  return {
    items,
    text: `${JSON.stringify(items, null, 2)}\n`,
    summary: {
      cameras: items.length,
      tenantIds: unique(items.map((item) => item.tenantId)).length,
      agentIds: unique(items.map((item) => item.agentId)).length,
    },
  };
}

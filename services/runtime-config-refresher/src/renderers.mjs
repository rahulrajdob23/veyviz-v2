const DEFAULT_INTERNAL_USERS = ['veyviz-bridge', 'veyviz-signaling', 'veyviz-processor'];

export function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function unique(values) {
  return [...new Set((values ?? []).filter(Boolean))];
}

function uniqueRules(rules) {
  const deduped = new Map();
  for (const rule of rules ?? []) {
    if (!rule?.access || !rule?.topic) continue;
    deduped.set(`${rule.access}:${rule.topic}`, rule);
  }
  return [...deduped.values()];
}

function policyRulesForInternalUser(
  username,
  context = { agentTopics: [], cameraTopics: [] },
  options = {},
) {
  if (!username) return [];

  const internalAclMode = clean(options.internalAclMode ?? 'least-privilege').toLowerCase();
  const bridgeUser = clean(options.bridgeUser ?? 'veyviz-bridge');
  const signalingUser = clean(options.signalingUser ?? 'veyviz-signaling');
  const processorUser = clean(options.processorUser ?? 'veyviz-processor');
  const scopedAgentTopics = unique(context.agentTopics);
  const scopedCameraTopics = unique(context.cameraTopics);

  if (internalAclMode === 'legacy-wildcard') {
    if (username === bridgeUser) {
      return [
        { access: 'read', topic: 'tenants/+/agents/+/heartbeats' },
        { access: 'read', topic: 'tenants/+/agents/+/cameras/+/state' },
        { access: 'read', topic: 'tenants/+/agents/+/cameras/+/proc/state' },
        { access: 'read', topic: 'tenants/+/agents/+/cameras/+/sd/frame' },
      ];
    }
    if (username === signalingUser) {
      return [
        { access: 'read', topic: 'signaling/offer/results' },
        { access: 'read', topic: 'tenants/+/agents/+/webrtc/answer' },
        { access: 'read', topic: 'tenants/+/agents/+/webrtc/ice/from-agent' },
      ];
    }
    return [];
  }

  if (username === bridgeUser) {
    const rules = [
      { access: 'read', topic: 'tenants/+/agents/+/heartbeats' },
      { access: 'read', topic: 'tenants/+/agents/+/cameras/+/state' },
      { access: 'read', topic: 'tenants/+/agents/+/cameras/+/proc/state' },
      { access: 'read', topic: 'tenants/+/agents/+/cameras/+/sd/frame' },
    ];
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
      rules.push({ access: 'write', topic: `${topic}/sd/fallback-demand` });
    }
    return rules;
  }

  if (username === signalingUser) {
    if (!scopedAgentTopics.length) {
      return [{ access: 'read', topic: 'signaling/offer/results' }];
    }
    const rules = [
      { access: 'read', topic: 'signaling/offer/results' },
      { access: 'read', topic: 'tenants/+/agents/+/webrtc/answer' },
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
    // Live HD leases are published by Signaling, not by the MQTT bridge.
    // Keep this grant concrete per camera; the connector subscribes to this topic.
    for (const topic of scopedCameraTopics) {
      rules.push({ access: 'write', topic: `${topic}/control` });
    }
    return rules;
  }

  if (username === processorUser) {
    if (!scopedCameraTopics.length) {
      return [];
    }
    const rules = [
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
  { devices = [], agentBindings = [], cameraBindings = [], cameras = [] },
  options = {},
) {
  const internalUsers = unique(
    (options.internalUsers ?? DEFAULT_INTERNAL_USERS).map((entry) => clean(entry)),
  );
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
  const cameraAgentMap = new Map();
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
      const cameraTopicIds = unique([clean(camera.cameraId), clean(camera.id)]);
      return cameraTopicIds
        .filter(Boolean)
        .map((cameraId) => `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}`);
    }),
  );

  const lines = [
    '# generated by services/runtime-config-refresher/src/renderers.mjs',
    '# do not edit manually; generated from topology state',
  ];
  const summary = [];

  for (const device of devices) {
    const tenantId = clean(device.tenantId);
    const deviceId = clean(device.deviceId);
    const mqttIdentityEnabled =
      typeof device.mqttIdentityEnabled === 'boolean' ? device.mqttIdentityEnabled : true;
    const mqttPrincipal = deviceId;
    if (!tenantId || !deviceId || !mqttPrincipal || !mqttIdentityEnabled) continue;

    const deviceAgents = unique(
      agentBindings
        .filter((row) => clean(row.tenantId) === tenantId && clean(row.deviceId) === deviceId)
        .map((row) => clean(row.agentId)),
    );

    const perCameraRules = [];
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
        { access: 'write', topic: `${topicBase}/state` },
        { access: 'write', topic: `${topicBase}/sd/frame` },
        { access: 'write', topic: `${topicBase}/control/ack` },
        { access: 'read', topic: `${topicBase}/control` },
        { access: 'read', topic: `${topicBase}/policy` },
      );
    }

    const perAgentRules = deviceAgents.flatMap((agentId) => {
      const agentTopic = `tenants/${tenantId}/agents/${agentId}`;
      return [
        { access: 'write', topic: `${agentTopic}/heartbeats` },
        { access: 'write', topic: `${agentTopic}/cameras/+/state` },
        { access: 'write', topic: `${agentTopic}/cameras/+/sd/frame` },
        { access: 'write', topic: `${agentTopic}/cameras/+/control/ack` },
        { access: 'read', topic: `${agentTopic}/cameras/+/control` },
        { access: 'read', topic: `${agentTopic}/cameras/+/policy` },
      ];
    });

    const rules = uniqueRules([...perAgentRules, ...perCameraRules]);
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

export function renderProcessorCameraManifest({ cameras = [] }, options = {}) {
  const sdPathTemplate =
    options.sdPathTemplate ?? 'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd';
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
      const sdPath = clean(camera.sdPath)
        ? clean(camera.sdPath)
        : sdPathTemplate
            .replaceAll('{tenantId}', tenantId)
            .replaceAll('{agentId}', agentId)
            .replaceAll('{cameraId}', cameraId);
      return {
        tenantId,
        agentId,
        cameraId,
        sdPath: sdPath.replace(/^\/+/, ''),
      };
    })
    .sort((left, right) => {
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

export function renderLiveTranscoderManifest({ cameras = [] }, options = {}) {
  const sourcePathTemplate = normalizeLiveTranscoderPathTemplate(
    options.sourcePathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
    '/hd_source',
  );
  const targetPathTemplate = normalizeLiveTranscoderPathTemplate(
    options.targetPathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc',
    '/hd_hevc',
  );
  const sdH264Enabled = options.sdH264Enabled !== false;
  const sdH264SourcePathTemplate = normalizeLiveTranscoderPathTemplate(
    options.sdH264SourcePathTemplate,
    'tenants/{tenantId}/agents/{agentId}/{cameraId}/sd',
    '/sd',
  );
  const sdH264TargetPathTemplate = normalizeLiveTranscoderPathTemplate(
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
      const entries = [
        {
          tenantId,
          agentId,
          cameraId,
          sourcePath: sourcePathTemplate
            .replaceAll('{tenantId}', tenantId)
            .replaceAll('{agentId}', agentId)
            .replaceAll('{cameraId}', cameraId)
            .replace(/^\/+/, ''),
          targetPath: targetPathTemplate
            .replaceAll('{tenantId}', tenantId)
            .replaceAll('{agentId}', agentId)
            .replaceAll('{cameraId}', cameraId)
            .replace(/^\/+/, ''),
        },
      ];
      if (sdH264Enabled && camera.streamPolicy?.sdEnabled !== false) {
        entries.push({
          tenantId,
          agentId,
          cameraId,
          sourcePath: sdH264SourcePathTemplate
            .replaceAll('{tenantId}', tenantId)
            .replaceAll('{agentId}', agentId)
            .replaceAll('{cameraId}', cameraId)
            .replace(/^\/+/, ''),
          targetPath: sdH264TargetPathTemplate
            .replaceAll('{tenantId}', tenantId)
            .replaceAll('{agentId}', agentId)
            .replaceAll('{cameraId}', cameraId)
            .replace(/^\/+/, ''),
        });
      }
      return entries;
    });

  const items = uniqueTranscoderEntries(baseItems).sort((left, right) => {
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

function uniqueTranscoderEntries(items) {
  const deduped = new Map();
  for (const item of items) {
    deduped.set(`${item.tenantId}:${item.sourcePath}:${item.targetPath}`, item);
  }
  return [...deduped.values()];
}

function normalizeLiveTranscoderPathTemplate(value, fallback, requiredSuffix) {
  const candidate = (clean(value) || fallback).replace(/^\/+/, '').replace(/\/+$/, '');
  return candidate.endsWith(requiredSuffix) ? candidate : fallback;
}

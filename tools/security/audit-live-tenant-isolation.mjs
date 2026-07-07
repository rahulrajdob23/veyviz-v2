#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const DEFAULT_EVIDENCE_PATH = path.join(
  repoRoot,
  'artifacts/tenant-isolation-audit-20260624-071102/EVIDENCE.json',
);

const COLLECTIONS = [
  'agents',
  'cameras',
  'devices',
  'device_agent_bindings',
  'device_camera_bindings',
  'live_states',
];

const ALLOWED_GLOBAL_COLLECTIONS = new Set([
  'veyviz_legal.legal_documents',
  'veyviz_prod_topology.iam_permissions',
  'veyviz_prod_topology.sync_counters',
]);

const ALLOWED_GLOBAL_POLICY_AUDIT_ACTIONS = new Set([
  'iam.permission.upsert',
  'iam.permission.delete',
]);

function key(...parts) {
  return parts.map((part) => String(part ?? '').trim()).join('::');
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function normalizeTenantList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((tenant) => nonEmpty(tenant)).filter(Boolean);
}

function uniqueValues(values) {
  return [...new Set(values)];
}

function loadEvidence(evidencePath) {
  return JSON.parse(readFileSync(evidencePath, 'utf8'));
}

export function loadExpectedTenants({ evidencePath = DEFAULT_EVIDENCE_PATH } = {}) {
  const evidence = loadEvidence(evidencePath);
  const tenants = normalizeTenantList(evidence?.environment?.expectedTenants);
  if (
    tenants.length < 1 ||
    !Array.isArray(evidence?.environment?.expectedTenants) ||
    tenants.length !== evidence.environment.expectedTenants.length ||
    uniqueValues(tenants).length !== tenants.length
  ) {
    throw new Error(
      'EVIDENCE.json environment.expectedTenants must list unique non-empty tenant ids',
    );
  }
  return tenants;
}

export function loadOperationalTenants({ evidencePath = DEFAULT_EVIDENCE_PATH } = {}) {
  const evidence = loadEvidence(evidencePath);
  const expectedTenants = loadExpectedTenants({ evidencePath });
  const operationalTenants = normalizeTenantList(evidence?.environment?.operationalTenants);
  if (
    operationalTenants.length < 1 ||
    !Array.isArray(evidence?.environment?.operationalTenants) ||
    operationalTenants.length !== evidence.environment.operationalTenants.length ||
    uniqueValues(operationalTenants).length !== operationalTenants.length
  ) {
    throw new Error(
      'EVIDENCE.json environment.operationalTenants must list unique non-empty tenant ids',
    );
  }
  const unknown = operationalTenants.filter((tenantId) => !expectedTenants.includes(tenantId));
  if (unknown.length > 0) {
    throw new Error(
      `EVIDENCE.json environment.operationalTenants must be a subset of expectedTenants (${unknown.join(
        ', ',
      )})`,
    );
  }
  return operationalTenants;
}

function indexBy(items, buildKey) {
  const map = new Map();
  for (const item of items) {
    map.set(buildKey(item), item);
  }
  return map;
}

function deviceIdentity(device) {
  return nonEmpty(device.id) || nonEmpty(device.deviceId);
}

export function collectMongoSnapshot() {
  const namespace =
    process.env.VEYZIZ_K8S_NAMESPACE || process.env.VEYVIZ_K8S_NAMESPACE || 'vevyiz-tenants';
  const mongoPod = process.env.VEYVIZ_MONGO_POD || 'mongodb-0';
  const dbName = process.env.VEYVIZ_TOPOLOGY_DB || 'veyviz_prod_topology';
  const tenantsLiteral = JSON.stringify(loadExpectedTenants());
  const collectionsLiteral = JSON.stringify(COLLECTIONS);
  const mongoScript = `
const tenants = ${tenantsLiteral};
const collections = ${collectionsLiteral};
const dbt = db.getSiblingDB(${JSON.stringify(dbName)});
const output = { tenants, collections: {}, heartbeats: [], collectionSummaries: [] };
for (const collectionName of collections) {
  output.collections[collectionName] = dbt.getCollection(collectionName)
    .find({ tenantId: { $in: tenants } }, { _id: 0 })
    .toArray();
}
for (const tenantId of tenants) {
  const latest = dbt.heartbeats
    .find({ tenantId }, { _id: 0, tenantId: 1, agentId: 1, deviceId: 1, ts: 1, live: 1 })
    .sort({ ts: -1, createdAt: -1 })
    .limit(1)
    .toArray()[0] || null;
  output.heartbeats.push({
    tenantId,
    count: dbt.heartbeats.countDocuments({ tenantId }),
    latest,
  });
}
const tenantlessQuery = {
  $or: [
    { $and: [{ tenantId: { $exists: false } }, { tenant_id: { $exists: false } }] },
    { tenantId: { $exists: true, $in: [null, ''] } },
    { tenant_id: { $exists: true, $in: [null, ''] } },
  ],
};
const tenantDbs = db.adminCommand({ listDatabases: 1 }).databases
  .map((entry) => entry.name)
  .filter((name) => name.startsWith('veyviz_'));
for (const tenantDbName of tenantDbs) {
  const tenantDb = db.getSiblingDB(tenantDbName);
  for (const collectionName of tenantDb.getCollectionNames().filter((name) => !name.startsWith('system.'))) {
    const collection = tenantDb.getCollection(collectionName);
    const total = collection.countDocuments({});
    if (!total) continue;
    const hasTenantIdRows = collection.countDocuments({ tenantId: { $exists: true } });
    const hasTenantSnakeRows = collection.countDocuments({ tenant_id: { $exists: true } });
    const hasTenantField = hasTenantIdRows > 0 || hasTenantSnakeRows > 0;
    const unknownTenants = [];
    if (hasTenantField) {
      const tenantValues = Array.from(new Set([
        ...collection.distinct('tenantId'),
        ...collection.distinct('tenant_id'),
      ].filter((value) => typeof value === 'string' && value.trim())));
      for (const tenantId of tenantValues) {
        if (tenants.includes(tenantId)) continue;
        const actionRows = collection.aggregate([
          { $match: { $or: [{ tenantId }, { tenant_id: tenantId }] } },
          { $group: { _id: '$action', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]).toArray();
        unknownTenants.push({
          tenantId,
          count: collection.countDocuments({ $or: [{ tenantId }, { tenant_id: tenantId }] }),
          actions: actionRows.map((row) => row._id).filter((value) => typeof value === 'string'),
        });
      }
    }
    output.collectionSummaries.push({
      db: tenantDbName,
      collection: collectionName,
      total,
      hasTenantField,
      tenantless: hasTenantField ? collection.countDocuments(tenantlessQuery) : null,
      unknownTenants,
    });
  }
}
print(JSON.stringify(output));
`;

  const raw = execFileSync(
    'kubectl',
    ['-n', namespace, 'exec', mongoPod, '--', 'mongosh', '--quiet', '--eval', mongoScript],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 * 16 },
  );
  const jsonLine = raw
    .trim()
    .split(/\r?\n/)
    .findLast((line) => line.trim().startsWith('{'));
  if (!jsonLine) {
    throw new Error('Mongo audit did not return a JSON snapshot');
  }
  const snapshot = JSON.parse(jsonLine);
  snapshot.runtimeConfigMaps = collectRuntimeConfigSnapshot(namespace);
  return snapshot;
}

function collectRuntimeConfigSnapshot(namespace) {
  const readConfigMapKey = (name, key) => {
    try {
      return execFileSync(
        'kubectl',
        ['-n', namespace, 'get', 'configmap', name, '-o', `jsonpath={.data.${key}}`],
        { encoding: 'utf8', maxBuffer: 1024 * 1024 * 8 },
      );
    } catch (error) {
      return '';
    }
  };
  return {
    mqttAcl: readConfigMapKey('runtime-config-mqtt-acl', 'vmq\\.acl'),
  };
}

export function auditSnapshot(snapshot, options = {}) {
  const failures = [];
  const warnings = [];
  const tenants = snapshot.tenants ?? loadExpectedTenants({ evidencePath: options.evidencePath });
  const operationalTenants = options.requireOperational
    ? (options.operationalTenants ?? loadOperationalTenants({ evidencePath: options.evidencePath }))
    : [];
  const operationalTenantSet = new Set(operationalTenants);
  const collections = snapshot.collections ?? {};
  const agents = collections.agents ?? [];
  const cameras = collections.cameras ?? [];
  const devices = collections.devices ?? [];
  const deviceAgentBindings = collections.device_agent_bindings ?? [];
  const deviceCameraBindings = collections.device_camera_bindings ?? [];
  const liveStates = collections.live_states ?? [];
  const heartbeats = snapshot.heartbeats ?? [];
  const collectionSummaries = snapshot.collectionSummaries ?? [];
  const runtimeConfigMaps = snapshot.runtimeConfigMaps ?? {};

  const agentByTenantId = indexBy(agents, (agent) => key(agent.tenantId, agent.id));
  const deviceByTenantId = indexBy(devices, (device) =>
    key(device.tenantId, deviceIdentity(device)),
  );
  const cameraByTenantId = indexBy(cameras, (camera) => key(camera.tenantId, camera.id));
  const cameraByNaturalKey = indexBy(cameras, (camera) =>
    key(camera.tenantId, camera.agentId, camera.cameraId),
  );

  for (const tenantId of tenants) {
    const tenantCounts = {
      agents: agents.filter((item) => item.tenantId === tenantId).length,
      cameras: cameras.filter((item) => item.tenantId === tenantId).length,
      devices: devices.filter((item) => item.tenantId === tenantId).length,
      deviceAgentBindings: deviceAgentBindings.filter((item) => item.tenantId === tenantId).length,
      deviceCameraBindings: deviceCameraBindings.filter((item) => item.tenantId === tenantId)
        .length,
      liveStates: liveStates.filter((item) => item.tenantId === tenantId).length,
      heartbeats: heartbeats.find((item) => item.tenantId === tenantId)?.count ?? 0,
    };
    if (
      options.requireOperational &&
      operationalTenantSet.has(tenantId) &&
      (tenantCounts.agents === 0 || tenantCounts.cameras === 0 || tenantCounts.devices === 0)
    ) {
      failures.push(
        `${tenantId}: tenant has no complete operational topology for connector/live smoke (${JSON.stringify(
          tenantCounts,
        )})`,
      );
    } else if (
      tenantCounts.agents === 0 &&
      tenantCounts.cameras === 0 &&
      tenantCounts.devices === 0 &&
      tenantCounts.heartbeats === 0
    ) {
      warnings.push(`${tenantId}: tenant exists but has no operational device/camera topology yet`);
    }
  }

  for (const summary of collectionSummaries) {
    const dbName = nonEmpty(summary.db);
    const collectionName = nonEmpty(summary.collection);
    if (!dbName || !collectionName) {
      failures.push(`collection summary is missing db/collection (${JSON.stringify(summary)})`);
      continue;
    }
    const collectionKey = `${dbName}.${collectionName}`;
    if (!summary.hasTenantField) {
      if (!ALLOWED_GLOBAL_COLLECTIONS.has(collectionKey)) {
        warnings.push(`${collectionKey} has rows but no tenant field; review global data scope`);
      }
      continue;
    }

    const tenantless = Number(summary.tenantless ?? 0);
    if (tenantless > 0) {
      failures.push(`${collectionKey} has tenantless rows (${tenantless})`);
    }

    for (const unknown of summary.unknownTenants ?? []) {
      const tenantId = nonEmpty(unknown.tenantId);
      if (!tenantId) continue;
      const actions = Array.isArray(unknown.actions)
        ? unknown.actions.map((action) => nonEmpty(action)).filter(Boolean)
        : [];
      if (
        collectionKey === 'veyviz_prod_topology.policy_audit' &&
        tenantId === 'global' &&
        actions.length > 0 &&
        actions.every((action) => ALLOWED_GLOBAL_POLICY_AUDIT_ACTIONS.has(action))
      ) {
        continue;
      }
      if (collectionKey === 'veyviz_prod_topology.policy_audit' && tenantId === 'global') {
        for (const action of actions.length ? actions : ['<missing action>']) {
          failures.push(`${collectionKey}: unexpected global action ${action}`);
        }
        continue;
      }
      failures.push(
        `${collectionKey}: unexpected tenant "${tenantId}" (${Number(unknown.count ?? 0)} rows)`,
      );
    }
  }

  const agentIdsAcrossTenants = new Map();
  for (const agent of agents) {
    const tenantId = nonEmpty(agent.tenantId);
    const id = nonEmpty(agent.id);
    if (!tenantId || !id) {
      failures.push(`agents: tenantId and id are required (${JSON.stringify(agent)})`);
      continue;
    }
    const owners = agentIdsAcrossTenants.get(id) ?? new Set();
    owners.add(tenantId);
    agentIdsAcrossTenants.set(id, owners);
  }
  for (const [agentId, owners] of agentIdsAcrossTenants.entries()) {
    if (owners.size > 1) {
      failures.push(
        `agent id "${agentId}" appears in multiple tenants (${Array.from(owners).join(', ')})`,
      );
    }
  }

  for (const device of devices) {
    const tenantId = nonEmpty(device.tenantId);
    const deviceId = deviceIdentity(device);
    if (!tenantId || !deviceId) {
      failures.push(`devices: tenantId and deviceId are required (${JSON.stringify(device)})`);
    }
  }

  for (const camera of cameras) {
    const tenantId = nonEmpty(camera.tenantId);
    const id = nonEmpty(camera.id);
    const agentId = nonEmpty(camera.agentId);
    const cameraId = nonEmpty(camera.cameraId);
    if (!tenantId || !id || !agentId || !cameraId) {
      failures.push(
        `cameras: tenantId, id, agentId, and cameraId are required (${JSON.stringify(camera)})`,
      );
      continue;
    }
    if (!agentByTenantId.has(key(tenantId, agentId))) {
      failures.push(`${tenantId}/${id}: camera references missing same-tenant agent "${agentId}"`);
    }
  }

  for (const binding of deviceAgentBindings) {
    const tenantId = nonEmpty(binding.tenantId);
    const deviceId = nonEmpty(binding.deviceId);
    const agentId = nonEmpty(binding.agentId);
    if (!tenantId || !deviceId || !agentId) {
      failures.push(
        `device_agent_bindings: tenantId, deviceId, and agentId are required (${JSON.stringify(binding)})`,
      );
      continue;
    }
    if (!deviceByTenantId.has(key(tenantId, deviceId))) {
      failures.push(
        `${tenantId}/${deviceId}: device-agent binding references missing same-tenant device`,
      );
    }
    if (!agentByTenantId.has(key(tenantId, agentId))) {
      failures.push(
        `${tenantId}/${deviceId}: device-agent binding references missing same-tenant agent "${agentId}"`,
      );
    }
  }

  for (const binding of deviceCameraBindings) {
    const tenantId = nonEmpty(binding.tenantId);
    const deviceId = nonEmpty(binding.deviceId);
    const agentId = nonEmpty(binding.agentId);
    const cameraId = nonEmpty(binding.cameraId);
    if (!tenantId || !deviceId || !agentId || !cameraId) {
      failures.push(
        `device_camera_bindings: tenantId, deviceId, agentId, and cameraId are required (${JSON.stringify(binding)})`,
      );
      continue;
    }
    if (!deviceByTenantId.has(key(tenantId, deviceId))) {
      failures.push(
        `${tenantId}/${deviceId}/${cameraId}: camera binding references missing same-tenant device`,
      );
    }
    if (!agentByTenantId.has(key(tenantId, agentId))) {
      failures.push(
        `${tenantId}/${deviceId}/${cameraId}: camera binding references missing same-tenant agent "${agentId}"`,
      );
    }
    if (!cameraByNaturalKey.has(key(tenantId, agentId, cameraId))) {
      failures.push(
        `${tenantId}/${deviceId}/${cameraId}: camera binding references missing same-tenant camera`,
      );
    }
  }

  for (const state of liveStates) {
    const tenantId = nonEmpty(state.tenantId);
    const cameraId = nonEmpty(state.cameraId);
    const deviceId = nonEmpty(state.deviceId);
    if (!tenantId || !cameraId) {
      failures.push(`live_states: tenantId and cameraId are required (${JSON.stringify(state)})`);
      continue;
    }
    if (!cameraByTenantId.has(key(tenantId, cameraId))) {
      failures.push(`${tenantId}/${cameraId}: live state references missing same-tenant camera id`);
    }
    if (deviceId && !deviceByTenantId.has(key(tenantId, deviceId))) {
      failures.push(
        `${tenantId}/${cameraId}: live state references missing same-tenant device "${deviceId}"`,
      );
    }
  }

  for (const heartbeat of heartbeats) {
    const tenantId = nonEmpty(heartbeat.tenantId);
    const latest = heartbeat.latest;
    if (!tenantId || !latest) continue;
    const deviceId = nonEmpty(latest.deviceId);
    const agentId = nonEmpty(latest.agentId);
    if (deviceId && !deviceByTenantId.has(key(tenantId, deviceId))) {
      failures.push(
        `${tenantId}: latest heartbeat references missing same-tenant device "${deviceId}"`,
      );
    }
    if (agentId && !agentByTenantId.has(key(tenantId, agentId))) {
      failures.push(
        `${tenantId}: latest heartbeat references missing same-tenant agent "${agentId}"`,
      );
    }
  }

  const mqttAcl = typeof runtimeConfigMaps.mqttAcl === 'string' ? runtimeConfigMaps.mqttAcl : '';
  if (mqttAcl) {
    const tenantlessAclLines = mqttAcl
      .split(/\r?\n/)
      .map((line, index) => ({ line: line.trim(), lineNumber: index + 1 }))
      .filter(({ line }) => /^topic\s+(?:read|write)\s+agents(?:\/|#|$)/.test(line));
    for (const { line, lineNumber } of tenantlessAclLines) {
      failures.push(
        `runtime-config-mqtt-acl line ${lineNumber} uses tenantless machine topic "${line}"`,
      );
    }
  }

  return { failures, warnings };
}

function printResult(result) {
  if (result.warnings.length) {
    console.warn('Tenant isolation live audit warnings:');
    for (const warning of result.warnings) {
      console.warn(`- ${warning}`);
    }
  }
  if (result.failures.length) {
    console.error('Tenant isolation live audit failed:');
    for (const failure of result.failures) {
      console.error(`- ${failure}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log('Tenant isolation live audit passed.');
}

function selfTest() {
  const expectedTenants = loadExpectedTenants();
  const operationalTenants = loadOperationalTenants();
  const passingSnapshot = {
    tenants: expectedTenants,
    collectionSummaries: [
      {
        db: 'veyviz_prod_topology',
        collection: 'policy_audit',
        total: 2,
        hasTenantField: true,
        tenantless: 0,
        unknownTenants: [
          {
            tenantId: 'global',
            count: 2,
            actions: ['iam.permission.upsert'],
          },
        ],
      },
      {
        db: 'veyviz_prod_topology',
        collection: 'iam_permissions',
        total: 171,
        hasTenantField: false,
        tenantless: null,
        unknownTenants: [],
      },
    ],
    collections: {
      agents: [
        { tenantId: 'kgf-studio', id: 'full-screen-cinemas-ground' },
        { tenantId: 'pukalakkatt-builders', id: 'pukalakkatt-builders-edappally' },
      ],
      cameras: [
        {
          tenantId: 'kgf-studio',
          id: 'full-screen-cinemas-ground-cam-01',
          agentId: 'full-screen-cinemas-ground',
          cameraId: 'cam-01',
        },
        {
          tenantId: 'pukalakkatt-builders',
          id: 'pukalakkatt-builders-edappally-cam-01',
          agentId: 'pukalakkatt-builders-edappally',
          cameraId: 'cam-01',
        },
      ],
      devices: [
        { tenantId: 'kgf-studio', id: 'rpi-studio' },
        { tenantId: 'pukalakkatt-builders', id: 'test' },
      ],
      device_agent_bindings: [
        { tenantId: 'kgf-studio', deviceId: 'rpi-studio', agentId: 'full-screen-cinemas-ground' },
        {
          tenantId: 'pukalakkatt-builders',
          deviceId: 'test',
          agentId: 'pukalakkatt-builders-edappally',
        },
      ],
      device_camera_bindings: [
        {
          tenantId: 'kgf-studio',
          deviceId: 'rpi-studio',
          agentId: 'full-screen-cinemas-ground',
          cameraId: 'cam-01',
        },
        {
          tenantId: 'pukalakkatt-builders',
          deviceId: 'test',
          agentId: 'pukalakkatt-builders-edappally',
          cameraId: 'cam-01',
        },
      ],
      live_states: [
        {
          tenantId: 'kgf-studio',
          deviceId: 'rpi-studio',
          cameraId: 'full-screen-cinemas-ground-cam-01',
        },
        {
          tenantId: 'pukalakkatt-builders',
          deviceId: 'test',
          cameraId: 'pukalakkatt-builders-edappally-cam-01',
        },
      ],
    },
    heartbeats: [
      {
        tenantId: 'kgf-studio',
        count: 1,
        latest: {
          tenantId: 'kgf-studio',
          deviceId: 'rpi-studio',
          agentId: 'full-screen-cinemas-ground',
        },
      },
      {
        tenantId: 'pukalakkatt-builders',
        count: 1,
        latest: {
          tenantId: 'pukalakkatt-builders',
          deviceId: 'test',
          agentId: 'pukalakkatt-builders-edappally',
        },
      },
    ],
  };
  const passing = auditSnapshot(passingSnapshot, { requireOperational: true, operationalTenants });
  assert.deepEqual(passing.failures, []);
  assert.equal(passing.warnings.length, Math.max(expectedTenants.length - 2, 0));

  const missingOperationalSnapshot = structuredClone(passingSnapshot);
  missingOperationalSnapshot.collections.devices =
    missingOperationalSnapshot.collections.devices.filter(
      (device) => device.tenantId !== 'pukalakkatt-builders',
    );
  const missingOperational = auditSnapshot(missingOperationalSnapshot, {
    requireOperational: true,
    operationalTenants,
  });
  assert.ok(
    missingOperational.failures.some((failure) =>
      failure.includes('pukalakkatt-builders: tenant has no complete operational topology'),
    ),
  );

  const failingSnapshot = structuredClone(passingSnapshot);
  failingSnapshot.collections.live_states.push({
    tenantId: 'pukalakkatt-builders',
    deviceId: 'test',
    cameraId: 'full-screen-cinemas-ground-cam-01',
  });
  const failing = auditSnapshot(failingSnapshot);
  assert.ok(
    failing.failures.some((failure) =>
      failure.includes('pukalakkatt-builders/full-screen-cinemas-ground-cam-01'),
    ),
  );

  const tenantlessSnapshot = structuredClone(passingSnapshot);
  tenantlessSnapshot.collectionSummaries.push({
    db: 'veyviz_prod_topology',
    collection: 'heartbeats',
    total: 1,
    hasTenantField: true,
    tenantless: 1,
    unknownTenants: [],
  });
  const tenantless = auditSnapshot(tenantlessSnapshot);
  assert.ok(
    tenantless.failures.some((failure) =>
      failure.includes('veyviz_prod_topology.heartbeats has tenantless rows'),
    ),
  );

  const unknownTenantSnapshot = structuredClone(passingSnapshot);
  unknownTenantSnapshot.collectionSummaries.push({
    db: 'veyviz_prod_topology',
    collection: 'policy_audit',
    total: 1,
    hasTenantField: true,
    tenantless: 0,
    unknownTenants: [
      {
        tenantId: 'global',
        count: 1,
        actions: ['auth.login.success'],
      },
    ],
  });
  const unknownTenant = auditSnapshot(unknownTenantSnapshot);
  assert.ok(
    unknownTenant.failures.some((failure) =>
      failure.includes('unexpected global action auth.login.success'),
    ),
  );

  const tenantlessMqttAclSnapshot = structuredClone(passingSnapshot);
  tenantlessMqttAclSnapshot.runtimeConfigMaps = {
    mqttAcl: [
      'user device-a',
      'topic write agents/full-screen-cinemas-ground/heartbeats',
      'topic read tenants/kgf-studio/agents/full-screen-cinemas-ground/cameras/+/control',
    ].join('\n'),
  };
  const tenantlessMqttAcl = auditSnapshot(tenantlessMqttAclSnapshot);
  assert.ok(
    tenantlessMqttAcl.failures.some((failure) =>
      failure.includes('runtime-config-mqtt-acl line 2 uses tenantless machine topic'),
    ),
  );
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    console.log('Tenant isolation live audit self-test passed.');
    return;
  }

  const requireOperational = process.argv.includes('--require-operational');
  printResult(
    auditSnapshot(collectMongoSnapshot(), {
      requireOperational,
      operationalTenants: requireOperational ? loadOperationalTenants() : undefined,
    }),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}

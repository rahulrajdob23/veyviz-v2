#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? '0';

function parseArgs(argv) {
  const parsed = {
    envFile: process.env.E2E_ENV_FILE || '.env.local.vm',
  };
  for (const arg of argv) {
    if (arg.startsWith('--env-file=')) {
      parsed.envFile = arg.split('=')[1] || parsed.envFile;
    }
  }
  return parsed;
}

function parseEnvFile(filePath) {
  if (!filePath || !existsSync(filePath)) return new Map();
  const text = readFileSync(filePath, 'utf8');
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    map.set(key, value);
  }
  return map;
}

const args = parseArgs(process.argv.slice(2));
const envFileMap = parseEnvFile(args.envFile);

function configValue(key) {
  const fromProcess = (process.env[key] || '').trim();
  if (fromProcess) return fromProcess;
  return (envFileMap.get(key) || '').trim();
}

const config = {
  hubBase: configValue('E2E_HUB_BASE') || 'https://hub.localtest.me',
  gatewayBase:
    configValue('E2E_GATEWAY_BASE') ||
    `${(configValue('E2E_HUB_BASE') || 'https://hub.localtest.me').replace(/\/$/, '')}/connector-api`,
  iamPermissionCatalogMutationsEnabled:
    (configValue('IAM_PERMISSION_CATALOG_MUTATIONS_ENABLED') || 'false').toLowerCase() ===
    'true',
  tenant: configValue('E2E_TENANT') || 'demo',
  realm: configValue('E2E_REALM') || 'demo',
  clientId:
    configValue('E2E_CLIENT_ID') ||
    configValue('KEYCLOAK_CLIENT_ID_WEB') ||
    configValue('NEXT_PUBLIC_KEYCLOAK_CLIENT_ID') ||
    'hub-web',
  clientSecret:
    configValue('E2E_CLIENT_SECRET') ||
    configValue('KEYCLOAK_CLIENT_SECRET_E2E') ||
    configValue('KEYCLOAK_CLIENT_SECRET_WEB') ||
    '',
  adminUser:
    configValue('KEYCLOAK_DEMO_ADMIN_USERNAME') ||
    configValue('E2E_ADMIN_USER') ||
    'admin',
  adminPassword:
    configValue('KEYCLOAK_DEMO_ADMIN_PASSWORD') ||
    configValue('E2E_ADMIN_PASSWORD') ||
    'admin123!',
  viewerUser:
    configValue('KEYCLOAK_DEMO_VIEWER_USERNAME') ||
    configValue('E2E_VIEWER_USER') ||
    'security-officer',
  viewerPassword:
    configValue('KEYCLOAK_DEMO_VIEWER_PASSWORD') ||
    configValue('E2E_VIEWER_PASSWORD') ||
    'viewer123!',
  internalToken:
    configValue('INTERNAL_SERVICE_TOKEN') || 'local-dev-alerts-internal-token-change-me',
};

const results = [];
const cleanupTasks = [];

function registerCleanup(name, run) {
  cleanupTasks.push({ name, run });
}

function addResult(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} - ${detail}`);
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}`;
}

function parseJsonSafely(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function jwtPayload(token) {
  const parts = token.split('.');
  if (parts.length < 2) {
    throw new Error('invalid jwt token format');
  }
  const segment = parts[1];
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4 || 4)) % 4);
  const decoded = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(decoded);
}

async function request(name, url, options = {}) {
  const { method = 'GET', headers = {}, body, expectedStatuses = [200] } = options;
  const init = {
    method,
    headers: { ...headers },
    redirect: 'manual',
  };

  if (body !== undefined) {
    if (typeof body === 'string') {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    }
  }

  const response = await fetch(url, init);
  const text = await response.text();
  const ok = expectedStatuses.includes(response.status);
  addResult(name, ok, `status=${response.status}, expected=${expectedStatuses.join('/')}`);
  if (!ok) {
    const excerpt = text.length > 500 ? `${text.slice(0, 500)}...` : text;
    throw new Error(`${name} failed; status=${response.status}; body=${excerpt}`);
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: parseJsonSafely(text),
  };
}

async function safeCleanup(name, fn) {
  try {
    await fn();
    addResult(`cleanup.${name}`, true, 'done');
  } catch (error) {
    addResult(`cleanup.${name}`, false, error instanceof Error ? error.message : String(error));
  }
}

async function getToken(username, password) {
  const tokenUrl = `${config.hubBase}/keycloak/realms/${config.realm}/protocol/openid-connect/token`;
  const formData = {
    grant_type: 'password',
    client_id: config.clientId,
    username,
    password,
  };
  if (config.clientSecret) {
    formData.client_secret = config.clientSecret;
  }
  const form = new URLSearchParams(formData);
  const response = await request(`token.${username}`, tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    expectedStatuses: [200],
  });
  const token = response.json?.access_token;
  if (!token) {
    throw new Error(`missing access_token for ${username}`);
  }
  return token;
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

function generateDeviceCsrPem(deviceId) {
  const tempRoot = mkdtempSync(path.join(tmpdir(), 'veyviz-e2e-csr-'));
  const keyPath = path.join(tempRoot, 'device.key');
  const csrPath = path.join(tempRoot, 'device.csr');
  try {
    const command = spawnSync(
      'openssl',
      [
        'req',
        '-new',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        csrPath,
        '-subj',
        `/CN=${deviceId}`,
      ],
      { stdio: 'ignore' },
    );
    if (command.status !== 0) {
      throw new Error('openssl CSR generation failed');
    }
    return readFileSync(csrPath, 'utf8').trim();
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

const ADMIN_BOOTSTRAP_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'alerts.alerts.write',
  'alerts.types.configure',
  'analytics.global_kpis.read',
  'camera.registry.delete',
  'camera.registry.write',
  'camera.streams.read',
  'dashboard.snapshots.read',
  'iam.bindings.grant',
  'iam.bindings.read',
  'iam.bindings.revoke',
  'iam.permissions.read',
  'iam.permissions.write',
  'iam.revocations.revoke',
  'iam.roles.delete',
  'iam.roles.read',
  'iam.roles.write',
  'recording.files.read',
  'report.recipients.read',
  'topology.agents.delete',
  'topology.agents.write',
  'topology.device_identity.configure',
  'topology.sites.delete',
  'topology.sites.read',
  'topology.sites.write',
  'topology.zones.delete',
  'topology.zones.write',
];

async function bootstrapAdminPermissions(adminToken, adminSub, runId) {
  for (const key of ADMIN_BOOTSTRAP_PERMISSION_KEYS) {
    const [service, resource, action] = key.split('.');
    await request(`bootstrap.permission.${key}`, `${config.gatewayBase}/api/iam/permissions`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        key,
        service,
        resource,
        action,
        description: `e2e bootstrap ${key}`,
      },
      expectedStatuses: [200, 201],
    });
  }

  const adminRoleId = `qa.admin.bootstrap.${runId}`;
  await request('bootstrap.admin.role.create', `${config.gatewayBase}/api/iam/roles`, {
    method: 'POST',
    headers: authHeader(adminToken),
    body: {
      id: adminRoleId,
      name: `qa.admin.bootstrap.${runId}`,
      permissionIds: ADMIN_BOOTSTRAP_PERMISSION_KEYS,
    },
    expectedStatuses: [200, 201],
  });

  const bindingCreate = await request(
    'bootstrap.admin.binding.create',
    `${config.gatewayBase}/api/iam/bindings`,
    {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        principalType: 'user',
        principalId: adminSub,
        roleId: adminRoleId,
        scope: 'global',
      },
      expectedStatuses: [200, 201],
    },
  );
  const adminBindingId = bindingCreate.json?.id;
  if (!adminBindingId) {
    throw new Error('bootstrap admin binding response missing id');
  }

  registerCleanup('bootstrap.admin.binding.delete', () =>
    request(
      'bootstrap.admin.binding.delete',
      `${config.gatewayBase}/api/iam/bindings/${adminBindingId}`,
      {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      },
    ),
  );
  registerCleanup('bootstrap.admin.role.delete', () =>
    request('bootstrap.admin.role.delete', `${config.gatewayBase}/api/iam/roles/${adminRoleId}`, {
      method: 'DELETE',
      headers: authHeader(adminToken),
      expectedStatuses: [200, 204],
    }),
  );
}

async function main() {
  const runId = Date.now();
  const ids = {
    siteId: `qa-site-${runId}`,
    agentId: `qa-agent-${runId}`,
    zoneId: `qa-zone-${runId}`,
    cameraId: `qa-cam-${runId}`,
    alertId: `qa-alert-${runId}`,
    recordingId: `qa-rec-${runId}`,
    roleId: `qa.viewer.snapshot.${runId}`,
    deviceId: `qa-device-${runId}`,
    alertTypeKey: `qa_alert_${runId}`,
  };

  let adminToken = '';
  let viewerToken = '';

  try {
    await request('baseline.edge.healthz', `${config.hubBase}/api/healthz`, {
      expectedStatuses: [200],
    });
    await request('baseline.gateway.healthz', `${config.gatewayBase}/api/healthz`, {
      expectedStatuses: [200],
    });
    await request('security.edge.api.blocked', `${config.hubBase}/api/alerts`, {
      expectedStatuses: [404],
    });
    await request('security.web-api.redirect', `${config.hubBase}/web-api/iam/roles`, {
      expectedStatuses: [302, 307],
    });
    await request(
      'security.query-token.rejected',
      `${config.hubBase}/web-api/alerts?access_token=blocked`,
      { expectedStatuses: [400] },
    );
    await request(
      'security.browser-direct-api.rejected',
      `${config.gatewayBase}/api/cameras/registry`,
      {
        headers: {
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'cors',
          'user-agent': 'Mozilla/5.0',
        },
        expectedStatuses: [403, 404],
      },
    );

    adminToken = await getToken(config.adminUser, config.adminPassword);
    viewerToken = await getToken(config.viewerUser, config.viewerPassword);
    const adminSub = jwtPayload(adminToken).sub;
    if (!adminSub) throw new Error('admin token missing sub claim');
    addResult('token.admin.sub', true, `sub=${adminSub}`);

    if (config.iamPermissionCatalogMutationsEnabled) {
      await bootstrapAdminPermissions(adminToken, adminSub, runId);
    } else {
      addResult(
        'bootstrap.admin.permissions.skipped',
        true,
        'IAM_PERMISSION_CATALOG_MUTATIONS_ENABLED=false',
      );
    }

    const viewerSub = jwtPayload(viewerToken).sub;
    if (!viewerSub) throw new Error('viewer token missing sub claim');
    addResult('token.viewer.sub', true, `sub=${viewerSub}`);

    await request('seed.site', `${config.gatewayBase}/api/sites`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: { id: ids.siteId, name: 'QA Site' },
      expectedStatuses: [200, 201],
    });
    registerCleanup('delete.site', () =>
      request('delete.site', `${config.gatewayBase}/api/sites/${ids.siteId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );

    await request('seed.agent', `${config.gatewayBase}/api/agents/register`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        id: ids.agentId,
        name: 'QA Agent',
        siteId: ids.siteId,
        lastSeen: Date.now(),
      },
      expectedStatuses: [200, 201],
    });
    registerCleanup('delete.agent', () =>
      request('delete.agent', `${config.gatewayBase}/api/agents/${ids.agentId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );

    await request('seed.zone', `${config.gatewayBase}/api/zones`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        id: ids.zoneId,
        floorId: ids.agentId,
        name: 'QA Zone',
        bounds: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
      },
      expectedStatuses: [200, 201],
    });
    registerCleanup('delete.zone', () =>
      request('delete.zone', `${config.gatewayBase}/api/zones/${ids.zoneId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );

    await request('seed.camera', `${config.gatewayBase}/api/cameras/register`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        id: ids.cameraId,
        agentId: ids.agentId,
        cameraId: ids.cameraId,
        siteId: ids.siteId,
        zoneId: ids.zoneId,
        name: 'QA Camera',
        labels: ['qa'],
        permitted: true,
        rtspUrl: 'rtsp://example.local/stream',
        health: { status: 'healthy' },
      },
      expectedStatuses: [200, 201],
    });
    registerCleanup('delete.camera', () =>
      request('delete.camera', `${config.gatewayBase}/api/cameras/${ids.cameraId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );

    await request('seed.alert', `${config.gatewayBase}/api/alerts`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        id: ids.alertId,
        cameraId: ids.cameraId,
        cameraName: 'QA Camera',
        agentId: ids.agentId,
        siteId: ids.siteId,
        zoneId: ids.zoneId,
        floorId: ids.agentId,
        floorName: 'QA Floor',
        ts: Date.now(),
        type: 'intrusion',
        severity: 'high',
        category: 'operational',
        payload: { score: 0.91 },
      },
      expectedStatuses: [200, 201],
    });

    await request('seed.recording.ingest', `${config.gatewayBase}/api/media/recordings`, {
      method: 'POST',
      headers: {
        ...authHeader(adminToken),
        'x-internal-token': config.internalToken,
      },
      body: {
        recordingId: ids.recordingId,
        camera: { id: ids.cameraId, name: 'QA Camera' },
        floor: { id: ids.agentId, name: 'QA Floor' },
        zone: { id: ids.zoneId, name: 'QA Zone' },
        time: { start: Date.now() - 300000, end: Date.now() },
        media: { bucket: 'demo', objectKey: `recordings/${ids.recordingId}.mp4` },
      },
      expectedStatuses: [200, 201],
    });

    await request('feature.dashboard.snapshot', `${config.gatewayBase}/api/dashboard/snapshot`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request('feature.alerts.list', `${config.gatewayBase}/api/alerts`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request(
      'feature.analytics.global-kpis',
      `${config.gatewayBase}/api/analytics/global-kpis`,
      {
        headers: authHeader(adminToken),
        expectedStatuses: [200],
      },
    );
    await request('feature.live.cameras', `${config.gatewayBase}/api/live/cameras`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request(
      'feature.recordings.list',
      `${config.gatewayBase}/api/recordings?cameraId=${encodeURIComponent(ids.cameraId)}&limit=10`,
      {
        headers: authHeader(adminToken),
        expectedStatuses: [200],
      },
    );
    await request('feature.inventory.sites', `${config.gatewayBase}/api/sites`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request('feature.iam.roles', `${config.gatewayBase}/api/iam/roles`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request('feature.device.list', `${config.gatewayBase}/api/device?limit=10`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });
    await request('feature.reports.recipients', `${config.gatewayBase}/api/reports/recipients`, {
      headers: authHeader(adminToken),
      expectedStatuses: [200],
    });

    if (config.iamPermissionCatalogMutationsEnabled) {
      await request('iam.permission.upsert', `${config.gatewayBase}/api/iam/permissions`, {
        method: 'POST',
        headers: authHeader(adminToken),
        body: {
          key: 'dashboard.snapshots.read',
          service: 'dashboard',
          resource: 'snapshots',
          action: 'read',
          description: 'e2e ensure permission exists',
        },
        expectedStatuses: [200, 201],
      });
    } else {
      addResult(
        'iam.permission.upsert.skipped',
        true,
        'IAM_PERMISSION_CATALOG_MUTATIONS_ENABLED=false',
      );
    }

    await request('iam.role.create', `${config.gatewayBase}/api/iam/roles`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        id: ids.roleId,
        name: 'qa.viewer.snapshot',
        permissionIds: ['dashboard.snapshots.read'],
      },
      expectedStatuses: [200, 201],
    });

    const bindingCreate = await request(
      'iam.binding.create',
      `${config.gatewayBase}/api/iam/bindings`,
      {
        method: 'POST',
        headers: authHeader(adminToken),
        body: {
          principalType: 'user',
          principalId: viewerSub,
          roleId: ids.roleId,
          scope: 'global',
        },
        expectedStatuses: [200, 201],
      },
    );
    const bindingId = bindingCreate.json?.id;
    if (!bindingId) {
      throw new Error('iam binding response missing id');
    }

    await request('iam.viewer.snapshot.allowed', `${config.gatewayBase}/api/dashboard/snapshot`, {
      headers: authHeader(viewerToken),
      expectedStatuses: [200],
    });

    registerCleanup('iam.binding.delete', () =>
      request('iam.binding.delete', `${config.gatewayBase}/api/iam/bindings/${bindingId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );
    registerCleanup('iam.role.delete', () =>
      request('iam.role.delete', `${config.gatewayBase}/api/iam/roles/${ids.roleId}`, {
        method: 'DELETE',
        headers: authHeader(adminToken),
        expectedStatuses: [200, 204],
      }),
    );

    const viewerToken2 = await getToken(config.viewerUser, config.viewerPassword);
    const viewerJti = jwtPayload(viewerToken2).jti;
    if (!viewerJti) {
      throw new Error('viewer token missing jti claim');
    }
    await request('iam.revocation.create', `${config.gatewayBase}/api/iam/revocations`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: { jti: viewerJti, reason: 'runbook e2e revoke' },
      expectedStatuses: [200, 201],
    });
    await request('iam.revocation.enforced', `${config.gatewayBase}/api/alerts`, {
      headers: authHeader(viewerToken2),
      expectedStatuses: [401],
    });

    await request('device.enroll', `${config.gatewayBase}/api/device/enroll`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        deviceId: ids.deviceId,
        status: 'active',
        siteId: ids.siteId,
        cameraId: ids.cameraId,
      },
      expectedStatuses: [200, 201],
    });
    await request('device.csr', `${config.gatewayBase}/api/device/csr`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        deviceId: ids.deviceId,
        csr: generateDeviceCsrPem(ids.deviceId),
      },
      expectedStatuses: [200, 201],
    });
    await request('device.rotate-cert', `${config.gatewayBase}/api/device/rotate-cert`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        deviceId: ids.deviceId,
        csr: generateDeviceCsrPem(ids.deviceId),
      },
      expectedStatuses: [200, 201],
    });
    await request('device.csr.malformed.bad-request', `${config.gatewayBase}/api/device/csr`, {
      method: 'POST',
      headers: authHeader(adminToken),
      body: {
        deviceId: ids.deviceId,
        csr: '-----BEGIN CERTIFICATE REQUEST-----\\nINVALID\\n-----END CERTIFICATE REQUEST-----',
      },
      expectedStatuses: [400],
    });
    const deviceList = await request(
      'device.list.contains',
      `${config.gatewayBase}/api/device?limit=200`,
      {
        headers: authHeader(adminToken),
        expectedStatuses: [200],
      },
    );
    const foundDevice = Array.isArray(deviceList.json?.data)
      ? deviceList.json.data.some((row) => row?.deviceId === ids.deviceId)
      : false;
    addResult(
      'device.list.lookup',
      foundDevice,
      foundDevice ? 'device found in list' : 'device not found in list',
    );
    if (!foundDevice) {
      throw new Error(`device ${ids.deviceId} missing from list`);
    }

    const alertTypeCreate = await request(
      'alert-type.create',
      `${config.gatewayBase}/api/alert-types`,
      {
        method: 'POST',
        headers: authHeader(adminToken),
        body: {
          key: ids.alertTypeKey,
          label: 'QA Alert Type',
          category: 'operational',
          defaultSeverity: 'medium',
          enabled: true,
          isDefault: false,
          description: 'runbook e2e',
        },
        expectedStatuses: [200, 201],
      },
    );
    const alertTypeId = alertTypeCreate.json?.id;
    if (!alertTypeId) {
      throw new Error('alert type response missing id');
    }
    await request('alert-type.delete', `${config.gatewayBase}/api/alert-types/${alertTypeId}`, {
      method: 'DELETE',
      headers: authHeader(adminToken),
      expectedStatuses: [200, 204],
    });
  } finally {
    while (cleanupTasks.length > 0) {
      const task = cleanupTasks.pop();
      await safeCleanup(task?.name || 'task', task?.run || (async () => undefined));
    }
  }

  const failed = results.some((result) => !result.ok);
  if (failed) {
    process.exit(1);
  }

  console.log(`local-runbook-e2e PASSED (${results.length} checks)`);
}

main().catch((error) => {
  console.error(`local-runbook-e2e FAILED: ${error.message}`);
  process.exit(1);
});

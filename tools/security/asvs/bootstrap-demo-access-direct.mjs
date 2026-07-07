#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const ADMIN_ROLE_ID = 'demo.bootstrap.admin';
const ADMIN_BINDING_ID = 'demo.bootstrap.admin.binding';
const VIEWER_ROLE_ID = 'demo.bootstrap.viewer';
const VIEWER_BINDING_ID = 'demo.bootstrap.viewer.binding';

const ADMIN_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'alerts.alerts.write',
  'alerts.stats.read',
  'alerts.types.configure',
  'analytics.perimeters.read',
  'analytics.history.read',
  'analytics.kpis.read',
  'analytics.global_kpis.read',
  'analytics.tree_grid.read',
  'analytics.trends.read',
  'analytics.floor_traffic.read',
  'analytics.infrastructure.read',
  'analytics.leaderboards.read',
  'analytics.hot_cold_zones.read',
  'analytics.conversion.read',
  'analytics.directory.read',
  'analytics.perimeters.delete',
  'analytics.camera_resets.execute',
  'camera.registry.read',
  'camera.registry.write',
  'camera.registry.delete',
  'camera.streams.read',
  'camera.ptz.control',
  'dashboard.snapshots.read',
  'dashboard.history.read',
  'dashboard.events.read',
  'iam.roles.read',
  'iam.roles.write',
  'iam.roles.delete',
  'iam.permissions.read',
  'iam.permissions.write',
  'iam.bindings.read',
  'iam.bindings.grant',
  'iam.bindings.revoke',
  'iam.revocations.read',
  'iam.revocations.revoke',
  'iam.audit.read',
  'recording.files.read',
  'recording.signed_urls.export',
  'recording.files.delete',
  'report.jobs.execute',
  'report.summary.read',
  'report.template_data.read',
  'report.uploads.write',
  'report.recipients.read',
  'report.recipients.configure',
  'topology.agents.read',
  'topology.agents.write',
  'topology.agents.delete',
  'topology.sites.read',
  'topology.sites.write',
  'topology.sites.delete',
  'topology.zones.read',
  'topology.zones.write',
  'topology.zones.delete',
  'topology.features.read',
  'topology.features.write',
  'topology.features.delete',
  'topology.polygons.read',
  'topology.polygons.write',
  'topology.polygons.delete',
  'topology.device_identity.configure',
  'watchlist.people.read',
  'watchlist.people.write',
  'watchlist.people.delete',
  'watchlist.matches.read',
  'watchlist.subscribers.configure',
  'ws.tickets.execute',
];

const VIEWER_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'alerts.stats.read',
  'analytics.perimeters.read',
  'analytics.history.read',
  'analytics.kpis.read',
  'analytics.global_kpis.read',
  'analytics.tree_grid.read',
  'analytics.trends.read',
  'analytics.floor_traffic.read',
  'analytics.infrastructure.read',
  'analytics.leaderboards.read',
  'analytics.hot_cold_zones.read',
  'analytics.conversion.read',
  'analytics.directory.read',
  'camera.registry.read',
  'camera.streams.read',
  'dashboard.snapshots.read',
  'dashboard.history.read',
  'recording.files.read',
  'recording.signed_urls.export',
  'report.summary.read',
  'report.template_data.read',
  'report.recipients.read',
  'topology.agents.read',
  'topology.sites.read',
  'topology.zones.read',
  'topology.features.read',
  'topology.polygons.read',
  'watchlist.people.read',
  'watchlist.matches.read',
  'ws.tickets.execute',
];

function env(name, fallback = '') {
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    keycloakBase: env('KEYCLOAK_ADMIN_BASE_URL', 'http://127.0.0.1:9443/keycloak').replace(
      /\/$/,
      '',
    ),
    adminRealm: env('KEYCLOAK_ADMIN_REALM', 'master'),
    adminUser: env('KEYCLOAK_ADMIN', 'admin'),
    adminPassword: env('KEYCLOAK_ADMIN_PASSWORD', 'Keycloak@2025'),
    tenantId: env('KEYCLOAK_REALM', env('NEXT_PUBLIC_KEYCLOAK_REALM', 'demo')),
    adminUsername: env('KEYCLOAK_DEMO_ADMIN_USERNAME', 'asvs-admin@local.test'),
    viewerUsername: env('KEYCLOAK_DEMO_VIEWER_USERNAME', 'security-officer@local.test'),
  };
}

async function readBody(response) {
  const text = await response.text();
  return text.length > 280 ? `${text.slice(0, 280)}...` : text;
}

async function requireOk(response, context) {
  if (response.ok) {
    return response;
  }
  throw new Error(`${context}: status=${response.status}, body=${await readBody(response)}`);
}

async function getAdminToken(options) {
  const response = await fetch(
    `${options.keycloakBase}/realms/${options.adminRealm}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: 'admin-cli',
        username: options.adminUser,
        password: options.adminPassword,
      }),
    },
  );
  await requireOk(response, 'admin token request failed');
  const payload = await response.json();
  if (typeof payload?.access_token !== 'string' || !payload.access_token) {
    throw new Error('admin token response missing access_token');
  }
  return payload.access_token;
}

async function findUserId(options, adminToken, username) {
  const response = await fetch(
    `${options.keycloakBase}/admin/realms/${options.tenantId}/users?search=${encodeURIComponent(username)}`,
    {
      headers: { Authorization: `Bearer ${adminToken}` },
    },
  );
  await requireOk(response, `lookup user ${username}`);
  const users = await response.json();
  const match = Array.isArray(users)
    ? users.find((user) => String(user?.username || '').toLowerCase() === username.toLowerCase())
    : null;
  if (!match?.id) {
    throw new Error(`unable to resolve user id for ${username}`);
  }
  return match.id;
}

function buildBootstrapProgram(payload) {
  return `
const mongoose = require('mongoose');

const payload = ${JSON.stringify(payload)};

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGO_URI missing inside topology-service container');
  }

  await mongoose.connect(uri, {
    tls: true,
    tlsCAFile: '/run/internal-http-pki/internal-http-ca.crt',
    serverSelectionTimeoutMS: 15000,
  });

  const db = mongoose.connection.db;
  const permissions = db.collection('iam_permissions');
  const roles = db.collection('iam_roles');
  const rolePermissions = db.collection('iam_role_permissions');
  const bindings = db.collection('iam_principal_bindings');

  const now = new Date();

  for (const key of payload.permissionKeys) {
    const [service, resource, action] = key.split('.');
    await permissions.updateOne(
      { key },
      {
        $set: {
          key,
          service,
          resource,
          action,
          description: 'ASVS local demo bootstrap ' + key,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true },
    );
  }

  for (const role of payload.roles) {
    await roles.updateOne(
      { tenantId: payload.tenantId, id: role.id },
      {
        $set: {
          tenantId: payload.tenantId,
          id: role.id,
          name: role.name,
          description: role.description,
          builtIn: false,
          status: 'active',
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true },
    );
  }

  for (const rolePermission of payload.rolePermissions) {
    await rolePermissions.updateOne(
      {
        tenantId: payload.tenantId,
        roleId: rolePermission.roleId,
        permissionId: rolePermission.permissionId,
      },
      {
        $set: {
          tenantId: payload.tenantId,
          roleId: rolePermission.roleId,
          permissionId: rolePermission.permissionId,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true },
    );
  }

  for (const binding of payload.bindings) {
    await bindings.updateOne(
      { tenantId: payload.tenantId, id: binding.id },
      {
        $set: {
          tenantId: payload.tenantId,
          id: binding.id,
          principalType: 'user',
          principalId: binding.principalId,
          roleId: binding.roleId,
          scope: 'global',
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true },
    );
  }

  await mongoose.disconnect();
  console.log(JSON.stringify({
    ok: true,
    permissionCount: payload.permissionKeys.length,
    roleCount: payload.roles.length,
    bindingCount: payload.bindings.length,
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
`;
}

function seedViaTopologyContainer(payload) {
  const script = buildBootstrapProgram(payload);
  return spawnSync(
    'docker compose -f docker-compose.vm.yml -f docker-compose.vm.local-override.yml --env-file .env.local.vm exec -T topology-service node -',
    {
      cwd: process.cwd(),
      shell: true,
      input: script,
      encoding: 'utf8',
      env: process.env,
      maxBuffer: 1024 * 1024 * 10,
    },
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = [];

  try {
    const adminToken = await getAdminToken(options);
    const adminUserId = await findUserId(options, adminToken, options.adminUsername);
    const viewerUserId = await findUserId(options, adminToken, options.viewerUsername);

    const adminPermissionSet = new Set(ADMIN_PERMISSION_KEYS);
    const viewerPermissionSet = new Set(VIEWER_PERMISSION_KEYS);
    const permissionKeys = [...new Set([...adminPermissionSet, ...viewerPermissionSet])];

    const payload = {
      tenantId: options.tenantId,
      permissionKeys,
      roles: [
        {
          id: ADMIN_ROLE_ID,
          name: ADMIN_ROLE_ID,
          description: 'ASVS local demo admin bootstrap',
        },
        {
          id: VIEWER_ROLE_ID,
          name: VIEWER_ROLE_ID,
          description: 'ASVS local demo viewer bootstrap',
        },
      ],
      rolePermissions: [
        ...[...adminPermissionSet].map((permissionId) => ({
          roleId: ADMIN_ROLE_ID,
          permissionId,
        })),
        ...[...viewerPermissionSet].map((permissionId) => ({
          roleId: VIEWER_ROLE_ID,
          permissionId,
        })),
      ],
      bindings: [
        {
          id: ADMIN_BINDING_ID,
          principalId: adminUserId,
          roleId: ADMIN_ROLE_ID,
        },
        {
          id: VIEWER_BINDING_ID,
          principalId: viewerUserId,
          roleId: VIEWER_ROLE_ID,
        },
      ],
    };

    const result = seedViaTopologyContainer(payload);
    if (result.status !== 0) {
      throw new Error((result.stderr || result.stdout || '').trim() || 'topology bootstrap failed');
    }

    results.push({
      name: 'demo-access.seeded',
      ok: true,
      detail: `adminUserId=${adminUserId}, viewerUserId=${viewerUserId}`,
    });
  } catch (error) {
    results.push({
      name: 'demo-access.seeded',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const payload = {
    suite: 'bootstrap-demo-access-direct',
    generatedAtUtc: new Date().toISOString(),
    results,
  };
  const failed = results.some((result) => !result.ok);
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    process.exit(failed ? 1 : 0);
    return;
  }
  for (const result of results) {
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name} - ${result.detail}`);
  }
  if (failed) {
    process.exit(1);
  }
}

main();

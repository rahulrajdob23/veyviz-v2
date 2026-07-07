const BOOTSTRAP_ENABLED = process.env.KEYCLOAK_BOOTSTRAP_DEMO_USERS === 'true';

if (!BOOTSTRAP_ENABLED) {
  console.log('[demo-access-bootstrap] disabled');
  process.exit(0);
}

const keycloakBaseUrl = (process.env.KEYCLOAK_BASE_URL || 'https://keycloak:8443/keycloak').replace(
  /\/$/,
  '',
);
const realm = process.env.KEYCLOAK_REALM || 'demo';
const e2eClientSecret = process.env.KEYCLOAK_CLIENT_SECRET_E2E || '';
const clientId =
  process.env.KEYCLOAK_BOOTSTRAP_CLIENT_ID ||
  (e2eClientSecret ? 'hub-e2e' : '') ||
  process.env.KEYCLOAK_CLIENT_ID_WEB ||
  'hub-web';
const clientSecret =
  process.env.KEYCLOAK_BOOTSTRAP_CLIENT_SECRET ||
  (clientId === 'hub-e2e' ? e2eClientSecret : '') ||
  process.env.KEYCLOAK_CLIENT_SECRET_WEB ||
  e2eClientSecret ||
  '';
const scope = (process.env.KEYCLOAK_SCOPE || 'openid profile email').trim();
const gatewayBaseUrl = (
  process.env.DEMO_ACCESS_BOOTSTRAP_API_BASE || 'https://api-gateway-core:3443/api'
).replace(/\/$/, '');
const internalServiceToken = process.env.INTERNAL_SERVICE_TOKEN?.trim() || '';
const adminUsername = process.env.KEYCLOAK_DEMO_ADMIN_USERNAME || 'admin';
const adminPassword = process.env.KEYCLOAK_DEMO_ADMIN_PASSWORD || '';
const viewerUsername = process.env.KEYCLOAK_DEMO_VIEWER_USERNAME || 'security-officer';
const viewerPassword = process.env.KEYCLOAK_DEMO_VIEWER_PASSWORD || '';
const lnprDeniedUsername = process.env.KEYCLOAK_DEMO_LNPR_DENIED_USERNAME || '';
const lnprDeniedPassword = process.env.KEYCLOAK_DEMO_LNPR_DENIED_PASSWORD || '';

if (!adminPassword || !viewerPassword) {
  console.error('[demo-access-bootstrap] missing demo user passwords');
  process.exit(1);
}

if (!internalServiceToken) {
  console.error('[demo-access-bootstrap] missing INTERNAL_SERVICE_TOKEN');
  process.exit(1);
}

if ((lnprDeniedUsername && !lnprDeniedPassword) || (!lnprDeniedUsername && lnprDeniedPassword)) {
  console.error(
    '[demo-access-bootstrap] lnpr denied demo user requires both username and password',
  );
  process.exit(1);
}

const ADMIN_ROLE_ID = 'demo.bootstrap.admin';
const ADMIN_BINDING_ID = 'demo.bootstrap.admin.binding';
const VIEWER_ROLE_ID = 'demo.bootstrap.viewer';
const VIEWER_BINDING_ID = 'demo.bootstrap.viewer.binding';
const LNPR_DENIED_ROLE_ID = 'demo.bootstrap.lnpr.denied';
const LNPR_DENIED_BINDING_ID = 'demo.bootstrap.lnpr.denied.binding';

const ADMIN_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'alerts.alerts.write',
  'alerts.stats.read',
  'alerts.types.configure',
  'analytics.perimeters.read',
  'analytics.history.read',
  'analytics.lnpr.read',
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
  'lpr.policies.read',
  'lpr.policies.write',
  'lpr.policies.delete',
  'lpr.visits.annotate',
  'lpr.recordings.read',
  'lpr.gate.execute',
  'lpr.authorities.notify',
  'lpr.settings.configure',
  'lpr.purposes.read',
  'lpr.purposes.write',
  'camera.registry.read',
  'camera.registry.write',
  'camera.registry.delete',
  'camera.streams.read',
  'camera.ptz.control',
  'dashboard.snapshots.read',
  'dashboard.history.read',
  'dashboard.events.read',
  'forensics.searches.read',
  'forensics.searches.execute',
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
  'watchlist.alerting.configure',
  'ws.tickets.execute',
];

const VIEWER_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'alerts.stats.read',
  'analytics.perimeters.read',
  'analytics.history.read',
  'analytics.lnpr.read',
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
  'lpr.policies.read',
  'lpr.visits.annotate',
  'lpr.recordings.read',
  'lpr.purposes.read',
  'camera.registry.read',
  'camera.streams.read',
  'dashboard.snapshots.read',
  'dashboard.history.read',
  'forensics.searches.read',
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

const LNPR_DENIED_PERMISSION_KEYS = VIEWER_PERMISSION_KEYS.filter(
  (permissionKey) => permissionKey !== 'analytics.lnpr.read',
);

function decodeJwtPayload(token) {
  const [, payload = ''] = token.split('.');
  const padded = payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, init = {}, expectedStatuses = [200]) {
  const response = await fetch(url, init);
  if (!expectedStatuses.includes(response.status)) {
    const body = await response.text();
    throw new Error(`${init.method || 'GET'} ${url} failed (${response.status}): ${body}`);
  }
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

async function waitForGateway() {
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      const response = await fetch(`${gatewayBaseUrl}/healthz`);
      if (response.ok) {
        return;
      }
    } catch {}
    await sleep(2000);
  }
  throw new Error('gateway did not become ready in time');
}

async function getToken(username, password) {
  const response = await fetch(`${keycloakBaseUrl}/realms/${realm}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: clientId,
      client_secret: clientSecret,
      username,
      password,
      scope,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`token exchange failed for ${username} (${response.status}): ${body}`);
  }

  const payload = await response.json();
  if (typeof payload.access_token !== 'string' || !payload.access_token) {
    throw new Error(`token exchange returned no access token for ${username}`);
  }
  return payload.access_token;
}

async function getDemoUserToken(username, password) {
  const candidates = username.includes('@') ? [username] : [username, `${username}@demo.local`];
  let lastError;
  for (const candidate of candidates) {
    try {
      return await getToken(candidate, password);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function internalAuthHeader() {
  return {
    'x-internal-token': internalServiceToken,
    'Content-Type': 'application/json',
  };
}

function permissionInput(key) {
  const [service, resource, action] = key.split('.');
  return {
    key,
    service,
    resource,
    action,
    description: `local demo bootstrap ${key}`,
  };
}

async function bootstrapDemoAccess({
  actorId,
  adminSub,
  viewerSub,
  lnprDeniedSub,
  allPermissions,
}) {
  const roles = [
    {
      id: ADMIN_ROLE_ID,
      name: ADMIN_ROLE_ID,
      permissionIds: ADMIN_PERMISSION_KEYS,
    },
    {
      id: VIEWER_ROLE_ID,
      name: VIEWER_ROLE_ID,
      permissionIds: VIEWER_PERMISSION_KEYS,
    },
  ];
  const bindings = [
    {
      id: ADMIN_BINDING_ID,
      principalType: 'user',
      principalId: adminSub,
      roleId: ADMIN_ROLE_ID,
      scope: 'global',
    },
    {
      id: VIEWER_BINDING_ID,
      principalType: 'user',
      principalId: viewerSub,
      roleId: VIEWER_ROLE_ID,
      scope: 'global',
    },
  ];

  if (lnprDeniedSub) {
    roles.push({
      id: LNPR_DENIED_ROLE_ID,
      name: LNPR_DENIED_ROLE_ID,
      permissionIds: LNPR_DENIED_PERMISSION_KEYS,
    });
    bindings.push({
      id: LNPR_DENIED_BINDING_ID,
      principalType: 'user',
      principalId: lnprDeniedSub,
      roleId: LNPR_DENIED_ROLE_ID,
      scope: 'global',
    });
  }

  await fetchJson(
    `${gatewayBaseUrl}/internal/iam/demo-access-bootstrap`,
    {
      method: 'POST',
      headers: internalAuthHeader(),
      body: JSON.stringify({
        tenantId: realm,
        actorId,
        permissions: allPermissions.map(permissionInput),
        roles,
        bindings,
      }),
    },
    [200, 201],
  );
}

async function main() {
  await waitForGateway();

  const adminToken = await getDemoUserToken(adminUsername, adminPassword);
  const viewerToken = await getDemoUserToken(viewerUsername, viewerPassword);
  const adminSub = decodeJwtPayload(adminToken).sub;
  const viewerSub = decodeJwtPayload(viewerToken).sub;
  const lnprDeniedToken =
    lnprDeniedUsername && lnprDeniedPassword
      ? await getDemoUserToken(lnprDeniedUsername, lnprDeniedPassword)
      : '';
  const lnprDeniedSub = lnprDeniedToken ? decodeJwtPayload(lnprDeniedToken).sub : '';

  if (!adminSub || !viewerSub || (lnprDeniedToken && !lnprDeniedSub)) {
    throw new Error('missing subject claim in demo tokens');
  }

  const allPermissions = [
    ...new Set([
      ...ADMIN_PERMISSION_KEYS,
      ...VIEWER_PERMISSION_KEYS,
      ...LNPR_DENIED_PERMISSION_KEYS,
    ]),
  ];
  await bootstrapDemoAccess({
    actorId: adminSub,
    adminSub,
    viewerSub,
    lnprDeniedSub,
    allPermissions,
  });

  console.log('[demo-access-bootstrap] synced demo IAM roles and bindings');
}

main().catch((error) => {
  console.error('[demo-access-bootstrap] failed', error);
  process.exit(1);
});

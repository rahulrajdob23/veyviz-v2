#!/usr/bin/env node
process.env.NODE_TLS_REJECT_UNAUTHORIZED =
  process.env.NODE_TLS_REJECT_UNAUTHORIZED ??
  (String(process.env.KEYCLOAK_PUBLIC_BASE_URL || 'https://hub.localtest.me/keycloak').includes(
    'localtest.me',
  )
    ? '0'
    : '1');

function env(name, fallback = '') {
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    keycloakBase: env(
      'KEYCLOAK_ADMIN_BASE_URL',
      env('ASVS_KEYCLOAK_PUBLIC_BASE_URL', env('KEYCLOAK_PUBLIC_BASE_URL', 'https://hub.localtest.me/keycloak')),
    ).replace(/\/$/, ''),
    appHost: env('APP_HOST', 'hub.localtest.me'),
    adminRealm: env('KEYCLOAK_ADMIN_REALM', 'master'),
    adminUser: env('KEYCLOAK_ADMIN', 'admin'),
    adminPassword: env('KEYCLOAK_ADMIN_PASSWORD', 'Keycloak@2025'),
    realm: env('KEYCLOAK_REALM', env('NEXT_PUBLIC_KEYCLOAK_REALM', 'demo')),
    webClientId: env('KEYCLOAK_CLIENT_ID_WEB', 'hub-web'),
    webClientSecret: env('KEYCLOAK_CLIENT_SECRET_WEB'),
    e2eClientId: env('KEYCLOAK_BOOTSTRAP_CLIENT_ID', 'hub-e2e'),
    e2eClientSecret: env('KEYCLOAK_CLIENT_SECRET_E2E'),
    demoAdminUser: env('KEYCLOAK_DEMO_ADMIN_USERNAME', 'admin'),
    demoAdminPassword: env('KEYCLOAK_DEMO_ADMIN_PASSWORD'),
    demoViewerUser: env('KEYCLOAK_DEMO_VIEWER_USERNAME', 'security-officer'),
    demoViewerPassword: env('KEYCLOAK_DEMO_VIEWER_PASSWORD'),
  };
}

function detail(status, body) {
  return body ? `status=${status}, body=${body}` : `status=${status}`;
}

async function readBody(response) {
  const text = await response.text();
  return text.length > 280 ? `${text.slice(0, 280)}...` : text;
}

async function requireOk(response, context) {
  if (response.ok) {
    return response;
  }
  throw new Error(`${context}: ${detail(response.status, await readBody(response))}`);
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function getAdminToken(options) {
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: 'admin-cli',
    username: options.adminUser,
    password: options.adminPassword,
  });
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      const response = await fetch(
        `${options.keycloakBase}/realms/${options.adminRealm}/protocol/openid-connect/token`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        },
      );
      if (response.ok) {
        const payload = await response.json();
        if (typeof payload?.access_token === 'string' && payload.access_token.length > 0) {
          return payload.access_token;
        }
      }
    } catch {}
    await sleep(2000);
  }
  throw new Error('unable to obtain Keycloak admin token after 40 attempts');
}

async function adminRequest(options, accessToken, pathname, init = {}) {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    ...(init.body ? { 'content-type': 'application/json' } : {}),
    ...(init.headers ?? {}),
  };
  return fetch(`${options.keycloakBase}/admin/realms/${options.realm}${pathname}`, {
    ...init,
    headers,
  });
}

async function findUserId(options, accessToken, username, email) {
  const candidates = [
    `/users?username=${encodeURIComponent(username)}&exact=true`,
    `/users?search=${encodeURIComponent(username)}`,
    `/users?search=${encodeURIComponent(email)}`,
  ];

  for (const candidate of candidates) {
    const response = await adminRequest(options, accessToken, candidate);
    await requireOk(response, `lookup user ${username}`);
    const users = await response.json();
    const match = Array.isArray(users)
      ? users.find(
          (user) =>
            user?.username === username ||
            String(user?.email || '').toLowerCase() === email.toLowerCase(),
        )
      : null;
    if (match?.id) {
      return match.id;
    }
  }

  return '';
}

async function ensureUser(options, accessToken, username, password) {
  if (!password) {
    throw new Error(`missing password for demo user ${username}`);
  }

  const email = username.includes('@') ? username : `${username}@local.test`;
  let userId = await findUserId(options, accessToken, username, email);

  if (!userId) {
    const createResponse = await adminRequest(options, accessToken, '/users', {
      method: 'POST',
      body: JSON.stringify({
        username,
        email,
        enabled: true,
        emailVerified: true,
      }),
    });
    if (createResponse.ok) {
      const location = createResponse.headers.get('location') || '';
      userId = location.split('/').pop()?.trim() || '';
    } else if (createResponse.status === 409) {
      userId = await findUserId(options, accessToken, username, email);
    } else {
      throw new Error(`create user ${username}: ${detail(createResponse.status, await readBody(createResponse))}`);
    }
  }

  if (!userId) {
    throw new Error(`unable to resolve user id for ${username}`);
  }

  const enableResponse = await adminRequest(options, accessToken, `/users/${userId}`, {
    method: 'PUT',
    body: JSON.stringify({
      id: userId,
      username,
      email,
      enabled: true,
      emailVerified: true,
      requiredActions: [],
    }),
  });
  await requireOk(enableResponse, `enable user ${username}`);

  const resetPasswordResponse = await adminRequest(
    options,
    accessToken,
    `/users/${userId}/reset-password`,
    {
      method: 'PUT',
      body: JSON.stringify({
        type: 'password',
        value: password,
        temporary: false,
      }),
    },
  );
  await requireOk(resetPasswordResponse, `set password for ${username}`);

  return userId;
}

async function ensureWebClientUrls(options, accessToken) {
  const response = await adminRequest(
    options,
    accessToken,
    `/clients?clientId=${encodeURIComponent(options.webClientId)}`,
  );
  await requireOk(response, `lookup client ${options.webClientId}`);
  const clients = await response.json();
  const client = Array.isArray(clients) ? clients[0] : null;
  const clientId = client?.id;
  if (!clientId) {
    throw new Error(`unable to resolve Keycloak client ${options.webClientId}`);
  }

  const appBase = `https://${options.appHost}`;
  const callbackUri = `${appBase}/api/auth/callback/keycloak`;
  const logoutUri = `${appBase}/login`;

  const updateResponse = await adminRequest(options, accessToken, `/clients/${clientId}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...client,
      rootUrl: appBase,
      baseUrl: appBase,
      secret: options.webClientSecret || client?.secret,
      redirectUris: [callbackUri],
      webOrigins: [appBase],
      attributes: {
        ...(client?.attributes ?? {}),
        'post.logout.redirect.uris': logoutUri,
      },
    }),
  });
  await requireOk(updateResponse, `sync client URLs for ${options.webClientId}`);
}

async function syncClientSecret(options, accessToken, clientId, secret) {
  if (!secret) {
    return;
  }
  const response = await adminRequest(
    options,
    accessToken,
    `/clients?clientId=${encodeURIComponent(clientId)}`,
  );
  await requireOk(response, `lookup client ${clientId}`);
  const clients = await response.json();
  const client = Array.isArray(clients) ? clients[0] : null;
  const resolvedClientId = client?.id;
  if (!resolvedClientId) {
    throw new Error(`unable to resolve Keycloak client ${clientId}`);
  }
  const updateResponse = await adminRequest(options, accessToken, `/clients/${resolvedClientId}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...client,
      secret,
    }),
  });
  await requireOk(updateResponse, `sync client secret for ${clientId}`);
}

async function findRealmRole(options, accessToken, roleName) {
  const response = await fetch(
    `${options.keycloakBase}/admin/realms/${options.realm}/roles/${encodeURIComponent(roleName)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  await requireOk(response, `lookup realm role ${roleName}`);
  return response.json();
}

async function ensureRealmRole(options, accessToken, userId, roleName) {
  const role = await findRealmRole(options, accessToken, roleName);
  const response = await fetch(
    `${options.keycloakBase}/admin/realms/${options.realm}/users/${userId}/role-mappings/realm`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify([
        {
          id: role.id,
          name: role.name,
        },
      ]),
    },
  );
  if (!response.ok && response.status !== 204) {
    throw new Error(`assign realm role ${roleName}: ${detail(response.status, await readBody(response))}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = [];

  try {
    const accessToken = await getAdminToken(options);
    const adminUserId = await ensureUser(
      options,
      accessToken,
      options.demoAdminUser,
      options.demoAdminPassword,
    );
    const viewerUserId = await ensureUser(
      options,
      accessToken,
      options.demoViewerUser,
      options.demoViewerPassword,
    );
    await ensureWebClientUrls(options, accessToken);
    await syncClientSecret(options, accessToken, options.e2eClientId, options.e2eClientSecret);
    await ensureRealmRole(options, accessToken, adminUserId, 'admin');
    await ensureRealmRole(options, accessToken, viewerUserId, 'viewer');

    results.push({
      name: 'demo-users.seeded',
      ok: Boolean(adminUserId && viewerUserId),
      detail: `admin=${options.demoAdminUser}, viewer=${options.demoViewerUser}`,
    });
    results.push({
      name: 'hub-web.client-urls.synced',
      ok: true,
      detail: `rootUrl=https://${options.appHost}`,
    });
    results.push({
      name: 'keycloak.client-secrets.synced',
      ok: true,
      detail: `updated ${options.webClientId} and ${options.e2eClientId}`,
    });
    results.push({
      name: 'realm-roles.assigned',
      ok: true,
      detail: `${options.demoAdminUser}=admin, ${options.demoViewerUser}=viewer`,
    });
  } catch (error) {
    results.push({
      name: 'demo-users.seeded',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const payload = {
    suite: 'bootstrap-demo-users',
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

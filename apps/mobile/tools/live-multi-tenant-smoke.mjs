import { randomUUID } from 'node:crypto';

const API_ROOT = 'https://hub.veyviz.com';
const input = await readStdinJson();
if (
  !Array.isArray(input.accounts) ||
  input.accounts.length < 2 ||
  typeof input.password !== 'string'
) {
  throw new Error('Provide two accounts and one password through stdin JSON.');
}

const results = [];
for (const account of input.accounts) results.push(await verifyAccount(account, input.password));
process.stdout.write(
  `${JSON.stringify({ ok: results.every((row) => row.ok), results }, null, 2)}\n`,
);

async function verifyAccount(account, password) {
  const label = safeLabel(account?.label);
  const email = typeof account?.email === 'string' ? account.email.trim().toLowerCase() : '';
  const expectedTenantId = typeof account?.tenantId === 'string' ? account.tenantId.trim() : '';
  if (!label || !email || !expectedTenantId || !password)
    return { label: label || 'invalid', ok: false, stage: 'input' };

  let session;
  try {
    const discovery = await request('/api/mobile/v1/auth/config', {
      method: 'POST',
      body: { email },
    });
    const tenants = Array.isArray(discovery.data?.tenants) ? discovery.data.tenants : [];
    if (!tenants.some((tenant) => tenant?.tenantId === expectedTenantId))
      return { label, ok: false, stage: 'discovery', status: discovery.status };

    const login = await request('/api/mobile/v1/auth/login', {
      method: 'POST',
      body: {
        tenantId: expectedTenantId,
        email,
        password,
        device: {
          deviceId: `codex-smoke-${randomUUID()}`,
          platform: 'android',
          appVersion: '0.1.0',
        },
      },
    });
    session = login.data;
    if (!session?.accessToken || session.tenantId !== expectedTenantId)
      return { label, ok: false, stage: 'login', status: login.status };

    const headers = { authorization: `Bearer ${session.accessToken}` };
    const sites = await request('/api/mobile/v1/sites', { headers });
    const siteRows = rows(sites.data);
    const siteId = siteRows[0]?.id;
    if (!siteId) return { label, ok: false, stage: 'sites', status: sites.status };

    const resources = await Promise.all([
      probe(`/api/mobile/v1/dashboard?siteId=${encodeURIComponent(siteId)}`, headers),
      probe(`/api/mobile/v1/alerts?page=1&limit=5&siteId=${encodeURIComponent(siteId)}`, headers),
      probe(`/api/mobile/v1/cameras?page=1&limit=5&siteId=${encodeURIComponent(siteId)}`, headers),
      probe(
        `/api/mobile/v1/lpr/visits?page=1&limit=5&siteId=${encodeURIComponent(siteId)}`,
        headers,
      ),
      probe(
        `/api/mobile/v1/recordings?page=1&limit=5&siteId=${encodeURIComponent(siteId)}`,
        headers,
      ),
      probe('/api/mobile/v1/me', headers),
    ]);
    return {
      label,
      tenantId: expectedTenantId,
      ok: resources.every((resource) => resource.ok),
      sites: siteRows.length,
      resources,
    };
  } catch (error) {
    return { label, ok: false, stage: 'request', status: Number(error?.status) || undefined };
  } finally {
    if (session?.accessToken && session?.sessionId) {
      await request('/api/mobile/v1/auth/logout', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.accessToken}` },
        body: { mode: 'session', sessionId: session.sessionId },
      }).catch(() => undefined);
    }
  }
}

async function probe(path, headers) {
  try {
    const response = await request(path, { headers });
    return {
      resource: path.split('?')[0],
      ok: true,
      status: response.status,
      rows:
        Array.isArray(response.data) || response.data?.items
          ? rows(response.data).length
          : undefined,
    };
  } catch (error) {
    return { resource: path.split('?')[0], ok: false, status: Number(error?.status) || undefined };
  }
}

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(`${API_ROOT}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return { status: response.status, data: payload?.data ?? payload };
}

function rows(value) {
  if (Array.isArray(value)) return value;
  for (const key of ['items', 'rows', 'results', 'visits', 'sessions'])
    if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function safeLabel(value) {
  return typeof value === 'string' && /^[A-Za-z0-9 -]{1,40}$/.test(value) ? value : undefined;
}

async function readStdinJson() {
  if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const text = await new Promise((resolve) => {
      let value = '';
      process.stdin.on('data', (chunk) => {
        const next = String(chunk);
        const newline = next.search(/[\r\n]/);
        value += newline >= 0 ? next.slice(0, newline) : next;
        if (newline >= 0) resolve(value);
      });
    });
    process.stdin.setRawMode(false);
    process.stdin.pause();
    return JSON.parse(text);
  }
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return JSON.parse(text);
}

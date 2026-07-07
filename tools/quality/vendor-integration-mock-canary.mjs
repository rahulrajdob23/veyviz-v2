import { pathToFileURL } from 'node:url';

import {
  buildWebhookRequest,
  signPayload,
} from '../../services/integration-dispatcher/src/lib.mjs';

const DEFAULTS = {
  tenantId: 'kgf-studio',
  fixtureTenantId: 'kgf-studio',
  allowlistBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  topologyWebhookUrl: 'https://kgfaiservices.veyviz.com/api/topology/webhook',
  signingSecret: 'mock-vendor-signing-secret-for-contract-proof',
  now: new Date('2026-06-26T00:00:00.000Z'),
};

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--tenant-id') options.tenantId = argv[++index];
    if (arg === '--allowlist-base-url') options.allowlistBaseUrl = argv[++index];
    if (arg === '--watchlist-webhook-url') options.watchlistWebhookUrl = argv[++index];
    if (arg === '--topology-webhook-url') options.topologyWebhookUrl = argv[++index];
  }
  return options;
}

function decodeBody(request) {
  try {
    return JSON.parse(request?.init?.body || '{}');
  } catch {
    return {};
  }
}

function checkWebhookRequest({ checks, request, domain, expectedTenantId, event, signingSecret }) {
  addCheck(
    checks,
    request.ok === true,
    `${domain} request accepted`,
    request.ok ? 'Request was built.' : request.reason || 'Request was rejected.',
  );
  if (!request.ok) return;

  const body = decodeBody(request);
  const headers = request.init.headers || {};
  const signature = signPayload(
    signingSecret,
    event.eventId,
    headers['X-Veyviz-Timestamp'],
    request.init.body,
  );
  const requestEnvelope = JSON.stringify({
    url: request.url,
    headers,
    body: request.init.body,
  });

  addCheck(
    checks,
    request.init.method === 'POST',
    `${domain} method`,
    'Webhook delivery must use POST.',
  );
  addCheck(
    checks,
    request.init.redirect === 'error',
    `${domain} redirect mode`,
    'Webhook delivery must not silently follow redirects.',
  );
  addCheck(
    checks,
    headers['X-Veyviz-Tenant-Id'] === expectedTenantId,
    `${domain} tenant header`,
    `Expected X-Veyviz-Tenant-Id=${expectedTenantId}.`,
  );
  addCheck(
    checks,
    body.tenantId === expectedTenantId,
    `${domain} body tenant`,
    `Expected body.tenantId=${expectedTenantId}.`,
  );
  addCheck(
    checks,
    headers['X-Veyviz-Domain'] === domain,
    `${domain} domain header`,
    `Expected X-Veyviz-Domain=${domain}.`,
  );
  addCheck(
    checks,
    headers['X-Veyviz-Event-Type'] === event.type,
    `${domain} event type header`,
    `Expected X-Veyviz-Event-Type=${event.type}.`,
  );
  addCheck(
    checks,
    headers['X-Veyviz-Cursor'] === event.cursor,
    `${domain} cursor header`,
    `Expected X-Veyviz-Cursor=${event.cursor}.`,
  );
  addCheck(
    checks,
    headers['X-Veyviz-Signature'] === signature,
    `${domain} signature verified`,
    'Signature matches HMAC over event id, timestamp, and raw body.',
  );
  addCheck(
    checks,
    !requestEnvelope.includes(signingSecret),
    `${domain} signing secret not leaked`,
    'Webhook request must not expose signing secret material.',
  );
}

function withMockEnvironment(allowlistBaseUrl, signingSecret, fn) {
  const original = { ...process.env };
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = allowlistBaseUrl;
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = allowlistBaseUrl;
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = allowlistBaseUrl;
  process.env.VEYVIZ_VENDOR_MOCK_SIGNING_SECRET = signingSecret;
  try {
    return fn();
  } finally {
    process.env = original;
  }
}

export function runMockCanary(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const checks = [];
  const expectedTenantId = String(config.tenantId || '').trim();
  const fixtureTenantId = String(config.fixtureTenantId || DEFAULTS.fixtureTenantId).trim();

  const watchlistEvent = {
    cursor: '1713000000000-0',
    eventId: 'mock-watchlist-event-1',
    type: 'watchlist.person.upsert',
    body: {
      tenantId: fixtureTenantId,
      cursor: '1713000000000-0',
      eventId: 'mock-watchlist-event-1',
      type: 'watchlist.person.upsert',
      personId: 'person-1',
    },
  };
  const topologyEvent = {
    cursor: '42',
    eventId: 'mock-topology-event-1',
    type: 'topology.camera.upsert',
    body: {
      tenantId: fixtureTenantId,
      cursor: '42',
      eventId: 'mock-topology-event-1',
      type: 'topology.camera.upsert',
      entityType: 'camera',
      entityId: 'cam-01',
    },
  };

  return withMockEnvironment(config.allowlistBaseUrl, config.signingSecret, () => {
    const watchlistRequest = buildWebhookRequest(
      {
        domain: 'watchlist',
        tenantId: fixtureTenantId,
        webhookUrl: config.watchlistWebhookUrl,
        signingSecretRef: 'env:VEYVIZ_VENDOR_MOCK_SIGNING_SECRET',
        replayWindowSeconds: 300,
      },
      watchlistEvent,
      { now: config.now },
    );
    const topologyRequest = buildWebhookRequest(
      {
        domain: 'topology',
        tenantId: fixtureTenantId,
        webhookUrl: config.topologyWebhookUrl,
        signingSecretRef: 'env:VEYVIZ_VENDOR_MOCK_SIGNING_SECRET',
        replayWindowSeconds: 300,
      },
      topologyEvent,
      { now: config.now },
    );

    checkWebhookRequest({
      checks,
      request: watchlistRequest,
      domain: 'watchlist',
      expectedTenantId,
      event: watchlistEvent,
      signingSecret: config.signingSecret,
    });
    checkWebhookRequest({
      checks,
      request: topologyRequest,
      domain: 'topology',
      expectedTenantId,
      event: topologyEvent,
      signingSecret: config.signingSecret,
    });

    const failed = checks.filter((check) => !check.ok);
    return {
      suite: 'vendor-integration-mock-canary',
      ok: failed.length === 0,
      checks,
      failed,
    };
  });
}

function printResult(result, options) {
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const check of result.checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = runMockCanary(options);
  printResult(result, options);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

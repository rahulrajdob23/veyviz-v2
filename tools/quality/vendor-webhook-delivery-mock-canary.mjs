import { pathToFileURL } from 'node:url';

import { deliverWebhook, signPayload } from '../../services/integration-dispatcher/src/lib.mjs';

const DEFAULTS = {
  tenantId: 'kgf-studio',
  receiverTenantId: 'kgf-studio',
  signingSecret: 'mock-vendor-signing-secret-for-delivery-proof',
  receiverSigningSecret: 'mock-vendor-signing-secret-for-delivery-proof',
  allowlistBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  topologyWebhookUrl: 'https://kgfaiservices.veyviz.com/api/topology/webhook',
  now: new Date('2026-06-26T00:30:00.000Z'),
};

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

function decodeBody(init) {
  try {
    return JSON.parse(init?.body || '{}');
  } catch {
    return {};
  }
}

function verifyReceiverRequest({ checks, domain, url, init, config }) {
  const headers = init?.headers || {};
  const body = decodeBody(init);
  const expectedSignature = signPayload(
    config.receiverSigningSecret,
    headers['X-Veyviz-Event-Id'],
    headers['X-Veyviz-Timestamp'],
    init.body,
  );
  const envelope = JSON.stringify({ url, headers, body });

  addCheck(
    checks,
    init?.method === 'POST',
    `${domain} receiver method`,
    'Receiver saw POST delivery.',
  );
  addCheck(
    checks,
    headers['X-Veyviz-Tenant-Id'] === config.receiverTenantId &&
      body.tenantId === config.receiverTenantId,
    `${domain} receiver tenant matched`,
    `Receiver expected tenant ${config.receiverTenantId}.`,
  );
  addCheck(
    checks,
    headers['X-Veyviz-Signature'] === expectedSignature,
    `${domain} receiver signature verified`,
    'Receiver recomputed HMAC over event id, timestamp, and raw body.',
  );
  addCheck(
    checks,
    headers['X-Veyviz-Domain'] === domain,
    `${domain} receiver domain matched`,
    `Receiver expected domain ${domain}.`,
  );
  addCheck(
    checks,
    Boolean(headers['X-Veyviz-Replay-Window-Seconds']),
    `${domain} receiver replay window present`,
    'Receiver saw replay-window metadata.',
  );
  addCheck(
    checks,
    !envelope.includes(config.signingSecret),
    'receiver secret not leaked',
    'Signed delivery did not expose signing secret material.',
  );

  return headers['X-Veyviz-Signature'] === expectedSignature &&
    headers['X-Veyviz-Tenant-Id'] === config.receiverTenantId &&
    body.tenantId === config.receiverTenantId
    ? { ok: true, status: 202 }
    : { ok: false, status: 401 };
}

async function withMockEnvironment(config, fn) {
  const original = { ...process.env };
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  process.env.VEYVIZ_VENDOR_DELIVERY_SIGNING_SECRET = config.signingSecret;
  try {
    return await fn();
  } finally {
    process.env = original;
  }
}

async function deliverAndVerify({ checks, domain, webhookUrl, event, config }) {
  const delivery = await deliverWebhook(
    {
      domain,
      tenantId: config.tenantId,
      webhookUrl,
      signingSecretRef: 'env:VEYVIZ_VENDOR_DELIVERY_SIGNING_SECRET',
      replayWindowSeconds: 300,
    },
    event,
    {
      now: config.now,
      requestTimeoutMs: 1000,
      fetchImpl: async (url, init) => verifyReceiverRequest({ checks, domain, url, init, config }),
    },
  );

  addCheck(
    checks,
    delivery.ok === true,
    `${domain} delivery accepted`,
    delivery.ok ? 'Receiver accepted delivery.' : delivery.reason || 'Receiver rejected delivery.',
  );
}

export async function runWebhookDeliveryMockCanary(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const checks = [];

  await withMockEnvironment(config, async () => {
    await deliverAndVerify({
      checks,
      domain: 'watchlist',
      webhookUrl: config.watchlistWebhookUrl,
      event: {
        cursor: '1713000000000-0',
        eventId: 'mock-watchlist-delivery-1',
        type: 'watchlist.person.upsert',
        body: {
          tenantId: config.tenantId,
          cursor: '1713000000000-0',
          eventId: 'mock-watchlist-delivery-1',
          type: 'watchlist.person.upsert',
          personId: 'person-canary-1',
        },
      },
      config,
    });
    await deliverAndVerify({
      checks,
      domain: 'topology',
      webhookUrl: config.topologyWebhookUrl,
      event: {
        cursor: '43',
        eventId: 'mock-topology-delivery-1',
        type: 'topology.camera.upsert',
        body: {
          tenantId: config.tenantId,
          cursor: '43',
          eventId: 'mock-topology-delivery-1',
          type: 'topology.camera.upsert',
          entityType: 'camera',
          entityId: 'cam-01',
        },
      },
      config,
    });
  });

  const failed = checks.filter((check) => !check.ok);
  return {
    suite: 'vendor-webhook-delivery-mock-canary',
    ok: failed.length === 0,
    checks,
    failed,
  };
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--tenant-id') options.tenantId = argv[++index];
    if (arg === '--receiver-tenant-id') options.receiverTenantId = argv[++index];
  }
  return options;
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runWebhookDeliveryMockCanary(options);
  printResult(result, options);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`vendor-webhook-delivery-mock-canary FAILED: ${error.message}`);
    process.exit(1);
  });
}

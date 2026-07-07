import { pathToFileURL } from 'node:url';

import { deliverWebhook } from '../../services/integration-dispatcher/src/lib.mjs';

const DEFAULTS = {
  tenantId: 'kgf-studio',
  allowlistBaseUrl: 'https://kgfaiservices.veyviz.com',
  watchlistWebhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
  topologyWebhookUrl: 'https://kgfaiservices.veyviz.com/api/topology/webhook',
  topologyMode: 'push',
  signingSecretEnv: 'VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET',
  requestTimeoutMs: 5000,
};

function addCheck(checks, ok, name, detail) {
  checks.push({ ok, name, detail });
}

async function withCanaryEnvironment(config, env, fn) {
  const original = { ...process.env };
  process.env = { ...process.env, ...env };
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = config.allowlistBaseUrl;
  try {
    return await fn();
  } finally {
    process.env = original;
  }
}

function canaryEvents(config) {
  const stamp = Date.now();
  const watchlistId = `live-canary-watchlist-${stamp}`;
  const topologyId = `live-canary-topology-${stamp}`;
  const watchlist = {
    domain: 'watchlist',
    webhookUrl: config.watchlistWebhookUrl,
    event: {
      cursor: watchlistId,
      eventId: watchlistId,
      type: 'watchlist.canary',
      body: {
        tenantId: config.tenantId,
        cursor: watchlistId,
        eventId: watchlistId,
        type: 'watchlist.canary',
        canary: true,
      },
    },
  };
  const topology = {
    domain: 'topology',
    webhookUrl: config.topologyWebhookUrl,
    event: {
      cursor: topologyId,
      eventId: topologyId,
      type: 'topology.canary',
      body: {
        tenantId: config.tenantId,
        cursor: topologyId,
        eventId: topologyId,
        type: 'topology.canary',
        canary: true,
      },
    },
  };

  return config.topologyMode === 'no-push' ? [watchlist] : [watchlist, topology];
}

async function deliverCanary({ checks, evidence, config, item, options }) {
  const delivery = await deliverWebhook(
    {
      domain: item.domain,
      tenantId: config.tenantId,
      webhookUrl: item.webhookUrl,
      signingSecretRef: `env:${config.signingSecretEnv}`,
      replayWindowSeconds: 300,
    },
    item.event,
    {
      now: options.now,
      requestTimeoutMs: config.requestTimeoutMs,
      fetchImpl: options.fetchImpl,
    },
  );

  const evidenceKey = item.domain === 'watchlist' ? 'watchlistWebhook' : 'topologyWebhook';
  const eventId = item.event?.eventId || item.event?.cursor || 'unknown-event';
  addCheck(
    checks,
    delivery.ok === true,
    `${item.domain} live webhook delivery`,
    delivery.ok
      ? `Vendor endpoint accepted ${item.domain} canary.`
      : delivery.reason || `Vendor endpoint rejected ${item.domain} canary.`,
  );
  evidence[evidenceKey] = delivery.ok
    ? `${item.domain} live webhook accepted status=${delivery.statusCode || 202} tenant=${config.tenantId} eventId=${eventId} url=${item.webhookUrl}`
    : `${item.domain} live webhook failed: ${delivery.reason || 'unknown'}`;
}

export async function runWebhookLiveCanary(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const env = options.env || process.env;
  const checks = [];
  const evidence = {};
  const signingSecret = String(env[config.signingSecretEnv] || '').trim();

  addCheck(
    checks,
    Boolean(signingSecret),
    'signing secret configured',
    `${config.signingSecretEnv} must be set in the operator environment. Do not pass the secret on the command line.`,
  );
  addCheck(
    checks,
    config.topologyMode === 'push' || config.topologyMode === 'no-push',
    'topology mode valid',
    'Topology mode must be push or no-push.',
  );
  if (!checks.every((check) => check.ok)) {
    return {
      suite: 'vendor-webhook-live-canary',
      ok: false,
      checks,
      failed: checks.filter((check) => !check.ok),
      evidence,
    };
  }

  await withCanaryEnvironment(config, env, async () => {
    for (const item of canaryEvents(config)) {
      await deliverCanary({ checks, evidence, config, item, options });
    }
  });

  if (config.topologyMode === 'no-push') {
    addCheck(
      checks,
      true,
      'topology webhook delivery not required',
      'Topology mode no-push records that topology uses snapshot/delta pull instead of webhook delivery.',
    );
    evidence.topologyWebhook = `not-required: topology mode no-push tenant=${config.tenantId}`;
  }

  const failed = checks.filter((check) => !check.ok);
  return {
    suite: 'vendor-webhook-live-canary',
    ok: failed.length === 0,
    checks,
    failed,
    evidence,
  };
}

function parseArgs(argv) {
  const options = { json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--tenant-id') options.tenantId = argv[++index];
    if (arg === '--watchlist-webhook-url') options.watchlistWebhookUrl = argv[++index];
    if (arg === '--topology-webhook-url') options.topologyWebhookUrl = argv[++index];
    if (arg === '--topology-mode') options.topologyMode = argv[++index];
    if (arg === '--allowlist-base-url') options.allowlistBaseUrl = argv[++index];
    if (arg === '--signing-secret-env') options.signingSecretEnv = argv[++index];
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
  console.log(`EVIDENCE ${JSON.stringify(result.evidence)}`);
}

export function exitCodeForResult(result) {
  return result?.ok ? 0 : 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await runWebhookLiveCanary(options);
  printResult(result, options);
  process.exitCode = exitCodeForResult(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`vendor-webhook-live-canary FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}

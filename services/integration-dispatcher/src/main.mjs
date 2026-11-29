import http from 'node:http';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import {
  assertSubscriptionConfigLoaded,
  ensureDeliveryStateIndexes,
  parseNumber,
  probeState,
  processSubscription,
  resolveAiServiceDeploymentMode,
} from './lib.mjs';
import { createInternalRpcClient } from './rpc-client.mjs';

const pollMs = parseNumber(process.env.INTEGRATION_DISPATCHER_POLL_MS, 1000);
const aiDeploymentMode = resolveAiServiceDeploymentMode(process.env.AI_SERVICE_DEPLOYMENT_MODE);
const httpPort = parseNumber(process.env.INTEGRATION_DISPATCHER_HTTP_PORT, 4012);
const maxRetryWindowMs = parseNumber(process.env.INTEGRATION_DISPATCHER_MAX_RETRY_AGE_MS, 86400000);
const maxAttempts = parseNumber(process.env.INTEGRATION_DISPATCHER_MAX_ATTEMPTS, 20);
// ponytail: a wall-clock stall detector, not a model of how long a poll may legitimately take.
// One poll is bounded (every webhook POST and every RPC carries its own timeout), but a poll over
// many subscriptions that are all timing out can be slow, so the default is deliberately far
// above any plausible honest poll. Lower it per environment if a wedged loop must be caught faster.
const livenessStallMs = parseNumber(
  process.env.INTEGRATION_DISPATCHER_LIVENESS_STALL_MS,
  Math.max(pollMs * 20, 300000),
);
const retryScheduleMs = [0, 1000, 5000, 30000, 300000, 1800000, 21600000];
const clean = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const integrationMongoFile = clean(process.env.INTEGRATIONS_MONGO_URI_FILE);
const mongoUri = integrationMongoFile
  ? clean(readFileSync(integrationMongoFile, 'utf8'))
  : clean(process.env.INTEGRATIONS_MONGO_URI);
if (!mongoUri && clean(process.env.NODE_ENV)?.toLowerCase() === 'production') {
  throw new Error(
    'Integration Dispatcher Mongo authority is missing. Set INTEGRATIONS_MONGO_URI_FILE or INTEGRATIONS_MONGO_URI.',
  );
}
const resolvedMongoUri = mongoUri || 'mongodb://mongo:27017/veyviz_prod_integrations';
const mongoDb =
  clean(process.env.INTEGRATIONS_MONGO_DB) ||
  (() => {
    try {
      return clean(new URL(resolvedMongoUri).pathname.replace(/^\/+/, '').split('/')[0]);
    } catch {
      return undefined;
    }
  })() ||
  'veyviz_prod_integrations';
const watchlistRedisUrl =
  process.env.WATCHLIST_REDIS_URL || process.env.REDIS_URL || 'redis://localhost:6379/1';
const watchlistChangeStream =
  process.env.WATCHLIST_CHANGE_STREAM ||
  process.env.WATCHLIST_UPLOAD_STREAM ||
  'watchlist:change:stream';
const requestTimeoutMs = parseNumber(process.env.INTEGRATION_DISPATCHER_REQUEST_TIMEOUT_MS, 5000);
const rpcTimeoutMs = parseNumber(process.env.INTEGRATION_DISPATCHER_RPC_TIMEOUT_MS, 5000);
const configTtlMs = parseNumber(process.env.INTEGRATION_DISPATCHER_CONFIG_TTL_MS, 30000);

// Subscription config is owned by device-identity (Postgres). The dispatcher used to read a Mongo
// collection in its own database that nothing ever writes, so every configured sync webhook saved
// successfully and never delivered.
const deviceIdentityRpc = createInternalRpcClient({
  serviceLabel: 'device identity service',
  hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
  portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
  tlsEnvKeys: ['DEVICE_IDENTITY_SERVICE_TLS_ENABLED'],
  tokenEnvKey: 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
  defaultHost: 'device-identity-service',
  defaultPort: 7012,
  timeoutMs: rpcTimeoutMs,
});
// Topology owns its durable sync outbox in its own database; cross-database access is denied, so
// push has to pull from the owner.
const topologyRpc = createInternalRpcClient({
  serviceLabel: 'topology service',
  hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
  portEnvKeys: ['TOPOLOGY_SERVICE_PORT'],
  tlsEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED'],
  tokenEnvKey: 'INTERNAL_SERVICE_TOKEN',
  defaultHost: 'topology-service',
  defaultPort: 7001,
  timeoutMs: rpcTimeoutMs,
});

const status = {
  startedAt: new Date().toISOString(),
  lastPollAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureReason: null,
  failureSeq: 0,
  firstPollCompletedAt: null,
  lastProcessedSubscription: null,
  lastDeliveredEvent: null,
  configLoadedAt: null,
  configSubscriptions: 0,
  configStaleReason: null,
  configStaleSince: null,
  healthy: true,
};

let cachedSubscriptions = [];
let cachedSubscriptionsAt = 0;

/**
 * Config is cached for one TTL and, on RPC failure, the last-good config keeps being used: a
 * device-identity blip must not stop delivering. Stated consequence: a subscription disabled in the
 * admin UI can keep delivering for up to one TTL (default 30 s).
 */
async function loadSubscriptions(nowMs) {
  if (aiDeploymentMode === 'on_premise') {
    status.configLoadedAt = new Date(nowMs).toISOString();
    status.configSubscriptions = 0;
    return [];
  }
  if (cachedSubscriptionsAt && nowMs - cachedSubscriptionsAt < configTtlMs) {
    return cachedSubscriptions;
  }
  try {
    const result = await deviceIdentityRpc.send('integration.subscriptions.list-enabled', {
      domains: ['watchlist', 'topology'],
    });
    // A payload that is not a list is an owner that did not answer the question, not an
    // owner saying "no subscriptions". Reading it as an empty list silently stopped every
    // delivery AND cleared the staleness markers below, so /health reported a healthy
    // dispatcher with 0 configured subscriptions. Treated as a refresh failure instead:
    // the last-good config keeps delivering and the staleness reason stays visible.
    if (!Array.isArray(result?.data)) {
      throw new Error('integration subscription list response was not an array');
    }
    cachedSubscriptions = result.data;
    cachedSubscriptionsAt = nowMs;
    status.configLoadedAt = new Date(nowMs).toISOString();
    status.configSubscriptions = cachedSubscriptions.length;
    status.configStaleReason = null;
    status.configStaleSince = null;
  } catch (error) {
    status.configStaleReason = error instanceof Error ? error.message : String(error);
    status.configStaleSince = status.configStaleSince ?? new Date(nowMs).toISOString();
    console.warn(`integration subscription config refresh failed: ${status.configStaleReason}`);
  }
  return cachedSubscriptions;
}

async function connectMongo() {
  await mongoose.connect(resolvedMongoUri, {
    dbName: mongoDb,
  });
  return mongoose.connection.db;
}

/**
 * `/livez` and `/readyz` exist so the Helm probes can be pointed at the question each one is
 * actually asking; the exact chart change is written down in this service's README. Until that
 * lands `/` is still both probes, so it answers `live && ready` — never `status.healthy`, because
 * that flag goes false when a CUSTOMER's webhook fails and restarting this pod cannot fix that.
 */
function startHealthServer() {
  const server = http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    const probe = probeState(status, { livenessStallMs });
    const ok =
      path === '/livez' ? probe.live : path === '/readyz' ? probe.ready : probe.live && probe.ready;
    res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        {
          ok,
          probe: path,
          live: probe.live,
          ready: probe.ready,
          notReadyReason: probe.reason,
          stalledForMs: probe.stalledForMs,
          pollMs,
          livenessStallMs,
          requestTimeoutMs,
          configTtlMs,
          // `healthy` means "the last poll delivered with no failure". It is a delivery signal for
          // operators and alerting, not a probe answer.
          ...status,
        },
        null,
        2,
      ),
    );
  });
  server.listen(httpPort, '0.0.0.0');
}

async function runOnce(db, redis) {
  // Retry and dead-letter gating now lives in the dispatcher-owned delivery state, checked per
  // subscription inside processSubscription — the config feed carries enabled rows only.
  const subscriptions = await loadSubscriptions(Date.now());
  assertSubscriptionConfigLoaded(status);

  for (const subscription of subscriptions) {
    await processSubscription(db, redis, subscription, {
      aiDeploymentMode,
      maxAttempts,
      maxRetryWindowMs,
      requestTimeoutMs,
      status,
      watchlistChangeStream,
      topologySyncChanges: (payload) => topologyRpc.send('topology.sync.changes', payload),
      acquireTopologyWebhookDelivery: async (selected) => {
        if (requestTimeoutMs > 60000) throw new Error('topology webhook timeout exceeds transport lease window');
        const lease = await deviceIdentityRpc.send('integration.subscriptions.topology-delivery.acquire', {
          tenantId: selected.tenantId, clientId: selected.clientId, body: { updatedAt: selected.updatedAt, domain: selected.domain },
        });
        if (!lease) return null;
        if (typeof lease.id !== 'string' || typeof lease.expiresAt !== 'string')
          throw new Error('topology transport lease is unavailable');
        return { expiresAt: lease.expiresAt, release: () =>
          deviceIdentityRpc.send('integration.subscriptions.topology-delivery.release', {
            tenantId: selected.tenantId, clientId: selected.clientId, body: { leaseId: lease.id, domain: selected.domain },
          }) };
      },
      reportDeliveryState: (subscriptionRow, deliveryState) =>
        deviceIdentityRpc.send('integration.subscriptions.report-delivery-state', {
          tenantId: subscriptionRow.tenantId,
          clientId: subscriptionRow.clientId,
          domain: subscriptionRow.domain,
          body: deliveryState,
        }),
    });
  }

  if (subscriptions.length === 0) {
    status.healthy = true;
  }
}

async function main() {
  const db = await connectMongo();
  await ensureDeliveryStateIndexes(db);
  const redis = new Redis(watchlistRedisUrl, { lazyConnect: true });
  await redis.connect();
  startHealthServer();

  while (true) {
    status.lastPollAt = new Date().toISOString();
    // Snapshot the failure count, not lastFailureReason. lastFailureReason is a durable
    // diagnostic that nothing ever clears, so gating recovery on it left `healthy` false
    // permanently after the first blip. The counter answers the question actually being
    // asked: did anything fail during THIS poll. `healthy` is now a reported delivery signal
    // only - the probes are answered by probeState, which never reads it.
    const failuresBeforePoll = Number(status.failureSeq || 0);
    try {
      await runOnce(db, redis);
      status.firstPollCompletedAt = status.firstPollCompletedAt ?? new Date().toISOString();
      if (Number(status.failureSeq || 0) === failuresBeforePoll) {
        status.healthy = true;
      }
    } catch (error) {
      status.lastFailureAt = new Date().toISOString();
      status.lastFailureReason =
        error instanceof Error ? error.stack || error.message : String(error);
      status.healthy = false;
      console.error(status.lastFailureReason);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

main().catch((error) => {
  status.lastFailureAt = new Date().toISOString();
  status.lastFailureReason = error instanceof Error ? error.stack || error.message : String(error);
  status.healthy = false;
  console.error(status.lastFailureReason);
  process.exit(1);
});

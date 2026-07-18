import http from 'node:http';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import { parseNumber, processSubscription } from './lib.mjs';

const pollMs = parseNumber(process.env.INTEGRATION_DISPATCHER_POLL_MS, 1000);
const httpPort = parseNumber(process.env.INTEGRATION_DISPATCHER_HTTP_PORT, 4012);
const maxRetryWindowMs = parseNumber(process.env.INTEGRATION_DISPATCHER_MAX_RETRY_AGE_MS, 86400000);
const maxAttempts = parseNumber(process.env.INTEGRATION_DISPATCHER_MAX_ATTEMPTS, 20);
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

const status = {
  startedAt: new Date().toISOString(),
  lastPollAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureReason: null,
  lastProcessedSubscription: null,
  lastDeliveredEvent: null,
  healthy: true,
};

async function connectMongo() {
  await mongoose.connect(resolvedMongoUri, {
    dbName: mongoDb,
  });
  return mongoose.connection.db;
}

function startHealthServer() {
  const server = http.createServer((_req, res) => {
    res.writeHead(status.healthy ? 200 : 503, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        {
          ok: status.healthy,
          pollMs,
          requestTimeoutMs,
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
  const subscriptions = await db
    .collection('integration_subscriptions')
    .find({
      enabled: true,
      $and: [
        {
          $or: [
            { nextRetryAt: { $exists: false } },
            { nextRetryAt: null },
            { nextRetryAt: { $lte: new Date() } },
          ],
        },
        {
          $or: [{ deadLetteredAt: { $exists: false } }, { deadLetteredAt: null }],
        },
      ],
    })
    .sort({ tenantId: 1, clientId: 1, domain: 1 })
    .toArray();

  for (const subscription of subscriptions) {
    await processSubscription(db, redis, subscription, {
      maxAttempts,
      maxRetryWindowMs,
      requestTimeoutMs,
      status,
      watchlistChangeStream,
    });
  }

  if (subscriptions.length === 0) {
    status.healthy = true;
  }
}

async function main() {
  const db = await connectMongo();
  const redis = new Redis(watchlistRedisUrl, { lazyConnect: true });
  await redis.connect();
  startHealthServer();

  while (true) {
    status.lastPollAt = new Date().toISOString();
    try {
      await runOnce(db, redis);
      if (!status.lastFailureReason) {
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

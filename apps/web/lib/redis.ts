import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const globalForRedis = global as unknown as {
  redis?: Redis;
  redisErrorHandledClients?: WeakSet<Redis>;
};
const isProduction = process.env.NODE_ENV === 'production';

function createRedisClient() {
  const client = new Redis(redisUrl, {
    // Keep local/dev flows tolerant of missing Redis, but allow production auth/session
    // writes to connect and queue normally so OAuth callbacks do not fail on first use.
    lazyConnect: !isProduction,
    enableOfflineQueue: isProduction,
    maxRetriesPerRequest: isProduction ? null : 1,
    retryStrategy(attempt) {
      const maxAttempts = isProduction ? 5 : 2;
      if (attempt > maxAttempts) {
        return null;
      }
      return Math.min(attempt * 200, 1000);
    },
  });

  if (!globalForRedis.redisErrorHandledClients) {
    globalForRedis.redisErrorHandledClients = new WeakSet<Redis>();
  }

  if (!globalForRedis.redisErrorHandledClients.has(client)) {
    client.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[redis] connection unavailable: ${message}`);
    });
    globalForRedis.redisErrorHandledClients.add(client);
  }

  return client;
}

function shouldRefreshClient(client?: Redis) {
  return !client || client.status === 'end';
}

export function getRedis(forceRefresh = false): Redis {
  if (forceRefresh || shouldRefreshClient(globalForRedis.redis)) {
    globalForRedis.redis = createRedisClient();
  }
  return globalForRedis.redis as Redis;
}

export const redis = getRedis();

if (process.env.NODE_ENV !== 'production') {
  globalForRedis.redis = redis;
}

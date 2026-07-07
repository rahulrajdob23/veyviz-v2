import Redis from 'ioredis';
import { existsSync, readFileSync } from 'node:fs';

const authRedisUrl = resolveAuthRedisUrl();

const globalForAuthRedis = global as unknown as {
  authRedis?: Redis;
  authRedisErrorHandledClients?: WeakSet<Redis>;
};
const isProduction = process.env.NODE_ENV === 'production';

function createAuthRedisClient() {
  const client = new Redis(authRedisUrl, {
    // Auth Redis is critical in production: let OAuth callbacks queue while the
    // client reconnects, but keep local/dev failures short and visible.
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

  if (!globalForAuthRedis.authRedisErrorHandledClients) {
    globalForAuthRedis.authRedisErrorHandledClients = new WeakSet<Redis>();
  }

  if (!globalForAuthRedis.authRedisErrorHandledClients.has(client)) {
    client.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[auth-redis] connection unavailable: ${message}`);
    });
    globalForAuthRedis.authRedisErrorHandledClients.add(client);
  }

  return client;
}

function shouldRefreshClient(client?: Redis) {
  return !client || client.status === 'end';
}

export function getAuthRedis(forceRefresh = false): Redis {
  if (forceRefresh || shouldRefreshClient(globalForAuthRedis.authRedis)) {
    globalForAuthRedis.authRedis = createAuthRedisClient();
  }
  return globalForAuthRedis.authRedis as Redis;
}

export const authRedis = getAuthRedis();

if (process.env.NODE_ENV !== 'production') {
  globalForAuthRedis.authRedis = authRedis;
}

function resolveAuthRedisUrl(): string {
  return (
    readFirstEnvFileValue('AUTH_REDIS_URL_FILE', 'REDIS_AUTH_URL_FILE') ||
    process.env.AUTH_REDIS_URL ||
    process.env.REDIS_AUTH_URL ||
    process.env.REDIS_URL ||
    'redis://localhost:6379'
  );
}

function readFirstEnvFileValue(...keys: string[]) {
  for (const key of keys) {
    const filePath = process.env[key]?.trim();
    if (!filePath || !existsSync(filePath)) {
      continue;
    }
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

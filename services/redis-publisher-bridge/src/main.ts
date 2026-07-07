import Redis from 'ioredis';
import { createInternalTcpClient } from './internal-tcp-client';
import { RedisPublisherAclSync, type RedisAclClient } from './redis-publisher-acl-sync';
import {
  RedisPublisherRuntimeRegistryClient,
  type RedisPublisherRuntimeRegistry,
} from './redis-publisher-runtime-registry-client';
import {
  RedisPublisherWorker,
  type RedisPublisherWorkerRedisClient,
} from './redis-publisher-worker';
import { parseBridgeConfig } from './runtime-config';

let shuttingDown = false;

function asWorkerRedisClient(redis: Redis): RedisPublisherWorkerRedisClient {
  return {
    xread: (...args) => redis.xread(...(args as [never, ...never[]])),
    xadd: (...args) => redis.xadd(...(args as [never, ...never[]])),
  };
}

function asAclClient(redis: Redis): RedisAclClient {
  return {
    call: (...args) => redis.call(...(args as [never, ...never[]])),
  };
}

function parseInternalServiceTlsEnabled(): boolean {
  const raw = process.env.INTERNAL_SERVICE_TLS_ENABLED?.trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const config = parseBridgeConfig();
  const gatewayRedis = new Redis(config.gatewayUrl, { lazyConnect: true });
  const internalRedis = new Redis(config.internalUrl, { lazyConnect: true });
  const analyticsRedis =
    config.analyticsUrl === config.internalUrl
      ? internalRedis
      : new Redis(config.analyticsUrl, { lazyConnect: true });
  const deadLetterRedis =
    config.deadLetterUrl === config.internalUrl
      ? internalRedis
      : config.deadLetterUrl === config.analyticsUrl
        ? analyticsRedis
      : new Redis(config.deadLetterUrl, { lazyConnect: true });

  process.once('SIGTERM', () => {
    shuttingDown = true;
  });
  process.once('SIGINT', () => {
    shuttingDown = true;
  });

  await Promise.all([
    gatewayRedis.connect(),
    internalRedis.connect(),
    analyticsRedis !== internalRedis ? analyticsRedis.connect() : Promise.resolve(),
  ]);
  if (deadLetterRedis !== internalRedis && deadLetterRedis !== analyticsRedis) {
    await deadLetterRedis.connect();
  }

  const aclSync = new RedisPublisherAclSync(asAclClient(gatewayRedis));
  let registryClient: RedisPublisherRuntimeRegistryClient | undefined;
  let registry: RedisPublisherRuntimeRegistry = {
    publishers: config.publishers,
    streams: config.streams,
    aclFragment: config.aclFragment,
  };

  if (config.runtimeRegistry.enabled) {
    registryClient = new RedisPublisherRuntimeRegistryClient({
      client: createInternalTcpClient({
        host: config.runtimeRegistry.topologyHost,
        port: config.runtimeRegistry.topologyPort,
        tlsServername: config.runtimeRegistry.topologyHost,
        tlsEnabled: parseInternalServiceTlsEnabled(),
      }),
      internalToken: config.runtimeRegistry.internalToken,
    });
    registry = await registryClient.loadRegistry();
  }

  if (registry.aclFragment) {
    const result = await aclSync.reconcileFragment(registry.aclFragment);
    console.log(JSON.stringify({ event: 'redis_publisher_acl_applied', ...result }));
  }

  const worker = new RedisPublisherWorker({
    gatewayRedis: asWorkerRedisClient(gatewayRedis),
    internalRedis: asWorkerRedisClient(internalRedis),
    analyticsRedis: asWorkerRedisClient(analyticsRedis),
    deadLetterRedis: asWorkerRedisClient(deadLetterRedis),
    publishers: registry.publishers,
    streams: registry.streams,
    blockMs: config.blockMs,
    count: config.count,
  });

  console.log(
    JSON.stringify({
      event: 'redis_publisher_bridge_started',
      streamCount: registry.streams.length,
      publisherCount: registry.publishers.length,
      runtimeRegistryEnabled: config.runtimeRegistry.enabled,
    }),
  );

  let nextRegistryRefreshAt = Date.now() + config.runtimeRegistry.refreshMs;

  async function refreshRuntimeRegistryIfDue(): Promise<void> {
    if (!registryClient || Date.now() < nextRegistryRefreshAt) {
      return;
    }
    nextRegistryRefreshAt = Date.now() + config.runtimeRegistry.refreshMs;
    const refreshed = await registryClient.loadRegistry();
    if (refreshed.aclFragment) {
      const result = await aclSync.reconcileFragment(refreshed.aclFragment);
      console.log(JSON.stringify({ event: 'redis_publisher_acl_refreshed', ...result }));
    }
    worker.updateRegistry(refreshed);
    console.log(
      JSON.stringify({
        event: 'redis_publisher_registry_refreshed',
        streamCount: refreshed.streams.length,
        publisherCount: refreshed.publishers.length,
      }),
    );
  }

  try {
    while (!shuttingDown) {
      await refreshRuntimeRegistryIfDue();
      if (worker.streamCount === 0) {
        console.warn(JSON.stringify({ event: 'redis_publisher_bridge_idle_no_streams' }));
        await sleep(Math.min(5000, config.runtimeRegistry.refreshMs));
        continue;
      }
      const stats = await worker.pollOnce();
      if (stats.accepted || stats.rejected) {
        console.log(JSON.stringify({ event: 'redis_publisher_bridge_poll', ...stats }));
      }
    }
  } finally {
    await Promise.allSettled([
      gatewayRedis.quit(),
      internalRedis.quit(),
      analyticsRedis !== internalRedis ? analyticsRedis.quit() : Promise.resolve(),
      deadLetterRedis !== internalRedis && deadLetterRedis !== analyticsRedis
        ? deadLetterRedis.quit()
        : Promise.resolve(),
    ]);
  }
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      event: 'redis_publisher_bridge_fatal',
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});

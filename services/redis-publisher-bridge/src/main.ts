import Redis from 'ioredis';
import { createInternalTcpClient } from './internal-tcp-client';
import { RedisPublisherAclSync, type RedisAclClient } from './redis-publisher-acl-sync';
import {
  RedisPublisherRuntimeRegistryClient,
  type RedisPublisherRuntimeRegistry,
} from './redis-publisher-runtime-registry-client';
import { RedisPublisherRuntimeRegistryRefresh } from './redis-publisher-runtime-registry-refresh';
import {
  emptyPollStats,
  mergePollStats,
  RedisPublisherWorker,
  type RedisPublisherWorkerGatewayClient,
  type RedisPublisherWorkerRedisClient,
} from './redis-publisher-worker';
import { parseBridgeConfig } from './runtime-config';
import { sanitizeError } from './structured-error';

let shuttingDown = false;

function asWorkerRedisClient(
  redis: Redis,
): RedisPublisherWorkerRedisClient & RedisPublisherWorkerGatewayClient {
  return {
    xadd: (...args) => redis.xadd(...(args as [never, ...never[]])),
    call: (...args) => redis.call(...(args as [never, ...never[]])),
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
  const configuredRegistry: RedisPublisherRuntimeRegistry = {
    publishers: config.publishers,
    streams: config.streams,
    aclFragment: config.aclFragment ?? '',
  };
  let registry = configuredRegistry;
  let runtimeRegistryApplied = false;
  const worker = new RedisPublisherWorker({
    gatewayRedis: asWorkerRedisClient(gatewayRedis),
    internalRedis: asWorkerRedisClient(internalRedis),
    analyticsRedis: asWorkerRedisClient(analyticsRedis),
    deadLetterRedis: asWorkerRedisClient(deadLetterRedis),
    publishers: registry.publishers,
    streams: registry.streams,
    blockMs: config.blockMs,
    count: config.count,
    consumerName: config.consumerName,
    acceptImgStream: config.acceptImgStream,
    acceptMeasurementStream: config.acceptMeasurementStream,
    measurementSourceStartId: config.measurementSourceStartId,
    measurementInternalStartId: config.measurementInternalStartId,
  });
  let registryRefresh:
    | RedisPublisherRuntimeRegistryRefresh<{
        appliedUsers: number;
        disabledUsers: number;
      }>
    | undefined;

  if (config.runtimeRegistry.enabled) {
    const registryClient = new RedisPublisherRuntimeRegistryClient({
      client: createInternalTcpClient({
        host: config.runtimeRegistry.lifecycleHost,
        port: config.runtimeRegistry.lifecyclePort,
        tlsServername: config.runtimeRegistry.lifecycleHost,
        tlsEnabled: parseInternalServiceTlsEnabled(),
      }),
      internalToken: config.runtimeRegistry.internalToken,
    });
    registryRefresh = new RedisPublisherRuntimeRegistryRefresh({
      loader: registryClient,
      initialRegistry: configuredRegistry,
      refreshMs: config.runtimeRegistry.refreshMs,
      applyRegistry: async (refreshed) => {
        // Stage, reconcile, commit — in that order, and never collapsed into one call.
        // Groups first because the ACL is what lets a vendor write, and a consumer group
        // created at `$` after that point skips everything written in between. The commit
        // last because a throw anywhere above leaves the refresh reporting the old registry
        // as retained, and the worker has to actually still be running it.
        await worker.stageRegistry(refreshed);
        const applied = await aclSync.reconcileFragment(refreshed.aclFragment);
        worker.commitRegistry(refreshed);
        return applied;
      },
    });

    const initialRefresh = await registryRefresh.refreshIfDue();
    if (initialRefresh.status === 'refreshed') {
      registry = initialRefresh.registry;
      runtimeRegistryApplied = true;
      console.log(
        JSON.stringify({
          event: 'redis_publisher_acl_applied',
          revision: registry.revision,
          ...initialRefresh.applyResult,
        }),
      );
    } else if (initialRefresh.status === 'failed') {
      console.error(
        JSON.stringify({
          event: 'redis_publisher_registry_refresh_failed',
          phase: 'startup',
          stage: initialRefresh.stage,
          consecutiveFailures: initialRefresh.consecutiveFailures,
          retryMs: initialRefresh.retryMs,
          retainedRevision: registry.revision,
          retainedStreamCount: registry.streams.length,
          retainedPublisherCount: registry.publishers.length,
          error: sanitizeError(initialRefresh.error),
        }),
      );
    }
  }

  if (!runtimeRegistryApplied && registry.aclFragment) {
    // Same order as the refresh path: the group has to exist before the ACL admits a writer.
    await worker.ensureGroups();
    const result = await aclSync.reconcileFragment(registry.aclFragment);
    console.log(
      JSON.stringify({
        event: 'redis_publisher_acl_applied',
        revision: registry.revision,
        ...result,
      }),
    );
  }

  console.log(
    JSON.stringify({
      event: 'redis_publisher_bridge_started',
      streamCount: registry.streams.length,
      publisherCount: registry.publishers.length,
      runtimeRegistryEnabled: config.runtimeRegistry.enabled,
    }),
  );

  let pollTotals = emptyPollStats();
  let pollTotalsSince = Date.now();

  function flushPollTotalsIfDue(force = false): void {
    const elapsedMs = Date.now() - pollTotalsSince;
    if (!force && elapsedMs < config.pollLogIntervalMs) {
      return;
    }
    if (pollTotals.accepted || pollTotals.rejected) {
      console.log(
        JSON.stringify({
          event: 'redis_publisher_bridge_poll',
          windowMs: elapsedMs,
          ...pollTotals,
        }),
      );
    }
    pollTotals = emptyPollStats();
    pollTotalsSince = Date.now();
  }

  async function refreshRuntimeRegistryIfDue(): Promise<void> {
    if (!registryRefresh) {
      return;
    }
    const refresh = await registryRefresh.refreshIfDue();
    if (refresh.status === 'not_due') {
      return;
    }
    if (refresh.status === 'failed') {
      const retained = registryRefresh.currentRegistry;
      console.error(
        JSON.stringify({
          event: 'redis_publisher_registry_refresh_failed',
          phase: 'periodic',
          stage: refresh.stage,
          consecutiveFailures: refresh.consecutiveFailures,
          retryMs: refresh.retryMs,
          retainedRevision: retained.revision,
          retainedStreamCount: retained.streams.length,
          retainedPublisherCount: retained.publishers.length,
          error: sanitizeError(refresh.error),
        }),
      );
      return;
    }

    registry = refresh.registry;
    console.log(
      JSON.stringify({
        event: 'redis_publisher_acl_refreshed',
        revision: registry.revision,
        ...refresh.applyResult,
      }),
    );
    console.log(
      JSON.stringify({
        event: 'redis_publisher_registry_refreshed',
        revision: registry.revision,
        streamCount: registry.streams.length,
        publisherCount: registry.publishers.length,
      }),
    );
  }

  try {
    while (!shuttingDown) {
      await refreshRuntimeRegistryIfDue();
      if (worker.streamCount === 0) {
        console.warn(JSON.stringify({ event: 'redis_publisher_bridge_idle_no_streams' }));
        const registryWaitMs = registryRefresh?.msUntilNextAttempt();
        await sleep(
          Math.max(
            1,
            Math.min(5000, config.runtimeRegistry.refreshMs, registryWaitMs ?? Number.MAX_VALUE),
          ),
        );
        continue;
      }
      mergePollStats(pollTotals, await worker.pollOnce());
      flushPollTotalsIfDue();
    }
    flushPollTotalsIfDue(true);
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
      error: sanitizeError(error),
    }),
  );
  process.exit(1);
});

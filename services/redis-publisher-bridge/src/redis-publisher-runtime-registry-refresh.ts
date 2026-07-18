import type { RedisPublisherRuntimeRegistry } from './redis-publisher-runtime-registry-client';

export type RedisPublisherRuntimeRegistryLoader = {
  loadRegistry: () => Promise<RedisPublisherRuntimeRegistry>;
};

export type RedisPublisherRuntimeRegistryRefreshResult<TApplyResult> =
  | { status: 'not_due' }
  | {
      status: 'refreshed';
      registry: RedisPublisherRuntimeRegistry;
      applyResult: TApplyResult;
    }
  | {
      status: 'failed';
      stage: 'load' | 'apply';
      error: unknown;
      consecutiveFailures: number;
      retryMs: number;
    };

export type RedisPublisherRuntimeRegistryRefreshOptions<TApplyResult> = {
  loader: RedisPublisherRuntimeRegistryLoader;
  initialRegistry: RedisPublisherRuntimeRegistry;
  refreshMs: number;
  applyRegistry: (registry: RedisPublisherRuntimeRegistry) => Promise<TApplyResult>;
  retryBaseMs?: number;
  retryMaxMs?: number;
  now?: () => number;
};

const DEFAULT_RETRY_BASE_MS = 1000;

export class RedisPublisherRuntimeRegistryRefresh<TApplyResult> {
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly now: () => number;
  private current: RedisPublisherRuntimeRegistry;
  private consecutiveFailures = 0;
  private nextAttemptAt: number;

  constructor(private readonly options: RedisPublisherRuntimeRegistryRefreshOptions<TApplyResult>) {
    this.current = options.initialRegistry;
    this.retryBaseMs = Math.min(options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS, options.refreshMs);
    this.retryMaxMs = options.retryMaxMs ?? options.refreshMs;
    this.now = options.now ?? Date.now;
    this.nextAttemptAt = this.now();
  }

  get currentRegistry(): RedisPublisherRuntimeRegistry {
    return this.current;
  }

  msUntilNextAttempt(): number {
    return Math.max(0, this.nextAttemptAt - this.now());
  }

  async refreshIfDue(): Promise<RedisPublisherRuntimeRegistryRefreshResult<TApplyResult>> {
    if (this.now() < this.nextAttemptAt) {
      return { status: 'not_due' };
    }

    let stage: 'load' | 'apply' = 'load';
    try {
      const registry = await this.options.loader.loadRegistry();
      stage = 'apply';
      const applyResult = await this.options.applyRegistry(registry);
      this.current = registry;
      this.consecutiveFailures = 0;
      this.nextAttemptAt = this.now() + this.options.refreshMs;
      return { status: 'refreshed', registry, applyResult };
    } catch (error) {
      this.consecutiveFailures += 1;
      const exponent = Math.min(this.consecutiveFailures - 1, 30);
      const retryMs = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** exponent);
      this.nextAttemptAt = this.now() + retryMs;
      return {
        status: 'failed',
        stage,
        error,
        consecutiveFailures: this.consecutiveFailures,
        retryMs,
      };
    }
  }
}

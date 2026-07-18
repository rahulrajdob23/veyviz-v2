import { firstValueFrom, type Observable } from 'rxjs';
import type { RegisteredRedisPublisher } from './redis-publisher-bridge';
import { buildTenantStreamKeys, parsePublisherRegistry } from './runtime-config';

export type RedisPublisherRuntimeRegistry = {
  publishers: RegisteredRedisPublisher[];
  streams: string[];
  aclFragment: string;
  revision?: string;
};

export type RedisPublisherRuntimeRegistryRpcClient = {
  send: (pattern: Record<string, string>, payload: Record<string, unknown>) => Observable<unknown>;
};

export type RedisPublisherRuntimeRegistryClientOptions = {
  client: RedisPublisherRuntimeRegistryRpcClient;
  internalToken: string;
};

export class RedisPublisherRuntimeRegistryClient {
  constructor(private readonly options: RedisPublisherRuntimeRegistryClientOptions) {}

  async loadRegistry(): Promise<RedisPublisherRuntimeRegistry> {
    const response = await firstValueFrom(
      this.options.client.send(
        { cmd: 'redis-publisher-access.runtime-registry' },
        { internalToken: this.options.internalToken },
      ),
    );
    return normalizeRegistryResponse(response);
  }
}

function normalizeRegistryResponse(response: unknown): RedisPublisherRuntimeRegistry {
  if (!response || typeof response !== 'object') {
    throw new Error('runtime registry response must be an object');
  }
  const data = (response as { data?: unknown }).data;
  if (!data || typeof data !== 'object') {
    throw new Error('runtime registry response data is required');
  }
  const record = data as Record<string, unknown>;
  const publishers = parsePublisherRegistry(JSON.stringify(record.publishers ?? []));
  if (typeof record.aclFragment !== 'string') {
    throw new Error('runtime registry ACL fragment is required');
  }
  const revision =
    typeof record.revision === 'string' && /^[a-f0-9]{64}$/.test(record.revision)
      ? record.revision
      : undefined;

  return {
    publishers,
    streams: buildTenantStreamKeys(publishers),
    aclFragment: record.aclFragment,
    revision,
  };
}

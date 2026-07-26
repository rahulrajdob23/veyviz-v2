import {
  RedisPublisherBridge,
  type BridgeDeadLetter,
  type BridgeForwardedEvent,
  type RedisPublisherBridgeRejectReason,
  type RegisteredRedisPublisher,
} from './redis-publisher-bridge';

export type RedisPublisherWorkerRedisClient = {
  xread: (...args: unknown[]) => Promise<unknown[] | null>;
  xadd: (...args: unknown[]) => Promise<unknown>;
};

export type RedisPublisherWorkerOptions = {
  gatewayRedis: RedisPublisherWorkerRedisClient;
  internalRedis: RedisPublisherWorkerRedisClient;
  analyticsRedis?: RedisPublisherWorkerRedisClient;
  deadLetterRedis: RedisPublisherWorkerRedisClient;
  publishers: RegisteredRedisPublisher[];
  streams: string[];
  blockMs?: number;
  count?: number;
  trimMaxLen?: number;
};

export type RedisPublisherWorkerRegistry = {
  publishers: RegisteredRedisPublisher[];
  streams: string[];
};

/** First rejected message seen for a reason, minus any payload content. */
export type RedisPublisherRejectSample = {
  publisherUsername: string;
  sourceStream: string;
  payloadTenantId?: string;
};

export type RedisPublisherWorkerPollStats = {
  accepted: number;
  rejected: number;
  /** Per-reason reject counts. The dead-letter stream is not read by anything,
   * so without this the operator can only see that messages were rejected. */
  rejectedByReason: Partial<Record<RedisPublisherBridgeRejectReason, number>>;
  rejectSamples: Partial<Record<RedisPublisherBridgeRejectReason, RedisPublisherRejectSample>>;
};

export function emptyPollStats(): RedisPublisherWorkerPollStats {
  return { accepted: 0, rejected: 0, rejectedByReason: {}, rejectSamples: {} };
}

/** Fold one poll into a running total so the bridge logs a summary per interval
 * instead of one line per poll (12.4% of project log volume at ~2 polls/sec). */
export function mergePollStats(
  total: RedisPublisherWorkerPollStats,
  poll: RedisPublisherWorkerPollStats,
): RedisPublisherWorkerPollStats {
  total.accepted += poll.accepted;
  total.rejected += poll.rejected;
  for (const [reason, count] of Object.entries(poll.rejectedByReason) as Array<
    [RedisPublisherBridgeRejectReason, number]
  >) {
    total.rejectedByReason[reason] = (total.rejectedByReason[reason] ?? 0) + count;
    total.rejectSamples[reason] ??= poll.rejectSamples[reason];
  }
  return total;
}

const DEFAULT_BLOCK_MS = 5000;
const DEFAULT_COUNT = 50;
const DEFAULT_TRIM_MAX_LEN = 20000;

function fieldArrayToMap(fields: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function removeInternalGatewayFields(fields: string[]): string[] {
  const sanitized: string[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const key = String(fields[index]);
    if (key === 'publisher_username') {
      continue;
    }
    sanitized.push(key, String(fields[index + 1] ?? ''));
  }
  return sanitized;
}

function normalizeXreadResponse(response: unknown[] | null): Array<{
  streamKey: string;
  entries: Array<{ messageId: string; fields: string[] }>;
}> {
  if (!Array.isArray(response)) {
    return [];
  }

  const streams: Array<{
    streamKey: string;
    entries: Array<{ messageId: string; fields: string[] }>;
  }> = [];

  for (const streamEntry of response) {
    if (!Array.isArray(streamEntry) || streamEntry.length < 2) {
      continue;
    }
    const [streamKey, rawEntries] = streamEntry;
    if (typeof streamKey !== 'string' || !Array.isArray(rawEntries)) {
      continue;
    }

    const entries = rawEntries
      .filter((entry): entry is [string, string[]] => {
        return (
          Array.isArray(entry) &&
          typeof entry[0] === 'string' &&
          Array.isArray(entry[1]) &&
          entry[1].every((field) => typeof field === 'string')
        );
      })
      .map(([messageId, fields]) => ({ messageId, fields }));

    streams.push({ streamKey, entries });
  }

  return streams;
}

export class RedisPublisherWorker {
  private readonly blockMs: number;
  private readonly count: number;
  private readonly trimMaxLen: number;
  private readonly lastIds = new Map<string, string>();
  private streams: string[];
  private bridge: RedisPublisherBridge;

  constructor(private readonly options: RedisPublisherWorkerOptions) {
    this.blockMs = options.blockMs ?? DEFAULT_BLOCK_MS;
    this.count = options.count ?? DEFAULT_COUNT;
    this.trimMaxLen = options.trimMaxLen ?? DEFAULT_TRIM_MAX_LEN;
    this.streams = [...options.streams];
    for (const stream of options.streams) {
      this.lastIds.set(stream, '0-0');
    }

    this.bridge = new RedisPublisherBridge({
      publishers: options.publishers,
      forward: (event) => this.forward(event),
      deadLetter: (entry) => this.deadLetter(entry),
    });
  }

  get streamCount(): number {
    return this.streams.length;
  }

  updateRegistry(registry: RedisPublisherWorkerRegistry): void {
    const nextStreams = new Set(registry.streams);
    for (const stream of registry.streams) {
      if (!this.lastIds.has(stream)) {
        this.lastIds.set(stream, '0-0');
      }
    }
    for (const stream of [...this.lastIds.keys()]) {
      if (!nextStreams.has(stream)) {
        this.lastIds.delete(stream);
      }
    }

    this.streams = [...registry.streams];
    this.bridge = new RedisPublisherBridge({
      publishers: registry.publishers,
      forward: (event) => this.forward(event),
      deadLetter: (entry) => this.deadLetter(entry),
    });
  }

  async pollOnce(): Promise<RedisPublisherWorkerPollStats> {
    const rejectedByReason: RedisPublisherWorkerPollStats['rejectedByReason'] = {};
    const rejectSamples: RedisPublisherWorkerPollStats['rejectSamples'] = {};

    if (this.streams.length === 0) {
      return { accepted: 0, rejected: 0, rejectedByReason, rejectSamples };
    }

    const response = await this.options.gatewayRedis.xread(
      'BLOCK',
      this.blockMs,
      'COUNT',
      this.count,
      'STREAMS',
      ...this.streams,
      ...this.streams.map((stream) => this.lastIds.get(stream) ?? '0-0'),
    );

    let accepted = 0;
    let rejected = 0;

    for (const stream of normalizeXreadResponse(response)) {
      for (const entry of stream.entries) {
        this.lastIds.set(stream.streamKey, entry.messageId);
        const fields = fieldArrayToMap(entry.fields);
        const publisherUsername = fields.publisher_username;
        const result = await this.bridge.processMessage({
          publisherUsername,
          streamKey: stream.streamKey,
          messageId: entry.messageId,
          fields: removeInternalGatewayFields(entry.fields),
        });
        if (result.accepted) {
          accepted += 1;
        } else {
          rejected += 1;
          rejectedByReason[result.reason] = (rejectedByReason[result.reason] ?? 0) + 1;
          rejectSamples[result.reason] ??= {
            publisherUsername: result.detail.publisherUsername || '(missing)',
            sourceStream: result.detail.sourceStreamKey,
            payloadTenantId: result.detail.payloadTenantId,
          };
        }
      }
    }

    return { accepted, rejected, rejectedByReason, rejectSamples };
  }

  private async forward(event: BridgeForwardedEvent): Promise<void> {
    const targetRedis = event.internalStream.startsWith('analytics:')
      ? (this.options.analyticsRedis ?? this.options.internalRedis)
      : this.options.internalRedis;

    await targetRedis.xadd(
      event.internalStream,
      'MAXLEN',
      '~',
      this.trimMaxLen,
      '*',
      'publisher_id',
      event.publisherId,
      'source_stream',
      event.sourceStreamKey,
      'source_message_id',
      event.sourceMessageId,
      ...event.fields,
    );
  }

  private async deadLetter(entry: BridgeDeadLetter): Promise<void> {
    const tenantId = entry.tenantId ?? 'unknown';
    const deadLetterStream = `tenant:${tenantId}:redis-publisher:dead-letter`;
    const fields = [
      'reason',
      entry.reason,
      'publisher_username',
      entry.publisherUsername,
      'source_stream',
      entry.sourceStreamKey,
      'source_message_id',
      entry.sourceMessageId,
    ];

    if (entry.publisherId) {
      fields.push('publisher_id', entry.publisherId);
    }
    if (entry.payloadTenantId) {
      fields.push('payload_tenant_id', entry.payloadTenantId);
    }
    if (entry.internalStream) {
      fields.push('internal_stream', entry.internalStream);
    }
    fields.push('fields_json', JSON.stringify(entry.fields));

    await this.options.deadLetterRedis.xadd(
      deadLetterStream,
      'MAXLEN',
      '~',
      this.trimMaxLen,
      '*',
      ...fields,
    );
  }
}

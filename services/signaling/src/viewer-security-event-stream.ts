import { createHmac, timingSafeEqual } from 'node:crypto';
import type Redis from 'ioredis';
import type { ViewerReaderAuthority } from './viewer-reader-authority.js';
import type { ViewerSecurityEvent } from './viewer-session-types.js';

export type StreamEvent = { streamId: string; event: ViewerSecurityEvent };

export type ViewerSecurityEventStream = {
  ensureGroup(): Promise<void>;
  read(count: number, blockMs: number): Promise<StreamEvent[]>;
  reclaim(count: number, minIdleMs: number): Promise<StreamEvent[]>;
  acknowledge(streamId: string): Promise<void>;
  deadLetter(streamId: string, code: string): Promise<void>;
};

export class RedisViewerSecurityEventStream implements ViewerSecurityEventStream {
  private readonly redisProvider: () => Redis;
  private readonly options: {
    stream?: string;
    group?: string;
    consumer: string;
    deadLetterStream?: string;
  };

  constructor(
    redisProvider: () => Redis,
    options: {
      stream?: string;
      group?: string;
      consumer: string;
      deadLetterStream?: string;
    },
  ) {
    this.redisProvider = redisProvider;
    this.options = options;
  }

  async ensureGroup() {
    try {
      await this.redisProvider().call(
        'XGROUP',
        'CREATE',
        this.stream,
        this.group,
        '0-0',
        'MKSTREAM',
      );
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
  }

  async read(count: number, blockMs: number) {
    const raw = await this.redisProvider().call(
      'XREADGROUP',
      'GROUP',
      this.group,
      this.options.consumer,
      'COUNT',
      bounded(count, 1, 1_000),
      'BLOCK',
      bounded(blockMs, 0, 5_000),
      'STREAMS',
      this.stream,
      '>',
    );
    return parseReadGroup(raw);
  }

  async reclaim(count: number, minIdleMs: number) {
    const raw = await this.redisProvider().call(
      'XAUTOCLAIM',
      this.stream,
      this.group,
      this.options.consumer,
      bounded(minIdleMs, 1_000, 300_000),
      '0-0',
      'COUNT',
      bounded(count, 1, 1_000),
    );
    if (!Array.isArray(raw) || !Array.isArray(raw[1])) return [];
    return parseEntries(raw[1]);
  }

  async acknowledge(streamId: string) {
    await this.redisProvider().call('XACK', this.stream, this.group, streamId);
  }

  async deadLetter(streamId: string, code: string) {
    await this.redisProvider().call(
      'XADD',
      this.options.deadLetterStream ?? `${this.stream}:dead-letter`,
      '*',
      'sourceStreamId',
      streamId,
      'code',
      code,
    );
  }

  private get stream() {
    return this.options.stream ?? 'iam:security-events:v1';
  }

  private get group() {
    return this.options.group ?? 'signaling-live-readers-v1';
  }
}

export class ViewerSecurityEventConsumer {
  private readonly stream: ViewerSecurityEventStream;
  private readonly authority: ViewerReaderAuthority;
  private readonly hmacSecret: string | Buffer;
  private readonly options: {
    count?: number;
    blockMs?: number;
    reclaimIdleMs?: number;
    onAppliedEvent?: (event: ViewerSecurityEvent) => Promise<void>;
  };
  private activeDrain?: Promise<{ received: number; applied: number; rejected: number }>;

  constructor(
    stream: ViewerSecurityEventStream,
    authority: ViewerReaderAuthority,
    hmacSecret: string | Buffer,
    options: {
      count?: number;
      blockMs?: number;
      reclaimIdleMs?: number;
      onAppliedEvent?: (event: ViewerSecurityEvent) => Promise<void>;
    } = {},
  ) {
    this.stream = stream;
    this.authority = authority;
    this.hmacSecret = hmacSecret;
    this.options = options;
    if (Buffer.byteLength(hmacSecret) < 32) {
      throw new Error('viewer security event HMAC secret must contain at least 32 bytes');
    }
  }

  async initialize() {
    await this.stream.ensureGroup();
    this.authority.setSecurityEventStreamHealthy?.(true);
  }

  async drain() {
    if (this.activeDrain) return this.activeDrain;
    const pending = this.drainOnce();
    this.activeDrain = pending;
    try {
      const result = await pending;
      this.authority.setSecurityEventStreamHealthy?.(true);
      return result;
    } catch (error) {
      this.authority.setSecurityEventStreamHealthy?.(false);
      throw error;
    } finally {
      if (this.activeDrain === pending) this.activeDrain = undefined;
    }
  }

  private async drainOnce() {
    const count = bounded(this.options.count ?? 100, 1, 1_000);
    const recovered = await this.stream.reclaim(count, this.options.reclaimIdleMs ?? 1_000);
    const fresh = await this.stream.read(
      Math.max(1, count - recovered.length),
      this.options.blockMs ?? 250,
    );
    const unique = new Map<string, StreamEvent>();
    for (const item of [...recovered, ...fresh]) unique.set(item.streamId, item);
    let applied = 0;
    let rejected = 0;
    for (const item of unique.values()) {
      if (!verifyViewerSecurityEvent(item.event, this.hmacSecret)) {
        await this.stream.deadLetter(item.streamId, 'invalid_event_signature');
        await this.stream.acknowledge(item.streamId);
        rejected += 1;
        continue;
      }
      try {
        const outcome = await this.authority.applySecurityEvent(item.event);
        if (outcome.outcome !== 'stale') await this.options.onAppliedEvent?.(item.event);
        await this.stream.acknowledge(item.streamId);
        applied += 1;
      } catch (error) {
        const owned = error as Error & { status?: unknown; code?: unknown };
        if (
          typeof owned.status === 'number' &&
          owned.status < 500 &&
          typeof owned.code === 'string'
        ) {
          await this.stream.deadLetter(item.streamId, owned.code);
          await this.stream.acknowledge(item.streamId);
          rejected += 1;
          continue;
        }
        throw error;
      }
    }
    return { received: unique.size, applied, rejected };
  }
}

export class ViewerSecurityEventScheduler {
  private readonly consumer: ViewerSecurityEventConsumer;
  private readonly intervalMs: number;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(consumer: ViewerSecurityEventConsumer, intervalMs = 250) {
    this.consumer = consumer;
    this.intervalMs = intervalMs;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), bounded(this.intervalMs, 250, 1_000));
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.consumer.drain();
    } catch {
      // The durable pending entry remains unacknowledged for bounded reclaim.
    } finally {
      this.running = false;
    }
  }
}

export function signViewerSecurityEvent(
  event: Omit<ViewerSecurityEvent, 'signature'>,
  secret: string | Buffer,
) {
  return createHmac('sha256', secret).update(canonicalEvent(event), 'utf8').digest('base64url');
}

export function verifyViewerSecurityEvent(event: ViewerSecurityEvent, secret: string | Buffer) {
  let provided: Buffer;
  try {
    provided = Buffer.from(typeof event.signature === 'string' ? event.signature : '', 'base64url');
  } catch {
    return false;
  }
  const expected = createHmac('sha256', secret).update(canonicalEvent(event), 'utf8').digest();
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function canonicalEvent(event: Omit<ViewerSecurityEvent, 'signature'>) {
  return JSON.stringify({
    eventId: event.eventId,
    type: event.type,
    tenantId: event.tenantId,
    issuedAt: event.issuedAt,
    authzVersion: event.authzVersion,
    ...(event.authorizationChange ? { authorizationChange: event.authorizationChange } : {}),
    ...(event.cameraIds ? { cameraIds: [...event.cameraIds].sort() } : {}),
    ...(event.sidHash ? { sidHash: event.sidHash } : {}),
    ...(event.jtiHash ? { jtiHash: event.jtiHash } : {}),
    ...(event.principalIdHash ? { principalIdHash: event.principalIdHash } : {}),
    reason: event.reason,
  });
}

function parseReadGroup(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const output: StreamEvent[] = [];
  for (const stream of raw) {
    if (Array.isArray(stream) && Array.isArray(stream[1])) output.push(...parseEntries(stream[1]));
  }
  return output;
}

function parseEntries(raw: unknown[]) {
  const output: StreamEvent[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || !Array.isArray(row[1])) continue;
    const fields = new Map<string, string>();
    for (let index = 0; index + 1 < row[1].length; index += 2) {
      fields.set(String(row[1][index]), String(row[1][index + 1]));
    }
    const encoded = fields.get('event');
    if (!encoded) {
      output.push({ streamId: row[0], event: invalidEvent() });
      continue;
    }
    try {
      const event = JSON.parse(encoded) as ViewerSecurityEvent;
      output.push({ streamId: row[0], event });
    } catch {
      output.push({ streamId: row[0], event: invalidEvent() });
    }
  }
  return output;
}

function invalidEvent(): ViewerSecurityEvent {
  return {
    eventId: 'invalid',
    type: 'iam.live-reader.tenant-sessions-revoked.v1',
    tenantId: 'invalid',
    issuedAt: 0,
    authzVersion: 0,
    reason: 'invalid_event',
    signature: '',
  };
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}

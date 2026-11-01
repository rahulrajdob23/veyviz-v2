import type { RedisPublisherAllowedStream, RedisPublisherStatus } from '@veyviz/shared';
import { resolveRedisPublisherGeneration } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_V2_REDIS_STREAM } from '@veyviz/shared/dist/domain/redis-publisher';
import { CanonicalCameraMeasurementFrameV2Schema, MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { createHash } from 'node:crypto';

export type RedisPublisherBridgeRejectReason =
  | 'raw_stream_denied'
  | 'tenant_key_not_allowed'
  | 'payload_tenant_missing'
  | 'payload_tenant_mismatch'
  | 'unknown_publisher'
  | 'publisher_revoked'
  | 'unsupported_stream'
  | 'key_schema_mismatch'
  | 'stream_has_no_consumer'
  | 'invalid_payload_shape';

/**
 * Pack 08 G12: `img:stream` is in `REDIS_PUBLISHER_ALLOWED_STREAMS` and the bridge forwards
 * it to the topology Redis, but no service reads it — the topology occupancy consumer that
 * once did was removed, and a repo-wide search for the name finds only env samples, docs,
 * the shared allow-list and this service's own tests. Forwarding into a void is worse than
 * refusing, because the vendor sees success and the operator sees nothing. Accepting it is
 * therefore off unless someone turns it on, and a rejection is recorded per message.
 */
const CONSUMERLESS_STREAM = 'img:stream';

/**
 * `v1` is the pre-WI-1 key shape `tenant:<tenantId>:<stream>`, where the publisher is
 * whichever name the message claimed in `publisher_username`.
 * `v2` is `tenant:<tenantId>:publisher:<username>:<stream>`, where the publisher is the
 * Redis ACL user that owns the key prefix, so Redis itself refuses a forged attribution.
 */
export type RedisPublisherKeySchema = 'v1' | 'v2';

export type RegisteredRedisPublisher = {
  publisherId: string;
  tenantId: string;
  username: string;
  /** Absent only on legacy operator input; resolved before accepting any message. */
  producerGeneration?: string;
  status: RedisPublisherStatus;
  allowedStreams: RedisPublisherAllowedStream[];
  /** Absent means v1: a publisher registered before WI-1 has not been cut over yet. */
  keySchema?: RedisPublisherKeySchema;
};

/** A v2 message that still carried a `publisher_username` naming somebody else. */
export type IgnoredPublisherClaim = {
  publisherId: string;
  tenantId: string;
  keyPublisherUsername: string;
  claimedPublisherUsername: string;
};

export type BridgeInputMessage = {
  publisherUsername: string;
  streamKey: string;
  messageId: string;
  fields: string[];
};

export type BridgeForwardedEvent = {
  internalStream: RedisPublisherAllowedStream;
  tenantId: string;
  publisherId: string;
  producerGeneration: string;
  sourceStreamKey: string;
  sourceMessageId: string;
  fields: string[];
};

export type BridgeDeadLetter = {
  reason: RedisPublisherBridgeRejectReason;
  /**
   * Provenance, so it is the authenticated identity: for a v2 key the username the key prefix
   * is ACL-scoped to, for v1 the claim, because v1 has no other identity to offer.
   */
  publisherUsername: string;
  /**
   * v2 only, and only when the payload claimed a different name. Kept because a vendor
   * repeatedly naming somebody else is worth seeing, named `untrusted` because it is input.
   */
  claimedPublisherUsernameUntrusted?: string;
  publisherId?: string;
  producerGeneration?: string;
  payloadHash?: string;
  tenantId?: string;
  payloadTenantId?: string;
  internalStream?: string;
  sourceStreamKey: string;
  sourceMessageId: string;
  fields: string[];
};

export type BridgeProcessResult =
  | {
      accepted: true;
      internalStream: RedisPublisherAllowedStream;
    }
  | {
      accepted: false;
      reason: RedisPublisherBridgeRejectReason;
      /** Same record written to the dead-letter stream, so callers can surface why. */
      detail: BridgeDeadLetter;
    };

export type RedisPublisherBridgeOptions = {
  publishers: RegisteredRedisPublisher[];
  forward: (event: BridgeForwardedEvent) => Promise<void>;
  deadLetter: (entry: BridgeDeadLetter) => Promise<void>;
  onIgnoredPublisherClaim?: (claim: IgnoredPublisherClaim) => void;
  /** Default false. Only turn this on once a service actually reads `img:stream`. */
  acceptImgStream?: boolean;
  acceptMeasurementStream?: boolean;
};

const TENANT_STREAM_PREFIX = 'tenant:';
const PUBLISHER_KEY_SEGMENT = 'publisher:';
const TENANT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const PUBLISHER_USERNAME_PATTERN = /^redis_[a-z0-9_]{1,96}$/;

export function producerGenerationOf(publisher: RegisteredRedisPublisher): string {
  return resolveRedisPublisherGeneration(publisher, (value) =>
    createHash('sha256').update(value, 'utf8').digest('hex'),
  );
}

export type ParsedTenantStreamKey = {
  tenantId: string;
  internalStream: RedisPublisherAllowedStream;
  keySchema: RedisPublisherKeySchema;
  /** Only v2 keys carry publisher identity; v1 leaves it to the payload. */
  publisherUsername?: string;
};

/**
 * Absent `keySchema` is v1, so a registry from a lifecycle that predates WI-1 keeps working.
 * Anything else present throws instead of falling back: a v2 publisher whose schema arrives
 * misspelled would otherwise be read as v1, and v1 takes publisher identity from the payload
 * rather than the key — the exact downgrade WI-1 exists to remove. `parsePublisherRegistry`
 * already refuses such a value at ingress; this keeps the exported helper fail-closed for any
 * caller that does not come through it.
 */
export function keySchemaOf(publisher: {
  keySchema?: RedisPublisherKeySchema | null;
}): RedisPublisherKeySchema {
  const { keySchema } = publisher;
  if (keySchema === undefined || keySchema === null) {
    return 'v1';
  }
  if (keySchema !== 'v1' && keySchema !== 'v2') {
    throw new Error(`unsupported publisher keySchema ${String(keySchema)}`);
  }
  return keySchema;
}

export function parseTenantStreamKey(streamKey: string): ParsedTenantStreamKey | null {
  if (!streamKey.startsWith(TENANT_STREAM_PREFIX)) {
    return null;
  }

  const remainder = streamKey.slice(TENANT_STREAM_PREFIX.length);
  const separatorIndex = remainder.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }

  const tenantId = remainder.slice(0, separatorIndex);
  if (!TENANT_ID_PATTERN.test(tenantId)) {
    return null;
  }

  let rest = remainder.slice(separatorIndex + 1);
  let publisherUsername: string | undefined;
  if (rest.startsWith(PUBLISHER_KEY_SEGMENT)) {
    const afterPublisher = rest.slice(PUBLISHER_KEY_SEGMENT.length);
    const usernameEnd = afterPublisher.indexOf(':');
    if (usernameEnd <= 0) {
      return null;
    }
    publisherUsername = afterPublisher.slice(0, usernameEnd);
    if (!PUBLISHER_USERNAME_PATTERN.test(publisherUsername)) {
      return null;
    }
    rest = afterPublisher.slice(usernameEnd + 1);
  }

  const internalStream = rest as RedisPublisherAllowedStream;
  if (!internalStream) {
    return null;
  }

  return publisherUsername
    ? { tenantId, internalStream, keySchema: 'v2', publisherUsername }
    : { tenantId, internalStream, keySchema: 'v1' };
}

function parseFieldMap(fields: string[]): Record<string, string> | null {
  if (fields.length === 0 || fields.length % 2 !== 0) {
    return null;
  }

  const map: Record<string, string> = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1]);
  }
  return map;
}

function parseJsonPayload(fields: string[]): Record<string, unknown> | null {
  const fieldMap = parseFieldMap(fields);
  if (!fieldMap) {
    return null;
  }

  const raw = fieldMap.meta ?? fieldMap.payload ?? fieldMap.data ?? fieldMap.json;
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readPayloadTenantId(payload: Record<string, unknown>): string {
  const value = payload.tenant_id ?? payload.tenantId;
  return typeof value === 'string' ? value.trim() : '';
}

export class RedisPublisherBridge {
  private readonly publishersByUsername = new Map<
    string,
    RegisteredRedisPublisher & { producerGeneration: string }
  >();

  constructor(private readonly options: RedisPublisherBridgeOptions) {
    for (const publisher of options.publishers) {
      this.publishersByUsername.set(publisher.username, {
        ...publisher,
        producerGeneration: producerGenerationOf(publisher),
      });
    }
  }

  async processMessage(message: BridgeInputMessage): Promise<BridgeProcessResult> {
    const parsedStream = parseTenantStreamKey(message.streamKey);
    // v2 takes the publisher from the key prefix, which only that ACL user may write to.
    // v1 has nowhere else to look, so it still trusts the claimed username.
    const publisher =
      parsedStream?.keySchema === 'v2'
        ? this.publishersByUsername.get(parsedStream.publisherUsername ?? '')
        : this.publishersByUsername.get(message.publisherUsername);
    if (!publisher) {
      return this.reject(message, 'unknown_publisher');
    }

    if (publisher.status !== 'active') {
      return this.reject(message, 'publisher_revoked', {
        publisherId: publisher.publisherId,
        tenantId: publisher.tenantId,
      });
    }

    if (!parsedStream) {
      return this.reject(message, 'raw_stream_denied', {
        publisherId: publisher.publisherId,
        tenantId: publisher.tenantId,
      });
    }

    if (parsedStream.keySchema !== keySchemaOf(publisher)) {
      return this.reject(message, 'key_schema_mismatch', {
        publisherId: publisher.publisherId,
        tenantId: publisher.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    if (parsedStream.keySchema === 'v2') {
      this.reportIgnoredPublisherClaim(message, publisher, parsedStream);
    }

    if (parsedStream.tenantId !== publisher.tenantId) {
      return this.reject(message, 'tenant_key_not_allowed', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    if (!publisher.allowedStreams.includes(parsedStream.internalStream)) {
      return this.reject(message, 'unsupported_stream', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }
    const measurement = parsedStream.internalStream === MEASUREMENT_V2_REDIS_STREAM;
    if (measurement && (!this.options.acceptMeasurementStream || parsedStream.keySchema !== 'v2')) {
      return this.reject(message, 'stream_has_no_consumer', { publisherId: publisher.publisherId,
        tenantId: publisher.tenantId, internalStream: parsedStream.internalStream });
    }
    if (measurement && (message.fields.length > 4 || message.fields.length % 2 !== 0 ||
      message.fields.reduce((sum, value) => sum + Buffer.byteLength(value), 0) > MEASUREMENT_V2_LIMITS.maxFrameBytes + 8192 ||
      message.fields.filter((_, index) => index % 2 === 0 && message.fields[index] === 'payload').length !== 1 ||
      message.fields.some((field, index) => index % 2 === 0 && !['payload', 'publisher_username'].includes(field)))) {
      return this.reject(message, 'invalid_payload_shape', { publisherId: publisher.publisherId,
        tenantId: publisher.tenantId, internalStream: parsedStream.internalStream });
    }

    if (parsedStream.internalStream === CONSUMERLESS_STREAM && !this.options.acceptImgStream) {
      return this.reject(message, 'stream_has_no_consumer', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    const payload = parseJsonPayload(message.fields);
    if (!payload) {
      return this.reject(message, 'invalid_payload_shape', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    if (measurement) {
      const frame = CanonicalCameraMeasurementFrameV2Schema.safeParse(payload.frame);
      if (payload.version !== 1 || Object.keys(payload).sort().join(',') !== 'frame,version,workClaim' ||
        !payload.workClaim || typeof payload.workClaim !== 'object' || Array.isArray(payload.workClaim) ||
        Buffer.byteLength(JSON.stringify(payload.workClaim)) > 4096 || !frame.success ||
        Buffer.byteLength(JSON.stringify(frame.data)) > MEASUREMENT_V2_LIMITS.maxFrameBytes)
        return this.reject(message, 'invalid_payload_shape', { publisherId: publisher.publisherId,
          tenantId: publisher.tenantId, internalStream: parsedStream.internalStream });
    }
    const payloadTenantId = measurement ? (payload.frame as { tenantId?: string }).tenantId : readPayloadTenantId(payload);
    if (!payloadTenantId && !measurement) {
      return this.reject(message, 'payload_tenant_missing', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    if (payloadTenantId !== undefined && payloadTenantId !== parsedStream.tenantId) {
      return this.reject(message, 'payload_tenant_mismatch', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        payloadTenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    await this.options.forward({
      internalStream: parsedStream.internalStream,
      tenantId: parsedStream.tenantId,
      publisherId: publisher.publisherId,
      producerGeneration: publisher.producerGeneration,
      sourceStreamKey: message.streamKey,
      sourceMessageId: message.messageId,
      fields: measurement ? ['payload', message.fields[message.fields.indexOf('payload') + 1]] : message.fields,
    });

    return { accepted: true, internalStream: parsedStream.internalStream };
  }

  /**
   * Under v2 the payload's `publisher_username` is ignored input. It is still worth one
   * signal when a vendor keeps sending somebody else's name, so the operator can tell an
   * integration bug from an attempted forgery. De-duplication is the caller's job.
   */
  private reportIgnoredPublisherClaim(
    message: BridgeInputMessage,
    publisher: RegisteredRedisPublisher,
    parsedStream: ParsedTenantStreamKey,
  ): void {
    const claimed = message.publisherUsername?.trim();
    if (!claimed || claimed === publisher.username) {
      return;
    }
    this.options.onIgnoredPublisherClaim?.({
      publisherId: publisher.publisherId,
      tenantId: publisher.tenantId,
      keyPublisherUsername: parsedStream.publisherUsername ?? publisher.username,
      claimedPublisherUsername: claimed,
    });
  }

  /**
   * The dead-letter stream is audit data, so its `publisher_username` has to be an identity
   * somebody was actually authenticated as. Under v2 that is the key prefix — Redis ACL lets
   * only its owner write there — and the payload's claim is ignored input, so recording the
   * claim as provenance would let a v2 key owner file invalid events under a rival's name.
   * The claim is still kept, under a name that says it is untrusted.
   *
   * Re-parsed rather than threaded through nine call sites: `parseTenantStreamKey` is pure,
   * and this is the rejection path, not the forwarding path.
   *
   * v1 is unchanged and must stay unchanged: a v1 key carries no publisher segment, so the
   * claimed username is the only identity that exists. Recording nothing would lose the one
   * clue the operator has about who sent it.
   */
  private async reject(
    message: BridgeInputMessage,
    reason: RedisPublisherBridgeRejectReason,
    context: Partial<BridgeDeadLetter> = {},
  ): Promise<BridgeProcessResult> {
    const parsedStream = parseTenantStreamKey(message.streamKey);
    const keyPublisherUsername =
      parsedStream?.keySchema === 'v2' ? parsedStream.publisherUsername : undefined;
    const claimed = message.publisherUsername;
    const entry: BridgeDeadLetter = {
      reason,
      publisherUsername: keyPublisherUsername ?? claimed,
      ...(keyPublisherUsername && claimed && claimed !== keyPublisherUsername
        ? { claimedPublisherUsernameUntrusted: claimed }
        : {}),
      sourceStreamKey: message.streamKey,
      sourceMessageId: message.messageId,
      fields: message.fields,
      ...context,
    };
    if (parsedStream?.internalStream === MEASUREMENT_V2_REDIS_STREAM) {
      const publisher = this.publishersByUsername.get(keyPublisherUsername ?? '');
      const hash = createHash('sha256');
      for (const field of message.fields) hash.update(`${Buffer.byteLength(field)}:`).update(field);
      entry.payloadHash = hash.digest('hex');
      entry.fields = [];
      delete entry.payloadTenantId;
      delete entry.claimedPublisherUsernameUntrusted;
      if (publisher) { entry.tenantId = publisher.tenantId; entry.publisherId = publisher.publisherId;
        entry.producerGeneration = publisher.producerGeneration; }
    }
    await this.options.deadLetter(entry);
    return { accepted: false, reason, detail: entry };
  }
}

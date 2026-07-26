import type { RedisPublisherAllowedStream, RedisPublisherStatus } from '@veyviz/shared';

export type RedisPublisherBridgeRejectReason =
  | 'raw_stream_denied'
  | 'tenant_key_not_allowed'
  | 'payload_tenant_missing'
  | 'payload_tenant_mismatch'
  | 'unknown_publisher'
  | 'publisher_revoked'
  | 'unsupported_stream'
  | 'invalid_payload_shape';

export type RegisteredRedisPublisher = {
  publisherId: string;
  tenantId: string;
  username: string;
  status: RedisPublisherStatus;
  allowedStreams: RedisPublisherAllowedStream[];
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
  sourceStreamKey: string;
  sourceMessageId: string;
  fields: string[];
};

export type BridgeDeadLetter = {
  reason: RedisPublisherBridgeRejectReason;
  publisherUsername: string;
  publisherId?: string;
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
};

const TENANT_STREAM_PREFIX = 'tenant:';
const TENANT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

function parseTenantStreamKey(streamKey: string): {
  tenantId: string;
  internalStream: RedisPublisherAllowedStream;
} | null {
  if (!streamKey.startsWith(TENANT_STREAM_PREFIX)) {
    return null;
  }

  const remainder = streamKey.slice(TENANT_STREAM_PREFIX.length);
  const separatorIndex = remainder.indexOf(':');
  if (separatorIndex <= 0) {
    return null;
  }

  const tenantId = remainder.slice(0, separatorIndex);
  const internalStream = remainder.slice(separatorIndex + 1) as RedisPublisherAllowedStream;
  if (!TENANT_ID_PATTERN.test(tenantId) || !internalStream) {
    return null;
  }

  return { tenantId, internalStream };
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
  private readonly publishersByUsername = new Map<string, RegisteredRedisPublisher>();

  constructor(private readonly options: RedisPublisherBridgeOptions) {
    for (const publisher of options.publishers) {
      this.publishersByUsername.set(publisher.username, publisher);
    }
  }

  async processMessage(message: BridgeInputMessage): Promise<BridgeProcessResult> {
    const publisher = this.publishersByUsername.get(message.publisherUsername);
    if (!publisher) {
      return this.reject(message, 'unknown_publisher');
    }

    if (publisher.status !== 'active') {
      return this.reject(message, 'publisher_revoked', {
        publisherId: publisher.publisherId,
        tenantId: publisher.tenantId,
      });
    }

    const parsedStream = parseTenantStreamKey(message.streamKey);
    if (!parsedStream) {
      return this.reject(message, 'raw_stream_denied', {
        publisherId: publisher.publisherId,
        tenantId: publisher.tenantId,
      });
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

    const payload = parseJsonPayload(message.fields);
    if (!payload) {
      return this.reject(message, 'invalid_payload_shape', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    const payloadTenantId = readPayloadTenantId(payload);
    if (!payloadTenantId) {
      return this.reject(message, 'payload_tenant_missing', {
        publisherId: publisher.publisherId,
        tenantId: parsedStream.tenantId,
        internalStream: parsedStream.internalStream,
      });
    }

    if (payloadTenantId !== parsedStream.tenantId) {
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
      sourceStreamKey: message.streamKey,
      sourceMessageId: message.messageId,
      fields: message.fields,
    });

    return { accepted: true, internalStream: parsedStream.internalStream };
  }

  private async reject(
    message: BridgeInputMessage,
    reason: RedisPublisherBridgeRejectReason,
    context: Partial<BridgeDeadLetter> = {},
  ): Promise<BridgeProcessResult> {
    const entry: BridgeDeadLetter = {
      reason,
      publisherUsername: message.publisherUsername,
      sourceStreamKey: message.streamKey,
      sourceMessageId: message.messageId,
      fields: message.fields,
      ...context,
    };
    await this.options.deadLetter(entry);
    return { accepted: false, reason, detail: entry };
  }
}

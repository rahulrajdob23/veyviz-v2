import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LiveReaderSecurityEvent } from '../domain/live-reader-security-event';
import type { LiveReaderSecurityEventTransport } from '../domain/live-reader-security-outbox.dispatcher';

export const IAM_LIVE_READER_SECURITY_STREAM = 'iam:security-events:v1';
export const SIGNALING_LIVE_READER_SECURITY_DRAIN_PATH =
  '/internal/live-reader/security-events/drain';

export type SignedViewerSecurityEvent = {
  eventId: string;
  type: LiveReaderSecurityEvent['type'];
  tenantId: string;
  issuedAt: number;
  authzVersion: number;
  reason: string;
  authorizationChange?: 'reduction' | 'expansion';
  cameraIds?: string[];
  sidHash?: string;
  jtiHash?: string;
  principalIdHash?: string;
  signature: string;
};

export interface RedisSecurityStreamWriter {
  append(
    stream: typeof IAM_LIVE_READER_SECURITY_STREAM,
    fields: { event: string },
  ): Promise<void>;
}

export interface SignalingSecurityDrainClient {
  drain(event: SignedViewerSecurityEvent): Promise<void>;
}

export class SignedLiveReaderSecurityEventTransport
  implements LiveReaderSecurityEventTransport
{
  constructor(
    private readonly streamWriter: RedisSecurityStreamWriter,
    private readonly signalingDrain: SignalingSecurityDrainClient,
    private readonly signingSecret: string | Buffer,
  ) {
    assertSigningSecret(signingSecret);
  }

  async appendDurableRedisStream(event: LiveReaderSecurityEvent): Promise<void> {
    const signed = signViewerSecurityEvent(event, this.signingSecret);
    await this.streamWriter.append(IAM_LIVE_READER_SECURITY_STREAM, {
      event: JSON.stringify(signed),
    });
  }

  async drainSignalingReaders(event: LiveReaderSecurityEvent): Promise<void> {
    await this.signalingDrain.drain(signViewerSecurityEvent(event, this.signingSecret));
  }
}

export type SignalingSecurityDrainHttpConfig = {
  baseUrl: string;
  internalToken: string;
  timeoutMs?: number;
};

export class HttpSignalingSecurityDrainClient implements SignalingSecurityDrainClient {
  constructor(
    private readonly config: SignalingSecurityDrainHttpConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    if (!config.baseUrl.trim()) throw new Error('signaling baseUrl is required');
    if (!config.internalToken.trim()) throw new Error('signaling internal token is required');
  }

  async drain(event: SignedViewerSecurityEvent): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 2_000);
    try {
      const response = await this.fetchFn(
        new URL(SIGNALING_LIVE_READER_SECURITY_DRAIN_PATH, this.config.baseUrl),
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-internal-service-token': this.config.internalToken,
          },
          body: JSON.stringify({ eventId: event.eventId }),
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error(`signaling_security_drain_http_${response.status}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function signViewerSecurityEvent(
  event: LiveReaderSecurityEvent,
  secret: string | Buffer,
): SignedViewerSecurityEvent {
  assertSigningSecret(secret);
  const issuedAt = Date.parse(event.occurredAt);
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
    throw new Error('event occurredAt is invalid');
  }
  const unsigned = {
    eventId: event.eventId,
    type: event.type,
    tenantId: event.tenantId,
    issuedAt,
    authzVersion: event.authzVersion,
    ...(event.authorizationChange ? { authorizationChange: event.authorizationChange } : {}),
    ...(event.cameraIds ? { cameraIds: [...event.cameraIds].sort() } : {}),
    ...(event.sidHash ? { sidHash: event.sidHash } : {}),
    ...(event.jtiHash ? { jtiHash: event.jtiHash } : {}),
    ...(event.principalIdHash ? { principalIdHash: event.principalIdHash } : {}),
    reason: event.reason,
  };
  return {
    ...unsigned,
    signature: createHmac('sha256', secret)
      .update(canonicalViewerSecurityEvent(unsigned), 'utf8')
      .digest('base64url'),
  };
}

export function verifySignedViewerSecurityEvent(
  event: SignedViewerSecurityEvent,
  secret: string | Buffer,
): boolean {
  assertSigningSecret(secret);
  const { signature, ...unsigned } = event;
  const expected = createHmac('sha256', secret)
    .update(canonicalViewerSecurityEvent(unsigned), 'utf8')
    .digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function canonicalViewerSecurityEvent(
  event: Omit<SignedViewerSecurityEvent, 'signature'>,
): string {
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

function assertSigningSecret(secret: string | Buffer) {
  if (Buffer.byteLength(secret) < 32) {
    throw new Error('live reader security event signing secret must be at least 32 bytes');
  }
}

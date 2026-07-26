import {
  RedisPublisherBridge,
  type BridgeDeadLetter,
  type BridgeForwardedEvent,
  type RegisteredRedisPublisher,
} from './redis-publisher-bridge';

const activePublisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-ai',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_ai_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr', 'img:stream'],
};

function createBridge() {
  const forwarded: BridgeForwardedEvent[] = [];
  const deadLetters: BridgeDeadLetter[] = [];
  const bridge = new RedisPublisherBridge({
    publishers: [activePublisher],
    forward: async (event) => {
      forwarded.push(event);
    },
    deadLetter: async (entry) => {
      deadLetters.push(entry);
    },
  });

  return { bridge, forwarded, deadLetters };
}

describe('RedisPublisherBridge', () => {
  it('forwards a valid tenant-prefixed LNPR event to the internal stream', async () => {
    const { bridge, forwarded, deadLetters } = createBridge();

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'tenant:kgf-studio:analytics:lnpr',
      messageId: '1710000000000-0',
      fields: [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'kgf-studio',
          agent_id: 'full-screen-cinemas-ground',
          camera_id: 'cam-01',
          ts: 1782381600000,
          data: [{ plate_text: 'KL07AB1234', confidence: 0.94 }],
        }),
      ],
    });

    expect(result).toEqual({ accepted: true, internalStream: 'analytics:lnpr' });
    expect(forwarded).toEqual([
      {
        internalStream: 'analytics:lnpr',
        tenantId: 'kgf-studio',
        publisherId: 'kgf-ai',
        sourceStreamKey: 'tenant:kgf-studio:analytics:lnpr',
        sourceMessageId: '1710000000000-0',
        fields: expect.arrayContaining([
          'meta',
          expect.stringContaining('"tenant_id":"kgf-studio"'),
        ]),
      },
    ]);
    expect(deadLetters).toEqual([]);
  });

  it('rejects raw shared stream names before forwarding', async () => {
    const { bridge, forwarded, deadLetters } = createBridge();

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'analytics:lnpr',
      messageId: '1710000000000-1',
      fields: ['meta', JSON.stringify({ tenant_id: 'kgf-studio' })],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'raw_stream_denied' });
    expect(forwarded).toEqual([]);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({
      reason: 'raw_stream_denied',
      publisherUsername: 'redis_kgf_ai_writer',
      sourceStreamKey: 'analytics:lnpr',
    });
  });

  it('dead-letters when key tenant and payload tenant differ', async () => {
    const { bridge, forwarded, deadLetters } = createBridge();

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'tenant:kgf-studio:analytics:lnpr',
      messageId: '1710000000000-2',
      fields: [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'pukalakkatt-builders',
          agent_id: 'pukalakkatt-builders-edappally',
          camera_id: 'cam-01',
        }),
      ],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'payload_tenant_mismatch' });
    expect(forwarded).toEqual([]);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({
      reason: 'payload_tenant_mismatch',
      tenantId: 'kgf-studio',
      payloadTenantId: 'pukalakkatt-builders',
    });
  });

  it('rejects wrong-tenant keys for the publisher even if payload matches that wrong tenant', async () => {
    const { bridge, forwarded, deadLetters } = createBridge();

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'tenant:pukalakkatt-builders:analytics:lnpr',
      messageId: '1710000000000-3',
      fields: ['meta', JSON.stringify({ tenant_id: 'pukalakkatt-builders' })],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'tenant_key_not_allowed' });
    expect(forwarded).toEqual([]);
    expect(deadLetters[0]).toMatchObject({
      reason: 'tenant_key_not_allowed',
      tenantId: 'pukalakkatt-builders',
    });
  });

  it('rejects unknown or revoked publishers', async () => {
    const { bridge } = createBridge();

    await expect(
      bridge.processMessage({
        publisherUsername: 'redis_unknown',
        streamKey: 'tenant:kgf-studio:analytics:lnpr',
        messageId: '1710000000000-4',
        fields: ['meta', JSON.stringify({ tenant_id: 'kgf-studio' })],
      }),
    ).resolves.toMatchObject({ accepted: false, reason: 'unknown_publisher' });

    const revokedBridge = new RedisPublisherBridge({
      publishers: [{ ...activePublisher, status: 'revoked' }],
      forward: async () => undefined,
      deadLetter: async () => undefined,
    });

    await expect(
      revokedBridge.processMessage({
        publisherUsername: 'redis_kgf_ai_writer',
        streamKey: 'tenant:kgf-studio:analytics:lnpr',
        messageId: '1710000000000-5',
        fields: ['meta', JSON.stringify({ tenant_id: 'kgf-studio' })],
      }),
    ).resolves.toMatchObject({ accepted: false, reason: 'publisher_revoked' });
  });
});

import {
  keySchemaOf,
  RedisPublisherBridge,
  type BridgeDeadLetter,
  type BridgeForwardedEvent,
  type IgnoredPublisherClaim,
  type RedisPublisherKeySchema,
  type RegisteredRedisPublisher,
} from './redis-publisher-bridge';

const activePublisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-ai',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_ai_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr', 'img:stream'],
};

const v2Publisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-vision',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_vision_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr', 'img:stream'],
  keySchema: 'v2',
};

const secondV2Publisher: RegisteredRedisPublisher = {
  publisherId: 'kgf-plates',
  tenantId: 'kgf-studio',
  username: 'redis_kgf_plates_writer',
  status: 'active',
  allowedStreams: ['analytics:lnpr'],
  keySchema: 'v2',
};

const lnprPayload = (tenantId: string) =>
  JSON.stringify({
    kind: 'lnpr_data',
    tenant_id: tenantId,
    agent_id: 'full-screen-cinemas-ground',
    camera_id: 'cam-01',
    ts: 1782381600000,
    data: [{ plate_text: 'KL07AB1234', confidence: 0.94 }],
  });

function createBridge(publishers: RegisteredRedisPublisher[] = [activePublisher]) {
  const forwarded: BridgeForwardedEvent[] = [];
  const deadLetters: BridgeDeadLetter[] = [];
  const ignoredClaims: IgnoredPublisherClaim[] = [];
  const bridge = new RedisPublisherBridge({
    publishers,
    forward: async (event) => {
      forwarded.push(event);
    },
    deadLetter: async (entry) => {
      deadLetters.push(entry);
    },
    onIgnoredPublisherClaim: (claim) => {
      ignoredClaims.push(claim);
    },
  });

  return { bridge, forwarded, deadLetters, ignoredClaims };
}

describe('RedisPublisherBridge', () => {
  it('forwards the ACL owner generation unchanged across retries and registry refreshes', async () => {
    const publisher = {
      ...v2Publisher,
      producerGeneration: 'gen_0123456789abcdef0123456789abcdef',
    };
    const message = {
      publisherUsername: activePublisher.username,
      streamKey: `tenant:${publisher.tenantId}:publisher:${publisher.username}:analytics:lnpr`,
      messageId: '1710000000000-0',
      fields: ['meta', lnprPayload(publisher.tenantId)],
    };
    for (let refresh = 0; refresh < 2; refresh++) {
      const { bridge, forwarded } = createBridge([publisher, activePublisher]);
      await bridge.processMessage(message);
      await bridge.processMessage(message);
      expect(forwarded).toHaveLength(2);
      expect(forwarded[0]).toMatchObject({
        publisherId: publisher.publisherId,
        producerGeneration: publisher.producerGeneration,
        sourceMessageId: message.messageId,
      });
      expect(forwarded[1]).toEqual(forwarded[0]);
    }
  });

  it('validates generation even when an in-process caller bypasses registry parsing', () => {
    expect(() => createBridge([{ ...activePublisher, producerGeneration: '' }])).toThrow(
      /producerGeneration/,
    );
  });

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
        producerGeneration:
          'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a',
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

  it('forwards a valid publisher-scoped v2 key and takes the publisher from the key', async () => {
    const { bridge, forwarded, deadLetters, ignoredClaims } = createBridge([v2Publisher]);

    const result = await bridge.processMessage({
      publisherUsername: '',
      streamKey: 'tenant:kgf-studio:publisher:redis_kgf_vision_writer:analytics:lnpr',
      messageId: '1710000000000-6',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toEqual({ accepted: true, internalStream: 'analytics:lnpr' });
    expect(forwarded).toEqual([
      {
        internalStream: 'analytics:lnpr',
        tenantId: 'kgf-studio',
        publisherId: 'kgf-vision',
        producerGeneration:
          'legacy_529f901fb660569f4db0622c572c1d431fdb08e3993061ac9763abc611c0bcb7',
        sourceStreamKey: 'tenant:kgf-studio:publisher:redis_kgf_vision_writer:analytics:lnpr',
        sourceMessageId: '1710000000000-6',
        fields: expect.arrayContaining(['meta']),
      },
    ]);
    expect(deadLetters).toEqual([]);
    expect(ignoredClaims).toEqual([]);
  });

  it('rejects a v2 key whose publisher prefix belongs to nobody registered', async () => {
    const { bridge, forwarded, deadLetters } = createBridge([v2Publisher]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_vision_writer',
      streamKey: 'tenant:kgf-studio:publisher:redis_forged_writer:analytics:lnpr',
      messageId: '1710000000000-7',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'unknown_publisher' });
    expect(forwarded).toEqual([]);
    expect(deadLetters).toHaveLength(1);
  });

  it('attributes a v2 message to the publisher that owns the key prefix, not the claimed username', async () => {
    const { bridge, forwarded, ignoredClaims } = createBridge([v2Publisher, secondV2Publisher]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_vision_writer',
      streamKey: 'tenant:kgf-studio:publisher:redis_kgf_plates_writer:analytics:lnpr',
      messageId: '1710000000000-8',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toEqual({ accepted: true, internalStream: 'analytics:lnpr' });
    expect(forwarded[0]?.publisherId).toBe('kgf-plates');
    expect(ignoredClaims).toEqual([
      {
        publisherId: 'kgf-plates',
        tenantId: 'kgf-studio',
        keyPublisherUsername: 'redis_kgf_plates_writer',
        claimedPublisherUsername: 'redis_kgf_vision_writer',
      },
    ]);
  });

  it('refuses a key that matches neither the v1 nor the v2 schema', async () => {
    const { bridge, forwarded, deadLetters } = createBridge([v2Publisher]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_vision_writer',
      streamKey: 'tenant:kgf-studio:publisher:not-a-redis-user:analytics:lnpr',
      messageId: '1710000000000-9',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'raw_stream_denied' });
    expect(forwarded).toEqual([]);
    expect(deadLetters).toHaveLength(1);
  });

  it('still accepts the v1 key shape for a publisher that has not been cut over', async () => {
    const { bridge, forwarded } = createBridge([{ ...activePublisher, keySchema: 'v1' }]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'tenant:kgf-studio:analytics:lnpr',
      messageId: '1710000000000-10',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toEqual({ accepted: true, internalStream: 'analytics:lnpr' });
    expect(forwarded[0]?.publisherId).toBe('kgf-ai');
  });

  it('refuses the v1 key shape once the publisher is flagged v2', async () => {
    const { bridge, forwarded, deadLetters } = createBridge([v2Publisher]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_vision_writer',
      streamKey: 'tenant:kgf-studio:analytics:lnpr',
      messageId: '1710000000000-11',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'key_schema_mismatch' });
    expect(forwarded).toEqual([]);
    expect(deadLetters[0]).toMatchObject({
      reason: 'key_schema_mismatch',
      publisherId: 'kgf-vision',
      tenantId: 'kgf-studio',
    });
  });

  it('refuses a v2 key from a publisher still flagged v1', async () => {
    const { bridge, forwarded, deadLetters } = createBridge([activePublisher]);

    const result = await bridge.processMessage({
      publisherUsername: 'redis_kgf_ai_writer',
      streamKey: 'tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr',
      messageId: '1710000000000-12',
      fields: ['meta', lnprPayload('kgf-studio')],
    });

    expect(result).toMatchObject({ accepted: false, reason: 'key_schema_mismatch' });
    expect(forwarded).toEqual([]);
    expect(deadLetters).toHaveLength(1);
  });
});

describe('keySchemaOf', () => {
  it('treats only an absent schema as v1 and refuses anything else it does not know', () => {
    expect(keySchemaOf({})).toBe('v1');
    expect(keySchemaOf({ keySchema: undefined })).toBe('v1');
    expect(keySchemaOf({ keySchema: null })).toBe('v1');
    expect(keySchemaOf({ keySchema: 'v1' })).toBe('v1');
    expect(keySchemaOf({ keySchema: 'v2' })).toBe('v2');

    // A downgrade here would read a v2 publisher's messages as v1, which takes publisher
    // identity from the payload the publisher itself writes.
    expect(() => keySchemaOf({ keySchema: 'v22' as RedisPublisherKeySchema })).toThrow(
      /unsupported publisher keySchema v22/,
    );
    expect(() => keySchemaOf({ keySchema: '' as RedisPublisherKeySchema })).toThrow(
      /unsupported publisher keySchema/,
    );
  });
});

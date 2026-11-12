import { buildTenantStreamKeys, parseBridgeConfig, parsePublisherRegistry } from './runtime-config';

describe('redis publisher bridge runtime config', () => {
  const d2Env = { REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0', REDIS_INTERNAL_URL: 'redis://internal:6379/0',
    REDIS_ANALYTICS_URL: 'redis://analytics:6379/0', REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]' };
  it('keeps the new source default-off and never invents a numeric cutover', () => {
    expect(parseBridgeConfig(d2Env)).toMatchObject({ acceptMeasurementStream: false });
    expect(parseBridgeConfig(d2Env).measurementSourceStartId).toBeUndefined();
    expect(parseBridgeConfig(d2Env).measurementInternalStartId).toBeUndefined();
    expect(parseBridgeConfig({...d2Env,MEASUREMENT_V2_REDIS_SOURCE_START_ID:'2-0',MEASUREMENT_V2_REDIS_START_ID:'3-0'})).toMatchObject({measurementSourceStartId:'2-0',measurementInternalStartId:'3-0'});
    expect(() => parseBridgeConfig({...d2Env,MEASUREMENT_V2_REDIS_START_ID:'01-0'})).toThrow('MEASUREMENT_V2_REDIS_START_ID');
    expect(parseBridgeConfig({ ...d2Env, MEASUREMENT_V2_REDIS_INGEST_ENABLED: 'true', MEASUREMENT_V2_REDIS_SOURCE_START_ID: '0-0' }))
      .toMatchObject({ acceptMeasurementStream: true, measurementSourceStartId: '0-0' });
    for (const value of ['$', '01-0', '-1-0', '1--1', '18446744073709551616-0', '0-18446744073709551616', ' 0-0'])
      expect(() => parseBridgeConfig({ ...d2Env, MEASUREMENT_V2_REDIS_SOURCE_START_ID: value })).toThrow('canonical unsigned numeric stream ID');
    expect(parseBridgeConfig({ ...d2Env, MEASUREMENT_V2_REDIS_SOURCE_START_ID: '18446744073709551615-18446744073709551615' }).measurementSourceStartId)
      .toBe('18446744073709551615-18446744073709551615');
  });
  const legacy = {
    publisherId: 'kgf-ai',
    tenantId: 'kgf-studio',
    username: 'redis_kgf_ai_writer',
    status: 'active',
    allowedStreams: ['analytics:lnpr'],
  };
  const parseGeneration = (record: Record<string, unknown>) =>
    parsePublisherRegistry(JSON.stringify([record]))[0].producerGeneration;

  it('derives the lifecycle legacy generation using only the stable operator identity tuple', () => {
    const expected = 'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a';
    expect(parseGeneration(legacy)).toBe(expected);
    expect(
      parseGeneration({
        ...legacy,
        passwordSha256Hex: 'rotated',
        status: 'revoked',
        updatedAt: 'later',
        keySchema: 'v2',
        displayName: 'Renamed',
      }),
    ).toBe(expected);
    for (const field of ['tenantId', 'publisherId', 'username']) {
      expect(
        parseGeneration({ ...legacy, [field]: `${legacy[field as keyof typeof legacy]}_new` }),
      ).not.toBe(expected);
    }
  });

  it('preserves a bounded explicit generation exactly', () => {
    expect(
      parseGeneration({ ...legacy, producerGeneration: 'gen_0123456789abcdef0123456789abcdef' }),
    ).toBe('gen_0123456789abcdef0123456789abcdef');
    expect(parseGeneration({ ...legacy, producerGeneration: 'x'.repeat(128) })).toHaveLength(128);
  });

  it.each([null, '', 42, {}, ' bad', 'bad ', 'bad\n', 'bad:generation', 'x'.repeat(129)])(
    'rejects malformed explicit producerGeneration %j rather than deriving a legacy value',
    (producerGeneration) => {
      expect(() => parseGeneration({ ...legacy, producerGeneration })).toThrow(
        /producerGeneration/,
      );
    },
  );

  it('builds tenant-prefixed stream keys from active publishers only', () => {
    const publishers = parsePublisherRegistry(
      JSON.stringify([
        {
          publisherId: 'kgf-ai',
          tenantId: 'kgf-studio',
          username: 'redis_kgf_ai_writer',
          status: 'active',
          allowedStreams: ['analytics:lnpr', 'img:stream'],
        },
        {
          publisherId: 'old-ai',
          tenantId: 'kgf-studio',
          username: 'redis_old',
          status: 'revoked',
          allowedStreams: ['analytics:footfall'],
        },
      ]),
    );

    expect(buildTenantStreamKeys(publishers)).toEqual([
      'tenant:kgf-studio:analytics:lnpr',
      'tenant:kgf-studio:img:stream',
    ]);
  });

  it('builds publisher-scoped stream keys for v2 publishers and leaves v1 alone', () => {
    const publishers = parsePublisherRegistry(
      JSON.stringify([
        {
          publisherId: 'kgf-vision',
          tenantId: 'kgf-studio',
          username: 'redis_kgf_vision_writer',
          status: 'active',
          allowedStreams: ['analytics:lnpr'],
          keySchema: 'v2',
        },
        {
          publisherId: 'kgf-ai',
          tenantId: 'kgf-studio',
          username: 'redis_kgf_ai_writer',
          status: 'active',
          allowedStreams: ['img:stream'],
        },
      ]),
    );

    expect(publishers.map((publisher) => publisher.keySchema)).toEqual(['v2', 'v1']);
    expect(buildTenantStreamKeys(publishers)).toEqual([
      'tenant:kgf-studio:img:stream',
      'tenant:kgf-studio:publisher:redis_kgf_vision_writer:analytics:lnpr',
    ]);
  });

  it('rejects an unknown publisher key schema instead of silently downgrading it', () => {
    expect(() =>
      parsePublisherRegistry(
        JSON.stringify([
          {
            publisherId: 'kgf-ai',
            tenantId: 'kgf-studio',
            username: 'redis_kgf_ai_writer',
            status: 'active',
            allowedStreams: ['analytics:lnpr'],
            keySchema: 'v3',
          },
        ]),
      ),
    ).toThrow(/unsupported publisher keySchema v3/);
  });

  it('rejects unsafe publisher registry entries', () => {
    expect(() =>
      parsePublisherRegistry(
        JSON.stringify([
          {
            publisherId: 'bad',
            tenantId: 'kgf-studio',
            username: 'redis_bad',
            status: 'active',
            allowedStreams: ['analytics:lnpr', 'analytics:raw-danger'],
          },
        ]),
      ),
    ).toThrow(/unsupported stream/);
  });

  it('parses required Redis URLs and defaults worker knobs', () => {
    const config = parseBridgeConfig({
      REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0',
      REDIS_INTERNAL_URL: 'redis://internal:6379/0',
      REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
      REDIS_PUBLISHER_ACL_FRAGMENT:
        'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello\n',
      REDIS_PUBLISHER_REGISTRATIONS_JSON: JSON.stringify([
        {
          publisherId: 'kgf-ai',
          tenantId: 'kgf-studio',
          username: 'redis_kgf_ai_writer',
          status: 'active',
          allowedStreams: ['analytics:lnpr'],
        },
      ]),
    });

    expect(config.gatewayUrl).toBe('rediss://gateway:16379/0');
    expect(config.internalUrl).toBe('redis://internal:6379/0');
    expect(config.analyticsUrl).toBe('redis://analytics:6379/2');
    expect(config.deadLetterUrl).toBe('redis://internal:6379/0');
    expect(config.streams).toEqual(['tenant:kgf-studio:analytics:lnpr']);
    expect(config.blockMs).toBe(5000);
    expect(config.count).toBe(50);
    expect(config.consumerName).toBe('redis-publisher-bridge-1');
    // Pack 08 G12: no service reads img:stream, so accepting it is opt-in.
    expect(config.acceptImgStream).toBe(false);
    expect(config.aclFragment).toContain('redis_kgf_ai_writer');
  });

  it('lets an operator name the consumer and switch img:stream back on', () => {
    const config = parseBridgeConfig({
      REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0',
      REDIS_INTERNAL_URL: 'redis://internal:6379/0',
      REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
      REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
      REDIS_PUBLISHER_BRIDGE_CONSUMER_NAME: 'redis-publisher-bridge-2',
      REDIS_PUBLISHER_BRIDGE_ACCEPT_IMG_STREAM: 'true',
    });

    expect(config.consumerName).toBe('redis-publisher-bridge-2');
    expect(config.acceptImgStream).toBe(true);
  });

  it('falls back to the pod name so two replicas cannot share one consumer identity', () => {
    const env = {
      REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0',
      REDIS_INTERNAL_URL: 'redis://internal:6379/0',
      REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
      REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
      HOSTNAME: 'redis-publisher-bridge-7d4c9f-abcde',
    };

    expect(parseBridgeConfig(env).consumerName).toBe('redis-publisher-bridge-7d4c9f-abcde');
    // An explicit name still wins, so an operator can pin one.
    expect(
      parseBridgeConfig({ ...env, REDIS_PUBLISHER_BRIDGE_CONSUMER_NAME: 'pinned' }).consumerName,
    ).toBe('pinned');
  });

  it('prefers file-backed secret values when configured', () => {
    const files = new Map([
      ['/run/secrets/gateway', 'rediss://gateway-file:16379/0\n'],
      ['/run/secrets/internal', 'redis://internal-file:6379/0\n'],
      ['/run/secrets/analytics', 'redis://analytics-file:6379/2\n'],
    ]);

    const config = parseBridgeConfig(
      {
        REDIS_PUBLISHER_GATEWAY_URL_FILE: '/run/secrets/gateway',
        REDIS_INTERNAL_URL_FILE: '/run/secrets/internal',
        REDIS_ANALYTICS_URL_FILE: '/run/secrets/analytics',
        REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
      },
      (filePath) => files.get(filePath) ?? '',
    );

    expect(config.gatewayUrl).toBe('rediss://gateway-file:16379/0');
    expect(config.internalUrl).toBe('redis://internal-file:6379/0');
    expect(config.analyticsUrl).toBe('redis://analytics-file:6379/2');
  });

  it('rejects a non-TLS Redis publisher gateway URL', () => {
    expect(() =>
      parseBridgeConfig({
        REDIS_PUBLISHER_GATEWAY_URL: 'redis://gateway:6379/0',
        REDIS_INTERNAL_URL: 'redis://internal:6379/0',
        REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
        REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
      }),
    ).toThrow(/REDIS_PUBLISHER_GATEWAY_URL must use rediss/);
  });

  it('requires an internal service token when runtime registry mode is enabled', () => {
    expect(() =>
      parseBridgeConfig({
        REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0',
        REDIS_INTERNAL_URL: 'redis://internal:6379/0',
        REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
        REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
        REDIS_PUBLISHER_RUNTIME_REGISTRY_ENABLED: 'true',
      }),
    ).toThrow(/REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN is required/);

    const config = parseBridgeConfig({
      REDIS_PUBLISHER_GATEWAY_URL: 'rediss://gateway:16379/0',
      REDIS_INTERNAL_URL: 'redis://internal:6379/0',
      REDIS_ANALYTICS_URL: 'redis://analytics:6379/2',
      REDIS_PUBLISHER_REGISTRATIONS_JSON: '[]',
      REDIS_PUBLISHER_RUNTIME_REGISTRY_ENABLED: 'true',
      REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN: 'internal-token',
      REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST: 'publisher-owner',
      REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT: '7113',
      REDIS_PUBLISHER_REGISTRY_REFRESH_MS: '15000',
    });

    expect(config.runtimeRegistry).toEqual({
      enabled: true,
      refreshMs: 15000,
      lifecycleHost: 'publisher-owner',
      lifecyclePort: 7113,
      internalToken: 'internal-token',
    });
  });
});

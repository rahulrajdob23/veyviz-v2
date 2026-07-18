import { buildTenantStreamKeys, parseBridgeConfig, parsePublisherRegistry } from './runtime-config';

describe('redis publisher bridge runtime config', () => {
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
    expect(config.aclFragment).toContain('redis_kgf_ai_writer');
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

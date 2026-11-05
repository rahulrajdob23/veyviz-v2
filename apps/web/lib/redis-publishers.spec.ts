import {
  REDIS_ALLOWED_STREAM_OPTIONS,
  buildRedisPublisherHandoffText,
  formatRedisPublisherStatus,
  hasOneTimePassword,
  normalizeAclFragment,
  normalizeRedisPublisherCaCertificate,
  normalizeRedisPublisherCollection,
  normalizeRedisPublisherCreateResult,
  normalizeRedisPublisherHandoff,
  normalizeRedisPublisherRuntimeStatus,
  normalizeRedisPublisherCanaryResult,
  isRedisPublisherV1RedisDbSupported,
  parseRedisPublisherRedisDb,
} from './redis-publishers';

describe('redis publisher helpers', () => {
  it('normalizes collection payloads from common wrappers', () => {
    const rows = normalizeRedisPublisherCollection({
      data: [
        {
          publisherId: 'vendor-ai-prod',
          displayName: 'Vendor AI Prod',
          status: 'active',
          username: 'redis_vendor_ai_prod_writer',
          allowedStreams: ['analytics:lnpr'],
          allowedCommands: ['+xadd', '+ping', '+hello'],
          redisDb: '0',
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        publisherId: 'vendor-ai-prod',
        displayName: 'Vendor AI Prod',
        status: 'active',
        username: 'redis_vendor_ai_prod_writer',
        allowedStreams: ['analytics:lnpr'],
        allowedCommands: ['+xadd', '+ping', '+hello'],
        redisDb: 0,
      }),
    );
  });

  it('detects create one-time password without copying stored hash into publisher', () => {
    const result = normalizeRedisPublisherCreateResult({
      data: {
        publisher: {
          publisherId: 'vendor-ai-prod',
          displayName: 'Vendor AI Prod',
          status: 'active',
          username: 'redis_vendor_ai_prod_writer',
          allowedStreams: ['analytics:lnpr'],
          passwordSha256Hex: 'should-not-surface',
          measurementServiceClientId:'different-did-client',
        },
        oneTimePassword: 'plain-once',
      },
    });

    expect(hasOneTimePassword(result)).toBe(true);
    expect(result?.oneTimePassword).toBe('plain-once');
    expect(result?.publisher.measurementServiceClientId).toBe('different-did-client');
    expect(JSON.stringify(result?.publisher)).not.toContain('passwordSha256Hex');
  });

  it('builds safe handoff text without password or hash material', () => {
    const handoff = normalizeRedisPublisherHandoff({
      data: {
        tenantId: 'tenant-a',
        publisherId: 'vendor-ai-prod',
        username: 'redis_vendor_ai_prod_writer',
        redisHost: 'redis.example.test',
        redisPort: '16379',
        redisDb: '0',
        allowedStreams: ['analytics:lnpr'],
        tlsRequired: true,
        caCertificateRecommended: true,
        redisUrlExample:
          'rediss://redis_vendor_ai_prod_writer:<shown-once-password>@redis.example.test:16379/0',
        passwordSha256Hex: 'must-not-leak',
      },
    });

    expect(handoff).toEqual(
      expect.objectContaining({
        publisherId: 'vendor-ai-prod',
        username: 'redis_vendor_ai_prod_writer',
        redisPort: 16379,
        redisDb: 0,
        allowedStreams: ['analytics:lnpr'],
      }),
    );

    const handoffText = buildRedisPublisherHandoffText(handoff!);
    expect(handoffText).toContain('redis_vendor_ai_prod_writer');
    expect(handoffText).toContain('PASTE_ONE_TIME_PASSWORD');
    expect(handoffText).toContain('tenant:tenant-a:analytics:lnpr');
    expect(handoffText).toContain(
      'Do not write to raw shared streams such as analytics:lnpr or img:stream',
    );
    expect(handoffText).toContain(
      'Every XADD must include publisher_username="redis_vendor_ai_prod_writer"',
    );
    expect(handoffText).toContain(
      'r.xadd("tenant:tenant-a:analytics:lnpr", {"publisher_username": "redis_vendor_ai_prod_writer"',
    );
    expect(handoffText).not.toContain('Allowed streams: analytics:lnpr');
    expect(handoffText).toContain('Redis CA certificate file: veyviz-redis-ca.crt');
    expect(handoffText).toContain('Do not use service-client-ca.pem for Redis');
    expect(handoffText).not.toContain('must-not-leak');
    expect(handoffText).not.toContain('passwordSha256Hex');
  });

  it('hands a v2 publisher the publisher-scoped key its own ACL actually grants', () => {
    const handoff = normalizeRedisPublisherHandoff({
      data: {
        tenantId: 'tenant-a',
        publisherId: 'vendor-ai-prod',
        username: 'redis_vendor_ai_prod_writer',
        redisHost: 'redis.example.test',
        redisPort: 16379,
        redisDb: 0,
        allowedStreams: ['analytics:lnpr'],
        tlsRequired: true,
        caCertificateRecommended: true,
        keySchema: 'v2',
      },
    });

    expect(handoff?.keySchema).toBe('v2');

    const handoffText = buildRedisPublisherHandoffText(handoff!);
    expect(handoffText).toContain(
      'tenant:tenant-a:publisher:redis_vendor_ai_prod_writer:analytics:lnpr',
    );
    expect(handoffText).not.toContain('Every XADD must include publisher_username');
    expect(handoffText).toContain('A publisher_username field in the payload is ignored');
    expect(handoffText).not.toContain('"publisher_username":');
  });

  it('refuses a handoff whose keySchema is neither v1 nor v2 instead of downgrading it to v1', () => {
    const base = {
      tenantId: 'tenant-a',
      publisherId: 'vendor-ai-prod',
      username: 'redis_vendor_ai_prod_writer',
      redisHost: 'redis.example.test',
      redisPort: 16379,
      redisDb: 0,
      allowedStreams: ['analytics:lnpr'],
      tlsRequired: true,
      caCertificateRecommended: true,
    };

    // A typo in the direct-database cutover must not print v1 instructions for a v2 publisher.
    expect(normalizeRedisPublisherHandoff({ data: { ...base, keySchema: 'v22' } })).toBeNull();
    expect(normalizeRedisPublisherHandoff({ data: { ...base, keySchema: '' } })).toBeNull();
    expect(normalizeRedisPublisherHandoff({ data: { ...base, keySchema: null } })).toBeNull();
    // Absent is the one legitimate downgrade: rows predating WI-1 have no field.
    expect(normalizeRedisPublisherHandoff({ data: base })?.keySchema).toBe('v1');
  });

  it('normalizes downloadable Redis CA certificates without private key material', () => {
    const cert = normalizeRedisPublisherCaCertificate({
      data: {
        filename: 'veyviz-redis-ca.crt',
        pem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
        sha256Hex: 'a'.repeat(64),
      },
    });

    expect(cert).toEqual({
      filename: 'veyviz-redis-ca.crt',
      pem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n',
      sha256Hex: 'a'.repeat(64),
    });
    expect(
      normalizeRedisPublisherCaCertificate({
        data: {
          filename: '../bad.key',
          pem: ['-----BEGIN ', 'PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----'].join(''),
        },
      }),
    ).toBeNull();
  });

  it('normalizes runtime status and canary responses without claiming readiness by default', () => {
    const status = normalizeRedisPublisherRuntimeStatus({
      data: {
        tenantId: 'tenant-a',
        publisherId: 'vendor-ai-prod',
        username: 'redis_vendor_ai_prod_writer',
        state: 'registered_inactive',
        reasonCode: 'redis_publisher_data_plane_inactive',
        dataPlaneEnabled: false,
        gatewayReachable: false,
        aclStatus: 'not_applicable',
        allowedStreams: ['analytics:lnpr'],
      },
    });
    const canary = normalizeRedisPublisherCanaryResult({
      data: {
        tenantId: 'tenant-a',
        publisherId: 'vendor-ai-prod',
        status: 'blocked',
        reasonCode: 'redis_publisher_data_plane_inactive',
        customerVisibleWrite: false,
        checkedAt: '2026-06-26T10:00:00.000Z',
      },
    });

    expect(status).toEqual(
      expect.objectContaining({
        publisherId: 'vendor-ai-prod',
        state: 'registered_inactive',
        dataPlaneEnabled: false,
        aclStatus: 'not_applicable',
      }),
    );
    expect(canary).toEqual(
      expect.objectContaining({
        status: 'blocked',
        customerVisibleWrite: false,
      }),
    );
  });

  it('normalizes ACL fragment as internal-only data', () => {
    const acl = normalizeAclFragment({
      data: {
        aclFragment:
          'user redis_vendor_ai_prod_writer on #0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef ~tenant:tenant-a:analytics:lnpr +xadd +ping +hello\n',
        users: [
          {
            publisherId: 'vendor-ai-prod',
            username: 'redis_vendor_ai_prod_writer',
            allowedStreams: ['analytics:lnpr'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
          },
        ],
      },
    });

    expect(acl?.aclFragment).toContain(' on #');
    expect(acl?.aclFragment).not.toContain('>');
    expect(acl?.aclFragment).toContain('~tenant:tenant-a:analytics:lnpr');
    expect(acl?.aclFragment).not.toMatch(/~analytics:lnpr\b/);
    expect(acl?.users[0]?.username).toBe('redis_vendor_ai_prod_writer');
  });

  it('formats allowed stream labels and publisher status', () => {
    expect(REDIS_ALLOWED_STREAM_OPTIONS.map((option) => option.value)).toEqual([
      'img:stream',
      'analytics:perimeter',
      'analytics:footfall',
      'analytics:lnpr',
      'analytics:stream',
    ]);
    expect(formatRedisPublisherStatus('active')).toBe('Active');
    expect(formatRedisPublisherStatus('revoked')).toBe('Revoked');
  });

  it('validates Redis DB input without silently coercing invalid values', () => {
    expect(parseRedisPublisherRedisDb('')).toBe(0);
    expect(parseRedisPublisherRedisDb('0')).toBe(0);
    expect(parseRedisPublisherRedisDb('2')).toBe(2);
    expect(parseRedisPublisherRedisDb('-1')).toBeNull();
    expect(parseRedisPublisherRedisDb('abc')).toBeNull();
    expect(isRedisPublisherV1RedisDbSupported(0)).toBe(true);
    expect(isRedisPublisherV1RedisDbSupported(2)).toBe(false);
  });
});

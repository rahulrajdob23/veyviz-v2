import {
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { MtlsCertificateStatusService } from './mtls-certificate-status.service';

describe('MtlsCertificateStatusService', () => {
  const originalToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  function makeService(response: unknown) {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    const identityClient = {
      send: jest.fn().mockImplementation(({ cmd }) =>
        of(
          cmd === 'service-client.registry.get'
            ? {
                data: {
                  effectiveRuntimePermissions: [
                    'topology.calibration_readiness.write',
                  ],
                },
              }
            : response,
        ),
      ),
    };
    service.identityClient = identityClient;
    return {
      service: service as MtlsCertificateStatusService,
      identityClient,
    };
  }

  it('accepts active service-client certificate fingerprint matches', async () => {
    const { service, identityClient } = makeService({
      data: [
        {
          fingerprint: 'AA:BB:CC',
          validTo: '2036-01-01T00:00:00.000Z',
        },
      ],
    });

    await expect(
      service.assertServiceClientCertificateActive(
        'tenant-a',
        'client-a',
        'aabbcc',
      ),
    ).resolves.toEqual(['topology.calibration_readiness.write']);
    expect(identityClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.certificates.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        clientId: 'client-a',
        internalToken: 'internal-test-token',
      }),
    );
    expect(identityClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.registry.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        clientId: 'client-a',
        internalToken: 'internal-test-token',
      }),
    );
  });

  it('accepts Google load balancer base64 SHA-256 service-client fingerprints', async () => {
    const fingerprintHex = 'aa'.repeat(32);
    const { service } = makeService({
      data: [
        {
          fingerprint: fingerprintHex,
          validTo: '2036-01-01T00:00:00.000Z',
        },
      ],
    });

    await expect(
      service.assertServiceClientCertificateActive(
        'tenant-a',
        'client-a',
        Buffer.from(fingerprintHex, 'hex').toString('base64'),
      ),
    ).resolves.toEqual(['topology.calibration_readiness.write']);
  });

  it('rejects revoked service-client certificate fingerprint reuse', async () => {
    const { service } = makeService({
      data: [
        {
          fingerprint: 'AA:BB:CC',
          revokedAt: '2026-01-01T00:00:00.000Z',
          validTo: '2036-01-01T00:00:00.000Z',
        },
      ],
    });

    await expect(
      service.assertServiceClientCertificateActive(
        'tenant-a',
        'client-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects expired service-client certificates even when the fingerprint matches', async () => {
    const { service } = makeService({
      data: [
        {
          fingerprint: 'AA:BB:CC',
          validTo: '2020-01-01T00:00:00.000Z',
        },
      ],
    });

    await expect(
      service.assertServiceClientCertificateActive(
        'tenant-a',
        'client-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('tenant-binds device certificate lookups before accepting the fingerprint', async () => {
    const { service, identityClient } = makeService({
      data: {
        fingerprint: 'AA:BB:CC',
        validTo: '2036-01-01T00:00:00.000Z',
      },
    });

    await expect(
      service.assertDeviceCertificateActive('tenant-a', 'device-a', 'aabbcc'),
    ).resolves.toBeUndefined();
    expect(identityClient.send).toHaveBeenCalledWith(
      { cmd: 'device.certificate.active' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'device-a',
        internalToken: 'internal-test-token',
      }),
    );
  });

  it('rejects a confirmed missing active device certificate', async () => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    service.identityClient = {
      send: jest
        .fn()
        .mockReturnValue(
          throwError(
            () => new NotFoundException('active certificate not found'),
          ),
        ),
    };

    await expect(
      (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
        'tenant-a',
        'device-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('preserves missing-certificate semantics when Nest TCP serializes the error as text', async () => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    service.identityClient = {
      send: jest
        .fn()
        .mockReturnValue(throwError(() => 'active certificate not found')),
    };

    await expect(
      (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
        'tenant-a',
        'device-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('reports authority outages as unavailable instead of falsely calling the certificate inactive', async () => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    service.identityClient = {
      send: jest
        .fn()
        .mockReturnValue(throwError(() => new Error('connection refused'))),
    };

    await expect(
      (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
        'tenant-a',
        'device-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('MtlsCertificateStatusService certificate status cache', () => {
  const CACHE_ENV_KEYS = [
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'MTLS_CERT_STATUS_CACHE_TTL_MS',
    'MTLS_CERT_STATUS_CACHE_GRACE_MS',
    'MTLS_CERT_STATUS_CACHE_MAX_ENTRIES',
  ];
  const savedEnv = new Map<string, string | undefined>();
  const ACTIVE_CERTIFICATE = {
    data: [{ fingerprint: 'aa:bb:cc', validTo: '2099-01-01T00:00:00.000Z' }],
  };
  const REGISTRY_ROW = {
    data: {
      effectiveRuntimePermissions: ['topology.calibration_readiness.write'],
    },
  };
  const PERMISSIONS = ['topology.calibration_readiness.write'];

  type Authority = (cmd: string) => unknown;

  /** Default healthy authority: an active certificate plus its permissions. */
  const healthyAuthority: Authority = (cmd: string) =>
    cmd === 'service-client.registry.get'
      ? REGISTRY_ROW
      : cmd === 'device.certificate.active'
        ? { data: ACTIVE_CERTIFICATE.data[0] }
        : ACTIVE_CERTIFICATE;

  beforeEach(() => {
    for (const key of CACHE_ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
    }
  });

  afterEach(() => {
    for (const key of CACHE_ENV_KEYS) {
      const value = savedEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    jest.restoreAllMocks();
  });

  function buildService(
    options: {
      ttlMs?: number;
      graceMs?: number;
      maxEntries?: number;
    } = {},
  ) {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    setOrDelete('MTLS_CERT_STATUS_CACHE_TTL_MS', options.ttlMs);
    setOrDelete('MTLS_CERT_STATUS_CACHE_GRACE_MS', options.graceMs);
    setOrDelete('MTLS_CERT_STATUS_CACHE_MAX_ENTRIES', options.maxEntries);

    const responder: { respond: Authority } = { respond: healthyAuthority };
    const send = jest.fn(({ cmd }: { cmd: string }) => {
      try {
        return of(responder.respond(cmd));
      } catch (error) {
        return throwError(() => error);
      }
    });
    const service = new MtlsCertificateStatusService() as any;
    service.identityClient = { send };
    let clock = 1_000_000;
    service.now = () => clock;

    return {
      service: service as MtlsCertificateStatusService,
      cache: service.cache as Map<string, unknown>,
      send,
      advance: (ms: number) => {
        clock += ms;
      },
      setAuthority: (respond: Authority) => {
        responder.respond = respond;
      },
    };
  }

  function setOrDelete(key: string, value: number | undefined) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }

  const unreachableAuthority = () => {
    throw new Error('connect ECONNREFUSED 10.86.0.3:5432');
  };

  it('serves a second call inside the TTL without touching Device Identity', async () => {
    const { service, send } = buildService({ ttlMs: 30_000 });

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    expect(send).toHaveBeenCalledTimes(2);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('caches the device certificate path as well', async () => {
    const { service, send } = buildService({ ttlMs: 30_000 });

    await service.assertDeviceCertificateActive('t1', 'd1', 'aabbcc');
    await service.assertDeviceCertificateActive('t1', 'd1', 'aabbcc');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('re-queries the authority once the entry has expired', async () => {
    const { service, send, advance } = buildService({ ttlMs: 30_000 });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send).toHaveBeenCalledTimes(2);

    advance(30_000);
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('keys the cache on the certificate, so a different fingerprint is never admitted on a cached result', async () => {
    const { service, send } = buildService({ ttlMs: 30_000 });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send).toHaveBeenCalledTimes(2);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'ddeeff'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a revoked certificate as soon as the TTL lapses', async () => {
    const { service, send, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);

    setAuthority((cmd) =>
      cmd === 'service-client.registry.get'
        ? REGISTRY_ROW
        : {
            data: [
              {
                fingerprint: 'aa:bb:cc',
                revokedAt: '2026-07-28T10:12:13.000Z',
                validTo: '2099-01-01T00:00:00.000Z',
              },
            ],
          },
    );

    advance(30_000);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // The rejection is not cached either: the next request asks again.
    const callsAfterRejection = send.mock.calls.length;
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(send.mock.calls.length).toBeGreaterThan(callsAfterRejection);
  });

  it('does not cache a negative result, so a re-issued certificate is admitted immediately', async () => {
    const { service, setAuthority } = buildService({ ttlMs: 30_000 });

    setAuthority((cmd) =>
      cmd === 'service-client.registry.get' ? REGISTRY_ROW : { data: [] },
    );
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    setAuthority(healthyAuthority);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
  });

  it('admits a recently verified certificate while the authority is down, and says so loudly', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    setAuthority(unreachableAuthority);
    advance(30_000);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);

    const staleEvents = warn.mock.calls
      .map((call) => String(call[0]))
      .filter((message) =>
        message.includes('mtls_certificate_status_stale_served'),
      );
    expect(staleEvents).toHaveLength(1);
    expect(JSON.parse(staleEvents[0])).toMatchObject({
      event: 'mtls_certificate_status_stale_served',
      checkType: 'service-client',
      tenantId: 't1',
      subjectId: 'c1',
      reason: 'authority_unavailable',
    });
  });

  it('probes the downed authority at most once per TTL instead of once per request', async () => {
    const { service, send, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    setAuthority(unreachableAuthority);

    advance(30_000);
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    const afterFirstProbe = send.mock.calls.length;

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send.mock.calls.length).toBe(afterFirstProbe);

    advance(30_000);
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send.mock.calls.length).toBe(afterFirstProbe + 1);
  });

  it('fails closed with 503 once the grace window is past', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 60_000,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    setAuthority(unreachableAuthority);
    advance(60_001);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    const expired = error.mock.calls
      .map((call) => String(call[0]))
      .filter((message) =>
        message.includes('mtls_certificate_status_grace_expired'),
      );
    expect(expired).toHaveLength(1);
  });

  it('never serves a stale result for a certificate it has not verified', async () => {
    const { service, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    setAuthority(unreachableAuthority);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('collapses ten concurrent calls for one key into a single upstream lookup', async () => {
    const { service, send } = buildService({ ttlMs: 30_000 });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
      ),
    );

    expect(results).toEqual(Array.from({ length: 10 }, () => PERMISSIONS));
    // One certificate list + one registry read, for all ten callers.
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('evicts to stay inside the configured entry ceiling', async () => {
    const { service, cache, send } = buildService({
      ttlMs: 30_000,
      maxEntries: 2,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    await service.assertServiceClientCertificateActive('t1', 'c2', 'aabbcc');
    await service.assertServiceClientCertificateActive('t1', 'c3', 'aabbcc');

    expect(cache.size).toBe(2);

    // The evicted key re-queries rather than silently disappearing.
    const before = send.mock.calls.length;
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    expect(send.mock.calls.length).toBe(before + 2);
  });

  it('bypasses the cache entirely when the TTL is configured to zero', async () => {
    const { service, send, cache } = buildService({ ttlMs: 0 });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');
    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    expect(send).toHaveBeenCalledTimes(4);
    expect(cache.size).toBe(0);
  });

  it('clamps a configured grace window to the hard maximum', () => {
    const { service } = buildService({ graceMs: 99_999_999 });

    expect((service as unknown as { graceMs: number }).graceMs).toBe(900_000);
  });
});

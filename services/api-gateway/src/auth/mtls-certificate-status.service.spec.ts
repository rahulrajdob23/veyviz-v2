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
                  adminStatus: 'active',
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

  it('requires a fresh authority result for AI renewal even when a positive cache exists', async () => {
    const { service, identityClient } = makeService({ data: [{ fingerprint: 'aabbcc', validTo: '2036-01-01T00:00:00.000Z' }] });
    await service.assertServiceClientCertificateActive('tenant-a', 'client-a', 'aabbcc');
    identityClient.send.mockImplementation(() => throwError(() => new ServiceUnavailableException('authority unavailable')));
    await expect(service.assertServiceClientCertificateActive('tenant-a', 'client-a', 'aabbcc', true))
      .rejects.toThrow('authority');
  });

  it('fences tenant-wide Topology reads as soon as a verified client switches to MQTT', async () => {
    const certs = { data: [{ fingerprint: 'aabbcc', validTo: '2036-01-01T00:00:00.000Z' }] };
    const { service, identityClient } = makeService(certs);
    await service.assertServiceClientCertificateActive('tenant-a', 'client-a', 'aabbcc');
    let mode = 'mqtt';
    identityClient.send.mockImplementation(({ cmd }) => of(cmd === 'service-client.registry.get'
      ? { data: { adminStatus: 'active', aiDelivery: { mode }, effectiveRuntimePermissions: ['topology.sync.read'] } }
      : certs));
    await expect(service.assertServiceClientCertificateActive('tenant-a', 'client-a', 'aabbcc', 'legacy-topology'))
      .rejects.toThrow('camera-scoped Topology projection');
    mode = 'webhook';
    await expect(service.assertServiceClientCertificateActive('tenant-a', 'client-a', 'aabbcc', 'legacy-topology'))
      .resolves.toEqual(['topology.sync.read']);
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

  // Every NotFound-shaped answer Device Identity can give this path, in the
  // shapes it actually reaches us in over Nest TCP. `RpcException` carrying an
  // object error arrives verbatim (numeric `statusCode`); anything Nest could
  // not classify arrives as `{ status: 'error', message }` -- a STRING status,
  // which is why a bare `status === 404` test can never fire on that branch.
  // All of them mean "this subject cannot be confirmed" and all must be 401.
  // A 503 here would send the caller down the serve-stale path and keep
  // admitting a deleted device or service client for the whole grace window.
  const NOT_FOUND_WIRE_SHAPES: Array<[string, unknown]> = [
    [
      'object status, no active certificate',
      { statusCode: 404, message: 'active certificate not found' },
    ],
    [
      'object status, deleted device',
      { statusCode: 404, message: 'device not found' },
    ],
    [
      'object status, deleted service client',
      {
        statusCode: 404,
        message: 'register the client first in /setup/service-clients',
      },
    ],
    [
      'string status, deleted device',
      { status: 'error', message: 'device not found' },
    ],
    [
      'string status, deleted service client',
      {
        status: 'error',
        message: 'register the client first in /setup/service-clients',
      },
    ],
    // Numeric statusCode sitting beside the string status: the number is the
    // stated answer and must win over the unclassified marker next to it.
    [
      'string status beside a numeric statusCode',
      { status: 'error', statusCode: 404, message: 'gone' },
    ],
    ['bare string rejection, deleted device', 'device not found'],
    [
      'bare string rejection, deleted service client',
      'register the client first in /setup/service-clients',
    ],
    [
      'nested response payload',
      { response: { statusCode: 404, message: 'device not found' } },
    ],
  ];

  it.each(NOT_FOUND_WIRE_SHAPES)(
    'refuses the request outright when Device Identity answers NotFound (%s)',
    async (_label, rejection) => {
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN =
        'internal-test-token';
      const service = new MtlsCertificateStatusService() as any;
      service.identityClient = {
        send: jest.fn().mockReturnValue(throwError(() => rejection)),
      };

      await expect(
        (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
          'tenant-a',
          'device-a',
          'aabbcc',
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  // A 4xx is an ANSWER, not an outage: the call reached Device Identity and
  // came back with a stated reason. It must never be reported as an outage,
  // because an outage is what opens the serve-stale path.
  const AUTHORITY_REFUSAL_WIRE_SHAPES: Array<[string, unknown]> = [
    [
      'rotated internal service token',
      { statusCode: 401, message: 'invalid internal service token' },
    ],
    ['semantic 400', { statusCode: 400, message: 'tenantId is required' }],
    ['403 from the authority', { statusCode: 403, message: 'forbidden' }],
    [
      'no numeric status, token message only',
      { status: 'error', message: 'invalid internal service token' },
    ],
  ];

  it.each(AUTHORITY_REFUSAL_WIRE_SHAPES)(
    'refuses outright when Device Identity refuses this gateway (%s)',
    async (_label, rejection) => {
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN =
        'internal-test-token';
      const service = new MtlsCertificateStatusService() as any;
      service.identityClient = {
        send: jest.fn().mockReturnValue(throwError(() => rejection)),
      };

      await expect(
        (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
          'tenant-a',
          'device-a',
          'aabbcc',
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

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

  // The security point of the whole file. Deleting a service client is a
  // rejection, not an outage, so the serve-stale path must never see it --
  // otherwise a deleted subject keeps being admitted for the full grace window
  // on a certificate the authority has already stopped standing behind.
  //
  // The advance(30_000) below is load-bearing, not scene-setting: the refusal
  // is NOT immediate. Until the TTL lapses the cached positive is returned
  // without asking the authority, so the deletion cannot be seen. The test
  // directly below this one pins that, and the two together are what the
  // MAXIMUM REVOCATION DELAY block in the service is claiming.
  it('refuses a deleted service client once the TTL lapses, instead of serving it for the grace window', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, cache, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);

    setAuthority(() => {
      throw {
        status: 'error',
        message: 'register the client first in /setup/service-clients',
      };
    });
    advance(30_000);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(cache.size).toBe(0);
    expect(
      warn.mock.calls
        .map((call) => String(call[0]))
        .filter((message) =>
          message.includes('mtls_certificate_status_stale_served'),
        ),
    ).toEqual([]);
  });

  // Same correction as above: "once the TTL lapses", not "immediately".
  it('refuses a deleted device once the TTL lapses, instead of serving it for the grace window', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, cache, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await service.assertDeviceCertificateActive('t1', 'd1', 'aabbcc');

    setAuthority(() => {
      throw { status: 'error', message: 'device not found' };
    });
    advance(30_000);

    await expect(
      service.assertDeviceCertificateActive('t1', 'd1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(cache.size).toBe(0);
    expect(
      warn.mock.calls
        .map((call) => String(call[0]))
        .filter((message) =>
          message.includes('mtls_certificate_status_stale_served'),
        ),
    ).toEqual([]);
  });

  // A failure on our own side of the wire (no internal service token) tells us
  // nothing about the authority, so there is no cached trust to fall back on.
  // The corrected bound, half one. A deletion is invisible while the cached
  // positive is younger than the TTL, because no RPC is attempted at all. The
  // service comment used to say a deleted subject is refused on "its next
  // request outright"; it is not, and this is the proof.
  it('keeps admitting a deleted service client until the TTL lapses', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, send, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    const callsAfterConfirmation = send.mock.calls.length;

    setAuthority(() => {
      throw {
        status: 'error',
        message: 'register the client first in /setup/service-clients',
      };
    });

    advance(29_999);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    expect(send.mock.calls.length).toBe(callsAfterConfirmation);

    advance(1);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // The corrected bound, half two. After one failed probe the retryAfter
  // backoff answers the next TTL straight from cache without contacting
  // anyone, so a deletion recorded during that window is not seen until the
  // backoff lapses -- even though the authority is healthy again by then.
  // This is why the service documents up to 2 x TTL, not TTL.
  it('keeps admitting a service client deleted during the retryAfter backoff', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, send, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    // First probe fails as an outage: serve stale, and back off for one TTL.
    setAuthority(unreachableAuthority);
    advance(30_000);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    const callsAfterFailedProbe = send.mock.calls.length;

    // The authority is back and the client has been deleted. Inside the
    // backoff we never ask, so we never find out.
    setAuthority(() => {
      throw {
        status: 'error',
        message: 'register the client first in /setup/service-clients',
      };
    });
    advance(29_999);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
    expect(send.mock.calls.length).toBe(callsAfterFailedProbe);

    advance(1);
    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // The other half of the security point of this file, and the half the
  // deleted-subject tests above do not reach. Device Identity is HEALTHY here
  // and has refused this gateway: a token rotation half-applied answers 401
  // 'invalid internal service token', and a malformed payload answers a
  // semantic 400. Both are answers, not outages. Serving the warm cached
  // positive here would be answering an authentication failure from cached
  // trust, which is the one thing this cache must never do.
  const WARM_CACHE_REFUSALS: Array<[string, unknown]> = [
    [
      'rotated internal service token',
      { statusCode: 401, message: 'invalid internal service token' },
    ],
    ['semantic 400', { statusCode: 400, message: 'tenantId is required' }],
    [
      'no numeric status, token message only',
      { status: 'error', message: 'invalid internal service token' },
    ],
  ];

  it.each(WARM_CACHE_REFUSALS)(
    'fails closed on a warm cache when the authority refuses this gateway (%s)',
    async (_label, rejection) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { service, cache, advance, setAuthority } = buildService({
        ttlMs: 30_000,
        graceMs: 600_000,
      });

      await expect(
        service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
      ).resolves.toEqual(PERMISSIONS);

      setAuthority(() => {
        throw rejection;
      });
      advance(30_000);

      await expect(
        service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      // Zero stale events: the grace window must not open for a refusal.
      expect(
        warn.mock.calls
          .map((call) => String(call[0]))
          .filter((message) =>
            message.includes('mtls_certificate_status_stale_served'),
          ),
      ).toEqual([]);
      // And the positive it was holding is dropped, so the refusal cannot be
      // ridden out by waiting for the next request either.
      expect(cache.size).toBe(0);
      expect(
        error.mock.calls
          .map((call) => String(call[0]))
          .filter((message) =>
            message.includes('mtls_certificate_status_authority_refused'),
          ),
      ).toHaveLength(1);
    },
  );

  // The documented remaining limit, pinned so nobody widens the fail-closed
  // rule to 5xx by accident. A 5xx carries no decision about this subject --
  // it says only that the authority could not complete the question, same as a
  // timeout -- so it stays an outage and may still serve stale.
  it('still serves stale when the authority answers 5xx on a bug of its own', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, advance, setAuthority } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    setAuthority(() => {
      throw { statusCode: 500, message: 'unexpected token in JSON' };
    });
    advance(30_000);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).resolves.toEqual(PERMISSIONS);
  });

  it('does not serve stale when the failure is local rather than an authority outage', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, advance } = buildService({
      ttlMs: 30_000,
      graceMs: 600_000,
    });

    await service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc');

    delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    advance(30_000);

    await expect(
      service.assertServiceClientCertificateActive('t1', 'c1', 'aabbcc'),
    ).rejects.toThrow(/DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN is required/);
    expect(
      warn.mock.calls
        .map((call) => String(call[0]))
        .filter((message) =>
          message.includes('mtls_certificate_status_stale_served'),
        ),
    ).toEqual([]);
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

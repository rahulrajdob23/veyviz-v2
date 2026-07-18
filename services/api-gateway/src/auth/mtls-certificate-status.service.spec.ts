import {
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

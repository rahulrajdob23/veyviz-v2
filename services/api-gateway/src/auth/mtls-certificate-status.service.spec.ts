import { UnauthorizedException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { MtlsCertificateStatusService } from './mtls-certificate-status.service';

describe('MtlsCertificateStatusService', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  function makeService(response: unknown) {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    const topologyClient = {
      send: jest.fn().mockReturnValue(of(response)),
    };
    service.topologyClient = topologyClient;
    return {
      service: service as MtlsCertificateStatusService,
      topologyClient,
    };
  }

  it('accepts active service-client certificate fingerprint matches', async () => {
    const { service, topologyClient } = makeService({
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
    ).resolves.toBeUndefined();
    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.certificates.list' },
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
    ).resolves.toBeUndefined();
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
    const { service, topologyClient } = makeService({
      data: {
        fingerprint: 'AA:BB:CC',
        validTo: '2036-01-01T00:00:00.000Z',
      },
    });

    await expect(
      service.assertDeviceCertificateActive('tenant-a', 'device-a', 'aabbcc'),
    ).resolves.toBeUndefined();
    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'device.certificate.active' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'device-a',
        internalToken: 'internal-test-token',
      }),
    );
  });

  it('rejects device certificate status lookup failures', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    const service = new MtlsCertificateStatusService() as any;
    service.topologyClient = {
      send: jest.fn().mockReturnValue(throwError(() => new Error('not found'))),
    };

    await expect(
      (service as MtlsCertificateStatusService).assertDeviceCertificateActive(
        'tenant-a',
        'device-a',
        'aabbcc',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

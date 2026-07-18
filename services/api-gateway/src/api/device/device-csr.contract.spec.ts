import { BadRequestException, NotFoundException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { DeviceService } from './device.service';
import { DeviceCsrSchema } from '../../dto/device.dto';

describe('Device CSR contract', () => {
  const originalDeviceIdentityInternalServiceToken =
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  const rtspAuth = {
    kickPublishersForPaths: jest.fn().mockResolvedValue(undefined),
  } as any;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN =
      'test-internal-token';
  });

  afterAll(() => {
    if (originalDeviceIdentityInternalServiceToken === undefined) {
      delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    } else {
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN =
        originalDeviceIdentityInternalServiceToken;
    }
  });

  it('rejects malformed non-PEM CSR payload at DTO layer', () => {
    expect(() =>
      DeviceCsrSchema.parse({
        deviceId: 'device-1',
        csr: 'not-a-csr',
      }),
    ).toThrow();
  });

  it('accepts PEM CSR with NEW CERTIFICATE REQUEST envelope', () => {
    expect(() =>
      DeviceCsrSchema.parse({
        deviceId: 'device-1',
        csr: '-----BEGIN NEW CERTIFICATE REQUEST-----\nQUJDRA==\n-----END NEW CERTIFICATE REQUEST-----',
      }),
    ).not.toThrow();
  });

  it('accepts PEM CSR containing escaped newlines from copy/paste clients', () => {
    expect(() =>
      DeviceCsrSchema.parse({
        deviceId: 'device-1',
        csr: '-----BEGIN CERTIFICATE REQUEST-----\\nQUJDRA==\\n-----END CERTIFICATE REQUEST-----',
      }),
    ).not.toThrow();
  });

  it('maps upstream malformed CSR response to deterministic 400', async () => {
    const service = new DeviceService(rtspAuth);
    (service as any).identityClient = {
      send: jest
        .fn()
        .mockReturnValue(
          throwError(() => ({ status: 400, message: 'Invalid CSR format' })),
        ),
    };

    await expect(
      service.csr(
        'tenant-a',
        {
          deviceId: 'device-1',
          csr: '-----BEGIN CERTIFICATE REQUEST-----\nBAD\n-----END CERTIFICATE REQUEST-----',
        },
        'device-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps upstream device-mapping bootstrap validation to deterministic 400', async () => {
    const service = new DeviceService(rtspAuth);
    (service as any).identityClient = {
      send: jest.fn().mockReturnValue(
        throwError(() => ({
          message:
            'device has no camera or agent mappings; add a mapped agentId or mapped cameraId+agentId before issuing bootstrap token',
        })),
      ),
    };

    await expect(
      service.issueBootstrapToken(
        'tenant-a',
        {
          deviceId: 'device-1',
          ttlMinutes: 10,
        },
        'admin-user',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps owner-side bootstrap eligibility rejection to deterministic 400', async () => {
    const service = new DeviceService(rtspAuth);
    (service as any).identityClient = {
      send: jest.fn().mockReturnValue(
        throwError(() => ({
          statusCode: 400,
          message: 'device has no camera or agent mappings',
        })),
      ),
    };

    await expect(
      service.issueBootstrapToken(
        'tenant-a',
        {
          deviceId: 'device-1',
          ttlMinutes: 10,
        },
        'admin-user',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps missing active certificate to deterministic 404 when RPC collapses error shape', async () => {
    const service = new DeviceService(rtspAuth);
    const send = jest
      .fn()
      .mockReturnValueOnce(
        throwError(() => ({
          message: 'Internal server error',
        })),
      )
      .mockReturnValueOnce(
        of({
          data: [],
        }),
      );
    (service as any).identityClient = { send };

    await expect(
      service.getActiveCertificate('tenant-a', 'device-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('forwards valid CSR request to topology service', async () => {
    const service = new DeviceService(rtspAuth);
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (service as any).identityClient = { send };

    const result = await service.csr(
      'tenant-a',
      {
        deviceId: 'device-1',
        csr: '-----BEGIN CERTIFICATE REQUEST-----\nABC\n-----END CERTIFICATE REQUEST-----',
      },
      'device-1',
    );

    expect(send).toHaveBeenCalledWith(
      { cmd: 'device.csr' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'device-1',
        internalToken: 'test-internal-token',
      }),
    );
    expect(result).toEqual({ ok: true });
  });
});

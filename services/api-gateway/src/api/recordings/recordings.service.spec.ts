jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { RecordingsService } from './recordings.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('RecordingsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('resolves recordings list RPC responses before returning to HTTP', async () => {
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(
      of({
        data: [],
        meta: { page: 1, limit: 50, total: 0 },
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new RecordingsService(permissionsResolver as never);

    await expect(
      service.list(
        { page: 1, limit: 50 },
        'tenant-a',
        {
          sub: 'user-1',
          tenantId: 'tenant-a',
          principalType: 'user',
          roles: ['viewer'],
          permissions: ['recording.files.read'],
          raw: {},
        },
        '127.0.0.1',
      ),
    ).resolves.toEqual({
      data: [],
      meta: { page: 1, limit: 50, total: 0 },
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'recordings.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
        query: expect.objectContaining({
          page: 1,
          limit: 50,
          cameraIds: ['cam-1'],
        }),
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1'],
      'recording.files.read',
      '127.0.0.1',
    );
  });

  it('resolves recordings delete RPC responses before returning to HTTP', async () => {
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(of({ deleted: true }));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);

    await expect(
      service.delete(
        'recording-1',
        'tenant-a',
        {
          sub: 'user-1',
          tenantId: 'tenant-a',
          principalType: 'user',
          roles: ['admin'],
          permissions: ['recording.files.delete'],
          raw: {},
        },
        '127.0.0.1',
      ),
    ).resolves.toEqual({ deleted: true });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'recordings.delete' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'recording-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-token',
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('uses recording export permission scope for mobile export metadata lookups', async () => {
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(
      of({
        data: {
          id: 'recording-1',
          cameraId: 'cam-export',
        },
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-export']),
    };
    const service = new RecordingsService(permissionsResolver as never);
    const user = {
      sub: 'user-1',
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      roles: ['viewer'],
      permissions: ['recording.signed_urls.export'],
      raw: {},
    };

    await expect(
      service.getMetadataForMobileExport(
        'recording-1',
        'tenant-a',
        user,
        '127.0.0.1',
      ),
    ).resolves.toEqual({
      data: {
        id: 'recording-1',
        cameraId: 'cam-export',
      },
    });

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1'],
      'recording.signed_urls.export',
      '127.0.0.1',
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: 'recordings.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'recording-1',
        allowedCameraIds: ['cam-export'],
        internalToken: 'test-token',
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('creates a fresh recordings RPC client for each request', async () => {
    const firstClient = {
      send: jest.fn().mockReturnValue(
        of({
          data: [],
          meta: { page: 1, limit: 50, total: 0 },
        }),
      ),
      close: jest.fn(),
    };
    const secondClient = {
      send: jest.fn().mockReturnValue(of({ deleted: true })),
      close: jest.fn(),
    };
    mockedCreateInternalTcpClient
      .mockReturnValueOnce(firstClient as never)
      .mockReturnValueOnce(secondClient as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(undefined),
    } as never);

    await expect(
      service.list({ page: 1, limit: 50 }, 'tenant-a'),
    ).resolves.toEqual({
      data: [],
      meta: { page: 1, limit: 50, total: 0 },
    });
    await expect(service.delete('recording-1', 'tenant-a')).resolves.toEqual({
      deleted: true,
    });

    expect(firstClient.close).toHaveBeenCalledTimes(1);
    expect(secondClient.close).toHaveBeenCalledTimes(1);
    expect(mockedCreateInternalTcpClient).toHaveBeenCalledTimes(2);
    expect(firstClient.send).toHaveBeenCalledWith(
      { cmd: 'recordings.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
      }),
    );
    expect(secondClient.send).toHaveBeenCalledWith(
      { cmd: 'recordings.delete' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'recording-1',
        internalToken: 'test-token',
      }),
    );
  });

  it('intersects requested recording camera scope with permission scope', async () => {
    const close = jest.fn();
    const send = jest
      .fn()
      .mockReturnValue(
        of({ data: [], meta: { page: 1, limit: 50, total: 0 } }),
      );
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-2', 'cam-3']),
    } as never);

    await service.list(
      {
        page: 1,
        limit: 50,
        cameraIds: ['cam-1', 'cam-2'],
        siteId: 'site-a',
        floorId: 'floor-1',
        zoneId: 'zone-1',
      },
      'tenant-a',
      {
        sub: 'user-1',
        tenantId: 'tenant-a',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['recording.files.read'],
        raw: {},
      },
    );

    expect(send).toHaveBeenCalledWith(
      { cmd: 'recordings.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: expect.objectContaining({
          cameraIds: ['cam-2'],
          siteId: 'site-a',
          floorId: 'floor-1',
          zoneId: 'zone-1',
        }),
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not send a recording list RPC for a camera outside permission scope', async () => {
    const send = jest.fn();
    mockedCreateInternalTcpClient.mockReturnValue({
      send,
      close: jest.fn(),
    } as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-allowed']),
    } as never);

    await expect(
      service.list({ page: 1, limit: 25, cameraId: 'cam-denied' }, 'tenant-a', {
        sub: 'user-1',
        tenantId: 'tenant-a',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['recording.files.read'],
        raw: {},
      }),
    ).resolves.toEqual({
      data: [],
      meta: { page: 1, limit: 25, total: 0 },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('closes recordings RPC clients even when the service closes the socket', async () => {
    const close = jest.fn();
    const send = jest
      .fn()
      .mockReturnValue(throwError(() => new Error('Connection closed')));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(undefined),
    } as never);

    await expect(
      service.list({ page: 1, limit: 50 }, 'tenant-a'),
    ).rejects.toThrow(/connection closed/i);

    expect(close).toHaveBeenCalledTimes(1);
  });
});

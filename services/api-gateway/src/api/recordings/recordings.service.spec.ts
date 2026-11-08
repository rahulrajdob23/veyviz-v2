jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { RecordingsService } from './recordings.service';
import { RecordingListQuerySchema } from '../../dto/common';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('RecordingsService', () => {
  it('accepts a site refinement without accepting caller-provided authorized cameras', () => {
    expect(RecordingListQuerySchema.parse({ siteId: 'site-b', cameraIds: ['forged'] }))
      .toEqual({ page: 1, limit: 50, siteId: 'site-b' });
    expect(RecordingListQuerySchema.safeParse({ siteId: '' }).success).toBe(false);
  });
  it('accepts supported location/order/UTC filters and bounds legacy public page-size requests', () => {
    expect(RecordingListQuerySchema.parse({ page: '2', limit: '200', floorId: ' floor-a ', zoneId: ' zone-a ', from: '0', to: '100', order: 'startedAt_asc' }))
      .toEqual({ page: 2, limit: 100, floorId: 'floor-a', zoneId: 'zone-a', from: 0, to: 100, order: 'startedAt_asc' });
    for (const limit of [1, 50, 100, 101, 199, 200]) expect(RecordingListQuerySchema.parse({ limit }).limit).toBe(Math.min(limit, 100));
    for (const query of [{ limit: 201 }, { page: 10_001 }, { from: -1 }, { from: 100, to: 0 }, { from: 8_640_000_000_000_001 }, { floorId: ' ' }]) {
      expect(RecordingListQuerySchema.safeParse(query).success).toBe(false);
    }
  });
  it.each(['kind', 'recordingType', 'type', 'label', 'onlyWithAlerts', 'severity'])('rejects unsupported %s rather than silently returning unfiltered recordings', field => {
    const result = RecordingListQuerySchema.safeParse({ [field]: 'requested-filter' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toContain('no authoritative kind/label or authorized alert join');
  });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('clamps before strict RPC validation and preserves server-wide filtered totals', async () => {
    const response = { data: [{ id: 'recording-a' }], meta: { page: 2, limit: 100, total: 151, hasNext: false, hasNextPage: false } };
    const send = jest.fn().mockReturnValue(of(response));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close: jest.fn() } as never);
    const service = new RecordingsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['resource-a']) } as never);
    await expect(service.list({ page: 2, limit: 200, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a', from: 0, to: 100 }, 'tenant-a')).resolves.toEqual(response);
    expect(send).toHaveBeenCalledWith({ cmd: 'recordings.list' }, expect.objectContaining({ tenantId: 'tenant-a',
      query: expect.objectContaining({ page: 2, limit: 100, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a', from: 0, to: 100, cameraIds: ['resource-a'] }) }));
  });

  it('does not dispatch a camera outside resolved authority even with forged cameraIds and new filters', async () => {
    const send = jest.fn();
    mockedCreateInternalTcpClient.mockReturnValue({ send, close: jest.fn() } as never);
    const service = new RecordingsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['resource-a']) } as never);
    await expect(service.list({ page: 1, limit: 200, cameraId: 'resource-b', cameraIds: ['resource-b'], siteId: 'site-b', floorId: 'floor-b' }, 'tenant-a'))
      .resolves.toEqual({ data: [], meta: { page: 1, limit: 100, total: 0, hasNext: false, hasNextPage: false } });
    expect(send).not.toHaveBeenCalled();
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
        { page: 1, limit: 50, siteId: 'site-a' },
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
          siteId: 'site-a',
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

  it('carries tenant and resolved camera scope into exact recording metadata reads', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { id: 'recording-1' } }));
    mockedCreateInternalTcpClient.mockReturnValue({
      send,
      close: jest.fn(),
    } as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['site-camera-1']),
    } as never);
    await service.getMetadataForForensics('recording-1', 'tenant-a', {
      sub: 'viewer-1',
      tenantId: 'tenant-a',
      principalType: 'user',
      roles: ['viewer'],
      permissions: ['recording.files.read'],
      raw: {},
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'recordings.get' },
      expect.objectContaining({
        id: 'recording-1',
        tenantId: 'tenant-a',
        allowedCameraIds: ['site-camera-1'],
      }),
    );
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

  it('dispatches export request and read through cataloged contracts', async () => {
    const firstClient = {
      send: jest.fn().mockReturnValue(of({ id: 'job-1', status: 'queued' })),
      close: jest.fn(),
    };
    const secondClient = {
      send: jest.fn().mockReturnValue(of({ id: 'job-1', status: 'completed' })),
      close: jest.fn(),
    };
    mockedCreateInternalTcpClient
      .mockReturnValueOnce(firstClient as never)
      .mockReturnValueOnce(secondClient as never);
    const service = new RecordingsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);
    const user = {
      sub: 'user-1',
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      roles: ['operator'],
      permissions: ['recording.signed_urls.export'],
      raw: {},
    };

    await service.requestExport(
      'recording-1',
      'idem-1',
      'tenant-a',
      user,
      '127.0.0.1',
    );
    await service.readExport('job-1', 'tenant-a', user, '127.0.0.1');

    expect(firstClient.send).toHaveBeenCalledWith(
      { cmd: 'recordings.export.request' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-1',
        recordingId: 'recording-1',
        idempotencyKey: 'idem-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-token',
      }),
    );
    expect(secondClient.send).toHaveBeenCalledWith(
      { cmd: 'recordings.export.read' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-1',
        jobId: 'job-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-token',
      }),
    );
  });
});

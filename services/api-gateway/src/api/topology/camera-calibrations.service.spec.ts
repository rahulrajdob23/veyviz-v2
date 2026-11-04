jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { NotFoundException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { CameraCalibrationsService } from './camera-calibrations.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('CameraCalibrationsService gateway client', () => {
  const reviewed = {
    expectedDraftUpdatedAt: '2026-04-15T10:00:00.000Z',
    publishRequestId: 'publication-1',
  };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  it('forwards the exact historical revision to the tenant-scoped camera owner', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { published: { calibrationVersion: 1 } } }));
    mockedCreateInternalTcpClient.mockReturnValueOnce({ send } as never).mockReturnValueOnce({ send: jest.fn() } as never);
    const service = new CameraCalibrationsService({} as never);
    await service.get('tenant-a', 'camera-a', undefined, 1);
    expect(send).toHaveBeenCalledWith({ cmd: 'camera-calibration.get' }, expect.objectContaining({ tenantId: 'tenant-a', registryId: 'camera-a', calibrationVersion: 1, internalToken: 'internal-token' }));
  });

  it('preserves the owner 404 for a foreign tenant after an authorized historical read', async () => {
    const send = jest.fn().mockReturnValueOnce(of({ data: { published: { calibrationVersion: 1 } } }))
      .mockReturnValueOnce(throwError(() => new NotFoundException('camera not found')));
    mockedCreateInternalTcpClient.mockReturnValueOnce({ send } as never).mockReturnValueOnce({ send: jest.fn() } as never);
    const service = new CameraCalibrationsService({} as never);
    await expect(service.get('tenant-a', 'camera-a', undefined, 1)).resolves.toMatchObject({ data: { published: { calibrationVersion: 1 } } });
    await expect(service.get('tenant-b', 'camera-a', undefined, 1)).rejects.toMatchObject({ status: 404 });
    expect(send).toHaveBeenNthCalledWith(2, { cmd: 'camera-calibration.get' }, expect.objectContaining({ tenantId: 'tenant-b', registryId: 'camera-a', calibrationVersion: 1 }));
  });

  it('returns an exact committed retry before resolving changed or disabled taxonomy', async () => {
    const result = { registryId: 'reg-c03', calibrationVersion: 6 };
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          draft: { audit: { updatedAt: '2026-04-15T10:01:00.000Z' } },
          publication: { reviewedPublication: reviewed, result },
        },
      }),
    );
    const ledgerSend = jest
      .fn()
      .mockReturnValue(of({ data: { queued: true } }));
    mockedCreateInternalTcpClient
      .mockReturnValueOnce({ send: topologySend } as never)
      .mockReturnValueOnce({ send: ledgerSend } as never);
    const alertTypes = {
      list: jest.fn().mockRejectedValue(new Error('taxonomy unavailable')),
    };
    const service = new CameraCalibrationsService(alertTypes as never);
    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1', reviewed),
    ).resolves.toEqual({ data: result });
    expect(alertTypes.list).not.toHaveBeenCalled();
    expect(topologySend).toHaveBeenCalledTimes(1);
    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1', {
        ...reviewed,
        expectedDraftUpdatedAt: '2026-04-15T10:02:00.000Z',
      }),
    ).rejects.toThrow('different reviewed draft');
  });

  it('blocks stale review before taxonomy resolution or publication', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          draft: { audit: { updatedAt: '2026-04-15T10:01:00.000Z' } },
        },
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValueOnce({
      send: topologySend,
    } as never);
    const alertTypes = { list: jest.fn() };
    const service = new CameraCalibrationsService(alertTypes as never);
    await expect(
      service.publish('kgf-studio', 'reg-c03', undefined, reviewed),
    ).rejects.toThrow('Drawing draft changed');
    expect(topologySend).toHaveBeenCalledTimes(1);
    expect(alertTypes.list).not.toHaveBeenCalled();
  });

  it('publishes calibration and forwards published geometry to Operations Ledger', async () => {
    const alertTypes = { list: jest.fn().mockResolvedValue([]) };
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          id: 'reg-c03:calibration:v6',
          tenantId: 'kgf-studio',
          registryId: 'reg-c03',
          cameraId: 'cam-03',
          siteId: 'site-ground',
          zoneId: 'zone-reception',
          calibrationVersion: 6,
          entranceLines: [{ id: 'line-entry-1' }],
          perimeterPolygons: [{ id: 'poly-queue-1' }],
          ignoreRegions: [{ id: 'ignore-1' }],
        },
      }),
    );
    const ledgerSend = jest
      .fn()
      .mockReturnValue(of({ data: { queued: true } }));
    mockedCreateInternalTcpClient
      .mockReturnValueOnce({ send: topologySend } as never)
      .mockReturnValueOnce({ send: ledgerSend } as never);
    const service = new CameraCalibrationsService(alertTypes as never);
    topologySend.mockReturnValueOnce(
      of({
        data: {
          draft: { audit: { updatedAt: reviewed.expectedDraftUpdatedAt } },
        },
      }),
    );

    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1', reviewed),
    ).resolves.toEqual({
      data: expect.objectContaining({
        registryId: 'reg-c03',
        calibrationVersion: 6,
      }),
    });

    expect(ledgerSend).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.calibration_published' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        registryId: 'reg-c03',
        cameraId: 'cam-03',
        siteId: 'site-ground',
        zoneId: 'zone-reception',
        calibrationVersion: 6,
        lineIds: ['line-entry-1'],
        polygonIds: ['poly-queue-1'],
        ignoreRegionIds: ['ignore-1'],
        actorId: 'admin-1',
        internalToken: 'internal-token',
      }),
    );
  });

  it('does not hide a successful publish when Operations Ledger sync is unavailable', async () => {
    const alertTypes = { list: jest.fn().mockResolvedValue([]) };
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          id: 'reg-c03:calibration:v6',
          tenantId: 'kgf-studio',
          registryId: 'reg-c03',
          cameraId: 'cam-03',
          siteId: 'site-ground',
          calibrationVersion: 6,
          entranceLines: [],
          perimeterPolygons: [{ id: 'poly-queue-1' }],
        },
      }),
    );
    const ledgerSend = jest
      .fn()
      .mockReturnValue(throwError(() => new Error('ledger down')));
    mockedCreateInternalTcpClient
      .mockReturnValueOnce({ send: topologySend } as never)
      .mockReturnValueOnce({ send: ledgerSend } as never);
    const service = new CameraCalibrationsService(alertTypes as never);
    topologySend.mockReturnValueOnce(
      of({
        data: {
          draft: { audit: { updatedAt: reviewed.expectedDraftUpdatedAt } },
        },
      }),
    );

    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1', reviewed),
    ).resolves.toEqual({
      data: expect.objectContaining({
        registryId: 'reg-c03',
        calibrationVersion: 6,
      }),
    });
  });

  it('retries one transient topology TCP reset when saving a calibration draft', async () => {
    const alertTypes = { list: jest.fn().mockResolvedValue([]) };
    const topologySend = jest
      .fn()
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
        ),
      )
      .mockReturnValueOnce(
        of({
          data: {
            registryId: 'reg-c03',
            draftSaved: true,
          },
        }),
      );
    const ledgerSend = jest.fn();
    mockedCreateInternalTcpClient
      .mockReturnValueOnce({ send: topologySend } as never)
      .mockReturnValueOnce({ send: ledgerSend } as never);
    const service = new CameraCalibrationsService(alertTypes as never);

    await expect(
      service.saveDraft(
        'kgf-studio',
        'reg-c03',
        { entranceLines: [] },
        'admin-1',
      ),
    ).resolves.toEqual({
      data: {
        registryId: 'reg-c03',
        draftSaved: true,
      },
    });
    expect(topologySend).toHaveBeenCalledTimes(2);
  });

  it('validates every mapped Alert Type before saving a draft', async () => {
    const topologySend = jest
      .fn()
      .mockReturnValue(of({ data: { draftSaved: true } }));
    mockedCreateInternalTcpClient.mockReturnValueOnce({
      send: topologySend,
    } as never);
    const alertTypes = {
      list: jest.fn().mockResolvedValue([
        { key: 'lobby_queue', enabled: true },
        { key: 'crowd_alert', enabled: true },
      ]),
    };
    const service = new CameraCalibrationsService(alertTypes as never);

    await expect(
      service.saveDraft('kgf-studio', 'reg-c03', {
        entranceLines: [{ rule: { alertTypeKey: 'lobby_queue' } }],
        perimeterPolygons: [{ rule: { alertTypeKey: 'crowd_alert' } }],
      }),
    ).resolves.toEqual({ data: { draftSaved: true } });
    expect(alertTypes.list).toHaveBeenCalledWith('kgf-studio');
    expect(topologySend).toHaveBeenCalledTimes(1);
  });

  it.each([
    { rows: [], message: 'missing' },
    { rows: [{ key: 'lobby_queue', enabled: false }], message: 'disabled' },
  ])(
    'refuses a mapped Alert Type that is $message before saving',
    async ({ rows }) => {
      const topologySend = jest.fn();
      mockedCreateInternalTcpClient.mockReturnValueOnce({
        send: topologySend,
      } as never);
      const alertTypes = { list: jest.fn().mockResolvedValue(rows) };
      const service = new CameraCalibrationsService(alertTypes as never);

      await expect(
        service.saveDraft('kgf-studio', 'reg-c03', {
          perimeterPolygons: [{ rule: { alertTypeKey: 'lobby_queue' } }],
        }),
      ).rejects.toThrow('Alert Type "lobby_queue" is missing or disabled');
      expect(topologySend).not.toHaveBeenCalled();
    },
  );

  it('rechecks mapped Alert Types before publishing an existing draft', async () => {
    const topologySend = jest
      .fn()
      .mockImplementation((pattern: { cmd: string }) =>
        pattern.cmd === 'camera-calibration.get'
          ? of({
              data: {
                draft: {
                  audit: { updatedAt: reviewed.expectedDraftUpdatedAt },
                  perimeterPolygons: [
                    { rule: { alertTypeKey: 'lobby_queue' } },
                  ],
                },
              },
            })
          : of({ data: { registryId: 'reg-c03', calibrationVersion: 6 } }),
      );
    mockedCreateInternalTcpClient.mockReturnValueOnce({
      send: topologySend,
    } as never);
    const alertTypes = { list: jest.fn().mockResolvedValue([]) };
    const service = new CameraCalibrationsService(alertTypes as never);

    await expect(
      service.publish('kgf-studio', 'reg-c03', undefined, reviewed),
    ).rejects.toThrow('Alert Type "lobby_queue" is missing or disabled');
    expect(topologySend).toHaveBeenCalledTimes(1);
  });

  it('passes current Alert Type scopes to Topology for transactional Drawing rebind validation', async () => {
    const topologySend = jest
      .fn()
      .mockImplementation((pattern: { cmd: string }) =>
        pattern.cmd === 'camera-calibration.get'
          ? of({
              data: {
                draft: {
                  audit: { updatedAt: reviewed.expectedDraftUpdatedAt },
                  perimeterPolygons: [
                    { rule: { alertTypeKey: 'lobby_queue' } },
                  ],
                },
              },
            })
          : of({ data: { registryId: 'reg-c03', calibrationVersion: 6 } }),
      );
    const ledgerSend = jest
      .fn()
      .mockReturnValue(of({ data: { queued: true } }));
    mockedCreateInternalTcpClient
      .mockReturnValueOnce({ send: topologySend } as never)
      .mockReturnValueOnce({ send: ledgerSend } as never);
    const alertTypes = {
      list: jest.fn().mockResolvedValue([
        {
          key: 'lobby_queue',
          enabled: true,
          scope: { siteIds: ['site-ground'], cameraIds: ['cam-03'] },
          label: 'Lobby queue',
          category: 'suspicious',
        },
      ]),
    };
    const service = new CameraCalibrationsService(alertTypes as never);

    await service.publish('kgf-studio', 'reg-c03', 'admin-1', reviewed);

    expect(topologySend.mock.calls[1][1]).toMatchObject({
      tenantId: 'kgf-studio',
      registryId: 'reg-c03',
      actorId: 'admin-1',
      body: reviewed,
      resolvedAlertTypes: {
        lobby_queue: {
          key: 'lobby_queue',
          enabled: true,
          scope: { siteIds: ['site-ground'], cameraIds: ['cam-03'] },
        },
      },
      internalToken: 'internal-token',
    });
  });
});

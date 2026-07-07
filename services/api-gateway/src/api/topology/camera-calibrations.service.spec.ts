jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { CameraCalibrationsService } from './camera-calibrations.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('CameraCalibrationsService gateway client', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  it('publishes calibration and forwards published geometry to Operations Ledger', async () => {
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
    const service = new CameraCalibrationsService();

    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1'),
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
    const service = new CameraCalibrationsService();

    await expect(
      service.publish('kgf-studio', 'reg-c03', 'admin-1'),
    ).resolves.toEqual({
      data: expect.objectContaining({
        registryId: 'reg-c03',
        calibrationVersion: 6,
      }),
    });
  });

  it('retries one transient topology TCP reset when saving a calibration draft', async () => {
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
    const service = new CameraCalibrationsService();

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
});

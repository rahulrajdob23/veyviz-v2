jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(),
  })),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';

describe('CameraCalibrationReadinessService gateway client', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  it('forwards readiness ingest to topology service with tenant from the principal', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { status: 'ready' } }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new CameraCalibrationReadinessService();

    await expect(
      service.ingest('tenant-a', {
        registryId: 'agent-1-cam-01',
        status: 'ready',
      }),
    ).resolves.toEqual({ data: { status: 'ready' } });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'camera-calibration-readiness.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({ registryId: 'agent-1-cam-01' }),
        internalToken: 'internal-token',
      }),
    );
  });

  it('forwards readiness reads to topology service', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { latest: null } }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new CameraCalibrationReadinessService();

    await service.get('tenant-a', 'agent-1-cam-01');

    expect(send).toHaveBeenCalledWith(
      { cmd: 'camera-calibration-readiness.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        internalToken: 'internal-token',
      }),
    );
  });
});

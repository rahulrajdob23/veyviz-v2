jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { DashboardService } from './dashboard.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('DashboardService analytics read-model routing', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  let send: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    send = jest.fn().mockReturnValue(of({ ok: true }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
  });

  afterEach(() => {
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      return;
    }
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  it('targets analytics-service for dashboard read-model calls', () => {
    new DashboardService();

    expect(mockedCreateInternalTcpClient).toHaveBeenCalledWith(
      expect.objectContaining({
        hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
        portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
      }),
    );
  });

  it('sends snapshot requests to analytics-core dashboard commands with auth context', async () => {
    const service = new DashboardService();

    await service.getSnapshot(
      'tenant-a',
      {
        sub: 'user-1',
        principalIds: ['user-1', 'alias-1'],
        principalType: 'user',
      } as never,
      '10.0.0.4',
    );

    expect(send).toHaveBeenCalledWith(
      { cmd: 'dashboard.snapshot' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        authContext: expect.objectContaining({
          principalIds: ['user-1', 'alias-1'],
          permissionId: 'dashboard.snapshots.read',
          sourceIp: '10.0.0.4',
        }),
      }),
    );
  });
});

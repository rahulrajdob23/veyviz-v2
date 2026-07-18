jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { WatchlistService } from './watchlist.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('WatchlistService alert policy owner boundary', () => {
  const originalInternalServiceToken = process.env.INTERNAL_SERVICE_TOKEN;
  const send = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateInternalTcpClient.mockReturnValue({
      send,
      close: jest.fn(),
    } as never);
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalServiceToken;
  });

  it('delegates policy composition to the Watchlist owner', async () => {
    const response = {
      data: {
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'suspicious',
        enabled: true,
        defaultSeverity: 'high',
        notifications: { whatsapp: ['whatsapp:+15550001111'], email: [] },
        legacyWhatsappSubscribers: [],
      },
    };
    send.mockReturnValue(of(response));
    const service = new WatchlistService({
      currentLocale: () => 'en',
    } as never);

    await expect(service.getAlertPolicy('tenant-a')).resolves.toEqual(response);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'watchlist.policy.get' },
      {
        tenantId: 'tenant-a',
        locale: 'en',
        internalToken: 'test-internal-token',
      },
    );
  });

  it('delegates the unchanged public update payload in one owner command', async () => {
    const response = {
      data: {
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'suspicious',
        enabled: false,
        defaultSeverity: 'critical',
        notifications: { email: ['soc@example.com'] },
      },
    };
    send.mockReturnValue(of(response));
    const service = new WatchlistService({
      currentLocale: () => 'en',
    } as never);
    const input = {
      enabled: false,
      defaultSeverity: 'critical' as const,
      notifications: { email: ['soc@example.com'] },
    };

    await expect(service.updateAlertPolicy('tenant-a', input)).resolves.toEqual(
      response,
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: 'watchlist.policy.update' },
      {
        tenantId: 'tenant-a',
        body: input,
        locale: 'en',
        internalToken: 'test-internal-token',
      },
    );
  });
});

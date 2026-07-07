jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { WatchlistService } from './watchlist.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

function watchlistSendCalls() {
  return mockedCreateInternalTcpClient.mock.results.flatMap((result) => {
    const client = result.value as { send?: jest.Mock } | undefined;
    return client?.send?.mock.calls ?? [];
  });
}

describe('WatchlistService alert policy bridge', () => {
  const originalInternalServiceToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateInternalTcpClient.mockReturnValue({
      send: jest.fn().mockReturnValue(
        of({
          data: [],
          matches: [],
          whatsapp: [
            {
              id: 'wa-1',
              phoneNumber: 'whatsapp:+15550001111',
              active: true,
              createdAt: '2026-04-13T00:00:00.000Z',
            },
            {
              id: 'wa-2',
              phoneNumber: 'whatsapp:+15550002222',
              active: false,
              createdAt: '2026-04-13T00:00:00.000Z',
            },
          ],
        }),
      ),
    } as never);
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalServiceToken;
  });

  it('merges legacy watchlist WhatsApp subscribers into the canonical watchlist_match policy', async () => {
    const alertTypesService = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-type-1',
            key: 'watchlist_match',
            label: 'Watchlist match',
            category: 'suspicious',
            enabled: true,
            defaultSeverity: 'high',
            description: 'Live watchlist incidents',
            notifications: {
              whatsapp: ['whatsapp:+15550009999'],
              email: ['secops@example.com'],
            },
          },
        ],
      }),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };

    const service = new WatchlistService(
      appI18n as never,
      alertTypesService as never,
    );

    const result = await service.getAlertPolicy('tenant-a');

    expect(result.data.notifications?.whatsapp).toEqual([
      'whatsapp:+15550009999',
      'whatsapp:+15550001111',
    ]);
    expect(result.data.category).toBe('suspicious');
    expect(result.data.notifications?.email).toEqual(['secops@example.com']);
    expect(result.data.legacyWhatsappSubscribers).toHaveLength(2);
  });

  it('keeps alert policy readable when legacy subscriber enrichment is temporarily unavailable', async () => {
    mockedCreateInternalTcpClient.mockReturnValue({
      send: jest
        .fn()
        .mockReturnValue(throwError(() => new Error('Connection closed'))),
      close: jest.fn(),
    } as never);
    const alertTypesService = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-type-1',
            key: 'watchlist_match',
            label: 'Watchlist match',
            category: 'suspicious',
            enabled: true,
            defaultSeverity: 'high',
            notifications: {
              whatsapp: ['whatsapp:+15550009999'],
              email: ['secops@example.com'],
            },
          },
        ],
      }),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };
    const service = new WatchlistService(
      appI18n as never,
      alertTypesService as never,
    );

    const result = await service.getAlertPolicy('tenant-a');

    expect(result.data.notifications?.whatsapp).toEqual([
      'whatsapp:+15550009999',
    ]);
    expect(result.data.legacyWhatsappSubscribers).toEqual([]);
  });

  it('keeps alert policy readable from defaults when alert taxonomy is temporarily unavailable', async () => {
    const alertTypesService = {
      list: jest.fn().mockRejectedValue(new Error('Connection closed')),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };
    const service = new WatchlistService(
      appI18n as never,
      alertTypesService as never,
    );

    const result = await service.getAlertPolicy('tenant-a');

    expect(result.data.key).toBe('watchlist_match');
    expect(result.data.enabled).toBe(true);
    expect(result.data.notifications?.whatsapp).toEqual([
      'whatsapp:+15550001111',
    ]);
    expect(result.data.legacyWhatsappSubscribers).toHaveLength(2);
  });

  it('persists watchlist_match updates through the shared alert taxonomy service', async () => {
    const updatedPolicy = {
      id: 'alert-type-1',
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: false,
      defaultSeverity: 'critical',
      notifications: {
        whatsapp: ['whatsapp:+15550001111'],
        email: ['lead@example.com'],
      },
    };
    const alertTypesService = {
      list: jest
        .fn()
        .mockResolvedValueOnce({
          data: [
            {
              id: 'alert-type-1',
              key: 'watchlist_match',
              label: 'Watchlist match',
              category: 'suspicious',
              enabled: true,
              defaultSeverity: 'high',
              notifications: {
                whatsapp: [],
                email: [],
              },
            },
          ],
        })
        .mockResolvedValueOnce({ data: [updatedPolicy] })
        .mockResolvedValueOnce({ data: [updatedPolicy] }),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn(),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };

    const service = new WatchlistService(
      appI18n as never,
      alertTypesService as never,
    );

    await service.updateAlertPolicy('tenant-a', {
      enabled: false,
      defaultSeverity: 'critical',
      notifications: {
        whatsapp: ['whatsapp:+15550001111'],
        email: ['lead@example.com'],
      },
    });

    expect(alertTypesService.update).toHaveBeenCalledWith(
      'alert-type-1',
      expect.objectContaining({
        key: 'watchlist_match',
        category: 'suspicious',
        enabled: false,
        defaultSeverity: 'critical',
        notifications: {
          whatsapp: ['whatsapp:+15550001111'],
          email: ['lead@example.com'],
        },
      }),
      'tenant-a',
    );
    expect(alertTypesService.create).not.toHaveBeenCalled();
    expect(watchlistSendCalls()).toContainEqual([
      { cmd: 'watchlist.policy.upsert' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({
          key: 'watchlist_match',
          enabled: false,
          defaultSeverity: 'critical',
        }),
      }),
    ]);
  });

  it('persists global policy scope schedule and alert tags through alert taxonomy', async () => {
    const updatedPolicy = {
      id: 'alert-type-1',
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'critical',
      notifications: { whatsapp: [], email: ['soc@example.com'] },
      scope: { cameraIds: ['cam-main-entry'] },
      schedule: {
        timezone: 'Asia/Kolkata',
        windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '21:00' }],
      },
      alertTags: ['VIP entrance', 'After hours'],
    };
    const alertTypesService = {
      list: jest
        .fn()
        .mockResolvedValueOnce({
          data: [
            {
              id: 'alert-type-1',
              key: 'watchlist_match',
              label: 'Watchlist match',
              category: 'suspicious',
              enabled: true,
              defaultSeverity: 'high',
              notifications: { whatsapp: [], email: [] },
            },
          ],
        })
        .mockResolvedValueOnce({ data: [updatedPolicy] })
        .mockResolvedValueOnce({ data: [updatedPolicy] }),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn(),
    };
    const appI18n = { currentLocale: jest.fn().mockReturnValue('en') };
    const service = new WatchlistService(
      appI18n as never,
      alertTypesService as never,
    );

    await service.updateAlertPolicy('tenant-a', {
      defaultSeverity: 'critical',
      scope: { cameraIds: ['cam-main-entry'] },
      schedule: {
        timezone: 'Asia/Kolkata',
        windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '21:00' }],
      },
      alertTags: ['VIP entrance', 'After hours'],
      notifications: { email: ['soc@example.com'] },
    } as never);

    expect(alertTypesService.update).toHaveBeenCalledWith(
      'alert-type-1',
      expect.objectContaining({
        defaultSeverity: 'critical',
        scope: { cameraIds: ['cam-main-entry'] },
        schedule: {
          timezone: 'Asia/Kolkata',
          windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '21:00' }],
        },
        alertTags: ['VIP entrance', 'After hours'],
      }),
      'tenant-a',
    );
    expect(watchlistSendCalls()).toContainEqual([
      { cmd: 'watchlist.policy.upsert' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({
          defaultSeverity: 'critical',
          scope: { cameraIds: ['cam-main-entry'] },
          alertTags: ['VIP entrance', 'After hours'],
        }),
      }),
    ]);
  });
});

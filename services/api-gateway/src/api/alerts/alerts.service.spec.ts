jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AlertsService } from './alerts.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('AlertsService taxonomy catalog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateInternalTcpClient.mockReturnValue({
      send: jest.fn().mockReturnValue(of({ ok: true })),
    } as never);
  });

  it('returns a sanitized taxonomy catalog and keeps disabled entries', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };
    const alertTypesService = {
      list: jest.fn().mockResolvedValue([
        {
          key: 'intrusion',
          label: 'Forced entry',
          category: 'operational',
          enabled: true,
          isDefault: true,
          notifications: {
            email: ['lead@example.com'],
          },
          thresholds: {
            low: 0,
            medium: 50,
            high: 80,
          },
        },
        {
          key: 'fire',
          label: 'Fire / smoke',
          category: 'operational',
          enabled: false,
          isDefault: true,
          scope: {
            cameraIds: ['cam-1'],
          },
        },
      ]),
    };

    const service = new AlertsService(
      permissionsResolver as never,
      appI18n as never,
      alertTypesService as never,
    );

    const result = await service.taxonomy('tenant-a');

    expect(alertTypesService.list).toHaveBeenCalledWith('tenant-a');
    expect(result).toEqual([
      {
        key: 'intrusion',
        label: 'Forced entry',
        category: 'operational',
        enabled: true,
        isDefault: true,
      },
      {
        key: 'fire',
        label: 'Fire / smoke',
        category: 'operational',
        enabled: false,
        isDefault: true,
      },
    ]);
    expect(result[0]).not.toHaveProperty('notifications');
    expect(result[0]).not.toHaveProperty('thresholds');
    expect(result[1]).not.toHaveProperty('scope');
  });

  it('forwards notification routing writes with the authenticated tenant only', async () => {
    const send = jest.fn().mockReturnValue(of({ recipients: [] }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn() } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    await service.setNotificationRouting('tenant-a', {
      recipients: [
        {
          id: 'email-1',
          label: 'SOC',
          contact: 'soc@example.com',
          channel: 'email',
        },
      ],
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'notification-routing.set' },
      {
        tenantId: 'tenant-a',
        body: {
          recipients: [
            {
              id: 'email-1',
              label: 'SOC',
              contact: 'soc@example.com',
              channel: 'email',
            },
          ],
        },
        internalToken: 'test-internal-token',
      },
    );
  });

  it('rewrites direct alert media read URLs to authenticated app media routes', async () => {
    const send = jest.fn().mockReturnValue(
      of({
        data: [
          {
            id: 'alert-1',
            cameraId: 'cam-1',
            cameraName: 'Gate',
            ts: 1780000000000,
            type: 'watchlist_match',
            severity: 'high',
            payloadShort: 'snapshot',
            snapshotUrl:
              'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?X-Goog-Signature=abc',
            alertRecordingUrl:
              'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/clip.mp4?GoogleAccessId=signer',
            payload: {
              snapshotUrl:
                'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?Expires=1780000900',
            },
          },
        ],
        meta: { page: 1, limit: 50, total: 1 },
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      {
        resolveAllowedCameraIds: jest.fn().mockResolvedValue(undefined),
      } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    const response = await service.list(
      { page: 1, limit: 50 },
      'tenant-a',
      {
        sub: 'user-1',
        tenantId: 'tenant-a',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      },
      '127.0.0.1',
    );

    expect(response).toMatchObject({
      data: [
        {
          id: 'alert-1',
          snapshotUrl: '/web-api/media/alerts/alert-1/preview',
          alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('X-Goog-Signature');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('Expires=1780000900');
  });
});

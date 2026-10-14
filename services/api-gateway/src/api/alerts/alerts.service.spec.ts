jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AlertsService } from './alerts.service';
import { AlertsListQuerySchema } from '../../dto/common';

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

  it.each(['summary', undefined] as const)(
    'forwards list projection %p with the resolved camera scope',
    async (projection) => {
      const response = { data: [], meta: { page: 1, limit: 50, total: 0 } };
      const send = jest.fn().mockReturnValue(of(response));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['cam-allowed']);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        {} as never,
      );
      const user = { sub: 'reader', principalIds: ['reader'], principalType: 'user' };
      const query = AlertsListQuerySchema.parse({
        view: 'incidents', ...(projection ? { projection } : {}),
        status: 'active', siteId: 'site-a', timeBasis: 'detection_event_time',
        from: 1000, to: 2000,
      });
      await expect(service.list(query, 'tenant-a', user as never, '10.0.0.8', 'audit-id-1'))
        .resolves.toEqual(response);
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a', 'user', ['reader'], 'alerts.alerts.read', '10.0.0.8',
      );
      expect(send).toHaveBeenCalledWith({ cmd: 'alerts.list' }, {
        tenantId: 'tenant-a',
        requestId: 'audit-id-1',
        query: { ...query, status: 'active', siteId: 'site-a',
          timeBasis: 'detection_event_time', from: 1000, to: 2000,
          cameraIds: ['cam-allowed'] },
        locale: 'en', internalToken: 'test-internal-token',
      });
      if (projection === undefined) {
        expect(send.mock.calls[0][1].query).not.toHaveProperty('projection');
      }
    },
  );

  it.each(['incidents', undefined] as const)(
    'forwards stats view %p without changing legacy defaults',
    async (view) => {
      const send = jest.fn().mockReturnValue(of({ total: 3 }));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest
        .fn()
        .mockResolvedValue(['cam-allowed']);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'user-1',
        principalIds: ['user-1'],
        principalType: 'user',
        tenantId: 'tenant-a',
      };
      await expect(
        service.stats({
          tenantId: 'tenant-a',
          from: '1000',
          to: '2000',
          siteId: 'site-a',
          view,
          includeBuckets: true,
          user: user as never,
          sourceIp: '10.0.0.8',
        }),
      ).resolves.toEqual({ total: 3 });
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a',
        'user',
        ['user-1'],
        'alerts.stats.read',
        '10.0.0.8',
      );
      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.stats' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          from: 1000,
          to: 2000,
          siteId: 'site-a',
          view,
          includeBuckets: view === 'incidents',
          cameraIds: ['cam-allowed'],
          severity: undefined,
          internalToken: 'test-internal-token',
        }),
      );
    },
  );

  it('uses an empty incident camera scope when no authenticated principal is supplied', async () => {
    const send = jest.fn().mockReturnValue(of({ total: 0 }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn() } as never,
      { currentLocale: () => 'en' } as never,
      {} as never,
    );
    await service.stats({ tenantId: 'tenant-a', view: 'incidents' });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({ cameraIds: [] }),
    );
    await service.stats({ tenantId: 'tenant-a' });
    expect(send).toHaveBeenLastCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({ cameraIds: undefined, view: undefined }),
    );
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
            latestImage: {
              sourceEventId: 'alert-image-1',
              capturedAt: 1780000000000,
              url: '/web-api/media/alerts/alert-image-1/preview',
            },
            snapshotUrl:
              'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-image-1/snapshot.jpg?X-Goog-Signature=abc',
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
          snapshotUrl: '/web-api/media/alerts/alert-image-1/preview',
          latestImage: {
            url: '/web-api/media/alerts/alert-image-1/preview',
          },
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

  it('returns only sanitized, masked delivery proof fields', async () => {
    const recipientHash = `sha256:${'a'.repeat(64)}`;
    const send = jest.fn().mockReturnValueOnce(of({ id: 'alert-1' })).mockReturnValue(
      of({
        data: [
          {
            id: 'job-1',
            tenantId: 'tenant-a',
            sourceDomain: 'alerts',
            sourceId: 'alert-1',
            recipient: 'Owner@example.com',
            recipientHash,
            recipientMasked: 'Owner@example.com',
            channel: 'email',
            provider: 'smtp',
            status: 'failed',
            providerMessageId: 'provider-message-1',
            attemptCount: 2,
            failedAt: '2026-07-10T10:00:00.000Z',
            failureReason:
              'SMTP rejected Owner@example.com at +1 555 000 2222 https://storage.googleapis.com/alerts/file.jpg?X-Goog-Signature=abc apiKey="provider-secret"',
            payload: { to: 'Owner@example.com', token: 'raw-token' },
            payloadSummary: {
              signedUrl:
                'https://storage.googleapis.com/alerts/file.jpg?GoogleAccessId=signer',
            },
            providerRawResponse: { authorization: 'Bearer raw-token' },
            idempotencyKey: 'contains-owner@example.com',
          },
        ],
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    const response = await service.listDeliveries(
      'tenant-a',
      { sourceId: 'alert-1' },
      {
        sub: 'scoped-reader',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIds: ['scoped-reader'],
        roles: ['viewer'],
        permissions: [],
        raw: {},
      },
      '127.0.0.8',
    );
    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'alerts.detail' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['cam-1'],
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'notification-deliveries.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
      }),
    );

    expect(response).toEqual({
      data: [
        {
          id: 'job-1',
          tenantId: 'tenant-a',
          sourceDomain: 'alerts',
          sourceId: 'alert-1',
          channel: 'email',
          provider: 'smtp',
          status: 'failed',
          providerMessageId: 'provider-message-1',
          attemptCount: 2,
          failedAt: '2026-07-10T10:00:00.000Z',
          recipientHash,
          recipientMasked: 'o***r@example.com',
          failureReason:
            'SMTP rejected [redacted-email] at [redacted-phone] [redacted-signed-url] apiKey=[redacted-secret]',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('Owner@example.com');
    expect(serialized).not.toContain('+1 555 000 2222');
    expect(serialized).not.toContain('X-Goog-Signature');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('provider-secret');
    expect(serialized).not.toContain('raw-token');
    expect(serialized).not.toContain('payload');
    expect(serialized).not.toContain('idempotencyKey');
  });

  it.each([404, 503])(
    'does not read delivery jobs when source authorization fails with %p',
    async (statusCode) => {
      const failure = { statusCode, message: 'Source unavailable' };
      const send = jest.fn().mockReturnValue(throwError(() => failure));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest.fn().mockResolvedValue([]);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'scope-denied-reader',
        principalType: 'user' as const,
        principalIds: ['scope-denied-reader'],
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      };

      await expect(
        service.listDeliveries(
          'tenant-a',
          { sourceId: 'canonical-open-event' },
          user,
          '127.0.0.9',
        ),
      ).rejects.toBe(failure);
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a',
        'user',
        ['scope-denied-reader'],
        'alerts.alerts.read',
        '127.0.0.9',
      );
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.detail' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          id: 'canonical-open-event',
          allowedCameraIds: [],
        }),
      );
    },
  );

  it.each(['canonical-open-event', '507f1f77bcf86cd799439011'])(
    'authorizes and reads the same persisted notification source %s',
    async (sourceId) => {
      const send = jest
        .fn()
        .mockReturnValueOnce(of({ id: sourceId, cameraId: 'cam-1' }))
        .mockReturnValueOnce(of({ data: [] }));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const service = new AlertsService(
        { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'scoped-reader',
        tenantId: 'tenant-a',
        principalType: 'user' as const,
        principalIds: ['scoped-reader'],
        roles: ['viewer'],
        permissions: [],
        raw: {},
      };

      await expect(
        service.listDeliveries('tenant-a', { sourceId }, user),
      ).resolves.toEqual({ data: [] });
      expect(send).toHaveBeenNthCalledWith(
        1,
        { cmd: 'alerts.detail' },
        expect.objectContaining({ tenantId: 'tenant-a', id: sourceId }),
      );
      expect(send).toHaveBeenNthCalledWith(
        2,
        { cmd: 'notification-deliveries.list' },
        expect.objectContaining({ tenantId: 'tenant-a', sourceId }),
      );
    },
  );

  it('does not widen delivery source access when the principal is missing', async () => {
    const failure = { statusCode: 404, message: 'Alert not found' };
    const send = jest.fn().mockReturnValue(throwError(() => failure));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolveAllowedCameraIds = jest.fn();
    const service = new AlertsService(
      { resolveAllowedCameraIds } as never,
      { currentLocale: () => 'en' } as never,
      { list: jest.fn() } as never,
    );

    await expect(
      service.listDeliveries('tenant-a', { sourceId: 'alert-1' }),
    ).rejects.toBe(failure);
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'alerts.detail' },
      expect.objectContaining({ allowedCameraIds: [] }),
    );
  });

  it('dispatches alert detail and acknowledge through cataloged contracts', async () => {
    const send = jest.fn().mockReturnValue(of({ id: 'alert-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AlertsService(
      permissionsResolver as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );
    const user = {
      sub: 'user-1',
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      roles: ['operator'],
      permissions: ['alerts.alerts.read', 'alerts.alerts.write'],
      raw: {},
    };

    await service.detail('alert-1', 'tenant-a', user, '127.0.0.1');
    await service.acknowledge(
      'alert-1',
      'tenant-a',
      { idempotencyKey: 'idem-1', note: 'Reviewed' },
      user,
      { sourceIp: '127.0.0.1', requestId: 'request-1' },
    );

    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'alerts.detail' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'alerts.acknowledge' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.write',
        idempotencyKey: 'idem-1',
        actorId: 'user-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });
});

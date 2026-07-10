import { MobileDevicesService } from './mobile-devices.service';

describe('MobileDevicesService device lifecycle', () => {
  const originalEnv = { ...process.env };
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: [],
    raw: {},
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_PUSH_TOKEN_HASH_SECRET: 'test-mobile-push-token-secret',
      MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET: 'test-mobile-push-token-encryption-secret',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('hashes push tokens before sending device registration to topology', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        deviceId: 'device-1',
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '18.0',
        pushTokenHash: 'must-not-return',
        encryptedPushToken: 'must-not-return-encrypted',
        pushToken: 'raw-token-from-topology',
      },
    });

    const result = await service.registerDevice(
      'tenant-a',
      {
        deviceId: 'device-1',
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '18.0',
        pushToken: 'raw-push-token',
      },
      user,
      {
        requestId: 'req-1',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
      },
    );

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.device.register',
      'tenant-a',
      expect.objectContaining({
        requestId: 'req-1',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
        body: {
          principalSub: 'operator-1',
          device: expect.objectContaining({
            deviceId: 'device-1',
            platform: 'ios',
            appVersion: '1.0.0',
            osVersion: '18.0',
            pushTokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
            encryptedPushToken: expect.stringMatching(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/),
          }),
        },
      }),
    );
    expect(JSON.stringify(sendTopology.mock.calls[0])).not.toContain('raw-push-token');
    const topologyDevice = (
      sendTopology.mock.calls[0]?.[2] as {
        body: { device: { encryptedPushToken: string } };
      }
    ).body.device;
    expect(topologyDevice.encryptedPushToken).not.toContain('raw-push-token');
    expect(JSON.stringify(result)).not.toMatch(/pushToken|must-not-return|raw-token/i);
    expect(result).toEqual({
      data: {
        deviceId: 'device-1',
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '18.0',
        lastSeenAt: undefined,
        disabledAt: undefined,
      },
      meta: {},
    });
  });

  it('fails closed when a push token is supplied without encryption config', async () => {
    delete process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET;
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    await expect(
      service.registerDevice(
        'tenant-a',
        {
          deviceId: 'device-1',
          platform: 'ios',
          appVersion: '1.0.0',
          pushToken: 'raw-push-token',
        },
        user,
      ),
    ).rejects.toThrow('mobile push token encryption secret is not configured');
    expect(sendTopology).not.toHaveBeenCalled();
  });

  it('fails closed before topology calls when device registration lacks a principal', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    await expect(
      service.registerDevice(
        'tenant-a',
        {
          deviceId: 'device-1',
          platform: 'ios',
          appVersion: '1.0.0',
          pushToken: 'raw-push-token',
        },
        undefined,
      ),
    ).rejects.toThrow('authenticated mobile principal is required');
    expect(sendTopology).not.toHaveBeenCalled();
  });

  it('unregisters devices only for the current principal and forwards audit metadata', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        unregistered: true,
        revokedSessions: 2,
        internalToken: 'must-not-return',
      },
    });

    const result = await service.unregisterDevice(
      'tenant-a',
      'device-1',
      user,
      {
        requestId: 'req-unregister',
        sourceIp: '10.0.0.6',
        userAgent: 'app',
      },
    );

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.device.unregister',
      'tenant-a',
      {
        id: 'device-1',
        requestId: 'req-unregister',
        sourceIp: '10.0.0.6',
        userAgent: 'app',
        body: { principalSub: 'operator-1' },
      },
    );
    expect(JSON.stringify(result)).not.toMatch(/internalToken|must-not-return/i);
    expect(result).toEqual({
      data: {
        unregistered: true,
        revokedSessions: 2,
      },
      meta: {},
    });
  });

  it('lists devices only for the current principal and forwards audit metadata', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: [
        {
          deviceId: 'device-1',
          platform: 'ios',
          pushTokenHash: 'must-not-return',
        },
      ],
    });

    const result = await service.listDevices('tenant-a', user, '10', {
      requestId: 'req-device-list',
      sourceIp: '10.0.0.8',
      userAgent: 'app',
    });

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.devices.list',
      'tenant-a',
      {
        requestId: 'req-device-list',
        sourceIp: '10.0.0.8',
        userAgent: 'app',
        query: {
          principalSub: 'operator-1',
          limit: 10,
        },
      },
    );
    expect(result).toEqual({
      data: [
        {
          deviceId: 'device-1',
          platform: 'ios',
          appVersion: undefined,
          osVersion: undefined,
          lastSeenAt: undefined,
          disabledAt: undefined,
        },
      ],
      meta: { count: 1 },
    });
    expect(JSON.stringify(result)).not.toMatch(/pushToken|must-not-return/i);
  });

  it('clamps device list limits before topology calls', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: [],
    });

    await service.listDevices('tenant-a', user, '500');

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.devices.list',
      'tenant-a',
      expect.objectContaining({
        query: expect.objectContaining({
          principalSub: 'operator-1',
          limit: 100,
        }),
      }),
    );
  });
});

describe('MobileDevicesService notifications', () => {
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: ['alerts.alerts.read'],
    raw: {},
  };

  it('lists only notifications whose resources are still visible to the user', async () => {
    const mobileOps = {
      alertDetail: jest
        .fn()
        .mockResolvedValueOnce({ data: { id: 'alert-1' } })
        .mockResolvedValueOnce({ data: null }),
    };
    const service = new MobileDevicesService(mobileOps as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: [
        {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          resourceType: 'alert',
          resourceId: 'alert-1',
          pushTokenHash: 'must-not-return',
        },
        {
          notificationId: 'notif-2',
          type: 'alert.created',
          title: 'Other alert',
          resourceType: 'alert',
          resourceId: 'alert-2',
        },
      ],
      meta: { limit: 25, nextCursor: null },
    });

    const result = await service.listNotifications(
      'tenant-a',
      { limit: '25' },
      user,
      {
        requestId: 'req-list-notifications',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
      },
    );

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.notifications.list',
      'tenant-a',
      {
        requestId: 'req-list-notifications',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
        query: {
          principalSub: 'operator-1',
          limit: 25,
          cursor: undefined,
          unreadOnly: undefined,
        },
      },
    );
    expect(mobileOps.alertDetail).toHaveBeenCalledWith(
      'alert-1',
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: [
        {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          body: undefined,
          resourceType: 'alert',
          resourceId: 'alert-1',
          readAt: undefined,
          createdAt: undefined,
          expiresAt: undefined,
        },
      ],
      meta: { limit: 25, nextCursor: null, count: 1 },
    });
    expect(JSON.stringify(result)).not.toMatch(/pushToken|must-not-return/i);
  });

  it('clamps notification list limits before topology calls', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: [],
      meta: { limit: 100, nextCursor: null },
    });

    await service.listNotifications('tenant-a', { limit: '999' }, user);

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.notifications.list',
      'tenant-a',
      expect.objectContaining({
        query: expect.objectContaining({
          principalSub: 'operator-1',
          limit: 100,
        }),
      }),
    );
  });

  it('marks notifications read through the principal-scoped topology command', async () => {
    const service = new MobileDevicesService({} as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notificationIds: ['notif-1'],
        modifiedCount: 1,
        readCount: 1,
        internalToken: 'must-not-return',
        pushTokenHash: 'hashed-token',
        mediaUrl: '/web-api/media/unsafe.jpg',
        bucket: 'tenant-private',
      },
    });

    const result = await service.markNotificationsRead(
      'tenant-a',
      { notificationIds: ['notif-1'] },
      user,
      { requestId: 'req-1', sourceIp: '10.0.0.5', userAgent: 'app' },
    );

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.notifications.read',
      'tenant-a',
      {
        requestId: 'req-1',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
        body: {
          principalSub: 'operator-1',
          notificationIds: ['notif-1'],
        },
      },
    );
    expect(result).toEqual({
      data: {
        notificationIds: ['notif-1'],
        modifiedCount: 1,
        readCount: 1,
      },
      meta: {
        action: 'notifications_marked_read',
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /internalToken|must-not-return|pushTokenHash|hashed-token|web-api|tenant-private/i,
    );
  });

  it('denies notification resolution when the referenced resource is no longer visible', async () => {
    const mobileOps = {
      cameraDetail: jest.fn().mockResolvedValue({ data: null }),
    };
    const service = new MobileDevicesService(mobileOps as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notificationId: 'notif-1',
        type: 'camera.offline',
        title: 'Camera offline',
        resourceType: 'camera',
        resourceId: 'cam-1',
      },
    });

    const result = await service.resolveNotification(
      'tenant-a',
      { notificationId: 'notif-1' },
      user,
      {
        requestId: 'req-resolve-notification',
        sourceIp: '10.0.0.7',
        userAgent: 'app',
      },
    );

    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.notification.get',
      'tenant-a',
      {
        id: 'notif-1',
        requestId: 'req-resolve-notification',
        sourceIp: '10.0.0.7',
        userAgent: 'app',
        query: { principalSub: 'operator-1' },
      },
    );
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_PERMISSION_DENIED',
        message: 'Notification is not available for this user.',
        retryable: false,
      },
      meta: {},
    });
  });

  it.each([
    ['alert', 'alert-1', 'alertDetail'],
    ['camera', 'camera-1', 'cameraDetail'],
    ['recording', 'recording-1', 'recordingDetail'],
    ['lnpr', 'visit-1', 'lnprVisitDetail'],
  ] as const)(
    'omits %s notifications from list and denies resolve when resource is invisible',
    async (resourceType, resourceId, methodName) => {
      const mobileOps = {
        alertDetail: jest.fn().mockResolvedValue({ data: null }),
        cameraDetail: jest.fn().mockResolvedValue({ data: null }),
        recordingDetail: jest.fn().mockResolvedValue({ data: null }),
        lnprVisitDetail: jest.fn().mockResolvedValue({ data: null }),
      };
      const service = new MobileDevicesService(mobileOps as never);
      const sendTopology = jest.spyOn(service as any, 'sendTopology');
      sendTopology.mockResolvedValueOnce({
        data: [
          {
            notificationId: `notif-${resourceType}`,
            type: `${resourceType}.event`,
            title: `${resourceType} event`,
            resourceType,
            resourceId,
          },
        ],
        meta: { limit: 25, nextCursor: null },
      });

      const list = await service.listNotifications('tenant-a', {}, user, {
        sourceIp: '10.0.0.5',
      });

      expect(list).toEqual({
        data: [],
        meta: { limit: 25, nextCursor: null, count: 0 },
      });
      expect(mobileOps[methodName]).toHaveBeenCalledWith(
        resourceId,
        'tenant-a',
        user,
        '10.0.0.5',
      );

      sendTopology.mockResolvedValueOnce({
        data: {
          notificationId: `notif-${resourceType}`,
          type: `${resourceType}.event`,
          title: `${resourceType} event`,
          resourceType,
          resourceId,
        },
      });

      const resolved = await service.resolveNotification(
        'tenant-a',
        { notificationId: `notif-${resourceType}` },
        user,
        { sourceIp: '10.0.0.6' },
      );

      expect(resolved).toEqual({
        data: null,
        error: {
          code: 'MOBILE_PERMISSION_DENIED',
          message: 'Notification is not available for this user.',
          retryable: false,
        },
        meta: {},
      });
    },
  );

  it.each([
    ['unknown-resource-type', { resourceType: 'admin', resourceId: 'admin-1' }],
    ['missing-resource-id', { resourceType: 'alert' }],
    ['missing-resource-type', { resourceId: 'alert-1' }],
  ] as const)('denies notification resolution for malformed deep-link target %s', async (_caseName, resource) => {
    const mobileOps = {
      alertDetail: jest.fn(),
      cameraDetail: jest.fn(),
      recordingDetail: jest.fn(),
      lnprVisitDetail: jest.fn(),
    };
    const service = new MobileDevicesService(mobileOps as never);
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notificationId: 'notif-bad-target',
        type: 'notification.deep_link',
        title: 'Open target',
        ...resource,
      },
    });

    const result = await service.resolveNotification(
      'tenant-a',
      { notificationId: 'notif-bad-target' },
      user,
      { sourceIp: '10.0.0.9' },
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_PERMISSION_DENIED',
        message: 'Notification is not available for this user.',
        retryable: false,
      },
      meta: {},
    });
    expect(mobileOps.alertDetail).not.toHaveBeenCalled();
    expect(mobileOps.cameraDetail).not.toHaveBeenCalled();
    expect(mobileOps.recordingDetail).not.toHaveBeenCalled();
    expect(mobileOps.lnprVisitDetail).not.toHaveBeenCalled();
  });

  it.each([
    ['alert', 'alertDetail'],
    ['camera', 'cameraDetail'],
    ['recording', 'recordingDetail'],
    ['lnpr', 'lnprVisitDetail'],
  ] as const)('denies notification resolution when %s permission recheck throws', async (resourceType, methodName) => {
    const mobileOps = {
      alertDetail: jest.fn(),
      cameraDetail: jest.fn(),
      recordingDetail: jest.fn(),
      lnprVisitDetail: jest.fn(),
    };
    mobileOps[methodName].mockRejectedValue(new Error('permission service unavailable'));
    const service = new MobileDevicesService(mobileOps as never);
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notificationId: `notif-${resourceType}-throw`,
        type: `${resourceType}.event`,
        title: `${resourceType} event`,
        resourceType,
        resourceId: 'resource-1',
      },
    });

    const result = await service.resolveNotification(
      'tenant-a',
      { notificationId: `notif-${resourceType}-throw` },
      user,
      { sourceIp: '10.0.0.10' },
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_PERMISSION_DENIED',
        message: 'Notification is not available for this user.',
        retryable: false,
      },
      meta: {},
    });
    expect(mobileOps[methodName]).toHaveBeenCalledWith(
      'resource-1',
      'tenant-a',
      user,
      '10.0.0.10',
    );
  });

  it('does not return plate text or media URLs from notification payloads', async () => {
    const mobileOps = {
      lnprVisitDetail: jest.fn().mockResolvedValue({ data: { id: 'visit-1' } }),
    };
    const service = new MobileDevicesService(mobileOps as never);
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: [
        {
          notificationId: 'notif-lnpr',
          type: 'lnpr.hit',
          title: 'Plate KA01AB1234 matched',
          body: 'Open https://storage.googleapis.com/private/snapshot.jpg',
          resourceType: 'lnpr',
          resourceId: 'visit-1',
        },
      ],
      meta: {},
    });

    const result = await service.listNotifications('tenant-a', {}, user);

    expect(JSON.stringify(result)).not.toMatch(
      /KA01AB1234|storage\.googleapis|https?:\/\//,
    );
    expect(result.data).toEqual([
      {
        notificationId: 'notif-lnpr',
        type: 'lnpr.hit',
        title: 'Mobile notification',
        body: undefined,
        resourceType: 'lnpr',
        resourceId: 'visit-1',
        readAt: undefined,
        createdAt: undefined,
        expiresAt: undefined,
      },
    ]);
  });
});

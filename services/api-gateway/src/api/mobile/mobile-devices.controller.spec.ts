import 'reflect-metadata';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { MobileDevicesController } from './mobile-devices.controller';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

describe('MobileDevicesController', () => {
  const originalEnv = { ...process.env };
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: ['alerts.alerts.read'],
    raw: {},
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('wraps device registration responses and forwards audit metadata', async () => {
    const service = {
      registerDevice: jest.fn().mockResolvedValue({
        data: {
          deviceId: 'device-1',
          platform: 'ios',
        },
        meta: { action: 'device_registered' },
      }),
    };
    const controller = new MobileDevicesController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = {
      clientDeviceId: 'device-1',
      platform: 'ios',
      pushToken: 'raw-push-token',
    };

    const result = await controller.register('tenant-a', body, {
      id: 'req-device-register',
      user,
      headers: { 'user-agent': 'VeyvizMobile/1.0' },
      ip: '10.0.0.5',
    } as never);

    expect(service.registerDevice).toHaveBeenCalledWith(
      'tenant-a',
      {
        ...body,
        pushToken: undefined,
      },
      user,
      {
        requestId: 'req-device-register',
        sourceIp: '10.0.0.5',
        userAgent: 'VeyvizMobile/1.0',
      },
    );
    expect(result).toEqual({
      data: {
        deviceId: 'device-1',
        platform: 'ios',
      },
      meta: {
        action: 'device_registered',
        requestId: 'req-device-register',
        serverTime: expect.any(String),
      },
    });
  });

  it('forwards push tokens only when mobile push is enabled', async () => {
    process.env.MOBILE_PUSH_ENABLED = 'true';
    const service = {
      registerDevice: jest.fn().mockResolvedValue({
        data: {
          deviceId: 'device-1',
          platform: 'android',
        },
        meta: {},
      }),
    };
    const controller = new MobileDevicesController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = {
      deviceId: 'device-1',
      platform: 'android',
      appVersion: '1.0.0',
      pushToken: 'raw-push-token',
    };

    await controller.register('tenant-a', body, {
      id: 'req-push-enabled',
      user,
      headers: {},
    } as never);

    expect(service.registerDevice).toHaveBeenCalledWith(
      'tenant-a',
      body,
      user,
      expect.objectContaining({
        requestId: 'req-push-enabled',
      }),
    );
  });

  it('wraps device list responses and forwards audit metadata', async () => {
    const service = {
      listDevices: jest.fn().mockResolvedValue({
        data: [
          {
            deviceId: 'device-1',
            platform: 'ios',
          },
        ],
        meta: { count: 1 },
      }),
    };
    const controller = new MobileDevicesController(
      service as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.list('tenant-a', '10', {
      id: 'req-device-list',
      user,
      headers: { 'user-agent': 'VeyvizMobile/1.0' },
      ip: '10.0.0.8',
    } as never);

    expect(service.listDevices).toHaveBeenCalledWith('tenant-a', user, '10', {
      requestId: 'req-device-list',
      sourceIp: '10.0.0.8',
      userAgent: 'VeyvizMobile/1.0',
    });
    expect(result).toEqual({
      data: [
        {
          deviceId: 'device-1',
          platform: 'ios',
        },
      ],
      meta: {
        count: 1,
        requestId: 'req-device-list',
        serverTime: expect.any(String),
      },
    });
  });

  it('rejects notification reads when the mobile API flag is disabled', async () => {
    delete process.env.MOBILE_API_V1_ENABLED;
    const service = {
      markNotificationsRead: jest.fn(),
    };
    const controller = new MobileDevicesController(
      service as never,
      new MobileFeatureFlagsService(),
    );

    await expect(
      controller.readNotifications(
        'tenant-a',
        { notificationIds: ['notif-1'] },
        {
          id: 'req-disabled',
          user,
          headers: {},
        } as never,
      ),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_PERMISSION_DENIED',
          requestId: 'req-disabled',
        }),
      },
    });
    expect(service.markNotificationsRead).not.toHaveBeenCalled();
  });

  it('wraps notification resolve responses and forwards audit metadata', async () => {
    const service = {
      resolveNotification: jest.fn().mockResolvedValue({
        data: {
          notificationId: 'notif-1',
          targetType: 'alert',
          targetId: 'alert-1',
        },
        meta: { action: 'notification_resolved' },
      }),
    };
    const controller = new MobileDevicesController(
      service as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.resolveNotification(
      'tenant-a',
      { notificationId: 'notif-1' },
      {
        id: 'req-resolve',
        user,
        headers: { 'user-agent': 'VeyvizMobile/1.0' },
        ip: '10.0.0.6',
      } as never,
    );

    expect(service.resolveNotification).toHaveBeenCalledWith(
      'tenant-a',
      { notificationId: 'notif-1' },
      user,
      {
        requestId: 'req-resolve',
        sourceIp: '10.0.0.6',
        userAgent: 'VeyvizMobile/1.0',
      },
    );
    expect(result).toEqual({
      data: {
        notificationId: 'notif-1',
        targetType: 'alert',
        targetId: 'alert-1',
      },
      meta: {
        action: 'notification_resolved',
        requestId: 'req-resolve',
        serverTime: expect.any(String),
      },
    });
  });

  it('marks sensitive device and notification routes as no-store', () => {
    expectNoStoreHeader('register');
    expectNoStoreHeader('list');
    expectNoStoreHeader('unregister');
    expectNoStoreHeader('notifications');
    expectNoStoreHeader('readNotifications');
    expectNoStoreHeader('resolveNotification');
  });

  it('declares explicit route permissions for device and notification surfaces', () => {
    expectPermissions('register', ['topology.sites.read']);
    expectPermissions('list', ['topology.sites.read']);
    expectPermissions('unregister', ['topology.sites.read']);
    expectPermissions('notifications', ['alerts.alerts.read']);
    expectPermissions('readNotifications', ['alerts.alerts.read']);
    expectPermissions('resolveNotification', ['alerts.alerts.read']);
  });
});

function expectNoStoreHeader(methodName: string) {
  const method = (
    MobileDevicesController.prototype as unknown as Record<string, object>
  )[methodName];
  const headers = Reflect.getMetadata(HEADERS_METADATA, method);

  expect(headers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Cache-Control',
        value: 'no-store',
      }),
    ]),
  );
}

function expectPermissions(methodName: string, permissions: string[]) {
  const method = (
    MobileDevicesController.prototype as unknown as Record<string, object>
  )[methodName];

  expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toEqual(permissions);
}

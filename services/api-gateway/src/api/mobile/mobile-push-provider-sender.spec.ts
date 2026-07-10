import { MobilePushProviderSender, createMobilePushProviderSenderFromEnv } from './mobile-push-provider-sender';

describe('MobilePushProviderSender', () => {
  it('is disabled by default from env', () => {
    expect(createMobilePushProviderSenderFromEnv({ env: {} })).toBeUndefined();
  });

  it('builds FCM v1 requests without leaking provider token in body', () => {
    const sender = new MobilePushProviderSender({
      fcmProjectId: 'veyviz-mobile',
      fcmBearerToken: 'fcm-provider-secret-token',
    });

    const request = sender.buildRequest({
      provider: 'fcm',
      token: 'raw-fcm-device-token',
      payload: {
        title: 'Critical alert',
        body: 'HQ entrance',
        data: {
          notificationId: 'notif-1',
          type: 'alert.created',
          resourceType: 'alert',
          resourceId: 'alert-1',
        },
      },
    });

    expect(request.url).toBe('https://fcm.googleapis.com/v1/projects/veyviz-mobile/messages:send');
    expect(request.headers.authorization).toBe('Bearer fcm-provider-secret-token');
    expect(JSON.parse(request.body)).toEqual({
      message: {
        token: 'raw-fcm-device-token',
        notification: { title: 'Critical alert', body: 'HQ entrance' },
        data: {
          notificationId: 'notif-1',
          type: 'alert.created',
          resourceType: 'alert',
          resourceId: 'alert-1',
        },
      },
    });
    expect(request.body).not.toContain('fcm-provider-secret-token');
  });

  it('builds APNs alert requests with token only in the device URL and bearer only in headers', () => {
    const sender = new MobilePushProviderSender({
      apnsBundleId: 'com.veyviz.mobile',
      apnsBearerToken: 'apns-provider-secret-token',
    });

    const request = sender.buildRequest({
      provider: 'apns',
      token: 'raw-apns-device-token',
      payload: {
        title: 'Camera offline',
        data: {
          notificationId: 'notif-2',
          type: 'camera.offline',
          resourceType: 'camera',
          resourceId: 'camera-1',
        },
      },
    });

    expect(request.url).toBe('https://api.push.apple.com/3/device/raw-apns-device-token');
    expect(request.headers.authorization).toBe('bearer apns-provider-secret-token');
    expect(request.headers['apns-topic']).toBe('com.veyviz.mobile');
    expect(JSON.parse(request.body)).toEqual({
      aps: {
        alert: { title: 'Camera offline', body: '' },
        sound: 'default',
      },
      data: {
        notificationId: 'notif-2',
        type: 'camera.offline',
        resourceType: 'camera',
        resourceId: 'camera-1',
      },
    });
    expect(request.body).not.toContain('apns-provider-secret-token');
  });

  it('sends through injected transport and redacts provider failures', async () => {
    const transport = {
      send: jest.fn().mockResolvedValue({
        status: 401,
        body: 'bad bearer provider-secret-token token raw-fcm-device-token',
      }),
    };
    const sender = new MobilePushProviderSender({
      fcmProjectId: 'veyviz-mobile',
      fcmBearerToken: 'fcm-provider-secret-token',
      transport,
    });

    await expect(
      sender.send({
        provider: 'fcm',
        token: 'raw-fcm-device-token',
        payload: { data: { notificationId: 'notif-1' } },
      }),
    ).rejects.toThrow(/Mobile push provider fcm failed with 401/);
    await expect(
      sender.send({
        provider: 'fcm',
        token: 'raw-fcm-device-token',
        payload: { data: { notificationId: 'notif-1' } },
      }),
    ).rejects.not.toThrow(/provider-secret-token|raw-fcm-device-token/);
  });

  it('can be enabled from env only when explicitly requested', () => {
    const sender = createMobilePushProviderSenderFromEnv({
      env: {
        MOBILE_PUSH_PROVIDER_SENDER_ENABLED: 'true',
        MOBILE_FCM_PROJECT_ID: 'veyviz-mobile',
        MOBILE_FCM_BEARER_TOKEN: 'fcm-provider-secret-token',
      },
      transport: { send: jest.fn() },
    });

    expect(sender).toBeInstanceOf(MobilePushProviderSender);
  });
});
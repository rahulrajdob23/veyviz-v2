import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { MobilePushFanoutService } from './mobile-push-fanout.service';

describe('MobilePushFanoutService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_TOKEN_HASH_SECRET: 'hash-secret',
      MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET: 'encrypt-secret',
      MOBILE_FCM_PROJECT_ID: 'veyviz-mobile',
      MOBILE_FCM_CREDENTIALS_SECRET_REF: 'projects/test/secrets/fcm',
      MOBILE_APNS_BUNDLE_ID: 'com.veyviz.mobile',
      MOBILE_APNS_TEAM_ID: 'TEAM123456',
      MOBILE_APNS_KEY_ID: 'KEY1234567',
      MOBILE_APNS_KEY_SECRET_REF: 'projects/test/secrets/apns',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns readiness blockers without touching topology when fanout is not configured', async () => {
    delete process.env.MOBILE_FCM_CREDENTIALS_SECRET_REF;
    delete process.env.MOBILE_APNS_KEY_SECRET_REF;
    const service = new MobilePushFanoutService();
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    const result = await service.planNotificationFanout('tenant-a', 'notif-1', {
      requestId: 'req-push',
    });

    expect(sendTopology).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: {
        notificationId: 'notif-1',
        dryRun: true,
        ready: false,
        providers: { fcm: 0, apns: 0 },
        recipientCount: 0,
        blockers: ['push_provider_not_configured'],
      },
      meta: { action: 'mobile_push_fanout_planned' },
    });
  });

  it('plans notification-scoped recipients without returning decrypted push tokens', async () => {
    const service = new MobilePushFanoutService();
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notification: {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          body: 'HQ entrance',
          resourceType: 'alert',
          resourceId: 'alert-1',
        },
        recipients: [
          {
            deviceId: 'android-1',
            platform: 'android',
            encryptedPushToken: encryptToken('raw-fcm-token'),
          },
          {
            deviceId: 'ios-1',
            platform: 'ios',
            encryptedPushToken: encryptToken('raw-apns-token'),
          },
        ],
      },
    });

    const result = await service.planNotificationFanout('tenant-a', 'notif-1', {
      requestId: 'req-push',
      sourceIp: '10.0.0.5',
      userAgent: 'app',
    });

    expect((service as any).sendTopology).toHaveBeenCalledWith(
      'mobile.push.recipients.list',
      'tenant-a',
      {
        id: 'notif-1',
        requestId: 'req-push',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
      },
    );
    expect(result).toEqual({
      data: {
        notificationId: 'notif-1',
        dryRun: true,
        ready: true,
        providers: { fcm: 1, apns: 1 },
        recipientCount: 2,
        failedCount: 0,
        skippedCount: 0,
        notification: {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          body: 'HQ entrance',
          resourceType: 'alert',
          resourceId: 'alert-1',
        },
      },
      meta: { action: 'mobile_push_fanout_planned' },
    });
    expect(JSON.stringify(result)).not.toMatch(/raw-fcm-token|raw-apns-token|encryptedPushToken/i);
  });

  it('passes raw tokens only to the injected sender boundary', async () => {
    const service = new MobilePushFanoutService();
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notification: {
          notificationId: 'notif-1',
          type: 'camera.offline',
          title: 'Camera offline',
          resourceType: 'camera',
          resourceId: 'cam-1',
        },
        recipients: [
          {
            deviceId: 'android-1',
            platform: 'android',
            encryptedPushToken: encryptToken('raw-fcm-token'),
          },
        ],
      },
    });
    const sender = { send: jest.fn().mockResolvedValue(undefined) };
    service.setSenderForTests(sender);

    const result = await service.planNotificationFanout('tenant-a', 'notif-1');

    expect(sender.send).toHaveBeenCalledWith({
      provider: 'fcm',
      token: 'raw-fcm-token',
      payload: {
        title: 'Camera offline',
        body: undefined,
        data: {
          notificationId: 'notif-1',
          type: 'camera.offline',
          resourceType: 'camera',
          resourceId: 'cam-1',
        },
      },
    });
    expect(result.data).toEqual(
      expect.objectContaining({
        dryRun: false,
        providers: { fcm: 1, apns: 0 },
        recipientCount: 1,
        failedCount: 0,
        skippedCount: 0,
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/raw-fcm-token/i);
  });

  it('skips recipients whose provider is not configured without decrypting them', async () => {
    delete process.env.MOBILE_APNS_KEY_SECRET_REF;
    const service = new MobilePushFanoutService();
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notification: { notificationId: 'notif-1', type: 'alert.created' },
        recipients: [
          {
            deviceId: 'android-1',
            platform: 'android',
            encryptedPushToken: encryptToken('raw-fcm-token'),
          },
          {
            deviceId: 'ios-1',
            platform: 'ios',
            encryptedPushToken: 'malformed-apns-ciphertext',
          },
        ],
      },
    });

    const result = await service.planNotificationFanout('tenant-a', 'notif-1');

    expect(result.data).toEqual(
      expect.objectContaining({
        providers: { fcm: 1, apns: 0 },
        recipientCount: 1,
        failedCount: 0,
        skippedCount: 1,
      }),
    );
  });

  it('isolates bad ciphertext and sender errors without leaking raw tokens', async () => {
    const service = new MobilePushFanoutService();
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        notification: { notificationId: 'notif-1', type: 'alert.created' },
        recipients: [
          {
            deviceId: 'android-bad',
            platform: 'android',
            encryptedPushToken: 'malformed-fcm-ciphertext',
          },
          {
            deviceId: 'android-1',
            platform: 'android',
            encryptedPushToken: encryptToken('raw-fcm-token'),
          },
        ],
      },
    });
    const sender = {
      send: jest.fn().mockRejectedValue(new Error('failed raw-fcm-token')),
    };
    service.setSenderForTests(sender);

    const result = await service.planNotificationFanout('tenant-a', 'notif-1');

    expect(result.data).toEqual(
      expect.objectContaining({
        providers: { fcm: 0, apns: 0 },
        recipientCount: 0,
        failedCount: 2,
        skippedCount: 0,
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/raw-fcm-token|failed raw/i);
  });

  it('processes a claimed delivery job and completes through topology', async () => {
    const service = new MobilePushFanoutService();
    const sendTopology = jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          job: {
            tenantId: 'tenant-a',
            jobId: 'mob_push_job-1',
            notificationId: 'notif-1',
          },
          notification: {
            notificationId: 'notif-1',
            type: 'alert.created',
          },
          recipients: [
            {
              deviceId: 'android-1',
              platform: 'android',
              encryptedPushToken: encryptToken('raw-fcm-token'),
            },
          ],
        },
      })
      .mockResolvedValueOnce({ data: { jobId: 'mob_push_job-1', status: 'completed' } });
    const sender = { send: jest.fn().mockResolvedValue(undefined) };
    service.setSenderForTests(sender);

    const result = await service.processNextDelivery('push-worker-1', {
      requestId: 'req-process',
    });

    expect(sendTopology).toHaveBeenNthCalledWith(
      1,
      'mobile.push.delivery.claim',
      'system',
      expect.objectContaining({ body: { workerId: 'push-worker-1' } }),
    );
    expect(sendTopology).toHaveBeenNthCalledWith(
      2,
      'mobile.push.delivery.complete',
      'tenant-a',
      expect.objectContaining({
        id: 'mob_push_job-1',
        body: expect.objectContaining({
          workerId: 'push-worker-1',
          sentCount: 1,
          fcmCount: 1,
        }),
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        jobId: 'mob_push_job-1',
        providers: { fcm: 1, apns: 0 },
        failedCount: 0,
      }),
    );
  });

  it('does not claim or complete delivery jobs when no sender is configured', async () => {
    const service = new MobilePushFanoutService();
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    const result = await service.processNextDelivery('push-worker-1', {
      requestId: 'req-process',
    });

    expect(sendTopology).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_ACTION_BACKEND_PENDING',
        message: 'Mobile push sender is not configured.',
        retryable: false,
      },
      meta: { blockers: ['push_sender_not_configured'] },
    });
  });
});

function encryptToken(token: string) {
  const key = createHash('sha256').update('encrypt-secret').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

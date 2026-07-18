import type { ConfigService } from '@nestjs/config';
import type { DeliveryProviderAdapter } from '@veyviz/shared';
import type { DeliveryOutboxService } from './delivery-outbox.service';
import type { MobilePushDeviceService } from './mobile-push-device.service';
import { MobilePushDeliveryService } from './mobile-push-delivery.service';

const token = 'ExponentPushToken[abcdefghijklmnop]';

describe('MobilePushDeliveryService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does nothing unless both the mobile flag and Expo provider mode are enabled', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'false',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
    });
    await expect(harness.service.enqueueAlert(alert())).resolves.toEqual({
      queued: 0,
    });
    expect(harness.recipientsForAlert).not.toHaveBeenCalled();
    expect(harness.enqueueAndSend).not.toHaveBeenCalled();
  });

  it('queues generic tenant-safe push payloads through the durable outbox', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
    });
    harness.recipientsForAlert.mockResolvedValue([{ registrationId: 'sha256:registration-a' }]);

    await expect(harness.service.enqueueAlert(alert())).resolves.toEqual({
      queued: 1,
    });

    expect(harness.recipientsForAlert).toHaveBeenCalledWith(
      'tenant-a',
      'camera-a',
    );
    expect(harness.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-a',
        recipient: 'sha256:registration-a',
        channel: 'push',
        provider: 'expo',
        payload: {
          tenantId: 'tenant-a',
          cameraId: 'camera-a',
          registrationId: 'sha256:registration-a',
          notificationId: 'alert:alert-a',
          ttl: 3_600,
        },
      }),
      harness.adapter,
    );
    const payload = harness.enqueueAndSend.mock.calls[0][0].payload;
    expect(JSON.stringify(payload)).not.toContain(token);
    expect(JSON.stringify(harness.enqueueAndSend.mock.calls[0][0].recipient)).not.toContain(token);
  });

  it('bounds durable enqueue pressure for large tenant fanout', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
      MOBILE_PUSH_ENQUEUE_CONCURRENCY: '3',
    });
    harness.recipientsForAlert.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) => ({
        registrationId: `sha256:registration-${index}`,
      })),
    );
    let active = 0;
    let peak = 0;
    harness.enqueueAndSend.mockImplementation(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      return {};
    });

    await expect(harness.service.enqueueAlert(alert())).resolves.toEqual({
      queued: 12,
    });
    expect(harness.enqueueAndSend).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it('resolves tokens only at send time and revokes the opaque registration when rejected', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
    });
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              status: 'error',
              details: { error: 'DeviceNotRegistered' },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    await expect(
      harness.adapter.send({
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        registrationId: 'sha256:registration-a',
        notificationId: 'alert:alert-a',
        ttl: 60,
      }),
    ).rejects.toMatchObject({ retryable: false });
    expect(harness.resolveDeliveryTarget).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registrationId: 'sha256:registration-a',
      cameraId: 'camera-a',
    });
    expect(harness.revokeRegistration).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registrationId: 'sha256:registration-a',
    });
  });

  it('does not contact the provider after the registration session is revoked', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
    });
    harness.isSessionHashRevoked.mockResolvedValue(true);
    const provider = jest.spyOn(global, 'fetch');

    await expect(
      harness.adapter.send({
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        registrationId: 'sha256:registration-a',
        notificationId: 'alert:alert-a',
        ttl: 60,
      }),
    ).rejects.toMatchObject({ retryable: false });
    expect(provider).not.toHaveBeenCalled();
    expect(harness.revokeRegistration).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registrationId: 'sha256:registration-a',
    });
  });

  it('fails retryably with zero provider calls when IAM revocation authority is unavailable', async () => {
    const harness = createHarness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_PROVIDER_MODE: 'expo',
    });
    harness.isSessionHashRevoked.mockRejectedValue(new Error('iam unavailable'));
    const provider = jest.spyOn(global, 'fetch');

    await expect(
      harness.adapter.send({
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        registrationId: 'sha256:registration-a',
        notificationId: 'alert:alert-a',
        ttl: 60,
      }),
    ).rejects.toMatchObject({ retryable: true });
    expect(provider).not.toHaveBeenCalled();
  });

  it('rechecks the kill switch before a queued provider send', async () => {
    const env = { MOBILE_PUSH_ENABLED: 'true', MOBILE_PUSH_PROVIDER_MODE: 'expo' };
    const harness = createHarness(env);
    env.MOBILE_PUSH_ENABLED = 'false';

    await expect(
      harness.adapter.send({
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        registrationId: 'sha256:registration-a',
        notificationId: 'alert:alert-a',
        ttl: 60,
      }),
    ).rejects.toMatchObject({ retryable: false });
    expect(harness.resolveDeliveryTarget).not.toHaveBeenCalled();
  });
});

function createHarness(env: Record<string, string>) {
  let adapter: DeliveryProviderAdapter<Record<string, unknown>> | undefined;
  const enqueueAndSend = jest.fn().mockResolvedValue({});
  const outbox = {
    registerAdapter(value: DeliveryProviderAdapter<Record<string, unknown>>) {
      adapter = value;
    },
    enqueueAndSend,
  } as unknown as DeliveryOutboxService;
  const recipientsForAlert = jest.fn().mockResolvedValue([]);
  const resolveDeliveryTarget = jest.fn().mockResolvedValue({
    pushToken: token,
    platform: 'android',
    sessionIdHash: `sha256:${'a'.repeat(64)}`,
  });
  const revokeRegistration = jest.fn().mockResolvedValue(undefined);
  const isSessionHashRevoked = jest.fn().mockResolvedValue(false);
  const devices = {
    recipientsForAlert,
    resolveDeliveryTarget,
    revokeRegistration,
  } as unknown as MobilePushDeviceService;
  const config = {
    get: (key: string) => env[key],
  } as ConfigService;
  const iamRevocations = { isSessionHashRevoked } as never;
  const service = new MobilePushDeliveryService(config, devices, iamRevocations, outbox);
  if (!adapter) throw new Error('adapter not registered');
  return {
    service,
    adapter,
    enqueueAndSend,
    recipientsForAlert,
    resolveDeliveryTarget,
    revokeRegistration,
    isSessionHashRevoked,
  };
}

function alert() {
  return {
    tenantId: 'tenant-a',
    id: 'alert-a',
    deviceId: 'camera-a',
    type: 'intrusion',
    category: 'security',
    severity: 'critical',
    message: 'Private camera detail',
    createdAt: '2026-01-01T00:00:00.000Z',
  } as never;
}

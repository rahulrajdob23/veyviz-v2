import type { DeliveryProviderAdapter } from '@veyviz/shared';
import { MobilePushDeliveryService } from './mobile-push-delivery.service';

type Payload = {
  tenantId: string;
  cameraId: string;
  registrationId: string;
  notificationId: string;
  ttl: number;
};

describe('MobilePushDeliveryService current authorization', () => {
  it.each([
    ['role reduction', { revoked: false, allowed: false }, 'permission has been removed'],
    ['camera-scope reduction', { revoked: false, allowed: false }, 'permission has been removed'],
    ['logout', { revoked: true, allowed: false }, 'session has been revoked'],
    ['user disablement', { revoked: true, allowed: false }, 'session has been revoked'],
    ['session revocation', { revoked: true, allowed: false }, 'session has been revoked'],
  ])(
    'revokes and cryptographically erases the registration after %s',
    async (_label, authorization, message) => {
      const revokeRegistration = jest.fn().mockResolvedValue(undefined);
      const { adapter, iam } = serviceHarness({
        authorization,
        revokeRegistration,
      });
      await expect(adapter.send(payload())).rejects.toThrow(message);
      expect(iam.authorizeAlertPush).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        sessionIdHash: `sha256:${'a'.repeat(64)}`,
        cameraId: 'camera-a',
      });
      expect(revokeRegistration).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        registrationId: 'registration-a',
      });
    },
  );

  it('keeps the registration and retries when current IAM authorization is unavailable', async () => {
    const revokeRegistration = jest.fn();
    const { adapter } = serviceHarness({
      authorizationError: new Error('iam unavailable'),
      revokeRegistration,
    });
    await expect(adapter.send(payload())).rejects.toThrow(
      'Mobile push authorization is temporarily unavailable',
    );
    expect(revokeRegistration).not.toHaveBeenCalled();
  });
});

describe('MobilePushDeliveryService preference-only filtering', () => {
  it('enqueues an alert carrying no severity signal while the preference is on', async () => {
    const { service, outbox } = serviceHarness({
      authorization: { revoked: false, allowed: true },
      revokeRegistration: jest.fn(),
      allowsCriticalAlert: true,
    });
    await expect(service.enqueueNotification(event())).resolves.toEqual({
      queued: 1,
    });
    expect(outbox.enqueueAndSend).toHaveBeenCalledTimes(1);
  });

  it('enqueues nothing for a device whose notification preference is off', async () => {
    const { service, outbox } = serviceHarness({
      authorization: { revoked: false, allowed: true },
      revokeRegistration: jest.fn(),
      allowsCriticalAlert: false,
    });
    await expect(service.enqueueNotification(event())).resolves.toEqual({
      queued: 0,
    });
    expect(outbox.enqueueAndSend).not.toHaveBeenCalled();
  });
});

function serviceHarness(input: {
  authorization?: { revoked: boolean; allowed: boolean };
  authorizationError?: Error;
  revokeRegistration: jest.Mock;
  allowsCriticalAlert?: boolean;
}) {
  let adapter!: DeliveryProviderAdapter<Payload>;
  const outbox = {
    registerAdapter: jest.fn((value: DeliveryProviderAdapter<Payload>) => {
      adapter = value;
    }),
    enqueueAndSend: jest.fn().mockResolvedValue(undefined),
  };
  const devices = {
    recipientsForAlert: jest
      .fn()
      .mockResolvedValue([{ principalId: 'user-a', registrationId: 'registration-a' }]),
    resolveDeliveryTarget: jest.fn().mockResolvedValue({
      pushToken: 'ExponentPushToken[abcdefghijklmnop]',
      platform: 'android',
      principalId: 'user-a',
      sessionIdHash: `sha256:${'a'.repeat(64)}`,
    }),
    revokeRegistration: input.revokeRegistration,
  };
  const iam = {
    authorizeAlertPush: input.authorizationError
      ? jest.fn().mockRejectedValue(input.authorizationError)
      : jest.fn().mockResolvedValue(input.authorization),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'MOBILE_PUSH_ENABLED') return 'true';
      if (key === 'MOBILE_PUSH_PROVIDER_MODE') return 'expo';
      return undefined;
    }),
  };
  const service = new MobilePushDeliveryService(
    config as never,
    devices as never,
    iam as never,
    outbox as never,
    {
      allowsCriticalAlert: jest.fn().mockResolvedValue(input.allowsCriticalAlert ?? true),
    } as never,
  );
  return { adapter, iam, outbox, service };
}

function event() {
  return {
    tenantId: 'tenant-a',
    eventId: 'event-a',
    cameraId: 'camera-a',
    notificationId: 'notification-a',
  };
}

function payload(): Payload {
  return {
    tenantId: 'tenant-a',
    cameraId: 'camera-a',
    registrationId: 'registration-a',
    notificationId: 'notification-a',
    ttl: 3_600,
  };
}

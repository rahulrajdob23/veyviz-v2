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
  ])('revokes and cryptographically erases the registration after %s', async (
    _label,
    authorization,
    message,
  ) => {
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
  });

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

function serviceHarness(input: {
  authorization?: { revoked: boolean; allowed: boolean };
  authorizationError?: Error;
  revokeRegistration: jest.Mock;
}) {
  let adapter!: DeliveryProviderAdapter<Payload>;
  const outbox = {
    registerAdapter: jest.fn((value: DeliveryProviderAdapter<Payload>) => {
      adapter = value;
    }),
  };
  const devices = {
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
  new MobilePushDeliveryService(
    config as never, devices as never, iam as never, outbox as never,
    { allowsCriticalAlert: jest.fn().mockResolvedValue(true) } as never,
  );
  return { adapter, iam };
}

function payload(): Payload {
  return {
    tenantId: 'tenant-a', cameraId: 'camera-a', registrationId: 'registration-a',
    notificationId: 'notification-a', ttl: 3_600,
  };
}

import type { Model } from 'mongoose';
import type { MobilePushDeviceDocument } from '../models/mobile-push-device.model';
import { MobilePushDeviceService } from './mobile-push-device.service';

describe('MobilePushDeviceService crypto erasure', () => {
  it('unsets deliverable cryptographic material on unregister, revoke, session revocation, and token rebind', async () => {
    process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const model = {
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ enabled: true }),
    };
    const service = new MobilePushDeviceService(model as unknown as Model<MobilePushDeviceDocument>);
    await service.unregister({ tenantId: 'tenant-a', principalId: 'principal-a', deviceId: 'device-1234567890' });
    await service.revokeRegistration({ tenantId: 'tenant-a', registrationId: 'sha256:device' });
    await service.revokeSessions({ tenantId: 'tenant-a', principalId: 'principal-a', sessionIds: ['session-a'] });
    await service.register({
      tenantId: 'tenant-a', principalId: 'principal-a', deviceId: 'device-1234567890', platform: 'android', appVersion: '1',
      pushToken: 'ExponentPushToken[abcdefghijklmnop]', sessionId: 'session-a', allowedCameraIds: ['camera-a'],
      sessionExpiresAt: '2030-01-01T00:15:00.000Z',
    }, new Date('2030-01-01T00:00:00.000Z'));
    for (const call of [...model.updateMany.mock.calls, ...model.updateOne.mock.calls]) {
      expect(call[1].$unset).toEqual(expect.objectContaining({ pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' }));
    }
  });
});

describe('MobilePushDeviceService notification enrollment lease', () => {
  const now = new Date('2030-01-01T00:00:00.000Z');
  const leaseExpiresAt = new Date('2030-01-31T00:00:00.000Z');
  const registration = {
    tenantId: 'tenant-a', principalId: 'principal-a', deviceId: 'device-1234567890',
    platform: 'android' as const, appVersion: '1', pushToken: 'ExponentPushToken[abcdefghijklmnop]',
    sessionId: 'session-a', sessionExpiresAt: '2030-01-01T00:15:00.000Z', allowedCameraIds: ['camera-a'],
  };

  beforeEach(() => {
    process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  it.each(['2030-01-01T00:15:00.000Z', '2031-01-01T00:00:00.000Z'])(
    'uses the server-owned 30-day lease for an authorized login expiring at %s', async (sessionExpiresAt) => {
      const model = {
        updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
        findOneAndUpdate: jest.fn(async (_filter: unknown, update: { $set: Record<string, unknown> }) => update.$set),
      };
      const service = new MobilePushDeviceService(model as unknown as Model<MobilePushDeviceDocument>);
      const result = await service.register({ ...registration, sessionExpiresAt }, now);
      expect(model.findOneAndUpdate.mock.calls[0][1].$set.expiresAt).toEqual(leaseExpiresAt);
      expect(result.expiresAt).toEqual(leaseExpiresAt);
    },
  );

  it('keeps an enrolled handset eligible after login-token expiry and excludes it at lease expiry', async () => {
    let stored: Record<string, unknown> = {};
    const query = (result: unknown) => ({
      select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(result),
    });
    const model = {
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
      findOneAndUpdate: jest.fn(async (_filter: unknown, update: { $set: Record<string, unknown>; $setOnInsert: Record<string, unknown> }) => {
        stored = { ...update.$setOnInsert, ...update.$set };
        return stored;
      }),
      find: jest.fn((filter: { expiresAt: { $gt: Date } }) =>
        query((stored.expiresAt as Date).getTime() > filter.expiresAt.$gt.getTime() ? [stored] : [])),
      findOne: jest.fn((filter: { expiresAt: { $gt: Date } }) =>
        query((stored.expiresAt as Date).getTime() > filter.expiresAt.$gt.getTime() ? stored : null)),
    };
    const service = new MobilePushDeviceService(model as unknown as Model<MobilePushDeviceDocument>);
    await service.register(registration, now);
    const afterLoginExpiry = new Date('2030-01-01T00:16:00.000Z');
    const registrationId = String(stored.deviceIdHash);
    expect(await service.recipientsForAlert('tenant-a', 'camera-a', afterLoginExpiry)).toEqual([
      { registrationId, principalId: registration.principalId },
    ]);
    expect(model.find).toHaveBeenLastCalledWith({
      tenantId: 'tenant-a', enabled: true, expiresAt: { $gt: afterLoginExpiry }, allowedCameraIds: 'camera-a',
    });
    expect(await service.resolveDeliveryTarget({ tenantId: 'tenant-a', registrationId, cameraId: 'camera-a' }, afterLoginExpiry)).toEqual({
      pushToken: registration.pushToken, platform: 'android', sessionIdHash: stored.sessionIdHash, principalId: 'principal-a',
    });
    expect(model.findOne).toHaveBeenLastCalledWith({
      tenantId: 'tenant-a', deviceIdHash: registrationId, enabled: true,
      expiresAt: { $gt: afterLoginExpiry }, allowedCameraIds: 'camera-a',
    });
    expect(await service.recipientsForAlert('tenant-a', 'camera-a', leaseExpiresAt)).toEqual([]);
    expect(await service.resolveDeliveryTarget({ tenantId: 'tenant-a', registrationId, cameraId: 'camera-a' }, leaseExpiresAt)).toBeNull();
  });

  it.each([undefined, '', 'not-a-date', '2029-12-31T23:59:59.999Z', '2030-01-01T00:00:00.000Z'])(
    'rejects missing, invalid or expired login expiry %s without changing registrations', async (sessionExpiresAt) => {
      const model = { updateMany: jest.fn(), findOneAndUpdate: jest.fn() };
      const service = new MobilePushDeviceService(model as unknown as Model<MobilePushDeviceDocument>);
      await expect(service.register({ ...registration, sessionExpiresAt }, now)).rejects.toThrow('session is expired');
      expect(model.updateMany).not.toHaveBeenCalled();
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );
});

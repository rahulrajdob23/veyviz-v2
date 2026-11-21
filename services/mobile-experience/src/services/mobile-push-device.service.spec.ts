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

describe('MobilePushDeviceService exact target principals', () => {
  const now = new Date('2030-01-01T00:00:00.000Z');
  const scope = { tenantId: 'tenant-a', cameraId: 'camera-a' };
  const scopeFilter = { tenantId: scope.tenantId, allowedCameraIds: scope.cameraId, enabled: true, expiresAt: { $gt: now } };

  function fixture() {
    const rows = [
      { deviceIdHash: 'registration-all', principalId: 'principal-outside' },
      { deviceIdHash: 'registration-one', principalId: 'principal-one' },
    ];
    const query = { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(rows) };
    const model = { find: jest.fn().mockReturnValue(query), distinct: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(['principal-outside', 'principal-one']),
    }) };
    return { model, query, service: new MobilePushDeviceService(model as unknown as Model<MobilePushDeviceDocument>) };
  }

  it('preserves legacy fan-out and intersects exact targets with the existing registration and camera scope', async () => {
    const { model, query, service } = fixture();
    expect(await service.recipientsForAlert(scope.tenantId, scope.cameraId, now)).toHaveLength(2);
    expect(model.find).toHaveBeenLastCalledWith(scopeFilter);
    expect(await service.recipientsForAlert(scope.tenantId, scope.cameraId, now, 'registration-one', ['principal-one', 'principal-one']))
      .toEqual([{ registrationId: 'registration-one', principalId: 'principal-one' }]);
    expect(model.find).toHaveBeenLastCalledWith({ ...scopeFilter, deviceIdHash: 'registration-one', principalId: { $in: ['principal-one'] } });
    expect(query.select).toHaveBeenLastCalledWith('deviceIdHash principalId');
    expect(query.limit).toHaveBeenCalled();
  });

  it('does not query any registrations for an explicitly empty target list', async () => {
    const { model, service } = fixture();
    await expect(service.recipientsForAlert(scope.tenantId, scope.cameraId, now, undefined, [])).resolves.toEqual([]);
    await expect(service.enrolledTargetPrincipals({ ...scope, targetPrincipalIds: [] }, now)).resolves.toEqual([]);
    expect(model.find).not.toHaveBeenCalled();
    expect(model.distinct).not.toHaveBeenCalled();
  });

  it.each([
    { value: null }, { value: { $in: ['principal-one'] } }, { value: [' principal-one'] },
    { value: ['principal\u0000one'] }, { value: Array(501).fill('principal-one') },
  ])('rejects invalid or over-limit targeting without any database read', async ({ value }) => {
    const { model, service } = fixture();
    const targetPrincipalIds = value as readonly string[];
    await expect(service.recipientsForAlert(scope.tenantId, scope.cameraId, now, undefined, targetPrincipalIds))
      .rejects.toThrow('targetPrincipalIds is invalid');
    await expect(service.enrolledTargetPrincipals({ ...scope, targetPrincipalIds }, now)).rejects.toThrow('targetPrincipalIds is invalid');
    expect(model.find).not.toHaveBeenCalled();
    expect(model.distinct).not.toHaveBeenCalled();
  });

  it('reads enrollment for up to 500 exact targets without returning devices, sessions, or tokens', async () => {
    const { model, service } = fixture();
    const targets = ['principal-one', ...Array.from({ length: 499 }, (_, index) => 'target-' + index)];
    await expect(service.enrolledTargetPrincipals({ ...scope, targetPrincipalIds: targets }, now)).resolves.toEqual(['principal-one']);
    expect(model.distinct).toHaveBeenCalledWith('principalId', {
      ...scopeFilter, principalId: { $in: targets },
      sessionIdHash: { $type: 'string', $ne: '' }, pushTokenCiphertext: { $type: 'string', $ne: '' },
    });
    expect(model.find).not.toHaveBeenCalled();
  });
});

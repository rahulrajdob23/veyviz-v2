import { BadRequestException } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { MobilePushDeviceDocument } from '../models/mobile-push-device.model';
import { MobilePushDeviceService } from './mobile-push-device.service';

const token = 'ExponentPushToken[abcdefghijklmnop]';

describe('MobilePushDeviceService', () => {
  const originalKey = process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY;
  beforeEach(() => {
    process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION = 'test-v1';
  });
  afterAll(() => {
    process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY = originalKey;
    delete process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION;
  });
  it('binds a token to one tenant, principal, device, camera scope, and session expiry', async () => {
    const model = modelMock();
    model.findOneAndUpdate.mockResolvedValue({
      deviceIdMasked: 'devi***3456',
      platform: 'android',
      appVersion: '1.0.0',
      enabled: true,
      lastSeenAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2026-01-01T01:00:00.000Z'),
    });
    const service = new MobilePushDeviceService(
      model as unknown as Model<MobilePushDeviceDocument>,
    );

    const result = await service.register(
      {
        tenantId: 'tenant-a',
        principalId: 'user-a',
        deviceId: 'device-1234567890123456',
        platform: 'android',
        appVersion: '1.0.0',
        pushToken: token,
        sessionId: 'session-a',
        sessionExpiresAt: '2026-01-01T01:00:00.000Z',
        allowedCameraIds: ['camera-a', 'camera-a'],
      },
      new Date('2026-01-01T00:00:00.000Z'),
    );

    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        pushTokenHash: expect.stringMatching(/^sha256:/),
      }),
      expect.objectContaining({
        $unset: expect.objectContaining({ pushTokenCiphertext: '' }),
      }),
    );
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', principalId: 'user-a' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          pushTokenCiphertext: expect.any(String),
          pushTokenKeyVersion: 'test-v1',
          allowedCameraIds: ['camera-a'],
          enabled: true,
        }),
      }),
      { new: true, upsert: true },
    );
    expect(JSON.stringify(model.findOneAndUpdate.mock.calls[0][1])).not.toContain(token);
    expect(result).toEqual(
      expect.objectContaining({ enabled: true, platform: 'android' }),
    );
    expect(model.findOneAndUpdate.mock.calls[0][1].$set.sessionIdHash).toMatch(/^sha256:/);
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it('rejects a push registration that is not bound to an authenticated session', async () => {
    const model = modelMock();
    const service = new MobilePushDeviceService(
      model as unknown as Model<MobilePushDeviceDocument>,
    );
    await expect(
      service.register({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        deviceId: 'device-1234567890123456',
        platform: 'android',
        appVersion: '1.0.0',
        pushToken: token,
        sessionId: '',
        allowedCameraIds: ['camera-a'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects non-Expo tokens before persistence', async () => {
    const model = modelMock();
    const service = new MobilePushDeviceService(
      model as unknown as Model<MobilePushDeviceDocument>,
    );
    await expect(
      service.register({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        deviceId: 'device-1234567890123456',
        platform: 'android',
        appVersion: '1.0.0',
        pushToken: 'raw-provider-token',
        sessionId: 'session-a',
        allowedCameraIds: ['camera-a'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.updateMany).not.toHaveBeenCalled();
  });

  it('scopes fanout by tenant, active session expiry, and authorized camera', async () => {
    const model = modelMock();
    const rows = [{ deviceIdHash: 'sha256:registration-a' }];
    model.find.mockReturnValue(queryChain(rows));
    const service = new MobilePushDeviceService(
      model as unknown as Model<MobilePushDeviceDocument>,
    );

    await expect(
      service.recipientsForAlert(
        'tenant-a',
        'camera-a',
        new Date('2026-01-01T00:00:00.000Z'),
      ),
    ).resolves.toEqual([{ registrationId: 'sha256:registration-a' }]);
    expect(model.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      enabled: true,
      expiresAt: { $gt: new Date('2026-01-01T00:00:00.000Z') },
      allowedCameraIds: 'camera-a',
    });
  });

  it('unregisters only the authenticated tenant and principal binding', async () => {
    const model = modelMock();
    model.updateOne.mockResolvedValue({ modifiedCount: 1 });
    const service = new MobilePushDeviceService(
      model as unknown as Model<MobilePushDeviceDocument>,
    );

    await expect(
      service.unregister({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        deviceId: 'device-1234567890123456',
      }),
    ).resolves.toEqual({ unregistered: true });
    expect(model.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        enabled: true,
      }),
      expect.objectContaining({
        $unset: expect.objectContaining({ pushTokenCiphertext: '' }),
      }),
    );
  });
});

function modelMock() {
  return {
    updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
    findOneAndUpdate: jest.fn(),
    find: jest.fn().mockReturnValue(queryChain([])),
    findOne: jest.fn().mockReturnValue(queryChainOne(null)),
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
  };
}

function queryChain<T>(rows: T[]) {
  const chain = {
    select: jest.fn(),
    sort: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn().mockResolvedValue(rows),
  };
  chain.select.mockReturnValue(chain);
  chain.sort.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  return chain;
}

function queryChainOne<T>(row: T) {
  const chain = {
    select: jest.fn(),
    lean: jest.fn().mockResolvedValue(row),
  };
  chain.select.mockReturnValue(chain);
  return chain;
}

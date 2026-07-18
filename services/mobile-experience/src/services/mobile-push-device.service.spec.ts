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
    });
    for (const call of [...model.updateMany.mock.calls, ...model.updateOne.mock.calls]) {
      expect(call[1].$unset).toEqual(expect.objectContaining({ pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' }));
    }
  });
});

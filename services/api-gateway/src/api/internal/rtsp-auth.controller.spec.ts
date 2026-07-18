import 'reflect-metadata';
import { THROTTLER_SKIP } from '@nestjs/throttler/dist/throttler.constants';
import { RtspAuthInternalController } from './rtsp-auth.controller';

describe('RtspAuthInternalController throttling', () => {
  it('skips throttling only for MediaMTX auth callbacks', () => {
    expect(
      Reflect.getMetadata(
        `${THROTTLER_SKIP}default`,
        RtspAuthInternalController.prototype.mediamtxAuth,
      ),
    ).toBe(true);

    expect(
      Reflect.getMetadata(
        `${THROTTLER_SKIP}default`,
        RtspAuthInternalController.prototype.jwks,
      ),
    ).toBeUndefined();
  });

  it('routes the exact MediaMTX callback body through registration-aware auth', async () => {
    const callback = {
      action: 'read',
      protocol: 'webrtc',
      path: 'tenants/a/agents/one/cam/sd',
      id: 'fa4e2eb7-5963-4b8c-9ca8-c36df5ee25e7',
    };
    const auth = {
      authorizeMediamtxHttpCallback: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new RtspAuthInternalController(auth as never);

    await expect(controller.mediamtxAuth(callback)).resolves.toEqual({
      ok: true,
    });
    expect(auth.authorizeMediamtxHttpCallback).toHaveBeenCalledWith(callback);
  });
});

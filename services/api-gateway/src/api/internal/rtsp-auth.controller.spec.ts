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
});

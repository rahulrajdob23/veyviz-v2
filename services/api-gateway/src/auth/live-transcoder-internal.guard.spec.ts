import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LiveTranscoderInternalGuard } from './live-transcoder-internal.guard';

describe('LiveTranscoderInternalGuard', () => {
  const original = process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
  const originalFile = process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE;
  const tokenFile = join(process.cwd(), 'live-transcoder-token.test.tmp');

  afterEach(() => {
    if (original === undefined)
      delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
    else process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN = original;
    if (originalFile === undefined)
      delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE = originalFile;
    if (existsSync(tokenFile)) unlinkSync(tokenFile);
  });

  function context(token?: string) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-internal-token': token } }),
      }),
    } as unknown as ExecutionContext;
  }

  it('accepts only the dedicated live-video token', () => {
    process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN = 'live-video-token';
    expect(
      new LiveTranscoderInternalGuard().canActivate(
        context('live-video-token'),
      ),
    ).toBe(true);
    expect(() =>
      new LiveTranscoderInternalGuard().canActivate(context('api-token')),
    ).toThrow(ForbiddenException);
  });

  it('fails closed when the dedicated token is not configured', () => {
    delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
    delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE;
    expect(() =>
      new LiveTranscoderInternalGuard().canActivate(context('anything')),
    ).toThrow(UnauthorizedException);
  });

  it('reads the CSI-mounted token file at request time', () => {
    delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
    writeFileSync(tokenFile, 'mounted-live-video-token');
    process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN_FILE = tokenFile;
    expect(
      new LiveTranscoderInternalGuard().canActivate(
        context('mounted-live-video-token'),
      ),
    ).toBe(true);
  });
});

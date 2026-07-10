import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { MobileRecordingPlaybackService } from './mobile-recording-playback.service';

describe('MobileRecordingPlaybackService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_RECORDING_PLAYBACK_TOKEN_SECRET: 'recording-playback-test-secret',
    };
    jest.useFakeTimers().setSystemTime(new Date('2026-07-08T00:00:00.000Z'));
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('issues a short-lived recording playback token without media or storage refs', async () => {
    const recordings = {
      getMetadataForForensics: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          tenantId: 'tenant-a',
          cameraId: 'camera-1',
          bucket: 'private-bucket',
          objectKey: 'tenants/tenant-a/recordings/recording-1.mp4',
        },
      }),
    };
    const service = new MobileRecordingPlaybackService(
      recordings as never,
      { streamRecordingClip: jest.fn() } as never,
    );

    const result = await service.issuePlaybackToken(
      'recording-1',
      { ttlSeconds: 120, playbackUrl: 'rtsp://must-not-return' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );

    expect(recordings.getMetadataForForensics).toHaveBeenCalledWith(
      'recording-1',
      'tenant-a',
      { sub: 'operator-1' },
      '10.0.0.5',
    );
    expect(result.data).toEqual({
      token: expect.any(String),
      tokenType: 'veyviz-mobile-recording-playback',
      recordingId: 'recording-1',
      cameraId: 'camera-1',
      playbackStatus: 'ready',
      playbackVariant: 'mp4-proxy',
      expiresAt: '2026-07-08T00:02:00.000Z',
      expiresInSec: 120,
    });
    expect(result.meta).toEqual({
      action: 'recording_playback_token_issued',
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('rtsp://');
    expect(serialized).not.toContain('private-bucket');
    expect(serialized).not.toContain('objectKey');
    expect(serialized).not.toContain('tenants/tenant-a/recordings');
  });

  it('streams through the API Gateway media proxy after token verification', async () => {
    const mediaResult = {
      statusCode: 206,
      contentType: 'video/mp4',
      contentLength: 128,
      contentDisposition: 'inline; filename="recording-1.mp4"',
      headers: {
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
      stream: Readable.from(['clip']),
    };
    const media = {
      streamRecordingClip: jest.fn().mockResolvedValue(mediaResult),
    };
    const service = new MobileRecordingPlaybackService(
      {
        getMetadataForForensics: jest.fn().mockResolvedValue({
          data: { id: 'recording-1', tenantId: 'tenant-a', cameraId: 'camera-1' },
        }),
      } as never,
      media as never,
    );
    const issued = await service.issuePlaybackToken(
      'recording-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );

    const streamed = await service.streamPlaybackClip({
      recordingId: 'recording-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      sourceIp: '10.0.0.5',
      rangeHeader: 'bytes=0-127',
      playbackToken: (issued.data as { token: string }).token,
    });

    expect(streamed).toBe(mediaResult);
    expect(media.streamRecordingClip).toHaveBeenCalledWith({
      recordingId: 'recording-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' },
      sourceIp: '10.0.0.5',
      rangeHeader: 'bytes=0-127',
    });
  });

  it('fails closed for subject, recording, and expired playback tokens', async () => {
    const service = new MobileRecordingPlaybackService(
      {
        getMetadataForForensics: jest.fn().mockResolvedValue({
          data: { id: 'recording-1', tenantId: 'tenant-a' },
        }),
      } as never,
      { streamRecordingClip: jest.fn() } as never,
    );
    const issued = await service.issuePlaybackToken(
      'recording-1',
      { ttlSeconds: 15 },
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    const token = (issued.data as { token: string }).token;

    await expect(
      service.streamPlaybackClip({
        recordingId: 'recording-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-2' } as never,
        playbackToken: token,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.streamPlaybackClip({
        recordingId: 'recording-2',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        playbackToken: token,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.streamPlaybackClip({
        recordingId: 'recording-1',
        tenantId: 'tenant-b',
        user: { sub: 'operator-1' } as never,
        playbackToken: token,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    jest.setSystemTime(new Date('2026-07-08T00:00:16.000Z'));
    await expect(
      service.streamPlaybackClip({
        recordingId: 'recording-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        playbackToken: token,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects malformed, tampered, and wrong-audience playback tokens before media streaming', async () => {
    const media = { streamRecordingClip: jest.fn() };
    const service = new MobileRecordingPlaybackService(
      {
        getMetadataForForensics: jest.fn().mockResolvedValue({
          data: { id: 'recording-1', tenantId: 'tenant-a' },
        }),
      } as never,
      media as never,
    );
    const issued = await service.issuePlaybackToken(
      'recording-1',
      { ttlSeconds: 120 },
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    const validToken = (issued.data as { token: string }).token;
    const tamperedToken = validToken.replace(/.$/, (char) => (char === 'a' ? 'b' : 'a'));
    const wrongAudienceToken = signPlaybackLikeToken({
      aud: 'mobile-stream',
      sub: 'operator-1',
      tenant: 'tenant-a',
      recordingId: 'recording-1',
      variant: 'mp4-proxy',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 120,
      jti: 'wrong-audience-token',
    });

    for (const playbackToken of ['not-a-jwt', tamperedToken, wrongAudienceToken]) {
      await expect(
        service.streamPlaybackClip({
          recordingId: 'recording-1',
          tenantId: 'tenant-a',
          user: { sub: 'operator-1' } as never,
          playbackToken,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(media.streamRecordingClip).not.toHaveBeenCalled();
  });

  it('does not resolve unsafe recording ids before issuing playback tokens', async () => {
    const recordings = {
      getMetadataForForensics: jest.fn(),
    };
    const service = new MobileRecordingPlaybackService(
      recordings as never,
      { streamRecordingClip: jest.fn() } as never,
    );

    for (const recordingId of ['../recording-1', 'tenants/tenant-a/object.mp4', ' gs://bucket/key ']) {
      const result = await service.issuePlaybackToken(
        recordingId,
        {},
        'tenant-a',
        { sub: 'operator-1' } as never,
      );

      expect(result).toEqual({
        data: null,
        error: {
          code: 'MOBILE_NOT_FOUND',
          message: 'Recording is not available for mobile playback.',
          retryable: false,
        },
        meta: {},
      });
    }
    expect(recordings.getMetadataForForensics).not.toHaveBeenCalled();
  });

  it('does not issue a token for mismatched recording metadata', async () => {
    const service = new MobileRecordingPlaybackService(
      {
        getMetadataForForensics: jest.fn().mockResolvedValue({
          data: { id: 'recording-2', tenantId: 'tenant-a' },
        }),
      } as never,
      { streamRecordingClip: jest.fn() } as never,
    );

    const result = await service.issuePlaybackToken(
      'recording-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'Recording is not available for mobile playback.',
        retryable: false,
      },
      meta: {},
    });
  });
});

function signPlaybackLikeToken(payload: Record<string, unknown>) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const encodedHeader = base64Url(JSON.stringify(header));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64Url(
    crypto
      .createHmac('sha256', 'recording-playback-test-secret')
      .update(signingInput)
      .digest(),
  );
  return `${signingInput}.${signature}`;
}

function base64Url(input: Buffer | string) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}
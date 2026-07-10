import { ForbiddenException } from '@nestjs/common';
import { MobileStreamTokenService } from './mobile-stream-token.service';

describe('MobileStreamTokenService', () => {
  const originalSecret = process.env.MOBILE_STREAM_TOKEN_SECRET;
  const originalTtl = process.env.MOBILE_STREAM_TOKEN_TTL_SEC;

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.MOBILE_STREAM_TOKEN_SECRET;
    } else {
      process.env.MOBILE_STREAM_TOKEN_SECRET = originalSecret;
    }
    if (originalTtl === undefined) {
      delete process.env.MOBILE_STREAM_TOKEN_TTL_SEC;
    } else {
      process.env.MOBILE_STREAM_TOKEN_TTL_SEC = originalTtl;
    }
  });

  it('issues a short-lived safe handoff after live camera access is authorized', async () => {
    process.env.MOBILE_STREAM_TOKEN_SECRET = 'test-mobile-stream-secret';
    process.env.MOBILE_STREAM_TOKEN_TTL_SEC = '900';
    const live = {
      listCameras: jest.fn().mockResolvedValue([
        {
          id: 'agent-1-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
          streams: {
            sd: 'tenants/tenant-a/agents/agent-1/camera-1/sd',
          },
        },
      ]),
      authorizeStreamAccess: jest.fn().mockResolvedValue({
        subject: 'operator-1',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIds: ['operator-1'],
        agentId: 'agent-1',
        cameraId: 'camera-1',
      }),
    };
    const service = new MobileStreamTokenService(live as never);

    const result = await service.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      {
        sub: 'operator-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['camera.streams.read'],
        raw: {},
      },
      '10.0.0.5',
    );

    expect(live.listCameras).toHaveBeenCalledWith('tenant-a', expect.any(Object), '10.0.0.5');
    expect(live.authorizeStreamAccess).toHaveBeenCalledWith(
      'tenant-a',
      expect.any(Object),
      '10.0.0.5',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.meta).toEqual({ action: 'stream_token_issued' });
    expect(result.data).toEqual(
      expect.objectContaining({
        agentId: 'agent-1',
        cameraId: 'camera-1',
        expiresInSec: 300,
        quality: 'hd',
        tokenType: 'veyviz-mobile-stream',
        transport: 'whep',
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/rtsp|mediamtx|username|password|readUrl|baseUrl/i);
    expect(String(result.data?.token)).toContain('.');
    expect(decodePayload(String(result.data?.token))).toEqual(
      expect.objectContaining({
        aud: 'mobile-stream',
        tenant: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_hevc',
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        playbackStatus: 'ready',
      }),
    );
    expect(result.data).not.toHaveProperty('proxyPath');
  });

  it('does not issue a token for a camera outside the authorized live camera set', async () => {
    process.env.MOBILE_STREAM_TOKEN_SECRET = 'test-mobile-stream-secret';
    const live = {
      listCameras: jest.fn().mockResolvedValue([
        {
          id: 'agent-2-camera-2',
          agentId: 'agent-2',
          cameraId: 'camera-2',
        },
      ]),
      authorizeStreamAccess: jest.fn(),
    };
    const service = new MobileStreamTokenService(live as never);

    const result = await service.issue('camera-1', {}, 'tenant-a');

    expect(live.authorizeStreamAccess).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'Camera is not available for mobile stream access.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('fails closed when the mobile stream token secret is not configured', async () => {
    delete process.env.MOBILE_STREAM_TOKEN_SECRET;
    delete process.env.LIVE_STREAM_TOKEN_SECRET;
    const live = {
      listCameras: jest.fn().mockResolvedValue([
        {
          id: 'agent-1-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
        },
      ]),
      authorizeStreamAccess: jest.fn().mockResolvedValue({ subject: 'operator-1' }),
    };
    const service = new MobileStreamTokenService(live as never);

    const result = await service.issue('camera-1', {}, 'tenant-a');

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_UPSTREAM_UNAVAILABLE',
        message: 'Mobile stream token signing is not configured.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('maps live authorization denial to a mobile permission error', async () => {
    process.env.MOBILE_STREAM_TOKEN_SECRET = 'test-mobile-stream-secret';
    const live = {
      listCameras: jest.fn().mockResolvedValue([
        {
          id: 'agent-1-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
        },
      ]),
      authorizeStreamAccess: jest.fn().mockRejectedValue(new ForbiddenException('camera access denied')),
    };
    const service = new MobileStreamTokenService(live as never);

    const result = await service.issue('camera-1', {}, 'tenant-a');

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_PERMISSION_DENIED',
        message: 'Camera stream access denied.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('fails closed when live authorization returns a different tenant', async () => {
    process.env.MOBILE_STREAM_TOKEN_SECRET = 'test-mobile-stream-secret';
    const live = {
      listCameras: jest.fn().mockResolvedValue([
        {
          id: 'agent-1-camera-1',
          agentId: 'agent-1',
          cameraId: 'camera-1',
        },
      ]),
      authorizeStreamAccess: jest.fn().mockResolvedValue({
        subject: 'operator-1',
        tenantId: 'tenant-b',
        principalType: 'user',
        principalIds: ['operator-1'],
        agentId: 'agent-1',
        cameraId: 'camera-1',
      }),
    };
    const service = new MobileStreamTokenService(live as never);

    const result = await service.issue('camera-1', {}, 'tenant-a', {
      sub: 'operator-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['camera.streams.read'],
      raw: {},
    });

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_TENANT_MISMATCH',
        message: 'Camera stream authorization tenant does not match the request tenant.',
        retryable: false,
      },
      meta: {},
    });
  });
});

function decodePayload(token: string) {
  const payload = token.split('.')[1] ?? '';
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<
    string,
    unknown
  >;
}

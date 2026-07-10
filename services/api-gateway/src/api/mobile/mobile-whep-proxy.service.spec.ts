import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { MobileStreamTokenService } from './mobile-stream-token.service';
import { MobileWhepProxyService } from './mobile-whep-proxy.service';

describe('MobileWhepProxyService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_STREAM_TOKEN_SECRET: 'mobile-stream-test-secret',
      MOBILE_MEDIA_MTX_WHEP_BASE: 'http://mediamtx:8889',
    };
    jest.useFakeTimers().setSystemTime(new Date('2026-07-08T00:00:00.000Z'));
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('proxies WHEP offers with a server-side read ticket and rewrites upstream locations', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    const token = String(issued.data?.token);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response('answer-sdp', {
        status: 201,
        headers: {
          'content-type': 'application/sdp',
          location:
            'http://mediamtx:8889/tenants/tenant-a/agents/agent-1/camera-1/hd_hevc/session-1?jwt=upstream-ticket',
        },
      }),
    );
    global.fetch = fetchMock as never;
    const service = new MobileWhepProxyService(live as never);

    const result = await service.proxy({
      cameraId: 'camera-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      sourceIp: '10.0.0.5',
      req: requestMock({
        method: 'POST',
        url: '/api/mobile/v1/cameras/camera-1/whep?jwt=client-secret&iceRestart=1&access_token=leak',
        token,
        body: 'offer-sdp',
      }),
    });

    expect(live.issueRtspReadAccess).toHaveBeenCalledWith(
      'tenant-a',
      { sub: 'operator-1' },
      '10.0.0.5',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_hevc',
      },
    );
    const upstreamUrl = String(fetchMock.mock.calls[0][0]);
    expect(upstreamUrl).toContain(
      'http://mediamtx:8889/tenants/tenant-a/agents/agent-1/camera-1/hd_hevc?',
    );
    expect(upstreamUrl).toContain('jwt=signed-read-ticket');
    expect(upstreamUrl).not.toContain('iceRestart=1');
    expect(upstreamUrl).not.toContain('client-secret');
    expect(upstreamUrl).not.toContain('access_token');
    expect(upstreamUrl).not.toContain('leak');
    expect(fetchMock.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        body: Buffer.from('offer-sdp'),
        redirect: 'manual',
      }),
    );
    expect(result).toEqual({
      statusCode: 201,
      headers: {
        'cache-control': 'no-store',
        'content-type': 'application/sdp',
        location:
          '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
      },
      body: Buffer.from('answer-sdp'),
    });
  });
  it('does not forward mobile auth, cookie, host, or stream-token headers upstream', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    const token = String(issued.data?.token);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response('answer-sdp', {
        status: 201,
        headers: { 'content-type': 'application/sdp' },
      }),
    );
    global.fetch = fetchMock as never;
    const service = new MobileWhepProxyService(live as never);

    await service.proxy({
      cameraId: 'camera-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      sourceIp: '10.0.0.5',
      req: requestMock({
        method: 'POST',
        url: '/api/mobile/v1/cameras/camera-1/whep',
        token,
        body: 'offer-sdp',
        headers: {
          authorization: 'Bearer raw-mobile-access-token',
          cookie: 'sid=raw-cookie',
          host: 'attacker.example',
          'x-forwarded-host': 'attacker.example',
          'x-veyviz-stream-token': token,
        },
      }),
    });

    const forwarded = fetchMock.mock.calls[0][1].headers as Headers;
    expect(forwarded.get('accept')).toBe('application/sdp');
    expect(forwarded.get('content-type')).toBe('application/sdp');
    expect(forwarded.get('authorization')).toBeNull();
    expect(forwarded.get('cookie')).toBeNull();
    expect(forwarded.get('host')).toBeNull();
    expect(forwarded.get('x-forwarded-host')).toBeNull();
    expect(forwarded.get('x-veyviz-stream-token')).toBeNull();
    expect(JSON.stringify(fetchMock.mock.calls[0])).not.toMatch(
      /raw-mobile-access-token|raw-cookie|attacker\.example/,
    );
  });

  it('rejects oversized WHEP request payloads before calling upstream', async () => {
    process.env.MOBILE_WHEP_REQUEST_MAX_BYTES = '1024';
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        sourceIp: '10.0.0.5',
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-1/whep',
          token: String(issued.data?.token),
          body: 'x'.repeat(1025),
        }),
      }),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_VALIDATION_FAILED',
          retryable: false,
        }),
        meta: { maxBytes: 1024 },
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects oversized WHEP upstream responses before returning them to mobile', async () => {
    process.env.MOBILE_WHEP_RESPONSE_MAX_BYTES = '1024';
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    global.fetch = jest.fn().mockResolvedValue(
      new Response('x'.repeat(1025), {
        status: 201,
        headers: { 'content-type': 'application/sdp' },
      }),
    ) as never;
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        sourceIp: '10.0.0.5',
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-1/whep',
          token: String(issued.data?.token),
          body: 'offer-sdp',
        }),
      }),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_UPSTREAM_UNAVAILABLE',
          retryable: true,
        }),
        meta: { maxBytes: 1024 },
      },
    });
  });

  it('drops hostile upstream locations instead of reflecting spoofed hosts', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    global.fetch = jest.fn().mockResolvedValue(
      new Response('answer-sdp', {
        status: 201,
        headers: {
          location: 'https://evil.example/session-1?jwt=leak',
        },
      }),
    ) as never;
    const service = new MobileWhepProxyService(live as never);

    const result = await service.proxy({
      cameraId: 'camera-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      req: requestMock({
        method: 'POST',
        url: '/api/mobile/v1/cameras/camera-1/whep',
        token: String(issued.data?.token),
        body: 'offer-sdp',
      }),
    });

    expect(result.headers.location).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('evil.example');
  });
  it('drops same-origin upstream locations outside the issued tenant and camera path', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      { quality: 'hd' },
      'tenant-a',
      { sub: 'operator-1' } as never,
      '10.0.0.5',
    );
    global.fetch = jest.fn().mockResolvedValue(
      new Response('answer-sdp', {
        status: 201,
        headers: {
          location:
            'http://mediamtx:8889/tenants/tenant-b/agents/agent-9/camera-9/hd_hevc/session-evil?jwt=leak',
        },
      }),
    ) as never;
    const service = new MobileWhepProxyService(live as never);

    const result = await service.proxy({
      cameraId: 'camera-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      sourceIp: '10.0.0.5',
      req: requestMock({
        method: 'POST',
        url: '/api/mobile/v1/cameras/camera-1/whep',
        token: String(issued.data?.token),
        body: 'offer-sdp',
      }),
    });

    expect(result.headers.location).toBeUndefined();
    expect(JSON.stringify(result)).not.toMatch(/tenant-b|camera-9|session-evil|leak/);
  });

  it('fails closed when the mobile stream token does not match the route camera', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-2',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-2/whep',
          token: String(issued.data?.token),
        }),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('fails closed when the mobile stream token subject does not match the user', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-2' } as never,
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-1/whep',
          token: String(issued.data?.token),
        }),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('fails closed when the mobile stream token tenant does not match the request tenant', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-1',
        tenantId: 'tenant-b',
        user: { sub: 'operator-1' } as never,
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-1/whep',
          token: String(issued.data?.token),
        }),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.issueRtspReadAccess).not.toHaveBeenCalled();
  });

  it('rejects expired stream tokens for POST but allows DELETE cleanup within grace', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    jest.setSystemTime(new Date('2026-07-08T00:02:00.000Z'));
    global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 404 })) as never;
    const service = new MobileWhepProxyService(live as never);

    await expect(
      service.proxy({
        cameraId: 'camera-1',
        tenantId: 'tenant-a',
        user: { sub: 'operator-1' } as never,
        req: requestMock({
          method: 'POST',
          url: '/api/mobile/v1/cameras/camera-1/whep',
          token: String(issued.data?.token),
        }),
      }),
    ).rejects.toThrow('invalid mobile stream token');

    const cleanup = await service.proxy({
      cameraId: 'camera-1',
      sessionId: 'session-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      req: requestMock({
        method: 'DELETE',
        url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
        token: String(issued.data?.token),
      }),
    });

    expect(cleanup.statusCode).toBe(204);
  });


  it('hides already-closed upstream WHEP cleanup failures after local auth passes', async () => {
    const live = liveMock();
    const tokenService = new MobileStreamTokenService(live as never);
    const issued = await tokenService.issue(
      'camera-1',
      {},
      'tenant-a',
      { sub: 'operator-1' } as never,
    );
    global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 404 })) as never;
    const service = new MobileWhepProxyService(live as never);

    const result = await service.proxy({
      cameraId: 'camera-1',
      sessionId: 'session-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' } as never,
      req: requestMock({
        method: 'DELETE',
        url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
        token: String(issued.data?.token),
      }),
    });

    expect(result.statusCode).toBe(204);
    expect(result.body).toHaveLength(0);
  });
});

function liveMock() {
  return {
    listCameras: jest.fn().mockResolvedValue([
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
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
    issueRtspReadAccess: jest.fn().mockResolvedValue({
      transport: 'rtsp',
      networkScope: 'private',
      rtspUrl: 'rtsp://mediamtx/private',
      baseUrl: 'rtsp://mediamtx',
      username: 'jwt',
      password: 'signed-read-ticket',
      path: 'tenants/tenant-a/agents/agent-1/camera-1/hd_hevc',
      variant: 'hd_hevc',
      expiresAt: '2026-07-08T00:01:00.000Z',
      expiresInSec: 60,
      principalType: 'user',
    }),
  };
}

function requestMock(input: {
  method: string;
  url: string;
  token: string;
  body?: string;
  headers?: Record<string, string>;
}): Request {
  return {
    method: input.method,
    originalUrl: input.url,
    url: input.url,
    protocol: 'https',
    headers: {
      host: 'app.veyviz.com',
      accept: 'application/sdp',
      'content-type': 'application/sdp',
      'x-veyviz-stream-token': input.token,
      ...input.headers,
    },
    body: input.body ?? '',
  } as never;
}

import type { Request } from 'express';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { LiveController, LiveCamerasQuerySchema } from './live.controller';

function baseUser(): RequestUser {
  return {
    sub: 'real-user',
    principalType: 'user',
    tenantId: 'demo',
    roles: ['viewer'],
    permissions: ['camera.streams.read'],
    raw: {},
  };
}

function trustedProxyRequest(): Request & { user?: RequestUser } {
  return {
    user: baseUser(),
    ip: '10.1.2.3',
    socket: { remoteAddress: '10.1.2.3' },
    headers: {
      'x-forwarded-for': '198.51.100.77, 10.1.2.3',
      'x-real-ip': '198.51.100.78',
    },
  } as unknown as Request & { user?: RequestUser };
}

function createHarness() {
  const liveService = {
    listCameras: jest.fn().mockResolvedValue([]),
    listCameraPage: jest.fn().mockResolvedValue({ data: [], nextCursor: 'next-page' }),
    resolveConnectorCamera: jest.fn().mockResolvedValue({ id: 'registry-1' }),
    authorizeStreamAccess: jest.fn().mockResolvedValue({}),
    issueRtspReadAccess: jest.fn().mockResolvedValue({}),
    requestPtz: jest.fn().mockResolvedValue({}),
  };
  const hdLeases = {
    legacyHdControl: jest.fn().mockResolvedValue({}),
    createLease: jest.fn().mockResolvedValue({}),
    renewLease: jest.fn().mockResolvedValue({}),
    releaseLease: jest.fn().mockResolvedValue({}),
    status: jest.fn().mockResolvedValue({}),
  };
  const sdH264Leases = {
    createLease: jest.fn().mockResolvedValue({}),
    renewLease: jest.fn().mockResolvedValue({}),
    releaseLease: jest.fn().mockResolvedValue({}),
    status: jest.fn().mockResolvedValue({}),
  };
  const controller = new LiveController(
    liveService as never,
    hdLeases as never,
    sdH264Leases as never,
  );
  return { controller, liveService, hdLeases, sdH264Leases };
}

describe('LiveController source IP forwarding', () => {
  const originalTrustedProxyCidrs = process.env.API_TRUSTED_PROXY_CIDRS;

  beforeEach(() => {
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
  });

  afterEach(() => {
    if (originalTrustedProxyCidrs === undefined) {
      delete process.env.API_TRUSTED_PROXY_CIDRS;
    } else {
      process.env.API_TRUSTED_PROXY_CIDRS = originalTrustedProxyCidrs;
    }
  });

  it('uses the auth source IP resolver when renewing an HD lease', async () => {
    const { controller, hdLeases } = createHarness();
    const req = trustedProxyRequest();

    await controller.renewHdLease('lease-1', { ttlSec: 120 }, 'demo', req);

    expect(hdLeases.renewLease).toHaveBeenCalledWith(
      'lease-1',
      { ttlSec: 120 },
      'demo',
      req.user,
      '198.51.100.77',
    );
  });

  it('forwards selected siteId when listing cameras', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();

    await controller.cameras({ siteId: 'site-a' }, 'demo', req);

    expect(liveService.listCameras).toHaveBeenCalledWith(
      'demo',
      req.user,
      '198.51.100.77',
      { siteId: 'site-a' },
    );
  });

  it('forwards bounded continuation and independent badge selection', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();
    const query = LiveCamerasQuerySchema.parse({
      siteId: 'site-a', cursor: 'source-cursor', limit: '1000', includeIncidentCounts: 'false',
    });
    await expect(controller.cameras(query, 'demo', req))
      .resolves.toEqual({ data: [], nextCursor: 'next-page' });
    expect(liveService.listCameras).not.toHaveBeenCalled();
    expect(liveService.listCameraPage).toHaveBeenCalledWith('demo', req.user, '198.51.100.77', {
      siteId: 'site-a', cursor: 'source-cursor', limit: 1000, includeIncidentCounts: false,
    });
  });

  it('routes the exact connector target through the existing authorized camera endpoint', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();
    const target = { agentId: 'agent-1', cameraId: 'camera-1', resourceId: 'registry-1' };
    await expect(controller.cameras(LiveCamerasQuerySchema.parse(target), 'demo', req))
      .resolves.toEqual({ data: { id: 'registry-1' } });
    expect(liveService.resolveConnectorCamera).toHaveBeenCalledWith('demo', req.user, '198.51.100.77', target);
    expect(liveService.listCameras).not.toHaveBeenCalled();
  });

  it.each([
    { limit: '1001' }, { limit: '0' }, { cursor: '' }, { includeIncidentCounts: 'no' },
    { resourceId: 'registry-1' },
    { agentId: 'agent-1', cameraId: 'camera-1', resourceId: 'registry-1', limit: '1' },
  ])(
    'rejects an invalid inventory query %o', (query) => {
      expect(LiveCamerasQuerySchema.safeParse(query).success).toBe(false);
    },
  );

  it('forwards the explicit read protocol when issuing a stream ticket', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();

    await controller.rtspAccess(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd_h264',
        protocol: 'webrtc',
      },
      'demo',
      req,
    );

    expect(liveService.issueRtspReadAccess).toHaveBeenCalledWith(
      'demo',
      req.user,
      '198.51.100.77',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd_h264',
        protocol: 'webrtc',
      },
    );
  });

  it('forwards the explicit read protocol from the POST contract', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();
    const body = {
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai' as const,
      protocol: 'rtsp' as const,
    };

    await controller.createRtspAccess(body, 'demo', req);

    expect(liveService.issueRtspReadAccess).toHaveBeenCalledWith(
      'demo',
      req.user,
      '198.51.100.77',
      body,
    );
  });

  it('preserves legacy service-client RTSP reads without weakening human callers', async () => {
    const { controller, liveService } = createHarness();
    const req = trustedProxyRequest();
    req.user = {
      ...baseUser(),
      principalType: 'client',
      authnMethod: 'service-client-mtls',
    };

    await controller.rtspAccess(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
      },
      'demo',
      req,
    );

    expect(liveService.issueRtspReadAccess).toHaveBeenCalledWith(
      'demo',
      req.user,
      '198.51.100.77',
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_ai',
        protocol: 'rtsp',
      },
    );
  });

  it('rejects an ambiguous human admission request', async () => {
    const { controller } = createHarness();
    const req = trustedProxyRequest();

    await expect(
      controller.rtspAccess(
        {
          agentId: 'agent-1',
          cameraId: 'camera-1',
          variant: 'sd',
        },
        'demo',
        req,
      ),
    ).rejects.toThrow('protocol is required');
  });

  it('uses the auth source IP resolver when releasing an HD lease', async () => {
    const { controller, hdLeases } = createHarness();
    const req = trustedProxyRequest();

    await controller.releaseHdLease(
      'lease-1',
      { reason: 'route_changed' },
      'demo',
      req,
    );

    expect(hdLeases.releaseLease).toHaveBeenCalledWith(
      'lease-1',
      { reason: 'route_changed' },
      'demo',
      req.user,
      '198.51.100.77',
    );
  });
});

describe('LiveController public lease route contract', () => {
  it('publishes both GET and POST admission-ticket contracts', () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, LiveController.prototype.rtspAccess),
    ).toBe('/rtsp-access');
    expect(
      Reflect.getMetadata(METHOD_METADATA, LiveController.prototype.rtspAccess),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        LiveController.prototype.createRtspAccess,
      ),
    ).toBe('/rtsp-access');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        LiveController.prototype.createRtspAccess,
      ),
    ).toBe(RequestMethod.POST);
  });

  it('preserves the existing HD lease create route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, LiveController)).toBe('api/live');
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        LiveController.prototype.createHdLease,
      ),
    ).toBe('/hd-leases');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        LiveController.prototype.createHdLease,
      ),
    ).toBe(RequestMethod.POST);
  });

  it('preserves the existing SD H264 lease create route', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        LiveController.prototype.createSdH264Lease,
      ),
    ).toBe('/sd-h264-leases');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        LiveController.prototype.createSdH264Lease,
      ),
    ).toBe(RequestMethod.POST);
  });
});

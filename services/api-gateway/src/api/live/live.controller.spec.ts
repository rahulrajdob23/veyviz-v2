import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { LiveController } from './live.controller';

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

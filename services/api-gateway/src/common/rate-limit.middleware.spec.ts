import {
  createMobileAuthRateLimitMiddleware,
  createRateLimitMiddleware,
} from './rate-limit.middleware';

describe('api gateway rate-limit middleware', () => {
  const originalEnabled = process.env.API_RATE_LIMIT_ENABLED;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.API_RATE_LIMIT_ENABLED;
    } else {
      process.env.API_RATE_LIMIT_ENABLED = originalEnabled;
    }
  });

  it('returns 429 with Retry-After when the Redis window is exhausted', async () => {
    const service = {
      consume: jest.fn().mockResolvedValue({
        allowed: false,
        retryAfterSeconds: 17,
        limit: 5,
        remaining: 0,
        resetMs: 17_000,
        failOpen: false,
      }),
    };
    const middleware = createRateLimitMiddleware({
      service,
      limit: 5,
      windowMs: 60_000,
    });
    const res = responseMock();
    const next = jest.fn();

    await middleware(
      {
        method: 'POST',
        path: '/api/reports/run',
        originalUrl: '/api/reports/run',
        headers: {
          'x-forwarded-for': '192.0.2.123, 203.0.113.10, 35.191.0.1',
          authorization: 'Bearer opaque-token',
        },
        ip: '10.0.0.1',
      } as never,
      res as never,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '17');
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 429,
        error: 'Too Many Requests',
      }),
    );
    expect(service.consume).toHaveBeenCalledWith(
      expect.objectContaining({
        identifiers: ['ip:203.0.113.10'],
      }),
    );
    expect(service.consume).not.toHaveBeenCalledWith(
      expect.objectContaining({
        identifiers: expect.arrayContaining([
          '192.0.2.123',
          'Bearer opaque-token',
        ]),
      }),
    );
  });

  it('continues when Redis fails open', async () => {
    const service = {
      consume: jest.fn().mockResolvedValue({ allowed: true, failOpen: true }),
    };
    const middleware = createRateLimitMiddleware({
      service,
      limit: 5,
      windowMs: 60_000,
    });
    const next = jest.fn();

    await middleware(
      {
        method: 'GET',
        path: '/api/dashboard',
        headers: {},
        ip: '10.0.0.1',
      } as never,
      responseMock() as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('uses the forwarded client IP when the proxy chain is shorter than trusted hops', async () => {
    const service = {
      consume: jest.fn().mockResolvedValue({ allowed: true, failOpen: false }),
    };
    const middleware = createRateLimitMiddleware({
      service,
      limit: 5,
      windowMs: 60_000,
    });
    const next = jest.fn();

    await middleware(
      {
        method: 'GET',
        path: '/api/dashboard/snapshot',
        headers: {
          'x-forwarded-for': '198.51.100.77',
        },
        ip: '10.0.0.1',
      } as never,
      responseMock() as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(service.consume).toHaveBeenCalledWith(
      expect.objectContaining({
        identifiers: ['ip:198.51.100.77'],
      }),
    );
  });

  it('can be disabled by runtime config for Cloud Armor controlled edges', async () => {
    process.env.API_RATE_LIMIT_ENABLED = 'false';
    const service = {
      consume: jest.fn(),
    };
    const middleware = createRateLimitMiddleware({
      service,
      limit: 5,
      windowMs: 60_000,
    });
    const next = jest.fn();

    await middleware(
      {
        method: 'GET',
        path: '/api/dashboard',
        headers: {},
        ip: '10.0.0.1',
      } as never,
      responseMock() as never,
      next,
    );

    expect(service.consume).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });
  it('limits discovery by normalized account plus source IP', async () => {
    const service = {
      consume: jest.fn().mockResolvedValue({
        allowed: false,
        failOpen: false,
        limit: 10,
        remaining: 0,
        resetMs: 12000,
      }),
    };
    const middleware = createMobileAuthRateLimitMiddleware({ service });
    const res = responseMock();
    const next = jest.fn();
    await middleware(
      {
        method: 'POST',
        path: '/api/mobile/v1/auth/config',
        originalUrl: '/api/mobile/v1/auth/config',
        headers: { 'x-forwarded-for': '198.51.100.44' },
        ip: '10.0.0.1',
        body: { email: ' Admin@Example.COM ' },
      } as never,
      res as never,
      next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
    expect(service.consume).toHaveBeenCalledWith({
      scope: 'mobile-auth:/api/mobile/v1/auth/config:ip',
      identifiers: ['ip:198.51.100.44'],
      limit: 10,
      windowMs: 60000,
    });
    expect(service.consume).toHaveBeenCalledWith({
      scope: 'mobile-auth:/api/mobile/v1/auth/config:account',
      identifiers: ['tenant:unknown', 'account:admin@example.com'],
      limit: 10,
      windowMs: 60000,
    });
  });

  it('fails sensitive mobile authentication closed when distributed limiting is unavailable', async () => {
    const service = {
      consume: jest.fn().mockResolvedValue({
        allowed: true,
        failOpen: true,
        limit: 10,
        remaining: 10,
        resetMs: 60000,
      }),
    };
    const middleware = createMobileAuthRateLimitMiddleware({ service });
    const res = responseMock();
    const next = jest.fn();
    await middleware(
      {
        method: 'POST',
        path: '/api/mobile/v1/auth/login',
        headers: {},
        ip: '10.0.0.1',
        body: { tenantId: 'kgf', device: { deviceId: 'device-a' } },
      } as never,
      res as never,
      next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '5');
  });
});

function responseMock() {
  return {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

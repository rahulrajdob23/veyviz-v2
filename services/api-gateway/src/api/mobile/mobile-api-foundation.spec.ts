import { HttpException, HttpStatus } from '@nestjs/common';
import { MobileRouteRateLimiter } from './mobile-api-foundation';

describe('MobileRouteRateLimiter', () => {
  it('rate-limits by route and trusted caller identity while ignoring attacker-controlled identity parts', () => {
    const limiter = new MobileRouteRateLimiter();
    const req = {
      id: 'req-limit',
      user: { sub: 'operator-1', tenantId: 'tenant-a' },
      headers: {},
      ip: '10.0.0.5',
    } as any;

    limiter.assertAllowed(
      { route: 'recordings.export', limit: 2, windowMs: 60_000 },
      req,
      ['recording-1'],
    );
    limiter.assertAllowed(
      { route: 'recordings.export', limit: 2, windowMs: 60_000 },
      req,
      ['recording-2'],
    );

    expect(() =>
      limiter.assertAllowed(
        { route: 'recordings.export', limit: 2, windowMs: 60_000 },
        req,
        ['recording-3'],
      ),
    ).toThrow(HttpException);

    expect(() =>
      limiter.assertAllowed(
        { route: 'recordings.exportDownloadToken', limit: 2, windowMs: 60_000 },
        req,
        ['recording-1'],
      ),
    ).not.toThrow();
    expect(() =>
      limiter.assertAllowed(
        { route: 'recordings.export', limit: 2, windowMs: 60_000 },
        {
          ...req,
          user: { sub: 'operator-2', tenantId: 'tenant-a' },
        } as any,
        ['recording-1'],
      ),
    ).not.toThrow();
  });

  it('bounds bucket growth by pruning the oldest entries after expired buckets are swept', () => {
    const limiter = new MobileRouteRateLimiter(2);
    const policy = { route: 'auth.login', limit: 1, windowMs: 60_000 };

    limiter.assertAllowed(policy, { id: 'req-1', headers: {}, ip: '10.0.0.1' } as any, ['device-1']);
    limiter.assertAllowed(policy, { id: 'req-2', headers: {}, ip: '10.0.0.2' } as any, ['device-2']);
    limiter.assertAllowed(policy, { id: 'req-3', headers: {}, ip: '10.0.0.3' } as any, ['device-3']);

    expect(() =>
      limiter.assertAllowed(
        policy,
        { id: 'req-1-again', headers: {}, ip: '10.0.0.1' } as any,
        ['device-rotated'],
      ),
    ).not.toThrow();
  });

  it('returns the standard mobile rate-limit error envelope', () => {
    const limiter = new MobileRouteRateLimiter();
    const req = {
      id: 'req-rate-limited',
      user: { sub: 'operator-1', tenantId: 'tenant-a' },
      headers: {},
      ip: '10.0.0.5',
    } as any;

    limiter.assertAllowed(
      { route: 'auth.login', limit: 1, windowMs: 60_000 },
      req,
      ['device-1'],
    );

    try {
      limiter.assertAllowed(
        { route: 'auth.login', limit: 1, windowMs: 60_000 },
        req,
        ['device-2'],
      );
      throw new Error('Expected rate limit to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((error as HttpException).getResponse()).toEqual({
        error: {
          code: 'MOBILE_RATE_LIMITED',
          message: 'Too many mobile requests. Please retry shortly.',
          requestId: 'req-rate-limited',
          retryable: true,
        },
        meta: { retryAfterSeconds: expect.any(Number) },
      });
    }
  });
});
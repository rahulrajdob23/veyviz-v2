import 'reflect-metadata';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

describe('MobileAuthController', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('wraps login responses in the mobile { data, meta } shape', async () => {
    const service = {
      login: jest.fn().mockResolvedValue({
        data: {
          accessToken: 'access',
          refreshToken: 'refresh',
          sessionId: 'session',
          deviceId: 'device',
        },
        meta: { requestId: 'req-1' },
      }),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );

    await expect(
      controller.login(
        {
          code: 'code',
          codeVerifier: 'verifier',
          redirectUri: 'veyviz://auth/callback',
          device: {
            deviceId: 'device',
            platform: 'ios',
            appVersion: '1.0.0',
          },
          tenantId: 'tenant-1',
        },
        { id: 'req-1' } as never,
      ),
    ).resolves.toEqual({
      data: {
        accessToken: 'access',
        refreshToken: 'refresh',
        sessionId: 'session',
        deviceId: 'device',
      },
      meta: { requestId: 'req-1', serverTime: expect.any(String) },
    });
  });

  it('rejects login when the mobile API flag is disabled', async () => {
    delete process.env.MOBILE_API_V1_ENABLED;
    const service = {
      login: jest.fn(),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );

    await expect(
      controller.login(
        {
          code: 'code',
          codeVerifier: 'verifier',
          redirectUri: 'veyviz://auth/callback',
          tenantId: 'tenant-1',
          device: {
            deviceId: 'device',
            platform: 'ios',
            appVersion: '1.0.0',
          },
        },
        { id: 'req-disabled' } as never,
      ),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_PERMISSION_DENIED',
          requestId: 'req-disabled',
        }),
      },
    });
    expect(service.login).not.toHaveBeenCalled();
  });

  it('rate-limits repeated login attempts before calling the auth service', async () => {
    const service = {
      login: jest.fn().mockResolvedValue({
        data: {
          accessToken: 'access',
          refreshToken: 'refresh',
          sessionId: 'session',
          deviceId: 'device',
        },
        meta: { action: 'mobile_session_started' },
      }),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = {
      code: 'code',
      codeVerifier: 'verifier',
      redirectUri: 'veyviz://auth/callback',
      tenantId: 'tenant-1',
      device: {
        deviceId: 'device',
        platform: 'ios' as const,
        appVersion: '1.0.0',
      },
    };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await controller.login(body, {
        id: `req-login-${attempt}`,
        headers: {},
        ip: '10.0.0.5',
      } as never);
    }

    await expect(
      controller.login(body, {
        id: 'req-login-rate-limited',
        headers: {},
        ip: '10.0.0.5',
      } as never),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_RATE_LIMITED',
          requestId: 'req-login-rate-limited',
          retryable: true,
        }),
        meta: {
          retryAfterSeconds: expect.any(Number),
        },
      },
    });
    expect(service.login).toHaveBeenCalledTimes(10);
  });

  it('wraps refresh responses and forwards audit metadata', async () => {
    const service = {
      refresh: jest.fn().mockResolvedValue({
        data: {
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
          sessionId: 'session',
          deviceId: 'device',
        },
        meta: { action: 'mobile_session_refreshed' },
      }),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = {
      tenantId: 'tenant-1',
      refreshToken: 'refresh-1',
      sessionId: 'session',
      deviceId: 'device',
    };

    const result = await controller.refresh(body, {
      id: 'req-refresh',
      headers: { 'user-agent': 'VeyvizMobile/1.0' },
      ip: '10.0.0.5',
    } as never);

    expect(service.refresh).toHaveBeenCalledWith(body, {
      requestId: 'req-refresh',
      sourceIp: '10.0.0.5',
      userAgent: 'VeyvizMobile/1.0',
    });
    expect(result).toEqual({
      data: {
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        sessionId: 'session',
        deviceId: 'device',
      },
      meta: {
        action: 'mobile_session_refreshed',
        requestId: 'req-refresh',
        serverTime: expect.any(String),
      },
    });
  });

  it('wraps logout responses and uses the authenticated tenant for feature gating', async () => {
    const service = {
      logout: jest.fn().mockResolvedValue({
        data: {
          revoked: true,
          sessionId: 'session',
        },
        meta: { action: 'mobile_session_revoked' },
      }),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = { sessionId: 'session', deviceId: 'device' };
    const user = { sub: 'operator-1', tenantId: 'tenant-1', roles: [] };

    const result = await controller.logout(body, {
      id: 'req-logout',
      user,
      headers: { 'user-agent': 'VeyvizMobile/1.0' },
      ip: '10.0.0.6',
    } as never);

    expect(service.logout).toHaveBeenCalledWith(body, user, {
      requestId: 'req-logout',
      sourceIp: '10.0.0.6',
      userAgent: 'VeyvizMobile/1.0',
    });
    expect(result).toEqual({
      data: {
        revoked: true,
        sessionId: 'session',
      },
      meta: {
        action: 'mobile_session_revoked',
        requestId: 'req-logout',
        serverTime: expect.any(String),
      },
    });
  });

  it('wraps logout-all responses and forwards audit metadata', async () => {
    const service = {
      logoutAll: jest.fn().mockResolvedValue({
        data: {
          revokedSessions: 2,
        },
        meta: { action: 'mobile_sessions_revoked' },
      }),
    };
    const controller = new MobileAuthController(
      service as never,
      new MobileFeatureFlagsService(),
    );
    const body = { tenantId: 'tenant-1', exceptCurrent: true };
    const user = { sub: 'operator-1', tenantId: 'tenant-1', roles: [] };

    const result = await controller.logoutAll(body, {
      id: 'req-logout-all',
      user,
      headers: { 'user-agent': 'VeyvizMobile/1.0' },
      ip: '10.0.0.7',
    } as never);

    expect(service.logoutAll).toHaveBeenCalledWith(body, user, {
      requestId: 'req-logout-all',
      sourceIp: '10.0.0.7',
      userAgent: 'VeyvizMobile/1.0',
    });
    expect(result).toEqual({
      data: {
        revokedSessions: 2,
      },
      meta: {
        action: 'mobile_sessions_revoked',
        requestId: 'req-logout-all',
        serverTime: expect.any(String),
      },
    });
  });

  it('marks every auth route as no-store', () => {
    expectNoStoreHeader('login');
    expectNoStoreHeader('refresh');
    expectNoStoreHeader('logout');
    expectNoStoreHeader('logoutAll');
  });
});

function expectNoStoreHeader(methodName: string) {
  const method = (
    MobileAuthController.prototype as unknown as Record<string, object>
  )[methodName];
  const headers = Reflect.getMetadata(HEADERS_METADATA, method);

  expect(headers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Cache-Control',
        value: 'no-store',
      }),
    ]),
  );
}

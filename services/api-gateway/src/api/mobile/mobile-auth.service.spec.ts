import { UnauthorizedException } from '@nestjs/common';
import { sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import { MobileAuthService } from './mobile-auth.service';

jest.mock('../../common/internal-rpc-client', () => ({
  SINGLE_TRANSIENT_TCP_RETRY: { attempts: 1 },
  sendNestTcpInternalRpc: jest.fn(),
}));

describe('MobileAuthService', () => {
  const originalEnv = { ...process.env };
  const sendRpc = sendNestTcpInternalRpc as jest.MockedFunction<
    typeof sendNestTcpInternalRpc
  >;

  beforeEach(() => {
    jest.restoreAllMocks();
    sendRpc.mockReset();
    sendRpc.mockResolvedValue({ data: {} });
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      MOBILE_OIDC_TOKEN_URL: 'https://idp.example.test/token',
      MOBILE_OIDC_CLIENT_ID: 'veyviz-mobile',
      MOBILE_REFRESH_TOKEN_HASH_SECRET: 'test-refresh-hash-secret',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('exchanges a PKCE code and stores only a refresh-token hash through topology', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({ sub: 'user-1', tenant_id: 'tenant-1', sid: 'sid-1' }),
        refresh_token: 'refresh-1',
        expires_in: 900,
        refresh_expires_in: 3600,
        session_state: 'sid-1',
      }),
    } as Response);
    const service = new MobileAuthService();

    const result = await service.login({
      code: 'code-1',
      codeVerifier: 'verifier-1',
      redirectUri: 'veyviz://auth/callback',
      device: {
        deviceId: 'device-1',
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '18.0',
      },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://idp.example.test/token',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        refreshToken: 'refresh-1',
        sessionId: 'sid-1',
        deviceId: 'device-1',
      }),
    );
    expect(sendRpc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tenantId: 'tenant-1',
        command: 'mobile.session.create',
        payload: expect.objectContaining({
          internalToken: 'internal-token',
          tenantId: 'tenant-1',
          body: expect.objectContaining({
            principalSub: 'user-1',
            sessionId: 'sid-1',
            refreshTokenHash: expect.any(String),
          }),
        }),
      }),
      expect.anything(),
    );
    const payload = sendRpc.mock.calls[0]?.[1] as { payload: { body: Record<string, unknown> } };
    expect(payload.payload.body.refreshTokenHash).not.toContain('refresh-1');
    expect(JSON.stringify(payload)).not.toContain('"refresh-1"');
  });

  it('uses the access-token OIDC sid as the revocable mobile session id', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({
          sub: 'user-1',
          tenant_id: 'tenant-1',
          sid: 'oidc-sid-1',
        }),
        refresh_token: 'refresh-1',
        session_state: 'provider-session-state',
      }),
    } as Response);
    const service = new MobileAuthService();

    const result = await service.login({
      code: 'code-1',
      codeVerifier: 'verifier-1',
      redirectUri: 'veyviz://auth/callback',
      device: {
        deviceId: 'device-1',
        platform: 'ios',
        appVersion: '1.0.0',
      },
    });

    expect(result.data.sessionId).toBe('oidc-sid-1');
    expect(sendRpc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payload: expect.objectContaining({
          body: expect.objectContaining({ sessionId: 'oidc-sid-1' }),
        }),
      }),
      expect.anything(),
    );
  });

  it('rejects caller-supplied tenant hints that do not match token claims', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({ sub: 'user-1', tenant_id: 'tenant-token' }),
        refresh_token: 'refresh-1',
      }),
    } as Response);
    const service = new MobileAuthService();

    await expect(
      service.login({
        code: 'code-1',
        codeVerifier: 'verifier-1',
        redirectUri: 'veyviz://auth/callback',
        tenantId: 'tenant-body',
        device: {
          deviceId: 'device-1',
          platform: 'ios',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sendRpc).not.toHaveBeenCalled();
  });

  it('verifies the stored hash before refreshing with the identity provider', async () => {
    sendRpc
      .mockResolvedValueOnce({
        data: {
          tenantId: 'tenant-1',
          principalSub: 'user-1',
          sessionId: 'sid-1',
          deviceId: 'device-1',
        },
      })
      .mockResolvedValueOnce({ data: {} });
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({ sub: 'user-1', tenant_id: 'tenant-1' }),
        refresh_token: 'refresh-2',
        expires_in: 900,
        refresh_expires_in: 3600,
      }),
    } as Response);
    const service = new MobileAuthService();

    const refreshed = await service.refresh({
      tenantId: 'tenant-1',
      refreshToken: 'refresh-1',
      sessionId: 'sid-1',
      deviceId: 'device-1',
    });

    expect(refreshed.data.refreshToken).toBe('refresh-2');
    expect(sendRpc).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        command: 'mobile.session.verify-refresh',
        payload: expect.objectContaining({
          body: expect.objectContaining({
            presentedRefreshTokenHash: expect.any(String),
          }),
        }),
      }),
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendRpc).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        command: 'mobile.session.rotate-refresh',
        payload: expect.objectContaining({
          body: expect.objectContaining({
            nextRefreshTokenHash: expect.any(String),
          }),
        }),
      }),
      expect.anything(),
    );
    expect(JSON.stringify(sendRpc.mock.calls)).not.toContain('"refresh-1"');
    expect(JSON.stringify(sendRpc.mock.calls)).not.toContain('"refresh-2"');
  });

  it('does not call the identity provider when topology rejects refresh', async () => {
    sendRpc.mockRejectedValueOnce(new UnauthorizedException('mobile session is invalid'));
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({ sub: 'user-1', tenant_id: 'tenant-1' }),
        refresh_token: 'refresh-2',
      }),
    } as Response);
    const service = new MobileAuthService();

    await expect(
      service.refresh({
        tenantId: 'tenant-1',
        refreshToken: 'wrong-refresh',
        sessionId: 'sid-1',
        deviceId: 'device-1',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects refresh when the identity provider returns a token for another principal', async () => {
    sendRpc.mockResolvedValueOnce({
      data: {
        tenantId: 'tenant-1',
        principalSub: 'user-1',
        sessionId: 'sid-1',
        deviceId: 'device-1',
      },
    });
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: jwt({ sub: 'user-2', tenant_id: 'tenant-1' }),
        refresh_token: 'refresh-2',
      }),
    } as Response);
    const service = new MobileAuthService();

    await expect(
      service.refresh({
        tenantId: 'tenant-1',
        refreshToken: 'refresh-1',
        sessionId: 'sid-1',
        deviceId: 'device-1',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sendRpc).toHaveBeenCalledTimes(1);
  });

  it('rejects logout-all when the body tenant does not match the authenticated tenant', async () => {
    const service = new MobileAuthService();

    await expect(
      service.logoutAll(
        { tenantId: 'tenant-body', exceptCurrent: false },
        { sub: 'user-1', tenantId: 'tenant-user', roles: [] } as never,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sendRpc).not.toHaveBeenCalled();
  });

  it('binds logout revocation to the authenticated principal and current OIDC sid', async () => {
    sendRpc
      .mockResolvedValueOnce({ sid: 'sid-1' })
      .mockResolvedValueOnce({
        data: { revoked: true, sessionId: 'sid-1' },
      });
    const service = new MobileAuthService();

    await service.logout(
      { tenantId: 'tenant-1', sessionId: 'sid-1', deviceId: 'device-1' },
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        sid: 'sid-1',
        roles: [],
      } as never,
    );

    expect(sendRpc).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        command: 'iam.revocations.create',
        payload: expect.objectContaining({
          actorId: 'user-1',
          body: { sid: 'sid-1', reason: 'mobile_logout' },
        }),
      }),
      expect.anything(),
    );
    expect(sendRpc).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        command: 'mobile.session.revoke',
        payload: expect.objectContaining({
          actorId: 'user-1',
          body: {
            principalSub: 'user-1',
            sessionId: 'sid-1',
            deviceId: 'device-1',
            currentSid: 'sid-1',
          },
        }),
      }),
      expect.anything(),
    );
  });

  it('forwards the current OIDC sid for logout-all revocation and exclusion', async () => {
    sendRpc.mockResolvedValueOnce({ data: { revokedSessions: 2 } });
    const service = new MobileAuthService();

    await service.logoutAll(
      { tenantId: 'tenant-1', exceptCurrent: true },
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        sid: 'sid-current',
        roles: [],
      } as never,
    );

    expect(sendRpc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        command: 'mobile.session.revoke-principal',
        payload: expect.objectContaining({
          body: {
            principalSub: 'user-1',
            exceptSessionId: 'sid-current',
            currentSid: 'sid-current',
          },
        }),
      }),
      expect.anything(),
    );
  });

  it('revokes the accepted bearer in the guard store before logout-all', async () => {
    sendRpc
      .mockResolvedValueOnce({ sid: 'sid-current' })
      .mockResolvedValueOnce({ data: { revokedSessions: 2 } });
    const service = new MobileAuthService();

    await service.logoutAll(
      { tenantId: 'tenant-1', exceptCurrent: false },
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        sid: 'sid-current',
        jti: 'jti-current',
        roles: [],
      } as never,
    );

    expect(sendRpc).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        command: 'iam.revocations.create',
        payload: expect.objectContaining({
          actorId: 'user-1',
          body: {
            sid: 'sid-current',
            jti: 'jti-current',
            reason: 'mobile_logout_all',
          },
        }),
      }),
      expect.anything(),
    );
    expect(sendRpc).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ command: 'mobile.session.revoke-principal' }),
      expect.anything(),
    );
  });
});

function jwt(claims: Record<string, unknown>) {
  return [
    base64Url({ alg: 'none', typ: 'JWT' }),
    base64Url(claims),
    '',
  ].join('.');
}

function base64Url(value: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

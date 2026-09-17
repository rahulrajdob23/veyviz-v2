import { ForbiddenException } from '@nestjs/common';
import { MobileAuthService } from '../api/mobile/mobile-auth.service';
import { tenantState, type TenantStateVerdict } from './tenant-state';

// `ws-ticket-store` refuses to load without it, and `oidc.guard` imports it at module scope — so
// the guard is imported dynamically, after this line, exactly as `oidc.guard.spec.ts` does.
process.env.WS_TICKET_SECRET ??= 'test-ws-ticket-secret';
type OidcGuardCtor = typeof import('./oidc.guard').OidcGuard;

/**
 * Pack 06 WI-1, both doors.
 *
 * The defect these cases exist for is measured and was shipped: `POST
 * /api/platform/tenants/:id/suspend` completed, the aggregate moved, the catalog was republished —
 * and the customer's people kept signing in on the web and on the phone, because no sign-in path
 * read the published document. Each `it` below fails on the build that shipped that.
 */
describe('a suspended customer is refused at both sign-in doors', () => {
  const stopped: TenantStateVerdict = {
    decision: 'stop',
    lifecycleState: 'SUSPENDED',
    reason: 'SUSPENDED',
  };
  const served: TenantStateVerdict = {
    decision: 'serve',
    lifecycleState: 'ACTIVE',
    reason: 'ACTIVE',
  };
  const unresolved: TenantStateVerdict = {
    decision: 'unresolved',
    reason: 'catalog_unavailable',
  };

  let verdict: jest.SpyInstance;

  beforeEach(() => {
    verdict = jest.spyOn(tenantState, 'verdictFor');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe('door 1 — the browser session, through OidcGuard', () => {
    const originalEnv = process.env;
    const audit = { recordAuditEvent: jest.fn().mockResolvedValue(undefined) };
    const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
    let OidcGuard: OidcGuardCtor;

    beforeAll(async () => {
      ({ OidcGuard } = await import('./oidc.guard'));
    });

    beforeEach(() => {
      process.env = {
        ...originalEnv,
        KEYCLOAK_ISSUER: 'https://id.veyviz.com/realms/acme',
        KEYCLOAK_CLIENT_ID_API: 'hub-api',
        KEYCLOAK_JWKS_URL:
          'https://id.veyviz.com/realms/acme/protocol/openid-connect/certs',
      };
      audit.recordAuditEvent.mockClear();
      revocations.isRevoked.mockClear();
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    function guardFor(claims: Record<string, unknown>) {
      const verifier = {
        verifyAssertion: jest.fn().mockResolvedValue({
          ok: true,
          payload: claims,
          protectedHeaderAlg: 'RS256',
        }),
      };
      return new OidcGuard(
        revocations as never,
        audit as never,
        verifier as never,
      );
    }

    function requestContext() {
      const req: Record<string, unknown> = {
        url: '/api/alerts',
        path: '/api/alerts',
        method: 'GET',
        headers: { authorization: 'Bearer header.payload.signature' },
      };
      return {
        req,
        context: {
          switchToHttp: () => ({ getRequest: () => req }),
        } as never,
      };
    }

    const claims = {
      iss: 'https://id.veyviz.com/realms/acme',
      sub: 'user-1',
      sid: 'session-1',
      email: 'owner@acme.test',
      preferred_username: 'owner',
    };

    it('refuses a session that was ALREADY OPEN when the suspension landed', async () => {
      verdict.mockResolvedValue(stopped);
      const { context } = requestContext();

      // The token is valid, unexpired and unrevoked — exactly the session an operator's suspension
      // has to reach. This runs per request, so there is nothing to wait for and no logout to hope
      // the customer performs.
      await expect(
        guardFor(claims).canActivate(context),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(revocations.isRevoked).not.toHaveBeenCalled();
    });

    it('answers 403 with the stable code, and records why on the audit trail', async () => {
      verdict.mockResolvedValue(stopped);
      const { context } = requestContext();

      await guardFor(claims)
        .canActivate(context)
        .catch((error: ForbiddenException) => {
          expect(error.getStatus()).toBe(403);
          expect(error.getResponse()).toMatchObject({
            code: 'tenant_suspended',
          });
        });

      expect(audit.recordAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'acme',
          action: 'auth.tenant_state.reject',
          reason: 'tenant_suspended',
          decision: 'deny',
        }),
      );
    });

    it('lets an active customer through unchanged', async () => {
      verdict.mockResolvedValue(served);
      const { req, context } = requestContext();

      await expect(guardFor(claims).canActivate(context)).resolves.toBe(true);
      expect((req.user as { tenantId?: string }).tenantId).toBe('acme');
    });

    it('lets a customer through when the catalog cannot be read', async () => {
      // RCA class 2. A control-plane outage must not lock a paying customer out of their own
      // product, and must not be reported as either state.
      verdict.mockResolvedValue(unresolved);
      const { context } = requestContext();

      await expect(guardFor(claims).canActivate(context)).resolves.toBe(true);
    });

    it('asks about the tenant on the token, not about anything the caller can choose', async () => {
      verdict.mockResolvedValue(served);
      const { context } = requestContext();

      await guardFor(claims).canActivate(context);
      expect(verdict).toHaveBeenCalledWith('acme');
    });

    /**
     * A SECOND entrance to the same session: this branch of the guard authenticates with a
     * short-lived ticket instead of the bearer token and returns before the bearer branch is
     * reached, so a mutation deleting the check from here alone left every other case green.
     *
     * SAID PLAINLY, BECAUSE A REVIEW CAUGHT ME OVERSTATING IT: no gateway controller serves
     * `/api/dashboard/events` today — the web BFF returns 410 pointing at `/ws/alerts` — so this
     * covers a guard branch with no live route rather than "the websocket door". THE REAL
     * websocket door is `/ws/alerts`, which upgrades in `main.ts` and never reaches this guard at
     * all; it is covered by `tenant-state-ws-gate.spec.ts`. This case stays so the dead branch
     * cannot come back to life already unenforced.
     */
    it('refuses the guard ticket branch, which has no live route but is a door if one lands', async () => {
      verdict.mockResolvedValue(stopped);
      const { issueWsTicket } = await import('../ws/ws-ticket-store');
      const { ticket } = await issueWsTicket(
        {
          sub: 'user-1',
          principalType: 'user',
          tenantId: 'acme',
          roles: ['viewer'],
          sid: 'session-1',
        } as never,
        'dashboard',
      );
      const req: Record<string, unknown> = {
        url: '/api/dashboard/events',
        path: '/api/dashboard/events',
        method: 'GET',
        headers: { 'x-dashboard-ticket': ticket },
      };
      const context = {
        switchToHttp: () => ({ getRequest: () => req }),
      } as never;

      await expect(
        guardFor(claims).canActivate(context),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(verdict).toHaveBeenCalledWith('acme');
      expect(req.user).toBeUndefined();
    });
  });

  /**
   * THE MACHINE EXEMPTION, AS A REGRESSION TEST RATHER THAN A RULING IN A COMMENT.
   *
   * `TENANT_SUSPEND_STEPS` states that suspension touches no device and no certificate, and that
   * evidence was cited for this row for three rounds — but it proves what the SAGA does, not that
   * this guard keeps the mTLS branches ahead of the lifecycle check. Nothing held the ordering.
   *
   * What it costs if it breaks: revoking a lapsed site's machine identity means an engineer visit to
   * every camera to re-enrol the hardware before the customer can be brought back. Suspension stops
   * people. These two cases fail the moment the tenant-state check moves in front of either branch.
   */
  describe('a suspended customer keeps their machines', () => {
    const originalEnv = process.env;
    const audit = { recordAuditEvent: jest.fn().mockResolvedValue(undefined) };
    const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
    let OidcGuard: OidcGuardCtor;

    beforeAll(async () => {
      ({ OidcGuard } = await import('./oidc.guard'));
    });

    beforeEach(() => {
      process.env = {
        ...originalEnv,
        DEVICE_MTLS_ENFORCE: 'true',
        INGEST_API_BASE: 'https://ingest-staging.veyviz.com',
        INGEST_EDGE_PROOF: 'edge-proof',
      };
      verdict.mockResolvedValue(stopped);
      audit.recordAuditEvent.mockClear();
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    function mtlsRequest(path: string, headers: Record<string, string>) {
      const req: Record<string, unknown> = {
        url: path,
        path,
        method: 'POST',
        headers: {
          host: 'ingest-staging.veyviz.com',
          'x-veyviz-ingest-edge-proof': 'edge-proof',
          'x-client-cert-verified': 'SUCCESS',
          'x-client-cert-fingerprint': 'AA:BB',
          'x-client-cert-tenant': 'acme',
          ...headers,
        },
      };
      const guard = new OidcGuard(
        revocations as never,
        audit as never,
        { verifyAssertion: jest.fn() } as never,
      );
      return {
        req,
        run: () =>
          guard.canActivate({
            switchToHttp: () => ({ getRequest: () => req }),
          } as never),
      };
    }

    it('admits a camera on a suspended tenant, and never even asks about the tenant', async () => {
      const { req, run } = mtlsRequest('/api/device/publish-ticket', {
        'x-client-cert-subject': 'CN=camera-17,O=Veyviz',
      });

      await expect(run()).resolves.toBe(true);
      expect((req.user as { principalType?: string }).principalType).toBe(
        'device',
      );
      // Not merely allowed: the lifecycle check must not run at all on this branch, because the
      // branch returns before it. If it ever runs here, the ordering has moved.
      expect(verdict).not.toHaveBeenCalled();
    });

    it('admits a service client on a suspended tenant too', async () => {
      const { req, run } = mtlsRequest('/api/media/alerts', {
        'x-client-cert-subject': 'CN=external-ai,O=Veyviz',
      });

      await expect(run()).resolves.toBe(true);
      expect((req.user as { principalType?: string }).principalType).toBe(
        'client',
      );
      expect(verdict).not.toHaveBeenCalled();
    });
  });

  describe('door 2 — the in-app credential path, through MobileAuthService', () => {
    const originalEnv = process.env;
    const originalFetch = global.fetch;
    const iam = {
      logoutOwnSessions: jest.fn(),
      createRevocation: jest.fn(),
      discoverTenantsByUserEmail: jest.fn(),
    };
    const jwtVerifier = { verifyAssertion: jest.fn() };
    let fetchMock: jest.Mock;

    beforeEach(() => {
      process.env = {
        ...originalEnv,
        NODE_ENV: 'test',
        KEYCLOAK_ALLOWED_TENANTS: 'acme',
        KEYCLOAK_BASE_URL: 'http://keycloak:8080/keycloak',
        MOBILE_OIDC_TOKEN_BASE_URL: 'https://id.veyviz.com/keycloak',
        MOBILE_OIDC_CLIENT_ID: 'hub-mobile',
        MOBILE_OIDC_REDIRECT_URIS: 'veyviz://auth/callback',
        MOBILE_API_V1_ALLOWED_TENANTS: 'acme',
        MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true',
        MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS: 'acme',
        MOBILE_OIDC_NATIVE_CLIENT_ID: 'hub-mobile-native',
        MOBILE_OIDC_NATIVE_CLIENT_SECRET: 'native-secret',
      };
      fetchMock = jest.fn();
      global.fetch = fetchMock as never;
    });

    afterEach(() => {
      process.env = originalEnv;
      global.fetch = originalFetch;
    });

    function service() {
      return new MobileAuthService(iam as never, jwtVerifier as never);
    }

    const device = {
      deviceId: 'device-identifier-1234',
      platform: 'android' as const,
      appVersion: '1.0.0',
    };

    it('refuses a new in-app sign-in, and never presents the password to Keycloak', async () => {
      verdict.mockResolvedValue(stopped);

      await expect(
        service().loginWithCredentials({
          tenantId: 'acme',
          email: 'owner@acme.test',
          password: 'correct-horse',
          device,
        } as never),
      ).rejects.toMatchObject({ status: 403 });

      // The credential must not leave the pod for a customer we are refusing anyway.
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses to renew a session the phone is already holding', async () => {
      verdict.mockResolvedValue(stopped);

      await expect(
        service().refresh({
          tenantId: 'acme',
          refreshToken: 'refresh-token',
          sessionId: 'session-1',
          deviceId: device.deviceId,
          authMode: 'native-credential',
        } as never),
      ).rejects.toMatchObject({ status: 403 });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('answers the same stable code the browser door answers', async () => {
      verdict.mockResolvedValue(stopped);

      // `rejects` FIRST, then the body. A bare `.catch(assert)` skips its assertions entirely if the
      // call unexpectedly RESOLVES, which is the one outcome this case exists to forbid.
      await expect(
        service().loginWithCredentials({
          tenantId: 'acme',
          email: 'owner@acme.test',
          password: 'correct-horse',
          device,
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const error = await service()
        .loginWithCredentials({
          tenantId: 'acme',
          email: 'owner@acme.test',
          password: 'correct-horse',
          device,
        } as never)
        .then(
          () => undefined,
          (thrown: ForbiddenException) => thrown,
        );
      expect(error?.getResponse()).toMatchObject({ code: 'tenant_suspended' });
    });

    it('refuses the PKCE exchange too, on the same choke point', async () => {
      verdict.mockResolvedValue(stopped);

      await expect(
        service().exchangeCode({
          tenantId: 'acme',
          code: 'auth-code',
          codeVerifier: 'verifier',
          redirectUri: 'veyviz://auth/callback',
          nonce: 'nonce',
          device,
        } as never),
      ).rejects.toMatchObject({ status: 403 });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not refuse an active customer, and does reach Keycloak', async () => {
      verdict.mockResolvedValue(served);
      fetchMock.mockResolvedValue({
        ok: false,
        status: 401,
      } as never);

      // A 401 from Keycloak, not a 403 from us: the tenant check passed and the request went out.
      await expect(
        service().loginWithCredentials({
          tenantId: 'acme',
          email: 'owner@acme.test',
          password: 'wrong',
          device,
        } as never),
      ).rejects.toMatchObject({ status: 401 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not lock a customer out when the catalog cannot be read', async () => {
      verdict.mockResolvedValue(unresolved);
      fetchMock.mockResolvedValue({ ok: false, status: 401 } as never);

      await expect(
        service().loginWithCredentials({
          tenantId: 'acme',
          email: 'owner@acme.test',
          password: 'wrong',
          device,
        } as never),
      ).rejects.toMatchObject({ status: 401 });
      // The 401 has to be KEYCLOAK'S. Without this line a local refusal that happened to be a 401
      // would satisfy the case, and it would pass on a build that locked the customer out.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});

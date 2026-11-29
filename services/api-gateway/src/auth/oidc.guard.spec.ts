import { PATH_METADATA } from '@nestjs/common/constants';
import { HealthController } from '../api/health/health.controller';
import { InternalIamBootstrapController } from '../api/internal/iam-bootstrap.controller';
import { ForensicsReportSummaryInternalController } from '../api/forensics/forensics-report-summary.internal.controller';
import { REPORT_CAMERA_STATUS_PATH } from '@veyviz/contracts/dist/report-camera-status';

describe('OidcGuard', () => {
  it('bypasses a human session only for the exact internally guarded report camera-status route', async () => {
    const guard = await createGuard();
    await expect(guard.canActivate(createContext({ method: 'POST', url: REPORT_CAMERA_STATUS_PATH, headers: {} }) as never)).resolves.toBe(true);
    await expect(guard.canActivate(createContext({ method: 'POST', url: REPORT_CAMERA_STATUS_PATH + '/extra', headers: {} }) as never))
      .rejects.toMatchObject({ name: 'UnauthorizedException' });
  });
  it('allows the exact signed Meta callback route without a human session, while protecting adjacent routes', async () => {
    const guard = await createGuard();
    await expect(
      guard.canActivate(
        createContext({
          url: '/api/alerts/meta-webhook',
          method: 'POST',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        createContext({
          url: '/api/alerts/meta-webhook/other',
          method: 'POST',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });
  const originalApiClientId = process.env.KEYCLOAK_CLIENT_ID_API;
  const originalIssuer = process.env.KEYCLOAK_ISSUER;
  const originalJwksUrl = process.env.KEYCLOAK_JWKS_URL;
  const originalAllowedTenants = process.env.KEYCLOAK_ALLOWED_TENANTS;
  const originalKeycloakBaseUrl = process.env.KEYCLOAK_BASE_URL;
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;
  const originalTenantHostSuffix = process.env.TENANT_HOST_SUFFIX;
  const originalIngestApiBase = process.env.INGEST_API_BASE;
  const originalIngestEdgeProof = process.env.INGEST_EDGE_PROOF;

  afterEach(() => {
    process.env.KEYCLOAK_CLIENT_ID_API = originalApiClientId;
    process.env.KEYCLOAK_ISSUER = originalIssuer;
    process.env.KEYCLOAK_JWKS_URL = originalJwksUrl;
    process.env.KEYCLOAK_ALLOWED_TENANTS = originalAllowedTenants;
    process.env.KEYCLOAK_BASE_URL = originalKeycloakBaseUrl;
    process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    process.env.TENANT_HOST_SUFFIX = originalTenantHostSuffix;
    process.env.INGEST_API_BASE = originalIngestApiBase;
    process.env.INGEST_EDGE_PROOF = originalIngestEdgeProof;
    jest.resetModules();
    jest.clearAllMocks();
  });

  /**
   * The published tenant catalog, stubbed for every case in this file.
   *
   * STUBBED EVEN WHEN A CASE DOES NOT CARE, and that is not tidiness: `verifiableRealms()` now
   * reads the catalog, and the real reader builds an internal TCP client the moment this process
   * happens to carry an `INTERNAL_SERVICE_TOKEN`. A unit suite must not depend on an environment
   * variable being absent to stay offline.
   *
   * Imported in the SAME module-registry generation as the guard, before it, so the guard's
   * module-singleton import resolves to this spied instance. `afterEach`'s `jest.resetModules()`
   * discards both together.
   *
   * The default is `undefined` — the catalog-unavailable answer — so every pre-existing case in
   * this file measures exactly what it measured before the union landed.
   */
  async function stubCatalogRealms(realms?: string[]) {
    const { tenantState } = await import('./tenant-state');
    jest.spyOn(tenantState, 'catalogRealms').mockResolvedValue(realms);
    return tenantState;
  }

  async function createGuard(certificateStatus?: { assertServiceClientCertificateActive: jest.Mock }) {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    await stubCatalogRealms();
    const { OidcGuard } = await import('./oidc.guard');
    const revocations: any = {
      isRevoked: jest.fn().mockResolvedValue(false),
    };
    const audit: any = {
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    };
    const verifier: any = {
      verifyAssertion: jest.fn().mockResolvedValue({
        ok: true,
        payload: {},
        protectedHeaderAlg: 'RS256',
      }),
    };
    return new OidcGuard(revocations, audit, verifier, certificateStatus as never);
  }

  async function createGuardWithVerifierMock(
    payload: Record<string, unknown>,
    catalogRealms?: string[],
  ) {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    const tenantState = await stubCatalogRealms(catalogRealms);
    const { OidcGuard } = await import('./oidc.guard');
    const revocations: any = {
      isRevoked: jest.fn().mockResolvedValue(false),
    };
    const audit: any = {
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    };
    const verifier: any = {
      verifyAssertion: jest.fn().mockResolvedValue({
        ok: true,
        payload,
        protectedHeaderAlg: 'RS256',
      }),
    };
    const guard = new OidcGuard(revocations, audit, verifier);
    return { guard, verifier, revocations, audit, tenantState };
  }

  function createContext(req: Record<string, unknown>) {
    // Express always populates `req.path` (`parseurl(req).pathname`), so a fixture carrying only
    // `url` is a shape the wire never produces — and OidcGuard now refuses a request whose route
    // it cannot name. Derived here, once, so every case below reaches the guard the way a real
    // request does. Pass an explicit `path` to override.
    // In place, not a copy: the guard writes `req.user` and callers assert on it.
    if (typeof req.path !== 'string') {
      req.path = new URL(String(req.url ?? '/'), 'http://localhost').pathname;
    }
    return {
      switchToHttp: () => ({
        getRequest: () => req,
      }),
    };
  }

  function bearerTokenWithClaims(claims: Record<string, unknown>) {
    const encode = (value: Record<string, unknown>) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.signature`;
  }

  // THE OPERATOR REALM IS NOT A CUSTOMER, SO IT IS NOT IN KEYCLOAK_ALLOWED_TENANTS — that list is
  // the customer catalogue and four separate rollout rules treat it that way. Before this,
  // resolveOidcVerificationTarget selected the per-realm issuer/JWKS only for a realm on that list
  // and SILENTLY fell back to the primary realm's issuer for anything else, so an operator's
  // perfectly good token was verified against kgf-studio and 401'd on every /api/platform/* call.
  //
  // Asserted on the ISSUER AND JWKS ACTUALLY HANDED TO THE VERIFIER, not on a helper's return
  // value. The helper is private and a test that called it directly would keep passing if the
  // guard stopped consulting it.
  describe('operator realm issuer selection', () => {
    const OPERATOR_REALM = 'veyviz-operators';

    function configureRealms(operatorRealm?: string) {
      process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
      process.env.KEYCLOAK_ISSUER =
        'https://staging.veyviz.com/keycloak/realms/kgf-studio';
      process.env.KEYCLOAK_JWKS_URL =
        'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs';
      process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
      process.env.KEYCLOAK_ALLOWED_TENANTS = 'kgf-studio,sparemate';
      if (operatorRealm === undefined)
        delete process.env.PLATFORM_OPERATOR_REALM;
      else process.env.PLATFORM_OPERATOR_REALM = operatorRealm;
    }

    async function runGuardForRealm(
      realm: string,
      operatorRealm?: string,
      catalogRealms?: string[],
    ) {
      configureRealms(operatorRealm);
      const issuer = `https://staging.veyviz.com/keycloak/realms/${realm}`;
      const { guard, verifier, tenantState } =
        await createGuardWithVerifierMock(
          {
            iss: issuer,
            tenant_id: realm,
            sub: 'operator-1',
            aud: 'hub-api',
          },
          catalogRealms,
        );
      const error = await guard
        .canActivate(
          createContext({
            url: '/api/platform/tenants',
            headers: {
              authorization: `Bearer ${bearerTokenWithClaims({ iss: issuer })}`,
            },
          }) as any,
        )
        .then(() => undefined)
        .catch((thrown: unknown) => thrown);
      return {
        target: verifier.verifyAssertion.mock.calls[0][0],
        error,
        tenantState,
      };
    }

    async function verificationTargetFor(
      realm: string,
      operatorRealm?: string,
      catalogRealms?: string[],
    ) {
      return (await runGuardForRealm(realm, operatorRealm, catalogRealms))
        .target;
    }

    it('verifies an operator token against the OPERATOR realm, not the primary realm', async () => {
      const target = await verificationTargetFor(
        OPERATOR_REALM,
        OPERATOR_REALM,
      );
      expect(target.issuer).toBe(
        `https://staging.veyviz.com/keycloak/realms/${OPERATOR_REALM}`,
      );
      expect(target.jwksUrl).toBe(
        `http://keycloak:8080/keycloak/realms/${OPERATOR_REALM}/protocol/openid-connect/certs`,
      );
    });

    it('an unreadable catalog admits nobody new and disturbs nobody old', async () => {
      // WAS "still refuses a realm that is neither a customer nor the operator realm", and the
      // rename is the whole point: that sentence is no longer true unconditionally. A realm the
      // published catalog names IS now admitted to issuer selection (see the case below). What
      // stays true is what this one measures — `undefined` means "could not read", never "the
      // catalog says nobody", so it contributes NOTHING in either direction.
      //
      // ALL THREE DIRECTIONS IN ONE TEST, because the interesting failure is them coming apart:
      // an unreadable catalog that admits everything opens the door this lane must not open, and
      // one read as an authoritative empty list would strip the static realms and take every
      // existing customer's sign-in down with the control plane.
      const stranger = await verificationTargetFor(
        'some-other-realm',
        OPERATOR_REALM,
        undefined,
      );
      expect(stranger.issuer).toBe(
        'https://staging.veyviz.com/keycloak/realms/kgf-studio',
      );

      // The realm the case below proves IS admitted when the catalog can be read. New realms fail
      // closed during a control-plane outage rather than open.
      const wouldBeAdmitted = await verificationTargetFor(
        'newly-provisioned',
        OPERATOR_REALM,
        undefined,
      );
      expect(wouldBeAdmitted.issuer).toBe(
        'https://staging.veyviz.com/keycloak/realms/kgf-studio',
      );

      const staticRealm = await verificationTargetFor(
        'sparemate',
        OPERATOR_REALM,
        undefined,
      );
      expect(staticRealm.issuer).toBe(
        'https://staging.veyviz.com/keycloak/realms/sparemate',
      );
      expect(staticRealm.jwksUrl).toBe(
        'http://keycloak:8080/keycloak/realms/sparemate/protocol/openid-connect/certs',
      );
    });

    it('verifies a catalog-provisioned realm against ITS OWN issuer, not the primary realm', async () => {
      // THE DEFECT THIS LANE EXISTS FOR. `KEYCLOAK_ALLOWED_TENANTS` is rendered once per deploy, so
      // a customer provisioned afterwards was in no list the guard consulted: the token fell back
      // to kgf-studio's issuer and came back 401 `jwt_verification_failed` from JWKSNoMatchingKey.
      // The only cure was a redeploy. Asserted on the issuer and JWKS HANDED TO THE VERIFIER.
      const target = await verificationTargetFor(
        'newly-provisioned',
        OPERATOR_REALM,
        ['kgf-studio', 'newly-provisioned'],
      );
      expect(target.issuer).toBe(
        'https://staging.veyviz.com/keycloak/realms/newly-provisioned',
      );
      expect(target.jwksUrl).toBe(
        'http://keycloak:8080/keycloak/realms/newly-provisioned/protocol/openid-connect/certs',
      );
    });

    it('a SUSPENDED catalog realm still selects its own issuer, and is still refused 403', async () => {
      // THE LIFECYCLE-KEYS DECISION, PINNED. The union is against every realm the catalog names,
      // not against the ACTIVE-only sign-in roster, so a suspended customer's token verifies
      // against its own realm and is then refused by enforceTenantNotStopped with the stable code
      // the mobile client branches on. Against the ACTIVE-only roster the realm would vanish, the
      // issuer would fall back, and the customer would be told their credential is invalid — a
      // 401 that says the wrong thing and that re-authenticating cannot fix.
      //
      // BOTH HALVES IN ONE TEST ON PURPOSE: admitting the realm to issuer selection and NOT
      // bypassing suspension are the two things this decision claims, and asserting only the first
      // would leave "the union quietly opened a door" unmeasured.
      const suspended = 'suspended-customer';
      const { target, tenantState } = await runGuardForRealm(
        suspended,
        OPERATOR_REALM,
        ['kgf-studio', suspended],
      );
      expect(target.issuer).toBe(
        `https://staging.veyviz.com/keycloak/realms/${suspended}`,
      );

      jest.spyOn(tenantState, 'verdictFor').mockResolvedValue({
        decision: 'stop',
        lifecycleState: 'SUSPENDED',
        reason: 'SUSPENDED',
      });
      const { error } = await runGuardForRealm(suspended, OPERATOR_REALM, [
        'kgf-studio',
        suspended,
      ]);
      expect((error as { getStatus(): number }).getStatus()).toBe(403);
      expect((error as { getResponse(): unknown }).getResponse()).toMatchObject(
        {
          code: 'tenant_suspended',
        },
      );
    });

    it('never interpolates a non-URL-safe CATALOG realm into the JWKS url', async () => {
      // Same refusal the env list and the operator realm already get, for the same reason: this
      // value is interpolated into a JWKS URL. Dropped rather than thrown — one bad row in a
      // published document must not take every customer's sign-in down with it.
      const target = await verificationTargetFor(
        'bad realm/../evil',
        OPERATOR_REALM,
        ['kgf-studio', 'bad realm/../evil'],
      );
      expect(target.jwksUrl).toBe(
        'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
      );
      expect(target.jwksUrl).not.toContain('evil');
    });

    it('refuses the operator realm when the console is not configured', async () => {
      const target = await verificationTargetFor(OPERATOR_REALM, undefined);
      expect(target.issuer).toBe(
        'https://staging.veyviz.com/keycloak/realms/kgf-studio',
      );
    });

    it('does not admit four derived case variants of the operator realm', async () => {
      // platformOperatorRealm() trims and deliberately does NOT case-fold, because folding would
      // admit a whole family of realms on one configured value.
      //
      // The variants are DERIVED from the configured realm, not hardcoded. A single hardcoded
      // spelling is a test that only catches the one capitalisation its author happened to think
      // of: a mutation injecting `Veyviz-operators` walked past an assertion probing
      // `Veyviz-Operators` and this suite stayed green. Found by the mutation sweep, not by review.
      //
      // FOUR shapes, not "any" — named for what it measures rather than what it aspires to. A
      // fifth capitalisation nobody listed would still pass; closing that needs the comparison
      // itself to be asserted, not a longer list of probes.
      const variants = [
        OPERATOR_REALM.toUpperCase(),
        OPERATOR_REALM.charAt(0).toUpperCase() + OPERATOR_REALM.slice(1),
        OPERATOR_REALM.replace(
          /-([a-z])/gu,
          (_, c: string) => `-${c.toUpperCase()}`,
        ),
        [...OPERATOR_REALM]
          .map((c, i) => (i % 2 ? c.toUpperCase() : c))
          .join(''),
      ];
      for (const variant of variants) {
        expect(variant).not.toBe(OPERATOR_REALM);
        const target = await verificationTargetFor(variant, OPERATOR_REALM);
        expect(target.issuer).toBe(
          'https://staging.veyviz.com/keycloak/realms/kgf-studio',
        );
      }
    });

    it('never interpolates a non-URL-safe operator realm into the JWKS url', async () => {
      // parseAllowedTenants() throws on an unsafe entry because the value is interpolated into a
      // JWKS URL. The operator realm reaches the same interpolation and must get the same
      // treatment; without it a malformed env value becomes a fetch to an attacker-chosen path.
      //
      // Asserted on the URL the verifier was handed, NOT on `rejects.toThrow()`: this request is
      // refused anyway because the token is not real, so a throw assertion would pass whether or
      // not the realm was ever admitted — a test that cannot fail on the thing it names.
      const target = await verificationTargetFor(
        'bad realm/../evil',
        'bad realm/../evil',
      );
      expect(target.jwksUrl).toBe(
        'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
      );
      expect(target.jwksUrl).not.toContain('evil');
    });
  });

  it('only includes realm roles and API client roles', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    const guard = await createGuard();

    const roles = (guard as any).resolveRoles({
      realm_access: { roles: ['admin'] },
      resource_access: {
        'hub-api': { roles: ['api-operator'] },
        'other-client': { roles: ['foreign-admin'] },
      },
    });

    expect(roles).toEqual(['admin', 'api-operator']);
  });

  it('falls back to realm roles when no API client is configured', async () => {
    delete process.env.KEYCLOAK_CLIENT_ID_API;
    const guard = await createGuard();

    const roles = (guard as any).resolveRoles({
      realm_access: { roles: ['viewer'] },
      resource_access: {
        'other-client': { roles: ['foreign-admin'] },
      },
    });

    expect(roles).toEqual(['viewer']);
  });

  it('verifies bearer tokens against issuer, audience, and RS256', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/iam/roles',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'demo',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(verifier.verifyAssertion).toHaveBeenCalledWith({
      token: 'header.payload.signature',
      issuer: process.env.KEYCLOAK_ISSUER,
      audience: 'hub-api',
      jwksUrl: process.env.KEYCLOAK_JWKS_URL,
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    expect(request.user).toMatchObject({
      sub: 'user-1',
      tenantId: 'demo',
    });
  });

  it('verifies bearer tokens from allowlisted extra Keycloak realms', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';

    const tenantBIssuer =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod-b';
    const token = bearerTokenWithClaims({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
    });
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(verifier.verifyAssertion).toHaveBeenCalledWith({
      token,
      issuer: tenantBIssuer,
      audience: 'hub-api',
      jwksUrl:
        'http://keycloak:8080/keycloak/realms/veyviz-prod-b/protocol/openid-connect/certs',
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    expect(request.user).toMatchObject({
      sub: 'user-b',
      tenantId: 'veyviz-prod-b',
    });
  });

  it('rejects tokens when the tenant_id claim disagrees with the verified issuer realm', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';

    const tenantBIssuer =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod-b';
    const token = bearerTokenWithClaims({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
      tenant_id: 'veyviz-prod',
    });
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
      tenant_id: 'veyviz-prod',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('fails closed when the Keycloak tenant allowlist contains unsafe realm names', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,../master';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'veyviz-prod',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('allows only explicit internal bypass routes without bearer auth', async () => {
    const guard = await createGuard();

    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: '/api/internal/live-transcoder/ready-sources',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: '/api/internal/live-transcoder/read-ticket',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/internal/rtsp-auth/jwks.json',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/internal/rtsp-auth/unknown',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('leaves only the exact preview read-ticket route to its dedicated internal guard', async () => {
    const guard = await createGuard();
    await expect(guard.canActivate(createContext({
      method: 'POST', url: '/api/internal/live-preview/read-ticket', headers: {},
    }) as never)).resolves.toBe(true);
    for (const suffix of ['publish-ticket', 'read-ticket/extra', 'unknown']) {
      await expect(guard.canActivate(createContext({
        method: 'POST', url: `/api/internal/live-preview/${suffix}`, headers: {},
      }) as never)).rejects.toMatchObject({ name: 'UnauthorizedException' });
    }
  });

  /**
   * THE FENCE'S OWN DOOR, DERIVED FROM THE ROUTE NEST REGISTERS RATHER THAN RETYPED.
   *
   * `pages/api/auth/[...nextauth].ts` asks this route whether the published catalog admits a realm
   * BEFORE any session exists, so the route has to be on the internal bypass list or the question
   * can never be answered. Nothing pinned that: point the bypass entry at a path Nest does not
   * serve and every gateway suite stays green while every catalog-realm sign-in answers 503,
   * because the fence reads an unreachable endpoint as "could not check" and fails closed.
   *
   * Composed from `PATH_METADATA` on the controller and on the handler — the same metadata
   * `RouterExplorer` composes the served route from — and lowercased the way
   * `isInternalBypassPath` lowercases before comparing. A literal retyped here would agree with a
   * renamed route and disagree with the running one, which is the whole failure being closed.
   *
   * Asserted through `canActivate`, not against the path set, so it is the guard's real decision.
   */
  it('bypasses the realm-admission route the sign-in fence actually calls', async () => {
    const guard = await createGuard();
    const controllerPrefix =
      (Reflect.getMetadata(PATH_METADATA, InternalIamBootstrapController) as
        | string
        | undefined) ?? '';
    const handlerPath =
      (Reflect.getMetadata(
        PATH_METADATA,
        InternalIamBootstrapController.prototype.admitTenantRealm,
      ) as string | undefined) ?? '';

    // Read out loud: a derivation that silently produced nothing would fail below as a missing
    // bypass, which is a different fact from the one this test exists to report.
    expect(controllerPrefix).toBeTruthy();
    expect(handlerPath).toBeTruthy();

    const route = `/${[controllerPrefix, handlerPath]
      .join('/')
      .split('/')
      .filter(Boolean)
      .join('/')}`.toLowerCase();

    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: route,
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);
  });

  it('bypasses OIDC only for the internal Reports-to-Forensics bridge route', async () => {
    const guard = await createGuard();
    const controllerPrefix =
      (Reflect.getMetadata(
        PATH_METADATA,
        ForensicsReportSummaryInternalController,
      ) as string | undefined) ?? '';
    const handlerPath =
      (Reflect.getMetadata(
        PATH_METADATA,
        ForensicsReportSummaryInternalController.prototype.siteSummary,
      ) as string | undefined) ?? '';
    const route = `/${[controllerPrefix, handlerPath]
      .join('/')
      .split('/')
      .filter(Boolean)
      .join('/')}`.toLowerCase();

    expect(route).toBe('/api/internal/reports/forensics/site-summary');
    await expect(
      guard.canActivate(
        createContext({ method: 'POST', url: route, headers: {} }) as never,
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: `${route}/extra`,
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('keeps public bypass routes exact and exposes only the read-only legal document endpoint', async () => {
    const guard = await createGuard();

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/health',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/legal/public/current?locale=en',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/healthz/extra',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/legal/current',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  // The post-deploy smoke calls the gateway's health routes with no credentials at all.
  // `isPublicPath` is exact Set membership, so a health route added to the controller without a
  // matching PUBLIC_PATHS entry answers 401 and turns the smoke into a guaranteed deploy failure -
  // which is what `/api/healthz/deep` did. Enumerated from the controller rather than restated as a
  // literal list, so the NEXT health route added is covered by this test the day it lands.
  it('leaves every HealthController route reachable without credentials', async () => {
    const guard = await createGuard();
    const paths = Object.getOwnPropertyNames(HealthController.prototype)
      .filter((key) => key !== 'constructor')
      .map((key) =>
        Reflect.getMetadata(
          'path',
          (HealthController.prototype as unknown as Record<string, unknown>)[
            key
          ] as object,
        ),
      )
      .filter((path): path is string => typeof path === 'string');

    expect(paths).toContain('api/healthz/deep');

    for (const path of paths) {
      await expect(
        guard.canActivate(
          createContext({
            method: 'GET',
            url: `/${path}`,
            headers: {},
          }) as never,
        ),
      ).resolves.toBe(true);
    }
  });

  it('derives tenant context from the issuer realm when tenant_id is absent', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'service-account-1',
      email: 'Service.Account@example.com',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'service-account-1',
      principalType: 'client',
      tenantId: 'demo',
      principalIds: ['service-account-1', 'service.account@example.com'],
    });
  });

  it('classifies client-credentials service accounts as client principals', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'service-account-sub',
      preferred_username: 'service-account-ai-service',
      azp: 'ai-service',
      tenant_id: 'demo',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      principalType: 'client',
      principalIds: ['service-account-sub', 'ai-service'],
    });
  });

  it('classifies client-credentials tokens without service-account prefixes as client principals', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/stream-access',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: '6caf6e86-2b78-4683-a51c-409385465360',
      azp: 'ai-live-reader',
      client_id: 'ai-live-reader',
      tenant_id: 'demo',
      scope: 'openid profile hub-api-audience email roles',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      principalType: 'client',
      principalIds: ['6caf6e86-2b78-4683-a51c-409385465360', 'ai-live-reader'],
    });
  });

  it('rejects tokens when TENANT_HOST_SUFFIX is set and the tenant subdomain mismatches', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/acme';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/acme/protocol/openid-connect/certs';
    process.env.TENANT_HOST_SUFFIX = 'hub.veyviz.com';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        host: 'globex.hub.veyviz.com',
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'acme',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('accepts service-client ingest requests when mTLS identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const certificateStatus = { assertServiceClientCertificateActive: jest.fn().mockResolvedValue(['alerts.ingest.write']) };
    const guard = await createGuard(certificateStatus);
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(certificateStatus.assertServiceClientCertificateActive).toHaveBeenCalledWith('tenant-a', 'ai-service', 'aabbcc', true);
    expect(request.user).toMatchObject({
      sub: 'ai-service',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-service'],
    });
  });

  it('accepts service-client alert media upload-url requests when mTLS identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const certificateStatus = { assertServiceClientCertificateActive: jest.fn().mockResolvedValue(['alerts.ingest.write']) };
    const guard = await createGuard(certificateStatus);
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts/upload-url',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(certificateStatus.assertServiceClientCertificateActive).toHaveBeenCalledWith('tenant-a', 'ai-service', 'aabbcc', true);
    expect(request.user).toMatchObject({
      sub: 'ai-service',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-service'],
    });
  });

  it('rejects service-client ingest requests from the configured ingest host when the edge proof is absent', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('does not trust spoofed service-client mTLS headers on the browser host without the ingress marker', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hub.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('does not trust a spoofed service-client ingress marker on the browser host', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hub.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('accepts topology sync mTLS requests when service-client identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const check = jest.fn().mockResolvedValue(['topology.sync.read']);
    const guard = await createGuard({ assertServiceClientCertificateActive: check });
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/topology/snapshot',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=sync-reader,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(check).toHaveBeenCalledWith('tenant-a', 'sync-reader', 'AA:BB:CC', 'legacy-topology');
    expect(request.user).toMatchObject({
      sub: 'sync-reader',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['sync-reader'],
    });
  });

  it('accepts live RTSP ticket mTLS requests as service-client principals for IAM-scoped authorization', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'kgf-ai-vendor',
      principalType: 'client',
      tenantId: 'kgf-studio',
      principalIds: ['kgf-ai-vendor'],
    });
  });

  it('rejects spoofed live RTSP service-client mTLS headers on the browser host', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hub.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('rejects live RTSP service-client mTLS requests from ingest without the edge proof', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('accepts calibration readiness mTLS reports when service-client identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/topology/calibration-readiness',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-calibration-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'ai-calibration-worker',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-calibration-worker'],
    });
  });

  it('attaches Device Identity runtime capabilities to an authenticated service client', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus: any = {
      assertServiceClientCertificateActive: jest
        .fn()
        .mockResolvedValue(['topology.calibration_readiness.write']),
    };
    const guard = new OidcGuard(
      { isRevoked: jest.fn() } as any,
      { recordAuditEvent: jest.fn() } as any,
      { verifyAssertion: jest.fn() } as any,
      certificateStatus,
    );
    const request: Record<string, any> = {
      method: 'POST',
      url: '/api/topology/calibration-readiness',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-calibration-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(request.user.permissions).toEqual([
      'topology.calibration_readiness.write',
    ]);
  });

  it.each([
    'claim',
    'job-a/accept',
    'job-a/renew',
    'job-a/result',
    'job-a/reject',
  ])('checks the current AI worker certificate at %s', async (suffix) => {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INGEST_API_BASE =
      'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    await stubCatalogRealms();
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus = {
      assertServiceClientCertificateActive: jest
        .fn()
        .mockResolvedValue(['ai.jobs.execute']),
    };
    const guard = new OidcGuard(
      { isRevoked: jest.fn() } as never,
      { recordAuditEvent: jest.fn() } as never,
      { verifyAssertion: jest.fn() } as never,
      certificateStatus as never,
    );
    const request: Record<string, any> = {
      method: 'POST',
      url: `/api/ai-jobs/${suffix}`,
      headers: {
        host: 'ingest-staging.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-worker,O=Veyviz',
      },
    };
    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(request.user).toMatchObject({
      sub: 'ai-worker',
      tenantId: 'tenant-a',
      principalType: 'client',
      authnMethod: 'service-client-mtls',
      permissions: ['ai.jobs.execute'],
    });
    certificateStatus.assertServiceClientCertificateActive.mockRejectedValue(
      new Error('revoked'),
    );
    delete request.user;
    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toBeDefined();
    expect(request.user).toBeUndefined();
  });

  it.each(['active', 'revoked', 'unavailable'])('checks the current machine certificate before crossing intake: %s', async (state) => {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INGEST_API_BASE = 'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    await stubCatalogRealms();
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus = { assertServiceClientCertificateActive: jest.fn() };
    if (state === 'revoked') certificateStatus.assertServiceClientCertificateActive.mockRejectedValue(new Error('revoked'));
    else certificateStatus.assertServiceClientCertificateActive.mockResolvedValue(['topology.ai_rule_measurements.ingest']);
    const guard = new OidcGuard({ isRevoked: jest.fn() } as never,
      { recordAuditEvent: jest.fn() } as never, { verifyAssertion: jest.fn() } as never,
      (state === 'unavailable' ? undefined : certificateStatus) as never);
    const request: Record<string, any> = { method: 'POST', url: '/api/topology/crossing-observations/v1',
      headers: { host: 'ingest-staging.veyviz.com', 'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS', 'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a', 'x-client-cert-subject': 'CN=ai-worker,O=Veyviz' } };
    const result = guard.canActivate(createContext(request) as never);
    if (state !== 'active') {
      await expect(result).rejects.toBeDefined();
      expect(request.user).toBeUndefined();
    } else {
      await expect(result).resolves.toBe(true);
      expect(request.user).toMatchObject({ sub: 'ai-worker', tenantId: 'tenant-a', principalType: 'client',
        authnMethod: 'service-client-mtls', permissions: ['topology.ai_rule_measurements.ingest'] });
    }
    if (state === 'unavailable') expect(certificateStatus.assertServiceClientCertificateActive).not.toHaveBeenCalled();
    else expect(certificateStatus.assertServiceClientCertificateActive).toHaveBeenCalledWith(
      'tenant-a', 'ai-worker', 'aabbcc', false);
  });

  it.each(['/api/media/alerts', '/api/media/alerts/upload-url', '/api/media/recordings', '/api/media/recordings/upload-url']
    .flatMap(path => ['active', 'revoked', 'unavailable'].map(state => [path, state])))('requires fresh certificate authority for media capture %s: %s', async (path, state) => {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INGEST_API_BASE = 'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    await stubCatalogRealms();
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus = { assertServiceClientCertificateActive: jest.fn() };
    if (state === 'revoked') certificateStatus.assertServiceClientCertificateActive.mockRejectedValue(new Error('revoked'));
    else certificateStatus.assertServiceClientCertificateActive.mockResolvedValue(['recordings.ingest.write']);
    const guard = new OidcGuard({ isRevoked: jest.fn() } as never, { recordAuditEvent: jest.fn() } as never,
      { verifyAssertion: jest.fn() } as never, (state === 'unavailable' ? undefined : certificateStatus) as never);
    const request: Record<string, any> = { method: 'POST', url: path, headers: {
      host: 'ingest-staging.veyviz.com', 'x-veyviz-ingest-edge-proof': 'edge-proof-test',
      'x-client-cert-verified': 'SUCCESS', 'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-tenant': 'tenant-a', 'x-client-cert-subject': 'CN=ai-worker,O=Veyviz',
    } };
    if (state === 'active') {
      await expect(guard.canActivate(createContext(request) as never)).resolves.toBe(true);
      expect(request.user).toMatchObject({ sub: 'ai-worker', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls' });
    } else {
      await expect(guard.canActivate(createContext(request) as never)).rejects.toBeDefined();
      expect(request.user).toBeUndefined();
    }
    if (state === 'unavailable') expect(certificateStatus.assertServiceClientCertificateActive).not.toHaveBeenCalled();
    else expect(certificateStatus.assertServiceClientCertificateActive).toHaveBeenCalledWith('tenant-a', 'ai-worker', 'aabbcc', true);
  });

  it('accepts AI synchronization reports through the trusted service-client mTLS ingress', async () => {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    process.env.INGEST_API_BASE =
      'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    await stubCatalogRealms();
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus = {
      assertServiceClientCertificateActive: jest
        .fn()
        .mockResolvedValue(['ai.jobs.execute']),
    };
    const guard = new OidcGuard(
      { isRevoked: jest.fn() } as never,
      { recordAuditEvent: jest.fn() } as never,
      { verifyAssertion: jest.fn() } as never,
      certificateStatus as never,
    );
    const request: Record<string, any> = {
      method: 'POST',
      url: '/api/topology/ai-sync/applied',
      headers: {
        host: 'ingest-staging.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(request.user).toMatchObject({
      sub: 'ai-worker',
      tenantId: 'tenant-a',
      principalType: 'client',
      authnMethod: 'service-client-mtls',
      permissions: ['ai.jobs.execute'],
    });
    expect(
      certificateStatus.assertServiceClientCertificateActive,
    ).toHaveBeenCalled();
  });

  it('rejects AI synchronization reports without verified service-client mTLS', async () => {
    process.env.INGEST_API_BASE =
      'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request = {
      method: 'POST',
      url: '/api/topology/ai-sync/applied',
      headers: {
        host: 'ingest-staging.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('rejects spoofed AI work certificate headers at the browser host', async () => {
    process.env.INGEST_API_BASE =
      'https://ingest-staging.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request = {
      method: 'POST',
      url: '/api/ai-jobs/claim',
      headers: {
        host: 'staging.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-worker,O=Veyviz',
      },
    };
    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toBeDefined();
  });

  it('rejects service-client ingest requests without verified mTLS headers', async () => {
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts',
      headers: {
        'x-machine-ingress-kind': 'service-client',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });
  it('reports incomplete device mTLS identity instead of falling back to bearer auth', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toThrow('verified device mTLS certificate is required');
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('rejects device mTLS headers from the ingest host when the edge proof is absent', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-uri-sans': 'urn:veyviz:device:tenant-a:rpi-studio',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('does not trust spoofed device mTLS headers on the browser host', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hub.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });
  it('bypasses only the exact POST evidence disposal bridge, whose handler retains internal-token and fresh purge authorization', async () => {
    const guard = await createGuard();
    const url = '/api/internal/forensics/evidence-disposal';
    await expect(guard.canActivate(createContext({ method: 'POST', url, headers: {} }) as never)).resolves.toBe(true);
    for (const request of [{ method: 'GET', url }, { method: 'HEAD', url }, { method: 'DELETE', url }, { method: 'POST', url: url + '/extra' }])
      await expect(guard.canActivate(createContext({ ...request, headers: {} }) as never)).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('bypasses only the exact POST generation authority path, whose handler retains internal-token authorization', async () => {
    const guard = await createGuard();
    const url='/api/internal/reports/generation-authority';
    await expect(guard.canActivate(createContext({method:'POST',url,headers:{}}) as never)).resolves.toBe(true);
    for(const request of [{method:'GET',url},{method:'POST',url:url+'/extra'}])
      await expect(guard.canActivate(createContext({...request,headers:{}}) as never)).rejects.toMatchObject({name:'UnauthorizedException'});
  });

});

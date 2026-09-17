const mockConsumeWebRateLimit = jest.fn();
const mockDiscoverTenantFromKeycloakUsers = jest.fn();

jest.mock('@/lib/server/rate-limit', () => ({
  authRateLimitConfig: jest.fn().mockReturnValue({ enabled: true, limit: 20, windowMs: 60_000 }),
  consumeWebRateLimit: (...args: unknown[]) => mockConsumeWebRateLimit(...args),
  nextRequestRateLimitIdentifiers: jest.fn().mockReturnValue(['ip:203.0.113.10']),
}));

jest.mock('@/lib/auth/keycloak-tenant-discovery', () => ({
  discoverTenantFromKeycloakUsers: (...args: unknown[]) =>
    mockDiscoverTenantFromKeycloakUsers(...args),
}));

import { NextRequest } from 'next/server';
import { POST } from './route';

describe('tenant discovery route', () => {
  beforeEach(() => {
    mockConsumeWebRateLimit.mockReset();
    mockDiscoverTenantFromKeycloakUsers.mockReset();
    mockDiscoverTenantFromKeycloakUsers.mockResolvedValue(null);
    mockConsumeWebRateLimit.mockResolvedValue({
      allowed: true,
      limit: 20,
      remaining: 19,
      resetMs: 60_000,
      failOpen: false,
    });
    delete process.env.PLATFORM_OPERATOR_REALM;
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';
    process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
      tenants: [
        {
          realm: 'veyviz-prod',
          displayName: 'Veyviz Production',
          emails: ['admin@veyviz.com'],
          emailDomains: [],
        },
        {
          realm: 'veyviz-prod-b',
          displayName: 'Veyviz Production B',
          emails: ['admin-b@veyviz.com'],
          emailDomains: [],
        },
      ],
    });
  });

  it('discovers a single tenant for an allowed exact email match', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: ' Admin@VEYVIZ.com ' }),
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod',
        displayName: 'Veyviz Production',
      },
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mockDiscoverTenantFromKeycloakUsers).not.toHaveBeenCalled();
    expect(mockConsumeWebRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'auth',
        identifiers: ['ip:203.0.113.10', 'email:admin@veyviz.com'],
      }),
    );
  });

  it('returns no workspace for unknown email without falling back to the default tenant', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'unknown@veyviz.com' }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'none' });
    expect(mockDiscoverTenantFromKeycloakUsers).toHaveBeenCalledWith(
      'unknown@veyviz.com',
      [
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      ],
      { includeCatalogTenants: true },
    );
  });

  it('falls back to internal Keycloak user discovery when static discovery misses', async () => {
    mockDiscoverTenantFromKeycloakUsers.mockResolvedValueOnce({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });

    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'karthikababu3050@gmail.com' }),
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });
    expect(mockDiscoverTenantFromKeycloakUsers).toHaveBeenCalledWith(
      'karthikababu3050@gmail.com',
      [
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      ],
      { includeCatalogTenants: true },
    );
  });

  it('rejects malformed email before discovery', async () => {
    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'not-an-email' }),
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_email' });
  });

  it('returns 429 when auth discovery is rate limited', async () => {
    mockConsumeWebRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 7,
      limit: 20,
      remaining: 0,
      resetMs: 7_000,
      failOpen: false,
    });

    const response = await POST(
      new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
        method: 'POST',
        body: JSON.stringify({ email: 'admin@veyviz.com' }),
      }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('7');
    await expect(response.json()).resolves.toEqual({ error: 'Too Many Requests' });
  });

  // REGRESSION GUARD. `degraded` is carried for the operator classification above, and the
  // normalizer that carries it is SHARED with the customer path — which returns its answer
  // verbatim to an unauthenticated caller. The customer path must behave exactly as it did before
  // that flag existed: same status code, same body, no upstream diagnostics in it.
  describe('a degraded answer on the customer path', () => {
    it('still answers 200 with an unchanged none body', async () => {
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue({ status: 'none', degraded: true });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'stranger@example.com' }),
        }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ status: 'none' });
    });

    it('still answers 200 with an unchanged single body', async () => {
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue({
        status: 'single',
        tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
        degraded: true,
      });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'karthikababu3050@gmail.com' }),
        }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      });
    });
  });

  /**
   * THE DEFECT THIS LANE EXISTS FOR, driven through the real route.
   *
   * Measured on staging at helm revision 20: tenant `test` was ACTIVE, its administrator's
   * invitation accepted, `iam_principal_bindings` held their row — and
   * `POST /api/auth/discovery {"email":"oarlanzeraz@gmail.com"}` answered `{"status":"none"}` while
   * `/en/login?tenant=test` signed them in. `KEYCLOAK_ALLOWED_TENANTS` and
   * `TENANT_DISCOVERY_CONFIG_JSON` are hand-written lists of four realms; every realm provisioning
   * has created since is in neither, so it was never searched.
   */
  describe('a realm that exists only in the published catalog', () => {
    /** What the gateway does with the flag: the realms it was sent, plus the published ones. */
    function gatewayWithCatalog(published: Record<string, string[]>) {
      mockDiscoverTenantFromKeycloakUsers.mockImplementation(
        async (
          email: string,
          tenants: { realm: string; displayName: string }[],
          options?: { includeCatalogTenants?: boolean },
        ) => {
          const searched = options?.includeCatalogTenants
            ? [
                ...tenants,
                ...Object.keys(published).map((realm) => ({ realm, displayName: realm })),
              ]
            : tenants;
          const hits = searched.filter((tenant) => (published[tenant.realm] ?? []).includes(email));
          if (hits.length === 0) return { status: 'none' };
          if (hits.length === 1) return { status: 'single', tenant: hits[0] };
          return { status: 'multiple', tenants: hits };
        },
      );
    }

    it('resolves a provisioned customer administrator by email', async () => {
      gatewayWithCatalog({ test: ['oarlanzeraz@gmail.com'] });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'oarlanzeraz@gmail.com' }),
        }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'test', displayName: 'test' },
      });
    });

    it('asks for the catalog on the customer lookup', async () => {
      gatewayWithCatalog({});

      await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'stranger@example.com' }),
        }),
      );

      expect(mockDiscoverTenantFromKeycloakUsers).toHaveBeenCalledWith(
        'stranger@example.com',
        [
          { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
          { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
        ],
        { includeCatalogTenants: true },
      );
    });

    it('never asks for the catalog on the operator lookup', async () => {
      process.env.PLATFORM_OPERATOR_REALM = 'veyviz-operators';
      gatewayWithCatalog({ test: ['oarlanzeraz@gmail.com'] });

      await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'cloud.admin@veyviz.com' }),
        }),
      );

      // The operator branch reads its answer only if it names exactly the configured realm. Merging
      // the customer catalogue into that one-element call makes it answer `multiple`, and the
      // console sign-in that was fixed on 2026-08-17 breaks again on any cell with customers.
      const operatorCall = mockDiscoverTenantFromKeycloakUsers.mock.calls[0];
      expect(operatorCall[1]).toEqual([
        { realm: 'veyviz-operators', displayName: 'veyviz-operators' },
      ]);
      expect(operatorCall[2]?.includeCatalogTenants).toBeUndefined();
    });

    // COULD NOT CHECK IS NOT NO. Without this the customer administrator is told their workspace
    // does not exist because our control plane was unreadable — an answer they cannot argue with,
    // cannot retry past, and which no monitoring sees.
    it('refuses rather than reporting no workspace when the catalog is unavailable', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue({
        status: 'none',
        catalogUnavailable: true,
      });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'oarlanzeraz@gmail.com' }),
        }),
      );

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: 'discovery_unavailable' });
      expect(response.headers.get('cache-control')).toBe('no-store');
      warn.mockRestore();
    });

    // A POSITIVE answer still stands. The catalog could only have ADDED realms to the search, so a
    // realm that already matched is still the caller's own workspace — and 503ing everyone whose
    // static lookup succeeded would turn a partial control-plane fault into a total sign-in outage.
    it('serves a match found despite the catalog being unavailable', async () => {
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue({
        status: 'single',
        tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
        catalogUnavailable: true,
      });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'karthikababu3050@gmail.com' }),
        }),
      );

      expect(response.status).toBe(200);
      // And the flag itself never reaches an unauthenticated caller.
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      });
    });

    it('keeps the static config answering first, without a lookup at all', async () => {
      gatewayWithCatalog({ test: ['admin@veyviz.com'] });

      const response = await POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email: 'admin@veyviz.com' }),
        }),
      );

      // The four hand-written realms are not replaced by the catalog, they are extended by it.
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      });
      expect(mockDiscoverTenantFromKeycloakUsers).not.toHaveBeenCalled();
    });

    /**
     * THE ENUMERATION PROPERTY, stated as a test rather than as a claim.
     *
     * An address that exists and one that does not differ only by `status`, which is the same
     * distinction the contract has always drawn. Widening the SEARCH to every published realm must
     * not widen the ANSWER: nothing names a realm the address did not match, so no unauthenticated
     * caller can read the customer roster out of this endpoint.
     */
    it('names no realm the address did not match, however many were searched', async () => {
      gatewayWithCatalog({
        test: ['oarlanzeraz@gmail.com'],
        manga: ['someone.else@example.com'],
        acme: ['third.party@example.com'],
      });

      const hit = await (
        await POST(
          new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
            method: 'POST',
            body: JSON.stringify({ email: 'oarlanzeraz@gmail.com' }),
          }),
        )
      ).json();
      const miss = await (
        await POST(
          new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
            method: 'POST',
            body: JSON.stringify({ email: 'nobody@example.com' }),
          }),
        )
      ).json();

      expect(JSON.stringify(hit)).not.toMatch(/manga|acme/);
      expect(miss).toEqual({ status: 'none' });
      expect(Object.keys(miss)).toEqual(['status']);
    });
  });

  describe('operator realm', () => {
    const OPERATOR_REALM = 'veyviz-operators';
    const OPERATOR_EMAIL = 'cloud.admin@veyviz.com';

    function post(email: string) {
      return POST(
        new NextRequest('https://hub.veyviz.com/api/auth/discovery', {
          method: 'POST',
          body: JSON.stringify({ email }),
        }),
      );
    }

    /**
     * A stand-in Keycloak directory: realm -> the addresses enrolled in it. It answers only about
     * the realms it is asked about, so a merged answer shows up as a merged answer.
     */
    function directory(entries: Record<string, string[]>) {
      mockDiscoverTenantFromKeycloakUsers.mockImplementation(
        async (email: string, tenants: { realm: string; displayName: string }[]) => {
          const hits = tenants.filter((tenant) => (entries[tenant.realm] ?? []).includes(email));
          if (hits.length === 0) return { status: 'none' };
          if (hits.length === 1) return { status: 'single', tenant: hits[0] };
          return { status: 'multiple', tenants: hits };
        },
      );
    }

    /** The operator is enrolled in the operator realm, and nobody else is anywhere. */
    const operatorOnly = { [OPERATOR_REALM]: [OPERATOR_EMAIL] };

    /** Every candidate list the route handed the lookup, in call order. */
    function askedRealms(): string[][] {
      return mockDiscoverTenantFromKeycloakUsers.mock.calls.map((call) =>
        (call[1] as { realm: string }[]).map((tenant) => tenant.realm),
      );
    }

    it('resolves an operator email to the operator realm, asking that realm and only that realm', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory(operatorOnly);

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: OPERATOR_REALM, displayName: OPERATOR_REALM },
      });
      // EXACTLY one lookup, of exactly one realm. `toContainEqual` permitted an implementation
      // that matched the operator and then fanned out to the customer catalogue anyway — a
      // directory search per login attempt that no answer is read from.
      expect(askedRealms()).toEqual([[OPERATOR_REALM]]);
    });

    it('changes nothing at all when PLATFORM_OPERATOR_REALM is unset', async () => {
      directory(operatorOnly);

      const response = await post(OPERATOR_EMAIL);

      await expect(response.json()).resolves.toEqual({ status: 'none' });
      expect(askedRealms()).toEqual([['veyviz-prod', 'veyviz-prod-b']]);
    });

    it('changes nothing at all when PLATFORM_OPERATOR_REALM is blank', async () => {
      process.env.PLATFORM_OPERATOR_REALM = '   ';
      directory(operatorOnly);

      const response = await post(OPERATOR_EMAIL);

      await expect(response.json()).resolves.toEqual({ status: 'none' });
      expect(askedRealms()).toEqual([['veyviz-prod', 'veyviz-prod-b']]);
    });

    it('drops a PLATFORM_OPERATOR_REALM that is not a safe realm name', async () => {
      process.env.PLATFORM_OPERATOR_REALM = 'veyviz operators/../master';
      directory(operatorOnly);

      const response = await post(OPERATOR_EMAIL);

      await expect(response.json()).resolves.toEqual({ status: 'none' });
      expect(askedRealms()).toEqual([['veyviz-prod', 'veyviz-prod-b']]);
    });

    it('leaves a customer email the static config resolves untouched', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory(operatorOnly);

      const response = await post('admin@veyviz.com');

      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      });
    });

    it('leaves a customer email only the Keycloak lookup resolves untouched', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory({ ...operatorOnly, 'veyviz-prod-b': ['karthikababu3050@gmail.com'] });

      const response = await post('karthikababu3050@gmail.com');

      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      });
      expect(askedRealms()).toContainEqual(['veyviz-prod', 'veyviz-prod-b']);
    });

    it('never mixes the operator realm into the customer candidate list', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory(operatorOnly);

      await post('stranger@example.com');

      // Exactly two lookups, in this order: the operator realm alone, then the customer
      // catalogue untouched. Nothing may append the operator realm to the second list — one
      // answer carrying both realms is a `multiple` picker naming the console on a public page.
      expect(askedRealms()).toEqual([[OPERATOR_REALM], ['veyviz-prod', 'veyviz-prod-b']]);
    });

    it('still refuses an unknown email', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory(operatorOnly);

      const response = await post('stranger@example.com');

      await expect(response.json()).resolves.toEqual({ status: 'none' });
    });

    it('sends the operator to the operator realm even when the address also exists in a customer realm', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      directory({
        [OPERATOR_REALM]: [OPERATOR_EMAIL],
        'veyviz-prod': [OPERATOR_EMAIL],
        'veyviz-prod-b': [OPERATOR_EMAIL],
      });

      const response = await post(OPERATOR_EMAIL);

      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: OPERATOR_REALM, displayName: OPERATOR_REALM },
      });
    });

    it('rebuilds the answer from the configured realm rather than echoing the upstream displayName', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      // Right realm, hostile label. An implementation that echoed `result.tenant` wholesale would
      // print an attacker-chosen workspace name on a public login screen.
      mockDiscoverTenantFromKeycloakUsers.mockImplementation(
        async (_email: string, tenants: { realm: string }[]) =>
          tenants[0]?.realm === OPERATOR_REALM
            ? {
                status: 'single',
                tenant: { realm: OPERATOR_REALM, displayName: 'Customer Workspace' },
              }
            : { status: 'none' },
      );

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        status: 'single',
        tenant: { realm: OPERATOR_REALM, displayName: OPERATOR_REALM },
      });
    });

    // STRENGTHENED, not weakened: round 1 asserted this answer is never echoed and then let the
    // request fall through to customer discovery. An upstream that names a realm nobody asked
    // about has not answered the question, so the fall-through is now refused too.
    it('refuses a lookup answer that names any realm other than the configured operator realm', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockDiscoverTenantFromKeycloakUsers.mockImplementation(
        async (_email: string, tenants: { realm: string }[]) =>
          tenants[0]?.realm === OPERATOR_REALM
            ? {
                status: 'single',
                tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
              }
            : { status: 'none' },
      );

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: 'discovery_unavailable' });
      expect(askedRealms()).toEqual([[OPERATOR_REALM]]);
      warn.mockRestore();
    });

    it('refuses instead of continuing to customer discovery when the operator lookup cannot answer', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue(null);

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: 'discovery_unavailable' });
      expect(response.headers.get('cache-control')).toBe('no-store');
      // The customer catalogue is never asked. An unreadable answer is UNRESOLVED, never a
      // negative, so nothing downstream may act on it.
      expect(askedRealms()).toEqual([[OPERATOR_REALM]]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('[auth-discovery]'));
      warn.mockRestore();
    });

    // The other half of the same HIGH. `services/iam` answers `{status:'none', degraded:true}` when
    // Keycloak refused to answer for a realm, and until the normalizer carried that flag it arrived
    // here as a plain `none` — an outage wearing the exact shape of "this address is not an
    // operator". Every assertion above still saw a healthy `none`, so nothing caught it.
    it('refuses a degraded none rather than reading it as "not an operator"', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      mockDiscoverTenantFromKeycloakUsers.mockResolvedValue({ status: 'none', degraded: true });

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: 'discovery_unavailable' });
      expect(askedRealms()).toEqual([[OPERATOR_REALM]]);
      warn.mockRestore();
    });

    it('does not route a staff address to a customer realm while the operator lookup is down', async () => {
      process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      // The address exists in BOTH. This is the whole defect: with the operator lookup unable to
      // answer, customer discovery matches happily and the operator types their password into a
      // customer realm.
      mockDiscoverTenantFromKeycloakUsers.mockImplementation(
        async (_email: string, tenants: { realm: string; displayName: string }[]) =>
          tenants.some((tenant) => tenant.realm === OPERATOR_REALM)
            ? null
            : { status: 'single', tenant: tenants[0] },
      );

      const response = await post(OPERATOR_EMAIL);

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: 'discovery_unavailable' });
      expect(askedRealms()).toEqual([[OPERATOR_REALM]]);
      warn.mockRestore();
    });
  });
});

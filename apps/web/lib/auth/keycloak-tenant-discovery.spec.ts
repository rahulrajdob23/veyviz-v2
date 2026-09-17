const mockReadInternalServiceToken = jest.fn();

jest.mock('@/lib/auth/secret-env', () => ({
  readInternalServiceToken: () => mockReadInternalServiceToken(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: () => 'http://api-gateway-core:3001',
}));

import { discoverTenantFromKeycloakUsers } from './keycloak-tenant-discovery';

const CANDIDATES = [{ realm: 'veyviz-prod', displayName: 'Veyviz Production' }];

function upstreamAnswers(body: unknown, ok = true) {
  global.fetch = jest.fn().mockResolvedValue({
    ok,
    json: async () => body,
  }) as unknown as typeof fetch;
}

describe('keycloak tenant discovery normalizer', () => {
  beforeEach(() => {
    mockReadInternalServiceToken.mockReset();
    mockReadInternalServiceToken.mockReturnValue('internal-token');
    delete process.env.TENANT_DISCOVERY_KEYCLOAK_LOOKUP_ENABLED;
  });

  describe('degraded answers', () => {
    // `services/iam` answers `{status:'none', degraded:true}` when Keycloak refused to answer for a
    // realm — a realm it could not read is UNKNOWN, not a non-match. Dropping the flag here made
    // that arrive at the route as a plain `none`, indistinguishable from "this address is not an
    // operator", so the route classified an outage as a negative and sent a staff address on to
    // customer discovery.
    it('carries degraded through a none answer', async () => {
      upstreamAnswers({
        status: 'none',
        degraded: true,
        reason: 'keycloak_user_lookup_unanswered',
      });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'none',
        degraded: true,
      });
    });

    it('carries degraded through a single answer', async () => {
      upstreamAnswers({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        degraded: true,
      });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        degraded: true,
      });
    });

    // The other half of the same guard: a healthy answer must not grow a field. The customer path
    // returns this object straight to an unauthenticated caller, so an always-present `degraded`
    // would change what every customer sign-in sees.
    it('adds nothing to an answer upstream did not mark degraded', async () => {
      upstreamAnswers({ status: 'none' });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'none',
      });
    });

    it('does not treat a non-boolean degraded field as an outage', async () => {
      upstreamAnswers({ status: 'none', degraded: 'yes' });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'none',
      });
    });
  });

  // `/api/auth/discovery` is a PUBLIC, unauthenticated endpoint that returns this object verbatim.
  // `isTenantMatch` only checks that `realm` and `displayName` are strings, so every extra field
  // upstream attached rode through — including the `role` that
  // `services/iam/src/clients/keycloak-admin.service.ts:302` attaches. Naming a valid customer
  // address therefore told an anonymous caller whether that user is an administrator.
  describe('fields upstream attached that were never asked for', () => {
    it('rebuilds a single match as realm and displayName only', async () => {
      upstreamAnswers({
        status: 'single',
        tenant: {
          realm: 'veyviz-prod',
          displayName: 'Veyviz Production',
          role: 'admin',
          id: 'aa1b2c3d',
        },
      });

      const result = await discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES);

      expect(result).toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      });
      // toEqual alone would pass an implementation that kept `role: undefined`; the key itself
      // must be gone, because that is what reaches the wire.
      expect(Object.keys((result as { tenant: object }).tenant).sort()).toEqual([
        'displayName',
        'realm',
      ]);
    });

    it('rebuilds every match in a multiple answer', async () => {
      upstreamAnswers({
        status: 'multiple',
        tenants: [
          { realm: 'veyviz-prod', displayName: 'Veyviz Production', role: 'admin' },
          { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B', role: 'viewer' },
        ],
      });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'multiple',
        tenants: [
          { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
          { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
        ],
      });
    });

    // A `multiple` that collapses to one still goes out as a `single` tenant.
    it('rebuilds a multiple answer that collapses to a single match', async () => {
      upstreamAnswers({
        status: 'multiple',
        tenants: [{ realm: 'veyviz-prod', displayName: 'Veyviz Production', role: 'admin' }],
      });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES)).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
      });
    });
  });

  describe('the answers that are not answers', () => {
    it('returns null when the upstream call is not ok', async () => {
      upstreamAnswers({ status: 'none' }, false);

      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES),
      ).resolves.toBeNull();
    });

    it('returns null without asking when there is no internal service token', async () => {
      mockReadInternalServiceToken.mockReturnValue(undefined);
      upstreamAnswers({ status: 'none' });

      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES),
      ).resolves.toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  /**
   * The flag that puts the tenancy-published realms into the search.
   *
   * Opt-in on the wire, so the operator branch — which asks about one realm and refuses any answer
   * naming another — cannot acquire the customer catalogue by accident.
   */
  describe('the published catalog', () => {
    function sentBody() {
      const call = (global.fetch as jest.Mock).mock.calls[0];
      return JSON.parse((call[1] as { body: string }).body);
    }

    it('is not asked for unless the caller asks', async () => {
      upstreamAnswers({ status: 'none' });

      await discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES);

      expect(sentBody()).not.toHaveProperty('includeCatalogTenants');
    });

    it('is asked for when the caller asks', async () => {
      upstreamAnswers({ status: 'none' });

      await discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
        includeCatalogTenants: true,
      });

      expect(sentBody()).toMatchObject({ includeCatalogTenants: true });
    });

    // The guard used to be `tenants.length === 0` alone, because the static list was the only list
    // there was. Every cell provisioning creates configures no tenants by hand, so that guard would
    // skip the one call that can find them.
    it('is still asked for when the caller has no static realms at all', async () => {
      upstreamAnswers({ status: 'none' });

      await discoverTenantFromKeycloakUsers('who@veyviz.com', [], {
        includeCatalogTenants: true,
      });

      expect(global.fetch).toHaveBeenCalled();
      expect(sentBody()).toMatchObject({ tenants: [], includeCatalogTenants: true });
    });

    it('does not call at all for an empty static list when the catalog was not asked for', async () => {
      upstreamAnswers({ status: 'none' });

      await expect(discoverTenantFromKeycloakUsers('who@veyviz.com', [])).resolves.toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('carries catalogUnavailable through, and adds it to nothing else', async () => {
      upstreamAnswers({ status: 'none', catalogUnavailable: true });
      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none', catalogUnavailable: true });

      upstreamAnswers({ status: 'none' });
      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none' });
    });

    it('does not treat a non-boolean catalogUnavailable as an outage', async () => {
      upstreamAnswers({ status: 'none', catalogUnavailable: 'yes' });

      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none' });
    });

    /**
     * A REQUEST THAT WAS SENT AND DID NOT COME BACK IS NOT A NEGATIVE.
     *
     * `null` here reaches the route as "the lookup did not run", and the route falls through to the
     * static result, which is `none`. Survivable while this call covered only the tail of addresses
     * missing from the static email lists; not survivable once every provisioned customer is behind
     * it, because an unreachable gateway then tells all of them their workspace does not exist.
     */
    it('reports an unreachable gateway as unavailable, not as a miss', async () => {
      upstreamAnswers({ status: 'none' }, false);
      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none', catalogUnavailable: true });

      global.fetch = jest
        .fn()
        .mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none', catalogUnavailable: true });
    });

    // The other direction, and it is what keeps this change opt-in. A cell with the lookup switched
    // off, or one still on static configuration alone, must not start refusing sign-ins.
    it('leaves an unreachable gateway as null when the catalog was not asked for', async () => {
      upstreamAnswers({ status: 'none' }, false);

      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES),
      ).resolves.toBeNull();
    });

    /**
     * THE BODY SHAPES THAT USED TO LOSE THE REFUSAL, one case each, driven through the shipped
     * function against a real body.
     *
     * The normalizer returned `null` for anything it did not recognise, and the route reads `null`
     * as "the lookup did not run" and falls through to `none`. So a body that SAID the search set
     * was incomplete arrived as "no such workspace" — this lane's own headline defect, reproduced
     * in the shape this lane created. S1 is not hypothetical: the gateway builds its flagged answer
     * as `{ ...(result as object), catalogUnavailable: true }`, and a `result` of `undefined` from
     * the RPC is exactly `{catalogUnavailable: true}`, with no `status` at all.
     */
    it.each([
      ['S1 no status at all', { catalogUnavailable: true }],
      ['S2 a status this build does not know', { status: 'partial', catalogUnavailable: true }],
      [
        'S3 a single whose tenant is malformed',
        { status: 'single', tenant: { realm: 'test' }, catalogUnavailable: true },
      ],
      [
        // S4 IS THE CONTROL, AND SAYING SO IS THE POINT. It already refused before this change —
        // the `multiple` branch's own empty-list path builds the answer, not the fallthrough — and
        // the mutation sweep measured exactly that: deleting the new fallthrough reddens S1, S2, S3
        // and S5 and leaves this one green. Kept, because it pins the shape that was already right.
        'S4 a multiple built entirely of malformed entries',
        { status: 'multiple', tenants: [{ realm: 'test' }], catalogUnavailable: true },
      ],
      ['S5 a status that is not a string', { status: 7, catalogUnavailable: true }],
    ])('keeps the refusal when the body is %s', async (_name, body) => {
      upstreamAnswers(body);

      // Never `null` and never a bare `none`: this is precisely what the route turns into a 503.
      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none', catalogUnavailable: true });
    });

    it('S6 leaves a degraded-only unrecognisable body exactly as it was', async () => {
      // The counter-case that keeps the widening honest. `degraded` has a settled 200/`none`
      // contract on the customer path with its own regression guard, and reversing it is a decision
      // for a different lane — so an unrecognisable body carrying only `degraded` still answers
      // `null`, exactly as before.
      upstreamAnswers({ status: 'partial', degraded: true });

      await expect(
        discoverTenantFromKeycloakUsers('who@veyviz.com', CANDIDATES, {
          includeCatalogTenants: true,
        }),
      ).resolves.toBeNull();
    });
  });
});

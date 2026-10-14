import {
  InternalCreateUserSchema,
  InternalIamBootstrapController,
  mergeDiscoveryCandidates,
  mergeMobileDiscoveryCandidates,
  resetTenantDiscoveryCache,
} from './iam-bootstrap.controller';
import { tenantState } from '../../auth/tenant-state';

function bootstrapBody(tenantId = 'veyviz-prod') {
  return {
    tenantId,
    actorId: 'admin-sub',
    permissions: [
      {
        key: 'camera.streams.read',
        service: 'camera',
        resource: 'streams',
        action: 'read',
      },
    ],
    roles: [
      {
        id: 'prod.viewer',
        name: 'prod.viewer',
        permissionIds: ['camera.streams.read'],
      },
    ],
    bindings: [
      {
        id: 'prod.viewer.binding',
        principalType: 'user' as const,
        principalId: 'viewer-sub',
        roleId: 'prod.viewer',
        scope: 'global' as const,
      },
    ],
  };
}

describe('InternalIamBootstrapController', () => {
  function createController() {
    const iamService = {
      bootstrapDemoAccess: jest.fn(async (body) => ({
        ok: true,
        permissions: body.permissions.length,
        roles: body.roles.length,
        bindings: body.bindings.length,
      })),
      // Annotated rather than inferred: `none` is a real answer from this owner and the inferred
      // shape of the happy default cannot express it.
      discoverTenantsByUserEmail: jest.fn(
        async (): Promise<Record<string, unknown>> => ({
          status: 'single',
          tenant: {
            realm: 'veyviz-prod-b',
            displayName: 'Veyviz Production B',
          },
        }),
      ),
      inviteTenantUser: jest.fn(async () => ({
        success: true,
        status: 'pending',
      })),
      getTenantInvitation: jest.fn(async () => ({
        success: true,
        status: 'pending',
      })),
    };

    return {
      controller: new InternalIamBootstrapController(iamService as never),
      iamService,
    };
  }

  it('seeds the permission catalog for the governance tenant', async () => {
    const { controller, iamService } = createController();
    const body = bootstrapBody('veyviz-prod');

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 1,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.bootstrapDemoAccess).toHaveBeenCalledWith(body);
  });

  it('delegates extra tenant bootstrap policy to the IAM owner', async () => {
    const { controller, iamService } = createController();
    const body = bootstrapBody('veyviz-prod-b');

    iamService.bootstrapDemoAccess.mockResolvedValueOnce({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });

    await expect(controller.bootstrapDemoAccess(body)).resolves.toMatchObject({
      ok: true,
      permissions: 0,
      roles: 1,
      bindings: 1,
    });

    expect(iamService.bootstrapDemoAccess).toHaveBeenCalledWith(body);
  });

  it('delegates tenant discovery to IAM service', async () => {
    const { controller, iamService } = createController();
    const body = {
      email: 'karthikababu3050@gmail.com',
      tenants: [
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      ],
    };

    await expect(
      controller.discoverTenantByKeycloakUser(body),
    ).resolves.toEqual({
      status: 'single',
      tenant: {
        realm: 'veyviz-prod-b',
        displayName: 'Veyviz Production B',
      },
    });
    expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledWith(
      body.email,
      body.tenants,
    );
  });

  /**
   * Pack 04 WI-2. `tenantId` is lifted OUT of the body and travels as the RPC envelope tenant.
   * The IAM owner takes the realm from the envelope and refuses a body that names one, so a body
   * that still carried `tenantId` would be a request naming two tenants — the exact shape that
   * once mutated tenant A while a body named tenant B and answered OK.
   */
  it('sends the invitation tenant in the envelope and never in the body', async () => {
    const { controller, iamService } = createController();

    await controller.inviteTenantUser({
      tenantId: 'acme-corp',
      email: 'first.admin@acme.example',
      role: 'admin',
      createdByOperationId: 'op-1',
      actorId: 'operator-1',
    });

    expect(iamService.inviteTenantUser).toHaveBeenCalledWith(
      'acme-corp',
      {
        email: 'first.admin@acme.example',
        role: 'admin',
        createdByOperationId: 'op-1',
      },
      'operator-1',
    );
  });

  /**
   * HIGH: `iam.users.create` could answer SUCCESS while leaving privileges nobody asked for.
   *
   * IAM converges an account's product realm roles to exactly the set it is given, so `[]` means
   * "strip every role this account holds" — a destructive request that is trivially easy to send
   * by accident from a caller that merely built an empty list. Omitting the field is the way to
   * say "not specifying roles", and it is honoured; the destructive one cannot be expressed here
   * at all. The two used to be the same value, and the value did nothing.
   */
  it('refuses an empty role list outright, and accepts an omitted one', () => {
    const target = { tenantId: 'acme-corp', email: 'first.admin@acme.example' };

    expect(
      InternalCreateUserSchema.safeParse({ ...target, roles: [] }).success,
    ).toBe(false);
    expect(InternalCreateUserSchema.safeParse(target).success).toBe(true);
    expect(InternalCreateUserSchema.parse(target).roles).toBeUndefined();
    expect(
      InternalCreateUserSchema.safeParse({ ...target, roles: ['admin'] })
        .success,
    ).toBe(true);
  });

  /**
   * The catalog reaching the one decision it changes: which realms a login discovery searches.
   *
   * MEASURED FAILURE THIS CLOSES (staging, helm revision 20): tenant `test` was ACTIVE with its
   * administrator's invitation accepted, and `POST /api/auth/discovery` answered `{"status":"none"}`
   * for that administrator's address, while `/en/login?tenant=test` signed them in. The realm was
   * never searched, because the only candidate list anybody consulted was four realms typed into a
   * Helm value by hand.
   */
  describe('published catalog realms in the discovery candidate set', () => {
    const STATIC = [{ realm: 'veyviz-prod', displayName: 'Veyviz Production' }];

    function publishes(
      tenants: { realm: string; displayName: string }[] | undefined,
    ) {
      return jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue(tenants);
    }

    // The answer cache is module state and outlives one test. Cleared rather than worked around,
    // so "called once" in a test below means what it says.
    beforeEach(() => resetTenantDiscoveryCache());
    afterEach(() => jest.restoreAllMocks());

    it('leaves the candidate list untouched when the flag is absent', async () => {
      const { controller, iamService } = createController();
      const roster = publishes([{ realm: 'test', displayName: 'Test' }]);

      await controller.discoverTenantByKeycloakUser({
        email: 'oarlanzeraz@gmail.com',
        tenants: STATIC,
      });

      expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledWith(
        'oarlanzeraz@gmail.com',
        STATIC,
      );
      // NOT MERELY "the list is unchanged" — the catalog is not even READ. The web app's operator
      // branch asks about the platform operator realm alone and refuses any answer naming another
      // realm, so a merge here would refuse the console sign-in on every cell that has customers.
      expect(roster).not.toHaveBeenCalled();
    });

    it('appends the published realms when the flag is set', async () => {
      const { controller, iamService } = createController();
      publishes([
        { realm: 'test', displayName: 'Test' },
        { realm: 'manga', displayName: 'Manga' },
      ]);

      await controller.discoverTenantByKeycloakUser({
        email: 'oarlanzeraz@gmail.com',
        tenants: STATIC,
        includeCatalogTenants: true,
      });

      expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledWith(
        'oarlanzeraz@gmail.com',
        [
          { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
          { realm: 'test', displayName: 'Test' },
          { realm: 'manga', displayName: 'Manga' },
        ],
      );
    });

    it('answers with only the realm that matched, never the roster it searched', async () => {
      const { controller, iamService } = createController();
      publishes([
        { realm: 'test', displayName: 'Test' },
        { realm: 'manga', displayName: 'Manga' },
        { realm: 'acme', displayName: 'Acme' },
      ]);

      const answer = await controller.discoverTenantByKeycloakUser({
        email: 'oarlanzeraz@gmail.com',
        tenants: STATIC,
        includeCatalogTenants: true,
      });

      // THE ENUMERATION PROPERTY. This endpoint's answer feeds an unauthenticated POST. Widening the
      // SEARCH must never widen the ANSWER — otherwise naming any address returns the customer list.
      expect(JSON.stringify(answer)).not.toMatch(/manga|acme|veyviz-prod"/);
      expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalled();
    });

    it('flags the answer when the catalog could not be read', async () => {
      const { controller, iamService } = createController();
      publishes(undefined);
      iamService.discoverTenantsByUserEmail.mockResolvedValueOnce({
        status: 'none',
      });

      await expect(
        controller.discoverTenantByKeycloakUser({
          email: 'oarlanzeraz@gmail.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        }),
      ).resolves.toEqual({ status: 'none', catalogUnavailable: true });

      // The static realms are still searched. An unreadable catalog must cost the realms it would
      // have added and nothing else — refusing outright would break the four that already work.
      expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledWith(
        'oarlanzeraz@gmail.com',
        STATIC,
      );
    });

    it('does not flag an answer built from a catalog it read completely', async () => {
      const { controller } = createController();
      publishes([{ realm: 'test', displayName: 'Test' }]);

      const answer = await controller.discoverTenantByKeycloakUser({
        email: 'oarlanzeraz@gmail.com',
        tenants: STATIC,
        includeCatalogTenants: true,
      });

      expect(answer).not.toHaveProperty('catalogUnavailable');
    });

    it('flags the answer rather than silently shrinking the search at the cap', () => {
      const published = Array.from({ length: 60 }, (_value, index) => ({
        realm: `tenant-${index}`,
        displayName: `Tenant ${index}`,
      }));

      const merged = mergeDiscoveryCandidates(STATIC, published);

      expect(merged.tenants).toHaveLength(50);
      // A cap that quietly drops realms is the same defect the flag exists to stop, one layer down:
      // the tenth customer past the ceiling would be told their workspace does not exist, forever,
      // with nothing in the answer to say the search was short.
      expect(merged.complete).toBe(false);
    });

    it('never removes a realm the caller asked about', () => {
      const merged = mergeDiscoveryCandidates(STATIC, [
        { realm: 'veyviz-prod', displayName: 'A Different Label' },
        { realm: 'test', displayName: 'Test' },
      ]);

      // Deduped on realm, and the CALLER's entry wins. The published label is the tenant's own, but
      // this direction is what makes the change purely additive: no configured realm can be dropped
      // or relabelled by the catalog.
      expect(merged.tenants).toEqual([
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'test', displayName: 'Test' },
      ]);
      expect(merged.complete).toBe(true);
    });

    /**
     * THE COST OF THE FAN-OUT, BOUNDED.
     *
     * `services/iam` walks the candidates serially, one or two Keycloak admin searches each, and
     * merging the catalog took staging's four realms to four plus every provisioned customer — on a
     * path an unauthenticated POST reaches, in front of the one Keycloak that also serves every
     * live session refresh. The web rate limit allows 20 attempts a minute per address; without a
     * cache that is 20 full sweeps.
     */
    describe('the answer cache', () => {
      it('searches once for a repeated address inside the window', async () => {
        const { controller, iamService } = createController();
        publishes([{ realm: 'test', displayName: 'Test' }]);
        const body = {
          email: 'oarlanzeraz@gmail.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        };

        const first = await controller.discoverTenantByKeycloakUser(body);
        const second = await controller.discoverTenantByKeycloakUser(body);

        expect(second).toEqual(first);
        expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledTimes(1);
      });

      it('asks again when the published roster changed, because that is a different question', async () => {
        const { controller, iamService } = createController();
        publishes([{ realm: 'test', displayName: 'Test' }]);
        const body = {
          email: 'oarlanzeraz@gmail.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        };
        await controller.discoverTenantByKeycloakUser(body);

        // A customer provisioned one second ago must be findable one second ago. Keying on the
        // address alone would hold the old answer for the whole window.
        publishes([
          { realm: 'test', displayName: 'Test' },
          { realm: 'manga', displayName: 'Manga' },
        ]);
        await controller.discoverTenantByKeycloakUser(body);

        expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
      });

      it('never caches an outage — neither an unreadable catalog nor a degraded search', async () => {
        for (const [roster, answer] of [
          [undefined, { status: 'none' }],
          [
            [{ realm: 'test', displayName: 'Test' }],
            { status: 'none', degraded: true },
          ],
        ] as const) {
          resetTenantDiscoveryCache();
          const { controller, iamService } = createController();
          publishes(roster as never);
          iamService.discoverTenantsByUserEmail.mockResolvedValue(
            answer as Record<string, unknown>,
          );
          const body = {
            email: 'oarlanzeraz@gmail.com',
            tenants: STATIC,
            includeCatalogTenants: true,
          };

          await controller.discoverTenantByKeycloakUser(body);
          await controller.discoverTenantByKeycloakUser(body);

          // Caching a refusal would hold it open for a window after the cause recovered, so the
          // customer who retries the moment the control plane comes back is refused anyway.
          expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledTimes(
            2,
          );
        }
      });

      it('does not serve an answer cached while the catalog was readable once it is not', async () => {
        const { controller, iamService } = createController();
        iamService.discoverTenantsByUserEmail.mockResolvedValue({
          status: 'none',
        });
        const body = {
          email: 'oarlanzeraz@gmail.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        };

        // A roster that is READ and empty searches exactly the static realms — which is also what
        // an UNREADABLE roster searches. Same searched set, same cache key, and only one of the two
        // answers may be stated as a fact.
        publishes([]);
        await expect(
          controller.discoverTenantByKeycloakUser(body),
        ).resolves.toEqual({ status: 'none' });

        publishes(undefined);

        // Without the completeness guard the cached answer is served verbatim, so an outage returns
        // a bare `none` — "that workspace does not exist" — from an entry written when we could
        // still see the whole catalog. The key alone cannot catch it: the key is identical.
        await expect(
          controller.discoverTenantByKeycloakUser(body),
        ).resolves.toEqual({ status: 'none', catalogUnavailable: true });
        expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
      });

      it('does not cache across addresses', async () => {
        const { controller, iamService } = createController();
        publishes([{ realm: 'test', displayName: 'Test' }]);

        await controller.discoverTenantByKeycloakUser({
          email: 'first@example.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        });
        await controller.discoverTenantByKeycloakUser({
          email: 'second@example.com',
          tenants: STATIC,
          includeCatalogTenants: true,
        });

        expect(iamService.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
      });
    });

    /**
     * THE OTHER HALF OF THE SAME SOURCE.
     *
     * Discovery naming a realm is worth nothing if sign-in then refuses it, and that is exactly what
     * shipped: the web fence admitted `KEYCLOAK_ALLOWED_TENANTS` plus the operator realm and
     * SUBSTITUTED the cell's static tenant for everything else, so a found workspace became a
     * password typed against a different customer's Keycloak. This route answers the fence from the
     * same roster discovery searches.
     */
    describe('realm admission', () => {
      it('admits a realm the published catalog carries', async () => {
        const { controller } = createController();
        publishes([
          { realm: 'test', displayName: 'Test' },
          { realm: 'manga', displayName: 'Manga' },
        ]);

        await expect(
          controller.admitTenantRealm({ realm: 'test' }),
        ).resolves.toEqual({ admitted: true });
      });

      it('refuses a realm the catalog does not carry, and says so as a fact', async () => {
        const { controller } = createController();
        publishes([{ realm: 'test', displayName: 'Test' }]);

        await expect(
          controller.admitTenantRealm({ realm: 'kgf-studio-evil' }),
        ).resolves.toEqual({ admitted: false });
      });

      it('answers COULD NOT CHECK, not NO, when the roster is unreadable', async () => {
        const { controller } = createController();
        publishes(undefined);

        // The two are different facts and the caller refuses on both — but only `admitted: false`
        // is a statement about the realm. Collapsing them would make a control-plane outage look
        // like a workspace that does not exist, which is the whole defect this lane exists to end.
        await expect(
          controller.admitTenantRealm({ realm: 'test' }),
        ).resolves.toEqual({ admitted: false, catalogUnavailable: true });
      });

      it('answers one realm and never the roster it holds', async () => {
        const { controller } = createController();
        publishes([
          { realm: 'test', displayName: 'Test' },
          { realm: 'manga', displayName: 'Manga' },
          { realm: 'acme', displayName: 'Acme' },
        ]);

        // The privacy property that keeps the merge on this side of the wire. A caller learns
        // whether the realm it already named is admitted, and nothing about any other customer.
        const answer = await controller.admitTenantRealm({ realm: 'test' });
        expect(JSON.stringify(answer)).not.toMatch(/manga|acme|test/);
      });
    });
  });

  it('reads invitation status by tenant and address', async () => {
    const { controller, iamService } = createController();

    await controller.getTenantInvitation({
      tenantId: 'acme-corp',
      email: 'first.admin@acme.example',
    });

    expect(iamService.getTenantInvitation).toHaveBeenCalledWith(
      'acme-corp',
      'first.admin@acme.example',
    );
  });
});


describe('MOBILE-only complete trusted discovery roster', () => {
  it('retains beyond50, deduplicates configured-first labels, without changing capped web helper', () => {
    const published = Array.from({ length: 61 }, (_, index) => ({ realm: `r${index + 1}`, displayName: `Business ${index + 1}` }));
    const configured = [{ realm: 'r1', displayName: 'Configured 1' }, { realm: 'r1', displayName: 'Ignored duplicate' }];
    const full = mergeMobileDiscoveryCandidates(configured, published);
    expect(full.complete).toBe(true);
    expect(full.tenants).toHaveLength(61);
    expect(full.tenants[0]).toEqual(configured[0]);
    expect(full.tenants[60]).toEqual(published[60]);
    const web = mergeDiscoveryCandidates([configured[0]], published);
    expect(web.tenants).toHaveLength(50);
    expect(web.complete).toBe(false);
  });
  it('does not mistake an unavailable trusted roster for complete configured fallback', () => {
    expect(mergeMobileDiscoveryCandidates([{ realm: 'r1', displayName: 'Business 1' }], undefined)).toMatchObject({ complete: false });
  });
});


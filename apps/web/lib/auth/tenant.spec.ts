import {
  isPlatformOperatorSession,
  isTenantAdmittedByConfiguration,
  platformOperatorRealm,
  requestedTenant,
  resolveStaticTenant,
  resolveTenantFromRequestState,
} from '@/lib/auth/tenant';
import {
  isPlatformOperatorTenant,
  platformOperatorRealm as portalOperatorRealm,
} from '@/lib/platform/operator-portal';

describe('tenant resolution', () => {
  it('prefers the static tenant environment over request state', () => {
    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'query-tenant',
          cookieTenant: 'cookie-tenant',
        },
        { KEYCLOAK_REALM: 'env-tenant' },
      ),
    ).toBe('env-tenant');
  });

  it('allows an explicitly allowlisted request tenant to override the static default', () => {
    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'tenant-b',
          cookieTenant: 'tenant-c',
        },
        {
          NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a',
          KEYCLOAK_ALLOWED_TENANTS: 'tenant-a, tenant-b',
        },
      ),
    ).toBe('tenant-b');

    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'tenant-x',
          cookieTenant: 'tenant-b',
        },
        {
          NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a',
          KEYCLOAK_ALLOWED_TENANTS: 'tenant-a, tenant-b',
        },
      ),
    ).toBe('tenant-a');
  });

  it('prefers explicit query tenant before cookie and edge header fallbacks', () => {
    expect(
      resolveTenantFromRequestState(
        {
          headerTenant: 'edge-tenant',
          queryTenant: 'query-tenant',
          cookieTenant: 'cookie-tenant',
        },
        {},
      ),
    ).toBe('query-tenant');

    expect(
      resolveTenantFromRequestState(
        { cookieTenant: 'cookie-tenant', headerTenant: 'edge-tenant' },
        {},
      ),
    ).toBe('cookie-tenant');

    expect(
      resolveTenantFromRequestState({ queryTenant: '   ', headerTenant: 'edge-tenant' }, {}),
    ).toBe('edge-tenant');

    expect(resolveTenantFromRequestState({}, {})).toBe('master');
  });

  // THE OPERATOR REALM IS NOT IN KEYCLOAK_ALLOWED_TENANTS AND MUST NOT BE PUT THERE — that list is
  // the customer catalogue, and four separate rollout rules demand a discovery entry, a workspace
  // catalogue entry, a reports catalogue entry and an operations-ledger config for every name in
  // it. Before this, an operator asking for their own workspace was silently answered with the
  // cell's primary CUSTOMER realm, so the console rendered against the wrong workspace.
  describe('operator realm', () => {
    const CUSTOMER_ENV = {
      NEXT_PUBLIC_DEFAULT_TENANT: 'kgf-studio',
      KEYCLOAK_ALLOWED_TENANTS: 'kgf-studio,sparemate',
    };
    const OPERATOR_ENV = { ...CUSTOMER_ENV, PLATFORM_OPERATOR_REALM: 'veyviz-operators' };

    it('honours a request for the configured operator realm', () => {
      expect(resolveTenantFromRequestState({ queryTenant: 'veyviz-operators' }, OPERATOR_ENV)).toBe(
        'veyviz-operators',
      );
      // Every carrier, not just the query string: an operator returning with a session cookie must
      // not be silently moved to the customer realm on their second request.
      expect(
        resolveTenantFromRequestState({ cookieTenant: 'veyviz-operators' }, OPERATOR_ENV),
      ).toBe('veyviz-operators');
      expect(
        resolveTenantFromRequestState({ headerTenant: 'veyviz-operators' }, OPERATOR_ENV),
      ).toBe('veyviz-operators');
    });

    it('substitutes the customer default when the console is not configured', () => {
      expect(resolveTenantFromRequestState({ queryTenant: 'veyviz-operators' }, CUSTOMER_ENV)).toBe(
        'kgf-studio',
      );
    });

    it('does not admit case variants of the operator realm', () => {
      // platformOperatorRealm() trims and deliberately does NOT case-fold: folding would admit a
      // whole family of realms on one configured value, on the highest-privilege name there is.
      //
      // DERIVED from the configured realm, not hardcoded. This assertion previously pinned the
      // single spelling `Veyviz-Operators`, which is the same defect already found and fixed on
      // the gateway side and left standing here — a mutation injecting a different capitalisation
      // walks straight past one hardcoded probe. Four shapes, not "any": stated as what it
      // measures rather than as an aspiration.
      const realm = 'veyviz-operators';
      const variants = [
        realm.toUpperCase(),
        realm.charAt(0).toUpperCase() + realm.slice(1),
        realm.replace(/-([a-z])/gu, (_, c: string) => `-${c.toUpperCase()}`),
        [...realm].map((c, i) => (i % 2 ? c.toUpperCase() : c)).join(''),
      ];
      for (const variant of variants) {
        expect(variant).not.toBe(realm);
        expect(resolveTenantFromRequestState({ queryTenant: variant }, OPERATOR_ENV)).toBe(
          'kgf-studio',
        );
      }
    });

    // THE DIVERGENCE ABOVE IS BLOCKED BY CONFIGURATION, NOT BY THE HELPER, and an earlier revision
    // of this file called it "unreachable" without measuring that. Corrected to what is actually
    // true: every committed profile supplies a static tenant, and that is what blocks it. With NO
    // static tenant the resolver's last branch returns the request tenant unvalidated, so an
    // unsafe operator realm WOULD reach the portal reader. That branch is a known residual this
    // lane deliberately did not touch; this fixture is here so the claim is measured either way.
    it('is blocked by the static tenant, not by the helper — the residual is real', () => {
      const unsafe = 'bad realm';
      // What ships: a static tenant is configured, so the unsafe value never resolves.
      expect(
        resolveTenantFromRequestState(
          { queryTenant: unsafe },
          { ...CUSTOMER_ENV, PLATFORM_OPERATOR_REALM: unsafe },
        ),
      ).toBe('kgf-studio');
      // With no static tenant and no allowlist, the last branch returns it unvalidated. Asserted
      // rather than asserted-against: this is the residual, and pinning it means a future change
      // to that branch shows up here instead of silently changing an argument this file makes.
      expect(
        resolveTenantFromRequestState({ queryTenant: unsafe }, { PLATFORM_OPERATOR_REALM: unsafe }),
      ).toBe(unsafe);
    });

    it('refuses a configured operator realm that is not URL-safe', () => {
      // The value reaches UNESCAPED interpolation in lib/auth/keycloak.ts — issuer, .well-known
      // and authorization URLs are all string concatenation — so a malformed value would send the
      // browser toward a realm nobody configured. Dropped, not thrown: an operator is refused,
      // customer sign-in is untouched. The gateway drops the same shapes, so the two agree.
      for (const unsafe of ['bad realm', 'evil/../..', 'a?b', 'a#b', 'a/b']) {
        expect(platformOperatorRealm({ PLATFORM_OPERATOR_REALM: unsafe })).toBeNull();
        expect(
          resolveTenantFromRequestState(
            { queryTenant: unsafe },
            { ...CUSTOMER_ENV, PLATFORM_OPERATOR_REALM: unsafe },
          ),
        ).toBe('kgf-studio');
      }
    });

    it('does not admit a realm that merely contains the operator realm', () => {
      expect(
        resolveTenantFromRequestState({ queryTenant: 'veyviz-operators-evil' }, OPERATOR_ENV),
      ).toBe('kgf-studio');
      expect(
        resolveTenantFromRequestState({ queryTenant: 'not-veyviz-operators' }, OPERATOR_ENV),
      ).toBe('kgf-studio');
    });

    it('admits nothing when the operator realm is blank or whitespace', () => {
      for (const blank of ['', '   ']) {
        expect(
          resolveTenantFromRequestState(
            { queryTenant: blank },
            { ...CUSTOMER_ENV, PLATFORM_OPERATOR_REALM: blank },
          ),
        ).toBe('kgf-studio');
      }
    });

    // BOTH DIRECTIONS, THROUGH THE REAL FUNCTIONS, at the seam this lane changed. The two halves
    // are each tested on their own; what was never tested is that resolution and the console gate
    // agree — and disagreeing is precisely the defect, because resolution silently answered with a
    // different workspace than the one asked for. This is as close to "an operator opens /platform
    // and a customer admin cannot" as is reachable without a cluster: it needs no Keycloak, no
    // token and no network. What it does NOT prove is that Keycloak issues an operator token at
    // all, which needs the realm to exist — see the runbook.
    it('resolves an operator to the console and a customer admin away from it', () => {
      const operatorTenant = resolveTenantFromRequestState(
        { queryTenant: 'veyviz-operators' },
        OPERATOR_ENV,
      );
      expect(isPlatformOperatorTenant(operatorTenant, OPERATOR_ENV)).toBe(true);

      // A customer admin asking for their own workspace, and one trying the operator URL: both
      // must land on a tenant the console refuses.
      for (const requested of ['kgf-studio', 'veyviz-operators']) {
        const tenant = resolveTenantFromRequestState({ queryTenant: requested }, CUSTOMER_ENV);
        expect(isPlatformOperatorTenant(tenant, CUSTOMER_ENV)).toBe(false);
      }
      expect(
        isPlatformOperatorTenant(
          resolveTenantFromRequestState({ queryTenant: 'sparemate' }, OPERATOR_ENV),
          OPERATOR_ENV,
        ),
      ).toBe(false);
    });

    // Duplication without drift, the arrangement operator-portal.ts already documents for its own
    // restated list. The two readers are kept in separate modules on purpose — operator-portal.ts
    // pulls zod and the inventory schema, which has no business in the auth leaf every request
    // touches — so this asserts they answer identically instead of coupling them.
    it('reads the realm exactly as the operator portal does, and is strictly stricter', () => {
      // Fixtures are deliberately NOT all lower-case. They were, which meant adding a
      // `.toLowerCase()` to this reader left this test green while breaking the exact-match
      // parity the test exists to protect — the assertion could not fail on the thing it names.
      for (const value of [
        'veyviz-operators',
        'Veyviz-Operators',
        'VEYVIZ-OPERATORS',
        'veyviz.operators_1',
        ' padded ',
        '',
        '   ',
        undefined,
      ]) {
        const env = value === undefined ? {} : { PLATFORM_OPERATOR_REALM: value };
        expect(platformOperatorRealm(env)).toBe(portalOperatorRealm(env));
      }

      // ONE DELIBERATE DIVERGENCE, pinned rather than left to be discovered. This reader also
      // refuses a realm that is not URL-safe; the portal's reader does not, because
      // `lib/platform/operator-portal.ts` belongs to another lane and is not edited here.
      expect(platformOperatorRealm({ PLATFORM_OPERATOR_REALM: 'bad realm' })).toBeNull();
      expect(portalOperatorRealm({ PLATFORM_OPERATOR_REALM: 'bad realm' })).toBe('bad realm');
    });

    // The signal the browser console reads. Stamped onto the session server-side, where the env is
    // readable, and consumed by `AppShell` and `LegalAcceptanceProvider` to keep staff out of the
    // CUSTOMER legal gate (LEGAL-001: the three active documents are customer end-user terms, and
    // seeding them onto the operator realm is forbidden).
    //
    // It is a UI signal, never an authorisation one. `PlatformRealmGuard` still confines this realm
    // to `/api/platform/**` and IAM still refuses `platform.*` outside it, so the worst a wrong
    // answer here can do is render a console whose every call is refused.
    describe('isPlatformOperatorSession', () => {
      const REALM = 'veyviz-operators';
      const ENV = { PLATFORM_OPERATOR_REALM: REALM };

      it('is true only for a session signed in against the configured operator realm', () => {
        expect(isPlatformOperatorSession(REALM, ENV)).toBe(true);
        expect(isPlatformOperatorSession('kgf-studio', ENV)).toBe(false);
      });

      it('is false for every realm that merely resembles the operator realm', () => {
        // Case variants are DERIVED, not one hardcoded spelling — the same correction this file
        // already made for `resolveTenantFromRequestState`: a mutation injecting a different
        // capitalisation walks straight past a single probe. `veyviz-Operators` and
        // `veyviz-operators` are both creatable realms in Keycloak, so folding here would admit a
        // whole family of names on one configured value.
        const lookalikes = [
          REALM.toUpperCase(),
          REALM.charAt(0).toUpperCase() + REALM.slice(1),
          REALM.replace(/-([a-z])/gu, (_, c: string) => `-${c.toUpperCase()}`),
          [...REALM].map((c, i) => (i % 2 ? c.toUpperCase() : c)).join(''),
          `${REALM}-evil`,
          `not-${REALM}`,
          REALM.slice(0, -1),
          ` ${REALM}`,
          `${REALM} `,
          ` ${REALM} `,
        ];
        for (const lookalike of lookalikes) {
          expect(lookalike).not.toBe(REALM);
          expect(
            `${JSON.stringify(lookalike)}:operator:${isPlatformOperatorSession(lookalike, ENV)}`,
          ).toBe(`${JSON.stringify(lookalike)}:operator:false`);
        }
      });

      // THE PADDED CASE IS THE ONE DELIBERATE DIVERGENCE FROM `isPlatformOperatorTenant`, which
      // trims its argument and would answer true. Exact equality is STRICTLY STRICTER, which is the
      // same relationship this reader already has with the portal's realm reader, and it is the safe
      // direction: stricter can only withhold the exemption and gate the console — today's
      // behaviour — never admit somebody the gateway refuses.
      //
      // It is also unreachable rather than merely safe, and that premise is measured rather than
      // asserted: every branch of `resolveTenantFromRequestState` returns a trimmed value, and that
      // is the only thing `token.tenant` is ever set from.
      it('diverges from the portal only on a padded tenant, which cannot reach a session', () => {
        expect(isPlatformOperatorTenant(` ${REALM} `, ENV)).toBe(true);
        expect(isPlatformOperatorSession(` ${REALM} `, ENV)).toBe(false);
        expect(resolveTenantFromRequestState({ queryTenant: ` ${REALM} ` }, ENV)).toBe(REALM);
      });

      it('agrees with the portal on every tenant a session can carry', () => {
        for (const tenant of [
          REALM,
          'kgf-studio',
          REALM.toUpperCase(),
          `${REALM}-evil`,
          '',
          null,
        ]) {
          expect(`${tenant}:${isPlatformOperatorSession(tenant, ENV)}`).toBe(
            `${tenant}:${isPlatformOperatorTenant(tenant, ENV)}`,
          );
        }
      });

      it('fails closed when no operator realm is configured', () => {
        // `null` is in this list on purpose and it is the assertion that catches dropping the
        // configured-realm check: without it the comparison becomes `tenant === null`, and a session
        // carrying no tenant on a cell with no operator realm would read as an operator.
        for (const env of [
          {},
          { PLATFORM_OPERATOR_REALM: '' },
          { PLATFORM_OPERATOR_REALM: '   ' },
        ]) {
          for (const tenant of [REALM, 'kgf-studio', '', '   ', null, undefined]) {
            expect(
              `${JSON.stringify(env)}/${tenant}:${isPlatformOperatorSession(tenant, env)}`,
            ).toBe(`${JSON.stringify(env)}/${tenant}:false`);
          }
        }
      });

      it('fails closed when the configured operator realm is not URL-safe', () => {
        // Same shapes `platformOperatorRealm` already drops, asserted through this predicate so a
        // future reader that stops consulting it cannot go unnoticed. A malformed realm reaches
        // unescaped interpolation in `lib/auth/keycloak.ts`, so admitting one would hand the console
        // to a session pointed at a realm nobody configured.
        for (const unsafe of ['bad realm', 'evil/../..', 'a?b', 'a#b', 'a/b']) {
          const env = { PLATFORM_OPERATOR_REALM: unsafe };
          expect(`${unsafe}:${isPlatformOperatorSession(unsafe, env)}`).toBe(`${unsafe}:false`);
        }
      });
    });
  });

  /**
   * THE INVARIANT THIS FILE EXISTED WITHOUT: every realm login discovery can NAME is a realm
   * sign-in will HONOUR.
   *
   * It held for free while discovery could only name realms out of `KEYCLOAK_ALLOWED_TENANTS`, and
   * it broke the moment discovery started naming the published catalog: `test` is a real, ACTIVE
   * workspace that discovery answers `single` for, and this function silently substituted
   * `kgf-studio` for it — so the administrator was told their workspace had been found and was then
   * sent to a different customer's Keycloak with their own address prefilled as `login_hint`. The
   * password fails, and the message blames them.
   *
   * The env below is the STAGING SHAPE, read off `web-config` rather than invented:
   * `KEYCLOAK_ALLOWED_TENANTS=kgf-studio,sparemate,bhive-workspace,pukalakkatt-builders`,
   * `NEXT_PUBLIC_DEFAULT_TENANT=kgf-studio`, `PLATFORM_OPERATOR_REALM=veyviz-operators`.
   */
  describe('every realm discovery can name survives the sign-in fence', () => {
    const STAGING_ENV = {
      NEXT_PUBLIC_DEFAULT_TENANT: 'kgf-studio',
      KEYCLOAK_DEFAULT_TENANT: 'kgf-studio',
      KEYCLOAK_REALM: 'kgf-studio',
      KEYCLOAK_ALLOWED_TENANTS: 'kgf-studio,sparemate,bhive-workspace,pukalakkatt-builders',
      PLATFORM_OPERATOR_REALM: 'veyviz-operators',
    };

    // The three sources discovery answers from: the static allowlist, the operator branch, and the
    // published catalog. Every carrier, because a realm admitted on the query string and dropped on
    // the cookie is an administrator moved to another workspace on their second request.
    it.each([
      ['kgf-studio', 'a statically configured customer', undefined],
      ['sparemate', 'another statically configured customer', undefined],
      ['veyviz-operators', 'the operator console', undefined],
      ['test', 'a customer the catalog names and the deploy does not', 'admitted' as const],
      ['manga', 'another catalog-only customer', 'admitted' as const],
    ])('resolves %s — %s', (realm, _why, admission) => {
      for (const carrier of ['queryTenant', 'cookieTenant', 'headerTenant'] as const) {
        expect(
          `${carrier}:${resolveTenantFromRequestState({ [carrier]: realm }, STAGING_ENV, admission)}`,
        ).toBe(`${carrier}:${realm}`);
      }
    });

    // The half that makes the admission argument load-bearing rather than decorative. Without it,
    // a catalog realm still resolves to the static tenant — which is the defect verbatim.
    it.each([undefined, 'absent' as const, 'unavailable' as const])(
      'does NOT resolve a catalog realm on admission=%s',
      (admission) => {
        expect(resolveTenantFromRequestState({ queryTenant: 'test' }, STAGING_ENV, admission)).toBe(
          'kgf-studio',
        );
      },
    );

    // The lookup is only worth making when it can change the answer, and this is that predicate.
    // It is also what keeps the ordinary request free: a session poll on an allowlisted realm makes
    // no call at all.
    it('needs no catalog lookup for a realm the configuration already admits', () => {
      for (const realm of ['kgf-studio', 'sparemate', 'veyviz-operators']) {
        expect(`${realm}:${isTenantAdmittedByConfiguration(realm, STAGING_ENV)}`).toBe(
          `${realm}:true`,
        );
      }
      for (const realm of ['test', 'manga', 'Veyviz-Operators', 'kgf-studio-evil']) {
        expect(`${realm}:${isTenantAdmittedByConfiguration(realm, STAGING_ENV)}`).toBe(
          `${realm}:false`,
        );
      }
    });

    it('reads the requested realm by the precedence the fence uses', () => {
      expect(requestedTenant({ queryTenant: 'q', cookieTenant: 'c', headerTenant: 'h' })).toBe('q');
      expect(requestedTenant({ cookieTenant: 'c', headerTenant: 'h' })).toBe('c');
      expect(requestedTenant({ headerTenant: ' h ' })).toBe('h');
      expect(requestedTenant({ queryTenant: '   ' })).toBeNull();
      expect(requestedTenant({})).toBeNull();
    });

    // An admission verdict cannot promote a realm nobody asked for, and cannot rewrite the answer
    // for a realm the configuration already admits.
    it('changes nothing when no realm was requested', () => {
      expect(resolveTenantFromRequestState({}, STAGING_ENV, 'admitted')).toBe('kgf-studio');
    });
  });

  it('returns the first configured static tenant candidate', () => {
    expect(resolveStaticTenant({ NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a' })).toBe('tenant-a');
    expect(resolveStaticTenant({ KEYCLOAK_DEFAULT_TENANT: 'tenant-b' })).toBe('tenant-b');
    expect(resolveStaticTenant({ KEYCLOAK_REALM: 'tenant-c' })).toBe('tenant-c');
    expect(resolveStaticTenant({})).toBeNull();
  });
});

import { TENANT_LIFECYCLE_STATES } from '@veyviz/contracts';
import { metricsRegistry } from '../common/metrics';
import {
  TENANT_SERVING_LIFECYCLE_STATES,
  TENANT_STOPPED_LIFECYCLE_STATES,
  TenantStateCache,
  tenantSuspendedException,
} from './tenant-state';

/**
 * A catalog document shaped like the one tenancy actually publishes.
 *
 * `discovery` IS PART OF THE FIXTURE, not decoration. It used to be omitted, which made every test
 * here run against a document the producer cannot emit — `tenantCatalogProjectionSchema` requires
 * the surface and `buildTenantCatalogProjection` always writes it. Derived from the same lifecycle
 * map, minus `DELETED`, because that is exactly what the projection does: a decommissioned tenant
 * keeps its lifecycle tombstone and leaves every serving surface.
 *
 * `allowlists` IS PART OF IT FOR THE SAME REASON, and the two surfaces DERIVE DIFFERENTLY on
 * purpose, exactly as the producer derives them: discovery carries every non-`DELETED` tenant,
 * `keycloakAllowedTenants` carries the `ACTIVE` ones alone. A fixture that made the two equal would
 * agree with any narrowing rule at all, including none.
 */
function catalog(
  lifecycle: Record<string, string>,
  revision = 7,
): Record<string, unknown> {
  return {
    revision,
    generatedAt: new Date().toISOString(),
    lifecycle,
    discovery: {
      tenants: Object.entries(lifecycle)
        .filter(([, state]) => state !== 'DELETED')
        .map(([realm]) => ({
          realm,
          displayName: realm,
          emails: [],
          emailDomains: [],
        })),
    },
    allowlists: {
      keycloakAllowedTenants: Object.entries(lifecycle)
        .filter(([, state]) => state === 'ACTIVE')
        .map(([realm]) => realm),
      mobileApiV1AllowedTenants: [],
      mobileNativeCredentialLoginAllowedTenants: [],
    },
  };
}

describe('tenant lifecycle state at the gateway boundary', () => {
  it('partitions every declared lifecycle state, so a new one cannot land unclassified', () => {
    const classified = [
      ...TENANT_STOPPED_LIFECYCLE_STATES,
      ...TENANT_SERVING_LIFECYCLE_STATES,
    ];
    // Exactly once each, and nothing left over. A seventeenth state upstream reddens this rather
    // than silently defaulting to whichever side the complement happened to be written on.
    expect([...classified].sort()).toEqual([...TENANT_LIFECYCLE_STATES].sort());
    expect(new Set(classified).size).toBe(classified.length);
  });

  /**
   * WRITTEN OUT, NOT ITERATED OVER THE IMPLEMENTATION'S OWN ARRAYS.
   *
   * These two used to loop `TENANT_STOPPED_LIFECYCLE_STATES` and `TENANT_SERVING_LIFECYCLE_STATES`,
   * which are the very lists the implementation builds its two `Set`s from — so moving
   * `DELETION_REQUESTED` from one list to the other moved the test with it and both stayed green.
   * A table that restates the code cannot disagree with the code. This one is the independent
   * statement of the rule, and the partition test above is what stops it going out of date.
   */
  const EXPECTED: ReadonlyArray<[string, 'stop' | 'serve']> = [
    ['DRAFT', 'serve'],
    ['VALIDATING', 'serve'],
    ['PENDING_APPROVAL', 'serve'],
    ['PROVISIONING', 'serve'],
    ['VERIFYING', 'serve'],
    ['ACTIVE', 'serve'],
    ['PROVISIONING_FAILED', 'serve'],
    // A stalled suspension is still a suspension; a stalled reactivation must not strand a paying
    // customer. The operator's decision takes effect at the FIRST step in both directions.
    ['SUSPENDING', 'stop'],
    ['SUSPENDED', 'stop'],
    ['REACTIVATING', 'serve'],
    ['DELETION_REQUESTED', 'stop'],
    ['FROZEN', 'stop'],
    ['RETENTION_HOLD', 'stop'],
    ['PURGE_APPROVED', 'stop'],
    ['PURGING', 'stop'],
    ['DELETED', 'stop'],
    ['MIGRATING', 'serve'],
  ];

  it('covers every declared state, so this table cannot silently fall behind the enum', () => {
    expect(EXPECTED.map(([state]) => state).sort()).toEqual(
      [...TENANT_LIFECYCLE_STATES].sort(),
    );
  });

  it.each(EXPECTED)('decides %s as %s', async (state, expected) => {
    const cache = new TenantStateCache(async () => catalog({ acme: state }));
    const verdict = await cache.verdictFor('acme');
    expect(verdict.decision).toBe(expected);
    expect(verdict.lifecycleState).toBe(state);
  });

  it('is unresolved, never stopped, when the catalog cannot be read at all', async () => {
    const cache = new TenantStateCache(async () => {
      throw new Error('tenancy unreachable');
    });
    const verdict = await cache.verdictFor('acme');
    expect(verdict.decision).toBe('unresolved');
    expect(verdict.reason).toBe('catalog_unavailable');
  });

  it('is unresolved for a realm the control plane has never imported', async () => {
    const cache = new TenantStateCache(async () =>
      catalog({ 'other-tenant': 'ACTIVE' }),
    );
    const verdict = await cache.verdictFor('kgf-studio');
    expect(verdict.decision).toBe('unresolved');
    expect(verdict.reason).toBe('tenant_absent_from_catalog');
  });

  it('is unresolved when tenancy has published nothing yet', async () => {
    const cache = new TenantStateCache(async () => null);
    expect((await cache.verdictFor('acme')).decision).toBe('unresolved');
  });

  it('keeps stopping a suspended customer when a later read fails', async () => {
    let fail = false;
    const cache = new TenantStateCache(async () => {
      if (fail) throw new Error('tenancy unreachable');
      return catalog({ acme: 'SUSPENDED' });
    });
    expect((await cache.verdictFor('acme')).decision).toBe('stop');

    fail = true;
    await forceNextWindow(cache);
    // Last-known-good, not a reset to permissive. The outage costs freshness, not enforcement.
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
  });

  it('refuses an older revision, so a lagging replica cannot resurrect a suspended customer', async () => {
    let reply: Record<string, unknown> = catalog({ acme: 'SUSPENDED' }, 9);
    const cache = new TenantStateCache(async () => reply);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
    expect(cache.servingRevision()?.revision).toBe(9);

    const before = await counterValue(
      'veyviz_api_tenant_state_catalog_read_failures_total',
    );
    reply = catalog({ acme: 'ACTIVE' }, 8);
    await forceNextWindow(cache);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
    expect(cache.servingRevision()?.revision).toBe(9);
    // AND IT IS RECORDED. Enforcement alone is not the whole property: replacing the refusal with a
    // quiet return keeps every other assertion here green while losing the warning and the counter,
    // so a replica publishing backwards would be invisible. Same shape as the equal-revision case
    // one branch over, which is how this one was found.
    expect(
      await counterValue('veyviz_api_tenant_state_catalog_read_failures_total'),
    ).toBeGreaterThan(before);

    reply = catalog({ acme: 'ACTIVE' }, 10);
    await forceNextWindow(cache);
    expect((await cache.verdictFor('acme')).decision).toBe('serve');
  });

  it('refuses an EQUAL revision carrying different content', async () => {
    // The publisher's compare-and-set makes one revision mean one document on the normal path. A
    // restore, a manual correction or a faulty producer can re-issue the same number with different
    // content, and `<` accepted it — which is a suspended customer coming back at the same revision.
    let reply: Record<string, unknown> = catalog({ acme: 'SUSPENDED' }, 9);
    const cache = new TenantStateCache(async () => reply);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');

    reply = catalog({ acme: 'ACTIVE' }, 9);
    await forceNextWindow(cache);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
  });

  it('an unchanged healthy poll is not recorded as a failure', async () => {
    // The publisher legitimately re-serves the same revision when nothing has changed, so EVERY
    // healthy poll after the first hit the equal-revision refusal, logged a warning and incremented
    // the catalog-read-failure counter. Enforcement stayed correct and the operational signal became
    // permanently false, which is how a real alert gets ignored.
    const failures = await counterValue(
      'veyviz_api_tenant_state_catalog_read_failures_total',
    );
    const cache = new TenantStateCache(async () =>
      catalog({ acme: 'ACTIVE', other: 'SUSPENDED' }, 9),
    );
    expect((await cache.verdictFor('acme')).decision).toBe('serve');
    await forceNextWindow(cache);
    await forceNextWindow(cache);

    expect((await cache.verdictFor('acme')).decision).toBe('serve');
    expect(cache.servingRevision()?.revision).toBe(9);
    expect(
      await counterValue('veyviz_api_tenant_state_catalog_read_failures_total'),
    ).toBe(failures);
  });

  it('an equal revision carrying DIFFERENT content is still recorded as a failure', async () => {
    // The quiet-accept branch above keeps the previous snapshot either way, so enforcement is safe
    // whether or not the content is compared — which is exactly why deleting the comparison was
    // invisible. What is lost is the SIGNAL: a publisher re-issuing one revision with two different
    // documents is a control-plane fault and must not be silent.
    const before = await counterValue(
      'veyviz_api_tenant_state_catalog_read_failures_total',
    );
    let reply: Record<string, unknown> = catalog({ acme: 'SUSPENDED' }, 9);
    const cache = new TenantStateCache(async () => reply);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');

    reply = catalog({ acme: 'ACTIVE' }, 9);
    await forceNextWindow(cache);

    expect((await cache.verdictFor('acme')).decision).toBe('stop');
    expect(
      await counterValue('veyviz_api_tenant_state_catalog_read_failures_total'),
    ).toBeGreaterThan(before);
  });

  it('refuses a document with no revision at all rather than adopting it', async () => {
    let reply: unknown = catalog({ acme: 'SUSPENDED' }, 9);
    const cache = new TenantStateCache(async () => reply);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');

    reply = { lifecycle: { acme: 'ACTIVE' } };
    await forceNextWindow(cache);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
  });

  it('refuses a revision past the safe-integer range, where ordering stops working', async () => {
    const cache = new TenantStateCache(async () =>
      catalog({ acme: 'ACTIVE' }, Number.MAX_SAFE_INTEGER + 2),
    );
    // Nothing adopted: past 2^53 an increment is not representable, so the floor stops being one.
    expect(cache.servingRevision()).toBeUndefined();
    expect((await cache.verdictFor('acme')).decision).toBe('unresolved');
  });

  it('keeps the last good document when a reply is malformed', async () => {
    let reply: unknown = catalog({ acme: 'SUSPENDED' });
    const cache = new TenantStateCache(async () => reply);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');

    reply = { revision: 12, lifecycle: { acme: { state: 'ACTIVE' } } };
    await forceNextWindow(cache);
    expect((await cache.verdictFor('acme')).decision).toBe('stop');
  });

  it('is unresolved for a lifecycle state this build does not know', async () => {
    const cache = new TenantStateCache(async () =>
      catalog({ acme: 'HIBERNATED' }),
    );
    const verdict = await cache.verdictFor('acme');
    expect(verdict.decision).toBe('unresolved');
    expect(verdict.reason).toBe('unknown_lifecycle_state');
  });

  /**
   * THE CASE THAT WAS GREEN OVER A REAL HOLE. The previous version asserted only that ONE read
   * happened and never looked at what the three callers were told. The implementation tested the
   * refresh window before the in-flight promise, so callers 2 and 3 returned WITHOUT awaiting the
   * read — on a cold pod they saw no snapshot, got `unresolved`, and were SERVED. The call count was
   * 1 either way, so the assertion could not tell the two apart.
   *
   * A suspended tenant can produce that burst deliberately, and every replica scale-up makes a fresh
   * cold cache to produce it against.
   */
  it('gives every concurrent caller the SAME answer as the one that did the read', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = jest.fn(async () => {
      await gate;
      return catalog({ acme: 'SUSPENDED' });
    });
    const cache = new TenantStateCache(read);

    const verdicts = Promise.all([
      cache.verdictFor('acme'),
      cache.verdictFor('acme'),
      cache.verdictFor('acme'),
    ]);
    release?.();

    for (const verdict of await verdicts) {
      expect(verdict.decision).toBe('stop');
    }
    expect(read).toHaveBeenCalledTimes(1);

    await cache.verdictFor('acme');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('does not read at all for a request with no tenant', async () => {
    const read = jest.fn(async () => catalog({ acme: 'ACTIVE' }));
    const cache = new TenantStateCache(read);
    expect((await cache.verdictFor('  ')).decision).toBe('unresolved');
    expect(read).not.toHaveBeenCalled();
  });

  /**
   * Surface 1 of the same document, which this cache read every 30 seconds and threw away.
   *
   * The distinction every test here turns on: `[]` is the catalog saying this platform serves
   * nobody, `undefined` is this pod saying it could not read the surface. Login discovery answers
   * normally on the first and refuses on the second, so collapsing them turns an unreadable control
   * plane into "no such workspace" for a paying customer.
   */
  describe('the published discovery roster', () => {
    it('is taken from the same read that decides suspension, with no second call', async () => {
      const read = jest.fn(async () =>
        catalog({ acme: 'ACTIVE', beta: 'PROVISIONING' }),
      );
      const cache = new TenantStateCache(read);

      expect((await cache.verdictFor('acme')).decision).toBe('serve');
      // `beta` is PROVISIONING: it is in `discovery` and out of `keycloakAllowedTenants`, so it is
      // not a sign-in candidate. Suspension enforcement still SERVES it — the two surfaces answer
      // two different questions and this is the one about sign-in eligibility.
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'acme', displayName: 'acme' },
      ]);
      // ONE read for both answers. A second RPC per discovery attempt would be a directory call on
      // the login path that the 30-second window already paid for.
      expect(read).toHaveBeenCalledTimes(1);
    });

    /**
     * THE ROSTER IS `keycloakAllowedTenants`, NOT `discovery.tenants`, and each state below is a
     * measured consequence rather than a category.
     *
     * `discovery` holds every non-`DELETED` tenant, so reading it raw made the unauthenticated
     * login endpoint answer `single` — naming the workspace — for a customer who is SUSPENDED or
     * mid-deletion. `tenantSuspendedException` in this same module refuses to tell an
     * unauthenticated caller the difference between suspended and mid-deletion precisely because it
     * is "a fact about a customer's account, published to whoever guessed the realm name"; this
     * published the same class of fact to anyone who knows one enrolled address.
     *
     * And a PROVISIONING realm does not exist in Keycloak yet, so searching it makes `services/iam`
     * answer `degraded` — on EVERY discovery, for as long as one tenant sits mid-provisioning or
     * provisioning-failed.
     */
    it.each([
      ['SUSPENDED', 'a suspended customer, whose account state is not public'],
      ['DELETION_REQUESTED', 'a customer mid-deletion'],
      ['PURGING', 'a customer being purged'],
      ['PROVISIONING', 'a realm Keycloak does not have yet'],
      ['PROVISIONING_FAILED', 'a realm whose provisioning never finished'],
      ['SUSPENDING', 'a suspension that stalled on its retry budget'],
    ])('does not offer %s as a sign-in candidate — %s', async (state) => {
      const cache = new TenantStateCache(async () =>
        catalog({ acme: 'ACTIVE', other: state }),
      );
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'acme', displayName: 'acme' },
      ]);
    });

    it('reports UNREADABLE when the allowlist surface is missing or malformed', async () => {
      // COULD NOT CHECK IS NOT NARROW. Treating an unreadable allowlist as "admits nobody" would
      // answer `none` for every customer on the cell while looking like a healthy empty platform,
      // which is the one failure the `undefined`/`[]` distinction exists to make impossible.
      for (const allowlists of [
        undefined,
        {},
        { keycloakAllowedTenants: 'acme' },
        { keycloakAllowedTenants: ['acme', 7] },
        { keycloakAllowedTenants: ['not a realm/../master'] },
      ]) {
        const cache = new TenantStateCache(async () => ({
          ...catalog({ acme: 'ACTIVE' }),
          allowlists,
        }));
        await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
      }
    });

    it('refuses a document whose allowlist names a realm discovery does not carry', async () => {
      // The projection's own `superRefine` forbids this, so it means the document is not one this
      // pod understands. Narrowing silently would drop the realm from the search and tell its
      // administrator no such workspace exists.
      const cache = new TenantStateCache(async () => ({
        ...catalog({ acme: 'ACTIVE' }),
        allowlists: {
          keycloakAllowedTenants: ['acme', 'ghost'],
          mobileApiV1AllowedTenants: [],
          mobileNativeCredentialLoginAllowedTenants: [],
        },
      }));
      await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
    });

    it('carries realms the deploy has never heard of, which is the whole point', async () => {
      // `TENANT_DISCOVERY_CONFIG_JSON` and `KEYCLOAK_ALLOWED_TENANTS` are hand-written Helm values.
      // A tenant provisioning created after the last deploy exists in neither, and only here.
      const cache = new TenantStateCache(async () =>
        catalog({ test: 'ACTIVE' }),
      );
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'test', displayName: 'test' },
      ]);
    });

    it('reports UNREADABLE, not empty, when tenancy has published nothing yet', async () => {
      const cache = new TenantStateCache(async () => null);
      await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
    });

    /**
     * THE ROSTER `OidcGuard.verifiableRealms` USES, AND IT IS DELIBERATELY THE OTHER ONE.
     *
     * This is where the lifecycle-keys decision is implemented, so it is where it is measured. The
     * guard's own cases stub this method with a realm list, which means they cannot see how that
     * list was composed — a mutation narrowing it to `ACTIVE` is invisible from over there and
     * reddens exactly the case below.
     *
     * The two rosters answer two different questions and must not be swapped. Sign-in discovery
     * asks "who may sign in", so it is `ACTIVE`-only. Issuer selection asks "is this a realm this
     * cell has heard of" — a suspended customer's token has to select its OWN realm's issuer so it
     * verifies and is then refused with the stable 403 `tenant_suspended`. Narrowed to `ACTIVE`,
     * that same token would fall back to the primary realm's issuer and come back 401 "invalid
     * authorization token": a lie about a genuine credential, and one the customer cannot fix by
     * signing in again.
     */
    it('names EVERY realm for issuer selection, suspended and mid-deletion included', async () => {
      const cache = new TenantStateCache(async () =>
        catalog({
          acme: 'ACTIVE',
          stopped: 'SUSPENDED',
          leaving: 'DELETION_REQUESTED',
          arriving: 'PROVISIONING',
        }),
      );

      expect((await cache.catalogRealms())?.sort()).toEqual([
        'acme',
        'arriving',
        'leaving',
        'stopped',
      ]);
      // The other roster, from the same document and the same read, narrower on purpose.
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'acme', displayName: 'acme' },
      ]);
    });

    it('reports UNREADABLE, not empty, when the issuer roster cannot be read', async () => {
      // `undefined`, never `[]`. The guard unions this into its allowlist, so an empty array would
      // read as "the catalog names nobody" — indistinguishable from a real answer — while
      // `undefined` contributes nothing and leaves the static realms alone.
      const failed = new TenantStateCache(async () => {
        throw new Error('tenancy unreachable');
      });
      await expect(failed.catalogRealms()).resolves.toBeUndefined();

      const unpublished = new TenantStateCache(async () => null);
      await expect(unpublished.catalogRealms()).resolves.toBeUndefined();

      const empty = new TenantStateCache(async () => catalog({}));
      await expect(empty.catalogRealms()).resolves.toEqual([]);
    });

    it('reports UNREADABLE, not empty, when the read fails', async () => {
      const cache = new TenantStateCache(async () => {
        throw new Error('tenancy unreachable');
      });
      await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
    });

    it('reports EMPTY when the catalog genuinely names no tenants', async () => {
      const cache = new TenantStateCache(async () => catalog({}));
      // Not `undefined`. A cell that serves nobody is a real, readable state, and refusing sign-in
      // discovery on it would be an outage invented out of an accurate answer.
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([]);
    });

    it('drops the whole roster rather than a single malformed realm, and counts it', async () => {
      const before = await counterValue(
        'veyviz_api_tenant_state_catalog_read_failures_total',
      );
      const cache = new TenantStateCache(async () => ({
        ...catalog({ acme: 'ACTIVE' }),
        discovery: {
          tenants: [
            { realm: 'acme', displayName: 'Acme' },
            { realm: 'not a realm/../master', displayName: 'Hostile' },
          ],
        },
      }));

      // Keeping `acme` and dropping the bad entry would hand discovery a roster it believes is
      // complete, so the customer behind the dropped realm is told they do not exist.
      await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
      expect(
        await counterValue(
          'veyviz_api_tenant_state_catalog_read_failures_total',
        ),
      ).toBeGreaterThan(before);
    });

    it('still enforces suspension when only the discovery surface is unreadable', async () => {
      const { discovery: _discovery, ...withoutDiscovery } = catalog({
        acme: 'SUSPENDED',
      });
      const cache = new TenantStateCache(async () => withoutDiscovery);

      // The asymmetry is deliberate: an unreadable lifecycle refuses the document, an unreadable
      // discovery surface does not. Refusing here would take suspension enforcement down as a side
      // effect of a defect in a surface it does not read.
      expect((await cache.verdictFor('acme')).decision).toBe('stop');
      await expect(cache.catalogDiscoveryTenants()).resolves.toBeUndefined();
    });

    it('keeps the roster it is serving when a stale revision is refused', async () => {
      let reply: Record<string, unknown> = catalog({ acme: 'ACTIVE' }, 9);
      const cache = new TenantStateCache(async () => reply);
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'acme', displayName: 'acme' },
      ]);

      reply = catalog({ acme: 'ACTIVE', beta: 'ACTIVE' }, 8);
      await forceNextWindow(cache);
      await expect(cache.catalogDiscoveryTenants()).resolves.toEqual([
        { realm: 'acme', displayName: 'acme' },
      ]);
    });
  });

  it('answers 403 with the stable code both doors branch on', () => {
    const error = tenantSuspendedException();
    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toMatchObject({ code: 'tenant_suspended' });
    // The deletion chain must not be distinguishable from a suspension by an unauthenticated
    // caller — the sentence is the same for every stopped state.
    expect(JSON.stringify(error.getResponse())).not.toMatch(
      /DELET|FROZEN|PURG/i,
    );
  });
});

/** Total across every label, read from the live registry the production counters register on. */
async function counterValue(name: string): Promise<number> {
  const metrics = await metricsRegistry.getMetricsAsJSON();
  const found = metrics.find((metric) => metric.name === name) as
    | { values?: Array<{ value: number }> }
    | undefined;
  return (found?.values ?? []).reduce((total, entry) => total + entry.value, 0);
}

/**
 * The refresh window is wall-clock; a test must not sleep 30 seconds to cross it. The offset
 * ACCUMULATES: a fixed jump crosses the first window and then lands inside the one it just opened,
 * so the second call would silently not refresh at all and the assertion after it would pass for
 * the wrong reason.
 */
let clockOffsetMs = 0;

async function forceNextWindow(cache: TenantStateCache): Promise<void> {
  clockOffsetMs += 60_000;
  const spy = jest
    .spyOn(Date, 'now')
    .mockReturnValue(Date.now() + clockOffsetMs);
  try {
    await cache.verdictFor('__window__');
  } finally {
    spy.mockRestore();
  }
}

/**
 * The Plan & Features rules, and the four this lane exists to make unbreakable.
 *
 * WHAT THIS SUITE CANNOT DO, said here rather than implied by its absence: it does not render
 * anything. `apps/web`'s jest cannot import a `.tsx` at all — `jsx: preserve`, a `node` environment
 * with no jsdom, and `testMatch: **\/*.spec.ts` — and that was PROBED on this tree rather than taken
 * from a note: importing `components/platform/tenant-health-dot.tsx` from a scratch spec fails with
 * `SyntaxError: Unexpected token '<'`. So every decision the section makes lives in the module under
 * test here, and "the checkbox is on the screen" is not a claim this file supports.
 */

import {
  COMPOSE_REFUSAL_MESSAGE_KEYS,
  MODULE_ACCESS_POLL_DELAYS_MS,
  moduleAccessHasSettled,
  pollModuleAccess,
  buildComposeRequest,
  capabilityProvenance,
  composeRequestSchema,
  conflictNeedsReread,
  hydrateComposeDrafts,
  initialSelection,
  modulePrice,
  originIdentity,
  planFeatureRows,
  planFeaturesSchema,
  provenanceState,
  restoreDraft,
  selectionDelta,
  selectionIsUnchanged,
  toggleModule,
  type PlanFeatures,
} from '@/lib/platform/plan-features';

/**
 * A customer as the owner answers for one: two base tools, three sellable modules of which one is
 * held, and the one module owner decision D15 names that this deployment cannot sell.
 *
 * `operations-ledger` is in `unsellable` and NOT in `offers`, which is the shape the owner really
 * produces — `SELLABLE_MODULE_IDS` is derived from the capability-pack catalogue and that id has no
 * pack.
 */
const FEATURES: PlanFeatures = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  planId: 'business',
  planRevision: 2,
  planDisplayName: 'Business',
  lifecycleState: 'ACTIVE',
  moduleSet: ['analytics'],
  moduleRevision: 4,
  moduleSetOrigin: 'operator_composed',
  moduleAccessState: 'converged',
  baseTools: ['site-topology', 'alerts'],
  offers: [
    { module: 'analytics', held: true, unitPriceMinor: 50000, currency: 'INR' },
    { module: 'lnpr', held: false },
    { module: 'watchlist', held: false, unitPriceMinor: 25000, currency: 'INR' },
  ],
  unsellable: [
    {
      module: 'operations-ledger',
      decisionSpelling: 'operations-ledger',
      reason: 'no_capability_pack',
    },
    // Owner decision D15d: the pack EXISTS and there is no product around it.
    { module: 'integrations', decisionSpelling: 'api-access', reason: 'no_product_surface' },
  ],
  capabilities: ['alerts', 'analytics', 'site-topology'],
  capabilitySources: [
    { capability: 'alerts', origins: [{ kind: 'base_tool' }] },
    { capability: 'analytics', origins: [{ kind: 'module' }] },
    { capability: 'site-topology', origins: [{ kind: 'base_tool' }] },
  ],
};

const withFeatures = (patch: Partial<PlanFeatures>): PlanFeatures => ({ ...FEATURES, ...patch });

describe('the wire', () => {
  it('parses the owner’s answer', () => {
    expect(planFeaturesSchema.safeParse(FEATURES).success).toBe(true);
  });

  it('refuses an origin kind this build has no sentence for', () => {
    // `next-intl` renders a key it cannot find AS THE KEY, and a switch with no case renders
    // nothing. Either way an unknown origin becomes a blank or a machine token in front of a member
    // of staff, so it is refused at the door instead.
    const parsed = planFeaturesSchema.safeParse(
      withFeatures({
        capabilitySources: [{ capability: 'alerts', origins: [{ kind: 'sponsorship' } as never] }],
      }),
    );
    expect(parsed.success).toBe(false);
  });
});

describe('a price that is absent is never free', () => {
  /**
   * THE MUTATION THIS PINS: render an absent price as 0.
   *
   * It matters today rather than in principle. Neither seeded plan carries a rate card at all, so
   * EVERY module on every real customer's screen is unpriced — a renderer defaulting to 0 would tell
   * an operator this platform gives away Analytics, LPR, Watchlist, Forensics and Reports, on every
   * customer, at once.
   */
  it('reports a module with no price line as absent, not as zero', () => {
    expect(modulePrice({ unitPriceMinor: undefined, currency: undefined })).toEqual({
      kind: 'absent',
    });
    // The tagged union is the guard: there is no numeric field for a template to format.
    expect(modulePrice({})).not.toHaveProperty('unitPriceMinor');
  });

  it('reports a zero price as absent, because the catalogue refuses a zero and a zero reads as free', () => {
    expect(modulePrice({ unitPriceMinor: 0, currency: 'INR' })).toEqual({ kind: 'absent' });
    expect(modulePrice({ unitPriceMinor: -100, currency: 'INR' })).toEqual({ kind: 'absent' });
  });

  it('reports a price with no currency as absent, because a bare number cannot be shown to a human', () => {
    expect(modulePrice({ unitPriceMinor: 50000 })).toEqual({ kind: 'absent' });
  });

  it('reports a real price line as an amount', () => {
    expect(modulePrice({ unitPriceMinor: 50000, currency: 'INR' })).toEqual({
      kind: 'amount',
      unitPriceMinor: 50000,
      currency: 'INR',
    });
  });

  it('carries the absence through to the row the screen draws', () => {
    const rows = planFeatureRows(FEATURES, ['analytics']);
    const lnpr = rows.find((row) => row.kind === 'module' && row.module === 'lnpr');
    expect(lnpr).toBeDefined();
    expect(lnpr?.kind === 'module' && lnpr.price).toEqual({ kind: 'absent' });
  });
});

describe('a base tool cannot be withheld (D15b)', () => {
  /**
   * THE MUTATION THIS PINS: make a base tool tickable.
   *
   * D15b, in the owner's own words: drawing "is not a feature that depends on a purchase ... its an
   * independent tool", and "a fence that withholds them is a defect, not a tier". A checkbox beside
   * a base tool asserts that a customer without it can exist.
   */
  it('gives a base tool no checkbox at all', () => {
    const rows = planFeatureRows(FEATURES, []);
    const base = rows.filter((row) => row.kind === 'base');
    expect(base.map((row) => row.module)).toEqual(['site-topology', 'alerts']);
    // Not "tickable is false" — the property does not exist on the row type, so no edit can flip it.
    for (const row of base) expect(row).not.toHaveProperty('tickable');
  });

  it('refuses to tick a base tool even when something calls the toggle with one', () => {
    expect(toggleModule([], 'site-topology', FEATURES)).toEqual([]);
    expect(toggleModule(['analytics'], 'alerts', FEATURES)).toEqual(['analytics']);
  });

  it('refuses to save a base tool that reached the selection some other way', () => {
    const built = buildComposeRequest(FEATURES, ['analytics', 'site-topology']);
    expect(built).toEqual({ ok: false, reason: 'unsellable', modules: ['site-topology'] });
  });
});

describe('a module this deployment cannot sell is refused by name', () => {
  /**
   * THE MUTATION THIS PINS: omit the unsellable module instead of refusing it.
   *
   * A review measured the consequence and it is not cosmetic: `deriveRoleSpecs` THROWS on a
   * capability id with no pack, so one such id in a module set fails that customer's ENTIRE role
   * bootstrap and they sign in holding nothing. The row therefore exists, says the platform cannot
   * sell it, and cannot be ticked.
   */
  it('draws a row for it rather than leaving it out', () => {
    const rows = planFeatureRows(FEATURES, []);
    const row = rows.find((entry) => entry.module === 'operations-ledger');
    expect(row).toEqual({
      kind: 'unsellable',
      module: 'operations-ledger',
      decisionSpelling: 'operations-ledger',
      reason: 'no_capability_pack',
    });
  });

  it('gives it no checkbox', () => {
    const rows = planFeatureRows(FEATURES, []);
    const row = rows.find((entry) => entry.module === 'operations-ledger');
    expect(row).not.toHaveProperty('tickable');
  });

  it('refuses to tick it', () => {
    expect(toggleModule(['analytics'], 'operations-ledger', FEATURES)).toEqual(['analytics']);
  });

  it('refuses to SAVE it, by name, whatever the rows did', () => {
    const built = buildComposeRequest(FEATURES, ['analytics', 'operations-ledger']);
    expect(built).toEqual({ ok: false, reason: 'unsellable', modules: ['operations-ledger'] });
  });

  it('names every offender rather than the first', () => {
    const built = buildComposeRequest(FEATURES, ['operations-ledger', 'invented-module']);
    expect(built).toEqual({
      ok: false,
      reason: 'unsellable',
      modules: ['invented-module', 'operations-ledger'],
    });
  });

  /**
   * OWNER DECISION D15d, 2026-08-20: API access is NOT sellable until it is a real product surface.
   *
   * It is the SECOND reason rather than a second case of the first, and the difference is what an
   * operator tells a customer. `operations-ledger` has no capability pack — composing it costs that
   * customer their whole sign-in. `integrations` has a pack that grants real keys and no product
   * around it: outbound only, no read API, alerts never travel it, and `menuIds: []` so a customer
   * granted it sees nothing and cannot register a destination.
   *
   * D15d rules it must be "refused by name rather than silently offered", which is why the row is
   * asserted present rather than asserted absent.
   */
  it('draws API access as unavailable with its own reason, rather than dropping it', () => {
    const rows = planFeatureRows(FEATURES, []);
    const row = rows.find((entry) => entry.module === 'integrations');
    expect(row).toEqual({
      kind: 'unsellable',
      module: 'integrations',
      decisionSpelling: 'api-access',
      reason: 'no_product_surface',
    });
    expect(row).not.toHaveProperty('tickable');
  });

  it('refuses to tick or save API access', () => {
    expect(toggleModule(['analytics'], 'integrations', FEATURES)).toEqual(['analytics']);
    expect(buildComposeRequest(FEATURES, ['integrations'])).toEqual({
      ok: false,
      reason: 'unsellable',
      modules: ['integrations'],
    });
  });

  it('refuses an unsellable reason this build has no sentence for', () => {
    // A third reason arriving from the owner would otherwise render as a blank paragraph under a
    // module row — the operator reads "not available" and no explanation at all.
    const parsed = planFeaturesSchema.safeParse(
      withFeatures({
        unsellable: [{ module: 'x-module', decisionSpelling: 'x', reason: 'because' as never }],
      }),
    );
    expect(parsed.success).toBe(false);
  });
});

describe('ticking', () => {
  it('starts from what is stored, de-duplicated', () => {
    expect(initialSelection(withFeatures({ moduleSet: ['lnpr', 'analytics', 'lnpr'] }))).toEqual([
      'analytics',
      'lnpr',
    ]);
  });

  it('adds and removes, and never produces a repeat', () => {
    expect(toggleModule(['analytics'], 'lnpr', FEATURES)).toEqual(['analytics', 'lnpr']);
    expect(toggleModule(['analytics', 'lnpr'], 'lnpr', FEATURES)).toEqual(['analytics']);
    // A repeat reaching the toggle is collapsed rather than carried: a `moduleSet` with a repeat
    // produces two identical `{kind:'module'}` provenance rows, which is a reachable defect.
    expect(toggleModule(['analytics', 'analytics'], 'lnpr', FEATURES)).toEqual([
      'analytics',
      'lnpr',
    ]);
  });

  it('says what changed', () => {
    expect(selectionDelta(FEATURES, ['lnpr', 'watchlist'])).toEqual({
      added: ['lnpr', 'watchlist'],
      removed: ['analytics'],
    });
    expect(selectionIsUnchanged(FEATURES, ['analytics'])).toBe(true);
    expect(selectionIsUnchanged(FEATURES, [])).toBe(false);
  });

  it('marks a row whose tick differs from what is stored', () => {
    const rows = planFeatureRows(FEATURES, ['lnpr']);
    const changed = rows.filter((row) => row.kind === 'module' && row.changed).map((r) => r.module);
    expect(changed).toEqual(['analytics', 'lnpr']);
  });
});

describe('saving', () => {
  it('sends the revision the operator was looking at, never a fresher one', () => {
    const built = buildComposeRequest(FEATURES, ['analytics', 'lnpr']);
    expect(built).toEqual({
      ok: true,
      request: { moduleSet: ['analytics', 'lnpr'], expectedModuleRevision: 4 },
    });
  });

  it('refuses to send a request that changes nothing', () => {
    expect(buildComposeRequest(FEATURES, ['analytics'])).toEqual({
      ok: false,
      reason: 'unchanged',
    });
  });

  it('can compose a customer down to nothing', () => {
    // D15's own examples include "Forensics+alerts and nothing else": an empty set is a real
    // composition, not a refused one.
    const built = buildComposeRequest(FEATURES, []);
    expect(built).toEqual({ ok: true, request: { moduleSet: [], expectedModuleRevision: 4 } });
    expect(
      composeRequestSchema.safeParse({ moduleSet: [], expectedModuleRevision: 4 }).success,
    ).toBe(true);
  });

  it('refuses a body with no expectation, because a defaulted one is a coin toss', () => {
    expect(composeRequestSchema.safeParse({ moduleSet: ['lnpr'] }).success).toBe(false);
    // And an unrecognised key is refused rather than dropped — the field worth not dropping is the
    // expectation itself.
    expect(
      composeRequestSchema.safeParse({
        moduleSet: ['lnpr'],
        expectedModuleRevision: 4,
        force: true,
      }).success,
    ).toBe(false);
  });
});

describe('a save that races another operator', () => {
  /**
   * THE MUTATION THIS PINS: last-write-wins.
   *
   * Two operators on one shared worklist is ordinary. A compose that took the array it was handed
   * would discard whichever save landed first and tell both operators it worked; the expectation
   * makes the loser a visible conflict, and this end of it makes the console re-read rather than
   * redraw the operator's own stale ticks.
   */
  it('re-reads on a conflict', () => {
    expect(
      conflictNeedsReread({ status: 'conflict', code: 'tenancy_module_revision_conflict' }),
    ).toBe(true);
    // A 409 whose code did not survive the hop is still a conflict, and re-reading is right anyway.
    expect(conflictNeedsReread({ status: 'conflict' })).toBe(true);
  });

  it('does not re-read on a refusal that is not a race', () => {
    expect(
      conflictNeedsReread({ status: 'conflict', code: 'tenancy_module_composition_not_legal' }),
    ).toBe(false);
    // A dead create is not a race either: the composition did not move, and the sentence on screen
    // names the remedy (retry the setup). A re-read would redraw an unchanged screen and lose it.
    expect(
      conflictNeedsReread({
        status: 'conflict',
        code: 'tenancy_module_composition_setup_incomplete',
      }),
    ).toBe(false);
    expect(conflictNeedsReread({ status: 'rejected', code: 'tenancy_module_not_sellable' })).toBe(
      false,
    );
    expect(conflictNeedsReread(null)).toBe(false);
  });

  it('has a sentence for every refusal the owner can state', () => {
    // A code with no sentence degrades to the general one; a code the owner emits and this map has
    // never heard of is the case worth catching, so the owner's own list is pinned here.
    expect([...COMPOSE_REFUSAL_MESSAGE_KEYS.keys()].sort()).toEqual([
      'tenancy_invalid_request',
      'tenancy_module_composition_not_legal',
      'tenancy_module_composition_setup_incomplete',
      'tenancy_module_not_sellable',
      'tenancy_module_revision_conflict',
      'tenancy_tenant_not_found',
    ]);
  });
});

describe('why this customer has what they have', () => {
  it('keeps the resolver’s order, most durable reason first', () => {
    const provenance = capabilityProvenance(
      withFeatures({
        capabilitySources: [
          {
            capability: 'lnpr',
            origins: [
              { kind: 'module' },
              { kind: 'grant', grantId: 'g-1', expiresAt: '2027-03-01T00:00:00.000Z' },
            ],
          },
        ],
      }),
    );
    expect(provenance).toEqual([
      {
        capability: 'lnpr',
        origins: [
          { kind: 'module' },
          { kind: 'grant', grantId: 'g-1', expiresAt: '2027-03-01T00:00:00.000Z' },
        ],
      },
    ]);
  });

  it('states each distinct reason once', () => {
    // A `moduleSet` with a repeated id yields two identical `{kind:'module'}` rows in the resolver,
    // where the de-duplication is unpinned. "Because you bought it, and because you bought it" is
    // not an explanation.
    const provenance = capabilityProvenance(
      withFeatures({
        capabilitySources: [
          { capability: 'lnpr', origins: [{ kind: 'module' }, { kind: 'module' }] },
        ],
      }),
    );
    expect(provenance[0]?.origins).toEqual([{ kind: 'module' }]);
  });

  it('keeps two genuinely different grants apart', () => {
    const provenance = capabilityProvenance(
      withFeatures({
        capabilitySources: [
          {
            capability: 'lnpr',
            origins: [
              { kind: 'grant', grantId: 'g-1', expiresAt: null },
              { kind: 'grant', grantId: 'g-2', expiresAt: null },
            ],
          },
        ],
      }),
    );
    expect(provenance[0]?.origins).toHaveLength(2);
    expect(originIdentity({ kind: 'grant', grantId: 'g-1', expiresAt: null })).not.toBe(
      originIdentity({ kind: 'grant', grantId: 'g-2', expiresAt: null }),
    );
  });

  it('treats a resolved-but-empty list as an answer, not as a failure to answer', () => {
    // CAUGHT BY THIS LANE'S OWN MUTATION SWEEP. `capabilitySources: []` is a RESOLVED answer meaning
    // the customer can reach nothing — a compliance hold can produce it — and reading it as
    // unresolved told an operator "we could not work it out" about an answer the product had worked
    // out perfectly. The two have opposite next steps: one is a deployment problem, the other is a
    // fact about the customer.
    const empty = withFeatures({ capabilities: [], capabilitySources: [] });
    expect(provenanceState(empty)).toEqual({ kind: 'ready' });
    expect(capabilityProvenance(empty)).toEqual([]);
  });

  it('says "we could not work it out" rather than "they can reach nothing"', () => {
    // The two have opposite remedies: one is a deployment change, the other is a statement about the
    // customer. The owner emits no capability list at all in the first case so the difference
    // survives the wire, and this is the end that must not collapse them.
    const unresolved = withFeatures({
      capabilities: undefined,
      capabilitySources: undefined,
      unresolvedReason: 'plan_catalogue',
    });
    expect(provenanceState(unresolved)).toEqual({
      kind: 'unresolved',
      reason: 'plan_catalogue',
      fixableHere: false,
    });
    expect(capabilityProvenance(unresolved)).toEqual([]);
    expect(provenanceState(FEATURES)).toEqual({ kind: 'ready' });
  });
});

describe('a composition the product itself refuses', () => {
  /**
   * The owner refuses a resolution NON-RETRYABLY when the stored composition names a module this
   * deployment cannot sell — because an id with no pack reaches IAM's `deriveRoleSpecs`, which
   * throws, so the customer holds NOTHING rather than losing one feature.
   *
   * Two things follow for this screen and both are pinned: the sentence must point at the ticks,
   * which really are the remedy, and there must be no "try again" — a permanent refusal retried is
   * how one bad value becomes eight saga attempts.
   */
  it('marks a composition refusal as fixable on this screen', () => {
    const refused = withFeatures({
      capabilities: undefined,
      capabilitySources: undefined,
      unresolvedReason: 'resolver_input',
    });
    expect(provenanceState(refused)).toEqual({
      kind: 'unresolved',
      reason: 'resolver_input',
      fixableHere: true,
    });
  });

  it('does not claim a deployment problem is fixable here', () => {
    for (const reason of ['plan_catalogue', 'subscription', 'compliance_holds']) {
      const refused = withFeatures({
        capabilities: undefined,
        capabilitySources: undefined,
        unresolvedReason: reason,
      });
      expect(provenanceState(refused)).toMatchObject({ fixableHere: false });
    }
  });

  it('defaults to the composition reading when the owner named no source', () => {
    // `resolver_input` is the default because it is the branch that offers a remedy; guessing
    // "deployment problem" would tell an operator there is nothing they can do.
    const refused = withFeatures({ capabilities: undefined, capabilitySources: undefined });
    expect(provenanceState(refused)).toMatchObject({ reason: 'resolver_input', fixableHere: true });
  });
});

describe('an unsaved edit across a reload', () => {
  it('restores an edit taken against the composition on screen', () => {
    expect(
      restoreDraft(FEATURES, { moduleSet: ['analytics', 'lnpr'], moduleRevision: 4, at: 'x' }),
    ).toEqual({ selection: ['analytics', 'lnpr'], restored: true, discarded: false });
  });

  it('drops an edit taken against a composition that has since moved, and says so', () => {
    // Restoring it would put the operator's old ticks over somebody else's saved change, and the
    // first thing they would do is press Save and undo work they never saw.
    expect(
      restoreDraft(FEATURES, { moduleSet: ['analytics', 'lnpr'], moduleRevision: 3, at: 'x' }),
    ).toEqual({ selection: ['analytics'], restored: false, discarded: true });
  });

  it('falls back to what is stored when there is no edit', () => {
    expect(restoreDraft(FEATURES, undefined)).toEqual({
      selection: ['analytics'],
      restored: false,
      discarded: false,
    });
  });

  it('parses the store rather than trusting it', () => {
    expect(hydrateComposeDrafts(null)).toEqual({});
    expect(hydrateComposeDrafts('not json')).toEqual({});
    expect(hydrateComposeDrafts('[]')).toEqual({});
    expect(hydrateComposeDrafts(JSON.stringify({ a: { moduleSet: 'lnpr' } }))).toEqual({});
  });

  it('de-duplicates a draft on the way out of storage', () => {
    const drafts = hydrateComposeDrafts(
      JSON.stringify({ t1: { moduleSet: ['lnpr', 'lnpr'], moduleRevision: 4, at: 'x' } }),
    );
    expect(drafts.t1?.moduleSet).toEqual(['lnpr']);
  });
});

/**
 * A MODULE THAT WAS SELLABLE AND IS NOT ANY MORE — the permanently trapped customer.
 *
 * THIS IS A CLASS THE CURRENT DECISION CREATES, not a hypothetical. D15d moved `integrations` out of
 * `SELLABLE_MODULE_IDS` and says in as many words that the id "returns to this list" once the
 * product exists, so ids leave and re-enter that set BY DESIGN. Meanwhile `resolveForTenantRow`
 * refuses the WHOLE entitlement resolution when a stored composition names any id outside it — so a
 * customer holding one holds NOTHING, not even their base tools.
 *
 * WHAT WAS MEASURED BEFORE THE FIX, with a stored set of `['analytics','integrations']`: no row
 * existed for `integrations`, `toggleModule` refused BOTH directions, Save was permanently refused
 * `{reason:'unsellable'}`, Discard was not rendered — and `provenanceState` reported
 * `fixableHere: true`, so the console printed "Untick it above and save" about a checkbox that did
 * not exist. The server would have accepted the repair; only the console could not express it.
 */
describe('a customer holding a module this deployment no longer sells can be repaired here', () => {
  const STRANDED: PlanFeatures = {
    ...FEATURES,
    moduleSet: ['analytics', 'integrations'],
    // The resolver refuses the whole resolution, so no capabilities and no sources cross the wire.
    capabilities: undefined,
    capabilitySources: undefined,
    unresolvedReason: 'resolver_input',
    unsellable: [
      ...FEATURES.unsellable,
      { module: 'integrations', decisionSpelling: 'api-access', reason: 'no_product_surface' },
    ],
  };
  const held = initialSelection(STRANDED);

  it('draws a ticked row for it, which is the only thing that can be unticked', () => {
    const row = planFeatureRows(STRANDED, held).find(
      (candidate) => candidate.kind === 'module' && candidate.module === 'integrations',
    );

    expect(row).toEqual({
      kind: 'module',
      module: 'integrations',
      label: 'api-access',
      tickable: true,
      selected: true,
      changed: false,
      price: { kind: 'absent' },
      stranded: true,
    });
  });

  it('lets the tick come OFF, which is the repair the console was telling them to make', () => {
    expect(toggleModule(held, 'integrations', STRANDED)).toEqual(['analytics']);
  });

  it('still refuses to put the tick back ON, because the deployment cannot sell it', () => {
    expect(toggleModule(['analytics'], 'integrations', STRANDED)).toEqual(['analytics']);
  });

  it('builds the repair request once the tick is off, where before it was refused for ever', () => {
    expect(buildComposeRequest(STRANDED, ['analytics'])).toEqual({
      ok: true,
      request: { moduleSet: ['analytics'], expectedModuleRevision: 4 },
    });
  });

  it('still refuses to SAVE while the id is selected, so nothing sends a set the owner rejects', () => {
    expect(buildComposeRequest(STRANDED, held)).toEqual({
      ok: false,
      reason: 'unsellable',
      modules: ['integrations'],
    });
  });

  it('says the composition is what to fix, which is now true rather than an instruction to nowhere', () => {
    expect(provenanceState(STRANDED)).toEqual({
      kind: 'unresolved',
      reason: 'resolver_input',
      fixableHere: true,
    });
  });

  it('rescues a BASE TOOL stuck in a stored composition too, which no compose can produce but a migration can', () => {
    // Deliberately wider than "not a base tool and not an offer": a base tool in a stored set fails
    // the same sellability fence and traps the customer identically. It cannot arrive through the
    // compose — the write refuses it — but an imported or migrated aggregate can carry one, and the
    // recovery costs nothing to allow.
    const withBaseTool: PlanFeatures = { ...FEATURES, moduleSet: ['analytics', 'site-topology'] };
    const selection = initialSelection(withBaseTool);

    expect(
      planFeatureRows(withBaseTool, selection).some(
        (row) => row.kind === 'module' && row.module === 'site-topology' && row.stranded,
      ),
    ).toBe(true);
    expect(toggleModule(selection, 'site-topology', withBaseTool)).toEqual(['analytics']);
  });

  it('leaves an ordinary offer row untouched — no stranded flag, and the owner’s spelling', () => {
    const rows = planFeatureRows(FEATURES, initialSelection(FEATURES));
    const lnpr = rows.find((row) => row.kind === 'module' && row.module === 'lnpr');

    expect(lnpr).toMatchObject({ label: 'lnpr', selected: false });
    expect(lnpr && 'stranded' in lnpr).toBe(false);
  });
});

/**
 * WHETHER THE CUSTOMER CAN ACTUALLY USE WHAT WAS SAVED.
 *
 * Composing writes `moduleSet` on the tenant aggregate and nothing else — no IAM call, no catalog
 * republish — so the composition and the customer's real permissions are two different facts. The
 * owner now says which, and this is the half of it the browser decides.
 */
describe('a composition the customer cannot reach yet is never reported as finished', () => {
  it('refuses a reply that does not say, rather than defaulting it to converged', () => {
    const withoutIt: Record<string, unknown> = { ...FEATURES };
    delete withoutIt.moduleAccessState;

    expect(planFeaturesSchema.safeParse(withoutIt).success).toBe(false);
  });

  it('refuses a state this build has no sentence for', () => {
    expect(
      planFeaturesSchema.safeParse({ ...FEATURES, moduleAccessState: 'probably-fine' }).success,
    ).toBe(false);
  });

  it('offers Save on an unchanged selection ONLY when the last convergence failed', () => {
    // The retry affordance, and it needs no new route: re-sending the same set advances the module
    // revision, which is what opens a fresh convergence. Refusing it would leave the operator
    // reading "their access was not updated" beside a disabled button.
    expect(
      buildComposeRequest({ ...FEATURES, moduleAccessState: 'failed' }, ['analytics']),
    ).toEqual({ ok: true, request: { moduleSet: ['analytics'], expectedModuleRevision: 4 } });
  });

  it.each(['converged', 'applying'] as const)(
    'still refuses an unchanged selection while access is %s, because that really is a no-op',
    (moduleAccessState) => {
      expect(buildComposeRequest({ ...FEATURES, moduleAccessState }, ['analytics'])).toEqual({
        ok: false,
        reason: 'unchanged',
      });
    },
  );
});

describe('waiting for the customer access to catch up', () => {
  const applying: PlanFeatures = { ...FEATURES, moduleAccessState: 'applying' };
  const converged: PlanFeatures = { ...FEATURES, moduleAccessState: 'converged' };
  const failed: PlanFeatures = { ...FEATURES, moduleAccessState: 'failed' };

  /** Records what it was asked to wait for, and waits for none of it. */
  const recorder = () => {
    const slept: number[] = [];
    return {
      slept,
      sleep: async (ms: number) => {
        slept.push(ms);
      },
    };
  };

  it('does not poll at all when the answer has already settled', async () => {
    const clock = recorder();
    const read = jest.fn();

    for (const settled of [converged, failed]) {
      expect(await pollModuleAccess(settled, { read, sleep: clock.sleep })).toBe(settled);
    }
    expect(read).not.toHaveBeenCalled();
    expect(clock.slept).toEqual([]);
  });

  it('stops the moment the repair settles, and returns what it settled to', async () => {
    const clock = recorder();
    const read = jest.fn().mockResolvedValueOnce(applying).mockResolvedValueOnce(converged);

    expect(await pollModuleAccess(applying, { read, sleep: clock.sleep })).toBe(converged);
    // Two reads, not the whole ladder — a spinner that had already finished used to stay on screen
    // forever, and the opposite mistake is hammering the gateway after it is done.
    expect(read).toHaveBeenCalledTimes(2);
    expect(clock.slept).toEqual([MODULE_ACCESS_POLL_DELAYS_MS[0], MODULE_ACCESS_POLL_DELAYS_MS[1]]);
  });

  it('surfaces a failed repair as promptly as a successful one', async () => {
    const clock = recorder();
    const read = jest.fn().mockResolvedValue(failed);

    expect(await pollModuleAccess(applying, { read, sleep: clock.sleep })).toBe(failed);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('gives up after the ladder and keeps saying applying, which is the honest answer', async () => {
    const clock = recorder();
    const read = jest.fn().mockResolvedValue(applying);

    const result = await pollModuleAccess(applying, { read, sleep: clock.sleep });

    expect(result.moduleAccessState).toBe('applying');
    expect(read).toHaveBeenCalledTimes(MODULE_ACCESS_POLL_DELAYS_MS.length);
    expect(clock.slept).toEqual([...MODULE_ACCESS_POLL_DELAYS_MS]);
  });

  it('treats a failed read as no news rather than as a verdict', async () => {
    const clock = recorder();
    const read = jest
      .fn()
      .mockRejectedValueOnce(new Error('gateway down'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(converged);

    // Neither a thrown request nor an unreadable one may end the wait: one bad response must not
    // turn a converging repair into a stuck spinner, nor a stuck one into a false "done".
    expect(await pollModuleAccess(applying, { read, sleep: clock.sleep })).toBe(converged);
    expect(read).toHaveBeenCalledTimes(3);
  });

  // BOTH CHECKS ARE ASSERTED SEPARATELY, and the first one is asserted on SLEEP rather than on read.
  // A mutation deleting the pre-sleep check left the suite green when this only counted reads: with
  // just the post-sleep check the poller still returns without reading, having first waited a full
  // second on a page the operator has already left. Counting sleeps is what separates the two.
  it('stops before waiting at all when the operator has already left', async () => {
    const clock = recorder();
    const read = jest.fn().mockResolvedValue(converged);

    expect(
      await pollModuleAccess(applying, { read, sleep: clock.sleep, cancelled: () => true }),
    ).toBe(applying);
    expect(clock.slept).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('stops after a wait the operator left during, without reading', async () => {
    let sleeps = 0;
    const afterSleep = jest.fn().mockResolvedValue(converged);
    expect(
      await pollModuleAccess(applying, {
        read: afterSleep,
        sleep: async () => {
          sleeps += 1;
        },
        cancelled: () => sleeps > 0,
      }),
    ).toBe(applying);
    expect(sleeps).toBe(1);
    expect(afterSleep).not.toHaveBeenCalled();
  });

  it('reads applying as the only unsettled state', () => {
    expect(moduleAccessHasSettled(applying)).toBe(false);
    expect(moduleAccessHasSettled(converged)).toBe(true);
    expect(moduleAccessHasSettled(failed)).toBe(true);
    // Nothing to wait for is not the same as waiting: an absent read must not start a poll.
    expect(moduleAccessHasSettled(null)).toBe(true);
    expect(moduleAccessHasSettled(undefined)).toBe(true);
  });
});

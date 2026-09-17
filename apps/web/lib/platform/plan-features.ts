/**
 * PLAN & FEATURES — the decisions behind the console section owner decision D15 asks for, with no
 * I/O and no JSX, so all of them are testable.
 *
 * WHY THE LOGIC IS HERE AND NOT IN THE COMPONENT, measured rather than assumed: `apps/web`'s jest
 * cannot import a `.tsx` at all. `jest.config.cjs` matches `**\/*.spec.ts`, the environment is
 * `node` with no jsdom, and `tsconfig.json` sets `jsx: preserve` — so ts-jest emits the JSX
 * unchanged and Node throws `SyntaxError: Unexpected token '<'` on the first tag. Probed on this
 * tree against `components/platform/tenant-health-dot.tsx` before this file was written. Every
 * rule that could be got wrong therefore lives in a `.ts` module the suite can reach, and the
 * component is left with layout.
 *
 * `operator-portal.ts` next door stays the home of the shared outcome machinery; this file is the
 * Plan & Features half and imports it rather than restating it. Pure, like that one: the server
 * route handlers import from here, and `operator-portal.spec.ts` walks the require graph to keep
 * this side of the console free of browser globals.
 */

import { z } from 'zod';

/* ------------------------------------------------------------------------------------------- *
 * The wire.
 * ------------------------------------------------------------------------------------------- */

/**
 * One reason a customer holds one capability — `EntitlementCapabilityOrigin` in `libs/contracts`,
 * restated as a Zod schema because a browser must parse what crossed the wire rather than trust the
 * type that described it.
 *
 * A DISCRIMINATED UNION, exactly as the contract declares it, so a renderer cannot mistake a gifted
 * capability for a bought one and an origin kind this build has no sentence for is refused at the
 * door instead of being rendered as a blank row.
 */
export const capabilityOriginSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('base_tool') }),
  z.object({ kind: z.literal('tier_attribute'), planId: z.string().min(1) }),
  z.object({ kind: z.literal('module') }),
  z.object({ kind: z.literal('subscription'), subscriptionId: z.string().min(1) }),
  z.object({ kind: z.literal('degraded') }),
  z.object({
    kind: z.literal('grant'),
    grantId: z.string().min(1),
    expiresAt: z.string().min(1).nullable(),
  }),
]);

export type CapabilityOrigin = z.infer<typeof capabilityOriginSchema>;

export const capabilitySourceSchema = z.object({
  capability: z.string().min(1),
  origins: z.array(capabilityOriginSchema).min(1),
});

export type CapabilitySource = z.infer<typeof capabilitySourceSchema>;

/**
 * One sellable module as the owner states it.
 *
 * `unitPriceMinor` IS ACCEPTED AS ANY INTEGER AND JUDGED IN {@link modulePrice}, which is a
 * deliberate split rather than a loose schema. The owner's own `planModuleRateSchema` refuses a
 * zero at the catalogue — "a module this plan does not sell is expressed by ABSENCE from the list,
 * never by a zero here" — so a zero reaching this browser is already a broken catalogue. Refusing
 * it HERE would fail the whole parse and blank the entire section, taking away the operator's view
 * of every other module because one price is wrong. Treating it as an absent price keeps the screen
 * up and still never renders it as free, which is the property that actually matters.
 */
export const moduleOfferSchema = z.object({
  module: z.string().min(1),
  /**
   * The owner's own spelling of this module (`lpr` for the pack id `lnpr`). Optional, because a
   * sellable pack no decision names has none — the console then renders the pack id, which is the
   * honest fallback rather than a blank. It is NOT re-derived here: a browser-side table would drift
   * the first time a decision renamed a module, and the unsellable rows already take theirs from the
   * wire for exactly that reason.
   */
  decisionSpelling: z.string().min(1).optional(),
  held: z.boolean(),
  unitPriceMinor: z.number().int().optional(),
  currency: z.string().min(1).optional(),
});

export type ModuleOffer = z.infer<typeof moduleOfferSchema>;

/**
 * TWO REASONS A NAMED MODULE CANNOT BE SOLD, and they are two because the operator's answer to a
 * customer differs. `no_capability_pack` means nothing on this deployment grants it and composing it
 * would cost that customer their whole sign-in; `no_product_surface` means the mechanism exists and
 * the product around it does not (owner decision D15d, API access). A single reason would collapse
 * "we have not built it" and "we have not finished it" into one sentence.
 */
export const UNSELLABLE_REASONS = ['no_capability_pack', 'no_product_surface'] as const;

export const unsellableModuleSchema = z.object({
  module: z.string().min(1),
  decisionSpelling: z.string().min(1),
  reason: z.enum(UNSELLABLE_REASONS),
});

export type UnsellableModule = z.infer<typeof unsellableModuleSchema>;

export const planFeaturesSchema = z.object({
  tenantId: z.string().min(1),
  planId: z.string().min(1),
  planRevision: z.number().int().nonnegative(),
  planDisplayName: z.string().min(1).nullable(),
  lifecycleState: z.string().min(1),
  moduleSet: z.array(z.string().min(1)),
  moduleRevision: z.number().int().nonnegative(),
  moduleSetOrigin: z.string().min(1).optional(),
  /**
   * Whether the customer's REAL permissions carry this composition yet.
   *
   * REQUIRED, AND THE PARSE FAILS WITHOUT IT. An optional field would default to "the server did not
   * say", and every renderer would have to choose a meaning for that — the wrong choice being
   * "converged", which is precisely the claim this field exists to stop the screen making. A reply
   * from a build too old to send it is not a reply this console can render honestly.
   */
  moduleAccessState: z.enum(['converged', 'applying', 'failed']),
  baseTools: z.array(z.string().min(1)),
  offers: z.array(moduleOfferSchema),
  unsellable: z.array(unsellableModuleSchema),
  capabilities: z.array(z.string().min(1)).optional(),
  capabilitySources: z.array(capabilitySourceSchema).optional(),
  unresolvedReason: z.string().min(1).optional(),
});

export type PlanFeatures = z.infer<typeof planFeaturesSchema>;

/* ------------------------------------------------------------------------------------------- *
 * Price.
 * ------------------------------------------------------------------------------------------- */

/**
 * What this plan charges for one module, or the honest statement that it does not say.
 *
 * ABSENCE IS NEVER ZERO, AND THIS FUNCTION IS THE ONLY PLACE THE DIFFERENCE IS DECIDED. Neither
 * seeded plan carries a rate card at all today, so EVERY module on a real customer's screen is
 * currently unpriced — a renderer that defaulted a missing price to 0 would tell an operator that
 * this platform gives away Analytics, LPR, Watchlist, Forensics and Reports, on every customer, at
 * once. That is the failure this returns a tagged union to prevent: `{kind: 'absent'}` has no
 * numeric field a template can accidentally format.
 *
 * A price with no currency is absent too. A bare number cannot be shown to a human without a unit,
 * and inventing one is how a rupee price gets rendered as dollars.
 *
 * A NON-POSITIVE price is absent as well, and the reason it is handled here rather than refused at
 * the schema is written on `moduleOfferSchema`.
 */
export function modulePrice(
  offer: Pick<ModuleOffer, 'unitPriceMinor' | 'currency'>,
): { kind: 'amount'; unitPriceMinor: number; currency: string } | { kind: 'absent' } {
  const { unitPriceMinor, currency } = offer;
  if (typeof unitPriceMinor !== 'number' || !Number.isFinite(unitPriceMinor)) {
    return { kind: 'absent' };
  }
  if (unitPriceMinor <= 0) return { kind: 'absent' };
  if (!currency) return { kind: 'absent' };
  return { kind: 'amount', unitPriceMinor, currency };
}

/* ------------------------------------------------------------------------------------------- *
 * The rows.
 * ------------------------------------------------------------------------------------------- */

/**
 * One line in the Plan & Features list.
 *
 * `base` and `unsellable` rows carry NO checkbox, and the type says so rather than a flag on a
 * shared row: `tickable` exists only on the module row, so a renderer physically cannot offer a tick
 * for a base tool, and no future edit can make one appear by flipping a boolean.
 */
export type PlanFeatureRow =
  | {
      kind: 'base';
      /** D15b: every customer has it, on any plan, with any module set. */
      module: string;
    }
  | {
      kind: 'module';
      module: string;
      /** What to print. The owner's spelling when it sent one, else the pack id. */
      label: string;
      tickable: true;
      selected: boolean;
      /** True when the tick differs from what is stored — the unsaved-change marker. */
      changed: boolean;
      price: ReturnType<typeof modulePrice>;
      /**
       * HELD, AND NOT ON OFFER. The customer's stored composition names it and this deployment no
       * longer sells it. The tick may only come OFF — see {@link toggleModule} — and the row exists
       * at all because without it the customer is trapped; see {@link planFeatureRows}.
       */
      stranded?: true;
    }
  | {
      kind: 'unsellable';
      module: string;
      decisionSpelling: string;
      reason: (typeof UNSELLABLE_REASONS)[number];
    };

/**
 * Every row the section draws, from the owner's answer plus the operator's current ticks.
 *
 * THE UNSELLABLE ROWS ARE PRESENT AND SAY WHY. Owner decision D15 names five modules; this
 * deployment can compose four of them, because `operations-ledger` has no capability pack. Dropping
 * the row would make "we do not sell that" and "we forgot to list it" the same screen — and it is
 * worse than cosmetic: a review measured that a module id with no pack makes `deriveRoleSpecs`
 * throw, which fails that customer's ENTIRE role bootstrap rather than only that module. So the row
 * exists, it is not tickable, and it says the platform cannot sell it yet.
 *
 * BASE TOOLS ARE SHOWN AND NOT TICKABLE (D15b, in the owner's words: drawing "is an independent
 * tool"). Shown, because an operator asked "does this customer have drawing?" needs an answer on
 * the screen. Not tickable, because "a fence that withholds them is a defect, not a tier" — a
 * checkbox implies a customer who does not have it, and no such customer can exist.
 *
 * A SELECTED MODULE THAT IS NOT ON OFFER STILL GETS A ROW, and this is the one that closes a trap
 * rather than filling a gap. Module ids leave and re-enter `SELLABLE_MODULE_IDS` BY DESIGN — D15d
 * has just moved `integrations` out and says it "returns to this list" once the product exists — and
 * `resolveForTenantRow` refuses the WHOLE resolution when the stored composition names any id
 * outside it, so such a customer holds nothing at all until the id is removed. Without a row there
 * was no tick to untick: `toggleModule` refused both directions, Save was permanently refused
 * `unsellable`, and the provenance panel told the operator "Untick it above and save" about a
 * checkbox that did not exist. The server would have accepted the repair; only the console could not
 * express it.
 *
 * The stranded rows are derived from the SELECTION rather than from the stored set, so unticking one
 * makes the row disappear and the module cannot be re-added — which is exactly right for something
 * this deployment does not sell.
 *
 * DELIBERATELY WIDER THAN "not a base tool and not an offer": a base tool sitting in a stored
 * composition is just as stuck, for the same reason (it is not sellable either, so it fails the same
 * fence), and excluding it would leave that customer trapped in the one case nobody can reach from
 * the console. It cannot arrive through a compose — the write refuses it — but a migration or an
 * imported aggregate can carry one, and the recovery costs nothing to allow.
 */
export function planFeatureRows(
  features: PlanFeatures,
  selection: readonly string[],
): PlanFeatureRow[] {
  const stored = new Set(features.moduleSet);
  const selected = new Set(selection);
  const offered = new Set(features.offers.map((offer) => offer.module));
  // The owner's spelling for an id that is no longer offered still crosses the wire, on the
  // unsellable row — so a stranded `integrations` can still be printed as `api-access`.
  const strandedSpelling = new Map(
    features.unsellable.map((entry) => [entry.module, entry.decisionSpelling]),
  );
  return [
    ...features.baseTools.map((module): PlanFeatureRow => ({ kind: 'base', module })),
    ...features.offers.map((offer): PlanFeatureRow => {
      const isSelected = selected.has(offer.module);
      return {
        kind: 'module',
        module: offer.module,
        label: offer.decisionSpelling ?? offer.module,
        tickable: true,
        selected: isSelected,
        changed: isSelected !== stored.has(offer.module),
        price: modulePrice(offer),
      };
    }),
    ...[...selected]
      .filter((module) => !offered.has(module))
      .sort()
      .map(
        (module): PlanFeatureRow => ({
          kind: 'module',
          module,
          label: strandedSpelling.get(module) ?? module,
          tickable: true,
          selected: true,
          changed: !stored.has(module),
          // No offer, so no rate card row, so no price. Never zero — see `modulePrice`.
          price: { kind: 'absent' },
          stranded: true,
        }),
      ),
    ...features.unsellable.map(
      (entry): PlanFeatureRow => ({
        kind: 'unsellable',
        module: entry.module,
        decisionSpelling: entry.decisionSpelling,
        reason: entry.reason,
      }),
    ),
  ];
}

/* ------------------------------------------------------------------------------------------- *
 * Ticking.
 * ------------------------------------------------------------------------------------------- */

/**
 * The operator's selection when this screen first draws: exactly what is stored.
 *
 * De-duplicated, because a stored set with a repeat exists — the D15 schema lane's compose is new
 * and rows written before it can carry one — and a repeat would tick a box twice and produce a
 * duplicate provenance row.
 */
export function initialSelection(features: PlanFeatures): string[] {
  return [...new Set(features.moduleSet)].sort();
}

/**
 * Tick or untick one module.
 *
 * THE TWO DIRECTIONS ARE NOT SYMMETRIC, AND THAT ASYMMETRY IS THE WHOLE RULE.
 *
 * ADDING refuses anything that is not a sellable offer, silently, by returning the selection
 * unchanged. A base tool and an unsellable module have no checkbox to add from, so reaching this
 * with either is already a bug — and the safe behaviour for a bug here is "nothing happened", never
 * "the customer gained a module whose capability pack does not exist".
 *
 * REMOVING is always permitted, whatever the module is. A customer can be holding an id this
 * deployment no longer sells (D15d moved `integrations` out of the sellable set and expects it back
 * later, so ids leave and re-enter that set by design), and while they do, `resolveForTenantRow`
 * refuses their entire resolution — they hold NOTHING. Refusing the removal was refusing the only
 * repair, from the one screen that tells the operator to perform it. The server accepts the repair;
 * `buildComposeRequest` builds it unchanged, because the resulting set no longer names the id.
 *
 * The result is sorted and de-duplicated, so the request built from it cannot carry a repeat: two
 * `{kind: 'module'}` origin rows for one capability is a real, reachable defect in the resolver's
 * provenance and this is the end that can stop it existing.
 */
export function toggleModule(
  selection: readonly string[],
  module: string,
  features: PlanFeatures,
): string[] {
  const next = new Set(selection);
  if (next.has(module)) {
    next.delete(module);
    return [...next].sort();
  }
  if (!features.offers.some((offer) => offer.module === module)) {
    return [...selection];
  }
  next.add(module);
  return [...next].sort();
}

/** What an operator changed, for the summary line above Save. Both sorted. */
export function selectionDelta(
  features: PlanFeatures,
  selection: readonly string[],
): { added: string[]; removed: string[] } {
  const stored = new Set(features.moduleSet);
  const chosen = new Set(selection);
  return {
    added: [...chosen].filter((module) => !stored.has(module)).sort(),
    removed: [...stored].filter((module) => !chosen.has(module)).sort(),
  };
}

/** True when the operator has changed nothing. Save is offered only when this is false. */
export function selectionIsUnchanged(
  features: PlanFeatures,
  selection: readonly string[],
): boolean {
  const delta = selectionDelta(features, selection);
  return delta.added.length === 0 && delta.removed.length === 0;
}

/* ------------------------------------------------------------------------------------------- *
 * Saving.
 * ------------------------------------------------------------------------------------------- */

/**
 * The compose body, as the BFF re-validates it.
 *
 * The same bounds the gateway's own DTO states, restated at this boundary for the reason every
 * bound in this repository is restated: a check that exists only in front of one door is not a
 * check. `.strict()` so an unrecognised key is a 400 rather than a silently dropped field — the
 * field most worth not dropping is `expectedModuleRevision`.
 *
 * AN EMPTY `moduleSet` IS LEGAL. A customer composed down to base tools and tier attributes is a
 * real customer, and D15's own examples include "Forensics+alerts and nothing else"; refusing `[]`
 * would make "sell them nothing extra" unexpressible.
 */
export const composeRequestSchema = z
  .object({
    moduleSet: z
      .array(
        z
          .string()
          .trim()
          .min(3)
          .max(128)
          .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/),
      )
      .max(64),
    expectedModuleRevision: z.number().int().nonnegative(),
  })
  .strict();

export type ComposeRequest = z.infer<typeof composeRequestSchema>;

/**
 * The request to send, or the reason there is none.
 *
 * THE SECOND FENCE, AND IT IS NOT BELT-AND-BRACES. The rows already give an unsellable module no
 * checkbox, so a selection containing one should be impossible — and "should be impossible" is
 * exactly the claim a review measured as false one layer down: `unsellableModules` and
 * `SELLABLE_MODULE_IDS` had ZERO production callers, so the fence the D15 schema lane documented did
 * not exist and every string in a module set reached the resolver ungated. The consequence is not a
 * mis-sold module: `deriveRoleSpecs` THROWS on a capability id with no pack, so one bad id fails
 * that customer's whole role bootstrap and they sign in holding nothing.
 *
 * So this refuses by name, from the operator's own selection, at the point of saving, whatever the
 * rows did — and it holds whether or not the server-side fence lands.
 *
 * `expectedModuleRevision` IS TAKEN FROM THE READ THAT PRODUCED THESE ROWS, never re-fetched. That
 * is the whole of the conflict story: it is a statement about what this operator was looking at when
 * they decided, and a value refreshed just before sending would agree with the server by
 * construction and defend nothing.
 */
export function buildComposeRequest(
  features: PlanFeatures,
  selection: readonly string[],
):
  | { ok: true; request: ComposeRequest }
  | { ok: false; reason: 'unsellable'; modules: string[] }
  | { ok: false; reason: 'unchanged' } {
  const sellable = new Set(features.offers.map((offer) => offer.module));
  const moduleSet = [...new Set(selection)].sort();
  const refused = moduleSet.filter((module) => !sellable.has(module));
  if (refused.length > 0) {
    return { ok: false, reason: 'unsellable', modules: refused };
  }
  /**
   * AN UNCHANGED SELECTION IS SENDABLE WHEN THE LAST CONVERGENCE FAILED, and this is the retry
   * affordance rather than a loosening of the no-op rule.
   *
   * `moduleAccessState: 'failed'` means the composition is stored and the customer's real
   * permissions were never brought in line with it — they cannot use what the screen says they have.
   * The remedy is another convergence, and the owner opens exactly one per compose, keyed on the
   * module revision. So re-sending the SAME set is not a no-op at all: it advances the revision and
   * enqueues a fresh convergence, which is the only thing that can repair it. Refusing it would
   * leave the operator reading "their access was not updated" beside a disabled button.
   *
   * It stays refused in every other state, where re-sending really would be a no-op that moved a
   * revision and threw away another operator's draft for nothing.
   */
  if (selectionIsUnchanged(features, moduleSet) && features.moduleAccessState !== 'failed') {
    return { ok: false, reason: 'unchanged' };
  }
  return {
    ok: true,
    request: { moduleSet, expectedModuleRevision: features.moduleRevision },
  };
}

/**
 * The owner's refusal codes this screen has a sentence for.
 *
 * A `Map` rather than a switch so an unknown code degrades to the status-level sentence rather than
 * to a blank — the same pattern the detail screen already uses for `tenancy_*` codes, and the reason
 * a machine token is never rendered to a human.
 */
export const COMPOSE_REFUSAL_MESSAGE_KEYS = new Map<string, string>([
  ['tenancy_module_not_sellable', 'refusedNotSellable'],
  ['tenancy_module_revision_conflict', 'refusedConflict'],
  ['tenancy_module_composition_not_legal', 'refusedLifecycle'],
  // The customer's SETUP never finished, so there is nothing to apply a composition to. Its own
  // sentence rather than the lifecycle one, because the remedy is different and it is actionable:
  // retry the setup. Sharing `refusedLifecycle` would tell an operator whose customer is repairable
  // the same thing it tells one whose customer is being deleted.
  ['tenancy_module_composition_setup_incomplete', 'refusedSetupIncomplete'],
  ['tenancy_tenant_not_found', 'refusedGone'],
  ['tenancy_invalid_request', 'refusedInvalid'],
]);

/**
 * Whether this answer means "somebody else saved first, go and look again".
 *
 * TRUE FOR EVERY `conflict`, not only for the ones carrying a code. A 409 on this route is the
 * revision fence, the lifecycle refusal or the dead-setup refusal, and the last two name their own
 * codes — so an uncoded 409 is a conflict whose code did not survive the hop, and re-reading is the
 * right thing to do about it either way. A re-read is free and shows the operator the truth;
 * assuming otherwise leaves them looking at a composition that is no longer real.
 *
 * The two coded refusals are excluded because a re-read tells the operator NOTHING they do not
 * already have: the composition did not move, and the sentence on screen already names the remedy.
 * Re-reading would redraw an unchanged screen and throw that sentence away.
 */
const CONFLICT_CODES_THAT_ARE_NOT_A_RACE = new Set([
  'tenancy_module_composition_not_legal',
  'tenancy_module_composition_setup_incomplete',
]);

export function conflictNeedsReread(
  outcome: { status: string; code?: string } | null | undefined,
): boolean {
  if (!outcome) return false;
  if (outcome.status === 'conflict') {
    return !CONFLICT_CODES_THAT_ARE_NOT_A_RACE.has(outcome.code ?? '');
  }
  return false;
}

/* ------------------------------------------------------------------------------------------- *
 * Provenance — "why does this customer have this".
 * ------------------------------------------------------------------------------------------- */

/**
 * One origin, reduced to a value that can be compared for equality.
 *
 * Exported because the de-duplication below is the interesting behaviour and a test needs to be able
 * to name what "the same reason" means.
 */
export function originIdentity(origin: CapabilityOrigin): string {
  switch (origin.kind) {
    case 'tier_attribute':
      return `tier_attribute:${origin.planId}`;
    case 'subscription':
      return `subscription:${origin.subscriptionId}`;
    case 'grant':
      return `grant:${origin.grantId}:${origin.expiresAt ?? 'perpetual'}`;
    default:
      return origin.kind;
  }
}

/**
 * The provenance list, with each distinct reason stated once.
 *
 * DE-DUPLICATION IS THE POINT OF THIS FUNCTION. A `moduleSet` carrying a repeated id produces two
 * identical `{kind: 'module'}` origin rows — measured as reachable in the resolver, where the
 * de-duplication is unpinned — and "because you bought it, and because you bought it" is not an
 * explanation, it is a bug rendered twice. The console shows one row per distinct reason.
 *
 * THE ORDER IS THE RESOLVER'S, deliberately preserved: base tools, then tier or subscription, then
 * modules, then grants — most durable first, so a reader who takes only the first reason takes the
 * one least likely to disappear. Sorting here would throw that away.
 *
 * IT IS NEVER RECOMPUTED FROM THE MODULE SET. The owner resolves; this displays. A browser-side
 * derivation would agree right up until a compliance hold removed a capability the customer's module
 * set still contains — which is the exact moment an operator needs the truth rather than a guess.
 */
export function capabilityProvenance(
  features: PlanFeatures,
): Array<{ capability: string; origins: CapabilityOrigin[] }> {
  return (features.capabilitySources ?? []).map((source) => {
    const seen = new Set<string>();
    const origins: CapabilityOrigin[] = [];
    for (const origin of source.origins) {
      const identity = originIdentity(origin);
      if (seen.has(identity)) continue;
      seen.add(identity);
      origins.push(origin);
    }
    return { capability: source.capability, origins };
  });
}

/**
 * What the provenance section says when there is no provenance.
 *
 * `unresolved` IS NOT `empty`, and the two must never share a sentence. An unresolved resolution
 * means this deployment could not work out what the customer can reach — an unconfigured plan
 * catalogue, or a catalogue revision that disagrees with the tenant — and the remedy is a
 * deployment change. An empty one would mean the customer can reach nothing, which is a statement
 * about the customer. The owner emits no capability list at all in the first case precisely so this
 * distinction survives the wire.
 */
export function provenanceState(
  features: PlanFeatures,
): { kind: 'ready' } | { kind: 'unresolved'; reason: string; fixableHere: boolean } {
  // PRESENCE, NEVER LENGTH, and the difference was a live defect this lane's own mutation sweep
  // caught rather than a subtlety. The owner emits `capabilitySources` if and only if the
  // resolution SUCCEEDED — absent together with `capabilities` when it did not. So an EMPTY array
  // is a resolved answer meaning "this customer can reach nothing", which a compliance hold can
  // genuinely produce, and reading it as unresolved told an operator "we could not work it out"
  // about an answer the product had worked out perfectly.
  //
  // Both sentences exist downstream (`whyNone` for the empty case), so the only thing that decides
  // which one the operator reads is this line.
  if (features.capabilitySources !== undefined) {
    return { kind: 'ready' };
  }
  const reason = features.unresolvedReason ?? 'resolver_input';
  return {
    kind: 'unresolved',
    reason,
    /**
     * `resolver_input` IS THE ONE AN OPERATOR CAN FIX ON THIS SCREEN, and that is why it is
     * separated from the rest rather than all of them sharing one apology.
     *
     * The owner refuses a resolution non-retryably when the composition on the aggregate names a
     * module this deployment cannot sell — so the ticks above this section ARE the remedy: untick
     * it and save. Every other source (`plan_catalogue`, a subscription, a hold) is a deployment or
     * a data problem nobody can touch from here.
     *
     * NEITHER OFFERS A RETRY. The owner marked this failure non-retryable in as many words, because
     * a composition does not become sellable by asking again — and a "try again" button on a
     * permanent refusal is how one bad value turns into eight saga attempts.
     */
    fixableHere: reason === 'resolver_input',
  };
}

/* ------------------------------------------------------------------------------------------- *
 * The unsaved edit, across a reload.
 * ------------------------------------------------------------------------------------------- */

/**
 * An edit an operator started and has not saved, as it is written down.
 *
 * `moduleRevision` rides with it because an edit is only meaningful against the composition it was
 * started from. Restored beside a NEWER read it is not "your unsaved work", it is a decision taken
 * about a state that no longer exists — see {@link restoreDraft}.
 */
export type ComposeDraft = { moduleSet: string[]; moduleRevision: number; at: string };

export type ComposeDrafts = Record<string, ComposeDraft>;

const draftSchema = z.object({
  moduleSet: z.array(z.string().min(1)).max(64),
  moduleRevision: z.number().int().nonnegative(),
  at: z.string().min(1),
});

/**
 * Parses the stored drafts, and yields `{}` for anything it does not recognise.
 *
 * Mirrors `hydrateApprovalNotices` next door and for the same reasons: the store is caller-writable
 * (it is the browser's own session storage), so its contents are parsed rather than trusted, and a
 * corrupt store degrades to "no drafts" rather than throwing inside a render.
 */
export function hydrateComposeDrafts(raw: string | null): ComposeDrafts {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const drafts: ComposeDrafts = {};
  for (const [tenantId, value] of Object.entries(parsed as Record<string, unknown>)) {
    const draft = draftSchema.safeParse(value);
    // De-duplicated on the way IN as well as on the way out: a draft is replayed straight into the
    // save path, so a repeat surviving a round trip through storage would rebuild the duplicate the
    // ticking code exists to prevent.
    if (draft.success) {
      drafts[tenantId] = { ...draft.data, moduleSet: [...new Set(draft.data.moduleSet)].sort() };
    }
  }
  return drafts;
}

/**
 * The selection to draw: the operator's unsaved edit when it is still about this composition,
 * otherwise what is stored.
 *
 * A DRAFT TAKEN AGAINST AN OLDER REVISION IS DISCARDED, and it is reported as discarded rather than
 * dropped quietly. The alternative — restoring it anyway — hands the operator their old ticks over
 * somebody else's saved composition, and the first thing they would do is press Save and undo a
 * change they never saw. Telling them "this moved while you were away, here is the current state" is
 * the only honest option, and it is the same rule the compose's own revision fence applies one hop
 * down.
 */
export function restoreDraft(
  features: PlanFeatures,
  draft: ComposeDraft | undefined,
): { selection: string[]; restored: boolean; discarded: boolean } {
  if (!draft) {
    return { selection: initialSelection(features), restored: false, discarded: false };
  }
  if (draft.moduleRevision !== features.moduleRevision) {
    return { selection: initialSelection(features), restored: false, discarded: true };
  }
  return {
    selection: [...new Set(draft.moduleSet)].sort(),
    restored: true,
    discarded: false,
  };
}

/**
 * WAITING FOR THE CUSTOMER'S ACCESS TO CATCH UP, WHICH THE SCREEN NEVER DID.
 *
 * `moduleAccessState` is a snapshot: `applying` means the role repair this composition opened has
 * not settled YET. Both places the screen showed it -- the read banner and the accepted-write
 * notice -- rendered that snapshot once and nothing ever asked again, so a spinner that appeared
 * stayed on screen until the operator reloaded the page. Measured on the cell: the repair for the
 * owner's save reached SUCCEEDED four seconds after he pressed the button, and he watched two
 * spinners that had already finished. The work was done; the screen had no way to find out.
 *
 * Deliberately a plain delay ladder rather than a fixed interval: convergence is normally seconds,
 * so the first checks are close together and the last are far apart, which answers fast in the
 * common case without hammering the gateway on a repair that has genuinely stalled. The ladder is
 * FINITE on purpose -- when it runs out the caller keeps whatever the last read said, which for a
 * stalled repair is still `applying`, and `applying` is the honest answer. Turning "we stopped
 * looking" into `failed` would raise an alarm about a repair that may yet succeed, and the same
 * value is exactly what the next page load will show.
 *
 * `read` and `sleep` are injected so this is testable without a network or a clock: `apps/web`'s
 * jest cannot import a `.tsx` at all, so a poller written inside the component would be a poller
 * nothing could test. That is the same reason every other decision in this area lives in this file.
 */
export const MODULE_ACCESS_POLL_DELAYS_MS: readonly number[] = [
  1_000, 2_000, 3_000, 5_000, 8_000, 13_000, 21_000,
];

export function moduleAccessHasSettled(features: PlanFeatures | null | undefined): boolean {
  return features?.moduleAccessState !== 'applying';
}

export async function pollModuleAccess(
  initial: PlanFeatures,
  deps: {
    read: () => Promise<PlanFeatures | null>;
    sleep: (ms: number) => Promise<void>;
    cancelled?: () => boolean;
    delays?: readonly number[];
  },
): Promise<PlanFeatures> {
  if (moduleAccessHasSettled(initial)) return initial;
  let latest = initial;
  for (const delay of deps.delays ?? MODULE_ACCESS_POLL_DELAYS_MS) {
    if (deps.cancelled?.()) return latest;
    await deps.sleep(delay);
    if (deps.cancelled?.()) return latest;
    // A read that FAILS is not a convergence signal in either direction. Keeping the last good
    // answer and continuing means one bad response cannot turn a converging repair into a stuck
    // spinner, nor a stuck one into a false "done".
    const next = await deps.read().catch(() => null);
    if (!next) continue;
    latest = next;
    if (moduleAccessHasSettled(latest)) return latest;
  }
  return latest;
}

import { BASE_TOOL_CAPABILITIES } from '@veyviz/contracts';
// By path, not the `@veyviz/shared` barrel — same reason `tenant-role-bootstrap.service.ts` gives:
// that barrel is `export *` CommonJS, so one symbol loads all 46 modules.
import {
  CAPABILITY_PACK_CATALOG,
  isHumanCapabilityPack,
} from '@veyviz/shared/dist/domain/capability-pack-catalog';

/**
 * WHAT A MODULE IS, IN THIS DEPLOYMENT'S VOCABULARY. Owner decision D15, 2026-08-19: modules are
 * sellable feature packs, à-la-carte on any tier, and their keys "map 1:1 onto the existing
 * capability-pack catalog". So there is no module registry to maintain — a module IS a capability
 * pack, and this file only has to say which packs are sellable.
 *
 * WHY THIS LIVES IN `services/tenancy` AND NOT IN `libs/contracts`. The resolver needs the module
 * SET; only the writer needs to know which ids are real. `libs/contracts` declares no dependency on
 * `@veyviz/shared` (its package.json lists `zod` alone), so `resolveEntitlementSnapshot` physically
 * cannot check a module id against the pack catalogue. `services/tenancy` depends on both, and it
 * owns the tenant aggregate the composition is written to.
 *
 * WHERE THE CHECK ACTUALLY RUNS, stated as what ships rather than as what was intended. The first
 * draft of this header said tenancy "refuses a module id that is not a sellable pack at the WRITE",
 * and `libs/contracts/src/billing-entitlements.ts` repeated it. IT DID NOT. There is no operator
 * write path yet — D15's "Plan & Features" console screen is `mtp/console-plan-features`, unmerged
 * as this is written — so the sentence described a fence with no door, which is this repository's
 * recorded recurring defect: a comment asserting the opposite of what ships.
 *
 * Both writes that exist take their set from `D15_MIGRATION_MODULE_SETS`, a frozen constant that
 * `tenant-modules.spec.ts` and `tools/deploy/tenancy-plan-catalogue.test.mjs` both assert is
 * entirely sellable, so neither can write an unknown id. `unsellableModules` is enforced instead at
 * the READ, in `EntitlementResolutionService.resolve`, as a NAMED refusal rather than a silent
 * subtraction. That distinction is what makes the read an acceptable place for it: dropping the id
 * quietly IS "a customer losing screens with nobody to tell"; refusing by name is the opposite, and
 * without it the unknown id reaches IAM's `deriveRoleSpecs`, which throws `capabilityUnknown` and
 * fails the tenant's ENTIRE role bootstrap under a code that names no module.
 *
 * THE CONSOLE LANE MUST CALL IT AT ITS WRITE TOO, and that is not redundancy: the read refusal is a
 * fault an operator meets later on a saga, while a write refusal is a message on the screen where
 * the id was typed.
 */

/**
 * A pack that EXISTS and still may not be sold, because there is no product around it.
 *
 * OWNER DECISION D15d, 2026-08-20 ("do as per recommendation"): "API access" — the `integrations`
 * pack — is NOT a sellable module until it is a real product surface. The ruling is a measurement
 * rather than a preference, and the measurement is the reason this is a NAMED subtraction where the
 * other two are structural: `isHumanCapabilityPack` and `BASE_TOOL_CAPABILITIES` can be read off the
 * catalogue, and "there is no screen for this" cannot.
 *
 * WHAT WAS MEASURED, from D15d verbatim: `integrations` is `metadataOnly: true` with `menuIds: []`,
 * granting `integrations.subscriptions.read|write` and `integrations.webhooks.deliver`. With D9's
 * closed event list that makes the thing on offer outbound-only (no read API at all — "list my
 * cameras" has no door), narrow (alerts never travel this path; they reach PEOPLE), and screenless
 * (a customer granted it sees nothing new and cannot enter their own destination address).
 *
 * IT IS DEFERRED, NOT WITHDRAWN. D15d: it returns to this list when a customer-facing screen to
 * register a destination exists, a documented event catalogue exists, and the read-API question is
 * answered. Deleting the entry rather than subtracting it here is what brings it back.
 *
 * WHY IT IS NOT SIMPLY OMITTED: D15d rules it "the same principle as `operations-ledger` ... refused
 * by name rather than silently offered". An operator who was told the plan includes API access must
 * read why it is not on the screen, or the screen is the second place that promise goes missing.
 */
export const DEFERRED_MODULE_IDS: readonly string[] = Object.freeze(['integrations']);

/**
 * SELLABLE = a human capability pack that is not a base tool and is not deferred.
 *
 * DERIVED, never listed. A hand-kept list of five ids goes stale the day a pack is added and then
 * refuses a module the console is already offering. Two of the three subtractions are structural:
 *  - `isHumanCapabilityPack` drops `external-ingest`, whose keys belong to device and service-client
 *    identities. `AGENTS.md` forbids a user credential standing in for a device; a machine pack sold
 *    to a customer as a feature would put `lpr.recognitions.ingest` on a person's role.
 *  - `BASE_TOOL_CAPABILITIES` drops the D15b base tools. A base tool is not sellable BECAUSE
 *    everybody already has it: offering `site-topology` as a module implies a customer who did not
 *    buy it does not have it, which D15b calls a defect rather than a tier.
 *
 * WHAT THIS YIELDS TODAY: `analytics`, `lnpr`, `watchlist`, `forensics`, `reports`.
 *
 * CORRECTED 2026-08-20: this line used to name `integrations` first. Owner decision D15d took it
 * out, and the line is rewritten rather than left for a reader to re-derive.
 *
 * D15 names five modules — `analytics`, `lpr`, `watchlist`, `forensics`, `operations-ledger` — and
 * the two lists differ in three ways that are recorded rather than reconciled by guessing:
 *  - `lpr` is spelled `lnpr` here, because that is the capability-pack id and D15 says the mapping
 *    is 1:1 onto the pack catalogue. The product's own screens are `/lnpr`.
 *  - `operations-ledger` IS NOT SELLABLE, because no such capability pack exists. The pack
 *    catalogue's own header names "the whole Operations Ledger family (9 gateway keys)" as granted
 *    by no pack and calls that an owner decision. Composing it is refused here by name until the
 *    pack is written; refusing an unknown id is exactly what this list is for.
 *  - `reports` is sellable here but seeded as a TIER attribute on `business`, because D15's layer 1
 *    names "scheduled reports" among the tier's own capacity/service-level attributes. Being
 *    sellable is not being sold.
 *  - `integrations` WAS in this list and is now subtracted by name — see `DEFERRED_MODULE_IDS`. It
 *    stays a `business` tier attribute; what D15d withdraws is offering it as a MODULE.
 *
 * CORRECTED 2026-08-20: the paragraph above used to say this list yields `integrations`. Owner
 * decision D15d took it out, and the line is rewritten rather than left to be re-derived.
 */
export const SELLABLE_MODULE_IDS: readonly string[] = Object.freeze(
  CAPABILITY_PACK_CATALOG.filter(
    (pack) =>
      isHumanCapabilityPack(pack) &&
      !(BASE_TOOL_CAPABILITIES as readonly string[]).includes(pack.id) &&
      !DEFERRED_MODULE_IDS.includes(pack.id),
  ).map((pack) => pack.id),
);

/**
 * The module ids in `moduleSet` that this deployment cannot sell, in the order given. Empty means
 * the composition is admissible.
 *
 * Returns the offenders rather than a boolean so a refusal can name them: "operations-ledger is not
 * a sellable module" is actionable and "invalid module set" is not.
 */
export function unsellableModules(moduleSet: readonly string[]): string[] {
  return moduleSet.filter((module) => !SELLABLE_MODULE_IDS.includes(module));
}

/**
 * THE D15 MIGRATION TABLE — what each pre-D15 plan's implicit tier features become as an explicit
 * per-customer composition.
 *
 * WHY IT IS A FROZEN TABLE AND NOT A DERIVATION. The information the migration needs is what each
 * plan USED to grant, and this change is what removes that information from the catalogue: the same
 * commit moves `analytics`/`watchlist`/`lnpr` off the seeded plans, because leaving them there
 * would leave the tier gating features, which is the thing D15 forbids. A derivation reading the
 * post-change catalogue would compute an empty module set and take working screens off every
 * existing customer. So the pre-change lists are recorded here, verbatim, with the catalogue
 * revision they were read at.
 *
 * THE LISTS, taken from `deploy/config/environments/veyviz-staging.json` at `catalogueRevision: 1`
 * before this commit edited it:
 *   starter  = platform-core dashboard alerts live-video recordings site-topology
 *              watchlist analytics admin-iam
 *   business = the same, plus lnpr reports integrations
 * Subtract the D15b base tools and the capabilities that stay as tier attributes and what is left
 * is below. The property that makes this migration safe is stated as an equality rather than a
 * hope: for every existing tenant, base tools ∪ new tier attributes ∪ migrated module set is
 * EXACTLY the old capability list, so no customer gains or loses a single screen on the day this
 * ships. `tenancy-plan-catalogue.test.mjs` asserts that equality against the seeded catalogue.
 *
 * A PLAN NOT IN THIS TABLE IS NOT MIGRATED — the row is skipped entirely, leaving `moduleSet`
 * absent rather than empty. Absent means "nobody has composed this customer yet"; empty means "an
 * operator composed them down to nothing". Writing `[]` for a negotiated plan this table has never
 * heard of would silently strip a customer of everything they bought and record it as a decision.
 *
 * A PLAIN `as const` LITERAL, not `Object.freeze`, and the shape is load-bearing rather than
 * stylistic: `tools/deploy/tenancy-plan-catalogue.test.mjs` slices this literal out of the source
 * and evaluates it, because `tools/` cannot import TypeScript. It uses the same anchors it already
 * uses on the capability-pack catalogue, so the declaration has to close the same way — and a
 * `Object.freeze({...})` wrapper is reformatted by prettier into a shape those anchors miss.
 */
export const D15_MIGRATION_MODULE_SETS = {
  starter: ['analytics', 'watchlist'],
  business: ['analytics', 'watchlist', 'lnpr'],
} as const satisfies Record<string, readonly string[]>;

/**
 * The catalogue revision the lists above were read at. Recorded on every migrated tenant row.
 *
 * REVISION 1 HAS TWO CONTENTS, AND THAT IS DELIBERATE RATHER THAN AN OVERSIGHT. This same commit
 * rewrote `deploy/config/environments/veyviz-staging.json` in place — nine capabilities off
 * `starter`, ten off `business` — and LEFT `catalogueRevision` at 1. `tenancy.service.ts`'s own
 * `planRevision` comment says that shape "re-prices and re-entitles every existing tenant on the
 * plan with nothing recording that it happened", so the default reading of this edit is a defect.
 *
 * IT IS NOT ONE HERE, for one measured reason and nothing weaker: the rewrite CONSERVES every
 * existing customer's resolved capability set exactly. Base tools ∪ new tier attributes ∪ migrated
 * module set is byte-for-byte the old list, asserted per plan in
 * `tools/deploy/tenancy-plan-catalogue.test.mjs`. Nobody is re-entitled, so there is nothing for a
 * new revision to record — and during the rolling upgrade an old pod (revision 1, old contents) and
 * a new pod (revision 1, new contents) answer the same question with the same capability set, which
 * is the property `catalogueRevision` exists to protect.
 *
 * BUMPING IT WOULD BE STRICTLY WORSE, which is why it was not done: every existing tenant carries
 * `planRevision: 1`, and `EntitlementResolutionService` refuses any tenant whose stamp disagrees
 * with the catalogue on the answering pod. A bump strands every one of them at
 * `iam_entitlement_plan_catalogue_not_configured` with no migration to move the stamp.
 *
 * WHAT KEEPS THIS HONEST rather than a note somebody stops reading: the catalogue gate pins this
 * constant to the `catalogueRevision` actually seeded. So the day the seeded revision does move —
 * for a change that does NOT conserve — this table's source revision has to be revisited in the
 * same commit, and the gate says so by name.
 */
export const D15_MIGRATION_SOURCE_CATALOGUE_REVISION = 1;

/**
 * How a tenant's `moduleSet` came to hold what it holds. Written on the row beside the set itself,
 * because D15 requires the migration to be "recorded, reviewable, per-tenant, never silent" and a
 * bare array cannot tell an operator whether a customer chose their modules or inherited them.
 *
 * `plan_default` is the THIRD value and it exists because the other two are both lies about a
 * customer created after D15 shipped. `d15_tier_migration` would claim a customer who never had
 * implicit tier features inherited them; `operator_composed` would claim somebody chose this set on
 * a screen that does not exist yet. What actually happened is that the create took the plan's
 * default composition from `D15_MIGRATION_MODULE_SETS` because nobody has composed them, and an
 * operator looking at that row needs to know it is a default waiting to be replaced — not a sale.
 */
export const TENANT_MODULE_SET_ORIGINS = [
  'd15_tier_migration',
  'plan_default',
  'operator_composed',
] as const;

export type TenantModuleSetOrigin = (typeof TENANT_MODULE_SET_ORIGINS)[number];

/**
 * THE THREE ORIGINS AS TYPED CONSTANTS, AND EVERY WRITE SITE MUST USE ONE. This is not tidiness —
 * it is the only thing binding this list to the writes that depend on it.
 *
 * MEASURED, WHICH IS WHY THEY EXIST. Deleting `'plan_default'` from the array above left the whole
 * tenancy suite GREEN at 570/570 and `tsc` at exit 0, while that array IS the Mongoose enum on
 * `moduleSetOrigin` (`tenant.model.ts`, `@Prop({ enum: [...TENANT_MODULE_SET_ORIGINS] })`). Driven
 * against a real Mongoose document, the same edit made `validateSync` report
 * "`plan_default` is not a valid enum value for path `moduleSetOrigin`" on the CREATE path — every
 * customer create throwing, against a control of no error at all for a legal value.
 *
 * WHY THE COMPILER MISSED IT. The create's write sits inside a conditional spread —
 * `...(defaultModuleSet ? { moduleSetOrigin: 'plan_default' } : {})` — which widens the literal to
 * `string` before anything checks it against the union. `d15_tier_migration` is the weaker twin:
 * it is written by `updateOne`, where Mongoose runs no validators by default, so it would not even
 * throw — it would persist a value the schema forbids and nothing would say so.
 *
 * Annotating each constant `: TenantModuleSetOrigin` makes the compiler the gate ON THIS ARRAY:
 * remove a member and this file stops compiling, which is the tenancy suite's first step.
 *
 * IT IS NOT A GATE ON THE WRITE SITES, and this sentence used to be wider than what it covered.
 * MEASURED: replacing the constant with a bare wrong literal at each of the three write sites —
 * `tenancy.service.ts`'s boot sweep, its mint and its adopt — compiled CLEAN, `tsc --noEmit` exit 0,
 * individually at all three. Nothing in an `updateOne` payload or a conditional spread is compared
 * against this union unless something names the union. So each write site binds its payload to a
 * `Pick<TenantEntity, 'moduleSet' | 'moduleRevision' | 'moduleSetOrigin'>` and the literal is checked
 * where it is written. Without that, `updateOne`'s validator-free write persists an origin the schema
 * enum forbids and an operator reads a provenance the enum rejects.
 */
export const D15_TIER_MIGRATION_ORIGIN: TenantModuleSetOrigin = 'd15_tier_migration';
export const PLAN_DEFAULT_ORIGIN: TenantModuleSetOrigin = 'plan_default';
export const OPERATOR_COMPOSED_ORIGIN: TenantModuleSetOrigin = 'operator_composed';

/**
 * The composition a tenant on `planId` gets when nobody has composed them, or `undefined` when this
 * table has no entry for that plan and the row must be left alone.
 *
 * TWO CALLERS, ONE TABLE, AND THE SECOND ONE IS WHY ROUND 1 CARRIED A HIGH. The boot migration uses
 * it for tenants that predate D15; `mintOrAdoptDraft` uses it at CREATE so a customer made after
 * D15 gets the same composition at the door. Without the second caller a new `business` customer
 * resolved 9 capabilities instead of 12, `deriveRoleSpecs` built `prod.admin` without Analytics,
 * Number-plate or Watchlist, and the boot sweep later wrote the modules in with no role repair
 * behind it — snapshot and Keycloak roles diverged permanently, with no screen to fix it.
 *
 * AN OWN-PROPERTY CHECK, NOT A PLAIN INDEX. `D15_MIGRATION_MODULE_SETS` is an object literal, so
 * `migratedModuleSetFor('constructor')` used to return a FUNCTION off the prototype chain, and
 * `[...moduleSet]` on a function throws. A plan id is operator-typed and this is one word.
 * `hasOwnProperty.call` rather than `Object.hasOwn` because this package's `lib` target predates
 * it — the same form `testing/fake-mongo.ts` uses, and for the same reason.
 */
export function migratedModuleSetFor(planId: string): readonly string[] | undefined {
  if (!Object.prototype.hasOwnProperty.call(D15_MIGRATION_MODULE_SETS, planId)) return undefined;
  return (D15_MIGRATION_MODULE_SETS as Record<string, readonly string[]>)[planId];
}

/**
 * WHY A MODULE THIS DEPLOYMENT NAMES CANNOT BE SOLD. Two reasons, and they are two because the
 * remedies are two.
 *
 * `no_capability_pack` — nothing on this deployment grants it. `operations-ledger` is the case: the
 * pack catalogue's own header names its nine gateway keys as granted by no pack. Composing it is not
 * merely a sale of nothing; the id reaches IAM's `deriveRoleSpecs`, which THROWS `capabilityUnknown`
 * and fails that tenant's ENTIRE role bootstrap. One bad module id costs the customer their sign-in,
 * not one feature. The remedy is to write the pack.
 *
 * `no_product_surface` — the pack exists and grants real keys, and there is no product around it.
 * `integrations` is the case, ruled by D15d. The remedy is a screen, an event catalogue and a
 * decision about a read API, none of which is code this file can wait for.
 */
export type UnsellableReason = 'no_capability_pack' | 'no_product_surface';

/**
 * THE MODULES THIS PLATFORM HAS NAMED AS SELLABLE IN A DECISION, in the decision's own spelling.
 *
 * IT EXISTS SO THAT A MODULE THIS PLATFORM CANNOT SELL IS REFUSED BY NAME RATHER THAN BEING
 * SILENTLY ABSENT. `SELLABLE_MODULE_IDS` is derived, so a module the owner named but nobody built
 * simply does not appear in it — and a console rendering that derived list alone would show an
 * operator four tick boxes and no hint that the things they were promised are missing. That is the
 * difference between "we do not sell it" and "we forgot", and D15d rules explicitly for the first:
 * "refused by name rather than silently offered".
 *
 * `lpr` is spelled with the pack id it maps onto (`lnpr`), because D15 says the mapping is 1:1 onto
 * the pack catalogue and the product's own screens are `/lnpr`. `api-access` is D15/BILL-001's own
 * words for `integrations`. Both spellings are kept beside the id so the console can show the name
 * the operator was given rather than the one the code uses.
 */
export const D15_NAMED_MODULES: ReadonlyArray<{ module: string; decisionSpelling: string }> =
  Object.freeze([
    { module: 'analytics', decisionSpelling: 'analytics' },
    { module: 'lnpr', decisionSpelling: 'lpr' },
    { module: 'watchlist', decisionSpelling: 'watchlist' },
    { module: 'forensics', decisionSpelling: 'forensics' },
    { module: 'operations-ledger', decisionSpelling: 'operations-ledger' },
    // D15 layer 2 and BILL-001's `business` row both promise this one. D15d takes it off the screen
    // and says so out loud; the row is what says so.
    { module: 'integrations', decisionSpelling: 'api-access' },
  ]);

/**
 * Every module a decision names that this deployment cannot compose, with the reason, in decision
 * order. Empty when everything named can be sold.
 *
 * DERIVED against `SELLABLE_MODULE_IDS` rather than listed, so the day somebody writes the
 * Operations Ledger pack — or D15d's three missing pieces land and `integrations` leaves
 * `DEFERRED_MODULE_IDS` — this list shrinks itself and the console stops saying those modules are
 * unavailable. A hand-kept list would keep saying it.
 *
 * The REASON is derived too: a named id that is a deferred pack is a product gap, and one that is
 * not in the pack catalogue at all is a missing pack. Deriving it is what keeps the two sentences
 * from swapping when one of the lists changes.
 */
export function unsellableNamedModules(): Array<{
  module: string;
  decisionSpelling: string;
  reason: UnsellableReason;
}> {
  return D15_NAMED_MODULES.filter((named) => !SELLABLE_MODULE_IDS.includes(named.module)).map(
    (named) => ({
      ...named,
      reason: DEFERRED_MODULE_IDS.includes(named.module)
        ? ('no_product_surface' as const)
        : ('no_capability_pack' as const),
    }),
  );
}

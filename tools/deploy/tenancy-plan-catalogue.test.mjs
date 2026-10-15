import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

const stagingValuesPath = 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml';
const sourceConfigMapPath = 'deploy/k8s/base/platform-core/tenancy/configmap.yaml';
const bindingManifestPath = 'deploy/k8s/base/platform-core/config-secret-bindings.yaml';
const capabilityPackCatalogPath = 'libs/shared/src/domain/capability-pack-catalog.ts';
const billingEntitlementsPath = 'libs/contracts/src/billing-entitlements.ts';
const tenantModulesPath = 'services/tenancy/src/entitlements/tenant-modules.ts';
const tenantOperationEnginePath = 'services/tenancy/src/tenant-operation.engine.ts';
const accessControlPath = 'apps/web/lib/access-control.ts';
const runtimeBundlePaths = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
];

/** Where BILL-001's pay-only sign-in has to be able to land. */
const PAY_TO_RESTORE_ROUTE = '/billing';

/**
 * WHY THIS FILE RESTATES THE SCHEMA INSTEAD OF IMPORTING `planCatalogueSchema`.
 *
 * The obvious version imports the zod schema straight from
 * `libs/contracts/src/billing-entitlements.ts`. It was written that way first and it is wrong,
 * three separate ways, and each one is enough on its own:
 *
 *  1. It only runs on a host whose Node strips types. This repository declares
 *     `engines.node >= 20.10.0`, and type stripping does not exist before Node 22.6, so on the
 *     declared floor the import throws `ERR_UNKNOWN_FILE_EXTENSION` and this whole file drops out
 *     of `deploy:config:test` -- a gate that reports success by not running.
 *  2. Importing the built `@veyviz/contracts` entry the way a service does is not available here:
 *     `tools/` is not a workspace package, the root manifest declares no `@veyviz/*` dependency,
 *     so `@veyviz/contracts` does not resolve from this file at all.
 *  3. Making it resolve would mean building `libs/contracts` before `deploy:config:test`. That
 *     gate is a bare `node --test` list today and must stay runnable on a checkout with no
 *     workspace build; a deploy-config gate that needs a TypeScript build to start is a gate that
 *     will be skipped.
 *
 * So the shape is asserted field by field below. KEEP IN SYNC with `planCatalogueEntrySchema` in
 * `libs/contracts/src/billing-entitlements.ts`; this mirror is deliberately narrower than the
 * schema only in that it never has to *accept* anything -- it exists to refuse a catalogue the
 * tenancy service would refuse at boot.
 */
const PLAN_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const ENTITLEMENT_KEY_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;

function assertExactKeys(value, keys, where) {
  assert.ok(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    `${where} must be an object`,
  );
  assert.deepEqual(
    Object.keys(value).sort(),
    [...keys].sort(),
    `${where} must carry exactly the schema's keys and no others`,
  );
}

function assertPositiveInteger(value, where) {
  assert.ok(Number.isSafeInteger(value) && value > 0, `${where} must be a positive integer`);
}

function assertNonNegativeInteger(value, where) {
  assert.ok(Number.isSafeInteger(value) && value >= 0, `${where} must be a non-negative integer`);
}

function assertNonEmptyString(value, where) {
  assert.equal(typeof value, 'string', `${where} must be a string`);
  assert.ok(value.trim().length > 0, `${where} must not be blank`);
}

function assertCameraHours(hours, where) {
  assert.ok(
    hours !== null && typeof hours === 'object',
    `${where} must be a camera-hours allowance`,
  );
  assert.ok(
    hours.kind === 'capped' || hours.kind === 'unlimited',
    `${where}.kind must be capped or unlimited`,
  );
  assertExactKeys(
    hours,
    hours.kind === 'capped' ? ['kind', 'hours', 'window'] : ['kind', 'window'],
    where,
  );
  if (hours.kind === 'capped') {
    assert.ok(
      Number.isFinite(hours.hours) && hours.hours >= 0,
      `${where}.hours must be a finite non-negative number`,
    );
  }
  assertExactKeys(hours.window, ['unit', 'count'], `${where}.window`);
  assert.ok(
    ['day', 'month', 'year'].includes(hours.window.unit),
    `${where}.window.unit must be day, month or year`,
  );
  assertPositiveInteger(hours.window.count, `${where}.window.count`);
}

function assertEntitlementSet(set, where) {
  assertExactKeys(set, ['capabilities', 'cameraHours'], where);
  assert.ok(Array.isArray(set.capabilities), `${where}.capabilities must be an array`);
  set.capabilities.forEach((capability, index) => {
    assertNonEmptyString(capability, `${where}.capabilities[${index}]`);
    assert.match(
      capability,
      ENTITLEMENT_KEY_PATTERN,
      `${where}.capabilities[${index}] must be a slug`,
    );
  });
  assertCameraHours(set.cameraHours, `${where}.cameraHours`);
}

function assertPlanShape(plan, where) {
  assertExactKeys(
    plan,
    [
      'planId',
      'catalogueRevision',
      'displayName',
      'entitlements',
      'commercialTerms',
      'renewalFailurePolicy',
    ],
    where,
  );
  assertNonEmptyString(plan.planId, `${where}.planId`);
  assert.match(plan.planId, PLAN_ID_PATTERN, `${where}.planId must be a slug`);
  assert.ok(
    plan.planId.length >= 3 && plan.planId.length <= 64,
    `${where}.planId must be 3..64 characters`,
  );
  assertPositiveInteger(plan.catalogueRevision, `${where}.catalogueRevision`);
  assertNonEmptyString(plan.displayName, `${where}.displayName`);
  assertEntitlementSet(plan.entitlements, `${where}.entitlements`);

  const terms = plan.commercialTerms;
  assertExactKeys(
    terms,
    // `amountBasis` is optional in the schema and required on `yearly` -- see the cadence rule at
    // the foot of this function.
    terms.amountBasis === undefined
      ? ['billingCadence', 'amountMinor', 'currency', 'gstInvoicing']
      : ['billingCadence', 'amountMinor', 'amountBasis', 'currency', 'gstInvoicing'],
    `${where}.commercialTerms`,
  );
  assert.ok(
    ['none', 'monthly', 'yearly'].includes(terms.billingCadence),
    `${where}.commercialTerms.billingCadence must be none, monthly or yearly`,
  );
  assertNonNegativeInteger(terms.amountMinor, `${where}.commercialTerms.amountMinor`);
  assert.ok(
    ['INR', 'USD'].includes(terms.currency),
    `${where}.commercialTerms.currency must be INR or USD`,
  );
  assertExactKeys(
    terms.gstInvoicing,
    ['treatment', 'rateBasisPoints', 'invoicePolicyRef'],
    `${where}.commercialTerms.gstInvoicing`,
  );
  assert.ok(
    ['inclusive', 'exclusive', 'not_applicable'].includes(terms.gstInvoicing.treatment),
    `${where}.commercialTerms.gstInvoicing.treatment must be inclusive, exclusive or not_applicable`,
  );
  assertNonNegativeInteger(
    terms.gstInvoicing.rateBasisPoints,
    `${where}.commercialTerms.gstInvoicing.rateBasisPoints`,
  );
  assertNonEmptyString(
    terms.gstInvoicing.invoicePolicyRef,
    `${where}.commercialTerms.gstInvoicing.invoicePolicyRef`,
  );

  const policy = plan.renewalFailurePolicy;
  assertExactKeys(
    policy,
    ['resolution', 'gracePeriodHours', 'degradationWindowHours', 'degradedEntitlements'],
    `${where}.renewalFailurePolicy`,
  );
  assert.equal(
    policy.resolution,
    'captured_for_later_billing_lifecycle_lane',
    `${where}.renewalFailurePolicy.resolution must be the literal the schema pins`,
  );
  assert.ok(
    Number.isFinite(policy.gracePeriodHours) && policy.gracePeriodHours >= 0,
    `${where}.renewalFailurePolicy.gracePeriodHours must be finite and non-negative`,
  );
  assert.ok(
    Number.isFinite(policy.degradationWindowHours) && policy.degradationWindowHours >= 0,
    `${where}.renewalFailurePolicy.degradationWindowHours must be finite and non-negative`,
  );
  assertEntitlementSet(
    policy.degradedEntitlements,
    `${where}.renewalFailurePolicy.degradedEntitlements`,
  );

  // planCatalogueEntrySchema's superRefine: a plan nobody is billed for cannot hand out
  // uncapped camera-hours.
  if (terms.billingCadence === 'none') {
    assert.equal(
      plan.entitlements.cameraHours.kind,
      'capped',
      `${where}: billing cadence none requires capped camera-hours`,
    );
  }

  // The schema types `amountBasis` as `z.literal('monthly_floor').optional()`, so the literal is
  // pinned on EVERY cadence and only the requirement is yearly-only. Checking the literal solely
  // under `yearly` would pass a monthly plan carrying `amountBasis: 'yearly_total'` through this
  // gate green and leave tenancy to refuse the catalogue at startup -- a configuration gate that
  // says yes to a catalogue the product then says no to costs the customer their access.
  if (terms.amountBasis !== undefined) {
    assert.equal(
      terms.amountBasis,
      'monthly_floor',
      `${where}: amountBasis, when present, must be the literal 'monthly_floor'`,
    );
  }

  // planCatalogueEntrySchema's superRefine: `amountMinor` is a MONTHLY floor on every cadence, so a
  // yearly plan carrying 50000 bills 5,000 rupees a year. On `yearly` that number has a second
  // plausible reading -- the year's price -- and the two differ by 10x, so the plan has to say
  // which and the only thing it may say is the rule.
  if (terms.billingCadence === 'yearly') {
    assert.equal(
      terms.amountBasis,
      'monthly_floor',
      `${where}: a yearly plan must declare amountBasis 'monthly_floor'; amountMinor is the MONTHLY floor`,
    );
  }

  // planCatalogueEntrySchema's superRefine: lapsing must never GAIN a customer anything. Both
  // halves are checked because the pack ids alone cannot see camera-hours.
  //
  // The base tools count as "what they had" (D15b), exactly as the schema now does: under D15 the
  // plan list carries tier attributes only, so comparing against it alone would refuse the
  // `platform-core` degradation BILL-001 requires and every seeded plan uses. A MODULE id here is
  // in neither set and is still refused, which is the rule this check was written for.
  const granted = new Set([...readBaseToolCapabilities(), ...plan.entitlements.capabilities]);
  for (const capability of plan.renewalFailurePolicy.degradedEntitlements.capabilities) {
    assert.ok(
      granted.has(capability),
      `${where}: degraded capability "${capability}" is absent from the plan -- lapsing must not grant it`,
    );
  }
  const activeHours = plan.entitlements.cameraHours;
  const degradedHours = plan.renewalFailurePolicy.degradedEntitlements.cameraHours;
  if (activeHours.kind === 'capped') {
    assert.equal(
      degradedHours.kind,
      'capped',
      `${where}: degraded camera-hours are unlimited but the plan is capped`,
    );
    // Zero is a subset of every allowance in every window, so it is admitted before the window
    // rule -- the same early return the schema makes, and for the same reason: `0 hours a day`
    // against a monthly cap is an ordinary way to write "nothing while lapsed", and refusing it
    // here would redden the deploy of a catalogue the product accepts.
    if (degradedHours.hours !== 0) {
      assert.deepEqual(
        degradedHours.window,
        activeHours.window,
        `${where}: degraded camera-hours must use the plan's window so the two can be compared`,
      );
      assert.ok(
        degradedHours.hours <= activeHours.hours,
        `${where}: degraded camera-hours (${degradedHours.hours}) exceed the plan's cap (${activeHours.hours})`,
      );
    }
  }
}

/**
 * Three of the rules `assertPlanShape` mirrors cannot fire on today's seed -- both plans are
 * `monthly`, both degrade to a strict subset, and neither carries capped camera-hours -- so they
 * would sit here unexercised, which is the "test that cannot fail" this lane has already been
 * caught by twice. This runs the real function against plans an operator could actually type.
 */
function stagingPlanWith(overrides) {
  const stagingValues = yaml.load(fs.readFileSync(stagingValuesPath, 'utf8'));
  const [plan] = JSON.parse(stagingValues.runtimePlaceholders['tenancy-plan-catalogue']);
  return {
    ...plan,
    ...overrides,
    commercialTerms: { ...plan.commercialTerms, ...overrides.commercialTerms },
    renewalFailurePolicy: { ...plan.renewalFailurePolicy, ...overrides.renewalFailurePolicy },
  };
}

test('the mirrored schema rules refuse the catalogues they exist to refuse', () => {
  const window = { unit: 'month', count: 1 };

  // A yearly plan that leaves `amountMinor` unexplained bills ten times over.
  assert.throws(
    () =>
      assertPlanShape(
        stagingPlanWith({ commercialTerms: { billingCadence: 'yearly' } }),
        'yearly-plan',
      ),
    /must declare amountBasis 'monthly_floor'/,
  );
  assert.doesNotThrow(() =>
    assertPlanShape(
      stagingPlanWith({
        commercialTerms: { billingCadence: 'yearly', amountBasis: 'monthly_floor' },
      }),
      'yearly-plan',
    ),
  );

  // And a MONTHLY plan that states an amount basis may still only state the rule. The schema pins
  // the literal on every cadence; a gate that read it only on yearly plans would go green on a
  // catalogue tenancy refuses at startup.
  assert.throws(
    () =>
      assertPlanShape(
        stagingPlanWith({ commercialTerms: { amountBasis: 'yearly_total' } }),
        'monthly-plan',
      ),
    /amountBasis, when present, must be the literal 'monthly_floor'/,
  );

  // Lapsing that GRANTS something: not paying must never buy a screen.
  assert.throws(
    () =>
      assertPlanShape(
        stagingPlanWith({
          renewalFailurePolicy: {
            degradedEntitlements: {
              capabilities: ['platform-core', 'lnpr'],
              cameraHours: { kind: 'capped', hours: 0, window },
            },
          },
        }),
        'gaining-plan',
      ),
    /degraded capability "lnpr" is absent from the plan/,
  );

  // Lapsing that raises camera-hours, in all three shapes the schema names.
  const cappedAtTen = (degradedHours) =>
    stagingPlanWith({
      entitlements: {
        capabilities: ['platform-core'],
        cameraHours: { kind: 'capped', hours: 10, window },
      },
      renewalFailurePolicy: {
        degradedEntitlements: { capabilities: ['platform-core'], cameraHours: degradedHours },
      },
    });
  assert.throws(
    () => assertPlanShape(cappedAtTen({ kind: 'unlimited', window }), 'unlimited-when-lapsed'),
    /degraded camera-hours are unlimited but the plan is capped/,
  );
  assert.throws(
    () => assertPlanShape(cappedAtTen({ kind: 'capped', hours: 11, window }), 'more-when-lapsed'),
    /degraded camera-hours \(11\) exceed the plan's cap \(10\)/,
  );
  assert.throws(
    () =>
      assertPlanShape(
        cappedAtTen({ kind: 'capped', hours: 10, window: { unit: 'day', count: 1 } }),
        'rewindowed-when-lapsed',
      ),
    /must use the plan's window/,
  );
  assert.doesNotThrow(() =>
    assertPlanShape(cappedAtTen({ kind: 'capped', hours: 0, window }), 'zero-when-lapsed'),
  );
  // The positive cross-window case, which is the one an operator actually writes: a plan capped by
  // the month that lapses to nothing per day. Zero gains nobody an hour in any window, so it must
  // deploy -- the refusal above is about a NON-ZERO number whose window changed under it.
  assert.doesNotThrow(() =>
    assertPlanShape(
      cappedAtTen({ kind: 'capped', hours: 0, window: { unit: 'day', count: 1 } }),
      'zero-in-another-window-when-lapsed',
    ),
  );
});

/**
 * The human/machine boundary is read off the capability pack catalogue itself, not off a denylist
 * of one id. A denylist naming `external-ingest` closes today's only machine pack and silently
 * admits the next one; `AGENTS.md` forbids a user credential standing in for a device, so the rule
 * has to be "no pack whose authSurface is machine", stated once.
 *
 * The catalogue is a plain literal in a TypeScript file that this file cannot import (see the
 * block above). The literal itself is ordinary JavaScript -- string and boolean literals only, no
 * computed members -- so it is sliced out and evaluated rather than pattern-matched. If the
 * catalogue ever grows a construct that is not evaluable, this throws and reddens the gate; it
 * cannot degrade into matching nothing.
 */
function readCapabilityPacks() {
  const source = fs.readFileSync(capabilityPackCatalogPath, 'utf8');
  const opening = 'export const CAPABILITY_PACK_CATALOG = ';
  const closing = '] as const satisfies readonly CapabilityPackCatalogEntry[];';
  const start = source.indexOf(opening);
  const end = source.indexOf(closing);
  assert.ok(start >= 0, `${capabilityPackCatalogPath} must declare CAPABILITY_PACK_CATALOG`);
  assert.ok(end > start, `${capabilityPackCatalogPath} must close the catalogue literal`);
  const packs = new Function(`return ${source.slice(start + opening.length, end + 1)}`)();

  // A parse that quietly produced an empty or partial catalogue would make every capability
  // "unknown" or every capability "not machine" depending on which way it failed, so pin the
  // extraction against two facts that are true today and would not survive a silent break.
  assert.ok(Array.isArray(packs) && packs.length >= 10, 'capability pack extraction lost entries');
  const byId = new Map(packs.map((pack) => [pack.id, pack]));
  assert.equal(
    byId.get('external-ingest')?.authSurface,
    'machine',
    'external-ingest must still be the machine-surface pack this rule is calibrated against',
  );
  return byId;
}

/**
 * Slices one plain-literal `export const` out of a TypeScript file and evaluates it.
 *
 * The same technique, and the same justification, as `readCapabilityPacks` above: this file cannot
 * import TypeScript (Node 20.10 floor, no type stripping) and cannot resolve `@veyviz/*` (`tools/`
 * is not a workspace package), so a literal it needs is sliced and evaluated rather than restated.
 * Restating is the one thing it must not do — a copy stops being the source's the instant somebody
 * edits the source, and the gate would then pass against a value the product no longer holds.
 *
 * A slice that fails THROWS. It cannot degrade into an empty value, which for both callers below
 * would silently turn a set-equality assertion into a comparison of two empty sets.
 */
function readSourceLiteral(path, opening, closing) {
  const source = fs.readFileSync(path, 'utf8');
  const start = source.indexOf(opening);
  assert.ok(start >= 0, `${path} must declare ${opening.trim()}`);
  const end = source.indexOf(closing, start);
  assert.ok(end > start, `${path} must close the ${opening.trim()} literal`);
  return new Function(`return ${source.slice(start + opening.length, end + 1)}`)();
}

/**
 * D15b's base tools, read off `libs/contracts` — the constant `resolveEntitlementSnapshot` unions
 * into every non-lapsed resolution regardless of tier, module set or grant.
 *
 * The floor and the membership check below are the same guard `readCapabilityPacks` carries: an
 * extraction that quietly produced a short or empty list would make the composition assertions in
 * this file compare against a smaller expectation and pass while a customer lost screens.
 * `site-topology` is named because it is the pack D15b is actually about — it carries
 * `/admin/tools/drawing` and the zone/polygon/ai-rule keys.
 */
function readBaseToolCapabilities() {
  const baseTools = readSourceLiteral(
    billingEntitlementsPath,
    'export const BASE_TOOL_CAPABILITIES = ',
    '] as const;',
  );
  assert.ok(
    Array.isArray(baseTools) && baseTools.length >= 5,
    `${billingEntitlementsPath} base-tool extraction lost entries`,
  );
  assert.ok(
    baseTools.includes('site-topology'),
    'site-topology must still be a base tool: D15b makes drawing an independent tool that belongs to no module and no tier',
  );
  return baseTools;
}

/**
 * The D15 migration table, read off `services/tenancy` — what each pre-D15 plan's implicit tier
 * features become as an explicit per-customer module set.
 */
function readD15MigrationModuleSets() {
  const sets = readSourceLiteral(
    tenantModulesPath,
    'export const D15_MIGRATION_MODULE_SETS = ',
    '} as const satisfies',
  );
  assert.ok(
    sets !== null && typeof sets === 'object' && !Array.isArray(sets),
    `${tenantModulesPath} migration table must extract as an object`,
  );
  return sets;
}

/**
 * The catalogue revision the D15 migration table's lists were read at.
 *
 * IT IS PINNED TO THE SEEDED `catalogueRevision` BELOW, and that pin is the only thing standing
 * between this repository and a table describing a catalogue nobody is running. The seeded
 * catalogue was REWRITTEN IN PLACE at revision 1 by the same commit that added the table — nine
 * capabilities off `starter`, ten off `business` — which is safe only because the rewrite conserves
 * every existing customer's resolved set exactly (assertion 1 below). The day somebody makes a
 * change that does NOT conserve, they must move `catalogueRevision`, and this pin is what makes
 * that same commit revisit the migration table instead of leaving it pointing at a revision whose
 * contents have moved again.
 *
 * It also kills a survivor: changing the constant to 99 left tenancy 563/563 and this file 8/8,
 * because the only assertion on it compared the constant to itself.
 */
function readD15SourceCatalogueRevision() {
  return readSourceLiteral(
    tenantModulesPath,
    'export const D15_MIGRATION_SOURCE_CATALOGUE_REVISION = ',
    ';',
  );
}

/**
 * Reads EVERY `PermissionMatcher` literal out of `apps/web/lib/access-control.ts`.
 *
 * Discovered, never listed. The first cut of this gate hard-coded `['IAM_NAV_ACCESS',
 * 'SETTINGS_NAV_ACCESS']` -- the two doors that happened to be open when the defect was found --
 * and checked 2 of the file's 30-plus matchers. That gate stays green while a lapsed customer walks
 * into Live, Alerts, Recordings, Forensics or IAM-write, and it would stay green for every matcher
 * added after it was written. So the names come from the file.
 *
 * Restating the matchers here is the one thing this must not do: a copy stops being the web app's
 * the instant somebody edits the web app, and the gate would then pass while the door stood open.
 *
 * Importing is not available: `tools/` is not a workspace package, so `@veyviz/web` does not
 * resolve from here, and the file is TypeScript on a Node floor that does not strip types (see the
 * schema-mirror note at the top of this file). So the literals are sliced out and evaluated, the
 * same technique `readCapabilityPacks` uses on the pack catalogue. Each matcher is plain
 * JavaScript: string arrays only.
 */
function readPermissionMatchers(source) {
  const declaration = /^export const ([A-Z0-9_]+): PermissionMatcher = /gmu;
  const matchers = new Map();

  for (const found of source.matchAll(declaration)) {
    const name = found[1];
    const start = found.index + found[0].length;
    const end = source.indexOf('\n};', start);
    assert.ok(end > start, `${accessControlPath} ${name} literal must close`);

    const matcher = new Function(`return ${source.slice(start, end + 2)}`)();
    assert.ok(matcher && typeof matcher === 'object', `${name} must extract as an object`);
    // A role gate can only narrow the permission door this test sweeps, so retain and validate it.
    // `all` and `prefixesAny` can change the permission decision, which this test does not evaluate;
    // refuse either rather than silently checking half the rule.
    assert.deepEqual(
      Object.keys(matcher).sort(),
      matcher.rolesAll === undefined ? ['any'] : ['any', 'rolesAll'],
      `${name} now carries a matcher key this test does not evaluate; teach it the new key rather than letting it check half the rule`,
    );
    assert.ok(
      Array.isArray(matcher.any) &&
        matcher.any.length > 0 &&
        matcher.any.every((permission) => typeof permission === 'string'),
      `${name}.any must extract as a non-empty list of permission keys`,
    );
    if (matcher.rolesAll !== undefined) {
      assert.ok(
        Array.isArray(matcher.rolesAll) &&
          matcher.rolesAll.length > 0 &&
          matcher.rolesAll.every((role) => typeof role === 'string'),
        `${name}.rolesAll must extract as a non-empty list of roles`,
      );
    }
    matchers.set(name, matcher);
  }

  // A regex that stopped matching -- a reformat, a rename of the `PermissionMatcher` type -- would
  // otherwise sweep an empty set and report every door shut.
  //
  // A FLOOR is not enough, and the floor that used to stand here was `>= 30`. It proves "at least
  // 30", never complete discovery: sixty declarations with thirty-five recovered passes it, and the
  // twenty-five it never saw are reported as shut doors. So count the declarations a SECOND time and
  // require the two to agree. Partial discovery is now a disagreement, not a smaller-but-passing
  // sweep. The floor is kept on the independent count, where it catches the opposite failure: the
  // file being gutted.
  //
  // The second count has to be independent of the FIRST'S ASSUMPTIONS, or it co-fails with it and
  // buys nothing. Two goes at that have already failed, each one narrower than it looked:
  //
  //  1. `source.split(': PermissionMatcher = {')` shared the extractor's exact spacing, so
  //     reformatting one declaration made BOTH miss it and the counts still agreed.
  //  2. `/:\s*PermissionMatcher\s*=/` fixed the spacing and kept the TYPE NAME, which the extractor
  //     also requires. Deleting one `: PermissionMatcher` annotation -- ordinary TypeScript, the
  //     type is inferred and nothing else in the file changes -- took both counts from 37 to 36
  //     together. Equality held, the floor held, and that matcher dropped out of the sweep, so the
  //     door it declares was reported shut without ever being looked at.
  //
  // So this anchor names no type at all. It recognises a matcher by the shape of the DECLARATION --
  // an exported SCREAMING_SNAKE const whose object literal opens on a matcher key -- with the
  // annotation optional, which is what makes it independent rather than merely differently spelled.
  // Every way the extractor can stop seeing a declaration (respacing, dropping the annotation,
  // renaming the type) is a way this one still sees it, so each becomes a disagreement.
  //
  // What it deliberately does NOT do is decide for itself what a matcher is: the keys below are the
  // four `hasAccess` honours, and a matcher that grew a fifth is refused by the extractor above
  // rather than counted here. The failure it cannot see is a matcher whose declaration is neither
  // exported nor SCREAMING_SNAKE, which is also a matcher no `hasAccess` caller can reach.
  const declaredCount = [
    ...source.matchAll(
      /^export const [A-Z0-9_]+(?:\s*:[^=\n]*)?\s*=\s*\{\s*\r?\n\s*(?:rolesAll|any|all|prefixesAny)\s*:/gmu,
    ),
  ].length;
  assert.equal(
    matchers.size,
    declaredCount,
    `matcher extraction recovered ${matchers.size} of the ${declaredCount} PermissionMatcher declarations in ${accessControlPath}; the sweep below would report every door it never saw as shut`,
  );
  assert.ok(
    declaredCount >= 30,
    `${accessControlPath} declares only ${declaredCount} matchers; it declared 37 when this gate was written, so the file has been gutted or both counters have stopped seeing them`,
  );
  for (const name of ['IAM_NAV_ACCESS', 'SETTINGS_NAV_ACCESS']) {
    assert.ok(matchers.has(name), `${accessControlPath} must still declare ${name}`);
  }
  return matchers;
}

/**
 * The one matcher a pay-only grant is allowed to satisfy: the marker the web app uses to tell a
 * LAPSED customer apart from a principal with no grant at all, so it can route them to /billing
 * rather than to an access-denied page.
 *
 * Allowlisted BY NAME rather than by shape. "Any matcher built only from the pay-only key" would be
 * shorter and would let somebody redeclare `SETTINGS_NAV_ACCESS` as `{ any:
 * ['billing.subscription.read'] }` and reopen Settings with this gate green. If the web app renames
 * this matcher, the sweep below reddens -- which is correct: the two halves of BILL-001 have to
 * agree on the marker, and a silent rename is exactly the drift this file exists to catch.
 *
 * The mirror hole that choice leaves, named rather than left implicit: exempting BY NAME means a
 * product screen gated on `BILLING_RECOVERY_ACCESS` would be reachable by a lapsed customer with
 * this sweep still green. This file cannot see that -- the misuse would be a page or component in
 * `apps/web`, not a matcher declaration -- so it is closed where it would happen instead, by
 * "the pay-only marker is used as a marker and nowhere else" in
 * `apps/web/app/[locale]/billing/page.spec.ts`, which walks the web tree and permits exactly two
 * referencing files: the declaration, and `isPayOnlyAccess`.
 */
const PAY_ONLY_MATCHER_NAME = 'BILLING_RECOVERY_ACCESS';

/**
 * The permissions a lapsed customer is allowed to hold. EXACT, not a floor.
 *
 * THIS is what makes the grant pay-only; the matcher sweep below is a second, narrower opinion that
 * names the door. Stated as its own rule after a review measured that sweeping matchers can never be
 * complete, whatever it is pointed at. The permission-gate surface of this product, counted:
 *
 *   - 37 `PermissionMatcher` declarations in `apps/web/lib/access-control.ts` -- what the sweep sees
 *   - 22 INLINE matcher literals passed straight to `hasAccess` in 5 more files under `apps/web`
 *     (`analytics/page.tsx` alone carries 11), which the sweep never reads
 *   - 274 `RequirePermission(...)` decorators across `services/**`, which gate the API rather than
 *     the screen and which no sweep of the web tree could ever reach
 *
 * So the sweep sees 37 of 333 doors, and widening it to the whole web tree would take it to 59 of
 * 333 -- still green while an API-side door stands open. REPRODUCED before this rule was written:
 * `lpr.policies.write` -- the key `apps/web/app/[locale]/lnpr/page.tsx:711` gates the number-plate
 * POLICY EDITOR on, inline -- added to `platform-core.permissions` left this whole file at
 * `pass 6 / fail 0`. A customer who has stopped paying could write LPR policy with the deploy green.
 *
 * The fix is not a bigger enumeration of gates. Gates are open-ended and grow every sprint; the
 * GRANT is a closed set with one member today. So the grant is pinned exactly, and any permission
 * that reaches a lapsed customer -- whether the thing it opens is a declared matcher, an inline
 * literal, an API decorator or something nobody has written yet -- reddens this gate by name.
 *
 * Adding a member here is therefore a deliberate act with a bar attached: a key belongs in this list
 * only if it gates the pay-to-restore surface and NOTHING else, which has to be established against
 * all three surfaces above, not just the first.
 */
const PAY_ONLY_PERMISSIONS = ['billing.subscription.read'];

/**
 * DENIAL. BILL-001 says a lapsed customer keeps a PAY-ONLY sign-in. `platform-core` -- the pack a
 * lapsed customer keeps -- used to carry `iam.permissions.read`, which is a member of both
 * `IAM_NAV_ACCESS` and `SETTINGS_NAV_ACCESS`, and `hasAccess` treats `any` as OR. So the pay-only
 * grant opened the IAM and Settings navigation and the `/iam` page body.
 *
 * Two rules, in this order, and the order is the point:
 *
 *  1. EXHAUSTIVE -- the lapsed grant carries exactly `PAY_ONLY_PERMISSIONS`. This is the rule as the
 *     owner stated it, and it is closed over every gate in the product because it never looks at a
 *     gate at all.
 *  2. The matcher sweep -- narrower, and kept because it is the one that says WHICH door opened, in
 *     the words of the file the web app actually reads. Rule 1 says "this key must not be here";
 *     rule 2 says "and here is the screen it opens". A failure diagnosed by name is worth the ten
 *     lines.
 *
 * Fixing IAM and Settings and testing only those two would have left the rule stated as "not IAM,
 * not Settings" when the rule is "no product screen".
 *
 * The ACTIVE plans are asserted in the same loop as the positive control. Without it a matcher that
 * failed to extract, or a grant that collapsed to nothing, would pass this test by having nothing
 * to intersect -- and a denial test that cannot fire is worse than no test.
 */
test('matcher discovery disagrees when a declaration loses its type annotation', () => {
  // The completeness claim above, run rather than asserted in prose. The sweep below reports every
  // matcher it never saw as a SHUT door, so a declaration that drops out silently is a door reported
  // closed that nobody looked at -- and dropping a `: PermissionMatcher` annotation is ordinary
  // TypeScript that changes nothing else. Two counters that both key on the type name fall together
  // and agree; these must disagree.
  const buildMatcherSource = (unannotated) =>
    [
      'IAM_NAV_ACCESS',
      'SETTINGS_NAV_ACCESS',
      ...Array.from({ length: 30 }, (_, index) => `M${index}_NAV_ACCESS`),
    ]
      .map(
        (name, index) =>
          `export const ${name}${name === unannotated ? '' : ': PermissionMatcher'} = {\n${name === 'IAM_NAV_ACCESS' ? "  rolesAll: ['admin'],\n" : ''}  any: ['p.${index}'],\n};\n`,
      )
      .join('\n');

  // CONTROL: the same source with every annotation present extracts completely.
  const extracted = readPermissionMatchers(buildMatcherSource(null));
  assert.equal(extracted.size, 32);
  assert.deepEqual(extracted.get('IAM_NAV_ACCESS'), {
    rolesAll: ['admin'],
    any: ['p.0'],
  });

  assert.throws(
    () => readPermissionMatchers(buildMatcherSource('M0_NAV_ACCESS')),
    /recovered 31 of the 32 PermissionMatcher declarations/,
  );
});

test('the pay-only lapsed grant opens no product screen, and a paying grant still carries its permissions', () => {
  const packs = readCapabilityPacks();
  const stagingValues = yaml.load(fs.readFileSync(stagingValuesPath, 'utf8'));
  const catalogue = JSON.parse(stagingValues.runtimePlaceholders['tenancy-plan-catalogue']);
  const matchers = readPermissionMatchers(fs.readFileSync(accessControlPath, 'utf8'));

  const permissionsFor = (capabilities) =>
    capabilities.flatMap((capability) => {
      const pack = packs.get(capability);
      assert.ok(pack, `"${capability}" is not a capability pack id`);
      return pack.permissions;
    });

  const baseTools = readBaseToolCapabilities();
  const migrationSets = readD15MigrationModuleSets();

  for (const plan of catalogue) {
    const lapsed = permissionsFor(plan.renewalFailurePolicy.degradedEntitlements.capabilities);
    // THE PAYING SIDE IS THE RESOLVED SET, NOT THE PLAN FIELD (D15). It used to be
    // `plan.entitlements.capabilities`, which WAS the paying customer's whole feature list; under
    // D15 that field carries tier attributes only, and `starter` carries none of them at all. Read
    // literally, this control would have concluded that a paying starter customer holds no
    // permission whatsoever and reported the pay-only fix as having taken IAM and Settings away
    // from everybody — which is how a positive control quietly becomes a false alarm.
    const paying = permissionsFor([
      ...new Set([
        ...baseTools,
        ...plan.entitlements.capabilities,
        ...(migrationSets[plan.planId] ?? []),
      ]),
    ]);
    assert.ok(
      lapsed.length > 0,
      `${plan.planId} lapsed grant carries no permission at all; deriveRoleSpecs refuses that, so this is a lockout and not a pay-only sign-in`,
    );

    // RULE 1, exhaustive. Sorted and de-duplicated because the grant is a flatMap over packs and
    // neither the pack order nor a key repeated across two packs is a property worth reddening on.
    assert.deepEqual(
      [...new Set(lapsed)].sort(),
      [...PAY_ONLY_PERMISSIONS].sort(),
      `${plan.planId} lapsed grant carries ${[...new Set(lapsed)].sort().join(', ')}; a customer who has stopped paying may hold ${PAY_ONLY_PERMISSIONS.join(', ')} and nothing else. Every extra key here opens something -- a matcher in apps/web/lib/access-control.ts, an inline hasAccess literal in a page, or one of the RequirePermission decorators in services/** -- and only the first of those three is swept below`,
    );

    for (const [name, matcher] of matchers) {
      if (name === PAY_ONLY_MATCHER_NAME) continue;
      const opened = matcher.any.filter((permission) => lapsed.includes(permission));
      assert.deepEqual(
        opened,
        [],
        `${plan.planId} lapsed grant carries ${opened.join(', ')}, which satisfies ${name} in ${accessControlPath}; a customer who has stopped paying must reach the pay-to-restore page and nothing else`,
      );
    }

    // POSITIVE CONTROL, on the permission side of the two doors this lane moved. Role gates are an
    // additional restriction checked by `hasAccess`; this catalogue test proves the paying grant
    // still carries a permission those gates can use. Without it a lapsed grant that collapsed to
    // nothing would satisfy the sweep above by having nothing to intersect, and the pay-only fix
    // could quietly have removed those permissions from paying customers.
    for (const name of ['IAM_NAV_ACCESS', 'SETTINGS_NAV_ACCESS']) {
      assert.ok(
        matchers.get(name).any.some((permission) => paying.includes(permission)),
        `${plan.planId} paying grant no longer carries a permission accepted by ${name}; the pay-only fix must not remove IAM and Settings permissions from customers who are paying`,
      );
    }
  }
});

test('staging tenancy plan catalogue is wired, schema-valid, exact, and excludes machine ingress', () => {
  const sourceConfigMap = fs.readFileSync(sourceConfigMapPath, 'utf8');
  assert.match(sourceConfigMap, /^  TENANCY_PLAN_CATALOGUE: <tenancy-plan-catalogue>$/m);

  const bindings = yaml.load(fs.readFileSync(bindingManifestPath, 'utf8'));
  const tenancyBinding = bindings.spec.configRefs.find(
    (binding) => binding.workload === 'tenancy-service',
  );
  assert.ok(tenancyBinding, 'tenancy-service config binding must exist');
  assert.ok(
    tenancyBinding.nonSecretKeys.runtime.includes('TENANCY_PLAN_CATALOGUE'),
    'TENANCY_PLAN_CATALOGUE must be in the tenancy runtime key allowlist',
  );

  for (const runtimeBundlePath of runtimeBundlePaths) {
    const runtimeBundle = fs.readFileSync(runtimeBundlePath, 'utf8');
    assert.match(
      runtimeBundle,
      /^  TENANCY_PLAN_CATALOGUE: \{\{ include "veyviz-hub\.runtimeValue" \(dict "root" \. "name" "tenancy-plan-catalogue"\) \| quote \}\}$/m,
      `${runtimeBundlePath} must wire TENANCY_PLAN_CATALOGUE through runtimeValue`,
    );
  }

  const stagingValues = yaml.load(fs.readFileSync(stagingValuesPath, 'utf8'));
  const catalogueJson = stagingValues.runtimePlaceholders?.['tenancy-plan-catalogue'];
  assert.equal(typeof catalogueJson, 'string', 'staging catalogue must be a JSON string');
  assert.equal(catalogueJson, catalogueJson.trim(), 'catalogue JSON must have no edge whitespace');

  const catalogue = JSON.parse(catalogueJson);
  assert.ok(Array.isArray(catalogue), 'the catalogue must be an array of plans');
  assert.ok(catalogue.length > 0, 'an empty catalogue refuses every create at the door');
  catalogue.forEach((plan, index) => assertPlanShape(plan, `plan[${index}]`));
  assert.equal(
    new Set(catalogue.map((plan) => plan.planId)).size,
    catalogue.length,
    'planId must be unique across the catalogue',
  );

  assert.deepEqual(
    catalogue.map((plan) => plan.planId),
    ['starter', 'business'],
  );
  assert.deepEqual(
    catalogue.map((plan) => plan.commercialTerms.amountMinor),
    [50000, 250000],
  );

  const packs = readCapabilityPacks();
  for (const plan of catalogue) {
    const grants = [
      ['entitlements', plan.entitlements.capabilities],
      [
        'renewalFailurePolicy.degradedEntitlements',
        plan.renewalFailurePolicy.degradedEntitlements.capabilities,
      ],
    ];
    for (const [where, capabilities] of grants) {
      for (const capability of capabilities) {
        const pack = packs.get(capability);
        assert.ok(
          pack,
          `${plan.planId}.${where} grants "${capability}", which is not a capability pack id -- a plan cannot hand out a pack that does not exist`,
        );
        assert.notEqual(
          pack.authSurface,
          'machine',
          `${plan.planId}.${where} grants "${capability}", a machine-surface pack; human plans must not carry device/service-client capabilities`,
        );
      }
    }

    // OWNER ANSWER 2026-08-12 (pack 13, "OWNER ANSWERS ... lapsed sign-in"; DECISIONS.md
    // BILL-001): a lapsed customer keeps a PAY-ONLY sign-in, because locking them out removes the
    // one path by which they pay us. This reverses the earlier seed of [], which l1-17.md had
    // raised as an open question.
    assert.deepEqual(
      plan.renewalFailurePolicy.degradedEntitlements.capabilities,
      ['platform-core'],
      `${plan.planId} degraded entitlements must be the pay-only sign-in surface and nothing more`,
    );

    // The list above is exact, but "exact" only says which ids: it cannot say what they OPEN. This
    // reads the routes back off the pack catalogue, so adding any pack that carries a product
    // screen reddens the gate naming the route rather than the id. "Stopped" means the product is
    // off; it never means the customer cannot sign in and pay.
    const degradedRoutes = plan.renewalFailurePolicy.degradedEntitlements.capabilities
      .flatMap((capability) => packs.get(capability).routes)
      .sort();
    assert.deepEqual(
      degradedRoutes,
      ['/api/healthz', '/billing', '/login'],
      `${plan.planId} lapsed state must reach the sign-in, health and pay-to-restore surface only`,
    );

    // ARRIVAL. "Pay-only" is only true if there IS somewhere to pay: the owner's ruling is a
    // sign-in that lands on pay-to-restore, and before this lane the lapsed grant carried no
    // billing route at all, so a lapsed customer signed in and reached an app with no menu.
    // Stated separately from the exact list above because the exact list would still pass if
    // /billing were swapped for some other route that happened to keep the count right.
    assert.ok(
      degradedRoutes.includes(PAY_TO_RESTORE_ROUTE),
      `${plan.planId} lapsed state must reach ${PAY_TO_RESTORE_ROUTE}: a pay-only sign-in with no billing route is a lockout with extra steps`,
    );
    // ...and it must be a LANDING page, not a nav entry. Stated as the exact menu-id set the lapsed
    // grant exposes rather than "the billing pack has no menuId": /billing rides on platform-core,
    // whose two ids predate this lane, so an empty-list assertion is not expressible and an
    // inexpressible assertion gets deleted rather than weakened. `appShell` and `health` are not
    // sidebar entries (apps/web/components/layout/sidebar.tsx); a third id here would be.
    const degradedMenuIds = plan.renewalFailurePolicy.degradedEntitlements.capabilities
      .flatMap((capability) => packs.get(capability).menuIds)
      .sort();
    assert.deepEqual(
      degradedMenuIds,
      ['appShell', 'health'],
      `${plan.planId} lapsed state exposes menu ids ${degradedMenuIds.join(', ')}; the pay-to-restore surface is where a lapsed customer LANDS, not a menu item, and a product menu id here puts a screen in a non-paying customer's sidebar`,
    );

    // "Lapsing must never GAIN a customer anything" used to be asserted here and only here, which
    // was the hole: this file reads ONE file, while the catalogue actually reaches the product
    // through TENANCY_PLAN_CATALOGUE validated by planCatalogueSchema alone. The rule now lives in
    // the schema and is mirrored in assertPlanShape above, so a hand-edited ConfigMap faces it too.
  }
});

/**
 * THE D15 COMPOSITION RULE — what replaced the owner's per-tier screen table, and why the
 * replacement is a STRONGER statement rather than a weaker one.
 *
 * WHAT USED TO BE HERE: two exact lists, `starter` deepEqual 9 capability ids and `business`
 * deepEqual 12, mirroring the owner-approved per-tier screen table of 2026-08-12 with a comment
 * saying membership checks were deliberately insufficient. That comment was right about membership
 * and the assertion is nonetheless unsatisfiable now: owner decision D15 (2026-08-19) DECOUPLED
 * features from tiers — "a tier never gates a product feature" — so `plan.entitlements.capabilities`
 * no longer holds the customer's feature list at all. Asserting a screen table against a field that
 * has stopped being a screen table would pin the wrong thing green.
 *
 * WHAT IS ASSERTED INSTEAD: a tenant's resolved capability set equals EXACTLY
 * `base tools ∪ tier attributes ∪ module set ∪ active grants`, as set equality. That is stronger
 * three ways, each of which the old table could not see:
 *  - it covers EVERY composition, not the two the seed happens to carry. D15 names five orders the
 *    model must serve without new code and says "combinations nobody has predicted yet"; a table of
 *    two rows says nothing about any of them.
 *  - it pins the RULE, so a capability appearing from nowhere — a fourth source, a leaked tier
 *    default, a module that grants more than itself — fails by name.
 *  - it still contains the owner's table. The exact 9 and exact 12 ids are asserted below as the
 *    OUTPUT of the composition for each seeded plan plus its recorded migration, so the old
 *    statement survives verbatim as a consequence of the new one.
 *
 * THIS FUNCTION IS A RE-IMPLEMENTATION, NOT THE PRODUCT'S. Nothing below it executes
 * `resolveEntitlementSnapshot`, so NOTHING IN THIS FILE IS EVIDENCE THAT THE RESOLVER COMPOSES
 * ANYTHING. Proven rather than warned about: deleting the base-tool union from the real resolver in
 * `libs/contracts/src/billing-entitlements.ts` leaves this entire gate green. A future report that
 * cites this file as proof that a customer holds their screens is citing the wrong file.
 *
 * WHAT THIS FILE IS EVIDENCE FOR, exactly: that the seeded DATA — the staging plan catalogue, the
 * D15 migration table, `BASE_TOOL_CAPABILITIES` — composes to the customer sets the owner approved.
 * `tools/` cannot import TypeScript (see the schema-mirror note at the top), so the composition has
 * to be restated here to say anything about that data at all; the alternative is saying nothing.
 *
 * WHAT COMPENSATES IT: `tools/contracts/recurring-billing-entitlements.test.mjs` drives the REAL
 * `resolveEntitlementSnapshot` — the union, grant expiry, hold subtraction, the lapsed branch and
 * provenance — and `services/tenancy/src/entitlements/entitlement-resolution.spec.ts` drives it
 * through the service that answers IAM. Those two are where a resolver defect reddens. KEEP THIS
 * MIRROR IN SYNC with the real function; when they disagree, the real function is right.
 */
function resolveCapabilities({ baseTools, tierAttributes, moduleSet, grantCapabilities = [] }) {
  return [...new Set([...baseTools, ...tierAttributes, ...moduleSet, ...grantCapabilities])].sort();
}

/**
 * SET EQUALITY, and it is a named function so that softening it is a visible edit rather than a
 * changed operator. `assertComposedSetIsExact` has its own negative control below: weakening this
 * to containment ("every expected id is present") reddens that control, because a resolution
 * carrying a capability nobody composed would then pass. An extra capability is the failure that
 * matters here — it is a screen sold at one price appearing for a customer on another.
 */
function assertComposedSetIsExact(actual, expected, where) {
  assert.deepEqual(actual, [...new Set(expected)].sort(), where);
}

/**
 * THE CUSTOMER FEATURE SETS THAT EXISTED ON 2026-08-19, THE DAY D15 LANDED — recorded verbatim from
 * `deploy/config/environments/veyviz-staging.json` at `catalogueRevision: 1` BEFORE this lane moved
 * the module ids off the plans.
 *
 * This is the owner's approved per-tier table, in the only form that still means anything: what
 * each existing customer could actually reach. The migration's whole safety claim is that it moves
 * WHERE these ids come from and not WHICH ids they are, so the claim is asserted as an equality
 * rather than described in a commit message. A migration that drops `analytics` from starter, or
 * quietly hands `lnpr` to it, fails here by name.
 */
const CUSTOMER_FEATURES_BEFORE_D15 = {
  starter: [
    'platform-core',
    'dashboard',
    'alerts',
    'live-video',
    'recordings',
    'site-topology',
    'watchlist',
    'analytics',
    'admin-iam',
  ],
  business: [
    'platform-core',
    'dashboard',
    'alerts',
    'live-video',
    'recordings',
    'site-topology',
    'watchlist',
    'analytics',
    'admin-iam',
    'lnpr',
    'reports',
    'integrations',
  ],
};

/**
 * The drawing surface D15b makes a base tool, at the PERMISSION level rather than the pack-id
 * level. A pack id is a label somebody can move; these are the keys `@RequirePermission` actually
 * refuses a request on, so this is the assertion that says a customer can really draw a zone and
 * set a rule on it. Owner, in his own words: "drawing is not a feature that depends on a purchase
 * or features like analytics, lpr, watchlist, forensics etc. its an independent tool".
 *
 * PREFIXES, NOT A LIST OF KEYS, AND THAT IS THE POINT. A hand-written list of drawing keys here
 * would be the THIRD list of the same surface in this repository — `BASE_TOOL_CAPABILITIES` names
 * the packs, the IAM fence's `BASE_TOOL_PERMISSIONS` names five keys, and a list here named four,
 * two of which the fence does not carry and two of which it does. Three lists of one thing drift by
 * construction, and a `topology.polygons.approve` added tomorrow would land in none of them.
 * Matching by prefix asks the pack catalogue what the drawing surface IS, so a key added to it is
 * covered the day it is written.
 *
 * `zones`/`features` are here beside `polygons`/`ai_rule_criteria` because drawing a zone is the
 * owner's own example of the thing D15b frees. All four families sit on `site-topology` today and
 * the assertion below is what refuses a future move off it.
 */
const DRAWING_KEY_PREFIXES = [
  'topology.zones.',
  'topology.polygons.',
  'topology.features.',
  'topology.ai_rule_criteria.',
];

function drawingKeysOf(pack) {
  return (pack.permissions ?? []).filter((key) =>
    DRAWING_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)),
  );
}

/**
 * The IAM plan fence's own base-tool union, IF this tree carries it. It is added by
 * `mtp/provisioned-tenant-access`, which is unmerged as this lane is written, so the read is soft —
 * but the D15b assertion below does NOT depend on it and is not softened by its absence.
 *
 * WHY THE TWO CONSTANTS ARE NOT MERGED, and neither imports the other. They are different
 * vocabularies at different fences: `BASE_TOOL_CAPABILITIES` (`libs/contracts`) names capability
 * PACK IDS and is unioned into the entitlement resolver; `BASE_TOOL_PERMISSIONS` (`libs/shared`)
 * names PERMISSION KEYS and is unioned into `IamService.assertPermissionsWithinPlan`. Neither can
 * import the other in any case — `libs/contracts` declares no dependency on `@veyviz/shared` (its
 * package.json lists `zod` alone), and reversing the direction would put billing contracts inside
 * the shared domain package.
 *
 * What must hold between them is a CONTAINMENT, not an equality: every key the IAM fence lets a
 * tenant hold unconditionally must be carried by a pack the entitlement resolver grants
 * unconditionally. Break that and IAM says "you may hold this key" while no pack the customer holds
 * grants it — a universe entry with nothing behind it, which is the decoy the pack catalogue's own
 * header warns about. That containment is asserted below whenever the constant is present.
 */
function readBaseToolPermissionsIfDeclared() {
  const source = fs.readFileSync(capabilityPackCatalogPath, 'utf8');
  const opening = 'export const BASE_TOOL_PERMISSIONS: readonly string[] = ';
  const start = source.indexOf(opening);
  if (start < 0) {
    // ABSENT MUST MEAN ABSENT, NOT UNRECOGNISED. Without this the soft read was a trapdoor: drop
    // the `: readonly string[]` annotation, or rename the constant, and the whole containment block
    // below skips — measured 8/8 GREEN with an uncovered key (`lnpr.visits.read`) sitting in the
    // fence, where the same key correctly failed 1/8 while the declaration matched. The same
    // discipline `matcher discovery disagrees when a declaration loses its type annotation` already
    // applies to `access-control.ts` in this file.
    assert.ok(
      !source.includes('BASE_TOOL_PERMISSIONS'),
      `${capabilityPackCatalogPath} declares BASE_TOOL_PERMISSIONS in a shape this gate cannot read, so the containment between the IAM fence and the entitlement resolver would silently stop being checked. Update the opening this reader slices on.`,
    );
    return null;
  }
  const end = source.indexOf('];', start);
  assert.ok(
    end > start,
    `${capabilityPackCatalogPath} must close the BASE_TOOL_PERMISSIONS literal`,
  );
  return new Function(`return ${source.slice(start + opening.length, end + 1)}`)();
}

test('a tenant resolves exactly base tools, tier attributes, module set and active grants', () => {
  const stagingValues = yaml.load(fs.readFileSync(stagingValuesPath, 'utf8'));
  const catalogue = JSON.parse(stagingValues.runtimePlaceholders['tenancy-plan-catalogue']);
  const byPlanId = new Map(catalogue.map((plan) => [plan.planId, plan]));
  const baseTools = readBaseToolCapabilities();
  const migrationSets = readD15MigrationModuleSets();
  const packs = readCapabilityPacks();

  // 0. THE TABLE MUST DESCRIBE THE CATALOGUE THAT IS ACTUALLY SEEDED. `CUSTOMER_FEATURES_BEFORE_D15`
  //    was transcribed from revision 1, so the migration is only conservative against revision 1.
  //    Revision 1 already has two contents — the seeded entries were rewritten in place — which is
  //    safe only because assertion 1 holds. If the revision ever moves, that transcription is stale
  //    and this fails by name rather than the migration quietly composing against the wrong lists.
  const sourceRevision = readD15SourceCatalogueRevision();
  assert.equal(
    typeof sourceRevision,
    'number',
    `${tenantModulesPath} must declare D15_MIGRATION_SOURCE_CATALOGUE_REVISION as a number literal`,
  );

  // 1. THE MIGRATION MOVES WHERE A FEATURE COMES FROM, NEVER WHICH FEATURES A CUSTOMER HAS.
  //    Every existing customer's set, composed the D15 way, is byte-for-byte the set they had.
  for (const [planId, before] of Object.entries(CUSTOMER_FEATURES_BEFORE_D15)) {
    const plan = byPlanId.get(planId);
    assert.ok(plan, `the seeded catalogue must still carry ${planId}`);
    assert.equal(
      plan.catalogueRevision,
      sourceRevision,
      `${planId} is seeded at catalogueRevision ${plan.catalogueRevision} while the D15 migration table records its lists as read at ${sourceRevision}; the table describes a catalogue this deployment is not running`,
    );
    const moduleSet = migrationSets[planId];
    assert.ok(
      Array.isArray(moduleSet),
      `${tenantModulesPath} must record a D15 migration for ${planId}; without one every existing ${planId} customer loses the modules they bought`,
    );
    assertComposedSetIsExact(
      resolveCapabilities({
        baseTools,
        tierAttributes: plan.entitlements.capabilities,
        moduleSet,
      }),
      before,
      `${planId}: base tools + tier attributes + migrated module set must be exactly the feature set this customer had before D15`,
    );
  }

  // 2. A TIER NEVER GATES A PRODUCT FEATURE (D15 layer 1). A tier attribute list carrying a module
  //    id is the defect D15 exists to remove, and it is invisible to assertion 1 — moving `lnpr`
  //    from business's module set to its tier attributes conserves the union exactly.
  for (const plan of catalogue) {
    for (const capability of plan.entitlements.capabilities) {
      assert.equal(
        Object.values(migrationSets).some((moduleSet) => moduleSet.includes(capability)),
        false,
        `${plan.planId} carries "${capability}" as a TIER attribute while the D15 migration sells it as a module; a tier that gates a sellable feature is exactly what D15 removed`,
      );
      assert.equal(
        baseTools.includes(capability),
        false,
        `${plan.planId} carries base tool "${capability}" as a tier attribute; a base tool a plan can list is a base tool a plan can omit, and D15b calls withholding one a defect rather than a tier`,
      );
    }
  }

  // 3. D15b — AN EMPTY COMPOSITION STILL DRAWS. No modules, no tier attributes, no grants: the
  //    customer must still hold EVERY drawing key the pack catalogue defines, at the permission
  //    level, not merely the pack id. `site-topology` is deliberately NOT in the module set below,
  //    which is the composition the console will be able to build the day it ships.
  const composedWithNothing = resolveCapabilities({
    baseTools,
    tierAttributes: [],
    moduleSet: [],
  });
  assert.ok(
    composedWithNothing.includes('site-topology'),
    'the empty composition must still reach site-topology, and with an empty module set and no tier attributes the base-tool union is the only thing that can put it there',
  );
  const heldKeys = new Set(
    composedWithNothing.flatMap((capability) => packs.get(capability).permissions ?? []),
  );

  // Derived from the catalogue, so a drawing key added tomorrow is covered without an edit here.
  // The floor stops a silently-empty derivation passing this whole assertion vacuously.
  const everyDrawingKey = [...packs.values()].flatMap((pack) => drawingKeysOf(pack));
  assert.ok(
    everyDrawingKey.length >= 8 &&
      everyDrawingKey.includes('topology.polygons.write') &&
      everyDrawingKey.includes('topology.ai_rule_criteria.write'),
    'drawing-key derivation found no drawing surface in the capability pack catalogue; the assertion below would pass against nothing',
  );
  for (const key of everyDrawingKey) {
    assert.ok(
      heldKeys.has(key),
      `a customer who bought no module and sits on no tier must still hold ${key}: D15b makes drawing a base tool, and a composition that withholds it is a defect rather than a tier. Either the key moved off a base-tool pack or the pack carrying it left BASE_TOOL_CAPABILITIES`,
    );
  }

  // 3b. THE IAM FENCE AND THIS RESOLVER MUST NOT BECOME TWO DEFINITIONS OF ONE SET. Present only
  //     once `mtp/provisioned-tenant-access` has merged; the D15b assertion above does not depend
  //     on it. See `readBaseToolPermissionsIfDeclared` for why containment and not equality.
  const fenceKeys = readBaseToolPermissionsIfDeclared();
  if (fenceKeys) {
    for (const key of fenceKeys) {
      assert.ok(
        heldKeys.has(key),
        `BASE_TOOL_PERMISSIONS lets every tenant hold ${key} while no base-tool capability pack grants it; the IAM fence and the entitlement resolver have drifted into two disagreeing definitions of the base-tool surface`,
      );
    }
  }

  // 4. DROPPING A MODULE DROPS EXACTLY THAT MODULE. Set equality is what makes this checkable: a
  //    containment check cannot tell "analytics went away" from "analytics is still there".
  const businessModules = migrationSets.business;
  for (const dropped of businessModules) {
    const withoutOne = resolveCapabilities({
      baseTools,
      tierAttributes: byPlanId.get('business').entitlements.capabilities,
      moduleSet: businessModules.filter((module) => module !== dropped),
    });
    assertComposedSetIsExact(
      withoutOne,
      CUSTOMER_FEATURES_BEFORE_D15.business.filter((capability) => capability !== dropped),
      `business without the ${dropped} module must lose ${dropped} and nothing else`,
    );
  }

  // 5. AN ACTIVE GRANT ADDS, AND IS VISIBLE AS AN ADDITION. `forensics` is the case the owner's
  //    superseded table named in no tier at all, so it is the honest example of a capability that
  //    can only arrive by composition or by gift.
  assertComposedSetIsExact(
    resolveCapabilities({
      baseTools,
      tierAttributes: [],
      moduleSet: [],
      grantCapabilities: ['forensics'],
    }),
    [...baseTools, 'forensics'],
    'a grant adds its capabilities on top of the base tools and nothing else',
  );
});

test('the composition assertion refuses a capability nobody composed', () => {
  // The negative control for `assertComposedSetIsExact`. Weakening it to containment — "every
  // expected id is present" — makes this throw-case pass, which is the whole point of stating it:
  // the failure that matters is a capability APPEARING, and containment is blind to exactly that.
  const baseTools = readBaseToolCapabilities();
  assert.doesNotThrow(() =>
    assertComposedSetIsExact(
      resolveCapabilities({ baseTools, tierAttributes: [], moduleSet: ['analytics'] }),
      [...baseTools, 'analytics'],
      'control',
    ),
  );
  assert.throws(
    () =>
      assertComposedSetIsExact(
        resolveCapabilities({ baseTools, tierAttributes: [], moduleSet: ['analytics', 'lnpr'] }),
        [...baseTools, 'analytics'],
        'an uncomposed capability must be refused',
      ),
    /an uncomposed capability must be refused/,
  );
});

test('every id the D15 migration composes is a real, sellable capability pack', () => {
  const packs = readCapabilityPacks();
  const baseTools = readBaseToolCapabilities();
  const migrationSets = readD15MigrationModuleSets();

  const composed = Object.entries(migrationSets);
  assert.ok(composed.length > 0, `${tenantModulesPath} migration table extracted empty`);

  for (const [planId, moduleSet] of composed) {
    assert.ok(Array.isArray(moduleSet), `${planId} migration entry must be an array`);
    for (const module of moduleSet) {
      // A module key that is not a capability pack grants NOTHING: D15 says module keys "map 1:1
      // onto the existing capability-pack catalog", so an id with no pack behind it reads as a sale
      // and opens no screen. `operations-ledger` is the live example — D15 names it as a module and
      // no such pack exists, which is why it is not composed onto anybody here.
      const pack = packs.get(module);
      assert.ok(
        pack,
        `${planId} composes module "${module}", which is not a capability pack id; a module key with no pack behind it is a sale that opens nothing`,
      );
      assert.notEqual(
        pack.authSurface,
        'machine',
        `${planId} composes machine-surface pack "${module}"; AGENTS.md forbids a user credential standing in for a device, so a machine pack must never be sold to a human as a feature`,
      );
      assert.equal(
        baseTools.includes(module),
        false,
        `${planId} composes base tool "${module}" as a module; every customer already has it, and selling it implies a customer who did not buy it does not`,
      );
    }
  }
});

/**
 * A HARD MERGE-ORDER AND DEPLOY-ORDER CONSTRAINT, ENFORCED HERE RATHER THAN WRITTEN IN A COMMENT
 * SOMEBODY HAS TO REMEMBER TO DELETE.
 *
 * THE TWO DEPLOY FILES THIS LANE CHANGES ARE THE SUBJECT, and they are named here because an
 * earlier report of this lane claimed it "touched no `deploy/**` file at all", which is FALSE and
 * would have sent a reviewer straight past them: `deploy/config/environments/veyviz-staging.json`
 * and its rendered twin `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`. Both
 * changes are legitimate — the Helm file is renderer output and `render-greenfield-target-profile.mjs`
 * moved with it — but what they DO is move every product feature off the seeded plans' tier
 * attribute lists (`starter` 9 ids -> 0, `business` 12 -> 2) and onto the tenant row's `moduleSet`.
 *
 * From that moment a row WITHOUT a `moduleSet` no longer resolves to the customer's real feature
 * set; it resolves to base tools alone. ALL THREE WRITERS OF THAT FIELD MISS SUCH A ROW:
 *
 *   - the D15 boot sweep filters on `ROLE_REPAIR_LIFECYCLE_STATES` — ACTIVE and SUSPENDED only
 *   - `mintOrAdoptDraft` stamps it on a NEW draft; the adopt branch backfills nothing
 *   - `composeModules` needs an operator
 *
 * Measured against the seeded catalogue: `starter` with `moduleSet` absent resolves 7 capabilities,
 * with it migrated 9 (+`analytics`, +`watchlist`). Two reachable paths, both live on this cell: an
 * operator pressing Retry on a parked `PROVISIONING_FAILED` tenant — the exact action the console
 * lane exists to enable, on the exact three tenants sitting there — and a create still in flight
 * across the deploy, whose DRAFT was minted by the previous revision. Either way the customer comes
 * up ACTIVE missing Analytics and Watchlist (starter) or Analytics, Watchlist and Number-plate
 * (business) for the whole life of the pod, while the Plan & Features screen reads `converged` with
 * every module box unchecked and the origin "nothing was recorded" — all literally true, so NOTHING
 * FLAGS IT. It self-heals only at the next tenancy pod start.
 *
 * `mtp/d15-modules-schema` closes it: `runBootstrapIamRoles` refuses, retryably, when the row
 * carries no `moduleSet` and the migration table names one for its plan (`moduleSetNotComposedYet`,
 * plus `composeUncomposedCreate` for the create path). This gate is what stops the emptied catalogue
 * reaching a cluster without it. It also makes moot a second unpinned ordering: today the migration
 * only beats the repair poller because `TenancyService` is listed first in `tenancy.module.ts`
 * providers, which nothing asserts.
 *
 * ponytail: a PRESENCE check on the guard's identifier, not a behavioural one. It answers "did the
 * sibling land?" and nothing else, which is the entire question an ordering constraint asks — the
 * sibling's own suite proves the guard works. It is unconditional and cannot fail open, and it does
 * not retire once both branches are on trunk: it then pins that the guard is not deleted while the
 * seeded plans' features still live in the migration table.
 */
test('an emptied tier catalogue is not deployable without the guard on an uncomposed row', () => {
  const migrationSets = readD15MigrationModuleSets();
  const composedIds = Object.values(migrationSets).flat();
  assert.ok(
    composedIds.length > 0,
    `${tenantModulesPath} migration table extracted empty; if the seeded plans genuinely carry their features as tier attributes again, re-read this test before deleting it`,
  );

  const engineSource = fs.readFileSync(tenantOperationEnginePath, 'utf8');
  assert.ok(
    engineSource.includes('moduleSetNotComposedYet'),
    `${tenantOperationEnginePath} carries no uncomposed-row guard while the seeded plans' product features live in D15_MIGRATION_MODULE_SETS. Merge mtp/d15-modules-schema (7303e924 or later) BEFORE this catalogue reaches a cluster: without it an operator Retry on a parked tenant, or a create in flight across the deploy, brings the customer up ACTIVE with modules missing and the console reading converged, self-healing only at the next tenancy pod start`,
  );
});

test('staging-rendered IAM can resolve tenancy and tenancy admits IAM on 7015', () => {
  const stagingValues = yaml.load(fs.readFileSync(stagingValuesPath, 'utf8'));
  assert.equal(stagingValues.iamService?.enabled, true, 'staging must render iam-service');

  const ownerServices = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml',
    'utf8',
  );
  const iamConfig = ownerServices.match(
    /name: iam-service-config[\s\S]*?^data:\n(?<data>[\s\S]*?)^---$/m,
  );
  assert.ok(iamConfig?.groups?.data, 'iam-service-config template must exist');
  assert.match(iamConfig.groups.data, /^  TENANCY_SERVICE_HOST: tenancy-service$/m);
  assert.match(iamConfig.groups.data, /^  TENANCY_SERVICE_PORT: "7015"$/m);

  // DECLARED CEILING, not fixed here. The IAM pod turns internal TLS on from
  // INTERNAL_SERVICE_TLS_ENABLED (extracted-owner-services.yaml), while api-gateway-core-config
  // keys the same hop off TENANCY_SERVICE_TLS_ENABLED. Both render 'true' in values.yaml, and the
  // tenancy listener reads TENANCY_SERVICE_TLS_ENABLED first and falls back to
  // INTERNAL_SERVICE_TLS_ENABLED, defaulting on -- so nothing diverges today. The hazard is an
  // operator flipping one flag and not the other, and the client that would break lives in
  // services/**, outside this lane.
  assert.match(iamConfig.groups.data, /^  INTERNAL_SERVICE_TLS_ENABLED: "true"$/m);

  // `loadAll`, and the policy is SELECTED rather than assumed to be the only document. This file
  // carries tenancy's ingress boundary AND its egress boundary since the tenant-purge fan-out was
  // wired, so a single-document `load` throws "expected a single document in the stream" -- and a
  // naive fix of taking `[0]` would silently start asserting whichever policy happens to be written
  // first, which is how an ingress assertion quietly becomes an egress one.
  const tenancyPolicies = yaml.loadAll(
    fs.readFileSync('deploy/k8s/base/platform-core/tenancy/network-policy.yaml', 'utf8'),
  );
  const tenancyIngress = tenancyPolicies.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'tenancy-service-ingress-boundary',
  );
  assert.ok(tenancyIngress, 'tenancy must keep an ingress boundary named for what it guards');
  assert.deepEqual(
    tenancyIngress.spec.policyTypes,
    ['Ingress'],
    'the document asserted below must be the ingress half of the pair',
  );
  const iamRule = tenancyIngress.spec.ingress.find((rule) =>
    rule.from?.some(
      (source) => source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'iam-service',
    ),
  );
  assert.ok(iamRule, 'tenancy ingress must admit iam-service');
  assert.ok(
    iamRule.ports?.some((port) => port.protocol === 'TCP' && port.port === 7015),
    'tenancy ingress from iam-service must be limited to TCP 7015',
  );
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/**
 * THE MENU AND THE MODULES ARE ONE DECISION, WRITTEN IN TWO PACKAGES, AND NOTHING COMPARED THEM.
 *
 * What the operator ticks on the console's Plan & Features screen is a capability pack. What the
 * customer's browser shows is a top-level menu entry, and it appears when a PERMISSION MATCHER in
 * `apps/web/lib/access-control.ts` is satisfied. Those permissions are derived from the enabled
 * packs, so the two agree only as long as each menu's matcher is confined to keys its OWN pack
 * grants. Nothing enforced that, and every way it can go wrong had gone wrong at once:
 *
 *   - Forensics accepted four `watchlist.*` keys, so a customer with Forensics switched OFF and
 *     Watchlist ON had Forensics in their sidebar. Measured on the cell, and the defect the owner
 *     reported.
 *   - Analytics accepted `analytics.lnpr.read`, which the `lnpr` pack grants, so buying LPR alone
 *     produced an Analytics entry. Same shape, one module over, and nobody had hit it yet.
 *   - Devices was granted by no pack and named in no menu, so the screen that enrols the connector
 *     -- the step that makes a camera exist at all -- was reachable by nobody.
 *   - Reports was a SELLABLE module with a real page and no menu entry and no link anywhere: paid
 *     for, and unreachable.
 *   - Two matchers accepted keys (`watchlist.matches.read`, `analytics.tree_grid.read`) that no pack
 *     grants at all, because the gateway carries no route for them. Inert, and worse than inert:
 *     they read as coverage.
 *
 * Each was a one-line difference between two files that no person and no gate read together. This
 * test reads them together. It parses rather than imports because the catalog is deliberately kept
 * out of the `@veyviz/shared` barrel (it would ship ~38 KB of deployment schemas to every browser),
 * and because `access-control.ts` is TypeScript that a node:test runner cannot load directly.
 *
 * Both exception lists are ASSERTED as exact sets rather than skipped, so an exception that is added
 * -- or one that is quietly fixed and then regresses -- reddens here instead of passing silently.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');

/**
 * `settings` is a HUB, and its exception is a product fact rather than a defect. The page hosts the
 * sub-sections of other modules -- alert types, LPR settings, report recipients -- so a matcher
 * confined to `admin-iam`'s own keys would describe it wrongly. It is on a BASE pack every customer
 * holds, so widening it opens nothing that was closed: each sub-section gates itself inside.
 *
 * `operationsLedger` is declared by NO capability pack, so no console composition can sell or open
 * it. That is a real gap in an unfinished product area, not a wiring mistake, and the owner has set
 * the area aside. It is named here so it stays visible rather than becoming background noise.
 */
const MENUS_ACCEPTING_OTHER_MODULES_KEYS = ['settings'];
const MENUS_NO_CAPABILITY_PACK_DECLARES = ['operationsLedger'];

/** The `[...]` literal after a named binding, matched by bracket depth so nested arrays survive. */
function balancedLiteral(source, marker, open, close) {
  const at = source.indexOf(marker);
  assert.ok(at >= 0, `could not find ${marker}`);
  const start = source.indexOf(open, at);
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === open) depth += 1;
    else if (source[index] === close) {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`unbalanced ${open}${close} after ${marker}`);
}

function capabilityPacks() {
  const source = read('libs/shared/src/domain/capability-pack-catalog.ts');
  const literal = balancedLiteral(source, 'CAPABILITY_PACK_CATALOG = [', '[', ']')
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\/\/[^\n]*/gu, '');
  // The literal is data — ids, version strings, permission keys and enum-ish unions. It contains no
  // calls and no identifiers, which the assertion below enforces rather than assumes, so evaluating
  // it cannot execute anything the catalog did not declare.
  assert.match(literal, /^[\s\S]*$/u);
  assert.ok(
    !/\b(require|import|process|eval|Function)\b/u.test(literal),
    'the capability pack literal must be plain data',
  );
  return Function(`"use strict"; return (${literal});`)();
}

/** menuId -> the union of permissions granted by every pack declaring that menu id. */
function permissionsGrantedPerMenu() {
  const granted = new Map();
  for (const pack of capabilityPacks()) {
    for (const menuId of pack.menuIds) {
      const set = granted.get(menuId) ?? new Set();
      for (const permission of pack.permissions) set.add(permission);
      granted.set(menuId, set);
    }
  }
  return granted;
}

/** menuId -> the exported matcher constant name, read from the map the sidebar actually uses. */
function menuMatcherNames() {
  const literal = balancedLiteral(
    read('apps/web/lib/menu-config.ts'),
    'TOP_LEVEL_MENU_MATCHERS',
    '{',
    '}',
  );
  const names = new Map();
  for (const [, menuId, constant] of literal.matchAll(/^\s*(\w+):\s*(\w+),/gmu)) {
    names.set(menuId, constant);
  }
  return names;
}

/** The permission keys a named matcher accepts, across its `any` / `all` / prefix lists. */
function matcherKeys(constantName) {
  const source = read('apps/web/lib/access-control.ts');
  const at = source.indexOf(`export const ${constantName}`);
  assert.ok(at >= 0, `${constantName} is not exported from access-control.ts`);
  const literal = balancedLiteral(source.slice(at), constantName, '{', '}');
  return [...literal.matchAll(/'([a-z_]+\.[a-z_]+\.[a-z_]+)'/gu)].map(([, key]) => key);
}

test('every top-level menu is unlocked only by its own module', () => {
  const granted = permissionsGrantedPerMenu();
  const matchers = menuMatcherNames();
  assert.ok(matchers.size > 0, 'no menu matchers parsed — this gate would pass vacuously');

  const undeclared = [];
  const foreign = [];

  for (const [menuId, constantName] of matchers) {
    const keys = matcherKeys(constantName);
    assert.ok(keys.length > 0, `${menuId}: ${constantName} accepts no permission key at all`);

    const own = granted.get(menuId);
    if (!own) {
      undeclared.push(menuId);
      continue;
    }
    const strangers = keys.filter((key) => !own.has(key));
    if (strangers.length === 0) continue;
    if (MENUS_ACCEPTING_OTHER_MODULES_KEYS.includes(menuId)) {
      foreign.push(menuId);
      continue;
    }
    assert.fail(
      `${menuId} (${constantName}) is unlocked by keys its own capability pack does not grant: ` +
        `${strangers.join(', ')} — a customer who did not buy this module gets it in their ` +
        `sidebar, or a key nothing can hold is pretending to gate it`,
    );
  }

  assert.deepEqual(
    undeclared.sort(),
    [...MENUS_NO_CAPABILITY_PACK_DECLARES].sort(),
    'the set of menus no capability pack declares changed: a new one is a screen the console can ' +
      'never sell, and one that disappeared should be taken off the exception list',
  );
  assert.deepEqual(
    foreign.sort(),
    [...MENUS_ACCEPTING_OTHER_MODULES_KEYS].sort(),
    'the set of menus unlocked by another module’s keys changed: a new one leaks a screen the ' +
      'customer did not buy, and one that no longer does should be taken off the exception list',
  );
});

/**
 * EVERY PERMISSION A MODULE GRANTS MUST BE A NAME THE PRODUCT ACCEPTS BACK.
 *
 * `permission-catalog.ts` says what a permission IS; `RoleUpsertSchema` and `iam.service.ts` refuse
 * any key that is not in it. `capability-pack-catalog.ts` says which permissions a customer's modules
 * GRANT, and the tenant role bootstrap writes them straight into the role WITHOUT consulting the
 * catalog. So a key on a pack and not in the catalog reaches a real customer's role and is then
 * refused the moment anything validates that role.
 *
 * Measured on the cell: `billing.subscription.read` and the three `integrations.*` keys were granted
 * and uncatalogued, and because the Access Control screen loads a role's FULL permission list into
 * its Edit dialog and posts all of it, saving `prod.admin` was refused with "One or more validations
 * failed" no matter what the operator ticked. Legacy env-bootstrapped tenants carried none of the
 * four, so their roles saved and nothing looked broken -- the failure existed only for customers the
 * console created.
 */
test('every permission a capability pack grants is in the canonical permission catalog', () => {
  const catalogSource = read('libs/shared/src/domain/permission-catalog.ts');
  const literal = balancedLiteral(catalogSource, 'CANONICAL_PERMISSION_CATALOG', '{', '}');
  assert.ok(
    !/\b(require|import|process|eval|Function)\b/u.test(literal),
    'the permission catalog literal must be plain data',
  );
  const catalog = Function(`"use strict"; return (${literal});`)();

  const known = new Set();
  for (const [service, resources] of Object.entries(catalog)) {
    for (const [resource, actions] of Object.entries(resources)) {
      for (const action of actions) known.add(`${service}.${resource}.${action}`);
    }
  }
  assert.ok(known.size > 0, 'no canonical permissions parsed — this gate would pass vacuously');

  const uncatalogued = new Set();
  for (const pack of capabilityPacks()) {
    for (const permission of pack.permissions) {
      if (!known.has(permission)) uncatalogued.add(`${pack.id}: ${permission}`);
    }
  }

  assert.deepEqual(
    [...uncatalogued].sort(),
    [],
    'a capability pack grants a permission the canonical catalog does not name — the bootstrap ' +
      'writes it into a real customer’s role and every role save is then refused, which is ' +
      'how "One or more validations failed" reached the owner',
  );
});

test('every menu a capability pack declares exists in the web menu, and the reverse', () => {
  const declared = new Set(
    capabilityPacks()
      .flatMap((pack) => pack.menuIds)
      // `appShell` and `health` are platform-core internals, never sidebar entries — recorded in the
      // catalog beside them. They are excluded by name so a THIRD non-menu id cannot slip in by
      // widening a rule.
      .filter((menuId) => !['appShell', 'health'].includes(menuId)),
  );
  const web = new Set(menuMatcherNames().keys());

  const soldButUnreachable = [...declared].filter((menuId) => !web.has(menuId));
  assert.deepEqual(
    soldButUnreachable,
    [],
    'a capability pack sells a menu the web app has no entry for — the customer pays for it and ' +
      'has no way to open it, which is exactly how Reports shipped',
  );

  const inWebOnly = [...web].filter((menuId) => !declared.has(menuId));
  assert.deepEqual(
    inWebOnly.sort(),
    [...MENUS_NO_CAPABILITY_PACK_DECLARES].sort(),
    'the web app offers a menu no capability pack declares: nothing the console can tick will ' +
      'ever grant it, so it is either unsellable or the pack is missing its menu id',
  );
});

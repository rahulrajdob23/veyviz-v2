import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import './recurring-billing-entitlements.test.mjs';

// Source-based gate for the L0 tenancy contract set (multi-tenant provisioning, gate G2).
//
// It reads sources, never package dist output: CI runs `contracts:test` without building the
// workspace, so an import of `@veyviz/contracts` would either fail or silently test a stale
// build. Same discipline as tools/contracts/internal-rpc-source.test.mjs.
//
// Every assertion here is structural, not a count (delivery/03 class-3 rule): each one is
// designed so a real regression flips it red, and each was mutation-proven when it landed.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readRepoFile(relativePath) {
  return readFile(path.join(repoRoot, relativePath), 'utf8');
}

function sliceBetween(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `${label}: start marker not found: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `${label}: end marker not found: ${endMarker}`);
  return source.slice(start + startMarker.length, end);
}

// Both quote styles. The generated catalog and these sources are prettier-formatted with single
// quotes today, but a prettier config change must not silently turn the collision/ownership guard
// below into a no-op that passes because it stopped finding anything.
function stringLiteralsIn(block) {
  return [...block.matchAll(/['"]([^'"]*)['"]/g)].map((match) => match[1]);
}

function escapeForRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Which authorities hand their tenant purge to another service, as `Map<delegator, delegate>`.
 *
 * PARSED PER ENTRY BY SLICING BETWEEN CONSECUTIVE `serviceId:` POSITIONS, not by one lazy regex
 * across the whole block. A `/serviceId: '(...)'[\s\S]*?tenantPurgeDelegatedTo: '(...)'/` pairs the
 * FIRST serviceId in the file with the first delegation that appears anywhere after it — so a
 * delegation declared on the eleventh authority would be attributed to the first, and the two tests
 * below would then demand the wrong service carry the collections. Slicing keeps a field with the
 * object literal it was written in.
 *
 * Comments are stripped first: this file documents `tenantPurgeDelegatedTo` in prose at the type
 * definition and inside the entries, and a doc comment naming the field is not a declaration of it.
 */
function purgeDelegations(authorityBlock) {
  const source = codeWithoutComments(authorityBlock);
  const starts = [...source.matchAll(/serviceId:\s*'([^']+)'/g)];
  const delegations = new Map();
  for (const [index, match] of starts.entries()) {
    const entry = source.slice(match.index, starts[index + 1]?.index ?? source.length);
    const delegate = /tenantPurgeDelegatedTo:\s*'([^']+)'/.exec(entry);
    if (delegate) delegations.set(match[1], delegate[1]);
  }
  return delegations;
}

// Strips comments so a check that forbids a token in CODE does not also forbid documenting why
// the token is forbidden.
function codeWithoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

// Node built-ins that break a browser bundle if any module reachable from the `@veyviz/shared`
// barrel imports them. Not exhaustive by design — it is the set that actually shows up in server
// code that drifts into a shared module.
const NODE_BUILTIN_MODULES = [
  'fs',
  'path',
  'os',
  'crypto',
  'util',
  'stream',
  'buffer',
  'events',
  'child_process',
  'http',
  'https',
  'net',
  'tls',
  'zlib',
  'url',
  'worker_threads',
];

// `libs/shared` is bundled into apps/web. A Node built-in import or a Buffer reference in any
// module reachable from its barrel breaks the browser build, so it is caught here rather than in
// a Next.js bundle.
function assertBrowserSafe(source, label) {
  const code = codeWithoutComments(source);
  assert.doesNotMatch(code, /\bBuffer\b/, `${label} must not reference the Node Buffer type`);
  // A `node:` or bare-builtin specifier in IMPORT POSITION, any of the three quote styles.
  // Codex round 3: the previous bare `/['"]node:/` also failed an ordinary string like
  // `'node:offline'`, the builtin rule matched `Array.from('url')`, and both missed the
  // backtick form `await import(\`node:fs\`)`. The lookbehind keeps member accesses like
  // `.from(...)` out — a property is not an import keyword.
  const importPosition = String.raw`(?<![.\w$])(?:from|import|require)\s*\(?\s*`;
  assert.doesNotMatch(
    code,
    new RegExp(`${importPosition}['"\`]node:`),
    `${label} must not import a node: built-in module`,
  );
  // Bare specifiers resolve to the same built-ins without the `node:` prefix.
  for (const builtin of NODE_BUILTIN_MODULES) {
    assert.doesNotMatch(
      code,
      new RegExp(`${importPosition}['"\`]${builtin}['"\`]`),
      `${label} must not import the bare Node built-in '${builtin}'`,
    );
  }
}

// The generated catalog names the directory a handler lives in, which is not always the bare
// serviceId. Enumerated, never pattern-matched: the old `startsWith(`${serviceId}-`)` rule also
// accepted `services/runtime-config-refresher`, which exists and is NOT the owner of
// `runtime-config.tenant.purge` — the controller is. There is no `services/runtime-config`
// directory, so `runtime-config` maps to the controller alone; add a mapping here only with the
// directory listing in hand.
const HANDLER_DIRECTORY_OWNERS = {
  'runtime-config': ['runtime-config-controller'],
};

function handlerIsOwnedBy(handlerPath, serviceId) {
  const match = handlerPath.match(/^services\/([^/]+)\//);
  if (!match) return false;
  return (HANDLER_DIRECTORY_OWNERS[serviceId] ?? [serviceId]).includes(match[1]);
}

function generatedCommandEntry(sourcesBlock, command) {
  const match = sourcesBlock.match(
    new RegExp(`\\{\\s*command:\\s*['"]${escapeForRegExp(command)}['"],([\\s\\S]*?)\\n {2}\\},`),
  );
  return match ? match[1] : null;
}

test('every database authority has exactly one tenant purge command, and no stray ones', async () => {
  // Pack 06 WI-4 requires a `"<service>.tenant.purge"` per data authority "none forgotten",
  // with a completeness test that diffs the authority list against the implemented purge
  // commands. This is that test. It reads the authority file rather than a hand-kept copy, so
  // registering a new authority WITHOUT adding its purge command fails here, at contract time,
  // instead of leaving a tenant's data behind at purge time.
  const authoritySource = await readRepoFile('libs/data-authority/src/database-authority.ts');
  const authorityBlock = sliceBetween(
    authoritySource,
    'export const SERVICE_DATABASE_AUTHORITIES = [',
    '] as const satisfies readonly ServiceDatabaseAuthority[];',
    'SERVICE_DATABASE_AUTHORITIES',
  );
  const serviceIds = [...authorityBlock.matchAll(/serviceId:\s*'([^']+)'/g)].map(
    (match) => match[1],
  );
  assert.ok(
    serviceIds.length >= 14,
    `expected the data-authority catalog to still list its services, parsed ${serviceIds.length}`,
  );
  assert.equal(
    new Set(serviceIds).size,
    serviceIds.length,
    'SERVICE_DATABASE_AUTHORITIES has a duplicate serviceId',
  );

  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');
  const purgeBlock = sliceBetween(
    tenancySource,
    'export const TENANT_PURGE_COMMANDS = [',
    '] as const;',
    'TENANT_PURGE_COMMANDS',
  );
  const purgeCommands = stringLiteralsIn(purgeBlock);
  assert.equal(
    new Set(purgeCommands).size,
    purgeCommands.length,
    'TENANT_PURGE_COMMANDS has a duplicate entry',
  );

  // IAM owns tenant bindings, roles and revocations but is not a SERVICE_DATABASE_AUTHORITIES
  // entry, so it is added explicitly. The survivors come back OUT: pack 06 lines 78-84 exclude
  // policy-audit's hash chain and the tenancy tombstone from purge on purpose, and a generic
  // "invoke every purge command" orchestration must never be handed a command that deletes
  // compliance evidence. Parsed from the source, not restated here, so the two lists cannot
  // drift: dropping a survivor entry puts its purge command back into `expected` while the
  // declared list still lacks it, and this diff goes red.
  const survivorBlock = sliceBetween(
    tenancySource,
    'export const TENANT_PURGE_SURVIVORS = [',
    '] as const;',
    'TENANT_PURGE_SURVIVORS',
  );
  const survivors = new Set(stringLiteralsIn(survivorBlock));
  // Pinned exactly, not spot-checked. Two `has()` checks let the list GROW: adding `recordings`
  // here silently exempts that service's data from purge and removes its command from `expected`
  // at the same time, so the completeness diff below stayed green too. An extra survivor is a
  // deletion bypass, so it has to be an explicit contract change, not an append.
  assert.deepEqual(
    [...survivors].sort(),
    ['policy-audit', 'tenancy'],
    'TENANT_PURGE_SURVIVORS must be exactly policy-audit and tenancy',
  );

  // A DELEGATING AUTHORITY GETS NO COMMAND OF ITS OWN, and that is not a hole because the second
  // test below forces its collections onto the delegate's list. `runtime-config` is the only one:
  // `services/runtime-config-controller` opens no internal-RPC listener, so a command addressed to
  // it is a walk step nothing can answer. See the field's doc comment in the authority file.
  const delegations = purgeDelegations(authorityBlock);
  for (const [delegator, delegate] of delegations) {
    assert.ok(
      serviceIds.includes(delegate),
      `${delegator} delegates its purge to ${delegate}, which is not a database authority`,
    );
    assert.ok(
      !survivors.has(delegate),
      `${delegator} delegates its purge to ${delegate}, which is a survivor and is never purged`,
    );
    assert.notEqual(delegator, delegate, `${delegator} cannot delegate its purge to itself`);
    assert.ok(
      !delegations.has(delegate),
      `${delegator} delegates to ${delegate}, which delegates onward — a chain has no handler at the end`,
    );
  }

  const expected = new Set(
    [...serviceIds, 'iam']
      .filter((id) => !survivors.has(id) && !delegations.has(id))
      .map((id) => `${id}.tenant.purge`),
  );
  assert.deepEqual(
    [...new Set(purgeCommands)].sort(),
    [...expected].sort(),
    'TENANT_PURGE_COMMANDS must be exactly SERVICE_DATABASE_AUTHORITIES serviceIds plus iam, minus TENANT_PURGE_SURVIVORS and minus delegating authorities',
  );

  for (const command of purgeCommands) {
    assert.match(command, /^[a-z0-9-]+\.tenant\.purge$/, `purge command misnamed: ${command}`);
  }
});

/**
 * The anti-fake-handler rule reaches down to the COLLECTION, and this is what keeps its list true.
 *
 * `readPurgeResult` refuses a success whose `deleted` map does not name every collection the owner is
 * declared to own — that is what closed `{ok: true, deleted: {}}`, a stub answer that used to walk the
 * entire fan-out having enumerated nothing. The list it checks against lives in
 * `TENANT_PURGE_OWNED_COLLECTIONS` in `@veyviz/contracts`, restated from two sources because contracts
 * is a leaf that every service loads and must not gain a dependency to read twenty strings.
 *
 * SO THE RESTATEMENT IS DIFFED HERE, AGAINST BOTH SOURCES, in the same test file and by the same
 * mechanism that already keeps `TENANT_PURGE_COMMANDS` equal to the catalog's service ids. Every
 * command's list comes from its owner's `ownsCollectionsOrTables`; `iam` is not a catalog member
 * — the same exception the command list documents — so its list is diffed against `PURGED_COLLECTIONS`
 * in the IAM service instead. Without the iam half the rule would exempt the ONLY handler that exists.
 *
 * A DELEGATING AUTHORITY'S COLLECTIONS ARE ADDED TO ITS DELEGATE'S EXPECTED LIST, and this is the half
 * that keeps a delegation from being a hole. `runtime-config` has no command of its own, because its
 * service has no internal-RPC listener; if its collections simply left the map with it, they would be
 * owned by a command nobody sends and named by no list `readPurgeResult` checks — deleted by nobody,
 * with nothing red anywhere. Folded into `topology.tenant.purge`, topology's reply is refused unless
 * it carries a count for each of them.
 *
 * WHAT GOES RED HERE: adding a collection to a data authority without adding it to the map (a purge
 * that reports success for a collection nobody was asked about), removing one from the map (the same
 * hole, one collection wide), renaming one on either side, adding a purge command with no entry at
 * all — which is the `{}` hole restored for that owner — and delegating an authority without giving
 * its collections to the delegate.
 */
test('every purge command declares exactly the collections its owner is declared to own', async () => {
  const authoritySource = await readRepoFile('libs/data-authority/src/database-authority.ts');
  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');
  const iamSource = await readRepoFile('services/iam/src/domain/tenant-purge.service.ts');

  // Keyed by serviceId, read from the catalog entries themselves rather than from a restated order:
  // a `serviceId` and the `ownsCollectionsOrTables` that follows it inside the SAME object literal.
  const owned = new Map();
  for (const entry of authoritySource.matchAll(
    /serviceId: '([^']+)'[\s\S]*?ownsCollectionsOrTables: \[([^\]]*)\]/g,
  )) {
    owned.set(entry[1], stringLiteralsIn(entry[2]));
  }
  assert.ok(
    owned.size >= 14,
    `expected the catalog to still declare collections per service, parsed ${owned.size}`,
  );
  owned.set(
    'iam',
    stringLiteralsIn(
      sliceBetween(iamSource, 'const PURGED_COLLECTIONS = [', '] as const;', 'PURGED_COLLECTIONS'),
    ),
  );

  // ONE LOGICAL COLLECTION, ONE OWNER — and until now NOTHING held that.
  //
  // Two documents claimed `tools/deploy/validate-mongodb-authority.test.mjs` enforced it. It does
  // not: that file asserts `ok`, a project name, an authority count and two phases, and
  // `validate-mongodb-authority.mjs` never reads `ownsCollectionsOrTables` at all. Its subject is
  // `vevyiz-tenants`, which is not a deploy target. So the invariant was documented and unguarded,
  // which F1 in this same review has just finished proving is worth nothing.
  //
  // It belongs here because this is the file that already parses every owner's list. What goes red:
  // declaring one collection name under two service ids. That is a real defect, not a style rule —
  // two purge handlers would each be asked for a name only one of them can delete, and whichever
  // answered 0 would satisfy `readPurgeResult` while the customer's rows survived under the other.
  const claimants = new Map();
  for (const [serviceId, collections] of owned) {
    for (const collection of collections) {
      if (!claimants.has(collection)) claimants.set(collection, []);
      claimants.get(collection).push(serviceId);
    }
  }
  assert.ok(
    claimants.size > 40,
    `parsed only ${claimants.size} collection names across all owners`,
  );
  assert.deepEqual(
    [...claimants]
      .filter(([, services]) => services.length > 1)
      .map(([collection, services]) => `${collection}: ${services.sort().join(', ')}`),
    [],
    'a logical collection name is declared owned by more than one service',
  );

  const declaredBlock = sliceBetween(
    tenancySource,
    'export const TENANT_PURGE_OWNED_COLLECTIONS: Readonly<\n  Record<TenantPurgeCommand, readonly string[]>\n> = {',
    '\n};',
    'TENANT_PURGE_OWNED_COLLECTIONS',
  );
  const purgeCommands = stringLiteralsIn(
    sliceBetween(
      tenancySource,
      'export const TENANT_PURGE_COMMANDS = [',
      '] as const;',
      'TENANT_PURGE_COMMANDS',
    ),
  );

  const delegations = purgeDelegations(
    sliceBetween(
      authoritySource,
      'export const SERVICE_DATABASE_AUTHORITIES = [',
      '] as const satisfies readonly ServiceDatabaseAuthority[];',
      'SERVICE_DATABASE_AUTHORITIES',
    ),
  );

  for (const command of purgeCommands) {
    const declared = stringLiteralsIn(
      sliceBetween(declaredBlock, `'${command}': [`, ']', `${command} collections`),
    );
    const owner = command.slice(0, command.indexOf('.'));
    const expected = owned.get(owner);
    assert.ok(expected, `no collection list on record for ${command}`);
    // Plus whatever this owner purges on another authority's behalf. Concatenated rather than
    // unioned: two authorities that declare the same collection name is a mis-assignment somewhere,
    // and a duplicate has to fail this diff rather than be quietly absorbed.
    const delegated = [...delegations]
      .filter(([, delegate]) => delegate === owner)
      .flatMap(([delegator]) => owned.get(delegator) ?? []);
    assert.deepEqual(
      [...declared].sort(),
      [...expected, ...delegated].sort(),
      `TENANT_PURGE_OWNED_COLLECTIONS['${command}'] must be exactly the collections its owner declares, plus any it purges by delegation`,
    );
    assert.ok(
      declared.length > 0,
      `${command} must name at least one collection, or {} passes again`,
    );
  }

  // No entry for a command that is not purged: a stray key is a rule nothing enforces, and on a
  // survivor it would read as a purge contract for evidence that must never be purged.
  const declaredCommands = [...declaredBlock.matchAll(/^ {2}'([^']+)': \[/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    [...declaredCommands].sort(),
    [...purgeCommands].sort(),
    'TENANT_PURGE_OWNED_COLLECTIONS must have exactly one entry per TENANT_PURGE_COMMANDS entry',
  );
});

test('the platform permission block is exactly the declared pack 05 keys and additions', async () => {
  // IAM validates every permission key against CANONICAL_PERMISSION_CATALOG
  // (services/iam/src/domain/iam.service.ts isKnownCanonicalPermission). This block is what
  // makes `platform.tenants.view` and its siblings valid keys at all; dropping or renaming one
  // silently un-grants a platform role, so the set is pinned here rather than counted.
  const catalogSource = await readRepoFile('libs/shared/src/domain/permission-catalog.ts');
  const platformBlock = sliceBetween(
    catalogSource,
    '\n  platform: {\n',
    '\n  },\n',
    'CANONICAL_PERMISSION_CATALOG.platform',
  );

  const actualKeys = [];
  for (const line of platformBlock.split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+):\s*\[([^\]]*)\]/);
    if (!match) continue;
    const resource = match[1];
    for (const action of stringLiteralsIn(match[2])) {
      actualKeys.push(`platform.${resource}.${action}`);
    }
  }

  const expectedKeys = [
    'platform.tenants.view',
    'platform.tenants.create',
    'platform.tenants.approve',
    'platform.tenants.suspend',
    'platform.tenants.delete',
    // Physical purge is assignable only by an explicit grant; deletion-request authority does not include it.
    'platform.tenants.purge',
    // Further post-pack-05 additions remain listed explicitly rather than folded in silently.
    // `platform.tenants.verify` gates the operator acceptance of a customer
    // whose provisioning verification could not be completed — the door out of `verify`'s park, which
    // on this cell held every customer ever created and which retry refuses by design. Pack 05
    // predates the saga having a verification step at all, so it could not have named it.
    'platform.tenants.verify',
    // Also post-pack-05, listed as additions for the same reason: the Staff screen (invite a second
    // operator, session 22). `view` lists operators + pending invitations; `invite` mints a principal
    // that will hold every key in this block, which is why it is a separate key from `view` — seeing
    // who is on staff is not being entitled to add to it.
    'platform.operators.view',
    'platform.operators.invite',
    'platform.entitlements.manage',
    'platform.placement.manage',
    'platform.support_access.request',
    'platform.support_access.approve',
    'platform.break_glass.execute',
    'platform.ai.manage',
    'platform.redis_publishers.manage',
    'platform.audit.view',
    'platform.operations.retry',
  ];

  assert.deepEqual(
    actualKeys.slice().sort(),
    expectedKeys.slice().sort(),
    'the platform permission block drifted from pack 05 WI-1',
  );
  // 14 -> 15 with verify, 15 -> 17 with the two operators keys, then 17 -> 18 with explicit purge:
  // 7 tenants + 2 operators + 1 entitlements + 1 placement + 2 support_access + 1 break_glass +
  // 1 ai + 1 redis_publishers + 1 audit + 1 operations.
  //
  // The 14 was pack 05 WI-1's own list — recorded at the time because an L0 brief asserted 15 and the
  // doc was authoritative against it. That is still the pack's count; this constant is now the pack
  // plus exactly four declared additions: verification, two staff keys and explicit physical purge.
  // None implicitly grants purge through an operator default. The deepEqual
  // above is what makes it one.
  assert.equal(actualKeys.length, 18, 'pack 05 WI-1 plus verify, two operators keys and explicit physical purge');
});

// Count moved 13 -> 14 with `tenancy.tenant.approve` (L1, work item 1), then 14 -> 15 with
// `tenancy.entitlements.resolve`. The list is pinned as a deepEqual on purpose, so growing it is an
// explicit contract edit and this comment records why each edit that has moved it did.
//
// 13 -> 14: pack 03 step 2 reads `tenant.approvedBy`, and until `tenancy.tenant.approve` existed
// NOTHING in the repo could write that field, so every tenant parked in WAITING_APPROVAL forever.
//
// 14 -> 15: `tenancy.entitlements.resolve` had shipped as a real `@MessagePattern` and was already
// in the GENERATED runtime catalogue, while this hand-kept constant omitted it. The two sources are
// consumed by different guardrails so nothing refused the command, but a generated list and a
// hand-kept list that disagree is exactly the drift this deepEqual exists to catch — so the pair is
// corrected in one commit rather than the omission being recorded as prose.
//
// 15 -> 17: `tenancy.tenant.suspend` and `tenancy.tenant.reactivate` (pack 06 WI-3, register item
// T2-2). These are the first WRITE commands on the platform tenant surface that are not a create —
// the operator console was read-only end to end, so a customer who stopped paying could be stopped
// only by a hand-written database mutation. Two names rather than one command taking a boolean, so
// the DIRECTION lives in the operation type where the console, the timeline and the permission check
// can all read it, instead of inside a payload the audit row has to be opened to interpret.
//
// A TRAP THIS EDIT WALKED INTO, RECORDED SO THE NEXT ONE DOES NOT. `stringLiteralsIn` reads the raw
// SOURCE TEXT of the array, comments included, so a JSDoc block written BETWEEN two entries and
// containing a quoted string added a phantom command to `ownerCommands` and turned this test red on
// a string that is not a command at all. Prose about a command goes above the array, never inside
// it. Same generator weakness `identity-provisioner.ts` records for `@MessagePattern`, third route.
//
// 17 -> 19: `tenancy.tenant.delete` and `tenancy.tenant.retry`, the two RECOVERY writes. Until they
// landed, a customer whose provisioning failed was both unrecoverable and unremovable: `claim`'s `$or`
// never selects a `FAILED` row, so an operation that spent its eight attempts was terminal with no
// route back, and nothing in the repository drove ANY edge of the declared deletion chain. Measured on
// the cell: three tenants at `PROVISIONING_FAILED` / `tenancy_attempts_exhausted`, accumulating, with
// a hand-written database mutation as the only recovery.
//
// `delete` REQUESTS a deletion and purges nothing — it drives one edge to `DELETION_REQUESTED`, which
// is what drops the customer out of the published `ACTIVE`-only allowlist. That is not a euphemism:
// destroying the data is `tenancy.tenant.purge`, listed below, and it is a separate command precisely
// so the two cannot be confused for one another.
//
// CORRECTED AT THE r3 INTEGRATION. This read "`TENANT_PURGE_COMMANDS` still has no handler in any
// service, so a tenancy command that claimed to purge would be claiming what nothing can do" — true
// when written, false since `iam.tenant.purge` shipped. The assertion below never depended on it.
//
// Two names rather than one `tenancy.tenant.recover` taking a verb, for the reason 15 -> 17 gives: the
// DIRECTION belongs in the operation type where the console, the timeline and the permission check can
// all read it. And they carry DIFFERENT permissions — `platform.operations.retry` against
// `platform.tenants.delete` — because re-running a converge costs a customer nothing and requesting
// their deletion has no inverse.
//
// 19 -> 20: `tenancy.tenant.accept-verification`, the THIRD recovery write, and the only one that
// settles a decision rather than re-running one. `verify` parks when nothing answers it — no attempt
// spent, re-driven every 30 s, cleared when the thing it waits on lands — and on the cell nothing ever
// landed: every customer ever created sat at `WAITING_CONFIGURATION` / `verify`, retry refuses a
// parked operation by design, and the only button on that row removed the customer. A park an operator
// cannot act on is not a disposition, however visibly it is rendered.
//
// It carries its OWN permission (`platform.tenants.verify`, an action the catalogue gained in the same
// commit) rather than sharing `platform.operations.retry`, because asking the machine to check again
// and recording the answer it could not give are not the same power.
//
// 20 -> 21: `tenancy.tenant.purge`, the DEEP PURGE. `tenancy.tenant.delete` drives one edge to
// `DELETION_REQUESTED` and its own header says so in as many words — the customer is stopped and
// their data is untouched. This is the command that walks `TENANT_PURGE_COMMANDS`, records each
// owner service's answer as its own step on the operation timeline, and lands the tenant in
// `DELETED`. Measured on the cell before it landed: a customer sitting in `DELETION_REQUESTED` with
// no route onward, because nothing in this repository drove any edge past the first.
//
// A SEPARATE COMMAND rather than more steps on the delete operation, because pack 06 requires a
// distinct second-person approval and one command cannot carry two people's decisions. The check is
// at the door — `TenancyService.purgeTenant` refuses when the tenant's own `tenant.delete` operation
// names the same actor — so an operator cannot approve their own purge and no audit row is opened
// for a request that was never authorised.
//
// Physical purge now requires the separate explicit-only platform.tenants.purge key. The
// deletion-request key remains distinct, and bootstrap/default repair never grants physical purge.
//
// No other assertion in this file was relaxed to make any of these edits pass.
test('tenancy owner commands match the declared lifecycle and owner-admission set and are only owned by their service', async () => {
  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');
  const ownerBlock = sliceBetween(
    tenancySource,
    'export const TENANCY_OWNER_COMMANDS = [',
    '] as const;',
    'TENANCY_OWNER_COMMANDS',
  );
  const ownerCommands = stringLiteralsIn(ownerBlock);

  assert.deepEqual(ownerCommands, [
    // Pack 07 WI-1, added for L4 (contract request l4-1 §2). Tenant-scoped, not platform-scope:
    // see the header on TENANCY_OWNER_COMMANDS for why PlatformCommandGuard must not cover them.
    'tenancy.ai-integration.assignment',
    'tenancy.ai-integration.create',
    'tenancy.ai-integration.delete',
    'tenancy.ai-integration.get',
    'tenancy.ai-integration.list',
    'tenancy.ai-integration.set-state',
    'tenancy.catalog.get',
    'tenancy.component-status.report',
    // The entitlement read `iam.tenant.bootstrap-roles` derives every tenant role from. Tenant-
    // scoped like the two blocks around it, and answered by the same guard-less-of-platform-scope
    // controller.
    'tenancy.entitlements.resolve',
    'tenancy.measurement-ai-plan.read-current.v1',
    'tenancy.measurement-ai-plan.read-intent.v1',
    'tenancy.measurement-ai-plan.release-hold.v1',
    'tenancy.measurement-ai-plan.withdraw.v1',
    'tenancy.operation.get',
    'tenancy.operation.list',
    // Pack 03 step 2's operator approval. Platform-scope: the tenant it approves is named by `id`,
    // never by `tenantId`, so a customer tenant cannot approve itself past PlatformCommandGuard.
    'tenancy.tenant.approve',
    'tenancy.tenant.create',
    'tenancy.tenant.capabilities.current',
    // The operator acceptance of a verification nobody could complete. The only command on this list
    // whose `reason` is REQUIRED: it is the one write that records a customer as good on a person's
    // word instead of on a machine check, so the person's word IS the record.
    'tenancy.tenant.accept-verification',
    // The deletion REQUEST. Platform-scope like every other `tenant.*` write, and the only one of them
    // that additionally demands the tenant's own slug echoed back before it will touch a customer who
    // is still being served.
    'tenancy.tenant.delete',
    'tenancy.tenant.get',
    'tenancy.tenant.list',
    // 21 -> 23: owner decision D15's console pair — the Plan & Features READ and the COMPOSE.
    //
    // `tenancy.tenant.modules.compose` is the write that makes D15 true: "the operator composes; the
    // code never enumerates". It is the FIRST production caller of `unsellableModules`, and that
    // matters rather than being a detail — a review measured that the fence the D15 schema lane
    // claimed ("an unknown id refused at the WRITE") had zero callers, so every string in a module
    // set reached the resolver ungated, and an id with no capability pack fails that tenant's whole
    // role bootstrap rather than only its own module.
    //
    // It carries `platform.entitlements.manage`, the catalogue's existing key for exactly this —
    // pack 13 §3 already says a plan is "editable only by platform.entitlements.manage through the
    // operator portal", and a per-customer composition is the other half of that authority. NOT a
    // lifecycle key: what a customer is sold is not a lifecycle act, and D15a makes it decide what
    // that customer's own administrator may hand out.
    //
    // NO IDEMPOTENCY KEY, and it is the second command after `retry` to do without one. The
    // composition IS the request — the same array sent twice is the same end state — and the
    // optimistic-concurrency fence (`expectedModuleRevision`) refuses the second one anyway, which
    // is a stronger guarantee than a key would be: it also refuses a DIFFERENT second write from
    // another operator, which is the case a key cannot see.
    'tenancy.tenant.modules.compose',
    // The read behind the screen. No assertion: it decides nothing about a customer, so the
    // gateway's `platform.tenants.view` is the whole of who may look, exactly as on
    // `tenancy.tenant.get`.
    'tenancy.tenant.plan-features.get',
    // The DEEP PURGE — the second half of a deletion, and the half that destroys data. It walks
    // TENANT_PURGE_COMMANDS one owner service at a time and lands the tenant in DELETED. A separate
    // command from delete because pack 06 requires a second-person approval and one command cannot
    // carry two people's decisions. Physical purge also requires the explicit-only purge permission.
    'tenancy.tenant.purge',
    // Fresh platform-scoped owner admission for the exact approved physical purge operation.
    'tenancy.tenant.purge_authorize_owner',
    // Fresh lifecycle admission before an owner allocates a recording writer or upload grant.
    'tenancy.tenant.recording_write_authorize',
    // Pack 06 WI-3's two lifecycle writes. Platform-scope for the same reason `approve` is: the
    // tenant acted on is named by `id`, never by `tenantId`, so a customer tenant cannot suspend or
    // reactivate itself past PlatformCommandGuard. Both additionally require an operator assertion
    // bound to the command name, so a suspend ticket cannot drive a reactivate.
    'tenancy.tenant.reactivate',
    // The re-drive. The only write on this surface that carries no idempotency key, because it opens
    // no operation — it re-arms the one already on the tenant, under a compare-and-set on its failed
    // state.
    'tenancy.tenant.retry',
    'tenancy.tenant.suspend',
  ]);
  assert.equal(
    new Set(ownerCommands).size,
    ownerCommands.length,
    'TENANCY_OWNER_COMMANDS has a duplicate entry',
  );
  for (const command of ownerCommands) {
    assert.ok(command.startsWith('tenancy.'), `not a tenancy-owned command: ${command}`);
  }

  assert.match(tenancySource, /export const PLATFORM_TENANT_ID = 'platform' as const;/);
  assert.match(tenancySource, /export const TENANCY_OWNER_SERVICE = 'tenancy-service' as const;/);

  // Collision / ownership guard.
  //
  // This contract set adds NO @MessagePattern and no gateway .send(), so today every one of these
  // names is ABSENT from the generated catalog — that passes. When L1 lands the first real
  // tenancy handler and regenerates the catalog (C14), the names become PRESENT — that passes
  // too, provided the handler that claimed each name lives in the rightful owner's service
  // directory. The absent -> correct-owner transition is therefore automatic, instead of a gate
  // that fails the first legitimate implementation by design.
  //
  // The only failure is a name present with no handler under its owner: some other service has
  // squatted on `tenancy.*` or on another service's purge command, and the contract is wrong.
  const generatedCatalog = await readRepoFile(
    'libs/contracts/src/generated/internal-command-catalog.ts',
  );
  const sourcesBlock = sliceBetween(
    generatedCatalog,
    'export const INTERNAL_COMMAND_SOURCES = [',
    '] as const satisfies readonly InternalCommandSource[];',
    'INTERNAL_COMMAND_SOURCES',
  );
  const purgeBlock = sliceBetween(
    tenancySource,
    'export const TENANT_PURGE_COMMANDS = [',
    '] as const;',
    'TENANT_PURGE_COMMANDS',
  );
  for (const command of [...ownerCommands, ...stringLiteralsIn(purgeBlock)]) {
    const owner = command.startsWith('tenancy.') ? 'tenancy' : command.split('.')[0];
    const listed = new RegExp(`['"]${escapeForRegExp(command)}['"]`).test(generatedCatalog);
    const entry = generatedCommandEntry(sourcesBlock, command);
    if (!listed && !entry) continue;

    assert.ok(
      entry,
      `${command} is in the generated catalog but has no INTERNAL_COMMAND_SOURCES entry`,
    );
    const handlers = stringLiteralsIn(
      sliceBetween(entry, 'handlers: [', ']', `${command} handlers`),
    );
    // At least one handler AND every handler owned. `some()` passed a foreign duplicate handler
    // registered alongside the rightful one, which is a squat: two services answering the same
    // command is exactly the ownership break this guard exists for.
    assert.ok(
      handlers.length > 0,
      `${command} has an INTERNAL_COMMAND_SOURCES entry with no handler at all`,
    );
    assert.ok(
      handlers.every((handlerPath) => handlerIsOwnedBy(handlerPath, owner)),
      `${command} is registered with a handler outside services/${owner} (handlers: ${handlers.join(', ') || 'none'})`,
    );
  }
});

test('the tenancy contract shapes L1 implements against are all still exported', async () => {
  // Codex finding 3: the gate checked names and labels, so deleting a whole record type stayed
  // green. Each name below is something L1 or L7 writes code against; a deletion or rename is a
  // contract break that has to be visible here, not at the other lane's compile step.
  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');
  for (const exported of [
    'TenancyTenantRecord',
    'TenancyOperationRecord',
    'TenancyOperationStepResult',
    'TenancyTenantCreateInput',
    'TenancyTenantListRequest',
    'TenancyTenantGetRequest',
    'TenancyTenantApproveRequest',
    'TenancyOperationGetRequest',
    'TenancyOperationListRequest',
    'TenancyCatalogGetRequest',
    'TenancyOperationAccepted',
    'TenantComponentStatus',
    'TENANT_PURGE_SURVIVORS',
  ]) {
    assert.match(
      tenancySource,
      new RegExp(`export (type ${exported} =|const ${exported}\\b)`),
      `tenancy-commands.ts no longer exports ${exported}`,
    );
  }

  // F1 regression guard. `cellId` is absent until the placement step reserves a cell (pack 03
  // step 3), so making it required would make every pre-placement tenant record unrepresentable
  // — and the exported-names check above cannot see field-level drift inside a type it only
  // greps for by name.
  const tenantRecordBlock = sliceBetween(
    tenancySource,
    'export type TenancyTenantRecord = {',
    '};',
    'TenancyTenantRecord',
  );
  assert.match(
    tenantRecordBlock,
    /^\s*cellId\?: string;$/m,
    'TenancyTenantRecord.cellId must stay optional until placement reserves a cell',
  );

  // The Nest TCP transport sends only `request.payload`, so the tenant a handler sees is the one
  // in the payload. Every platform-scope request must therefore pin it to the literal; losing
  // this is how L1 ends up inventing its own envelope.
  for (const requestType of [
    'TenancyTenantCreateInput',
    'TenancyTenantListRequest',
    'TenancyTenantGetRequest',
    // The approval is the one platform-scope command whose whole authorization story IS this pin:
    // unpin it and a tenant could name itself in `tenantId` and approve its own provisioning.
    'TenancyTenantApproveRequest',
    'TenancyOperationGetRequest',
    'TenancyOperationListRequest',
    'TenancyCatalogGetRequest',
  ]) {
    const block = sliceBetween(tenancySource, `export type ${requestType} = {`, '};', requestType);
    assert.match(
      block,
      /^\s*tenantId: typeof PLATFORM_TENANT_ID;$/m,
      `${requestType} must carry a payload tenantId pinned to PLATFORM_TENANT_ID`,
    );
  }

  // Pack 06's deletion chain needs approval to be its own state, distinct from "the retention
  // hold elapsed".
  const lifecycleBlock = sliceBetween(
    tenancySource,
    'export const TENANT_LIFECYCLE_STATES = [',
    '] as const;',
    'TENANT_LIFECYCLE_STATES',
  );
  const lifecycleStates = stringLiteralsIn(lifecycleBlock);
  assert.ok(
    lifecycleStates.includes('PURGE_APPROVED'),
    'TENANT_LIFECYCLE_STATES must keep the pack 06 PURGE_APPROVED state',
  );
  assert.equal(
    lifecycleStates.indexOf('PURGE_APPROVED'),
    lifecycleStates.indexOf('RETENTION_HOLD') + 1,
    'PURGE_APPROVED belongs between RETENTION_HOLD and PURGING',
  );
});

test('the tenant catalog projection carries a revision and all five C1 surfaces', async () => {
  // 00-current-state C1: the tenant list is five independent surfaces. A projection missing one
  // means a tenant that exists on some screens and not others, which is exactly the failure the
  // runtime catalog exists to remove.
  const projectionSource = await readRepoFile(
    'libs/shared/src/domain/tenant-catalog-projection.ts',
  );
  assert.match(projectionSource, /export const tenantCatalogProjectionSchema = z\s*\.object\(\{/);
  assert.match(projectionSource, /export const tenantRealmSchema/);

  const documentBlock = sliceBetween(
    projectionSource,
    'export const tenantCatalogProjectionSchema = z',
    '.superRefine(',
    'tenantCatalogProjectionSchema',
  );
  // Field labels are the weak layer: `discovery: z.unknown()` would satisfy them. Each surface is
  // pinned to the exact sub-schema identifier as well, so replacing one with a permissive stand-in
  // is red.
  for (const [field, schema] of [
    ['revision', null],
    ['generatedAt', null],
    ['discovery', 'tenantDiscoveryProjectionSchema'],
    ['workspaceCatalog', 'tenantWorkspaceCatalogProjectionSchema'],
    ['reportCatalog', 'tenantReportCatalogProjectionSchema'],
    ['operationsLedgerConfig', 'tenantOperationsLedgerConfigProjectionSchema'],
    ['allowlists', 'tenantAllowlistsProjectionSchema'],
  ]) {
    assert.match(
      documentBlock,
      new RegExp(`^\\s*${field}:`, 'm'),
      `tenantCatalogProjectionSchema is missing the ${field} field`,
    );
    if (schema) {
      assert.match(
        documentBlock,
        new RegExp(`^\\s*${field}: ${schema},$`, 'm'),
        `tenantCatalogProjectionSchema ${field} must stay bound to ${schema}`,
      );
    }
  }

  // Pack 06 WI-1's sixth surface: the gateway's OidcGuard reads the tenant's lifecycle state off
  // the projection and answers 403 `tenant_suspended`. Without it on the wire, suspending a
  // tenant needs a redeploy.
  assert.match(
    documentBlock,
    /^\s*lifecycle: z\.record\(tenantRealmSchema, tenantLifecycleStateSchema\),$/m,
    'tenantCatalogProjectionSchema must carry the pack 06 WI-1 lifecycle surface',
  );

  // Codex finding 2: five surfaces validated independently accept the C1 split-brain (a realm
  // allowlisted for login but missing from reportCatalog, so its scheduled reports never run).
  const refineBlock = sliceBetween(
    projectionSource,
    '.superRefine((projection, ctx) => {',
    '\n  });',
    'tenantCatalogProjectionSchema.superRefine',
  );
  for (const surface of [
    'discovery',
    'workspaceCatalog',
    'reportCatalog',
    'operationsLedgerConfig',
  ]) {
    assert.ok(
      refineBlock.includes(`'${surface}'`) || refineBlock.includes(`"${surface}"`),
      `the cross-surface coherence rule no longer checks ${surface}`,
    );
  }
  assert.match(
    refineBlock,
    /allowlists\.keycloakAllowedTenants/,
    'the cross-surface coherence rule must key off keycloakAllowedTenants',
  );

  // Reverse containment, with discovery as the tenant universe. Presence alone only catches a
  // half-created tenant; a half-DELETED one lingers in `reportCatalog`, which is the reports
  // scheduler's sole tenant source, and keeps getting scheduled reports forever.
  assert.match(
    refineBlock,
    /!discoveryRealms\.has\(realm\)/,
    'the coherence rule no longer checks any surface back against discovery',
  );
  assert.match(
    refineBlock,
    /Object\.entries\(projection\.allowlists\)/,
    'reverse containment must cover all three allowlists, not only keycloakAllowedTenants',
  );
  // Pack 06 WI-1: the gateway check is fail-open for a tenant that has no lifecycle state at all.
  assert.match(
    refineBlock,
    /!lifecycleRealms\.has\(realm\)/,
    'every discovery tenant must be required to carry a lifecycle state',
  );

  // Codex finding 5: the Helm producer always emits `enabled` (`_helpers.tpl:240-247`), and an
  // omitted `enabled` inherits the global default of true — optional here means a disabled tenant
  // silently switches on.
  const operationsEntryBlock = sliceBetween(
    projectionSource,
    'export const tenantOperationsLedgerConfigEntrySchema = z.object({',
    '});',
    'tenantOperationsLedgerConfigEntrySchema',
  );
  assert.match(
    operationsEntryBlock,
    /^\s*enabled: z\.boolean\(\),$/m,
    'operations-ledger `enabled` must stay required, not optional',
  );
  assert.match(
    operationsEntryBlock,
    /^\s*rulePacks: z\.array\(OperationsRulePackIdSchema\)\.optional\(\),$/m,
    'rulePacks must reuse OperationsRulePackIdSchema instead of free text',
  );
  assert.match(
    projectionSource,
    /import \{ OperationsRulePackIdSchema \} from '\.\/operations-ledger';/,
    'tenant-catalog-projection.ts must import the rule-pack enum from its owner module',
  );
  assertBrowserSafe(projectionSource, 'tenant-catalog-projection.ts');
  for (const allowlist of [
    'keycloakAllowedTenants',
    'mobileApiV1AllowedTenants',
    'mobileNativeCredentialLoginAllowedTenants',
  ]) {
    assert.ok(
      projectionSource.includes(allowlist),
      `the allowlists surface is missing ${allowlist}`,
    );
  }

  const sharedBarrel = await readRepoFile('libs/shared/src/index.ts');
  assert.match(sharedBarrel, /^export \* from '\.\/domain\/tenant-catalog-projection';$/m);
  assert.match(sharedBarrel, /^export \* from '\.\/domain\/integration-providers';$/m);

  const contractsBarrel = await readRepoFile('libs/contracts/src/index.ts');
  assert.match(contractsBarrel, /^export \* from '\.\/tenancy-commands';$/m);
});

test('the projection lifecycle enum and TENANT_LIFECYCLE_STATES are the same list, in order', async () => {
  // `libs/shared` must not import `@veyviz/contracts` — the dependency runs the other way and the
  // projection module is browser-reachable — so the lifecycle literals are duplicated by hand.
  // Duplication is only safe while something pins it. This is that pin: same values, same order,
  // so a state added to one list and not the other is red at contract time rather than at the
  // first tenant that lands in it.
  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');
  const projectionSource = await readRepoFile(
    'libs/shared/src/domain/tenant-catalog-projection.ts',
  );

  const contractStates = stringLiteralsIn(
    sliceBetween(
      tenancySource,
      'export const TENANT_LIFECYCLE_STATES = [',
      '] as const;',
      'TENANT_LIFECYCLE_STATES',
    ),
  );
  const projectionStates = stringLiteralsIn(
    sliceBetween(
      projectionSource,
      'export const tenantLifecycleStateSchema = z.enum([',
      ']);',
      'tenantLifecycleStateSchema',
    ),
  );
  assert.deepEqual(
    projectionStates,
    contractStates,
    'tenantLifecycleStateSchema drifted from TENANT_LIFECYCLE_STATES',
  );

  // Pack 06 WI-4's chain, verbatim:
  //   ACTIVE -> DELETION_REQUESTED -> FROZEN -> RETENTION_HOLD -> PURGE_APPROVED -> PURGING
  //   -> DELETED
  // FROZEN is the deletion freeze, NOT a second name for the reactivatable SUSPENDED (WI-3
  // reactivate applies to SUSPENDED only). An earlier reading dropped it as a synonym; the pack
  // text is authoritative and lists both.
  assert.ok(contractStates.includes('FROZEN'), 'TENANT_LIFECYCLE_STATES must carry pack 06 FROZEN');
  assert.equal(
    contractStates.indexOf('FROZEN'),
    contractStates.indexOf('DELETION_REQUESTED') + 1,
    'FROZEN belongs between DELETION_REQUESTED and RETENTION_HOLD',
  );
  assert.equal(
    contractStates.indexOf('RETENTION_HOLD'),
    contractStates.indexOf('FROZEN') + 1,
    'FROZEN belongs between DELETION_REQUESTED and RETENTION_HOLD',
  );
});

test('integration provider interfaces stay provider-agnostic and browser-safe', async () => {
  const providersSource = await readRepoFile('libs/shared/src/domain/integration-providers.ts');
  assert.match(providersSource, /export interface PaymentProvider \{/);
  assert.match(
    providersSource,
    /export interface RecurringPaymentProvider extends PaymentProvider \{/,
  );
  assert.match(providersSource, /export interface NotificationProvider \{/);
  assert.match(providersSource, /export type PaymentEvent =/);
  for (const kind of ['payment_succeeded', 'payment_failed', 'refund_completed']) {
    assert.ok(providersSource.includes(kind), `PaymentEvent is missing the ${kind} variant`);
  }
  for (const kind of [
    'subscription_created',
    'subscription_renewed',
    'renewal_failed',
    'subscription_cancelled',
    'mandate_revoked',
  ]) {
    assert.ok(providersSource.includes(kind), `RecurringPaymentEvent is missing ${kind}`);
  }

  // Codex finding 3: interface names alone stayed green with the methods deleted. Adapters are
  // written against these signatures, so each one is pinned inside its own interface body.
  const paymentBlock = sliceBetween(
    providersSource,
    'export interface PaymentProvider {',
    '\n}',
    'PaymentProvider',
  );
  // Names alone let the parameter and return types drift, which is the half an adapter actually
  // compiles against. Pinned as full substrings; `verifyWebhook` is multi-line, so its parts are
  // pinned individually rather than reconstructing a formatter-sensitive whole. Deliberately NOT
  // a TS shape parser — a regex parser for interface bodies would be more code than the contract.
  for (const signature of [
    'createCheckout(input: PaymentCheckoutInput): Promise<PaymentCheckoutResult>;',
    'verifyWebhook(',
    'rawBody: PaymentWebhookRawBody,',
    'headers: Record<string, string>,',
    '): PaymentWebhookVerification;',
    'refund(input: PaymentRefundInput): Promise<PaymentRefundResult>;',
  ]) {
    assert.ok(paymentBlock.includes(signature), `PaymentProvider signature drifted: ${signature}`);
  }
  const recurringBlock = sliceBetween(
    providersSource,
    'export interface RecurringPaymentProvider extends PaymentProvider {',
    '\n}',
    'RecurringPaymentProvider',
  );
  for (const signature of [
    'createSubscription(',
    'input: RecurringPaymentSubscriptionInput,',
    '): Promise<RecurringPaymentSubscriptionResult>;',
    'cancelSubscription(',
    'input: RecurringPaymentCancellationInput,',
    '): Promise<RecurringPaymentCancellationResult>;',
    'verifyRecurringWebhook(',
    '): RecurringPaymentWebhookVerification;',
  ]) {
    assert.ok(
      recurringBlock.includes(signature),
      `RecurringPaymentProvider signature drifted: ${signature}`,
    );
  }
  const notificationBlock = sliceBetween(
    providersSource,
    'export interface NotificationProvider {',
    '\n}',
    'NotificationProvider',
  );
  assert.ok(
    notificationBlock.includes('send(msg: NotificationMessage): Promise<NotificationSendResult>;'),
    'NotificationProvider.send signature drifted',
  );
  assert.match(
    notificationBlock,
    /^\s*channel: NotificationChannel;$/m,
    'NotificationProvider must still declare its channel',
  );

  // Browser-safety pin. `libs/shared` is bundled into apps/web and compiles without
  // @types/node, so the pack's `rawBody: Buffer` is deliberately `Uint8Array` here (Buffer is a
  // Uint8Array subclass, so adapters pass a Buffer straight through). Any reintroduction of
  // Buffer — or of a `node:` built-in import — breaks the browser build; catch it here rather
  // than in a Next.js bundle. The projection module is held to the same rule, above.
  //
  // Comments are stripped first: the file's JSDoc has to name Buffer to explain the deviation,
  // and a check that forbade the word outright would forbid documenting the decision.
  assertBrowserSafe(providersSource, 'integration-providers.ts');
  const providersCode = codeWithoutComments(providersSource);
  assert.match(providersCode, /rawBody: PaymentWebhookRawBody/);
  assert.match(providersCode, /export type PaymentWebhookRawBody = Uint8Array;/);
});

test('the ai-integration contract set is complete, ordered, and wire-shaped', async () => {
  // Pack 07 WI-1 / contract request l4-1 §2. L4's module compiles against these, so a rename or
  // a deletion has to be visible here rather than at that lane's build.
  const tenancySource = await readRepoFile('libs/contracts/src/tenancy-commands.ts');

  for (const exported of [
    'AI_INTEGRATION_MODES',
    'AI_INTEGRATION_DESIRED_STATES',
    'AI_INTEGRATION_READINESS_STAGES',
    'AI_INTEGRATION_GATE_OUTCOMES',
    'AI_INTEGRATION_OBSERVED_STATES',
    'AiIntegrationReadinessGate',
    'AiIntegrationRecord',
    'CreateAiIntegrationInput',
    'AiCameraAssignmentView',
  ]) {
    assert.match(
      tenancySource,
      new RegExp(`export (type ${exported} =|const ${exported}\\b)`),
      `tenancy-commands.ts no longer exports ${exported}`,
    );
  }

  // The ladder is ordered and READY is NOT on it. A canary that could write READY as a stage
  // would reach the verdict without the eight gates below it — the fail-open the ladder exists
  // to prevent (delivery/03 class 3).
  const stages = stringLiteralsIn(
    sliceBetween(
      tenancySource,
      'export const AI_INTEGRATION_READINESS_STAGES = [',
      '] as const;',
      'AI_INTEGRATION_READINESS_STAGES',
    ),
  );
  assert.deepEqual(stages, [
    'IDENTITY_ISSUED',
    'CERT_SEEN_AT_EDGE',
    'SYNTHETIC_EVENT_ACCEPTED',
    'OWNER_PERSISTED',
    'READ_MODEL_PROJECTED',
    'CUSTOMER_VISIBLE',
    'WRONG_TENANT_REFUSED',
    'WRONG_CAMERA_REFUSED',
  ]);
  assert.ok(!stages.includes('READY'), 'READY is the derived verdict, never a writable stage');

  // A skip is its own outcome, and an absent gate reads as PENDING. Collapsing either into
  // PASSED is how a SKIPPED baseline once guarded 25 images with nothing.
  const outcomes = stringLiteralsIn(
    sliceBetween(
      tenancySource,
      'export const AI_INTEGRATION_GATE_OUTCOMES = {',
      '} as const;',
      'AI_INTEGRATION_GATE_OUTCOMES',
    ),
  );
  assert.deepEqual(outcomes.slice().sort(), [
    'FAILED',
    'PASSED',
    'PENDING',
    'SKIPPED_TENANT_WIDE_SCOPE',
  ]);

  // Wire shape, not aggregate shape. The Nest TCP transport JSON-serializes the payload, so a
  // `Date` declared here would be a contract that is false at the reader. L4's module keeps the
  // Date; this boundary does not. Every other timestamp in this file is an ISO string.
  const gateBlock = sliceBetween(
    tenancySource,
    'export type AiIntegrationReadinessGate = {',
    '\n};',
    'AiIntegrationReadinessGate',
  );
  assert.match(gateBlock, /^\s*at\?: string;$/m, 'readiness gate `at` must be an ISO string');
  const recordBlock = sliceBetween(
    tenancySource,
    'export type AiIntegrationRecord = {',
    '\n};',
    'AiIntegrationRecord',
  );
  assert.doesNotMatch(
    codeWithoutComments(recordBlock),
    /:\s*Date\b/,
    'AiIntegrationRecord must carry ISO strings, not Date, across the wire',
  );
  // Layer 1 (billing truth) needs both halves of the pair: "the customer ordered this" and "this
  // started costing money" are different facts, and go-live is the billing clock (pack 07).
  assert.match(recordBlock, /^\s*assignedAt: string;$/m);
  assert.match(recordBlock, /^\s*goLiveAt\?: string;$/m);

  // Two lists, not one: "not our service client" and "our service client with no cameras" are
  // different refusals at the layer-4 ingest checkpoint.
  const assignmentBlock = sliceBetween(
    tenancySource,
    'export type AiCameraAssignmentView = {',
    '\n};',
    'AiCameraAssignmentView',
  );
  assert.match(assignmentBlock, /^\s*integrationIds: string\[\];$/m);
  assert.match(assignmentBlock, /^\s*cameraIds: string\[\];$/m);
});

test('the service-client purpose vocabulary is one list, shared with device-identity', async () => {
  // Contract request l4-1 §4. Tenancy validates capabilityPack entries and device-identity
  // refuses unknown purposes at service-client creation; a hand-copied second list drifts the
  // first time a purpose is added, and it drifts in the worst direction — an integration refused
  // for naming a purpose that exists. So the published list is diffed against the private map it
  // was taken from, rather than restated here.
  const contractsSource = await readRepoFile('libs/contracts/src/device-identity-commands.ts');
  const authoritySource = await readRepoFile(
    'services/device-identity/src/domain/device-identity-authority.service.ts',
  );

  const published = stringLiteralsIn(
    sliceBetween(
      contractsSource,
      'export const SERVICE_CLIENT_CAPABILITY_PURPOSES = [',
      '] as const;',
      'SERVICE_CLIENT_CAPABILITY_PURPOSES',
    ),
  );
  const permissionBlock = sliceBetween(
    authoritySource,
    'const SERVICE_CLIENT_CAPABILITY_PERMISSIONS: Record<string, string> = {',
    '\n};',
    'SERVICE_CLIENT_CAPABILITY_PERMISSIONS',
  );
  const owned = [...permissionBlock.matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((match) => match[1]);

  assert.ok(owned.length > 0, 'failed to parse device-identity capability purposes');
  assert.deepEqual(
    published.slice().sort(),
    owned.slice().sort(),
    'SERVICE_CLIENT_CAPABILITY_PURPOSES drifted from the device-identity capability map',
  );
  assert.equal(new Set(published).size, published.length, 'duplicate purpose published');

  // Names only. The purpose -> permission mapping is device-identity's authority; publishing a
  // grant here would invite a second service to reason about permissions it does not own.
  const publishedBlock = sliceBetween(
    contractsSource,
    'export const SERVICE_CLIENT_CAPABILITY_PURPOSES = [',
    '] as const;',
    'SERVICE_CLIENT_CAPABILITY_PURPOSES',
  );
  assert.doesNotMatch(
    publishedBlock,
    /:/,
    'the published vocabulary must stay names only, never the permission mapping',
  );

  const contractsBarrel = await readRepoFile('libs/contracts/src/index.ts');
  assert.match(contractsBarrel, /^export \* from '\.\/device-identity-commands';$/m);
});

test('tenancy declares every collection it owns, including the ai-integration business data', async () => {
  // Contract request l4-1 §5. The declaration is what the purge and isolation conversations read;
  // a collection missing from it is a collection nobody argues about.
  const authoritySource = await readRepoFile('libs/data-authority/src/database-authority.ts');
  const tenancyEntry = sliceBetween(
    authoritySource,
    "serviceId: 'tenancy',",
    '\n  },',
    'tenancy database authority',
  );
  const owned = stringLiteralsIn(
    sliceBetween(tenancyEntry, 'ownsCollectionsOrTables: [', ']', 'ownsCollectionsOrTables'),
  );
  assert.deepEqual(owned.slice().sort(), [
    'ai_integrations',
    'tenant_create_requests',
    'tenant_operations',
    'tenants',
  ]);
});

// --- Operator-reserved permission keys (platform.*) --------------------------------------
//
// The runtime defence lives in services/iam (assertReservedPermissionsAllowed). Two of its five
// call sites — seedBuiltInRoles and reconcileDeviceRuntimeAccess — are tripwires that no unit
// test can turn red today, because BUILT_IN_ROLE_SPECS carries no platform.* key. These source
// checks are what keeps those two sites wired and those specs clean, and what keeps the two
// bootstrap Jobs from handing the flattened catalog to a customer realm.

function methodBody(source, signature, label) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `${label}: method not found: ${signature}`);
  // Methods in this class are indented two spaces; the next sibling member ends the body.
  const rest = source.slice(start + signature.length);
  const end = rest.search(/\n {2}(async |private |public |protected |\w+\()/);
  return rest.slice(0, end === -1 ? undefined : end);
}

test('every IAM role-permission write path calls the reserved-permission guard', async () => {
  const iamSource = await readRepoFile('services/iam/src/domain/iam.service.ts');
  const code = codeWithoutComments(iamSource);

  // The rule fails closed and must never acquire a default. An operator realm does not exist
  // anywhere in this tree; unset therefore has to mean "nobody", including a would-be operator.
  // trim() only, never toLowerCase(): a Keycloak realm name is a case-sensitive identifier, so
  // folding case would let one configured value admit a family of realms.
  assert.match(
    code,
    /process\.env\.PLATFORM_OPERATOR_REALM\?\.trim\(\) \|\| null/,
    'platformOperatorRealm() must resolve to null when unset — no default, no fallback',
  );
  // In iam-service IAM_CATALOG_GOVERNANCE_TENANT is the literal 'platform'
  // (deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml) — the tenant the
  // platform.* CATALOG rows are seeded under. It is the catalog-mutation authority, not an
  // authorization boundary, so wiring it into this rule would hand operator rights to whoever
  // holds catalog-write rights.
  const operatorRealmFn = sliceBetween(
    code,
    'function platformOperatorRealm()',
    '\n}',
    'platformOperatorRealm',
  );
  assert.ok(
    !operatorRealmFn.includes('IAM_CATALOG_GOVERNANCE_TENANT') &&
      !operatorRealmFn.includes('getCatalogGovernanceTenant'),
    'the operator realm must not fall back to the IAM governance tenant',
  );

  for (const signature of [
    'async upsertRole(',
    'async upsertBinding(',
    'async seedBuiltInRoles(',
    'async reconcileDeviceRuntimeAccess(',
  ]) {
    assert.ok(
      methodBody(code, signature, 'iam.service.ts').includes('assertReservedPermissionsAllowed('),
      `${signature} writes role permissions and must call assertReservedPermissionsAllowed`,
    );
  }

  // migrateLegacyRolePermissions is the one write path that must DROP rather than throw. It
  // commits per role inside a loop and audits only after it, so a throw half-applies the
  // migration and never records what landed; and because no legacy alias expands to a
  // platform.* key, dropping can only ever remove a pre-existing row, never refuse a grant the
  // caller asked for. It must still not launder one back in.
  const migrationBody = methodBody(code, 'async migrateLegacyRolePermissions(', 'iam.service.ts');
  assert.ok(
    migrationBody.includes('isReservedPermissionKey(') &&
      migrationBody.includes('droppedReservedPermissions'),
    'migrateLegacyRolePermissions must drop reserved keys (and record the drop), not re-persist them',
  );
  assert.ok(
    !migrationBody.includes('assertReservedPermissionsAllowed('),
    'migrateLegacyRolePermissions must not throw mid-loop; that half-applies the migration',
  );

  // The read-side backstop is what actually decides authorization. Write guards cannot reach a
  // row a pre-guard bootstrap Job already wrote, a key mergeBuiltInRolePermissions synthesises
  // from BUILT_IN_ROLE_SPECS with no row behind it, or a direct collection write from
  // tools/security/asvs/bootstrap-demo-access-direct.mjs. Both authorization entry points
  // converge on loadPermissionsByRole, so this filter is the last and only universal one.
  const loadBody = methodBody(code, 'private async loadPermissionsByRole(', 'iam.service.ts');
  assert.ok(
    loadBody.includes('reservedPermissionsAllowedFor(tenantId)') &&
      loadBody.includes('isReservedPermissionKey('),
    'loadPermissionsByRole must drop operator-reserved keys for any tenant that is not the operator realm',
  );
  assert.ok(
    loadBody.indexOf('mergeBuiltInRolePermissions') <
      loadBody.indexOf('reservedPermissionsAllowedFor'),
    'the reserved-key filter must run AFTER mergeBuiltInRolePermissions, or spec-synthesised keys escape it',
  );

  // The catalog read is where the role editor gets its checkboxes, and `iam_permissions` has no
  // tenantId column, so the reply is the only place a customer realm can be SHOWN an operator
  // key. The unit spec can prove the service filters; only a source check can prove the handler
  // still forwards the tenant it filters on — revert that one argument and the spec stays green
  // while every customer admin gets the operator keys back as tickable options.
  const catalogReadBody = methodBody(code, 'async listPermissions(', 'iam.service.ts');
  assert.ok(
    catalogReadBody.includes('reservedPermissionsAllowedFor(') &&
      catalogReadBody.includes('isReservedPermissionKey('),
    'listPermissions must withhold operator-reserved catalog keys from a non-operator tenant',
  );
  const iamControllerSource = codeWithoutComments(
    await readRepoFile('services/iam/src/iam.controller.ts'),
  );
  assert.match(
    iamControllerSource,
    /listPermissions\(payload\.tenantId\)/,
    'the iam.permissions.list handler must forward the envelope tenant, or listPermissions has nothing to filter on',
  );
});

test('no built-in IAM role spec carries an operator-reserved permission key', async () => {
  const iamSource = await readRepoFile('services/iam/src/domain/iam.service.ts');
  const specs = sliceBetween(
    iamSource,
    'const BUILT_IN_ROLE_SPECS = [',
    '\n] as const;',
    'BUILT_IN_ROLE_SPECS',
  );
  const reserved = stringLiteralsIn(specs).filter((literal) => literal.startsWith('platform.'));
  assert.deepEqual(
    reserved,
    [],
    'a built-in role seeded into EVERY tenant must never carry a platform.* key',
  );
});

test('neither identity bootstrap Job grants the flattened catalog to a tenant-realm role', async () => {
  for (const [template, adminVariable] of [
    ['deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'adminPermissionKeys'],
    ['deploy/helm/veyviz-hub/templates/uat-golden-data-job.yaml', 'adminPermissions'],
  ]) {
    const source = codeWithoutComments(await readRepoFile(template));
    assert.match(
      source,
      /function tenantGrantableKeys\(keys\) \{[\s\S]*?return keys\.filter\(\(key\) => !key\.startsWith\('platform\.'\) && !isExplicitOnlyPermission\(key\)\);/,
      `${template}: default grants must exclude platform and shared explicit-only actions.`,
    );
    // flattenCanonicalPermissionCatalog() includes all 14 platform.* keys. Handing that list
    // straight to a role in a CUSTOMER realm is the escalation the IAM guard now refuses — the
    // Job would fail at deploy time instead of here. Plain string checks, not built regexes:
    // escaping the parens is exactly the slip that turns a guard into a silent no-op.
    assert.ok(
      !source.includes(`permissionIds: ${adminVariable},`),
      `${template}: a role assigns the unfiltered admin catalog; wrap it in tenantGrantableKeys()`,
    );
    assert.ok(
      source.includes(`permissionIds: tenantGrantableKeys(${adminVariable}),`),
      `${template}: the admin role must take its keys through tenantGrantableKeys()`,
    );
  }
});

test('identity bootstrap default filters consume the shared explicit-only policy even on fallback catalogs', async () => {
  for (const template of ['deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'deploy/helm/veyviz-hub/templates/uat-golden-data-job.yaml']) {
    const source = await readRepoFile(template);
    const helper = source.match(/function tenantGrantableKeys\(keys\) \{[\s\S]*?\n    \}/)?.[0];
    assert.ok(helper, `${template}: missing grant filter`);
    const requested = [];
    const filter = new Function('require', `return (${helper})`)((id) => {
      requested.push(id);
      assert.equal(id, '@veyviz/shared/dist/domain/explicit-permission-policy');
      return { isExplicitOnlyPermission: key => ['recording.files.delete', 'recording.delete', 'future.explicit.action'].includes(key) };
    });
    assert.deepEqual(filter(['recording.files.read', 'recording.files.delete', 'recording.delete', 'platform.tenants.purge', 'future.explicit.action']), ['recording.files.read']);
    assert.equal(requested.length, 1);
  }
});

/**
 * THE TWO SIDES OF EVERY OPERATOR ASSERTION, PINNED EQUAL — and until this ran, nothing did.
 *
 * The gateway MINTS an assertion naming a permission; the owner VERIFIES it by comparing that name
 * for equality against its own literal. The two are separate `const PLATFORM_..._PERMISSION` strings
 * in separate services, and a rename or a typo on either side is not a compile error, not a lint
 * error, and not visible to either service's own suite — it is a route that authenticates the
 * operator, passes the gateway's `@RequirePermission`, and is then refused by the owner. A button
 * that 403s for a reason neither log explains.
 *
 * The gateway service's own header already claimed "a spec pins them equal". None did. Written out
 * rather than corrected quietly, because that claim is the shape this repository keeps finding.
 *
 * MUTATION PROOF: change `PLATFORM_TENANT_VERIFY_PERMISSION` on either side alone and this goes red.
 */
test('the permission each platform command mints is the permission its owner verifies', async () => {
  const readPermissions = async (relativePath) => {
    const source = await readRepoFile(relativePath);
    const found = Object.fromEntries(
      [...source.matchAll(/^const (PLATFORM_[A-Z_]*_PERMISSION) = '([^']+)';$/gmu)].map((match) => [
        match[1],
        match[2],
      ]),
    );
    // An empty map on either side would make the comparison below trivially true — the vacuous-pass
    // shape this file exists to refuse. Both sides declare five today.
    assert.ok(
      Object.keys(found).length >= 5,
      `${relativePath}: expected the platform permission constants, found ${JSON.stringify(found)}`,
    );
    return found;
  };

  const gateway = await readPermissions(
    'services/api-gateway/src/api/platform/platform-tenants.service.ts',
  );
  const owner = await readPermissions('services/tenancy/src/tenancy-command.controller.ts');

  assert.deepEqual(gateway, owner, 'the minting and the verifying side name different permissions');
  // And every one of them is a real flattened catalogue key, so a matched pair of typos is still red.
  const catalogSource = await readRepoFile('libs/shared/src/domain/permission-catalog.ts');
  const platformBlock = sliceBetween(
    catalogSource,
    '\n  platform: {\n',
    '\n  },\n',
    'CANONICAL_PERMISSION_CATALOG.platform',
  );
  const catalogueKeys = new Set();
  for (const line of platformBlock.split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+):\s*\[([^\]]*)\]/u);
    if (!match) continue;
    for (const action of stringLiteralsIn(match[2])) {
      catalogueKeys.add(`platform.${match[1]}.${action}`);
    }
  }
  for (const [name, key] of Object.entries(owner)) {
    assert.ok(catalogueKeys.has(key), `${name} names ${key}, which the catalogue does not declare`);
  }
});

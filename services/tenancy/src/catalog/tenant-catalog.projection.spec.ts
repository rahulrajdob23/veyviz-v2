import assert from 'node:assert/strict';
import test from 'node:test';
import type { TenantLifecycleState } from '@veyviz/contracts';
import {
  buildTenantCatalogProjection,
  canonicalJson,
  contentOf,
  type ProjectableTenant,
} from './tenant-catalog.projection';

const GENERATED_AT = new Date('2026-08-11T10:00:00.000Z');

function tenant(
  slug: string,
  lifecycleState: TenantLifecycleState = 'PROVISIONING',
  displayName = 'Acme Corp',
): ProjectableTenant {
  return { slug, displayName, lifecycleState };
}

function built(tenants: readonly ProjectableTenant[], revision = 1) {
  const result = buildTenantCatalogProjection(tenants, revision, GENERATED_AT);
  assert.equal(result.ok, true, `expected a coherent projection, got ${JSON.stringify(result)}`);
  assert.ok(result.ok);
  return result.projection;
}

// T1. Every default below is the Helm producer's own, EXCEPT the operations-ledger one — and that
// exception is the whole fail-open guard. Nothing in this repository can read what a customer's
// plan bought, so inheriting the producer's `enabled: true` would grant every new customer a paid
// module because we could not check.
//
// MUTATION PROOF: flip `operationsLedgerConfig[tenant.slug] = { enabled: false }` to `true` in
// tenant-catalog.projection.ts and this goes red at
//   'a new tenant must not be granted a paid module we cannot verify it bought'
//   Expected: false / Received: true
test('a new tenant projects the producer defaults, and operations-ledger fails CLOSED', () => {
  const projection = built([tenant('acme-corp')]);

  assert.deepEqual(projection.discovery.tenants, [
    { realm: 'acme-corp', displayName: 'Acme Corp', emails: [], emailDomains: [] },
  ]);
  assert.deepEqual(projection.workspaceCatalog['acme-corp'], {
    displayName: 'Acme Corp',
    siteName: 'Acme Corp',
  });
  // Present and EMPTY: presence is what keeps the cross-surface rule satisfied once the tenant is
  // allowlisted, and empty is what stops a fabricated site name reaching a customer's report
  // header. Both halves matter, so both are asserted.
  assert.deepEqual(projection.reportCatalog['acme-corp'], {});
  assert.equal(
    projection.operationsLedgerConfig['acme-corp'].enabled,
    false,
    'a new tenant must not be granted a paid module we cannot verify it bought',
  );
  assert.equal(projection.lifecycle['acme-corp'], 'PROVISIONING');
});

// T2. A tenant three steps from `activate` must not become sign-in eligible because its row exists.
//
// MUTATION PROOF: drop the `.filter((t) => t.lifecycleState === 'ACTIVE')` from
// keycloakAllowedTenants and this goes red at
//   'a mid-provision tenant must not be sign-in eligible'
//   Expected: false / Received: true
test('only ACTIVE tenants reach the Keycloak allowlist, though every tenant reaches discovery', () => {
  const projection = built([tenant('acme-corp'), tenant('zenith-ltd', 'ACTIVE', 'Zenith Ltd')]);

  assert.deepEqual(
    projection.discovery.tenants.map((entry) => entry.realm),
    ['acme-corp', 'zenith-ltd'],
  );
  assert.deepEqual(Object.keys(projection.lifecycle).sort(), ['acme-corp', 'zenith-ltd']);
  assert.equal(
    projection.allowlists.keycloakAllowedTenants.includes('acme-corp'),
    false,
    'a mid-provision tenant must not be sign-in eligible',
  );
  assert.deepEqual(projection.allowlists.keycloakAllowedTenants, ['zenith-ltd']);
  // Mobile access is an entitlement decision the projection cannot read, so it is not invented.
  assert.deepEqual(projection.allowlists.mobileApiV1AllowedTenants, []);
  assert.deepEqual(projection.allowlists.mobileNativeCredentialLoginAllowedTenants, []);
});

// A DECOMMISSIONED TENANT IS ABSENT ON PURPOSE, AND ONLY THIS DOCUMENT CAN SAY SO.
//
// A consumer holding a deploy-time tenant list as the inventory the runtime catalog must cover
// (`services/reports`) sees the same thing either way: a catalog missing a tenant the Helm value
// still names. The safe answer to "never imported" is to refuse the catalog, so without a tombstone
// removing one customer becomes an ordering trap across two systems — a running consumer keeps
// scheduling for the deleted customer out of its last good catalog, and one that restarts in the
// window refuses to boot and stops the feature for every customer.
//
// The tombstone must be a lifecycle key and NOT a serving-surface key: a `DELETED` tenant must not
// be discoverable, allowlisted, reported on or ledgered.
//
// MUTATION PROOF: build `lifecycle` from `sorted` instead of `all` and this goes red at
//   'a decommissioned tenant must be stated as deleted, not merely absent'
//   Expected: 'DELETED' / Received: undefined
test('a DELETED tenant leaves every serving surface and stays as a lifecycle tombstone', () => {
  const projection = built([
    tenant('acme-corp', 'ACTIVE'),
    tenant('gone-ltd', 'DELETED', 'Gone Ltd'),
  ]);

  assert.equal(
    projection.lifecycle['gone-ltd'],
    'DELETED',
    'a decommissioned tenant must be stated as deleted, not merely absent',
  );
  assert.deepEqual(
    projection.discovery.tenants.map((entry) => entry.realm),
    ['acme-corp'],
  );
  assert.deepEqual(Object.keys(projection.reportCatalog), ['acme-corp']);
  assert.deepEqual(Object.keys(projection.workspaceCatalog), ['acme-corp']);
  assert.deepEqual(Object.keys(projection.operationsLedgerConfig), ['acme-corp']);
  assert.deepEqual(projection.allowlists.keycloakAllowedTenants, ['acme-corp']);
});

// T3. The producer is the last place an incoherent catalog can be stopped: once it is stored,
// every consumer that reads it inherits the incoherence.
//
// MUTATION PROOF: return `{ ok: true, projection: candidate }` without consulting `safeParse` and
// both halves go red — a projection is returned over a realm no consumer would accept, and over a
// discovery entry with no name.
test('an aggregate the projection cannot describe is REFUSED, not published', () => {
  const badRealm = buildTenantCatalogProjection([tenant('acme corp')], 1, GENERATED_AT);
  assert.equal(badRealm.ok, false);
  assert.ok(!badRealm.ok);
  assert.ok(
    badRealm.issues.some((issue) => issue.includes('realm') || issue.includes('discovery')),
    `expected a realm-shaped issue, got ${JSON.stringify(badRealm.issues)}`,
  );

  const blankName = buildTenantCatalogProjection(
    [tenant('acme-corp', 'PROVISIONING', '   ')],
    1,
    GENERATED_AT,
  );
  assert.equal(blankName.ok, false);
  assert.ok(!blankName.ok);
  assert.ok(
    blankName.issues.some((issue) => issue.includes('displayName')),
    `expected a displayName issue, got ${JSON.stringify(blankName.issues)}`,
  );

  // And a revision of 0 is refused too: the wire schema requires a positive integer, so the
  // counter can never publish a document that reads as "not yet versioned".
  const zeroRevision = buildTenantCatalogProjection([tenant('acme-corp')], 0, GENERATED_AT);
  assert.equal(zeroRevision.ok, false);
});

// T4. `existing.content` comes back through `.lean()`, whose key order is a driver detail. Plain
// JSON.stringify would report an identical catalog as changed the moment the key order moved,
// bumping the revision on every republish — and a moving revision is a target the acknowledgement
// loop can never catch.
//
// MUTATION PROOF: replace `canonicalJson` with `JSON.stringify` and this goes red at
//   'key order is a driver detail, not a change'
//   Expected: '{"a":1,"b":{"x":1,"y":2}}' / Received: '{"b":{"y":2,"x":1},"a":1}'
test('canonicalJson is blind to key order and NOT blind to a value change', () => {
  assert.equal(
    canonicalJson({ a: 1, b: { x: 1, y: 2 } }),
    canonicalJson({ b: { y: 2, x: 1 }, a: 1 }),
    'key order is a driver detail, not a change',
  );
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: 2 }));
  // Arrays keep their order: `discovery.tenants` is a list whose order the producer chose.
  assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
});

// The stored content must exclude the two fields that identify a VERSION of it, or the
// content-idempotent republish compares the counter against itself and can never be equal.
//
// MUTATION PROOF: have `contentOf` return the projection unchanged and this goes red at
//   'revision must not be part of the content it versions'
test('contentOf strips exactly revision and generatedAt', () => {
  const projection = built([tenant('acme-corp')], 7);
  const content = contentOf(projection) as Record<string, unknown>;
  assert.equal(
    'revision' in content,
    false,
    'revision must not be part of the content it versions',
  );
  assert.equal('generatedAt' in content, false);
  assert.deepEqual(Object.keys(content).sort(), [
    'allowlists',
    'discovery',
    'lifecycle',
    'operationsLedgerConfig',
    'reportCatalog',
    'workspaceCatalog',
  ]);
  // The same tenant set at two different revisions produces IDENTICAL content. This is the
  // property `publish` rests on.
  assert.equal(
    canonicalJson(contentOf(built([tenant('acme-corp')], 1))),
    canonicalJson(contentOf(built([tenant('acme-corp')], 99))),
  );
});

// Byte-stability across row order. Mongo makes no promise about the order `find` returns rows in,
// and an unsorted projection would report a change every time it shuffled.
//
// MUTATION PROOF: remove the `.sort()` in buildTenantCatalogProjection and this goes red.
test('the projection is byte-stable under a reordered tenant list', () => {
  const forwards = built([tenant('acme-corp'), tenant('zenith-ltd', 'ACTIVE', 'Zenith Ltd')]);
  const backwards = built([tenant('zenith-ltd', 'ACTIVE', 'Zenith Ltd'), tenant('acme-corp')]);
  assert.equal(canonicalJson(contentOf(forwards)), canonicalJson(contentOf(backwards)));
});

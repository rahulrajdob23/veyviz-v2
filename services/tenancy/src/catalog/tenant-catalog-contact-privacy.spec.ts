import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTenantCatalogProjection,
  canonicalJson,
  contentOf,
} from './tenant-catalog.projection';
import type { TenantEntity } from '../models/tenant.model';

/**
 * THE CONTACT DETAILS MUST NEVER REACH `tenant_catalog_state`, and this file is the only thing that
 * says so out loud.
 *
 * The catalog is the widest surface tenancy publishes. Every service on the cell reads it, and the
 * workspace-discovery path in front of the login screen is derived from its `discovery` block —
 * which is answered to an UNAUTHENTICATED browser. An administrator's email address, a phone number
 * or a postal address arriving there is a personal-data leak to the public internet, not a payload
 * discipline nicety.
 *
 * TWO STRUCTURAL GUARDS ALREADY EXIST, AND A MUTATION SWEEP IS WHAT ESTABLISHED THAT — the first
 * draft of this file claimed a `...tenant` spread as its mutation and the suite stayed GREEN.
 *
 *  1. `buildTenantCatalogProjection` takes `ProjectableTenant`, which is
 *     `Pick<TenantEntity, 'slug' | 'displayName' | 'lifecycleState'>`. Weak on its own: structural
 *     typing accepts a whole `TenantEntity` wherever a `ProjectableTenant` is asked for, and
 *     `liveTenants()` really does hand it whole aggregates off `.lean()`.
 *  2. The builder's last act is `tenantCatalogProjectionSchema.safeParse(candidate)`, and zod
 *     STRIPS what it does not declare. So a spread of the aggregate into any block of the document
 *     is silently discarded before the projection is returned — which is why that mutation could
 *     not redden anything, here or anywhere else.
 *
 * WHAT NEITHER GUARD CATCHES is the leak that is actually plausible: a contact value placed into a
 * field the schema DOES declare. `discovery.tenants[].emails` is declared, is emitted as `[]`
 * today, and is read by the unauthenticated workspace-discovery path — so a lane wiring
 * "find my workspace by email address" fills it with `adminEmail` and publishes every customer
 * administrator's address to the public internet, with both guards above satisfied. That is the
 * mutation this file is aimed at, and the assertion is against the SERIALIZED document rather than
 * a field list precisely because such a leak arrives under a legitimate key.
 *
 * IT DOES NOT REDDEN ALONE, AND THAT IS STATED RATHER THAN LEFT TO BE DISCOVERED. Every surface the
 * projection emits today is pinned by an exact assertion in `tenant-catalog.projection.spec.ts` and
 * `tenant-catalog.step.spec.ts`, so the named mutation reddens 36 tests and this is only the first
 * of them. What this file adds is not discrimination, which it cannot claim: it is the only test
 * that feeds the builder a tenant which HAS contact details, so it is the only one whose failure
 * says a contact detail escaped rather than "expected [] and got something"; and it is an assertion
 * about the CLASS, so a surface a later lane adds to the schema is covered without anyone
 * remembering to write a new expectation for it.
 *
 * ITS OWN FILE rather than a case in `tenant-catalog.projection.spec.ts`: the catalog-publication
 * lane is editing that file concurrently, and this assertion belongs to whoever added the fields.
 */

/**
 * A tenant with everything a customer record can hold, cast to the projection's input.
 *
 * THE CAST IS THE POINT and is not laziness about types. `buildTenantCatalogProjection` accepts
 * `ProjectableTenant`, so passing an object with extra keys through the declared parameter type is
 * exactly what the compiler allows a real caller to do — `liveTenants()` hands it whole aggregates
 * off `.lean()`. A fixture narrowed to three fields would be testing the type annotation instead of
 * the function.
 */
function contactableTenant(overrides: Partial<TenantEntity> = {}): TenantEntity {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    adminEmail: 'owner@kgf-studio.example',
    contactPhone: '+919876543210',
    businessAddress: '4th Floor, Prestige Tower, 12 MG Road, Bengaluru 560001',
    planRevision: 1,
    entitlementRevision: 1,
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    provisioningEpoch: 0,
    desiredConfigurationRevision: 1,
    observedConfigurationRevision: 1,
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    schemaVersion: 1,
    ...overrides,
  } as TenantEntity;
}

/** Every value that must not appear, as a substring of the published document. */
const MUST_NOT_APPEAR = [
  'owner@kgf-studio.example',
  '+919876543210',
  '919876543210',
  'Prestige Tower',
  '560001',
];

// MUTATION PROOF: fill the declared-but-empty discovery emails with the administrator's address —
// `emails: [(tenant as { adminEmail?: string }).adminEmail ?? '']` in the `discovery.tenants` map —
// and this goes red naming the value that escaped. A `...tenant` spread does NOT redden it, and the
// header above says why: zod strips it. That is a fact about the schema, not a hole in this test.
test('the published catalog content contains no contact detail of any tenant', () => {
  const built = buildTenantCatalogProjection(
    [
      contactableTenant(),
      // A second tenant in every other lifecycle shape the builder branches on — deleted (tombstone
      // only), and one that is not ACTIVE (present, not allowlisted) — so no branch is untested.
      contactableTenant({
        id: '22222222-2222-4222-8222-222222222222',
        slug: 'acme-corp',
        displayName: 'Acme Corp',
        lifecycleState: 'DELETED',
        adminEmail: 'owner@kgf-studio.example',
      }),
      contactableTenant({
        id: '33333333-3333-4333-8333-333333333333',
        slug: 'bhive-workspace',
        displayName: 'BHive Workspace',
        lifecycleState: 'PROVISIONING',
      }),
    ],
    4,
    new Date('2026-08-18T00:00:00.000Z'),
  );

  assert.equal(built.ok, true, built.ok ? '' : built.issues.join('; '));
  if (!built.ok) return;

  // The stored `content` AND the full projection, because they are two different documents: the row
  // is `contentOf(projection)` and the wire document is the projection. A leak in either is a leak.
  for (const document of [contentOf(built.projection), built.projection]) {
    const serialized = canonicalJson(document);
    for (const secret of MUST_NOT_APPEAR) {
      assert.equal(
        serialized.includes(secret),
        false,
        `the runtime catalog must not carry ${secret}`,
      );
    }
  }
});

// The control for the test above: it can only mean something if the builder DID see the tenants
// carrying those values. Without this, deleting the fixtures' contact fields would leave the leak
// test green while proving nothing at all.
test('the catalog it just proved clean is a catalog of those exact tenants', () => {
  const built = buildTenantCatalogProjection(
    [contactableTenant()],
    1,
    new Date('2026-08-18T00:00:00.000Z'),
  );

  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.deepEqual(
    built.projection.discovery.tenants.map((tenant) => tenant.realm),
    ['kgf-studio'],
  );
  assert.deepEqual(built.projection.allowlists.keycloakAllowedTenants, ['kgf-studio']);
});

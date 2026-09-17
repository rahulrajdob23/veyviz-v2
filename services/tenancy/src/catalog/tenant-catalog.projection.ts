// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules. Same import form and same reason as
// `tenant-operation.engine.ts:10-16`.
//
// `z` and `ZodError` are deliberately NOT imported into this service. `safeParse` plus
// `.success` / `.error.issues` is the whole surface needed, and importing zod here would make the
// tenancy service a second place with an opinion about the projection's shape.
import {
  tenantCatalogProjectionSchema,
  type TenantCatalogProjection,
} from '@veyviz/shared/dist/domain/tenant-catalog-projection';
import type { TenantEntity } from '../models/tenant.model';

/**
 * The catalog document minus the two fields that identify a *version* of it.
 *
 * Keeping `revision` and `generatedAt` OUT of the stored `content` is what makes the publish path
 * content-idempotent (`TenantCatalogService.publish`): republishing an unchanged tenant set must
 * compare equal, and it never can if the comparison includes the counter being compared or the
 * clock reading of the attempt.
 */
export type TenantCatalogContent = Omit<TenantCatalogProjection, 'revision' | 'generatedAt'>;

/** The tenant fields this projection reads, and nothing else. */
export type ProjectableTenant = Pick<TenantEntity, 'slug' | 'displayName' | 'lifecycleState'>;

export type TenantCatalogBuildResult =
  | { ok: true; projection: TenantCatalogProjection }
  | { ok: false; issues: string[] };

/**
 * Key-order-independent serialisation, and the only reason it exists.
 *
 * `existing.content` comes back through mongoose `.lean()`, whose key order is a driver detail and
 * not a contract. Plain `JSON.stringify` therefore reports two identical catalogs as different the
 * moment the driver hands back `{b, a}` for a document written as `{a, b}` — which would bump the
 * revision on every republish, and a moving revision is a target the acknowledgement loop can
 * never catch (see `publish`).
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  const source = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) sorted[key] = sortDeep(source[key]);
  return sorted;
}

export function contentOf(projection: TenantCatalogProjection): TenantCatalogContent {
  const { revision: _revision, generatedAt: _generatedAt, ...content } = projection;
  return content;
}

/**
 * `contentOf`'s inverse: the stored row reassembled into the document that goes on the wire.
 *
 * TWO PROPERTIES, AND BOTH ARE THE POINT.
 *
 * `revision` and `generatedAt` are written AFTER the spread, so a `revision` key that somehow got
 * into `content` cannot name the document's own version. `content` is a Mixed column, so anything
 * that ever touches this collection — an older build, a migration, a hand-fix — can leave one
 * behind, and if the spread won a consumer would acknowledge a revision the saga is not waiting
 * for and the acknowledgement loop would never converge on the real one.
 *
 * And it is PARSED, not cast. A stored row that no longer satisfies the wire schema must refuse
 * rather than be served: a consumer that received a document with a surface missing would cache it
 * as the truth and quietly serve an incomplete tenant list, while a throw is an outage the consumer
 * already survives (it keeps its last good revision) and an operator can actually see.
 */
export function projectionFrom(
  revision: number,
  generatedAt: Date,
  content: unknown,
): TenantCatalogProjection {
  const stamp = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  const parsed = tenantCatalogProjectionSchema.safeParse({
    ...(content as Record<string, unknown>),
    revision,
    generatedAt: Number.isNaN(stamp.getTime()) ? String(generatedAt) : stamp.toISOString(),
  });
  if (!parsed.success) {
    throw new Error(
      'the stored runtime catalog does not validate against the wire schema: ' +
        parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
          .join('; '),
    );
  }
  return parsed.data;
}

/**
 * The one function that turns the tenant aggregate into the runtime catalog document.
 *
 * Pure: no Nest, no Mongo, no clock of its own. Every default below is the Helm producer's own
 * default (`deploy/helm/veyviz-hub/templates/_helpers.tpl:181-264`) EXCEPT one, and that one
 * exception is the point of the comment beside it.
 *
 * Tenants are sorted by realm so the output is byte-stable. That is not cosmetic: the publish path
 * compares canonical JSON to decide whether anything changed, and an unsorted array would report a
 * change every time Mongo returned the same rows in a different order.
 */
export function buildTenantCatalogProjection(
  tenants: readonly ProjectableTenant[],
  revision: number,
  generatedAt: Date,
): TenantCatalogBuildResult {
  const all = [...tenants].sort((left, right) => (left.slug < right.slug ? -1 : 1));
  // A `DELETED` tenant leaves every SERVING surface — it must not be discoverable, allowlisted,
  // reported on or ledgered — but it stays in `lifecycle` as a tombstone. See the `lifecycle`
  // assignment below for why the tombstone is load-bearing rather than tidy.
  const sorted = all.filter((tenant) => tenant.lifecycleState !== 'DELETED');

  const discovery = {
    tenants: sorted.map((tenant) => ({
      realm: tenant.slug,
      displayName: tenant.displayName,
      // `_helpers.tpl:187-188` defaults both to an empty list. Not an invented default — the
      // producer's own, and the schema guarantees the key is always present so a consumer never
      // has to tell "absent" from "empty".
      emails: [] as string[],
      emailDomains: [] as string[],
    })),
  };

  const workspaceCatalog: Record<string, { displayName: string; siteName?: string }> = {};
  const reportCatalog: Record<string, Record<string, never>> = {};
  const operationsLedgerConfig: Record<string, { enabled: boolean }> = {};

  for (const tenant of sorted) {
    // `_helpers.tpl:203` — siteName defaults to displayName. Ported literally.
    workspaceCatalog[tenant.slug] = {
      displayName: tenant.displayName,
      siteName: tenant.displayName,
    };

    // DELIBERATE DIVERGENCE from `_helpers.tpl:219`, which emits NO entry when `.report` is absent.
    // All four report fields are `.optional()`, so `{}` validates — and PRESENCE is what stops the
    // projection's `superRefine` rule (a) firing the moment this tenant is allowlisted at
    // `activate`. Emphatically not `siteName: displayName`: that fabricates a site name into the
    // header of a customer's PDF report. `reports.service.ts` falls back per field, so an empty
    // entry produces a legible report rather than a broken one.
    reportCatalog[tenant.slug] = {};

    // THE ONE PLACE THE PRODUCER'S DEFAULT IS REFUSED. `_helpers.tpl:240` defaults `enabled` to
    // `true`. Copying that is faithful and wrong: nothing in this repository can read what a
    // customer's plan bought (`ENTITLEMENT_SNAPSHOT_READER` does not exist anywhere on the trunk),
    // so `true` means "grant every new customer a paid module because we cannot check". That is
    // fail-open on a feature gate, arrived at by inheriting a default rather than deciding one —
    // exactly what the schema's own comment at `tenant-catalog-projection.ts:100-107` forbids.
    //
    // The `false` that means "the plan says no" and the `false` that means "we cannot read the
    // plan" are different facts and the wire has one boolean for both. The distinction lives where
    // it can be expressed: `catalog:entitlements-unavailable` on the operation record.
    // Contract request l1-10 replaces this the moment a plan catalogue exists.
    operationsLedgerConfig[tenant.slug] = { enabled: false };
  }

  // EVERY TENANT, DELETED ONES INCLUDED, AND THE TOMBSTONE IS WHAT MAKES A DECOMMISSION SAFE.
  //
  // A consumer that keeps a deploy-time tenant list as the inventory the runtime catalog must cover
  // — `services/reports` is the first — cannot otherwise tell "this tenant is absent because it was
  // decommissioned" from "this tenant is absent because nobody imported it". Both look like a
  // catalog missing a tenant the Helm value still names, and the safe answer to the second is to
  // refuse the catalog. That turns removing one customer into an ordering trap between two systems:
  // a running consumer keeps scheduling for the decommissioned customer out of its last good
  // catalog, and one that restarts in the window refuses to boot and stops the feature for EVERY
  // customer until the Helm value is separately edited.
  //
  // The wire already carries `DELETED` in `tenantLifecycleStateSchema` and the projection's
  // `superRefine` deliberately checks discovery -> lifecycle and not the reverse, so a lifecycle
  // key with no discovery entry is a shape the contract already allows. This is the authority
  // stating the fact only the authority knows.
  const lifecycle: Record<string, TenantEntity['lifecycleState']> = {};
  for (const tenant of all) lifecycle[tenant.slug] = tenant.lifecycleState;

  const candidate = {
    revision,
    generatedAt: generatedAt.toISOString(),
    discovery,
    workspaceCatalog,
    reportCatalog,
    operationsLedgerConfig,
    allowlists: {
      // ACTIVE only. A tenant three steps from `activate` must not become sign-in eligible because
      // its row exists.
      keycloakAllowedTenants: sorted
        .filter((tenant) => tenant.lifecycleState === 'ACTIVE')
        .map((tenant) => tenant.slug),
      // Mobile access is an ENTITLEMENT decision (`.Values.mobileApi.*`), independent of lifecycle.
      // The projection cannot derive it and must not invent it, so it stays empty and the
      // corresponding `superRefine` rules are vacuous. Contract request l1-10.
      mobileApiV1AllowedTenants: [] as string[],
      mobileNativeCredentialLoginAllowedTenants: [] as string[],
    },
    lifecycle,
  };

  const parsed = tenantCatalogProjectionSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`,
      ),
    };
  }
  return { ok: true, projection: parsed.data };
}

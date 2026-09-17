import {
  resolveEntitlementSnapshot,
  type EntitlementResolution,
  type PlanCatalogue,
} from '@veyviz/contracts';
import { findPlan } from './plan-catalogue';
import { unsellableModules } from './tenant-modules';

/**
 * The tenant fields an entitlement resolution reads, and nothing else.
 *
 * A structural type rather than `TenantEntity`, so a caller may hand over a `.lean()` projection —
 * which is what both callers already do — without casting, and so that adding a field to the
 * aggregate cannot silently start feeding this resolution.
 */
export type ResolvableTenantRow = {
  /** The realm, which is the tenant slug — the identity IAM calls its `realm`. */
  slug: string;
  planId: string;
  planRevision: number;
  entitlementRevision: number;
  moduleSet?: string[];
  moduleRevision?: number;
};

/**
 * What answers the `plan_catalogue` resolver input on this tree. Named in the refusal so a reader
 * of the failure knows where to look, without the plan id being printed into a cross-tenant log.
 *
 * EXPORTED SO THERE IS EXACTLY ONE COPY. `EntitlementResolutionService`'s
 * `ENTITLEMENT_INPUT_AUTHORITIES` carried this sentence byte-for-byte with nothing pinning the two
 * equal, so editing either would have changed the refusal prose IAM reads while the other went on
 * saying the old thing — and no gate would have caught it, because neither copy is asserted
 * anywhere. One constant cannot drift from itself.
 */
export const PLAN_CATALOGUE_AUTHORITY =
  'TENANCY_PLAN_CATALOGUE on this deployment (plan-catalogue.ts)';

/**
 * ONE ENTITLEMENT RESOLUTION, from a tenant row and this pod's catalogue.
 *
 * EXTRACTED SO THERE IS EXACTLY ONE OF IT. `EntitlementResolutionService.resolve` answers IAM over
 * internal RPC and the operator console's Plan & Features screen answers a human — and if those two
 * built their own resolver inputs, the console would eventually show an operator a provenance the
 * product does not enforce. The console exists to explain the resolution, so it has to BE the
 * resolution.
 *
 * WHAT IS DELIBERATELY NOT HERE: authorization. `resolve` gates on a one-shot capability minted by a
 * provisioning saga; the console gates on an operator permission at the gateway. Two different
 * questions with two different answers, so neither is folded in here — this function decides only
 * what a tenant is entitled to, never who may ask.
 *
 * The catalogue-revision fence stays inside, because it is part of the resolution rather than part
 * of the authorization: a pod whose catalogue disagrees with the revision stamped on the tenant
 * answers for nobody, whoever is asking.
 */
export function resolveForTenantRow(
  tenant: ResolvableTenantRow,
  catalogue: PlanCatalogue,
): EntitlementResolution {
  // THE MODULE FENCE, AND IT IS NAMED RATHER THAN SILENT. `libs/contracts` cannot check a module id
  // against the capability-pack catalogue — it declares no dependency on `@veyviz/shared` — so
  // `resolveEntitlementSnapshot` grants whatever string it is handed. This package can check, and it
  // is the last place anybody can before the id becomes a permission.
  //
  // WHAT IT REPLACES: an unknown id reached IAM's `deriveRoleSpecs`, which throws `capabilityUnknown`
  // on a capability with no pack — so ONE bad module id failed the tenant's ENTIRE role bootstrap
  // under a code that names no module, and the operator had nothing to correct from. Refused here,
  // the failure carries the offending ids.
  //
  // REFUSED, NOT SUBTRACTED. Dropping the id and answering `resolved` would be a customer losing
  // screens with nobody to tell, which is the failure this whole seam is built against.
  //
  // NON-RETRYABLE: a composition on the aggregate does not become sellable by asking again, and
  // `l2-2.md` is explicit that a permanent refusal reported as retryable turns one bad value into
  // eight saga attempts and `tenancy_attempts_exhausted`. The operator edits the composition and
  // re-drives — which is now a screen, so the console must offer no "try again" on this failure.
  //
  // The console's own write calls `unsellableModules` too — see `tenant-modules.ts`. This is the
  // backstop, not the message the person who typed the id should be reading.
  const unsellable = unsellableModules(tenant.moduleSet ?? []);
  if (unsellable.length > 0) {
    return {
      status: 'unresolved',
      tenantId: tenant.slug,
      failures: [
        {
          source: 'resolver_input',
          reason: `the tenant aggregate composes module ids this deployment cannot sell: ${unsellable.join(', ')}`,
          retryable: false,
        },
      ],
    };
  }

  const plan = findPlan(catalogue, tenant.planId);

  // THE CATALOGUE VERSION FENCE. `planId` alone selects the entry, so replacing a catalogue entry
  // in place with richer capabilities would silently upgrade every existing tenant on that plan:
  // the tenant's `entitlementRevision` does not move when the CATALOGUE changes, and IAM's role
  // fence only refuses a STRICTLY GREATER stored revision, so the equal-revision write goes
  // through.
  //
  // It is also the whole of the rolling-replacement problem. Construction-time parsing gives one
  // catalogue per PROCESS, so during a rollout an old pod and a new pod hold different catalogues;
  // without this check they answer the same `(tenant, revision)` question with different capability
  // sets, and whichever reply lands last decides the tenant's permissions.
  //
  // RETRYABLE, and deliberately: during a rollout the disagreeing pod goes away.
  if (plan && plan.catalogueRevision !== tenant.planRevision) {
    return {
      status: 'unresolved',
      tenantId: tenant.slug,
      failures: [
        {
          source: 'plan_catalogue',
          reason:
            'the plan catalogue entry on this deployment is not the catalogue revision recorded on the tenant',
          retryable: true,
        },
      ],
    };
  }

  return resolveEntitlementSnapshot({
    tenantId: tenant.slug,
    // The AGGREGATE's revision, read from the row rather than echoed from any request.
    entitlementRevision: tenant.entitlementRevision,
    /**
     * THE COMPOSITION, READ FROM THE AGGREGATE AND NEVER FROM A REQUEST (D15).
     *
     * An ABSENT `moduleSet` resolves as `[]` rather than refusing. A tenant the D15 boot migration
     * has not reached still has base tools and its tier attributes, so it gets a working product
     * rather than a failed provisioning. What it does not get is modules it never bought, which is
     * the safe direction.
     */
    moduleSet: tenant.moduleSet ?? [],
    moduleRevision: tenant.moduleRevision ?? 0,
    evaluatedAt: new Date().toISOString(),
    plan: plan
      ? { status: 'resolved', value: plan }
      : {
          status: 'unresolved',
          source: 'plan_catalogue',
          reason: `no plan catalogue entry is defined on this deployment; authority is ${PLAN_CATALOGUE_AUTHORITY}`,
          retryable: false,
        },
    subscription: { status: 'resolved', value: null },
    operatorGrants: { status: 'resolved', value: [] },
    complianceHolds: { status: 'resolved', value: [] },
    // Empty denies every grant issuer, which is correct while there is no grant log: an
    // authorised-issuer list with names in it would authorise issuers for grants that cannot exist.
    boundedGrantIssuerIds: [],
    perpetualGrantIssuerIds: [],
  });
}

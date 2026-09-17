import { ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import {
  type EntitlementReadSource,
  type EntitlementResolution,
  type PlanCatalogue,
} from '@veyviz/contracts';
import { TenantOperationEntity } from '../models/tenant-operation.model';
import { TenantEntity } from '../models/tenant.model';
import { TENANCY_ERROR_CODES } from '../tenancy.service';
import { BOOTSTRAP_IAM_ROLES_STEP, TENANCY_OPERATION_STATES } from '../tenant-operation.engine';
import { hashEntitlementReadCapability } from './entitlement-read-capability';
import { EMPTY_PLAN_CATALOGUE, PLAN_CATALOGUE } from './plan-catalogue';
import { PLAN_CATALOGUE_AUTHORITY, resolveForTenantRow } from './resolve-for-tenant';

/**
 * `tenancy.entitlements.resolve` — the read `iam.tenant.bootstrap-roles` has been waiting on since
 * it was built, requested in `delivery/contract-requests/l2-2.md`.
 *
 * THE POINTER IS A QUESTION, NOT AN ANSWER, AND THIS SERVICE IS THE ONLY PLACE THAT MAY ANSWER IT.
 * IAM sends `{tenantId, planId, entitlementRevision}` and gets back an `EntitlementResolution`
 * verbatim from `libs/contracts`. It holds no plan data and takes no entitlement decision, which is
 * what pack 13 §5 requires and what `l1-2.md` semantics #1 means by "the grant is derived, never
 * supplied". The alternative — the saga carrying a resolved snapshot in the `bootstrap-roles` body
 * it already sends — was rejected for a specific reason: IAM checks the snapshot's tenant, plan and
 * revision against what it asked for, and if the caller supplies both the question and the answer
 * those three checks compare a value with itself and defend nothing.
 *
 * EVERY POINTER FIELD IS RE-DERIVED FROM THE AGGREGATE, NEVER TRUSTED FROM THE REQUEST, and that is
 * the security property this file exists to hold. There is ONE shared token for the whole internal
 * mesh (`TenantScopedCommandGuard`'s header says so), so any holder can ask any question. If the
 * requested `planId` were used to select the catalogue entry without checking it against the
 * tenant, a caller could ask for an expensive plan on a cheap customer and IAM would accept the
 * reply — the echo it validates would match what it asked, because it asked what it was told. If
 * the requested `entitlementRevision` were echoed rather than checked, a caller could stamp a role
 * with a revision the tenant has never reached and jump `upsertRole`'s monotonic fence forward,
 * which permanently refuses every later, correct grant. Both are refused below.
 */

/**
 * The four resolver inputs and what genuinely answers each one on this tree.
 *
 * A `Record` over the contract's own union, so it is EXHAUSTIVE BY COMPILATION: the day L0 adds a
 * fifth entitlement source, this file stops building until somebody decides where it is read from.
 * That is the whole reason it exists — the failure this guards against is not a wrong value today,
 * it is a source arriving later and nobody noticing this reader never learned to read it.
 *
 * `subscription`, `operatorGrants` and `complianceHolds` are reported RESOLVED-AND-ABSENT rather
 * than `unresolved`, and the distinction is deliberate: there is no subscription collection, no
 * grant log and no hold store anywhere in this repository — not one that is unreachable, one that
 * does not exist — so "there is no subscription for this tenant" is a true statement about the
 * world rather than a failed read dressed up as an answer. Reporting them `unresolved` would refuse
 * every customer for ever and make this whole seam worthless; inventing a subscription would be the
 * fabrication this lane exists to avoid.
 *
 * WHAT THAT COSTS, STATED AS WHAT FAILS: a resolved snapshot here is the plan the operator declared,
 * in full. Grants only ADD and holds only REMOVE, so their absence cannot over-grant beyond the
 * plan. An absent SUBSCRIPTION can: once pack 13's billing lane writes subscriptions, a lapsed
 * customer would still resolve to the full plan through this reader until it is taught to read
 * them. That is recorded in `l1-16.md` as the one thing the billing lane must not land without.
 */
const ENTITLEMENT_INPUT_AUTHORITIES: Readonly<Record<EntitlementReadSource, string>> = {
  resolver_input: 'the tenant aggregate (services/tenancy, tenant.model.ts)',
  // Imported, not restated: this sentence used to be a byte-for-byte copy of the one
  // `resolve-for-tenant.ts` puts in the refusal itself, with nothing pinning the two equal.
  plan_catalogue: PLAN_CATALOGUE_AUTHORITY,
  subscription: 'no subscription authority exists in this repository (pack 13 billing lane)',
  operator_grants: 'no operator grant log exists in this repository (pack 13 §7)',
  compliance_holds: 'no compliance hold store exists in this repository (pack 13 §8)',
};

export type EntitlementPointer = {
  /** The realm, which is the tenant slug — the same identity IAM calls its `realm`. */
  tenantId: string;
  planId: string;
  entitlementRevision: number;
  /**
   * The one-shot secret the saga minted when it claimed `bootstrap-iam-roles`, relayed here by IAM.
   * Absent means unauthorized — see `assertReadIsCaused`.
   */
  entitlementReadCapability?: string;
};

function unresolved(
  tenantId: string,
  source: EntitlementReadSource,
  reason: string,
  retryable: boolean,
): EntitlementResolution {
  return { status: 'unresolved', tenantId, failures: [{ source, reason, retryable }] };
}

@Injectable()
export class EntitlementResolutionService {
  constructor(
    @InjectModel(TenantEntity.name) private readonly tenants: Model<TenantEntity>,
    @InjectModel(TenantOperationEntity.name)
    private readonly operations: Model<TenantOperationEntity>,
    @Optional()
    @Inject(PLAN_CATALOGUE)
    private readonly catalogue: PlanCatalogue = EMPTY_PLAN_CATALOGUE,
  ) {}

  async resolve(pointer: EntitlementPointer): Promise<EntitlementResolution> {
    const { tenantId, planId, entitlementRevision, entitlementReadCapability } = pointer;

    // THE AUTHORIZATION CHECK, AND IT IS NOW THE FIRST STATEMENT IN THE METHOD.
    //
    // Round 2 ran it after the tenant lookup, which left the existence oracle open: an unauthorized
    // caller could tell a registered realm from an unregistered one by which refusal came back,
    // without ever being authorized for anything. It now runs before this service touches the
    // tenant collection at all, so an unauthorized caller learns exactly one thing — that it is not
    // authorized — whatever realm it names.
    //
    // It also returns the aggregate id rather than taking one, which is the second half of the
    // fix: the tenant is selected BY THE CAPABILITY, not by the caller's string. A caller cannot
    // present a capability minted for one tenant and read another.
    const causedTenantId = await this.assertReadIsCaused(entitlementReadCapability, tenantId);

    const tenant = (await this.tenants.findOne({ id: causedTenantId }).lean().exec()) as Pick<
      TenantEntity,
      | 'id'
      | 'slug'
      | 'planId'
      | 'planRevision'
      | 'entitlementRevision'
      | 'moduleSet'
      | 'moduleRevision'
    > | null;
    // NOT retryable. A realm this control plane has never heard of does not appear by asking again,
    // and `l2-2.md` is explicit that reporting a permanent "no such thing" as retryable turns a
    // typo into eight saga attempts and `tenancy_attempts_exhausted`.
    //
    // Reachable only for an AUTHORIZED caller now — the capability named an operation whose tenant
    // row has since gone — so `l2-2.md`'s required answer is preserved for the saga that is owed it
    // while the oracle it used to hand to everyone else is closed.
    // TWO CONDITIONS, ONE ANSWER, AND THE SHARED ANSWER IS THE POINT. `!tenant` is the aggregate row
    // going away under an authorized read. The slug mismatch is a caller presenting a capability
    // minted for one tenant and naming another — the pivot this fix exists to stop.
    //
    // Both answer with `l2-2.md`'s required permanent "no such realm" rather than a distinct
    // authorization error, because the two must be indistinguishable: a separate code for the
    // mismatch would tell a caller holding one valid capability which OTHER realms exist, rebuilding
    // the enumeration oracle one realm at a time. Non-retryable, so IAM stops instead of spending
    // the attempt budget.
    if (!tenant || tenant.slug !== tenantId) {
      return unresolved(
        tenantId,
        'resolver_input',
        `no tenant is registered under this realm; ${ENTITLEMENT_INPUT_AUTHORITIES.resolver_input} has no row`,
        false,
      );
    }

    // The over-grant fence. Refused rather than answered-with-the-truth on purpose: answering with
    // the tenant's real plan would let a caller discover it by asking about any other, and IAM would
    // refuse the mismatch anyway with a code that names the wrong thing.
    //
    // `resolver_input`, CORRECTED from `plan_catalogue`, and the correction is load-bearing rather
    // than tidy. Nothing here has consulted `TENANCY_PLAN_CATALOGUE` yet — the disagreement is
    // between the request and the aggregate, which is what `resolver_input` means
    // (`ENTITLEMENT_INPUT_AUTHORITIES` above says so). IAM now reads an all-`plan_catalogue` failure
    // set as "this DEPLOYMENT cannot serve the plan" and parks the operation on configuration; a
    // caller naming the wrong plan is a caller defect and must stay terminal, so it must not wear
    // the source that means the deployment is misconfigured. The DISPOSITION is unchanged:
    // non-retryable either way, so IAM still answers it with a 4xx the saga stops on.
    if (tenant.planId !== planId) {
      return unresolved(
        tenantId,
        'resolver_input',
        'the requested plan is not the plan on the tenant aggregate',
        false,
      );
    }

    // RETRYABLE, unlike the two above. The engine re-reads `tenant.entitlementRevision` live on
    // every attempt, so a re-drive asks the current question and converges; the stale request is
    // simply early or late, not wrong.
    if (tenant.entitlementRevision !== entitlementRevision) {
      return unresolved(
        tenantId,
        'resolver_input',
        'the requested entitlement revision is not the revision on the tenant aggregate',
        true,
      );
    }

    // THE RESOLUTION ITSELF LIVES NEXT DOOR, in `resolve-for-tenant.ts`, and is shared with the
    // operator console's Plan & Features read. Everything above this line is AUTHORIZATION and the
    // pointer-vs-aggregate checks, which are this seam's alone; everything below it is what a tenant
    // is entitled to, which must be one answer for every asker.
    //
    // THE MODULE FENCE MOVED IN THERE WITH IT, and that is the interesting half of this extraction
    // rather than a side effect. Leaving it here would have made the console the only reader that
    // does NOT refuse an unsellable composition — so an operator would see a resolved capability
    // list, in full, for a customer whose role bootstrap the very same composition fails. The
    // console exists to explain this resolution; it has to be told the same refusals.
    return resolveForTenantRow(tenant, this.catalogue);
  }

  /**
   * REFUSE A READ NOTHING IN THIS SERVICE ASKED FOR.
   *
   * THE HOLE, STATED PLAINLY AND NOT NARROWED. `TenantScopedCommandGuard` authenticates the MESH:
   * one `INTERNAL_SERVICE_TOKEN` is mounted into every pod in the cell, so the token proves "a
   * component of this platform is calling", never "IAM is calling", and never "this caller may act
   * for THIS tenant". Nothing in this repository gives a service a per-service identity on the
   * internal seam — there is no service mTLS client certificate, no per-caller token, and the
   * operator-assertion mechanism next door (`operator-assertion.ts`) proves a HUMAN, is minted by
   * the gateway, and has no issuer on this path. So any pod holding the shared token could name any
   * tenant slug and read that customer's entitlement, and could use the plan and revision refusals
   * as an oracle to enumerate plans. That is the finding, and building per-service identity is a
   * platform change (contract request `l1-13`), not this lane's.
   *
   * WHAT THIS DOES INSTEAD, AND WHAT IT IS WORTH. It does not authenticate the caller; it authorizes
   * the READ, against a cause this service created itself and a secret only that cause was given.
   * The engine mints 32 random bytes in the same write that claims `bootstrap-iam-roles`, stores
   * only the SHA-256, and hands the plaintext to IAM inside that step's own request. Presenting it
   * back is the whole authorization.
   *
   * WHY THE ROW ALONE WAS NOT ENOUGH, WHICH IS WHAT ROUND 2 GOT WRONG. That version authorized the
   * read against the mere existence of a `RUNNING` row at this step, and claimed a mesh-token holder
   * "cannot choose the moment". It can: `tenancy.operation.list` is reachable with the same shared
   * token and returns `currentStep` per aggregate, so an attacker polls until the window opens and
   * then asks. A secret it must PRESENT cannot be reached by watching, and the capability also
   * SELECTS the tenant, so a valid one cannot be pointed at a different customer.
   *
   * WHAT STILL FAILS, so nobody reads more into this than it says:
   * - IAM is handed the plaintext, so a compromised IAM pod can read the entitlement of whichever
   *   tenant is being provisioned through it. That is not a widening: IAM is the service the answer
   *   is FOR, and it already receives the resolved snapshot.
   * - it authorizes a CAUSE, not a CALLER. Nothing here identifies IAM. A pod that can read
   *   tenancy's own operation collection could read the hash — but not the plaintext, which is never
   *   stored — and a pod that can intercept the internal RPC sees the capability in flight. Both
   *   need a foothold the shared mesh token already grants; only per-service identity closes them,
   *   and no such mechanism exists anywhere in this repository (contract request `l1-13`).
   * - a capability is single-tenant but not single-USE: it stays valid for as long as its step is
   *   RUNNING, so IAM's own retries inside one attempt keep working. A fresh one per attempt retires
   *   the previous one without a sweep or a clock.
   *
   * `ForbiddenException` rather than an `unresolved` reply: this is an authorization refusal, not an
   * entitlement that could not be read, and a 4xx is what IAM's `readSnapshot` already turns into a
   * terminal failure instead of eight retries.
   */
  private async assertReadIsCaused(
    entitlementReadCapability: string | undefined,
    realm: string,
  ): Promise<string> {
    // Refused before any query. A caller with no capability cannot be made to cost this service a
    // database round trip, and there is nothing to look up.
    if (!entitlementReadCapability) {
      throw new ForbiddenException({
        code: TENANCY_ERROR_CODES.entitlementReadNotCaused,
        message: `no provisioning operation on realm '${realm}' is at ${BOOTSTRAP_IAM_ROLES_STEP}, so no entitlement read is authorized for it`,
      });
    }
    // The capability SELECTS the operation; the realm is not part of the query. That is what makes
    // it a capability rather than a second opinion about a tenant the caller already named — the
    // caller cannot steer this lookup at all, it can only present a secret or fail to.
    //
    // `state` and `currentStep` stay in the query beside the hash so a capability cannot outlive
    // the step: the hash alone would still match a row that has since moved on or failed.
    const cause = (await this.operations
      .findOne({
        entitlementReadCapabilityHash: hashEntitlementReadCapability(entitlementReadCapability),
        state: TENANCY_OPERATION_STATES.running,
        currentStep: BOOTSTRAP_IAM_ROLES_STEP,
      })
      .lean()
      .exec()) as { operationId?: string; tenantId?: string } | null;
    if (cause?.tenantId) return cause.tenantId;
    // The realm is named because this refusal reaches a pod log an operator reads and a caller that
    // is entitled to ask already knows it. No plan, no revision and no capability is named.
    throw new ForbiddenException({
      code: TENANCY_ERROR_CODES.entitlementReadNotCaused,
      message: `no provisioning operation on realm '${realm}' is at ${BOOTSTRAP_IAM_ROLES_STEP}, so no entitlement read is authorized for it`,
    });
  }
}

import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { PolicyAuditClient } from '../clients/policy-audit.client';
import { entitlementResolutionSchema, type EntitlementResolution } from '@veyviz/contracts';
// By path, not the `@veyviz/shared` barrel — same reason as `iam.service.ts`: that barrel is
// `export *` CommonJS, so one symbol loads all 46 modules.
import {
  CAPABILITY_PACK_CATALOG_BY_ID,
  isHumanCapabilityPack,
  isViewerCapabilityPermission,
} from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { IamService } from './iam.service';
import { explicitPermissionId, isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import type {
  KeycloakConvergeOutcome,
  KeycloakConvergeResult,
  KeycloakResourceResult,
} from './keycloak-provisioner.service';

/**
 * `iam.tenant.bootstrap-roles` — pack 03 step 5 / WI-3, specified in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-2.md`.
 *
 * THE THREE PROPERTIES THE SPEC CALLS NON-NEGOTIABLE, AND WHERE EACH ONE LIVES HERE:
 *
 * 1. THE GRANT IS DERIVED, NEVER SUPPLIED. The only inputs are `planId` + `entitlementRevision`,
 *    which name an entitlement snapshot; the permission sets come out of that snapshot's
 *    capabilities via `CAPABILITY_PACK_CATALOG`. A caller-supplied role or permission list is
 *    REFUSED at the controller, not quietly dropped — a body field that looks like it grants
 *    something and silently does not is RCA class 4. If the snapshot cannot be resolved this
 *    refuses and grants nothing: there is no default plan and no fallback role set, because
 *    "we could not read the entitlement, so here is the standard admin role" is the grant nobody
 *    authorised (RCA class 2 — a failure rendered as a successful result).
 *
 * 2. IT CREATES ZERO BINDINGS. Nothing in this file touches `iam_principal_bindings`. Roles exist
 *    afterwards; nobody holds one. The first binding is written when an invited admin accepts
 *    (pack 04), where there is a human identity to bind. A bootstrap that pre-bound would hand a
 *    tenant's admin rights to whoever signed in first.
 *
 * 3. IT IS A CONVERGE, AND IT NAMES NO USER AND NO PASSWORD. The saga engine cannot cancel a call
 *    already in flight, so this worker's call and its successor's can be live against the same
 *    tenant at once. Every write below is an upsert keyed on `(tenantId, roleId)`; a re-run over a
 *    complete bootstrap AT THE SAME ENTITLEMENT REVISION issues no writes at all and reports
 *    `unchanged`, never a conflict — a conflict there would turn a crashed worker into a
 *    permanently failed provision. A re-run at a DIFFERENT revision does write, and must: see
 *    `plannedOutcome`, where skipping it is what leaves the fence unadvanced.
 *
 * THE REPLY SHAPE IS `KeycloakConvergeResult` ON PURPOSE (spec: "so the tenancy adapter reads one
 * result shape rather than two"). `realm` is echoed because
 * `services/tenancy/src/iam-identity-provisioner.ts` compares it EXACTLY to the slug it asked
 * about and treats a reply it cannot read as a retryable failure rather than a success.
 */

/**
 * Where the entitlement snapshot is read from. NOTHING PROVIDES THIS TODAY, and that is the honest
 * state of the tree rather than an oversight: pack 13 §5 puts the resolver and the plan catalogue
 * on the billing/tenancy side, `libs/contracts/src/billing-entitlements.ts` is a pure function over
 * inputs IAM does not hold (plan catalogue entry, subscription, operator grants, compliance holds),
 * and no command anywhere serves a resolved snapshot. Requested in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-2.md`.
 *
 * Until it is provided, this command refuses every call with
 * `entitlement_snapshot_reader_unconfigured` and writes nothing. That code says "nobody wired this
 * in", not "the reader is down" — the two are distinguished on purpose, and only a DEPLOY clears
 * this one. It does NOT invent a plan, and it does not grant a default set.
 */
export const ENTITLEMENT_SNAPSHOT_READER = Symbol('ENTITLEMENT_SNAPSHOT_READER');

export type EntitlementSnapshotPointer = {
  /** The realm, which is the tenant slug (pack 03 step 3: "realm = slug"). */
  tenantId: string;
  planId: string;
  entitlementRevision: number;
  /**
   * The capability the tenancy saga minted for the step that called this command, relayed back
   * verbatim on the read. IAM does not verify it, cannot mint one, and stores nothing: it is
   * tenancy's proof that its own saga caused the read, and IAM is the courier.
   *
   * Optional in the TYPE and required in PRACTICE — the resolver refuses a read without it. It is
   * typed optional because a caller that omits it must be refused by the authority that owns the
   * decision, not by a shape check in the courier, which would move an authorization refusal into
   * the wrong service and give it the wrong reason code.
   */
  entitlementReadCapability?: string;
};

export interface EntitlementSnapshotReader {
  read(pointer: EntitlementSnapshotPointer): Promise<EntitlementResolution>;
}

export type TenantRoleBootstrapInput = EntitlementSnapshotPointer & {
  /**
   * Audit correlation only — never used to select or scope anything, and validated as a UUID so it
   * cannot be a placeholder that joins to nothing. Written to the durable audit record; see
   * `TenantRoleBootstrapService.record`.
   */
  tenantAggregateId: string;
};

/**
 * Operator-safe reason codes — a CLOSED vocabulary. These are relayed into a cross-tenant
 * operation timeline, so they carry no plan payload, no permission list and no tenant data.
 */
export const TENANT_ROLE_BOOTSTRAP_REASONS = {
  /**
   * NO READER IS WIRED INTO THIS DEPLOYMENT. Nothing was asked and nothing can be: this clears
   * with a DEPLOY, never with a retry, and it is the state of every cell today.
   *
   * Its own code rather than sharing one with an outage, for the reason
   * `TENANCY_OPERATION_ERROR_CODES.identityCommandUnserved` states about the same distinction on
   * the other side of this seam: absent and unreachable send an operator to different places.
   */
  readerUnconfigured: 'entitlement_snapshot_reader_unconfigured',
  /**
   * THE READER WAS ASKED AND DID NOT ANSWER — unreachable, timed out, or failed with a 5xx.
   * Retryable, and the only one of the three read failures that is.
   */
  readerUnreachable: 'entitlement_snapshot_reader_unreachable',
  /**
   * THE READER ANSWERED, AND THE ANSWER IS THAT ITS PLAN CATALOGUE CANNOT SERVE THIS TENANT — the
   * catalogue is unset on that deployment, holds no entry for the tenant's plan, or holds a
   * different catalogue revision than the tenant records.
   *
   * Its own code rather than `snapshotUnresolved`, and the distinction is the whole of the fix: an
   * unresolved read is a fact about a TENANT, and `snapshotUnresolved` is reported non-retryably, so
   * tenancy recorded it as `tenancy_upstream_rejected` and the operation became terminally `FAILED`.
   * A `FAILED` operation is never claimed again, so configuring the catalogue afterwards moved
   * nothing — the fix was unreachable from the failure it fixed. This one is a fact about a
   * DEPLOYMENT, tenancy parks on it (`WAITING_CONFIGURATION`), and the operation costs no attempt
   * and re-drives itself until the configuration lands.
   */
  planCatalogueUnconfigured: 'entitlement_plan_catalogue_unconfigured',
  /** The reader answered, and the answer was not a snapshot this service can read. */
  snapshotMalformed: 'entitlement_snapshot_malformed',
  /** The reader answered `unresolved`. Refused either way; the channel depends on retryability. */
  snapshotUnresolved: 'entitlement_snapshot_unresolved',
  /** The snapshot is for another tenant or another plan than the one asked about. */
  snapshotMismatch: 'entitlement_snapshot_mismatch',
  /**
   * The snapshot is for another ENTITLEMENT REVISION than the one asked about. Separate from
   * `snapshotMismatch` because it accuses a different thing: the right tenant's right plan at the
   * wrong point in time, which is a stale reader rather than a mis-routed request.
   */
  snapshotRevisionMismatch: 'entitlement_snapshot_revision_mismatch',
  /** The snapshot names a capability IAM has no permission mapping for. */
  capabilityUnknown: 'entitlement_capability_unknown',
  /** The snapshot resolves to no human-usable permission at all. */
  capabilityGrantsNothing: 'entitlement_grants_no_human_capability',
  /**
   * A NEWER entitlement revision already decided this role, so this call's older grant was refused
   * rather than applied. Retryable on purpose: re-driving re-reads the tenant's current revision
   * and converges on it, which is the repair.
   */
  revisionSuperseded: 'entitlement_revision_superseded',
  /** A role write started and did not finish. Retryable; `failedResource` names the role. */
  roleConvergeFailed: 'role_converge_failed',
} as const;

/**
 * `tenantAggregateId` is a correlation key, so it is validated as one. Accepting any non-empty
 * string made it a decoy: two unrelated values produced identical writes and identical results, so
 * nothing downstream could join a role write back to the operation that asked for it.
 *
 * BYTE-IDENTICAL to `TENANT_ID_PATTERN` in `services/tenancy/src/models/tenant.model.ts:29`, which
 * is the canonical grammar and the one the aggregate is actually stored under. Not a loose UUID
 * regex: the version nibble is `[1-8]` and the variant `[89ab]`, which is what makes it a UUID
 * rather than 32 hex digits with hyphens in them, and it is case-sensitive because the id is
 * minted once and an uppercase one is a producer not following the contract.
 *
 * Duplicated rather than imported because it lives in another service and IAM does not import
 * tenancy source. Promoting it into `libs/contracts` is the real fix and is not this lane's.
 */
const TENANT_AGGREGATE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * The two tenant roles pack 03 step 5 names ("roles `prod.admin`/`prod.viewer` + permission sets
 * ... zero bindings"). The ids match the ones the Helm identity bootstrap already writes
 * (`keycloak-prod-bootstrap.yaml`, `bootstrapIamBindings`), so a saga-provisioned tenant and a
 * legacy one converge on ONE role set instead of two parallel ones that drift.
 */
export const TENANT_BOOTSTRAP_ROLE_IDS = {
  admin: 'prod.admin',
  viewer: 'prod.viewer',
} as const;

/** The saga has no human actor. Recorded as itself rather than borrowed from a real operator. */
const BOOTSTRAP_ACTOR_ID = 'tenant-provisioning-saga';

type RoleSpec = {
  id: string;
  name: string;
  description: string;
  permissionIds: string[];
};

// `isHumanPack` used to be defined here. It is now `isHumanCapabilityPack` in
// `libs/shared/src/domain/capability-pack-catalog.ts`, imported above, because
// `capabilityGrantFingerprint` — which decides when the repair sweep re-derives a tenant's roles —
// has to agree with this derivation about which packs count. Two copies of that predicate is how a
// pack starts being granted by one of them and swept by neither.

@Injectable()
export class TenantRoleBootstrapService {
  private readonly logger = new Logger(TenantRoleBootstrapService.name);

  constructor(
    private readonly iam: IamService,
    private readonly audit: PolicyAuditClient,
    @Optional()
    @Inject(ENTITLEMENT_SNAPSHOT_READER)
    private readonly snapshots?: EntitlementSnapshotReader,
  ) {}

  async bootstrapRoles(input: TenantRoleBootstrapInput): Promise<KeycloakConvergeResult> {
    const realm = input.tenantId?.trim();
    if (!realm) throw new BadRequestException('tenantId is required');
    const planId = input.planId?.trim();
    if (!planId) throw new BadRequestException('planId is required');
    const tenantAggregateId = input.tenantAggregateId?.trim();
    if (!tenantAggregateId || !TENANT_AGGREGATE_ID_PATTERN.test(tenantAggregateId)) {
      throw new BadRequestException('tenantAggregateId must be a UUID');
    }
    const entitlementRevision = input.entitlementRevision;
    if (!Number.isInteger(entitlementRevision) || entitlementRevision < 0) {
      throw new BadRequestException('entitlementRevision must be a non-negative integer');
    }

    const snapshot = await this.readSnapshot(
      realm,
      planId,
      entitlementRevision,
      input.entitlementReadCapability,
    );
    if ('reason' in snapshot) {
      return { success: false, realm, results: [], reason: snapshot.reason };
    }

    const specs = deriveRoleSpecs(snapshot.capabilities);
    const catalogPermissionIds = [...new Set(snapshot.capabilities.flatMap((capability) => {
      const entry = CAPABILITY_PACK_CATALOG_BY_ID[capability];
      return entry && isHumanCapabilityPack(entry) ? entry.permissions : [];
    }))].sort();

    // Role no-ops issue no role writes; assignable catalog rows converge independently below.
    const existing = new Map(
      (await this.iam.listRoles(realm)).data.map((role) => [role.id, role] as const),
    );

    const results: KeycloakResourceResult[] = [];
    for (const spec of specs) {
      const resource = `role:${spec.id}`;
      const outcome = plannedOutcome(existing.get(spec.id), spec, entitlementRevision);
      // Both leave the role untouched, and they are kept in one branch for exactly that reason. They
      // differ only in what the report says, which is the whole value of `foreign`: an operator
      // reading a repair result can tell a tenant that MATCHES the derivation from one this
      // machinery refused to touch.
      try {
        // Catalog rows first: `upsertRole` refuses a permission id with no catalog entry, and the
        // canonical keys these packs name are not seeded in a fresh cell. The reserved-key guard
        // runs INSIDE that call, before any row is written, for the reason
        // `seedBuiltInRoles` states: the thing that runs for every tenant must not be the thing
        // that hands out a platform.* key.
        // Assignable catalog rows are independent of default grants, including on a no-op role repair.
        await this.iam.ensurePermissionCatalogEntries(realm, catalogPermissionIds);
        if (outcome === 'unchanged' || outcome === 'foreign') {
          results.push({ resource, outcome });
          continue;
        }
        await this.iam.upsertRole(
          {
            id: spec.id,
            name: spec.name,
            description: spec.description,
            permissionIds: [...spec.permissionIds],
          },
          realm,
          BOOTSTRAP_ACTOR_ID,
          spec.id,
          // The monotonic guard, applied inside the role write itself. Two bootstraps for one
          // tenant CAN be live at different revisions — `tenant-operation.engine.ts:643` reclaims
          // a RUNNING row whose lease expired without cancelling the predecessor's in-flight call,
          // and `:310-318` re-reads `tenant.entitlementRevision` LIVE, so the successor can carry
          // a newer one. Without this the slower call decides the grant.
          //
          // An OPTION rather than a field on the role body, and structurally so: the body above is
          // the same parameter `iam.roles.upsert` fills from a request payload, so a fence read
          // from there is a fence any internal caller can set.
          { entitlementRevision, defaultGrant: true },
        );
        results.push({ resource, outcome });
      } catch (error) {
        // A newer revision already decided this role. Nothing was written, and re-driving is the
        // repair rather than the retry-forever failure a 4xx would be: the next run reads the
        // tenant's current revision and converges on it.
        if (error instanceof ConflictException) {
          return await this.record(
            {
              success: false,
              realm,
              results,
              failedResource: resource,
              reason: TENANT_ROLE_BOOTSTRAP_REASONS.revisionSuperseded,
            },
            { realm, tenantAggregateId, planId, entitlementRevision },
          );
        }
        // A 4xx is IAM refusing on the merits — a reserved permission key, an unknown permission
        // id — and it will be refused identically forever, so it goes back as a refusal the saga
        // treats as terminal. Anything else (the database is gone, the transaction aborted) is a
        // converge that started and did not finish: reported as an incomplete run, which the saga
        // re-drives. Guessing the other way round either strands a tenant on a human or burns the
        // attempt budget silently.
        if (error instanceof HttpException && error.getStatus() < 500) throw error;
        this.logger.error(
          `tenant role bootstrap did not finish for realm ${realm} at ${resource}: ${
            error instanceof Error ? error.name : 'unknown error'
          }`,
        );
        return await this.record(
          {
            success: false,
            realm,
            results,
            failedResource: resource,
            reason: TENANT_ROLE_BOOTSTRAP_REASONS.roleConvergeFailed,
          },
          { realm, tenantAggregateId, planId, entitlementRevision },
        );
      }
    }

    return await this.record(
      { success: true, realm, results },
      { realm, tenantAggregateId, planId, entitlementRevision },
    );
  }

  /**
   * The one durable record that joins a role write back to the tenancy operation that asked for it.
   *
   * This is `tenantAggregateId`'s job. It carried none before — required, validated only as a
   * non-empty string, then never read — so two unrelated aggregate ids produced identical writes
   * and identical results, and nothing downstream could tell which operation had caused which
   * grant. `upsertRole`'s own `iam.role.upsert` rows do not carry it and cannot: they are written
   * by every role path, not just this one.
   *
   * Recorded only for runs that reached the write loop, i.e. that had a resolved snapshot. A cell
   * with no reader wired refuses on EVERY call, and auditing those would fill the ledger with the
   * absence of a deploy.
   */
  private async record(
    result: KeycloakConvergeResult,
    correlation: {
      realm: string;
      tenantAggregateId: string;
      planId: string;
      entitlementRevision: number;
    },
  ): Promise<KeycloakConvergeResult> {
    await this.audit.record({
      tenantId: correlation.realm,
      actorId: BOOTSTRAP_ACTOR_ID,
      action: 'iam.tenant.bootstrap_roles',
      decision: result.success ? 'allow' : 'deny',
      reason: result.reason,
      context: {
        tenantAggregateId: correlation.tenantAggregateId,
        planId: correlation.planId,
        entitlementRevision: correlation.entitlementRevision,
        results: result.results,
        failedResource: result.failedResource,
      },
    });
    return result;
  }

  /**
   * ABSENT, UNREACHABLE and REFUSED are three different states and get three different answers
   * (RCA class 2 — this repository's most-cited defect class, and the one this method used to
   * commit: all three collapsed into one retryable `entitlement_snapshot_unavailable`, so the saga
   * re-drove a deployment gap eight times and then gave up on a permanent refusal it should have
   * stopped on immediately).
   *
   * - No reader wired      -> `readerUnconfigured`, reported as an incomplete run. It IS retryable
   *                           in the only sense that matters to the saga — the operation must not
   *                           die while the deploy that fixes it is pending — but it is named so an
   *                           operator reads "nobody built this in", not "IAM is down".
   * - Reader did not answer -> `readerUnreachable`, retryable.
   * - Reader REFUSED (4xx)  -> rethrown unchanged, so it stays terminal. A request the reader read
   *                           and rejected is rejected identically on every retry.
   *
   * The `unresolved` reply is split the same way, and `retryable` there is not this file's
   * judgement — it is the flag the entitlement contract already puts on every failed read.
   */
  private async readSnapshot(
    realm: string,
    planId: string,
    entitlementRevision: number,
    entitlementReadCapability?: string,
  ): Promise<{ capabilities: readonly string[] } | { reason: string }> {
    if (!this.snapshots) {
      this.logger.error(
        `tenant role bootstrap refused for realm ${realm}: no entitlement snapshot reader is configured on this deployment`,
      );
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured };
    }

    let answer: unknown;
    try {
      answer = await this.snapshots.read({
        tenantId: realm,
        planId,
        entitlementRevision,
        entitlementReadCapability,
      });
    } catch (error) {
      // The reader answered and said no. Retrying a decided refusal only burns the attempt budget
      // and delays the operator who has to fix the request.
      if (error instanceof HttpException && error.getStatus() < 500) throw error;
      this.logger.error(
        `entitlement snapshot read failed for realm ${realm}: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnreachable };
    }

    // Parsed with the contract's own schema, never trusted: the reader is another service, and an
    // unreadable answer is not weaker evidence of an entitlement than a good one, it is none.
    const parsed = entitlementResolutionSchema.safeParse(answer);
    if (!parsed.success) {
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMalformed };
    }
    const resolution = parsed.data as EntitlementResolution;

    if (resolution.status === 'unresolved') {
      // FIRST, because it is the one unresolved read that is a statement about the DEPLOYMENT rather
      // than about the tenant, and the two need opposite dispositions. Reported before the
      // retryability split below because that split decides between "stop" and "spend the attempt
      // budget", and this answer wants neither: tenancy parks on it. `every`, not `some` — a
      // catalogue failure sitting beside a real tenant failure is not a configuration gap.
      if (resolution.failures.every((failure) => failure.source === 'plan_catalogue')) {
        this.logger.error(
          `tenant role bootstrap is blocked for realm ${realm}: the entitlement authority's plan catalogue cannot serve this tenant's plan on this deployment`,
        );
        return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.planCatalogueUnconfigured };
      }
      // Every read failure permanent -> a 4xx the saga stops on. Any of them retryable -> reported
      // as an incomplete run so the saga re-drives it. Never a grant, in either direction.
      if (resolution.failures.every((failure) => !failure.retryable)) {
        throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved);
      }
      return { reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved };
    }

    // A snapshot for another tenant or another plan is not this tenant's entitlement, whatever it
    // says. Permanent for this request, so it is a refusal rather than a retry.
    if (resolution.snapshot.tenantId !== realm || resolution.snapshot.planId !== planId) {
      throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMismatch);
    }

    // The third half of the pointer, and until `resolvedEntitlementSnapshotSchema` gained
    // `entitlementRevision` it was the one nobody could check: this service asked for revision N,
    // was free to be handed N-1, and applied it while reporting success. Exact equality, because
    // an older snapshot is a stale answer and a newer one is an answer to somebody else's
    // question — neither is the grant this call was authorised to make.
    if (resolution.snapshot.entitlementRevision !== entitlementRevision) {
      throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.snapshotRevisionMismatch);
    }

    return { capabilities: resolution.snapshot.entitlements.capabilities };
  }
}

/**
 * capabilities -> permission keys -> the two roles. Exported for the spec that pins the mapping,
 * and pure so that pinning it needs no database.
 */
export function deriveRoleSpecs(capabilities: readonly string[]): RoleSpec[] {
  const pool = new Set<string>();
  const viewerPool = new Set<string>();
  for (const capability of capabilities) {
    const entry = CAPABILITY_PACK_CATALOG_BY_ID[capability];
    // Unknown means IAM cannot say what the tenant paid for. Skipping it would silently grant LESS
    // than the plan and report success — the same class of lie as granting more.
    if (!entry) throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.capabilityUnknown);
    if (!isHumanCapabilityPack(entry)) continue;
    for (const permission of entry.permissions) {
      if (isExplicitOnlyPermission(permission)) continue;
      pool.add(permission);
      if (isViewerCapabilityPermission(permission, entry.id)) viewerPool.add(permission);
    }
  }

  const adminPermissionIds = [...pool].sort();
  const viewerPermissionIds = [...viewerPool].sort();
  // Two empty roles reported as a successful bootstrap is an operator being told the tenant is
  // ready when nobody in it can do anything. Refuse and name it.
  if (!adminPermissionIds.length || !viewerPermissionIds.length) {
    throw new BadRequestException(TENANT_ROLE_BOOTSTRAP_REASONS.capabilityGrantsNothing);
  }

  return [
    {
      id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
      name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
      description: 'Tenant administrator, derived from the plan entitlement snapshot',
      permissionIds: adminPermissionIds,
    },
    {
      id: TENANT_BOOTSTRAP_ROLE_IDS.viewer,
      name: TENANT_BOOTSTRAP_ROLE_IDS.viewer,
      description: 'Tenant read-only viewer, derived from the plan entitlement snapshot',
      permissionIds: viewerPermissionIds,
    },
  ];
}

/**
 * `unchanged` means BOTH the same permissions AND the same entitlement revision, and the revision
 * half is not cosmetic — it is what keeps the fence reachable.
 *
 * Permissions alone let a role skip `upsertRole` entirely, and the compare-and-set fence lives
 * INSIDE that call, so skipping it performs no CAS and advances no stored revision. The race that
 * opens, and it is reachable rather than theoretical: roles are stored carrying an OLD stamp or
 * none at all (every legacy and Helm-bootstrapped role has none — `iam-role.model.ts:26`); an
 * older revision-B call is still in flight after its lease was lost; the successor at revision A
 * reads those roles, finds the permissions already identical — two revisions of one plan very
 * often derive the same permission set — reports the A operation successful and writes nothing;
 * then B lands afterwards, because the stored fence still predates B. The tenant ends up governed
 * by B's grant while the timeline says A succeeded, and no successor retry remains to repair it.
 *
 * Forcing the write on a revision difference also fixes the partial-run case: a converge that
 * stamped `prod.admin` and then failed on `prod.viewer` used to leave the two roles on different
 * revisions permanently, because the next run called the already-correct one `unchanged`.
 */
function plannedOutcome(
  existing:
    | {
        name?: string;
        description?: string;
        permissionIds?: string[];
        explicitPermissionIds?: string[];
        entitlementRevision?: number;
      }
    | undefined,
  spec: RoleSpec,
  entitlementRevision: number,
): KeycloakConvergeOutcome {
  if (!existing) return 'created';
  // THE ROLE EXISTS AND THIS MACHINERY DID NOT WRITE IT, SO THIS MACHINERY DOES NOT REWRITE IT.
  //
  // `entitlementRevision` is stamped only by this service's own `upsertRole` call, and
  // `iam-role.model.ts:24-26` says so in its own words: "set only by `iam.tenant.bootstrap-roles`.
  // Absent on every hand-authored and built-in role." So its absence is not a missing field to be
  // tolerated — it is positive evidence of another author.
  //
  // WITHOUT THIS, THE REPAIR SWEEP IS A WRECKING BALL. A legacy realm's `prod.admin` is written
  // unstamped by the Helm identity bootstrap and carries every key in the catalog (171 measured on
  // `kgf-studio`); the CAS filter is `{ entitlementRevision: { $not: { $gt: N } } }`, and `$not $gt`
  // MATCHES AN ABSENT FIELD — so the moment such a tenant appeared in the tenancy catalog the sweep
  // would silently replace a working 171-key role with the derived 81 and report `converged`. That
  // is the "hand-customised roles must not be silently clobbered" case, and it is answered by
  // provenance rather than by a diff: a role nobody stamped is nobody's to converge.
  //
  // NOT GATED ON "IS THIS A REPAIR?", AND THE CALLER IS WHERE THAT QUESTION BELONGS. This function
  // answers one thing — did this machinery write the role — and the answer is the same whoever asked.
  // What differs is what the ASKER should do with it: a repair completes (the decline is the fence),
  // a create must fail (the realm was minted two steps earlier in the same saga, so a role in it
  // belongs to a previous occupant of the slug). Tenancy makes that call, because tenancy is the only
  // side that knows which operation is running: `acceptForeignRoles` on
  // `TenancyIdentityProvisioner.bootstrapTenantRoles`.
  //
  // A PREVIOUS VERSION OF THIS COMMENT CLAIMED THE CREATE PATH COULD NEVER REACH HERE — "the realm is
  // minted two steps earlier, so there is nothing to find". That is false, and the reason is worth
  // keeping: `ensureRealm` converges KEYCLOAK, and these roles live in this service's own `iam_roles`
  // collection, which the Keycloak provisioner never touches. A slug reused after an incomplete purge,
  // or a legacy realm later enrolled as a catalog tenant, therefore arrives at a create with its old
  // rows intact — including the unstamped 171-key `prod.admin` measured on `kgf-studio`.
  if (existing.entitlementRevision === undefined) return 'foreign';
  const current = [...new Set(existing.permissionIds ?? [])].sort();
  const explicit = (existing.explicitPermissionIds ?? []).filter(permission => explicitPermissionId(permission) === permission && current.includes(permission));
  const expected = [...new Set([...spec.permissionIds, ...explicit])].sort();
  const same =
    existing.entitlementRevision === entitlementRevision &&
    existing.name === spec.name &&
    (existing.description ?? '') === spec.description &&
    current.length === expected.length &&
    current.every((permissionId, index) => permissionId === expected[index]);
  return same ? 'unchanged' : 'converged';
}

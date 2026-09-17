import { z } from 'zod';

/**
 * Request shapes for the platform tenant surface.
 *
 * Kept beside the controller rather than in `services/api-gateway/src/dto/`, where the rest of
 * this service's Zod schemas live, because this lane owns `src/api/platform/**` and nothing else
 * (delivery/04). Same style, same pipe, different folder — and the folder is the only difference.
 *
 * `.strict()` throughout, matching `dto/forensics.dto.ts`: an unrecognised key is a 400, never a
 * silently dropped field. That choice is load-bearing for `actorId` — see below.
 */

/**
 * The tenant aggregate id grammar. RESTATED, not imported.
 *
 * Authority: `services/tenancy/src/models/tenant.model.ts` `TENANT_ID_PATTERN`. That is a
 * different service and importing across the boundary is forbidden, so the grammar is copied and
 * the copy is named here so a reader knows which side is authoritative. If the two ever disagree
 * the tenancy one wins and this one is the bug.
 *
 * Lowercase UUID with a real version and variant nibble. Checked HERE, before the RPC, for the
 * same reason tenancy checks it before Mongo: a malformed id cannot name a tenant that exists, so
 * a round trip spent proving that is a round trip wasted, and an UPPERCASE spelling of a real id
 * would be a second name for one tenant that the approval assertion then gets bound to.
 */
export const PLATFORM_TENANT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const tenantAggregateId = z
  .string()
  .trim()
  .regex(PLATFORM_TENANT_ID_PATTERN, 'tenant id must be a lowercase UUID');

/** `GET /api/platform/tenants/:id` and `POST /api/platform/tenants/:id/approve`. */
export const PlatformTenantParamsSchema = z
  .object({ id: tenantAggregateId })
  .strict();

export type PlatformTenantParams = z.infer<typeof PlatformTenantParamsSchema>;

/**
 * `GET /api/platform/operations/:operationId`.
 *
 * Bounded and non-blank, but deliberately NOT pinned to a UUID. `services/tenancy` mints these
 * with `randomUUID()` today, and no shared contract declares an operation-id grammar — so a
 * regex here would be this service inventing a rule about somebody else's identifier rather than
 * restating a declared one. The length bound is the part that is actually ours: it stops an
 * unbounded caller-controlled string reaching a Mongo query.
 */
export const PlatformOperationParamsSchema = z
  .object({ operationId: z.string().trim().min(1).max(200) })
  .strict();

export type PlatformOperationParams = z.infer<
  typeof PlatformOperationParamsSchema
>;

/**
 * `POST /api/platform/tenants`.
 *
 * TWO FIELDS ARE ABSENT ON PURPOSE, and `.strict()` is what makes their absence enforceable.
 *
 * `actorId` — the operator is taken from the authenticated session, never from the body. A body
 * that names one is refused with a 400 rather than silently ignored: a caller that believed it
 * set the creating operator, and was quietly overridden, is the RCA class 2 shape this repo keeps
 * paying for. `PlatformTenantsService.createTenant` builds the payload field by field from the
 * verified principal, so even a body that reached it carrying `actorId` cannot place one on the
 * wire; the schema is the loud half and the service is the load-bearing half.
 *
 * `tenantId` — pinned to `PLATFORM_TENANT_ID` by the service. `services/tenancy`'s
 * `PlatformCommandGuard` refuses anything else, so accepting one here could only ever produce a
 * confusing 502.
 *
 * `slug` is length-bounded only. `services/tenancy` lowercases before it validates
 * (`normalizeCreateInput`), so a DNS-label regex here would refuse `KGF-Studio` — a slug the
 * owner accepts. The owner owns the grammar; this is the round-trip guard, nothing more.
 */
export const PlatformTenantCreateSchema = z
  .object({
    slug: z.string().trim().min(1).max(63),
    displayName: z.string().trim().min(1).max(200),
    planId: z.string().trim().min(1).max(200),
    /**
     * REQUIRED. The first administrator's address — the human the tenant is being created for.
     *
     * Bounded at 254, which is RFC 5321's practical address ceiling (a 256-octet forward path
     * minus the angle brackets), and shape-checked only loosely: `services/tenancy` lowercases and
     * validates before it stores, and `services/iam` validates again before it mails. The owner
     * owns the grammar; this is the round-trip guard, exactly as the `slug` note above says.
     *
     * NOT lowercased here. Normalisation belongs to the owner, and a gateway that folded the case
     * would be a second normaliser that can disagree with the first one.
     */
    adminEmail: z.string().trim().min(3).max(254),
    /**
     * OPTIONAL, both of them, and bounded only. How a human at Veyviz reaches this customer.
     *
     * Optional here because they are optional at the owner's door: every customer already on a cell
     * was created without either, and a create that omits them has to keep working unchanged.
     *
     * NO GRAMMAR CHECK, exactly as `adminEmail` above has none. `services/tenancy` owns the phone
     * grammar (`TENANT_CONTACT_PHONE_PATTERN`) and refuses before it claims the caller's
     * idempotency key, so a second spelling of that rule here could only ever disagree with the
     * first — and the one it would refuse is a real number an operator typed. The bounds ARE ours:
     * they stop an unbounded caller-controlled string reaching a Mongo write, and they match the
     * owner's own constants (32 / 500) so the round trip is not spent proving what we already know.
     */
    contactPhone: z.string().trim().min(1).max(32).optional(),
    businessAddress: z.string().trim().min(1).max(500).optional(),
    dataRegion: z.string().trim().min(1).max(63).optional(),
    isolationTier: z.string().trim().min(1).max(63).optional(),
    /**
     * REQUIRED, AND SUPPLIED BY THE CLIENT. Never defaulted and never minted here.
     *
     * A gateway-minted key would be fresh on every attempt, so the retry that idempotency exists
     * to make safe — the operator's browser resending after a timeout — would mint a second
     * tenant with a second operation. The guarantee would be present in the type and absent in
     * fact. Refusing an absent key instead pushes the one decision only the caller can make (is
     * this the same request as last time?) to the only party that knows.
     */
    idempotencyKey: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type PlatformTenantCreateInput = z.infer<
  typeof PlatformTenantCreateSchema
>;

/**
 * `POST /api/platform/tenants/:id/suspend` and `.../reactivate`.
 *
 * ONE SCHEMA FOR BOTH DIRECTIONS. They take literally the same two values, and two identical
 * declarations is two places for one shape to drift; the direction is in the ROUTE, which is where a
 * reader, the permission check and the audit row all look for it.
 *
 * `.strict()`, so a body carrying `actorId` is a 400 rather than a silently ignored field — the same
 * rule and the same reason as the create schema. Who ordered a customer's service stopped is taken
 * from the authenticated session and stated inside a signed assertion; a caller that believed it set
 * that name and was quietly overridden is the RCA class 2 shape this repo keeps paying for.
 *
 * `idempotencyKey` is REQUIRED and is the CALLER'S. A gateway-minted key would be fresh on every
 * attempt, so the operator's browser resending after a timeout would open a second suspension —
 * the guarantee would be present in the type and absent in fact.
 */
export const PlatformTenantLifecycleSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type PlatformTenantLifecycleInput = z.infer<
  typeof PlatformTenantLifecycleSchema
>;

/**
 * `POST /api/platform/tenants/:id/delete`.
 *
 * The lifecycle shape plus the confirmation, and it is its OWN schema rather than
 * `PlatformTenantLifecycleSchema.extend({...})`. Both are `.strict()`, so extending would work — but a
 * suspend body carrying `confirmSlug` must be a 400, and it is a 400 only while the suspend schema
 * has no such key. Writing them apart is what keeps the confirmation a field of the one route that
 * reads it, instead of a field the other two silently ignore.
 *
 * `confirmSlug` IS OPTIONAL HERE AND CONDITIONALLY REQUIRED BY THE OWNER, which is the one place this
 * file deliberately declines to enforce a rule it can see. Whether the token is required depends on
 * the tenant's CURRENT lifecycle state, and this schema has never read a tenant — the owner does, one
 * hop out, at the same moment it reads the slug the token has to match. A `.refine()` here could only
 * guess, and a guess would either demand a token for a customer who never provisioned or wave one
 * through for a customer whose cameras are recording.
 *
 * Bounded at 63 to match the slug grammar, for the same reason every other string here is bounded: it
 * reaches a comparison in another service, and the bound belongs in front of the round trip.
 */
export const PlatformTenantDeleteSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1).max(200),
    /** The tenant's own slug, echoed back. Required by the owner to delete a served customer. */
    confirmSlug: z.string().trim().min(1).max(63).optional(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type PlatformTenantDeleteInput = z.infer<
  typeof PlatformTenantDeleteSchema
>;

/**
 * `POST /api/platform/tenants/:id/purge`.
 *
 * THE ONLY BODY ON THIS SURFACE WHERE BOTH THE CONFIRMATION AND THE REASON ARE REQUIRED, and those
 * two departures from `PlatformTenantDeleteSchema` are the whole difference between requesting a
 * deletion and destroying the data.
 *
 * `confirmSlug` IS REQUIRED UNCONDITIONALLY, which is the one place this file does enforce a rule the
 * delete schema deliberately hands to the owner. Delete's token is conditional because a harmless
 * delete exists — a customer who never provisioned, whose deletion loses nothing. There is no
 * harmless purge: every purge destroys every owner service's data for that customer, and the machine
 * has no edge out of `PURGING` except `-> DELETED`. So no lifecycle state can make the token
 * unnecessary, nothing has to be read to know that, and a body without one is refused before an
 * operator assertion is ever minted for it. The owner requires it too; this is a second fence in
 * front of the same rule, never the rule itself.
 *
 * `reason` IS REQUIRED, matching `TenancyTenantPurgeRequest` and for the reason
 * `PlatformTenantAcceptVerificationSchema` gives about its own: an act this destructive is not its
 * own record. "The operator pressed the button" is not an answer to why a customer's data was
 * destroyed, and it is the only answer available if the field is optional.
 *
 * Its own schema rather than an extension of delete's, for the reason that one states about suspend:
 * a delete body carrying a REQUIRED confirmation must not become valid by inheritance. The bounds are
 * the ones every string here carries, because they all reach a comparison one service out.
 */
export const PlatformTenantPurgeSchema = z
  .object({
    idempotencyKey: z.string().trim().min(1).max(200),
    /** The tenant's own slug, echoed back. Required for every purge, from every state. */
    confirmSlug: z.string().trim().min(1).max(63),
    /** Required. Why this customer's data is being destroyed. */
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

export type PlatformTenantPurgeInput = z.infer<
  typeof PlatformTenantPurgeSchema
>;

/**
 * `POST /api/platform/tenants/:id/retry`.
 *
 * NO `idempotencyKey`, and this is the only write on this surface without one. A retry opens no
 * operation — it re-arms the one already on the tenant — so there is no second document a key could
 * deduplicate, and requiring one would be asking the caller for a promise nothing checks. The owner's
 * idempotency is a compare-and-set on the operation's failed state.
 *
 * ALL FIELDS OPTIONAL, so `{}` is a valid body — and `.strict()` still refuses an unrecognised key,
 * which is what stops a caller believing it named an operation, an actor or a key here.
 */
export const PlatformTenantRetrySchema = z
  .object({
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type PlatformTenantRetryInput = z.infer<
  typeof PlatformTenantRetrySchema
>;

/**
 * `POST /api/platform/tenants/:id/accept-verification`.
 *
 * `reason` IS REQUIRED, alone on this surface, and the asymmetry is the point rather than an
 * oversight. Every other write here treats a reason as optional because the act is its own record.
 * This one records a customer as good on a human's word instead of on a machine check, so the word is
 * the record — and `{}` must be a 400 rather than a silent acceptance nobody can account for later.
 *
 * NO `idempotencyKey`, exactly as retry has none: it opens no operation, it settles the one already
 * on the tenant, and its idempotency is the owner's compare-and-set on the parked state. `.strict()`
 * refuses one, which is deliberate — a key accepted here would be a promise nothing checks.
 */
export const PlatformTenantAcceptVerificationSchema = z
  .object({
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

export type PlatformTenantAcceptVerificationInput = z.infer<
  typeof PlatformTenantAcceptVerificationSchema
>;

/**
 * `POST /api/platform/tenants/:id/modules` — owner decision D15's compose.
 *
 * THE ARRAY IS A COMPLETE COMPOSITION, never a delta. A delta ("add lnpr", "remove watchlist")
 * cannot express the state the operator is looking at, so two deltas racing produce a set neither
 * operator chose; a complete array plus the revision it was read at can only produce the set one of
 * them chose, and the other is told.
 *
 * AN EMPTY ARRAY IS LEGAL. A customer composed down to base tools and tier attributes is a real
 * customer — D15's own examples include "Forensics+alerts and nothing else" — so refusing `[]` would
 * make "sell them nothing extra" unexpressible and force an operator to leave a module ticked.
 *
 * THE IDS ARE SHAPE-BOUNDED HERE AND JUDGED IN THE OWNER. This schema refuses anything that is not a
 * plausible capability key; only `services/tenancy` holds the capability-pack catalogue that says
 * which ones are SELLABLE, and that refusal comes back by name. Deciding sellability here would be
 * this service inventing a rule about somebody else's data.
 *
 * `expectedModuleRevision` IS REQUIRED AND NOT DEFAULTED — see the owner's handler for why a
 * defaulted expectation is a coin toss dressed as a concurrency check.
 */
export const PlatformTenantModulesSchema = z
  .object({
    moduleSet: z
      .array(
        z
          .string()
          .trim()
          .min(3)
          .max(128)
          // `entitlementKeySchema`'s grammar in `libs/contracts`, restated for the same reason the
          // tenant id grammar above is: the branded schema cannot be reached from a Zod DTO without
          // importing the brand, so the authority is named rather than assumed.
          .regex(
            /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/,
            'module must be a capability key',
          ),
      )
      .max(64),
    expectedModuleRevision: z.number().int().nonnegative(),
  })
  .strict();

export type PlatformTenantModulesInput = z.infer<
  typeof PlatformTenantModulesSchema
>;

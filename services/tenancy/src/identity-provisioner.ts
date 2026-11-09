/**
 * The seam between this service's saga engine and the identity work that is NOT ours to do.
 *
 * Pack 03 WI-2/WI-3 put the Keycloak ensure-logic and the IAM role bootstrap in the **IAM
 * service** — "it already owns the Keycloak admin client and credentials" (pack 03 line 94) — and
 * tenancy calls them over internal RPC. This file is the interface the engine codes against; the
 * adapter that speaks to IAM is `iam-identity-provisioner.ts`, and `tenancy.module.ts` provides it.
 *
 * WHAT IS ACTUALLY SERVED TODAY, corrected: the header here used to say "nothing in this repo
 * implements it yet", and that stopped being true. THREE of the four commands below are live in
 * IAM — `iam.keycloak.ensure-realm`, `ensure-clients` and `ensure-realm-roles`, registered at
 * `services/iam/src/iam.controller.ts` and present in the generated command catalog. The fourth,
 * `iam.tenant.bootstrap-roles`, exists nowhere: it is requested from L2 in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-2.md`, and until it lands
 * the `bootstrap-iam-roles` step fails with `tenancy_identity_command_unserved`.
 *
 * The engine still takes the provisioner `@Optional()`, and with none injected it FAILS the
 * identity steps with a decisive code. It does not skip them and it does not pass them: a saga that
 * reported a realm provisioned because nothing was wired up is RCA class 2, and the customer would
 * be invited into a tenant that does not exist.
 */

import { IAM_INTERNAL_COMMANDS } from '@veyviz/contracts';

/**
 * The command names the adapter `.send()`s, pinned here so the two lanes cannot drift on spelling.
 * They are IAM-owned, so they belong to IAM's slice of the generated catalog, not tenancy's —
 * nothing here registers a handler, and a `.send()` outside `services/api-gateway` is not recorded
 * as a consumer by the catalog generator either.
 */
export const IAM_PROVISIONER_COMMANDS = {
  ensureRealm: 'iam.keycloak.ensure-realm',
  ensureClients: 'iam.keycloak.ensure-clients',
  ensureRealmRoles: 'iam.keycloak.ensure-realm-roles',
  /**
   * Pack 04 WI-2/WI-3, contract `delivery/contract-requests/l2-5.md`.
   *
   * PLAIN LITERALS, NOT `IAM_INTERNAL_COMMANDS`, and the reason is measured rather than stylistic:
   * IAM registers both of these with a bare string literal in its own message-pattern decorators
   * on `services/iam/src/iam.controller.ts`, so a shared constant would pin nothing — only one
   * side would import it, which is exactly the state `bootstrapTenantRoles` below describes as
   * having gone unnoticed until a live call found no handler. Moving them into
   * `IAM_INTERNAL_COMMANDS` is worth doing on the day IAM's decorator reads from it, and not
   * before: `tools/architecture/generate-architecture-inventory.mjs` only resolves a `cmd` from a
   * literal or a dotted member of that exact idiom, so changing one side alone would silently drop
   * the command from the governed catalog.
   *
   * DO NOT QUOTE A DECORATOR VERBATIM IN A COMMENT IN THIS REPOSITORY. The inventory generator
   * matches the decorator's TEXT, comments included, so writing the decorator out here made the
   * catalog record `services/tenancy` as the OWNER of an IAM command — 296 handlers became 297 and
   * `contracts:check` went red on a file that registers no handler at all. Measured on this branch,
   * not read somewhere; it is the same generator weakness the catalog lane hit through a `.spec.ts`
   * comment, arriving by a second route.
   */
  inviteUser: 'iam.users.invite',
  getInvitation: 'iam.users.invitation.get',
  // Taken from the shared constant rather than re-spelled. A constant nobody imports pins nothing:
  // both sides held an independent literal, so a rename in one of them would have gone unnoticed
  // until a live call found no handler.
  bootstrapTenantRoles: IAM_INTERNAL_COMMANDS.tenantBootstrapRoles,
} as const;

/** What every call carries. The slug IS the realm name (pack 03 step 3: "realm = slug"). */
export type IdentityProvisionRequest = {
  tenantId: string;
  slug: string;
  displayName: string;
  planId: string;
  entitlementRevision: number;
  /**
   * The one-shot secret that authorizes IAM to read this tenant's entitlement back out of this
   * service, present only on `bootstrapTenantRoles` because that is the only call that needs it.
   *
   * It is a CAPABILITY, not a credential: it names one operation at one step, it is minted fresh on
   * every attempt, and it proves the read was caused by this saga rather than proving who is
   * asking. Nothing else may be derived from it and it must never be logged — see
   * `entitlements/entitlement-read-capability.ts`.
   */
  entitlementReadCapability?: string;
};

/**
 * Each method is a CONVERGE, not a create: pack 03 WI-1 requires per-step idempotency ("ensure
 * realm", "ensure roles"), because the engine re-runs a step whose worker died mid-flight.
 *
 * CONVERGE IS LOAD-BEARING, NOT A STYLE PREFERENCE. The engine holds a renewable lease over a
 * running step and abandons the operation the instant it cannot renew, but it cannot cancel a call
 * already in flight in Keycloak or IAM. So there is a window — between a heartbeat failing and the
 * in-flight call returning — in which THIS worker's `ensureRealm` and a successor's `ensureRealm`
 * are both live against the same realm. That is safe if and only if every method here is
 * idempotent and order-independent. A method that appended, allocated a fresh secret, or counted
 * would corrupt a tenant on a lease handover, and nothing in the engine could detect it.
 *
 * `tenant-operation.engine.spec.ts` states this dependency in a test NAME
 * ("the engine's safety depends on these IAM commands being converge-only ..."), so an
 * implementation that stops being a converge breaks a test whose title says why.
 *
 * `evidenceRefs` is what the step records as its exit evidence (pack 03 step 4: "clients verified
 * by read-back"). They are references — realm names, role names, revision ids — never payloads;
 * the engine re-checks them against its own allowlist before persisting, so a chatty
 * implementation cannot widen what lands in the cross-tenant store.
 */
/**
 * The administrator half of a create, and a SEPARATE INPUT rather than two more fields on
 * `IdentityProvisionRequest`. This is L1's call under `l2-5.md` request 1 and the reason is the
 * adapter's own rule.
 *
 * `iam-identity-provisioner.ts`'s header states, as a property of the whole file, that it "never
 * sends a password, a user, or a client secret. Every command below is a converge over
 * realm/client/role structure ... nothing on this path names a user." Four methods take
 * `IdentityProvisionRequest`; putting a human's email address on it would put a user on the
 * request type of all four, and a later contributor spreading it into a converge body — which is
 * exactly how these bodies are built — would leak a customer's administrator into a Keycloak realm
 * converge. Keeping it out of the shared type means that mistake cannot be made by accident, and
 * the one method that IS about a user says so in its signature.
 *
 * `operationId` is here because IAM records it as `createdByOperationId`, which is what ties a
 * mailed link back to the operation that caused it. It is an id this service minted, never a
 * payload.
 */
/**
 * The realm role the first administrator is invited with.
 *
 * It has to be one of the roles `ensureRealmRoles` actually created — `TENANT_REALM_ROLES` in
 * `iam-identity-provisioner.ts` is `['admin', 'viewer']` — or IAM refuses the invite with
 * `invitation_invalid_role`. Declared here rather than imported from there because the adapter
 * imports the engine and the engine imports THIS file: reaching the other way would close the
 * require cycle this file's split exists to avoid.
 *
 * WHAT IT DOES NOT BUY, and it belongs on the record rather than in a footnote: a Keycloak realm
 * role is not a product permission. `oidc.guard.ts` reads realm roles into `req.user.roles` and
 * reads permissions from a separate claim only, so an administrator invited with this role signs
 * in successfully and is then refused on every protected route until an `iam_principal_bindings`
 * row names them — which is blocked on `contract-requests/l2-2.md` (`ENTITLEMENT_SNAPSHOT_READER`).
 * See `l2-5.md` request 5.
 */
export const TENANT_ADMIN_ROLE = 'admin';

export type AdministratorInvitation = {
  /** Already lower-cased and validated by `normalizeCreateInput`. */
  email: string;
  /** `admin` for every create today. A parameter so it is visible, not so it varies. */
  role: string;
  operationId: string;
  /**
   * The operator whose create request caused this invitation, for IAM's audit row. Optional
   * because IAM treats it as optional, and a tenant imported by WI-2 may have no operator to name.
   */
  actorId?: string;
};

/**
 * What `iam.users.invitation.get` answers, reduced to what the activation step decides on.
 *
 * `degraded` is NOT evidence of anything and is the reason this is three fields rather than a
 * boolean: it means Keycloak could not be read and the STORED status is being echoed back
 * (`l2-5.md` request 2). Collapsing it into "status" would turn an outage into a verdict.
 */
export type InvitationState = {
  status: string;
  degraded: boolean;
  reason?: string;
};

export interface TenancyIdentityProvisioner {
  /** Fresh bound IAM permission; no session/JWT permission cache may authorize physical purge. */
  resolvePurgeOperatorPermission?(operatorRealm: string, principalId: string): Promise<boolean>;
  /**
   * `smtpConfigured` is IAM's answer to "could this realm mail anything at all" and is reported
   * only by `ensure-realm` (`keycloak-provisioner.service.ts`: false is the strong statement —
   * Keycloak definitely cannot send an action email from this realm).
   */
  ensureRealm(
    request: IdentityProvisionRequest,
  ): Promise<{ evidenceRefs?: string[]; smtpConfigured?: boolean }>;
  ensureClients(request: IdentityProvisionRequest): Promise<{ evidenceRefs?: string[] }>;
  ensureRealmRoles(request: IdentityProvisionRequest): Promise<{ evidenceRefs?: string[] }>;
  /**
   * `acceptForeignRoles` says whether IAM's `foreign` outcome — a role that exists and that IAM did
   * not author, so IAM declined to overwrite it — is a completed converge or a collision.
   *
   * TRUE ONLY ON A REPAIR. That decline is the fence keeping the grant sweep off a legacy or
   * hand-edited role, and a repair completing with zero writes is correct. On a create the realm was
   * minted two steps earlier in the same saga, so a role already in it belongs to a previous occupant
   * of the slug and the step must fail rather than hand a new customer a stranger's grant.
   *
   * Required rather than defaulted: a caller that forgets it would get the create disposition, which
   * is the safe direction, but the two callers are one function and the argument is what tells them
   * apart. Making it explicit is what stops a third caller inheriting a silent answer.
   */
  bootstrapTenantRoles(
    request: IdentityProvisionRequest,
    acceptForeignRoles: boolean,
  ): Promise<{ evidenceRefs?: string[] }>;
  /**
   * CONVERGE, like every method above it, and here that is not an aspiration — it is IAM's
   * documented behaviour. Calling `iam.users.invite` again while the invitation is `pending` is
   * the RESEND: it rebuilds the account, retires the previous link and mails one fresh link, so
   * at most one is redeemable at any moment (`l2-5.md` request 4). That is what makes it safe for
   * the lease-handover window the interface header above describes, in which this worker's call
   * and a successor's can be live against the same tenant at once.
   */
  inviteAdministrator(
    request: IdentityProvisionRequest,
    invitation: AdministratorInvitation,
  ): Promise<{ alreadyAccepted: boolean }>;
  /** Read-only. The activation step's evidence that an invitation exists for this tenant. */
  readInvitation(request: IdentityProvisionRequest, email: string): Promise<InvitationState>;
}

export const TENANCY_IDENTITY_PROVISIONER = Symbol('TENANCY_IDENTITY_PROVISIONER');

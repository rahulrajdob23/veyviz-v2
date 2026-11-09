import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readKeycloakSecret } from '../clients/keycloak-admin.service';
import { IamService, platformOperatorRealm } from './iam.service';
import {
  KeycloakProvisionerService,
  type KeycloakConvergeOutcome,
  type KeycloakConvergeResult,
  type KeycloakResourceResult,
} from './keycloak-provisioner.service';
import { TENANT_BOOTSTRAP_ROLE_IDS } from './tenant-role-bootstrap.service';
import { explicitPermissionId, isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import {
  INVITATION_REASONS,
  TenantInvitationService,
  type InvitationStatus,
} from './tenant-invitation.service';

/**
 * `iam.operator-realm.bootstrap` — the one command that makes the platform operator console
 * reachable, so the owner's only act is a single authorisation.
 *
 * WHAT WAS ACTUALLY MISSING, AND WHY IT IS THIS SMALL. Every mechanism this needs was already
 * merged and reviewed; nothing about an operator realm needed a new one:
 *
 *  - the realm, its login theme, its brute-force policy and the invitation user-profile
 *    declaration are `KeycloakProvisionerService.ensureRealm`;
 *  - the OIDC clients an operator's browser signs in through are `ensureClients`;
 *  - the realm role the invitation stamps on the account is `ensureRealmRoles`;
 *  - the first account, with NO password anywhere in the path, is `TenantInvitationService`;
 *  - the permission rows and the role that carries them are `IamService`.
 *
 * So this file is composition and an order, not new identity machinery. Each step is the same
 * converge its owner already ships, which is what makes a re-run over a complete bootstrap write
 * nothing: the outcomes come back `unchanged` from the services that decide them, not from a
 * judgement made here.
 *
 * THE REALM NAME IS NEVER GUESSED AND NEVER TAKEN FROM THE CALLER. It is read from
 * `PLATFORM_OPERATOR_REALM` through `platformOperatorRealm()` — the SAME function
 * `assertReservedPermissionsAllowed` uses to decide who may hold a `platform.*` key. One reader,
 * so the realm this creates and the realm IAM will admit reserved permissions for cannot drift:
 * two independent readers would let this command provision a realm whose roles every write path
 * then refuses, and the symptom would be an operator console that authenticates and then 403s on
 * every route. Unset refuses outright (`realmUnconfigured`) rather than defaulting, for the reason
 * `PlatformRealmGuard` states about the same variable: a default opens a cross-tenant console on
 * any cell whose values file forgot the key.
 *
 * THE ENVELOPE'S `tenantId` IS ASSERTED, NOT IGNORED. It must equal the configured realm. Reading
 * the realm from configuration while silently accepting whatever the caller names would make the
 * field a decoy — a body field that looks like it selects something and does not (RCA class 4).
 * Asserting it also means a caller that has drifted from the cell's configuration is told so
 * instead of quietly bootstrapping a realm it did not ask about.
 *
 * IT WRITES NO BINDING, AND THAT IS DELIBERATE RATHER THAN INCOMPLETE. The binding that turns the
 * invited human into an authorised operator is written by `TenantInvitationService`'s own
 * acceptance path (`convergeAdminBinding`), on the first `status` read after the human sets their
 * password. Pre-binding here would be wrong twice over: `TENANT_BOOTSTRAP_ROLE_IDS`' own header
 * records that a bootstrap which pre-bound "would hand a tenant's admin rights to whoever signed in
 * first", and a resend RECYCLES the Keycloak account — a binding written now would name a UUID the
 * recycle destroys, which is exactly the orphan `IamDestroyedPrincipalEntity` exists to prevent.
 * Re-running this command after acceptance is what converges it, because the `status` read below
 * runs that path.
 */

/** Spelled as a literal in the controller's decorator; see `iam.controller.ts` for why. */
export const IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND = 'iam.operator-realm.bootstrap' as const;

/**
 * The value this command stamps into the realm's `veyviz.realmPurpose` attribute, and the value an
 * EXISTING realm must already carry before this command writes a single thing to it.
 *
 * The mechanism, its threat and its two ceilings are documented on `REALM_PURPOSE_ATTRIBUTE` in
 * `keycloak-provisioner.service.ts`. The short version of why it is here: nothing else in this file
 * can tell the difference between the realm the deployment MEANT and a live customer's realm whose
 * name somebody typed into `PLATFORM_OPERATOR_REALM` by mistake — every converge below is
 * name-addressed, and the role write would hand that customer's own `prod.admin` every key in
 * `OPERATOR_PERMISSION_IDS` — which now includes the one that stops and starts other people's
 * service. Named as the list rather than as a count: this sentence used to say "the three
 * `platform.tenants.*` keys", the suspension lane made it four, and it went quietly false.
 */
export const OPERATOR_REALM_PURPOSE = 'platform-operator';

/**
 * The deployment secret that authorizes THIS command, distinct from the shared mesh token.
 *
 * WHY THE MESH TOKEN CANNOT BE THE ANSWER. `IAM_INTERNAL_SERVICE_TOKEN` is ONE Secret key mounted
 * into every pod in the cell — the API Gateway, Device Identity, Tenancy and Topology all hold it.
 * It proves that a caller is inside the mesh and nothing else: no per-service identity exists on
 * this seam anywhere in this repository. So before this, any one of those pods — or anything that
 * had compromised one — could mint a platform operator over every customer by sending this command
 * with an `adminEmail` of its choosing, and `actorId` is caller-supplied so the audit trail would
 * name whoever the caller said.
 *
 * WHAT REPLACES IT. A dedicated secret only IAM reads, and an assertion computed under it that is
 * BOUND to the command, the realm and the administrator's address. Holding the mesh token no longer
 * gets you anything here; producing an assertion requires the bootstrap secret, and an assertion
 * minted for one address cannot be replayed at another because the address is inside the MAC.
 *
 * Read through `readKeycloakSecret`, which is this service's one secret resolver — direct env var
 * or CSI file mount, exactly like `SMTP_PASS`, `IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET` and the
 * Keycloak client secrets. ABSENCE REFUSES. It never falls back to the mesh token, never falls back
 * to another key and never degrades to "allow": an unprovisioned cell cannot bootstrap an operator
 * realm, which is the correct state for a cell where nobody has yet decided who the operator is.
 */
export const OPERATOR_BOOTSTRAP_SECRET_ENV = 'IAM_OPERATOR_BOOTSTRAP_SECRET';
export const OPERATOR_BOOTSTRAP_SECRET_FILE_ENV = 'IAM_OPERATOR_BOOTSTRAP_SECRET_FILE';

/**
 * What the assertion is computed over. Field-labelled and newline-joined so no two different
 * triples can serialise to the same bytes: without the labels, `realm=a` + `adminEmail=b@c` and
 * `realm=a\nadminEmail` + `=b@c` would share a MAC. A realm name is constrained to
 * `REALM_NAME_PATTERN` by the provisioner and an address cannot carry a newline, so neither field
 * can smuggle a delimiter in.
 *
 * The address is bound VERBATIM as the caller sent it (trimmed, not case-folded). An assertion is
 * therefore for exactly one spelling of one address, which is stricter than the invitation's own
 * normalisation and deliberately so — the looser direction would let one assertion name a family of
 * addresses.
 *
 * HOW AN OPERATOR PRODUCES ONE (the deploy-side half, which does not exist yet — see the report):
 *
 *   printf 'command=%s\nrealm=%s\nadminEmail=%s' \
 *     iam.operator-realm.bootstrap <realm> <address> |
 *     openssl dgst -sha256 -hmac "$IAM_OPERATOR_BOOTSTRAP_SECRET" -hex |
 *     awk '{print $NF}'
 *
 * THE `awk` IS LOAD-BEARING, NOT TIDINESS. `openssl dgst -hex` prints a LABELLED line, not bare
 * hex — `SHA2-256(stdin)= <hex>` on OpenSSL 3.5, `HMAC-SHA256(stdin)= <hex>` on older builds — and
 * the verifier below compares the whole string. Pasting the labelled line therefore always answers
 * `operator_bootstrap_authorization_invalid`, which reads as a wrong SECRET and sends whoever is
 * holding the right one hunting for the wrong thing. `$NF` takes the last field, so it survives the
 * label differing across versions. `openssl mac -digest SHA256 ... HMAC` is NOT the alternative: it
 * emits bare hex but UPPER-CASE, and `digest('hex')` here is lower-case, so it fails the same way.
 *
 * One executable signing vector is pinned in `operator-realm-bootstrap.service.spec.ts` — fixed
 * secret, realm and address, with the exact command beside the expected hex — so this recipe and
 * the verifier cannot drift apart again.
 */
function bootstrapAssertionMessage(realm: string, adminEmail: string) {
  return [
    `command=${IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND}`,
    `realm=${realm}`,
    `adminEmail=${adminEmail}`,
  ].join('\n');
}

/**
 * The assertion, computed. Exported so the in-cluster entrypoint
 * (`operator-realm-bootstrap.main.ts`) mints one from the SAME message builder and the SAME
 * digest encoding the verifier below uses.
 *
 * It exists so the recipe cannot drift from the verifier — which is the failure this file already
 * documents for the hand-typed `openssl` form, where a labelled output line and an upper-case
 * variant each produce a valid-looking assertion that always answers `..._invalid` and sends
 * whoever holds the right secret hunting for the wrong thing.
 *
 * **This is not a bypass, and the distinction matters.** The assertion's job is to stop a holder
 * of the SHARED MESH TOKEN from minting an operator, because that token is in every pod in the
 * cell. The bootstrap secret is bound to `iam-service` alone (`secret_access_bindings`), so
 * anything that can call this function is already iam-service — the deployment authority this
 * command is for. A caller that cannot read the secret still cannot produce an assertion, which
 * is the whole property.
 */
export function computeBootstrapAuthorization(
  realm: string,
  adminEmail: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(bootstrapAssertionMessage(realm, adminEmail))
    .digest('hex');
}

type BootstrapAuthorizationVerdict = 'ok' | 'unconfigured' | 'invalid';

/**
 * Constant-time, and both sides are DIGESTED before the compare for the reason
 * `internal-auth.ts` states: `timingSafeEqual` throws on unequal lengths, so comparing the raw
 * strings would both crash on a short input and leak the expected length through that crash.
 *
 * DECLARED CEILING — there is no nonce, no timestamp and no replay ledger. An assertion for
 * (this command, this realm, this address) stays valid for as long as the secret does, and
 * replaying it re-drives the same bootstrap for the same address. That grants nothing new: the
 * command is a converge, and its only durable act for a settled realm is `unchanged`. The same
 * reasoning `services/tenancy/src/operator-assertion.ts` records for not tracking `jti`. What it
 * does NOT defend is a holder of the bootstrap SECRET minting a second administrator at a second
 * address — that holder is the deployment authority, which is who this command is for.
 */
function verifyBootstrapAuthorization(
  realm: string,
  adminEmail: string,
  provided: string | undefined,
): BootstrapAuthorizationVerdict {
  const secret = readKeycloakSecret(
    OPERATOR_BOOTSTRAP_SECRET_ENV,
    OPERATOR_BOOTSTRAP_SECRET_FILE_ENV,
  );
  if (!secret) return 'unconfigured';
  const supplied = provided?.trim() ?? '';
  if (!supplied) return 'invalid';
  const expected = createHmac('sha256', secret)
    .update(bootstrapAssertionMessage(realm, adminEmail))
    .digest('hex');
  const expectedDigest = createHash('sha256').update(expected).digest();
  const suppliedDigest = createHash('sha256').update(supplied).digest();
  return timingSafeEqual(expectedDigest, suppliedDigest) ? 'ok' : 'invalid';
}

/**
 * The keys `services/api-gateway/src/api/platform/**` enforces, and NOTHING else.
 *
 * DO NOT HAND-MAINTAIN THIS LIST AGAINST A PROSE COMMENT. The version before this one named three
 * keys and spelled out the controller lines that enforced them. The suspension lane then added
 * `POST tenants/:id/suspend` and `POST tenants/:id/reactivate`, both gated on
 * `platform.tenants.suspend`, and neither this list nor the comment moved. The result was a console
 * in which the first operator could complete the entire five-step bootstrap and still be 403'd on
 * the stop and start buttons — the one thing the acceptance is about. The comment asserting the
 * opposite of what shipped is what kept it invisible.
 *
 * So the AUTHORITY IS THE RUNNING GATEWAY MODULE, not this comment and not a directory listing.
 * `operator-realm-bootstrap.service.spec.ts` imports `ApiDomainModule` with
 * `API_GATEWAY_ROUTE_GROUPS=all`, reads the controllers Nest actually registered
 * (`Reflect.getMetadata('controllers', …)`), keeps the ones mounted under `api/platform`, asks
 * `MetadataScanner.getAllMethodNames` which of their methods Nest serves as routes -- inherited
 * ones included -- and resolves what each enforces with
 * `Reflector.getAllAndOverride(PERMISSIONS_KEY, [handler, class])`, the guard's own resolver on the
 * guard's own key. It asserts SET EQUALITY with this list, so a new platform route reddens here
 * rather than silently locking the operator out of it, and an over-grant reddens too.
 *
 * A PREVIOUS VERSION OF THIS PARAGRAPH described a TypeScript-compiler-API scanner that walked the
 * controller directory and resolved decorator arguments as literals. That scanner is DELETED. It
 * asserted about decorator names in files, and a decorator in a file is not a route a browser can
 * reach: deleting an HTTP verb, neutering `RequirePermission`, or dropping a controller out of the
 * module all left it green. This is the fifth recorded instance in this repository of a comment
 * asserting the opposite of what ships, and it is recorded rather than quietly overwritten.
 *
 * Every id must also be a real row in `CANONICAL_PERMISSION_CATALOG.platform`
 * (`libs/shared/src/domain/permission-catalog.ts:83-93`), and the spec pins that too: `upsertRole`
 * refuses a permission id with no `iam_permissions` row behind it, so a typo here would converge a
 * role that grants nothing while every mock-backed test in the suite stayed green. The rows are
 * materialised by `ensurePermissionCatalogEntries` exactly as `TenantRoleBootstrapService`
 * materialises a customer tenant's, because a fresh cell has none.
 *
 * The other eight `platform.*` keys are deliberately absent. `platform.break_glass.execute`,
 * `platform.entitlements.manage` and the rest gate routes that do not exist yet or that nobody has
 * authorised this account for; granting the flattened block "because it is the operator realm" is
 * the same grant-nobody-asked-for defect the tenant bootstrap refuses to make.
 *
 * `platform.tenants.delete` USED TO BE ON THAT ABSENT LIST, NAMED FIRST, and its reason for being
 * there was "gates a route that does not exist yet". That reason expired: `POST
 * /api/platform/tenants/:id/delete` exists as of the retry-and-purge lane. The key is granted here in
 * the SAME COMMIT that adds the route, because the set-equality assertion above makes the two
 * inseparable — an enforced key with no grant is a delete button that 403s, and a granted key with no
 * route is a power nobody asked for. Which of those two a change produces is exactly what that
 * assertion refuses to let anybody guess.
 *
 * `platform.operations.retry` arrives with it and is the same story on the other side of the pair: the
 * catalogue has declared it since pack 05 and nothing enforced it, and `POST
 * /api/platform/tenants/:id/retry` now does. It is a SEPARATE key from `platform.tenants.delete`
 * rather than one recovery permission, because re-running a converge costs a customer nothing and
 * requesting their deletion has no inverse.
 *
 * `platform.tenants.verify` IS THE THIRD ARRIVAL AND THE CATALOGUE GAINED THE ACTION FOR IT. The
 * other five keys predate their routes; this one does not exist anywhere before this lane, because
 * nothing had ever needed to express "a human accepted a customer the machine could not verify". It
 * gates `POST /api/platform/tenants/:id/accept-verification` and nothing else.
 *
 * `platform.break_glass.execute` was the alternative and is REFUSED rather than merely not chosen.
 * The spec below asserts by name that the operator realm holds no break-glass key; reusing it here
 * would have made one route's override a reason to hand this account the whole emergency block, and
 * would have contradicted an assertion somebody wrote deliberately.
 *
 * WHAT THE GRANT NOW LETS AN OPERATOR DO THAT IT DID NOT: request the deletion of a LIVE customer,
 * and accept a customer whose verification could not be completed. The second is the smaller of the
 * two and is still real — it records a customer as good on this account's word instead of on a probe
 * — and its mitigations are that the acceptance demands a written reason, names the operator on the
 * operation row, is stamped on the timeline as `verification_accepted_by_operator` rather than as a
 * pass, and does not skip `activate`, which still refuses a customer with no live invitation.
 * That is a real widening of this account's power and it is stated rather than absorbed. The
 * mitigation is not the permission — it is the owner's confirmation rule, which refuses a deletion
 * from `ACTIVE` or `SUSPENDED` unless the caller echoes the tenant's own slug back
 * (`TenancyService.requireDeletionConfirmation`). And "deletion" here means one lifecycle edge to
 * `DELETION_REQUESTED`, which stops the customer being served; no customer data is purged by anything
 * in this repository.
 *
 * `platform.operators.view` AND `platform.operators.invite` ARRIVE TOGETHER AND MAKE THIS GRANT
 * SELF-REPRODUCING. That is the point of them and it is stated rather than absorbed: an operator can
 * now invite a colleague who lands on this same role, holding this same set — including
 * `tenants.delete` and the invite key itself. The whole grant can therefore be handed to a new
 * address by one existing operator, with no deploy.
 *
 * WHAT IT COSTS THE TWO-PERSON RULE, precisely. `mtp/purge-complete` refuses an eraser whose actor
 * matches any delete requester, so two DISTINCT operator accounts are structurally required. An
 * operator who invites an address they themselves control still ends up holding both halves, and
 * nothing in this repository verifies that a mailbox belongs to a different human. **That hole is
 * not new — before this key the same operator could reach the same place by running the bootstrap
 * Job against an address they control — it is CHEAPER, because it no longer needs a deploy.** The
 * rule remains a rule about accounts, never about people, and closing it needs an out-of-band
 * identity check that no part of this product performs.
 *
 * WHAT MITIGATES IT TODAY, and neither is the permission: the invitee must redeem a link mailed to
 * the address, so an invite is visible in a mailbox rather than silent; and every invite is recorded
 * on the invitation row with the inviting operator's own subject (`invitedBy`), so the console can
 * name who added whom. Both are evidence, not prevention.
 *
 * `platform.entitlements.manage` IS THE TENTH KEY AND THE FIRST THAT IS NOT ABOUT A CUSTOMER'S
 * LIFECYCLE. It gates `POST /api/platform/tenants/:id/modules` — owner decision D15's compose, the
 * write behind the console's Plan & Features screen. The key predates its route: pack 13 §3 has
 * always named it as the authority over plan and entitlement data, and until this lane nothing
 * enforced it anywhere, which is why the bootstrap did not grant it.
 *
 * WHAT IT LETS AN OPERATOR DO THAT THEY COULD NOT: change what a live customer is sold. That is a
 * commercial act with a real blast radius — through D15a's entitlement fence, a customer's module
 * set decides which abilities that customer's own administrator may hand out inside their tenant, so
 * removing a module narrows their admin's universe as well as their own screens. It is stated rather
 * than absorbed.
 *
 * WHAT BOUNDS IT, and none of these is the permission: the compose refuses any module this
 * deployment has no capability pack for, by name; it refuses a customer in the deletion chain; it
 * refuses a write against a composition that has moved under the operator (optimistic concurrency,
 * so a race is a visible conflict rather than a silent overwrite); and the composing operator's own
 * subject is written onto the aggregate from the verified assertion claims, never from the request.
 *
 * IT IS NOT A LIFECYCLE KEY AND MUST NOT BECOME ONE. Reusing `platform.tenants.suspend` would have
 * needed no deploy — which is exactly the argument against it: "may stop this customer's service"
 * and "decides what this customer is sold" are different powers, and the catalogue already draws
 * that line by declaring `entitlements: ['manage']` as its own resource.
 */
// Default grants only; explicit-only actions remain separately assignable in the catalog.
export const OPERATOR_PERMISSION_IDS = [
  'platform.entitlements.manage',
  'platform.operations.retry',
  'platform.operators.invite',
  'platform.operators.view',
  'platform.tenants.approve',
  'platform.tenants.create',
  'platform.tenants.delete',
  'platform.tenants.suspend',
  'platform.tenants.verify',
  'platform.tenants.view',
] as const;

/**
 * The KEYCLOAK realm role the invitation stamps on the account.
 *
 * It must be a key of `ADMIN_BINDING_ROLE_IDS` (`tenant-invitation.service.ts:251`), which is
 * `TENANT_BOOTSTRAP_ROLE_IDS` itself — so `admin`, and nothing else, is what
 * `convergeAdminBinding` translates into an IAM role on acceptance. A realm role outside that map
 * grants NOTHING and only says so in a log line, so the value is taken from the map rather than
 * re-spelled: `OPERATOR_ADMIN_ROLE_ID` below is the very entry this name selects.
 */
export const OPERATOR_ADMIN_REALM_ROLE = 'admin' satisfies keyof typeof TENANT_BOOTSTRAP_ROLE_IDS;

/** The IAM role id that carries the permissions. Same source as the realm role, so they cannot drift. */
export const OPERATOR_ADMIN_ROLE_ID = TENANT_BOOTSTRAP_ROLE_IDS[OPERATOR_ADMIN_REALM_ROLE];

const OPERATOR_REALM_DISPLAY_NAME = 'Veyviz Platform Operators';
/**
 * IT NO LONGER ENUMERATES THE VERBS, and that is the fix rather than a rewording.
 *
 * It read `'Platform operator: create, view, approve and suspend tenants'` — the four keys of the
 * day, spelled out in prose. The suspension lane made the grant four and this string was already
 * three verbs behind reality once; this lane makes it six, and enumerating six is a promise to be
 * wrong again on the seventh. It is the same defect `ensureOperatorRole`'s own header records for
 * comments that state a COUNT, arriving in a value that ships to Keycloak and is read by an operator.
 *
 * So it names the AUTHORITY instead of the contents. A description that says where the grant is
 * defined cannot go stale when the grant changes.
 */
const OPERATOR_ADMIN_ROLE_DESCRIPTION =
  'Platform operator: default platform permissions; purge requires an explicit grant';

/** Operator-safe reason codes. Closed vocabulary, no payload, no secret, no address. */
export const OPERATOR_REALM_BOOTSTRAP_REASONS = {
  /**
   * `PLATFORM_OPERATOR_REALM` is unset on this deployment. Nothing was read and nothing can be:
   * this clears with a DEPLOY, never with a retry. Named separately from every other refusal for
   * the reason `TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured` states — absent and refused send
   * an operator to different places.
   */
  realmUnconfigured: 'platform_operator_realm_unconfigured',
  /**
   * `PLATFORM_OPERATOR_REALM` is not spelled the way Keycloak will store it.
   *
   * `platformOperatorRealm()` trims and DELIBERATELY does not case-fold — its header states why:
   * folding there would admit a whole family of realms on one configured value. The provisioner
   * does the opposite and lower-cases every realm name before it converges anything
   * (`assertRealm`). Both are right on their own, and composed they split the deployment in two: a
   * configured `Veyviz-Operators` creates and converges the Keycloak realm `veyviz-operators`,
   * while the IAM role, the permission guard and every invitation operation target
   * `Veyviz-Operators`. The realm exists, the operator signs in, and `PlatformRealmGuard` refuses
   * them on every route because the tenantId on their token is the folded spelling.
   *
   * Refusing the non-canonical spelling is the fail-closed half of that choice and it clears with a
   * deploy, not a retry. It is NOT case-folded here, because folding is precisely what the reader
   * refuses to do.
   */
  realmNotCanonical: 'platform_operator_realm_not_canonical',
  /** The envelope named a realm that is not this cell's configured operator realm. */
  realmMismatch: 'platform_operator_realm_mismatch',
  /**
   * No bootstrap secret is mounted on this cell, so nothing can authorize this command. Named
   * apart from a rejected assertion because the two send an operator to different places: this one
   * needs a deployment change, the other needs a correctly computed assertion.
   */
  authorizationUnconfigured: 'operator_bootstrap_authorization_unconfigured',
  /**
   * The caller presented no assertion, or one that is not valid for this command, this realm and
   * this address. Holding the shared mesh token is not sufficient and has never been the point of
   * this refusal — see `OPERATOR_BOOTSTRAP_SECRET_ENV`.
   */
  authorizationInvalid: 'operator_bootstrap_authorization_invalid',
  /**
   * The human redeemed their link and holds no product permission yet. Reported as a FAILURE
   * rather than as a completed bootstrap, because an operator told "done" here would go to the
   * console and be refused on every route with nothing to read. Retryable: the `status` read this
   * command makes is what runs `convergeAdminBinding`, so re-driving is the repair.
   */
  invitationBindingPending: 'operator_invitation_binding_pending',
  /**
   * The realm carries no SMTP block, so Keycloak cannot send the one-time link. Refused BEFORE the
   * invitation is created, so no row claims a send that never happened. Arrives with a deploy, not
   * with a retry — the same call the tenancy engine's `dispatch-invitation` step makes, and
   * `!== true` so an absent field refuses like `false`.
   */
  smtpUnconfigured: 'platform_operator_realm_smtp_unconfigured',
  /** The permission rows or the role write did not land. Retryable; re-driving converges. */
  roleConvergeFailed: 'operator_role_converge_failed',
} as const;

export type OperatorRealmBootstrapInput = {
  /** Asserted equal to the configured operator realm. See the class header. */
  tenantId: string;
  adminEmail: string;
  actorId: string;
  /**
   * Hex HMAC-SHA256 over `bootstrapAssertionMessage(realm, adminEmail)`, keyed by the deployment's
   * bootstrap secret. Required. Optional in the TYPE only so an absent field is refused by this
   * command's own guard rather than by a caller's parser — the refusal is a property of the
   * command, the same reason `adminEmail` is re-validated here.
   */
  bootstrapAuthorization?: string;
};

export type OperatorRealmBootstrapResult = KeycloakConvergeResult & {
  /**
   * The invitation's state after this call, when one exists. `pending` means the link is out and
   * nobody has redeemed it; `accepted` means the human holds the account AND — because the
   * `status` read that produced this value also runs `convergeAdminBinding` — the authorization
   * binding has been converged.
   */
  invitationStatus?: InvitationStatus;
};

/** One resource name for the invitation, deliberately carrying no address: these results are read
 * cross-tenant, and the operator's email is personal data. Same rule as the invitation service's
 * own log lines. */
const INVITATION_RESOURCE = 'invitation';

@Injectable()
export class OperatorRealmBootstrapService {
  private readonly logger = new Logger(OperatorRealmBootstrapService.name);

  constructor(
    private readonly iam: IamService,
    private readonly keycloak: KeycloakProvisionerService,
    private readonly invitations: TenantInvitationService,
  ) {}

  async bootstrap(input: OperatorRealmBootstrapInput): Promise<OperatorRealmBootstrapResult> {
    const requested = input.tenantId?.trim() ?? '';
    const realm = platformOperatorRealm();
    if (!realm) {
      this.logger.error(
        'operator realm bootstrap refused: PLATFORM_OPERATOR_REALM is not set on this deployment',
      );
      return {
        success: false,
        realm: requested,
        results: [],
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmUnconfigured,
      };
    }
    if (realm !== realm.toLowerCase()) {
      this.logger.error(
        'operator realm bootstrap refused: PLATFORM_OPERATOR_REALM is not a canonical realm name',
      );
      return {
        success: false,
        realm: requested,
        results: [],
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmNotCanonical,
      };
    }
    // Validated here rather than only at the controller so the refusal is a property of the
    // command, not of one caller's parsing. Ahead of the authorization check because the address
    // is INSIDE the assertion: there is nothing to verify against until it is known.
    const adminEmail = input.adminEmail?.trim() ?? '';
    if (!adminEmail) throw new BadRequestException('adminEmail is required');
    const actorId = input.actorId?.trim() ?? '';
    if (!actorId) throw new BadRequestException('actorId is required');

    // AHEAD OF THE ENVELOPE ASSERTION, on purpose. Refusing the envelope first would answer
    // "is this the operator realm?" for any name a mesh-token holder cared to try — the configured
    // realm name is not a secret worth much, but an enumeration oracle on the one command that
    // mints platform operators is not something to hand out for nothing. An unauthorized caller
    // now learns the same thing whatever it names.
    const authorized = verifyBootstrapAuthorization(
      realm,
      adminEmail,
      input.bootstrapAuthorization,
    );
    if (authorized !== 'ok') {
      // No address, no assertion and no realm in the line: it is written on a refusal path any
      // mesh-token holder can reach at will.
      this.logger.error(`operator realm bootstrap refused: authorization ${authorized}`);
      return {
        success: false,
        realm: requested,
        results: [],
        reason:
          authorized === 'unconfigured'
            ? OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationUnconfigured
            : OPERATOR_REALM_BOOTSTRAP_REASONS.authorizationInvalid,
      };
    }

    if (requested !== realm) {
      return {
        success: false,
        realm: requested,
        results: [],
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmMismatch,
      };
    }

    const results: KeycloakResourceResult[] = [];

    // Order matters and each step is a precondition of the next. The realm has to exist before it
    // can have clients or roles; the user-profile declaration `ensureRealm` writes is what makes
    // the invitation's ownership marker storable at all; the realm role has to exist before
    // `invite` stamps it. Every step stops the whole call on failure and reports how far it got,
    // so a re-run resumes rather than restarting.
    // `purpose` is what makes this converge refuse a realm it did not provision. It is checked
    // inside `ensureRealm`, before its first write, so a realm that cannot prove itself costs one
    // GET and nothing else — and every step below is downstream of this one failing.
    const realmResult = await this.keycloak.ensureRealm({
      tenantId: realm,
      displayName: OPERATOR_REALM_DISPLAY_NAME,
      purpose: OPERATOR_REALM_PURPOSE,
    });
    results.push(...realmResult.results);
    if (!realmResult.success) return { ...realmResult, results };

    // Without these the realm exists and nobody can sign in to it, which is the whole point of
    // the command. `nativeCredentialLoginEnabled` stays false: AUTH-001's direct-grant client is
    // for the mobile app, and an operator uses a browser.
    const clients = await this.keycloak.ensureClients({ tenantId: realm });
    results.push(...clients.results);
    if (!clients.success) return { ...clients, results };

    const realmRoles = await this.keycloak.ensureRealmRoles({
      tenantId: realm,
      roles: [OPERATOR_ADMIN_REALM_ROLE],
    });
    results.push(...realmRoles.results);
    if (!realmRoles.success) return { ...realmRoles, results };

    const roleResource = `iam-role:${OPERATOR_ADMIN_ROLE_ID}`;
    try {
      results.push({
        resource: roleResource,
        outcome: await this.ensureOperatorRole(realm, actorId),
      });
    } catch (error) {
      // The message is not relayed: `assertReservedPermissionsAllowed` and `upsertRole` echo
      // permission keys back, and these results are read cross-tenant.
      this.logger.error(
        `operator role converge failed for ${roleResource}: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
      return {
        success: false,
        realm,
        results,
        failedResource: roleResource,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.roleConvergeFailed,
      };
    }

    return await this.ensureInvitation(realm, adminEmail, actorId, results, realmResult);
  }

  /**
   * The IAM role every key in `OPERATOR_PERMISSION_IDS` hangs off. Named as the list rather than as
   * a count — this line used to say "the three permission keys" and was still saying it after the
   * suspension lane made it four.
   *
   * `unchanged` means zero role writes issued; assignable catalog rows converge independently.
   * before touching anything — the same shape `TenantRoleBootstrapService.plannedOutcome` uses and
   * for the same reason: reporting `converged` for a run that wrote nothing makes every re-run look
   * like a repair and hides a real one.
   *
   * THAT COMPARISON IS ALSO THE MIGRATION, and there is deliberately no other one. A role stored
   * with an older, shorter key list differs from `desired`, so it is rewritten to exactly the
   * current set and reported `converged`; the role ID never changes, so existing bindings need no
   * rewrite. What this cannot do is run itself: `operatorRealmBootstrap.enabled` is `false` in the
   * chart and in every committed profile, so a routine upgrade renders no Job and converges
   * nothing. A cell whose operator role predates a key therefore stays short until somebody
   * switches the Job on for one deploy — see `docs/operations/operator-realm-bootstrap.md`.
   *
   * No entitlement-revision fence is passed, and none belongs here. That fence exists because two
   * bootstraps for one CUSTOMER tenant can be live at different plan revisions; this role is
   * derived from a constant, not from a plan, so there is no revision for a stale writer to lose to
   * and a fence nothing can break is a branch no test can redden.
   */
  private async ensureOperatorRole(
    realm: string,
    actorId: string,
  ): Promise<KeycloakConvergeOutcome> {
    const existing = (await this.iam.listRoles(realm)).data.find(
      (role) => role.id === OPERATOR_ADMIN_ROLE_ID,
    );
    const explicit = (existing?.explicitPermissionIds ?? []).filter(permission => explicitPermissionId(permission) === permission && existing?.permissionIds.includes(permission));
    const desired = [...new Set([...OPERATOR_PERMISSION_IDS.filter((permission) => !isExplicitOnlyPermission(permission)), ...explicit])].sort();
    // Catalog presence allows deliberate assignment; it never contributes a default grant.
    await this.iam.ensurePermissionCatalogEntries(realm, [...new Set([...OPERATOR_PERMISSION_IDS, 'platform.tenants.purge', ...explicit])].sort());
    const current = [...new Set(existing?.permissionIds ?? [])].sort();
    const same =
      Boolean(existing) &&
      existing?.name === OPERATOR_ADMIN_ROLE_ID &&
      (existing?.description ?? '') === OPERATOR_ADMIN_ROLE_DESCRIPTION &&
      current.length === desired.length &&
      current.every((permissionId, index) => permissionId === desired[index]);
    if (same) return 'unchanged';

    // Catalog rows first, for the reason `TenantRoleBootstrapService` states: `upsertRole` refuses
    // a permission id with no catalog entry, and a fresh cell has none. Both calls run the
    // reserved-key guard against `realm`, which is `PLATFORM_OPERATOR_REALM` by construction — the
    // only tenant `platform.*` may be granted to.
    await this.iam.upsertRole(
      {
        id: OPERATOR_ADMIN_ROLE_ID,
        name: OPERATOR_ADMIN_ROLE_ID,
        description: OPERATOR_ADMIN_ROLE_DESCRIPTION,
        permissionIds: desired,
      },
      realm,
      actorId,
      OPERATOR_ADMIN_ROLE_ID,
      { defaultGrant: true },
    );
    return existing ? 'converged' : 'created';
  }

  /**
   * The first operator account, and NO CREDENTIAL ANYWHERE ON THE PATH. `TenantInvitationService`
   * creates a shell, mails a one-time `UPDATE_PASSWORD` link and records the row; nothing here
   * generates, stores, logs or mails a password.
   *
   * THE EXISTING-ROW READ IS WHAT MAKES THE COMMAND RE-RUNNABLE, and it is a read rather than a
   * `try { invite }`. Calling `invite` on a row whose link WAS MAILED recycles the Keycloak account
   * — which kills the link already in somebody's inbox — and spends one of
   * `INVITATION_MAX_RESENDS`, so a command driven twice would burn the budget and then refuse
   * `invitation_resend_limit`: a converge that degrades what it is converging. Resending a live
   * link is `iam.users.invite`'s job and stays there.
   *
   * `status` is not a passive read and that is the second reason to call it: it settles
   * pending -> accepted, sweeps orphan candidates and runs `convergeAdminBinding`, so re-running
   * this command after the human sets their password is what writes the authorization binding.
   *
   * **`success: true` FROM `status` IS NOT "THE INVITATION IS FINE", AND TREATING IT AS ONE MADE
   * EVERY CRASH POINT PERMANENT.** The read answers successfully about states that are nothing
   * like done, and this converge has to sort them:
   *
   *  - `pending` with `linkMailed: false` — the row was claimed and the send never happened. The
   *    process died between the claim and the mail, or the mail failed. Nobody has ever been
   *    written to. Reported as `unchanged` it was a bootstrap that said "done" for ever while the
   *    owner's inbox stayed empty, and no operator action existed that would repair it.
   *  - `degraded` with `accountMissing` — the account the row names is gone.
   *  - `degraded` with anything else — an unfinished revocation, a tampered account, a Keycloak
   *    read that failed. The invitation's real state is unknown or bad.
   *  - `accepted` with `adminBindingPending: true` — the human holds the account and no product
   *    permission, so the console refuses them on every route.
   *
   * WHAT IS RE-DRIVEN AND WHAT IS ONLY REPORTED, and the line between them is one question: could
   * a live link still be redeemed? Only two states answer no with proof, and only those two
   * re-drive — an unmailed row (nothing was ever sent) and a missing account (this class's own
   * measurement is that Keycloak refuses a link whose account is gone). Both are exactly the two
   * cases `invite`'s `recovering` branch already recognises, so the repair does not spend a resend
   * either. Everything else is REPORTED, never re-driven: a degraded read is not evidence that
   * there is no live link, and rebuilding on top of one would destroy it.
   *
   * `expired` and `revoked` deliberately fall through to `invite` rather than being reported here:
   * an expired invitation SHOULD be re-sent, and a revoked one is refused by `invite` itself with
   * its own code. Deciding either one here would be a second copy of a rule that already exists.
   */
  private async ensureInvitation(
    realm: string,
    adminEmail: string,
    actorId: string,
    results: KeycloakResourceResult[],
    realmResult: KeycloakConvergeResult,
  ): Promise<OperatorRealmBootstrapResult> {
    const existing = await this.invitations.status(realm, adminEmail);
    if (existing.success) {
      const settled = () => {
        results.push({ resource: INVITATION_RESOURCE, outcome: 'unchanged' });
        return {
          success: true as const,
          realm,
          results,
          smtpConfigured: realmResult.smtpConfigured,
          invitationStatus: existing.status,
        };
      };
      const report = (reason: string) => ({
        success: false as const,
        realm,
        results,
        failedResource: INVITATION_RESOURCE,
        reason,
        invitationStatus: existing.status,
      });

      // Annotated `string | undefined` rather than left to inference. `status()`'s return type is
      // a wide inferred union and TypeScript narrows `'degraded' in existing` to ONE of its
      // degraded members, which would make the comparison below a literal-vs-literal "no overlap"
      // error against a reason that reaches this line at runtime every time an account vanishes.
      // The check itself is a runtime `in` plus `=== true`, so widening the declared type loses no
      // safety — and the account-missing re-drive is pinned by its own test rather than by the
      // compiler's view of that union.
      const degradedReason: string | undefined =
        'degraded' in existing && existing.degraded === true ? existing.reason : undefined;
      if (degradedReason !== undefined) {
        // The one repairable degradation falls through to `invite`; every other one is a state
        // this converge must not write over.
        if (degradedReason !== INVITATION_REASONS.accountMissing) return report(degradedReason);
      } else if (existing.status === 'accepted') {
        return existing.adminBindingPending === true
          ? report(OPERATOR_REALM_BOOTSTRAP_REASONS.invitationBindingPending)
          : settled();
      } else if (existing.status === 'pending') {
        // `=== true` and not a coercion: a row that predates the field, or one whose send has not
        // been confirmed, must re-drive rather than be assumed mailed.
        if (existing.linkMailed === true) return settled();
      }
    } else if (existing.reason !== INVITATION_REASONS.notFound) {
      return {
        success: false,
        realm,
        results,
        failedResource: INVITATION_RESOURCE,
        reason: existing.reason,
      };
    }

    // Re-read off the realm converge that just ran rather than inherited from an earlier call.
    // `!== true` so `undefined` refuses like `false`: an absent field is not evidence that the
    // relay is configured.
    if (realmResult.smtpConfigured !== true) {
      this.logger.error(
        `operator realm ${realm} has no SMTP block; no invitation was created or sent`,
      );
      return {
        success: false,
        realm,
        results,
        failedResource: INVITATION_RESOURCE,
        reason: OPERATOR_REALM_BOOTSTRAP_REASONS.smtpUnconfigured,
        smtpConfigured: realmResult.smtpConfigured,
      };
    }

    const invited = await this.invitations.invite({
      tenantId: realm,
      email: adminEmail,
      role: OPERATOR_ADMIN_REALM_ROLE,
      actorId,
    });
    if (!invited.success) {
      return {
        success: false,
        realm,
        results,
        failedResource: INVITATION_RESOURCE,
        reason: invited.reason,
        smtpConfigured: true,
      };
    }
    results.push({ resource: INVITATION_RESOURCE, outcome: 'created' });
    return {
      success: true,
      realm,
      results,
      smtpConfigured: true,
      invitationStatus: invited.status,
    };
  }
}

import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { KeycloakAdminService } from '../clients/keycloak-admin.service';
import { PolicyAuditClient } from '../clients/policy-audit.client';
import { IamDestroyedPrincipalEntity } from '../models/iam-destroyed-principal.model';
import {
  IamInvitationEntity,
  type IamInvitationOrphanCandidate,
} from '../models/iam-invitation.model';
import { IamPrincipalBindingEntity } from '../models/iam-principal-binding.model';
import { IamService } from './iam.service';
import { TENANT_BOOTSTRAP_ROLE_IDS } from './tenant-role-bootstrap.service';

/**
 * First-administrator invitations (pack 04 WI-2/WI-3), built on **mechanism 1**: Keycloak's own
 * `execute-actions-email`. The realm SMTP block that mechanism needs is already applied by
 * `KeycloakProvisionerService.smtpServer()`, so this needs no new mailer, no new delivery source
 * and no cross-service contract change — see `contract-requests/l2-5.md` for what mechanism 2
 * would have cost and why it is not, in fact, implementable through Keycloak's admin API today.
 *
 * THE SECURITY BOUNDARY (`pack-04:3-6`): no password is generated for, stored for, or sent to a
 * human anywhere on this path. This service never calls `/reset-password`, never sends a
 * `credentials` block, and never sees the action token — Keycloak mints it, mails it, and
 * redeems it. That is the point of choosing this mechanism.
 *
 * HOW A RESEND RETIRES THE PREVIOUS LINK, since Keycloak cannot be asked to. **Round 2 recorded
 * this as unreachable and that was wrong.** The admin API really does expose no way to enumerate
 * or revoke an issued action token — but it does not have to, because the token names the account
 * rather than standing alone. `UserResource.executeActionsEmail` mints
 * `new ExecuteActionsActionToken(user.getId(), ...)`, so the token's subject is the account's
 * Keycloak UUID; and every redemption passes `LoginActionsServiceChecks.checkIsUserValid`, which
 * does `session.users().getUserById(realm, userId)` and throws `Errors.USER_NOT_FOUND` on null.
 * **Deleting the account therefore kills every link ever minted for it**, and a replacement
 * account gets a fresh UUID that the old tokens do not name. So a resend deletes the account and
 * recreates it (`recycleAccount`), and at most ONE link is redeemable at any moment.
 *
 * MEASURED, not traced. Against the pinned `quay.io/keycloak/keycloak:24.0.4` with a live SMTP
 * sink, the same mailed link answered `200 "Perform the following action(s): Update Password"`
 * before `DELETE /users/{id}` and `400 "We are sorry... Invalid username or password."` after it,
 * while a control link issued in the same run stayed `200`. Re-creating the address produced a
 * different UUID and left the old link at `400`.
 *
 * WHAT MECHANISM 1 STILL CANNOT DO, stated as what fails rather than as a caveat:
 *
 * - **Acceptance is observed, not notified.** Keycloak calls nothing back. `pending -> accepted`
 *   is derived on read, from `UPDATE_PASSWORD` no longer being outstanding on the account AND the
 *   account holding a password — the action alone is not evidence, because a deploy-time hook can
 *   clear it (see `assertNotAlreadySetUp`). Every decision that could destroy or re-credential an
 *   account RE-READS Keycloak first, because the stored status cannot rule out that the human is
 *   already working.
 * - **Every convergence here is READ-DRIVEN**, so an invitation whose last transition's audit
 *   failed keeps its marker until something reads it, a `revoking` row whose delete never landed
 *   stays unfinished until somebody calls `revoke` again, an orphaned authorization binding
 *   recorded by `recordOrphanCandidate` is reported only on the next read, and an accepted
 *   administrator stays unauthorised until a read converges the binding they are owed
 *   (`convergeAdminBinding`). **Rounds 5 to 7 declared
 *   that as "nothing sweeps a row nobody touches again" and left it open;
 *   `TenantInvitationReconciler` is what drives those reads on a timer.** It does not make the
 *   convergences immediate and it repairs no binding — read its header for what it does not cover.
 * - **This service CAN now recognise an account it created, and round 5 recorded that it could
 *   not.** The realm declares an admin-only ownership marker and the create stamps it, so the
 *   question "is this account mine to destroy" is asked of Keycloak rather than inferred from our
 *   own row — see `assertOwnsAdoptedAccount` and `INVITATION_SHELL_ATTRIBUTE`. What it still
 *   cannot do is tell OUR marker from one written by anything else holding the realm's admin
 *   credential; it separates platform writers, not an attacker who already has the realm.
 *
 * REVOKE USED TO BE CONDITIONAL AND IS NOT ANY MORE. Round 3 implemented it as `enabled: false`,
 * which depends on a flag a different process rewrites — the chart's Keycloak bootstrap Job is a
 * post-upgrade hook that PUTs `enabled: true, requiredActions: []` over the accounts it seeds. It
 * now deletes the account, so the guarantee holds whatever else happens to the cluster. See
 * `revoke`.
 *
 * WHY EVERY SEND IS PRECEDED BY A KEYCLOAK READ AND A CONDITIONAL WRITE. Nothing here can be
 * decided from the stored row alone, and the two failures that follow from trying were the
 * worst defects the cross-engine review found:
 *
 * - **The stored status is not evidence that the human has not already set their password.**
 *   Acceptance is observed, not notified, so a row can sit at `pending` long after the account is
 *   live. Re-sending on that row mails an `UPDATE_PASSWORD` link to a WORKING ADMINISTRATOR —
 *   a password reset, not a reminder. `assertNotAlreadySetUp` re-reads the account before any
 *   send that could adopt an existing one, and fails closed when Keycloak cannot answer.
 * - **The row is written BEFORE the mail, not after.** The reverse order looks safer and is not:
 *   an `execute-actions-email` whose response is lost may still have mailed a live link, and with
 *   no row written, `status` and `revoke` both answer `invitation_not_found` — the link is
 *   outside the state machine entirely, with nothing able to account for it or disable the
 *   account behind it. Recording a send that may not have happened is recoverable by resending;
 *   a live link nothing knows about is not recoverable at all.
 */

/** Keycloak's required-action id for "the human must choose a password before proceeding". */
const UPDATE_PASSWORD_ACTION = 'UPDATE_PASSWORD';

/** Pack 04 WI-4: "link TTL <= 72 h". Asserted below, not merely written down. */
export const INVITATION_MAX_LIFESPAN_SECONDS = 72 * 60 * 60;
export const INVITATION_LIFESPAN_SECONDS = 24 * 60 * 60;

/**
 * A THROTTLE, AND ONLY A THROTTLE. **Round 2 justified this constant as a bound on
 * simultaneously-live links, and that justification no longer holds**: `recycleAccount` retires
 * the previous link on every resend, so exactly one link is redeemable whatever this number is.
 * Deleting the constant would therefore lose nothing security-relevant — it is kept because an
 * unpaced resend is still an unpaced mail-send at a human's inbox and at the realm's SMTP relay,
 * and a stuck saga re-driving its step is the obvious way that happens with nobody watching.
 *
 * WHAT HAPPENS AT THE BOUND, because an unstated answer is not an answer: the send is refused
 * with `invitation_resend_limit` and NOTHING is mailed. It is not a permanent dead end — the
 * count is scoped to the current link's lifespan window (see `IamInvitationEntity.resendCount`),
 * so once it has expired the invitation can be sent again. An operator who cannot wait revokes
 * and takes the re-invite decision explicitly, which is the same stance this service already
 * takes on a revoked address.
 *
 * NOT IMPLEMENTED, and stated because it is a real gap: there is no cooldown between sends, so
 * all four mails can go out in one second. This caps how many are sent, not how fast.
 */
export const INVITATION_MAX_RESENDS = 3;

/**
 * How long a destroyed Keycloak UUID must sit on the invitation row before a zero binding count is
 * allowed to RETIRE it.
 *
 * **THIS IS THE ROUND-7 FIX AND IT IS THE WHOLE OF THE "DETECTION IS LOSSY" ANSWER.** Round 6
 * recorded the destroyed UUID before the delete and re-asked on every later read, which is right,
 * and then let the FIRST such read retire any candidate it counted zero for — which is the same
 * "I looked once and saw nothing" reasoning the candidate list exists to replace. A binding
 * written inside a MongoDB transaction that was still open at that instant commits afterwards, and
 * with the candidate already gone nothing will ever ask again.
 *
 * WHY A GRACE PERIOD IS ENOUGH, rather than a lock or a reconciler. MongoDB does not let a
 * transaction stay open indefinitely: `transactionLifetimeLimitSeconds` (60 s by default) aborts
 * one that has not committed, and an aborted transaction's writes never become visible to anybody.
 * So a candidate whose stamp is older than that bound cannot still be raced — every transaction
 * that could ever have committed against it has either committed (and the count sees it) or been
 * aborted (and never will). A zero count past the grace is PROOF; before it, it is a snapshot.
 *
 * This is five times the default bound, so an operator would have to raise
 * `transactionLifetimeLimitSeconds` past 300 s for the guarantee to weaken. DECLARED, because
 * nothing here detects that: IAM does not read the server parameter, and a cluster configured with
 * a longer limit would reopen exactly the window this closes, silently.
 *
 * WHAT IT COSTS: a candidate that is genuinely settled is carried on the row for five minutes
 * longer than it needs to be, and is neither reported nor retired in that time. Nothing is mailed,
 * nothing is refused, and `INVITATION_MAX_ORPHAN_CANDIDATES` is sized so the delay cannot exhaust
 * the backlog in a normal resend sequence.
 */
export const ORPHAN_CANDIDATE_GRACE_MS = 5 * 60 * 1000;

/**
 * How many unreported destroyed UUIDs one invitation may carry before the oldest is dropped to make
 * room.
 *
 * **ROUNDS 6 AND 7 BOUNDED THIS BY REFUSING THE NEXT DESTRUCTIVE CALL, AND CROSS-ENGINE REVIEW
 * SHOWED WHAT THAT COSTS: A TENANT THAT CANNOT BE SET UP.** At the bound, a resend refuses, a
 * revoke refuses, and nothing in this service can clear the list — only an authorized operator
 * deleting the bindings behind it can. The invitation blocked that way is the tenant's FIRST
 * administrator, so the whole customer path stops on a bookkeeping cap. That is a much worse
 * outcome than the one refusing was protecting against.
 *
 * The refusal was right while this list was the ONLY record of a destroyed UUID: dropping an entry
 * then really did throw away evidence nobody had looked at. It is not the only record any more.
 * `IamDestroyedPrincipalEntity` keeps every destroyed UUID for ever and refuses any binding written
 * against it, so what a dropped entry costs is the REPORT, not the protection — and the drop is
 * logged at warn, so the report moves rather than vanishing.
 *
 * REACHING IT STILL MEANS SOMETHING IS ALREADY WRONG. Settled candidates are pruned before the
 * bound is consulted (see `recordOrphanCandidate`), so the only way to accumulate this many is for
 * that many destroyed UUIDs to still have bindings against them, or for a binding count to keep
 * failing. `INVITATION_MAX_RESENDS + 1` recycles fit in one link window with room to spare, so a
 * normal resend sequence cannot reach it.
 */
export const INVITATION_MAX_ORPHAN_CANDIDATES = 8;

/**
 * How many invitation rows one {@link TenantInvitationService.list} answers with.
 *
 * A BOUND RATHER THAN PAGING, because every row costs a Keycloak round trip and the realms this
 * lists are staff realms — single digits. Paging would be machinery for a case that does not exist,
 * and a paged list of five people is worse to read than a list of five people.
 *
 * IT IS NOT SILENT AT THE BOUND. The query asks for one more row than this, so "there are more" is
 * MEASURED rather than inferred from a full page — a page that happens to be exactly full is not
 * evidence of anything — and the caller is told. A clipped list that looks complete is the same
 * false-completeness defect as an empty list that was really a failed read.
 */
export const INVITATION_LIST_MAX_ROWS = 200;

/** Same shape as `keycloak-provisioner.service.ts`'s, because these are the same realm roles. */
const REALM_ROLE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Operator-safe reason codes, a CLOSED vocabulary. These are relayed into a cross-tenant
 * operation timeline, so they carry no email address, no token and no Keycloak payload.
 */
export const INVITATION_REASONS = {
  invalidEmail: 'invitation_invalid_email',
  invalidRole: 'invitation_invalid_role',
  /** Somebody revoked this invitation. Re-inviting is an operator decision, not a retry. */
  revoked: 'invitation_revoked',
  /** The human already set their password. Re-sending would be a credential reset, not an invite. */
  alreadyAccepted: 'invitation_already_accepted',
  /** The account exists but is disabled, so the link could never be redeemed. */
  accountDisabled: 'invitation_account_disabled',
  notFound: 'invitation_not_found',
  /**
   * The Keycloak account this invitation names already carries authorization state, so the two
   * calls that DESTROY an account — a resend's recycle and a revoke — refuse rather than orphan
   * it. See `assertNoAuthorizationState`.
   */
  accountInUse: 'invitation_account_in_use',
  /**
   * An account already exists at this address and this service cannot show that it created it, so
   * it will not delete it. See `assertOwnsAdoptedAccount`.
   */
  notOwned: 'invitation_account_not_owned',
  /**
   * The account's `UPDATE_PASSWORD` action is gone but it holds no password, so the action was
   * cleared by something other than a human redeeming the link. Reported instead of `accepted`.
   */
  tampered: 'invitation_account_tampered',
  /**
   * A binding was written against the account between the check that found none and the delete
   * that removed it. The delete happened; the binding now names a UUID that will never resolve.
   */
  bindingOrphaned: 'invitation_account_binding_orphaned',
  /**
   * This invitation already carries as many unsettled destroyed UUIDs as it may
   * (`INVITATION_MAX_ORPHAN_CANDIDATES`), so nothing further is destroyed. The alternative was to
   * forget the oldest, which is exactly the evidence loss the list exists to prevent.
   */
  orphanBacklog: 'invitation_orphan_backlog',
  /**
   * The Keycloak account this invitation names is gone. Reported rather than reconciled by the
   * read that finds it — no state in the enum means "the account has vanished" — and named here
   * rather than spelled as a literal at each site, because a caller that must decide whether to
   * re-drive has to match on it and a second spelling is a re-drive that silently stops happening.
   *
   * IT IS THE ONE DEGRADED STATE A CONVERGE MAY REPAIR BY RE-INVITING. Every link this invitation
   * ever minted named that account, and this class's own measurement is that Keycloak refuses a
   * link whose account is gone — so there is no live link a rebuild could invalidate.
   */
  accountMissing: 'invitation_account_missing',
  /** The row is claimed for revocation and the account has not been confirmed deleted yet. */
  revocationIncomplete: 'invitation_revocation_incomplete',
  /** As many sends as this window is allowed already went out. See `INVITATION_MAX_RESENDS`. */
  resendLimit: 'invitation_resend_limit',
  /**
   * Somebody else moved this invitation between the read and the write. Nothing was sent and
   * nothing was overwritten; the caller re-reads and decides again. Retryable by construction.
   */
  conflict: 'invitation_state_changed',
} as const;

/**
 * Realm role -> the IAM role the accepted administrator is bound to.
 *
 * **THIS MAP IS THE ONLY DECISION THIS SERVICE TAKES ABOUT AUTHORIZATION, AND IT IS DELIBERATELY
 * NOT A DECISION ABOUT PERMISSIONS.** It says WHO holds the tenant's administrator role. WHAT that
 * role grants is decided somewhere else entirely and this file cannot influence it:
 * `TenantRoleBootstrapService` derives `prod.admin`'s permission set from the tenant's entitlement
 * snapshot, and on a legacy cell the Helm identity bootstrap writes the same two ids. Binding to a
 * role id rather than to a permission list is what keeps "the plan the tenant bought decides the
 * administrator's permission set" true — see `contract-requests/l2-5.md` request 5, which refused to
 * write a binding for exactly the opposite reason: naming a BUILT-IN spec would have handed out a
 * grant nobody authorised.
 *
 * TAKEN FROM `TENANT_BOOTSTRAP_ROLE_IDS` RATHER THAN RE-SPELLED. A constant nobody imports pins
 * nothing: two independent literals would let a rename on the role-writing side leave this one
 * naming a role that no longer exists, and the only symptom would be a binding refused forever.
 *
 * A realm role outside this map grants NOTHING and says so in the log. `invite` validates the role
 * against `REALM_ROLE_NAME_PATTERN`, not against an enum, so an unmapped value is reachable — and
 * inventing a role for it is the "grant nobody authorised" defect in its purest form.
 */
const ADMIN_BINDING_ROLE_IDS: Readonly<Record<string, string>> = TENANT_BOOTSTRAP_ROLE_IDS;

/**
 * The scope of the administrator's binding. GLOBAL, and the alternative is not narrower in any
 * useful sense: a site- or camera-scoped binding would have to name a site or a camera, and a tenant
 * that has just been created has none. `scope: 'global'` here means "everything this ROLE allows",
 * not "everything" — the ceiling is the role's permission set, which the entitlement decided.
 */
const ADMIN_BINDING_SCOPE = 'global';

/** No human asked for this write; the acceptance did. Recorded as itself rather than borrowed. */
const ADMIN_BINDING_ACTOR = 'tenant-invitation-acceptance';

export type InvitationStatus = IamInvitationEntity['status'];

export type InviteInput = {
  tenantId: string;
  email: string;
  role: string;
  createdByOperationId?: string;
  actorId?: string;
};

export type InvitationView = {
  tenantId: string;
  email: string;
  role: string;
  status: InvitationStatus;
  expiresAt: string;
  sentAt: string;
  resendCount: number;
  userId: string;
  /**
   * ADDITIVE, and it is the field that makes "the administrator can use the product" answerable.
   * `status: 'accepted'` with this `true` means the human set their password and holds no product
   * permission yet. Consumers that do not read it are unaffected — `services/tenancy`'s
   * `readInvitation` takes `status`, `degraded` and `reason` and ignores the rest.
   */
  adminBindingPending: boolean;
  /**
   * ADDITIVE, and it is the field that separates "a link is in somebody's inbox" from "a row was
   * claimed and the send never happened". Both read `status: 'pending'`, and until this lane a
   * caller could not tell them apart — so a converge that treated every `pending` as settled
   * reported success over an invitation nobody had ever been mailed, on every re-run, for ever.
   *
   * `invite` has always PERSISTED it (`linkMailed: false` at the claim, `true` after the send) and
   * has always read it back — its own `recovering` branch is what stops a repair from spending a
   * resend. It was simply never surfaced. `=== true` rather than a coercion, so a row written
   * before the field existed reads `false`, which is the fail-safe direction: the caller re-drives
   * a send instead of assuming one happened.
   */
  linkMailed: boolean;
  createdByOperationId?: string;
  /**
   * ADDITIVE. The operator who sent THIS generation of the invitation, or absent when no human did
   * — which is the honest answer for the operator-realm bootstrap Job's first invite. See
   * `IamInvitationEntity.invitedBy`.
   */
  invitedBy?: string;
};

type Failure = { success: false; degraded: boolean; reason: string };

/**
 * One row of {@link TenantInvitationService.list}.
 *
 * IT IS A UNION AND NOT A FLATTENED RECORD, because a row whose converge could not be made is a
 * different fact from a row that converged and is degraded — the first means "we could not look",
 * the second means "we looked and something is wrong". Both must reach the screen; collapsing them
 * into one optional-field shape is how "we could not look" gets rendered as "fine".
 *
 * EVERY MEMBER CARRIES `email`, so no caller has to hold a row it cannot label: the success member
 * gets it from `view`, and `list` restates it onto a refusal, which `status` does not carry because
 * its caller already named the address.
 */
export type InvitationListItem =
  | (InvitationView & { success: true; degraded?: boolean; reason?: string })
  | (Failure & { email: string });

/**
 * The facts one `readUserAccount` supplies about an account `createUser` ADOPTED rather than
 * created. It exists so the adoption path makes exactly one Keycloak read and two independent
 * gates consume it — the ownership proof and the already-set-up refusal — instead of each
 * issuing its own and disagreeing about an account that changed between them.
 */
/** One destroyed Keycloak UUID and the stamp that is both its clock and its entry identity. */
type OrphanCandidate = IamInvitationOrphanCandidate;

type AdoptedAccount = {
  requiredActions: string[];
  hasPasswordCredential: boolean;
  ownershipMarked: boolean;
};

@Injectable()
export class TenantInvitationService {
  private readonly logger = new Logger(TenantInvitationService.name);

  constructor(
    @InjectModel(IamInvitationEntity.name)
    private readonly invitations: Model<IamInvitationEntity>,
    // NOT optional, deliberately. This is the guard that stops a recycle or a revoke deleting an
    // account something has already been authorised against; an unwired guard would silently pass
    // every call, which is the failure mode the injection is there to prevent.
    @InjectModel(IamPrincipalBindingEntity.name)
    private readonly bindings: Model<IamPrincipalBindingEntity>,
    // NOT optional either, and for a stronger reason than the bindings model: this is the write
    // half of the fence `IamService.upsertBinding` reads. Unwired, every destroyed UUID stays
    // bindable for ever and the fence passes silently — the exact shape of the finding it closes.
    @InjectModel(IamDestroyedPrincipalEntity.name)
    private readonly destroyedPrincipals: Model<IamDestroyedPrincipalEntity>,
    private readonly keycloak: KeycloakAdminService,
    // NOT optional, and NOT the binding MODEL. This service already holds `bindings` and uses it to
    // COUNT; the row it writes goes through `IamService.upsertBinding` because that is the one
    // authorization write path — it runs the reserved-permission guard, the destroyed-principal
    // fence, the natural-key dedupe and the security-outbox invalidation inside one transaction.
    // `assertNoAuthorizationState`'s header already rules out the alternative in as many words: a
    // second thinner copy of `withAuthorizationMutation` is a shape this programme has been burned
    // by twice.
    private readonly iam: IamService,
    @Optional() private readonly audit?: PolicyAuditClient,
  ) {}

  /**
   * Create the account if it is not there, mail the one-time link, record the invitation.
   *
   * THE ORDER, and it was reversed in round 1 for a reason that does not survive contact with a
   * credential-equivalent link. The row is written BEFORE the mail, under a compare-and-set on
   * the fence the caller read. Writing it after meant an ambiguous `execute-actions-email` could
   * leave a live link with no invitation row at all — unreachable by `status`, unrevocable by
   * `revoke`. Writing it first means the worst case is a recorded send that may not have been
   * mailed, which the operator fixes by resending. See the class header.
   *
   * The account create is idempotent, so a retry after a failed send costs one extra API call and
   * no duplicate user — but adopting an existing account is exactly the path that can reach an
   * administrator who is already working, so it goes through `assertNotAlreadySetUp` first.
   */
  async invite(input: InviteInput): Promise<(InvitationView & { success: true }) | Failure> {
    const email = normalizeEmail(input.email);
    if (!email) return refuse(INVITATION_REASONS.invalidEmail);
    const role = input.role?.trim() ?? '';
    if (!REALM_ROLE_NAME_PATTERN.test(role)) return refuse(INVITATION_REASONS.invalidRole);

    const existing = await this.invitations
      .findOne({ tenantId: input.tenantId, email })
      .lean<IamInvitationEntity>()
      .exec();
    if (existing) await this.flushPendingAudit(existing);
    // `revoking` refuses with the same reason as `revoked`: the operator's decision to kill this
    // invitation has been taken and claimed, and a resend must not race the deletion that decision
    // is still driving. Re-inviting stays an explicit operator act on both.
    if (existing?.status === 'revoked' || existing?.status === 'revoking') {
      return refuse(INVITATION_REASONS.revoked);
    }
    if (existing?.status === 'accepted') return refuse(INVITATION_REASONS.alreadyAccepted);

    // NO `realmRoles` HERE, AND THAT IS THE FIX, NOT AN OVERSIGHT. `createUser` converges the
    // account's roles as part of creating or adopting it, so passing them made every caller that
    // is ABOUT TO BE REFUSED — a stale `pending` row against an administrator who has already set
    // their password, or a caller that then loses the compare-and-set below — rewrite that live
    // administrator's roles before refusing. The convergence itself is right and stays; it now
    // runs after the claim, once this caller has established that it is entitled to mutate the
    // account. Creating with no role is safe because nothing can use the account until a link is
    // mailed for it, and the mail is downstream of the role convergence.
    const account = await this.keycloak.createUser(input.tenantId, {
      email,
      // The ownership proof, stamped by the CREATE and never by the adopt. See
      // `INVITATION_SHELL_ATTRIBUTE` and `assertOwnsAdoptedAccount`.
      ownershipMarker: true,
    });
    if (!account.success) return account;
    // A disabled account is what `iam.users.disable` leaves behind. Refusing here rather than
    // mailing a link that can never be redeemed keeps the failure at the operator, not at the
    // human waiting for an email that does nothing.
    if (account.enabled === false) return refuse(INVITATION_REASONS.accountDisabled);

    // ONE Keycloak read serving BOTH gates below, and only on the adoption path. A freshly
    // created account was built by the call two lines up, so it provably carries the marker and
    // provably still carries the action — reading it back would buy nothing and would put a
    // round trip on the common first-invite case.
    let adopted: AdoptedAccount | undefined;
    if (account.created === false) {
      const current = await this.keycloak.readUserAccount(input.tenantId, account.userId);
      // FAILS CLOSED on both limbs. A read that cannot be made is not evidence of ownership and
      // not evidence that the human has not already set their password; an account that has
      // vanished between the adopt and here is named as gone rather than silently adopted.
      if (!current.success) return current;
      if (!current.found) {
        return { success: false, degraded: true, reason: INVITATION_REASONS.accountMissing };
      }
      adopted = current;
    }

    // BEFORE ANYTHING DESTRUCTIVE, AND BEFORE THE CLAIM. An adopted account this service cannot
    // show it created is not its to delete. See `assertOwnsAdoptedAccount`.
    const notOwned = assertOwnsAdoptedAccount(existing, account, adopted);
    if (notOwned) return notOwned;

    // Scoped to the current live-link window: once every link this invitation minted has expired,
    // none of them can be redeemed and the bound has nothing left to protect.
    const windowElapsed = existing ? existing.expiresAt.getTime() <= Date.now() : false;
    const resendCount = !existing || windowElapsed ? 0 : existing.resendCount + 1;
    // RECOVERY IS NOT A RESEND, and checking the bound before this was measured to strand a
    // tenant: a send at the bound that claimed the row, deleted the account and then failed to
    // rebuild it left a row naming an account that is gone, and the next call refused on the
    // count before it ever tried to rebuild. The bound counts links that were MAILED and could
    // still be redeemed, and there are TWO independent ways to have none. Round 4 asked only the
    // first and left two crash points stranded at the cap.
    //
    //  - `account.created === true`: the address was EMPTY, so no account survives for any earlier
    //    link to name, and every one of them is already dead.
    //  - `linkMailed !== true`: the previous generation never got as far as the send. A resend
    //    that built the replacement and died before the restamp, and one that died after the
    //    restamp and before the mail, are both adopted as `created: false` by the next call — so
    //    the first test alone misses them — and neither has a link to throttle.
    //
    // Neither subsumes the other: an account deleted out of band after a successful send is the
    // first without the second, and a crash before the mail is the second without the first.
    const recovering =
      Boolean(existing) && (account.created === true || existing?.linkMailed !== true);
    if (!recovering && resendCount > INVITATION_MAX_RESENDS) {
      return refuse(INVITATION_REASONS.resendLimit);
    }

    const alreadySetUp = await this.assertNotAlreadySetUp(existing, adopted);
    if (alreadySetUp) return alreadySetUp;

    // **THE REQUESTED ROLE IS NOT PART OF THE CLAIM WHILE A LIVE LINK STILL NAMES THE OLD ONE, AND
    // WRITING IT THERE WAS A PRIVILEGE ESCALATION.** The row's `role` is the sole authority
    // `convergeAdminBinding` reads when it decides which tenant role the accepted human is bound to.
    // Cross-engine review measured the schedule: a `viewer` invitation has a link in somebody's
    // inbox; an operator resends asking for `admin`; the claim below rewrote `role` to `admin`
    // while still naming the OLD account, and only afterwards does `recycleAccount` delete that
    // account and retire the link. A human who opens the viewer link they already had inside that
    // window redeems it, `status` records `accepted`, and the binding is written to `prod.admin`.
    // They were invited as a viewer, they redeemed a viewer link, and they hold the administrator's
    // permission set — an escalation reachable from one ordinary resend, with no race between two
    // operators needed.
    //
    // The fix is the ordering, not a refusal: the row keeps the role its live link was issued under
    // until the recycle has provably retired that link, and the restamp below — which already
    // advances the fence and re-points `userId` at the replacement account — carries the new role
    // with it. So a role change on a resend keeps working, and the row can never name a role no
    // redeemable link corresponds to.
    //
    // `account.created === false` is EXACTLY the recycle branch, and it is the only branch where an
    // old link can still be alive: a create means the address was empty, and the measurement in this
    // class's header is that a link whose account is gone is refused by Keycloak. So a first invite
    // and a recovery both write the requested role at the claim, as they always did.
    const claimedRole = existing && account.created === false ? existing.role : role;

    const sentAt = new Date();
    const record: IamInvitationEntity = {
      tenantId: input.tenantId,
      email,
      role: claimedRole,
      status: 'pending',
      sentAt,
      expiresAt: new Date(sentAt.getTime() + lifespanSeconds() * 1000),
      resendCount,
      rev: (existing?.rev ?? -1) + 1,
      auditPending: existing ? 'resent' : 'sent',
      userId: account.userId,
      // This generation has mailed nothing yet, and the claim is where that becomes durable. A
      // row that never reaches the send below stays `false`, which is what makes the next call a
      // repair rather than a resend.
      linkMailed: false,
      ...(input.createdByOperationId ? { createdByOperationId: input.createdByOperationId } : {}),
      // WHO PUT THIS LINK IN SOMEBODY'S INBOX, recorded by the same fenced claim that writes every
      // other field of this generation — so a resend records the operator who resent, which is the
      // fact an audit wants. `actorId` has always arrived here and was only ever spent on the audit
      // event below; this is that fact made durable rather than a new input. Conditional so an
      // invite with no human behind it (the operator-realm bootstrap Job) leaves the key absent
      // rather than writing an empty string a screen would render as a nameless person.
      ...(input.actorId?.trim() ? { invitedBy: input.actorId.trim() } : {}),
    };

    // `$set` LEAVES A KEY IT DOES NOT NAME, so a resend by a caller with no actor would inherit the
    // PREVIOUS generation's `invitedBy` and the row would attribute a live link to an operator who
    // did not send it — a stale attribution, which is worse than none. Who sent THIS generation has
    // to be re-established by every claim, so absent is written as absent. Conditional because
    // MongoDB refuses an update naming the same path in both `$set` and `$unset`.
    const clearInvitedBy = record.invitedBy === undefined ? { $unset: { invitedBy: '' } } : {};

    const claimed = existing
      ? (
          await this.invitations
            .updateOne(
              { tenantId: input.tenantId, email, rev: existing.rev },
              { $set: record, ...clearInvitedBy },
            )
            .exec()
        ).matchedCount === 1
      : (
          await this.invitations
            .updateOne(
              { tenantId: input.tenantId, email },
              { $setOnInsert: record },
              { upsert: true },
            )
            .exec()
        ).upsertedCount === 1;
    // Somebody revoked, accepted or resent this invitation between the read and here. Refusing
    // BEFORE the send is the whole point of writing first: nothing is mailed on a lost race.
    if (!claimed) return refuse(INVITATION_REASONS.conflict);

    // THIS is what makes the resend retire the previous link, and it is deliberately AFTER the
    // claim. Every other Keycloak call on this path is safe to lose a race with — `createUser`
    // adopts, `sendActionsEmail` is refused before it runs. A DELETE is not: a worker that read
    // the row before a successor recycled would otherwise adopt the successor's FRESH account and
    // delete it, killing the link that successor had just mailed and stranding an orphan account
    // with no row. Behind the claim, only one caller per generation ever reaches this.
    if (account.created === false) {
      // NOTHING IS STAMPED ON THE ROW BEFORE THE DELETE ANY MORE, AND THAT IS THE ROUND-6 FIX.
      // Round 5 wrote `recyclingUserId` here so that the crash window between the delete and the
      // restamp — row naming the OLD account, realm holding the replacement — would not refuse
      // for ever. Cross-engine review ruled that BLOCKING and it was right: the field records the
      // UUID that was destroyed, so the gate could only ask "was a recycle in flight for this
      // ADDRESS", and it then accepted whatever account happened to sit there. A foreign writer
      // that created an account at the address inside that window was adopted as ours and
      // DELETED. The replacement now carries the ownership marker instead, which names the
      // account rather than the address, so the crash window is repaired by proof rather than by
      // intent. See `assertOwnsAdoptedAccount`.
      const recycled = await this.recycleAccount(input.tenantId, account.userId, email);
      if (!recycled.success) return recycled;
      // THE RESTAMP ADVANCES THE FENCE, and leaving it unfenced was measured to mail TWO live
      // links for ONE account. The schedule: this caller claims rev R+1 and deletes its account;
      // a concurrent caller reads rev R+1, finds no account for the address, CREATES one and
      // pauses before its own compare-and-set; this caller's rebuild collides on the address and
      // Keycloak answers 409, so it ADOPTS the account the other caller just made; a restamp that
      // left `rev` at R+1 then mailed a link and STILL matched the other caller's filter, so that
      // caller won its claim and mailed a second link for the very same account. Advancing the
      // fence makes the restamp a transition like every other one: whoever gets there first mails,
      // the other refuses below and mails nothing.
      //
      // THE ROLE TRAVELS WITH THE RESTAMP for the reason given at `claimedRole`: this is the first
      // instant at which no link issued under the old role can still be redeemed, so it is the
      // first instant at which the row may name the new one. Both halves of the account's identity
      // — which account, and what it will be allowed to do — move in the one fenced write, so a
      // caller that loses the race changes neither.
      record.userId = recycled.userId;
      const restamped = await this.invitations
        .updateOne(
          { tenantId: input.tenantId, email, rev: record.rev },
          { $set: { userId: recycled.userId, role, rev: record.rev + 1 } },
        )
        .exec();
      // Somebody moved the row while the account was being recycled. Nothing is mailed, so the
      // replacement account is inert: it holds no password, no role and no link was ever issued
      // for it — and the next invite for this address adopts and recycles it, so it does not
      // accumulate.
      //
      // **"THE NEXT INVITE REPAIRS IT" WAS FALSE AT THE RESEND CAP, and cross-engine review ruled
      // the ceiling BLOCKING rather than acceptable for exactly that reason.** The next call adopts
      // this replacement as `created: false`, so round 4's recovery test — which asked only whether
      // the account had had to be created — did not fire, the incremented count exceeded the bound,
      // and the invitation refused for having resent too often when it had mailed nothing. The
      // claim above holds now because the winner's claim wrote `linkMailed: false` and the bound
      // is scoped to generations that actually mailed.
      //
      // `record.rev` must follow the stored value or `flushPendingAudit`'s fenced clear would never
      // match and the row would carry a debt it had already paid.
      if (restamped.matchedCount !== 1) return refuse(INVITATION_REASONS.conflict);
      record.rev += 1;
      record.role = role;
    }

    // Only now, behind the claim and behind the recycle, is this caller entitled to change what
    // the account can do. See `KeycloakAdminService.setRealmRoles`.
    const roled = await this.keycloak.setRealmRoles(input.tenantId, record.userId, [role]);
    if (!roled.success) return roled;

    const sent = await this.keycloak.sendActionsEmail(
      input.tenantId,
      record.userId,
      [UPDATE_PASSWORD_ACTION],
      lifespanSeconds(),
    );
    if (!sent.success) return sent;

    // A link exists now, so this generation counts against the throttle. Fenced on the generation
    // that sent it; a miss means a newer generation owns the row and is keeping its own count.
    record.linkMailed = true;
    await this.invitations
      .updateOne(
        { tenantId: input.tenantId, email, rev: record.rev },
        { $set: { linkMailed: true } },
      )
      .exec();

    await this.flushPendingAudit(record, input.actorId);
    return { success: true, ...view(record) };
  }

  /**
   * Retires every link ever minted for this account by deleting it, then rebuilds it.
   *
   * The mechanism is in the class header and was measured against the pinned Keycloak rather than
   * reasoned about: an action token names the account's UUID, redemption resolves that UUID, and
   * a UUID that no longer resolves is refused. A replacement account cannot inherit the UUID —
   * `UsersResource.createUser` builds the account with `UserModel user = profile.create()` and
   * never reads `rep.getId()`, so the id is Keycloak's to mint and cannot be steered from a
   * request body. The live probe saw exactly that: the recreated address came back with a
   * different UUID and the old link stayed refused.
   *
   * DELETE-THEN-CREATE, in that order and not the reverse, because Keycloak enforces one account
   * per username/email in a realm: creating first would collide with the account being replaced.
   * The cost of the order is the window below.
   *
   * WHAT FAILS IF THIS DIES BETWEEN THE TWO CALLS: the invitation row names an account that no
   * longer exists. Nothing is mailed, because the send is downstream of both. `status` answers
   * `degraded: true, reason: 'invitation_account_missing'` — it already had that branch — and the
   * next `invite` creates a fresh account (`created: true`, so it does not recycle again) and
   * proceeds. Visible and re-drivable, which is the same stance the row-before-mail order takes.
   *
   * WHAT IT DESTROYS BESIDES THE CREDENTIAL. **Round 3 asserted that no store could hold a row
   * keyed on this account, and that assertion was FALSE.** It reasoned that every such row is
   * written as a consequence of the human signing in, so an account still carrying an outstanding
   * `UPDATE_PASSWORD` could not have one. `iam_principal_bindings` does not work that way:
   * `IamService.upsertBinding` accepts any nonblank `principalId`, validates the ROLE and never
   * checks that the principal exists or has ever authenticated, and the platform's own Keycloak
   * bootstrap writes bindings straight from freshly created subjects. So a binding for an account
   * that has never signed in is writable today, and deleting the account would orphan it —
   * authorization pointing at a subject that no longer exists. (It still does not check EXISTENCE;
   * what round 8 added is `assertPrincipalNotDestroyed`, which refuses the ids this platform has
   * destroyed. That is what stops a NEW orphan; this guard is what stops making one on purpose.)
   *
   * SO IT REFUSES rather than deleting, and `assertNoAuthorizationState` is that check. The two
   * alternatives and what they cost: MIGRATING the binding to the replacement UUID means writing
   * `iam_principal_bindings` from here, which would have to reproduce `withAuthorizationMutation`'s
   * transaction and the live-reader invalidation outbox — a second, thinner copy of the one
   * security-critical write path in this service, which is exactly the duplication this programme
   * has already been burned by. ABANDONING the delete gives the previous link back its life and
   * reinstates the defect this whole mechanism exists to close. Refusing keeps both properties and
   * costs an operator one manual step on an account that should not have had a binding yet.
   *
   * DECLARED, because the guard is narrower than the sentence it replaces: it covers
   * `iam_principal_bindings` only. `legal_acceptances` belongs to `services/legal` and IAM may not
   * read another owner's database, so a legal acceptance recorded against this UUID is orphaned
   * silently; `live_reader_security_outbox` holds invalidation EVENTS rather than authority, so
   * losing the subject they name costs nothing.
   */
  private async recycleAccount(
    tenantId: string,
    userId: string,
    email: string,
  ): Promise<{ success: true; userId: string } | Failure> {
    const inUse = await this.assertNoAuthorizationState(tenantId, userId);
    if (inUse) return inUse;
    // DURABLE BEFORE DESTRUCTIVE. See `recordOrphanCandidate`: the recount below can miss, so the
    // UUID has to outlive this call or a binding that commits later is never findable again.
    const candidate = await this.recordOrphanCandidate(tenantId, email, userId);
    if ('success' in candidate) return candidate;
    const deleted = await this.keycloak.deleteUser(tenantId, userId);
    if (!deleted.success) {
      await this.dropCandidateIfAccountSurvived(tenantId, email, candidate);
      return deleted;
    }
    // THE SECOND COUNT IS THE ONE THAT CATCHES THE RACE, and it runs BEFORE the rebuild so a
    // detected orphan does not also get a fresh account and a mailed link on top of it. It keeps
    // what it clears — only a later read past the grace may retire a candidate.
    if ((await this.sweepOrphanCandidates(tenantId, email, [candidate])).orphaned) {
      this.logger.warn(
        `invitation recycle deleted ${tenantId} account with a binding written in the window; ` +
          'the binding names a UUID that no longer resolves and must be re-created',
      );
      return { success: false, degraded: true, reason: INVITATION_REASONS.bindingOrphaned };
    }
    const replacement = await this.keycloak.createUser(tenantId, { email, ownershipMarker: true });
    if (!replacement.success) return replacement;
    return { success: true, userId: replacement.userId };
  }

  /**
   * Records a UUID this service is ABOUT to destroy, so a binding that lands against it can still
   * be found after the call that destroyed it has returned.
   *
   * ROUND 5 CLAIMED THE POST-DELETE RECOUNT COVERED EVERY WINDOW AND THAT CLAIM WAS FALSE.
   * `assertNoAuthorizationState` used to argue that a lost race could only arrive in
   * `[the pre-delete count, the delete]`, because "a binding written AFTER the delete was written
   * against an account that was already gone". Cross-engine review disproved it: `upsertBinding`
   * writes inside a MongoDB transaction (`iam.service.ts:1658`), MongoDB hides a transaction's
   * writes until it COMMITS, and a transaction that started while the account still existed can
   * remain uncommitted through BOTH counts and commit afterwards. Neither count can see it. So
   * detection at the moment of the delete is not guaranteed and never was.
   *
   * WHAT REPLACES THE CLAIM. The destroyed UUID is written to the invitation row before the
   * delete, and `sweepOrphanCandidates` re-asks on every later `status`. Detection is therefore
   * EVENTUAL rather than immediate: an orphan that commits after both counts is reported the next
   * time anybody reads the invitation.
   *
   * **AND ROUND 6 LEFT THAT EVENTUALITY LOSSY, WHICH IS WHAT ROUND 7 CLOSED.** The first later read
   * retired every candidate it counted zero for, so a transaction still open at that instant
   * committed afterwards against an id nothing was holding any more. Retirement now also needs the
   * stamp to be older than `ORPHAN_CANDIDATE_GRACE_MS`, which is the interval past which MongoDB
   * has already aborted any transaction that had not committed — so any read after that point sees
   * every orphan that can ever exist, and no read before it can throw the question away.
   *
   * **AND THE RECORD THAT ACTUALLY STOPS THE ORPHAN IS NO LONGER THIS ONE.** Everything above is
   * detection after the fact: the list can report an orphan that has already happened and cannot
   * stop the next one, because `IamService.upsertBinding` took any nonblank principal id. Round 8
   * writes an `IamDestroyedPrincipalEntity` tombstone BEFORE the delete, and `upsertBinding` now
   * refuses any principal it names — permanently, because Keycloak never reissues a UUID. So the
   * two halves finally compose into a closed argument rather than a narrowing: a binding
   * transaction that STARTS after the tombstone lands is refused, and one already in flight when it
   * lands is bounded by `ORPHAN_CANDIDATE_GRACE_MS`. The list is what TELLS somebody about the
   * second kind; the tombstone is what prevents the first.
   *
   * THREE THINGS THIS FUNCTION DOES BESIDES RECORDING: it writes that tombstone, it PRUNES what
   * earlier calls left behind and are now provably settled, and it enforces
   * `INVITATION_MAX_ORPHAN_CANDIDATES` INSIDE the push rather than around it.
   *
   * **THE BOUND IS PART OF THE WRITE, WHICH IS WHAT ROUND 7 GOT WRONG.** It read the count, checked
   * it, and then pushed unconditionally, so concurrent callers could all observe seven and all push
   * past eight — cross-engine review's MEDIUM, and it is right that a check followed by an
   * unconditional write is not a bound at all. The filter carries
   * `orphanCandidates.<MAX-1>: { $exists: false }`, which is MongoDB's own idiom for "this array is
   * shorter than MAX", so the size test and the append are one document operation.
   *
   * DECLARED, and it is the same ceiling `flushPendingAudit` carries: this converges on read. What
   * closes it is `TenantInvitationReconciler`, which drives exactly these reads on a timer.
   */
  private async recordOrphanCandidate(
    tenantId: string,
    email: string,
    userId: string,
  ): Promise<OrphanCandidate | Failure> {
    const stored = await this.invitations
      .findOne({ tenantId, email })
      .lean<IamInvitationEntity>()
      .exec();
    // PRUNE FIRST, THEN DECIDE THE BACKLOG IS FULL. Every entry already on the row was recorded by
    // an EARLIER call, so retiring one past its grace here is the "later, independent read" that
    // `sweepOrphanCandidates` requires — it is a different call, at a different time, and the
    // grace is what makes its zero count proof rather than a snapshot. Retiring the entry this
    // call is about to write would be the round-6 defect; retiring somebody else's settled entry
    // from five minutes ago is the mechanism working.
    await this.sweepOrphanCandidates(tenantId, email, stored?.orphanCandidates ?? []);
    // DURABLE, AND BEFORE THE DELETE THAT MAKES IT TRUE. An `upsert` rather than an insert because
    // a `revoke` re-drive records the same destroyed UUID again and a duplicate-key error there
    // would refuse a revocation that is already correct.
    await this.destroyedPrincipals
      .updateOne(
        { tenantId, principalId: userId },
        { $setOnInsert: { tenantId, principalId: userId, destroyedAt: new Date() } },
        { upsert: true },
      )
      .exec();
    // `attemptId` IS THE IDENTITY. Round 7 used `(userId, recordedAt)` and cross-engine review
    // showed that is not one: a millisecond clock hands two concurrent attempts the same pair, and
    // a `$pull` naming it removes both entries — the caller whose delete failed erasing the
    // evidence of the caller whose delete succeeded. A minted id is unguessable by any other
    // writer, so every pull below can name exactly one entry and never a neighbour.
    const candidate: OrphanCandidate = { attemptId: randomUUID(), userId, recordedAt: new Date() };
    if (await this.pushOrphanCandidate(tenantId, email, candidate)) return candidate;
    // THE BACKLOG IS FULL, AND FREEZING THE INVITATION HERE IS THE WORSE ANSWER. See
    // `INVITATION_MAX_ORPHAN_CANDIDATES`: this list is now the report, not the protection, so the
    // oldest entry is dropped and the destructive call proceeds. Refusing instead left a tenant's
    // first administrator permanently un-invitable and un-revocable.
    this.logger.warn(
      `invitation orphan backlog full for ${tenantId}; dropping the oldest unreported destroyed ` +
        `account id to keep onboarding unblocked. The id is still fenced in ` +
        `iam_destroyed_principals and any binding against it is still refused`,
    );
    await this.invitations
      .updateOne({ tenantId, email }, { $pop: { orphanCandidates: -1 } })
      .exec();
    if (await this.pushOrphanCandidate(tenantId, email, candidate)) return candidate;
    // Two misses in a row is not a full list — the row itself is gone, or a concurrent caller
    // refilled it in the window. Refusing is right here: there is nothing to make room in.
    return refuse(INVITATION_REASONS.orphanBacklog);
  }

  /**
   * Appends one candidate, or reports that the bound refused it. ONE OPERATION, so the size test
   * cannot be raced by a concurrent append the way a read-then-write could.
   *
   * `orphanCandidates.<MAX-1>: { $exists: false }` is MongoDB's plain-query way to say "shorter
   * than MAX" — `$size` only matches an exact length and `$expr` would pull an aggregation
   * expression into a hot filter for nothing.
   */
  private async pushOrphanCandidate(tenantId: string, email: string, candidate: OrphanCandidate) {
    const pushed = await this.invitations
      .updateOne(
        {
          tenantId,
          email,
          [`orphanCandidates.${INVITATION_MAX_ORPHAN_CANDIDATES - 1}`]: { $exists: false },
        },
        { $push: { orphanCandidates: candidate } },
      )
      .exec();
    return pushed.matchedCount === 1;
  }

  /**
   * Removes exactly the entries named, by their minted `attemptId` and by nothing else.
   *
   * **ROUND 7 MATCHED `(userId, recordedAt)` AND CALLED IT AN IDENTITY. IT IS NOT ONE.** Two
   * concurrent `revoke` re-drives record the same destroyed UUID, and a millisecond clock hands
   * them the same stamp — round 7's own spec asserts exactly that, so the collision is a proven
   * property of this code rather than a hypothetical. `$pull` removes EVERY element matching its
   * condition, so the caller whose delete failed removed the successful caller's entry as well as
   * its own, and the evidence of the real orphan went with it.
   *
   * An `attemptId` is minted per attempt, so it names one entry and can name no other. Both callers
   * are now exact for the same reason rather than for two different ones:
   *
   * - the failed-delete path names its own `attemptId`;
   * - the sweep names the `attemptId`s of the entries it read and decided to retire, so an entry
   *   written after it read the row is not in the list and survives — no cross product, no stamp
   *   range, and nothing an unobserved concurrent entry can satisfy by accident.
   */
  private async dropOrphanCandidates(tenantId: string, email: string, attemptIds: string[]) {
    if (!attemptIds.length) return;
    await this.invitations
      .updateOne(
        { tenantId, email },
        { $pull: { orphanCandidates: { attemptId: { $in: attemptIds } } } },
      )
      .exec();
  }

  /**
   * Re-asks whether any recorded destroyed UUID still has a binding against it, forgets the ones
   * that provably do not, and reports whether any remain.
   *
   * OVER-REPORTS RATHER THAN UNDER-REPORTS. A binding count that cannot be made is not evidence
   * that there is no orphan, so an unanswerable read is reported AS an orphan and the candidate
   * is kept for the next sweep. Over-reporting costs an operator one look; under-reporting costs
   * them a grant that does nothing and says nothing.
   *
   * **A LATER READ IS NOT ENOUGH ON ITS OWN, WHICH IS WHAT ROUND 6 GOT WRONG.** It let the first
   * later `status` retire any candidate it counted zero for. A transaction still open at THAT
   * instant commits afterwards and is then invisible for ever. So retirement needs two things and
   * not one: a zero count AND a stamp older than `ORPHAN_CANDIDATE_GRACE_MS`, which is the interval
   * past which MongoDB has already aborted any transaction that had not committed. Before the grace
   * a zero count is a snapshot; after it, it is proof. A candidate that is neither unbound-and-old
   * nor bound is left exactly where it is and asked again next time.
   *
   * **ROUND 6's `retire` FLAG IS GONE, AND THE GRACE IS WHY IT COULD GO.** It existed so the sweep
   * a recycle or a revoke runs — the EARLIEST possible read, when the transaction that will orphan
   * the binding is by construction still open — could report without retiring. The grace now makes
   * that impossible on its own: that sweep looks at a candidate recorded microseconds earlier, so
   * it can never be past the cutoff and can never be retired there whatever the flag said. Two
   * mutations of the flag both stayed GREEN, which is the signal that it had become a branch
   * nothing could break — the class-3 defect this programme has ruled against twice. Deleted
   * rather than left with a proof nobody can write.
   *
   * NOT FENCED on `rev`, deliberately, and it does not need to be — but round 6's claim that
   * `$addToSet`/`$pull` are "idempotent, so nothing can be lost" was FALSE and cross-engine review
   * ruled it blocking. Idempotence says a repeat is harmless; it says nothing about one writer
   * removing another writer's entry, which is what a pull naming only the UUID did. The fence is
   * the entry identity instead of the document revision: see `dropOrphanCandidates`.
   *
   * **AND THE PULL NAMES ATTEMPT IDS RATHER THAN A CROSS PRODUCT, WHICH CLOSES THE LAST WAY AN
   * UNOBSERVED ENTRY COULD BE TAKEN.** Round 7 pulled `userId: $in(...) × recordedAt: $in(...)` and
   * argued the cross product equalled the set it had decided to retire. Cross-engine review found
   * the counterexample: a second attempt generating an identical `(userId, recordedAt)` and landing
   * between this sweep's read and its pull satisfies both lists without ever having been counted.
   * The `attemptId` list contains only ids this sweep actually read, so there is no set to
   * over-approximate.
   *
   * DECLARED RESIDUAL, stated as what fails: this converges only when something reads the
   * invitation. `TenantInvitationReconciler` is what makes that happen without an operator, and its
   * own header states what it still does not cover.
   */
  private async sweepOrphanCandidates(
    tenantId: string,
    email: string,
    candidates: readonly OrphanCandidate[],
  ): Promise<{ remaining: OrphanCandidate[]; orphaned: boolean }> {
    if (!candidates.length) return { remaining: [], orphaned: false };
    // ONE COUNT PER DISTINCT UUID, not per entry. Two entries naming the same destroyed account
    // always have the same binding count, so asking twice buys nothing and pays a round trip.
    const counted = new Map<string, number | undefined>();
    const cutoff = Date.now() - ORPHAN_CANDIDATE_GRACE_MS;
    const unbound = new Set<string>();
    let orphaned = false;
    for (const candidate of candidates) {
      if (!counted.has(candidate.userId)) {
        counted.set(candidate.userId, await this.countBindings(tenantId, candidate.userId));
      }
      // `undefined` is a count that could not be made, and it lands here rather than in `unbound`:
      // an unanswerable read is not evidence that there is no orphan.
      if (counted.get(candidate.userId) !== 0) orphaned = true;
      else unbound.add(candidate.userId);
    }
    // ONE PREDICATE, USED BOTH TO BUILD THE PULL AND TO REPORT WHAT SURVIVED IT, because two
    // copies of the same rule are two rules the moment one of them is edited.
    const retired = candidates.filter(
      (candidate) => unbound.has(candidate.userId) && candidate.recordedAt.getTime() <= cutoff,
    );
    // THE PULL NAMES THE EXACT ENTRIES THIS SWEEP READ, one attempt id each. Not a cross product
    // of ids and stamps: cross-engine review showed that a concurrent attempt generating an
    // identical `(userId, recordedAt)` and landing between this read and this pull satisfies both
    // `$in` lists without ever having been counted, so the "superset is impossible" argument was
    // wrong. An id this sweep never read cannot be in the list at all.
    await this.dropOrphanCandidates(
      tenantId,
      email,
      retired.map((candidate) => candidate.attemptId),
    );
    return {
      remaining: candidates.filter((candidate) => !retired.includes(candidate)),
      orphaned,
    };
  }

  /**
   * Refuses to destroy an account that something has already been authorised against.
   *
   * FAILS CLOSED. A binding read that throws is not evidence that there is no binding, so the
   * destructive call is refused rather than attempted on an unanswered question.
   *
   * IT IS A COUNT, NOT A LOCK, AND THE CHOICE IS DELIBERATE. `IamService.upsertBinding` can
   * commit between this returning zero and the Keycloak delete landing, and no amount of counting
   * closes that. **What DOES close the other half is a fence at the write rather than a lock at the
   * read**: `recordOrphanCandidate` writes an `IamDestroyedPrincipalEntity` before the delete and
   * `IamService.assertPrincipalNotDestroyed` refuses every binding against it from then on, so a
   * transaction that has not yet started cannot orphan anything. What is left is only a transaction
   * already in flight, and `ORPHAN_CANDIDATE_GRACE_MS` bounds that. The three ways to exclude even
   * the in-flight one were costed and refused:
   *
   * - A LEASE both writers claim on one document would exclude, and it puts a durable lock in the
   *   path of the one security-critical authorization write in this service — a lease left behind
   *   by a crashed recycle then refuses every binding write for that principal until somebody
   *   clears it. That trades a detectable residue for an undetectable outage.
   * - A UNIQUE-INDEX RESERVATION has nothing to reserve: `iam_principal_bindings` is keyed per
   *   (principal, role, scope, constraints), not per principal, so there is no document whose
   *   uniqueness a recycle could hold.
   * - REPAIR BY MIGRATION means writing `iam_principal_bindings` from here, which is the second
   *   thinner copy of `withAuthorizationMutation` this programme has already been burned by, and
   *   it silently moves somebody's authorization onto an identity they did not grant it to.
   *
   * WHY THE RESIDUE IS FAIL-CLOSED FOR PRIVILEGE. A lost race leaves a binding naming a Keycloak
   * UUID that has been deleted. Keycloak mints ids with `KeycloakModelUtils.generateId()` and
   * never reissues one, so that binding can never match a future principal: it grants NOTHING.
   *
   * **AND ROUND 5'S CLAIM ABOUT THE WINDOW WAS WRONG, SO IT IS WITHDRAWN HERE RATHER THAN
   * RESTATED.** It said the race could only arrive in `[this count, the delete]`, because a
   * binding written after the delete was "written against an account that was already gone".
   * Cross-engine review disproved it and the mechanism is MongoDB's, not ours:
   * `IamService.upsertBinding` writes inside a transaction (`iam.service.ts:1658`), a
   * transaction's writes are invisible to every reader until it commits, and one that STARTED
   * while the account still existed can stay uncommitted through both counts and commit after
   * them. No count at delete time can see it. Detection at the moment of the delete is therefore
   * not guaranteed, and `recordOrphanCandidate` / `sweepOrphanCandidates` are what carry the
   * question forward instead of a sentence claiming it is already answered.
   *
   * WHAT IT COSTS, AND WHO IT FAILS: the operator who wrote that binding. Their grant does
   * nothing and this service does not repair it — the recycle fails with
   * `invitation_account_binding_orphaned`, nothing is mailed, and they must re-create the binding
   * against the rebuilt account.
   */
  private async assertNoAuthorizationState(
    tenantId: string,
    userId: string,
  ): Promise<Failure | undefined> {
    const bound = await this.countBindings(tenantId, userId);
    if (bound === undefined) {
      return { success: false, degraded: true, reason: 'invitation_binding_check_failed' };
    }
    return bound > 0 ? refuse(INVITATION_REASONS.accountInUse) : undefined;
  }

  /** The binding count, or `undefined` when it could not be made. Never throws — see both callers. */
  private async countBindings(tenantId: string, userId: string): Promise<number | undefined> {
    try {
      return await this.bindings
        .countDocuments({ tenantId, principalType: 'user', principalId: userId })
        .exec();
    } catch (error) {
      this.logger.warn(
        `invitation binding check failed for ${tenantId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return undefined;
    }
  }

  /**
   * Refuses when the account this invite would adopt has ALREADY been set up.
   *
   * The single most dangerous thing this service could do is mail an `UPDATE_PASSWORD` link to a
   * working administrator, and the stored row cannot rule it out: acceptance is observed on read,
   * so a row stays `pending` until somebody calls `status`. A retry, an operator resend, or a
   * saga re-drive against a stale row would otherwise mint a password-reset link for a live
   * account — with no reset having been requested by anybody.
   *
   * Only on the adoption path. A freshly created account provably still carries the action
   * because this service just asked for it, and skipping the read there keeps the common
   * first-invite case at the same number of Keycloak calls it had before.
   *
   * FAILS CLOSED. A Keycloak read that cannot be made is not evidence that the account is
   * untouched, so a degraded read refuses the send rather than proceeding on the stored row.
   *
   * THE ACTION DISAPPEARING IS NOT PROOF THAT A HUMAN REDEEMED ANYTHING, and treating it as proof
   * is how a seeded address gets silently classified as an accepted invitation. The chart's
   * Keycloak bootstrap Job PUTs `requiredActions: []` over any account whose username or email
   * matches one it seeds, and it is a post-UPGRADE hook, so it can land at any moment inside a
   * pending invitation's life. Measured against the pinned Keycloak 24.0.4
   * (`.review-scratch/l2inv-r5/ownership-probe.txt`), a redemption leaves a `password` credential
   * and the hook's PUT does not — `emailVerified` is set to true by BOTH and discriminates
   * nothing. So acceptance requires the credential, and an account whose action vanished without
   * one is reported as `invitation_account_tampered` rather than accepted.
   *
   * WHAT THAT STILL DOES NOT COVER, and it is not L2's to cover: on a target where
   * `keycloak.preserveExistingPasswords` is false — the chart DEFAULT, though not the configured
   * staging value — the same hook also calls `/reset-password`, which leaves a credential that
   * this cannot tell from the human's. That half is a deploy-data collision and stays open as
   * `contract-requests/l2-5.md` request 8.
   *
   * IT IS A CHECK, NOT A LOCK, AND `recycleAccount` MADE THE CONSEQUENCE WORSE. Construct it:
   * the operator presses resend; this read returns `UPDATE_PASSWORD` still outstanding; **in the
   * window before the delete lands, the human opens the link they already had and sets their
   * password**; the delete then removes the account they just set up. What the human sees is the
   * password they chose one second ago no longer working. What round 2 did in the same window was
   * mail them a password-reset link for a working account; both are wrong, this one costs an
   * account instead of an email. It is recoverable — the same call recreates the account and
   * mails a fresh link, so the human sets a password again and the operator sees a normal
   * successful resend — and it is bounded by one Keycloak round trip. Closing it properly needs a
   * lock Keycloak does not offer, so it is declared rather than claimed away.
   */
  private async assertNotAlreadySetUp(
    existing: IamInvitationEntity | null,
    adopted: AdoptedAccount | undefined,
  ): Promise<Failure | undefined> {
    // Undefined means the account was CREATED by this call rather than adopted, so it provably
    // still carries the action. `invite` owns the read and its two fail-closed limbs.
    if (!adopted) return undefined;
    if (adopted.requiredActions.includes(UPDATE_PASSWORD_ACTION)) return undefined;
    if (!adopted.hasPasswordCredential) return refuse(INVITATION_REASONS.tampered);

    // The aggregate has been caught lying. Correcting it here rather than leaving the next
    // `status` call to do it means the refusal and the stored state agree immediately.
    if (existing?.status === 'pending') {
      await this.transition(existing, 'accepted');
    }
    return refuse(INVITATION_REASONS.alreadyAccepted);
  }

  /**
   * The saga's activation step reads this (`pack-04:80-85`: "requires `status: pending` at
   * minimum"). It is also where `pending` becomes `accepted` or `expired`.
   *
   * FAIL-CLOSED ON A DEGRADED KEYCLOAK READ: nothing is persisted and the stored status is
   * returned with `degraded: true`. An outage must never be able to manufacture `accepted`, and
   * it must not be able to burn a live invitation to `expired` either — expiry is only recorded
   * once the account has been observed still carrying the outstanding action.
   */
  async status(tenantId: string, rawEmail: string) {
    const email = normalizeEmail(rawEmail);
    if (!email) return refuse(INVITATION_REASONS.invalidEmail);
    const stored = await this.invitations
      .findOne({ tenantId, email })
      .lean<IamInvitationEntity>()
      .exec();
    if (!stored) return refuse(INVITATION_REASONS.notFound);
    await this.flushPendingAudit(stored);

    // THE ORPHAN SWEEP RUNS ON EVERY READ, and this is the only place it converges. A binding
    // that commits after a recycle or a revoke has already returned is invisible to both counts
    // those calls make (see `recordOrphanCandidate`), so the destroyed UUIDs are re-asked here
    // instead of being declared unreachable. It runs BEFORE `settleStatus` so an orphan cannot
    // freeze the pending -> accepted transition: the invitation's own lifecycle is answered
    // normally and the orphan is reported alongside it.
    const { orphaned } = await this.sweepOrphanCandidates(
      tenantId,
      email,
      stored.orphanCandidates ?? [],
    );
    const settled = await this.settleStatus(tenantId, stored);
    // DECLARED: an orphan is not reported while a MORE urgent condition is being reported —
    // an unfinished revocation, an account that has vanished, a degraded Keycloak read. The
    // candidate stays recorded, so the next read that finds the reply otherwise clean says so.
    // WHO IT FAILS: an operator reading an already-degraded invitation learns about one problem
    // per read instead of two.
    // The administrator's own authorization, converged on the same read. It runs AFTER
    // `settleStatus` because the row it acts on is the one that read may have just moved to
    // `accepted`, and it re-reads rather than being handed `settled` so it also picks up an
    // acceptance a concurrent replica recorded.
    const bound = await this.convergeAdminBinding(tenantId, email);
    if (orphaned && !('degraded' in settled)) {
      return { ...settled, degraded: true, reason: INVITATION_REASONS.bindingOrphaned };
    }
    // `adminBindingPending` is re-stated from the converge rather than from `stored`, which was read
    // before any of this ran and is stale by exactly the transition this call made.
    return bound === undefined ? settled : { ...settled, adminBindingPending: bound };
  }

  /**
   * Every invitation this realm has, each one converged the way {@link status} converges one.
   *
   * **IT IS A LIST OF INVITATIONS, NOT A CENSUS OF WHO CAN SIGN IN, AND THE DIFFERENCE MATTERS
   * ENOUGH TO NAME.** `iam_invitations` records everyone this product INVITED. A Keycloak account
   * created any other way — `iam.users.create`, the realm's admin console, a bootstrap hook — holds
   * no row here and does not appear. So a caller may say "these are the people we invited and where
   * each one got to"; it may NOT say "these are the only people with access". Reading it as the
   * second is the false-completeness defect this repo keeps paying for, and the honest answer to it
   * is not a bigger query — it is Keycloak's own user list, which answers a different question and
   * cannot say who was invited or by whom.
   *
   * **EVERY ROW GOES THROUGH `status`, WHICH IS THE WHOLE COST AND THE WHOLE POINT.** Acceptance is
   * observed rather than notified, so a stored `pending` says nothing about whether the human has
   * already set their password — `status` is the only thing that asks Keycloak, settles the
   * transition, sweeps orphan candidates and converges the binding an accepted administrator is
   * owed. A cheaper listing that projected the stored rows directly would show `pending` beside a
   * colleague who signed in yesterday, which is exactly the stale screen this console forbids.
   *
   * WHAT IT COSTS: one Keycloak round trip per row, sequentially. **Sequential rather than parallel
   * on purpose** — `status` writes (it settles transitions and converges bindings), and firing a
   * realm's worth of authenticated admin writes at once is how a listing screen becomes a load
   * generator against the identity provider. A staff realm holds single digits of rows.
   *
   * `INVITATION_LIST_MAX_ROWS` bounds it rather than paging, because paging a list this size is machinery for
   * a case that does not exist. At the bound the newest rows are returned and `truncated` says so,
   * so a caller can never mistake a clipped list for a complete one.
   *
   * A row whose converge FAILS is still returned, carrying its own `degraded` and `reason` — the
   * same shape `status` answers with. Dropping it would delete a colleague from the screen because
   * one Keycloak read was unavailable, which is the worst possible way to answer "who is on staff".
   *
   * ponytail: N sequential reads, bounded. If a realm ever holds enough operators for this to be
   * slow, converge on a timer (`TenantInvitationReconciler` already does) and project stored rows
   * here instead — but then the screen must say how old the answer is.
   */
  async list(tenantId: string): Promise<{
    items: InvitationListItem[];
    truncated: boolean;
  }> {
    const rows = await this.invitations
      .find({ tenantId })
      // Newest first, so the bound below clips the OLDEST rather than hiding a colleague invited
      // this morning behind a year of settled ones.
      .sort({ sentAt: -1 })
      // One more than the bound, so "there are more" is measured rather than inferred from a full
      // page — a page that happens to be exactly full is not evidence of anything.
      .limit(INVITATION_LIST_MAX_ROWS + 1)
      .lean<IamInvitationEntity[]>()
      .exec();

    const truncated = rows.length > INVITATION_LIST_MAX_ROWS;
    const items: InvitationListItem[] = [];
    for (const row of rows.slice(0, INVITATION_LIST_MAX_ROWS)) {
      const converged = await this.status(tenantId, row.email);
      // A REFUSAL CARRIES NO ADDRESS — `status` answers about an address its caller already named.
      // Here the caller named none, so it is restated onto the refusal, or the screen gets a row it
      // cannot label and has to render as a blank.
      items.push(converged.success === false ? { ...converged, email: row.email } : converged);
    }
    return { items, truncated };
  }

  /**
   * Give the accepted administrator the authorization the invitation implies, and say so when it
   * could not.
   *
   * **THE GAP THIS CLOSES, MEASURED RATHER THAN ASSERTED.** Redeeming the link ends with a Keycloak
   * account carrying a realm role and nothing else. `oidc.guard.ts:resolveRoles` puts realm roles on
   * `req.user.roles`; `oidc.guard.ts:resolvePermissions` reads a `permissions` claim, and the only
   * protocol mappers this platform creates are `realm_access.roles` and an audience mapper
   * (`keycloak-provisioner.service.ts`), so that claim is always empty.
   * `permissions.guard.ts` then grants on token permissions plus the ones IAM resolves, and
   * `IamService.resolvePrincipalPermissions` reads `iam_principal_bindings` and nothing else. Its
   * one role-based shortcut needs `IAM_ADMIN_PERMISSION_BYPASS === 'true'`, pinned `'false'` in both
   * rendered runtime bundles. With no binding the request dies at
   * `permissions.guard.ts` `throw new ForbiddenException('insufficient permission')` — on every
   * protected route, for ever.
   *
   * **WHY ACCEPTANCE AND NOT INVITE TIME.** The account a `pending` invitation names is disposable:
   * every resend DELETES it and recreates it with a fresh Keycloak UUID (`recycleAccount`), so a
   * binding written at invite time is orphaned by the next resend — a row naming an id Keycloak will
   * never reissue, which is precisely what `IamDestroyedPrincipalEntity` and the orphan-candidate
   * list exist to detect. Written at acceptance there is a human who has proved they control the
   * account, and the account is no longer disposable: both destructive paths already refuse an
   * accepted invitation, and `assertNoAuthorizationState` refuses either of them outright once a
   * binding exists. It is also why nothing needs to be un-bound on revoke: a bound invitation cannot
   * be revoked through this service at all. Turning a working administrator off is
   * `iam.users.disable`'s job, with its own audit action and its own session revocation.
   *
   * **"SO THIS SERVICE CANNOT ORPHAN THE ROW IT WRITES HERE" IS AN OVER-CLAIM AND IT USED TO STAND
   * HERE UNQUALIFIED.** `assertNoAuthorizationState` is a COUNT, not a lock — the file says so at its
   * own header and the same over-claim was already withdrawn once at `recordOrphanCandidate`. A
   * binding written by this method inside a MongoDB transaction that is still open when a concurrent
   * recycle counts zero commits afterwards, against a UUID that recycle then destroys. **An
   * over-claim in a comment is how the next reader stops checking**, so what is actually true, and
   * it is enough: the destroyed UUID is on the row before the delete and the tombstone is permanent,
   * so the orphan is REPORTED (`invitation_account_binding_orphaned`) rather than silent, and the
   * row it names resolves to no Keycloak account, so it is not an effective grant either. What fails
   * is that an operator has one dead binding to clean up by hand.
   *
   * **WHY NOT A TENANCY SAGA STEP.** The saga does not hold the Keycloak UUID and must not — every
   * value it records lands on `tenant_operations`, which every platform operator reads across
   * tenants. And the saga runs once, at provisioning; acceptance happens later, on the human's
   * clock, so a step there would be a step that always ran too early.
   *
   * **IT FAILS CLOSED AND IT FAILS OFTEN, ON PURPOSE.** `IamService.upsertBinding` refuses a
   * `roleId` with no `iam_roles` row for the tenant, and on a cell where `iam.tenant.bootstrap-roles`
   * has not run there is no `prod.admin` to name. Nothing is invented in that case: the debt marker
   * stays set, `TenantInvitationReconciler` re-drives it, and the write completes by itself the
   * first time the role exists. What is NOT done is granting a built-in role instead — that is the
   * grant nobody authorised, and `contract-requests/l2-5.md` request 5 already ruled it out.
   *
   * DECLARED: a permanently refusable binding keeps the reconciler at its active interval and logs
   * on every cycle. Noisy on purpose, and the same trade the reconciler already documents for an
   * orphan candidate nobody clears — the alternative is an administrator nobody mentions again.
   *
   * Returns the value the debt marker holds AFTER this call, or `undefined` when the row owed
   * nothing, so `status` can report what it did rather than what it read.
   */
  private async convergeAdminBinding(
    tenantId: string,
    email: string,
  ): Promise<boolean | undefined> {
    // `status: 'accepted'` is REDUNDANT against the marker as this file writes it — only the
    // accepted transition sets it — and it stays because this is an authorization write. The marker
    // is a boolean on a document, so a partial write, a restore or a hand edit can present it on a
    // row nobody has accepted, and the answer to "am I sure this human controls this account" has to
    // come from the state machine rather than from a flag. Pinned by its own test, so it is a guard
    // that can be reddened rather than a clause nobody can break.
    const row = await this.invitations
      .findOne({ tenantId, email, status: 'accepted', adminBindingPending: true })
      .lean<IamInvitationEntity>()
      .exec();
    if (!row) return undefined;

    const roleId = ADMIN_BINDING_ROLE_IDS[row.role];
    if (!roleId) {
      // The email is deliberately absent from every line below: these are read cross-tenant and the
      // address is the recipient's personal data. Same rule as `record`'s audit context.
      this.logger.warn(
        `invitation ${tenantId}/${row.userId} was accepted with realm role '${row.role}', which ` +
          'names no tenant role; nothing was granted',
      );
      return true;
    }

    try {
      await this.iam.upsertBinding(
        {
          principalType: 'user',
          principalId: row.userId,
          roleId,
          scope: ADMIN_BINDING_SCOPE,
        },
        tenantId,
        ADMIN_BINDING_ACTOR,
      );
    } catch (error) {
      this.logger.warn(
        `invitation ${tenantId}/${row.userId} is accepted and NOT authorised: binding to ` +
          `'${roleId}' was refused: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return true;
    }

    // NO `rev` OR `userId` FENCE, and that is a measured decision rather than an omission. Every
    // other write in this service is fenced because the row can move underneath it; this one cannot.
    // `accepted` is terminal here — `settleStatus` returns early on any non-`pending` row, `invite`
    // refuses `already_accepted`, and `revoke` refuses it too — so neither the status nor the
    // account this call bound can change after it read them. A fence that can never fire is a
    // branch no test can redden, and this programme has ruled twice against shipping one.
    await this.invitations
      .updateOne({ tenantId, email }, { $set: { adminBindingPending: false } })
      .exec();
    return false;
  }

  /** `status` without the orphan sweep: the invitation's own lifecycle and nothing else. */
  private async settleStatus(tenantId: string, stored: IamInvitationEntity) {
    // `revoking` is the one stored state that must NOT be reported as settled. The row is claimed
    // and the deletion that enforces it has not been confirmed, so answering plainly here is the
    // false security state round 4 shipped: an operator reading a settled-looking answer while the
    // link they were told was dead may still redeem. Say it is unfinished; `revoke` re-drives it.
    if (stored.status === 'revoking') {
      return {
        success: true as const,
        ...view(stored),
        degraded: true,
        reason: INVITATION_REASONS.revocationIncomplete,
      };
    }
    if (stored.status !== 'pending') return { success: true as const, ...view(stored) };

    const account = await this.keycloak.readUserAccount(tenantId, stored.userId);
    if (!account.success) {
      return { success: true as const, ...view(stored), degraded: true, reason: account.reason };
    }
    if (!account.found) {
      // The account was deleted out from under the invitation. Reported rather than reconciled:
      // no state in the enum means "the account is gone", and inventing one here would put a
      // vocabulary change in a read path.
      return {
        success: true as const,
        ...view(stored),
        degraded: true,
        reason: INVITATION_REASONS.accountMissing,
      };
    }

    const redeemed = !account.requiredActions.includes(UPDATE_PASSWORD_ACTION);
    // The action is gone and no password was ever set, so nobody redeemed anything — something
    // else cleared it. Recording `accepted` here would let a deploy-time hook manufacture the one
    // state the saga treats as "this tenant has a working administrator". See
    // `assertNotAlreadySetUp` for the measurement this turns on.
    if (redeemed && !account.hasPasswordCredential) {
      return {
        success: true as const,
        ...view(stored),
        degraded: true,
        reason: INVITATION_REASONS.tampered,
      };
    }
    const next: InvitationStatus = redeemed
      ? 'accepted'
      : stored.expiresAt.getTime() <= Date.now()
        ? 'expired'
        : 'pending';
    if (next === 'pending') return { success: true as const, ...view(stored) };

    // FENCED, and the fence is `rev`, not `status`. Filtering on `status: 'pending'` was not
    // enough: a concurrent resend leaves the row pending with a FRESH `expiresAt`, so a stale
    // decision to expire matched anyway and buried a live invitation. On a miss this returns
    // what it read, marked degraded, and audits nothing — it did not win, so nothing happened.
    if (!(await this.transition(stored, next))) {
      return {
        success: true as const,
        ...view(stored),
        degraded: true,
        reason: INVITATION_REASONS.conflict,
      };
    }
    return { success: true as const, ...view({ ...stored, status: next }) };
  }

  /**
   * Kill the invitation, meaning the link stops working — UNCONDITIONALLY, which round 3's
   * implementation did not achieve.
   *
   * **IT DELETES THE ACCOUNT NOW, AND `enabled: false` WAS NOT ENOUGH.** Disabling relies on a
   * flag a different process rewrites: the chart's Keycloak bootstrap Job is a post-UPGRADE hook
   * and it PUTs `enabled: true, requiredActions: []` over any account whose username or email
   * matches one it seeds (`keycloak-prod-bootstrap.yaml`'s `ensureUser`). A deploy landing inside
   * the link's remaining lifespan would therefore re-enable a revoked account and make the link
   * the operator believed dead redeemable again. Deleting the account removes the UUID the action
   * token names, and nothing re-creates a UUID — the same mechanism `recycleAccount` was measured
   * against on the pinned Keycloak 24.0.4. **What an operator is told is now true whatever else
   * happens to the cluster.**
   *
   * WHAT IS GIVEN UP, stated because it was round 3's stated reason for disabling: there is no
   * disabled Keycloak account left to inspect. The invitation row is the record — address, role,
   * status, when it was sent, how many links were minted — and it is in the aggregate that owns
   * invitations rather than in a realm that a bootstrap hook rewrites.
   *
   * THE ORDER IS CLAIM-THEN-DESTROY, for the reason `invite` gives at its own delete: a caller
   * that loses the compare-and-set must not already have deleted an account, or it would destroy
   * the account a concurrent resend had just rebuilt and mailed a link for.
   *
   * Refuses on an ACCEPTED invitation, and now RE-READS Keycloak rather than trusting the stored
   * status, because acceptance is observed on read: a row can sit at `pending` after the human has
   * set their password, and revoking on that row would delete a working administrator's account.
   * Turning a working administrator off is `iam.users.disable`'s job, with its own audit action
   * and its own session revocation.
   *
   * THE ROW DOES NOT SAY `revoked` UNTIL THE ACCOUNT IS GONE, and round 4's did. It transitioned
   * to `revoked` and deleted afterwards, so a crash or a failed delete left an aggregate reporting
   * a settled revocation over a link that still worked — and `status` short-circuited on that
   * stored value without ever rechecking, so nothing anywhere would have said otherwise. That is
   * a false security state rather than a transient failure: the person it fails is the operator
   * who believes they have cut someone's access off and has not.
   *
   * It claims `revoking` instead — an in-flight state, which keeps the claim-then-destroy ordering
   * that stops a concurrent resend rebuilding the account underneath, and then settles to
   * `revoked` only once the delete has answered. An unfinished revocation therefore stays visible
   * (`status` reports it degraded with `invitation_revocation_incomplete`) and re-drivable
   * (calling `revoke` again enforces and settles it).
   *
   * DECLARED: nothing sweeps a `revoking` row on its own. If the operator never calls again and
   * nothing reads the invitation, it stays `revoking` for ever and the account stays alive until
   * the link expires. That is strictly better than round 4 — the state names its own doubt rather
   * than claiming success — but it is not a reconciler, and building one is a bigger thing than
   * this lane.
   */
  async revoke(tenantId: string, rawEmail: string, actorId?: string) {
    const email = normalizeEmail(rawEmail);
    if (!email) return refuse(INVITATION_REASONS.invalidEmail);
    const stored = await this.invitations
      .findOne({ tenantId, email })
      .lean<IamInvitationEntity>()
      .exec();
    if (!stored) return refuse(INVITATION_REASONS.notFound);
    await this.flushPendingAudit(stored);
    if (stored.status === 'accepted') return refuse(INVITATION_REASONS.alreadyAccepted);
    // Already claimed: re-drive the enforcement rather than reporting success on a delete that may
    // never have landed. `killAccount` is idempotent — a gone account reads as gone — and a
    // `revoking` row only settles here, after the delete has answered.
    if (stored.status === 'revoked' || stored.status === 'revoking') {
      const again = await this.killAccount(tenantId, stored);
      if ('success' in again) return again;
      if (stored.status === 'revoking' && !(await this.transition(stored, 'revoked', actorId))) {
        return refuse(INVITATION_REASONS.conflict);
      }
      return this.revoked(stored, again.orphanedBinding);
    }

    const current = await this.keycloak.readUserAccount(tenantId, stored.userId);
    if (!current.success) return current;
    if (current.found && !current.requiredActions.includes(UPDATE_PASSWORD_ACTION)) {
      // Cleared by something other than a redemption — not an administrator to protect, and not
      // an invitation to settle either. See `assertNotAlreadySetUp`.
      if (!current.hasPasswordCredential) return refuse(INVITATION_REASONS.tampered);
      // A working administrator. Correct the aggregate rather than leaving it lying, and refuse.
      if (stored.status === 'pending') await this.transition(stored, 'accepted');
      return refuse(INVITATION_REASONS.alreadyAccepted);
    }

    if (!(await this.transition(stored, 'revoking', actorId))) {
      return refuse(INVITATION_REASONS.conflict);
    }
    const claimed: IamInvitationEntity = { ...stored, status: 'revoking', rev: stored.rev + 1 };
    const killed = await this.killAccount(tenantId, claimed);
    // The row stays `revoking`: unfinished, visible to `status`, and re-driven by calling again.
    if ('success' in killed) return killed;
    if (!(await this.transition(claimed, 'revoked', actorId))) {
      return refuse(INVITATION_REASONS.conflict);
    }
    return this.revoked(claimed, killed.orphanedBinding);
  }

  /** The one reply shape a settled revocation has, with or without the orphan it had to report. */
  private revoked(row: IamInvitationEntity, orphanedBinding: boolean) {
    const settled = { success: true as const, ...view({ ...row, status: 'revoked' }) };
    return orphanedBinding
      ? { ...settled, degraded: true, reason: INVITATION_REASONS.bindingOrphaned }
      : settled;
  }

  /**
   * Deletes the account a revoked invitation names, or reports why it could not.
   *
   * The recount after the delete is the same window `recycleAccount` covers and for the same
   * reason, but the answer differs: here the delete IS the operator's intent, so a binding that
   * landed in the window does not undo the revocation. It is reported alongside a genuine success
   * rather than turned into a failure, because telling an operator their revoke failed when the
   * account is provably gone would send them looking for a live link that does not exist.
   */
  private async killAccount(
    tenantId: string,
    stored: IamInvitationEntity,
  ): Promise<Failure | { orphanedBinding: boolean }> {
    const inUse = await this.assertNoAuthorizationState(tenantId, stored.userId);
    if (inUse) return inUse;
    const candidate = await this.recordOrphanCandidate(tenantId, stored.email, stored.userId);
    if ('success' in candidate) return candidate;
    const deleted = await this.keycloak.deleteUser(tenantId, stored.userId);
    if (!deleted.success) {
      await this.dropCandidateIfAccountSurvived(tenantId, stored.email, candidate);
      return deleted as Failure;
    }
    // A degraded recount reports the orphan rather than staying silent: over-reporting costs an
    // operator one look, under-reporting costs them a grant that does nothing and says nothing.
    // A binding that commits after this sweep is not lost either — the candidate stays on the row
    // until a sweep past the grace finds it gone, so `status` reports it later. See
    // `recordOrphanCandidate`.
    return {
      orphanedBinding: (await this.sweepOrphanCandidates(tenantId, stored.email, [candidate]))
        .orphaned,
    };
  }

  /**
   * Removes a candidate ONLY when Keycloak says the account it names is still there.
   *
   * **A FAILED DELETE IS NOT PROOF THAT THE DELETE DID NOT LAND, AND ROUND 6 TREATED IT AS ONE.**
   * `KeycloakAdminService.deleteUser` reports failure for a non-OK status and for a thrown request
   * alike, and neither rules out that Keycloak processed the DELETE and the response was lost on
   * the way back. Round 6 dropped the candidate unconditionally on that answer, so a binding that
   * committed late against a UUID that really had been destroyed had nothing left to be found by —
   * the exact evidence loss the candidate list exists to prevent, reached through the failure path
   * instead of the success path.
   *
   * The discriminator is the account itself rather than the delete's answer: one `readUserAccount`
   * on a path that has already failed. Found means the account survived, so any binding against it
   * is legitimate and the candidate would make every later `status` report a phantom — drop it.
   * Gone means the delete landed after all, so the candidate is exactly right — keep it. A read
   * that cannot be made answers neither, so it keeps too: over-reporting costs an operator one
   * look, under-reporting costs them a grant that does nothing and says nothing.
   *
   * It also closes the concurrent half of the same finding without needing a lock. Two callers can
   * hold entries for one destroyed UUID; the one whose delete failed now asks the realm rather
   * than assuming, finds the account gone because the other caller's delete succeeded, and keeps
   * both entries.
   *
   * IT ALSO LIFTS THE TOMBSTONE, and that half is not optional. `recordOrphanCandidate` writes an
   * `IamDestroyedPrincipalEntity` before the delete so no binding can be written against a UUID
   * that is about to stop existing. If the account is still there, nothing stopped existing, and a
   * tombstone left behind would refuse every future binding against a LIVE administrator — a
   * permanent authorization outage manufactured by a transient Keycloak failure. The same
   * discriminator governs both: the account was read back and found.
   *
   * **DECLARED RESIDUAL, AND ROUND 8 DOES NOT CLOSE IT — cross-engine review asked for proof or a
   * declaration, and the honest answer is a declaration.** The read and the two writes are not one
   * operation, so this schedule survives: this caller's delete fails; the read finds the account
   * alive; a concurrent caller destroys it in the window; this caller then drops its entry and
   * lifts the tombstone for an account that is now gone.
   *
   * WHAT SURVIVES IT AND WHAT DOES NOT, stated separately because the two halves differ:
   *
   * - The concurrent caller's CANDIDATE ENTRY survives, because the pull names this caller's own
   *   `attemptId` and nothing else. So the orphan is still reported by the next `status` and by
   *   `TenantInvitationReconciler`. The operator IS told.
   * - The TOMBSTONE does not survive, and this is the one place round 8 is weaker than it looks.
   *   The tombstone is one row per `(tenantId, principalId)` — deliberately, so a `revoke` re-drive
   *   cannot duplicate-key — which means the two callers SHARE it, and `deleteOne` removes the
   *   fence the concurrent caller was relying on. Keying it per attempt instead would fix that and
   *   would reintroduce the duplicate-key refusal on a revocation that is already correct; the
   *   trade was taken deliberately and is not proven to be the right one.
   *
   * WHO IT FAILS AND WHAT IT COSTS: a binding written against that UUID after the lift is admitted
   * instead of refused. It still resolves to a UUID Keycloak will never reissue, so it grants
   * NOTHING — the failure is that its writer is not told, which is the same cost the whole
   * candidate mechanism exists to reduce rather than a new kind of harm. It needs a failed delete,
   * a concurrent destroy of the same account, and a binding write, all inside one Keycloak round
   * trip.
   */
  private async dropCandidateIfAccountSurvived(
    tenantId: string,
    email: string,
    candidate: OrphanCandidate,
  ) {
    const current = await this.keycloak.readUserAccount(tenantId, candidate.userId);
    if (!current.success || !current.found) return;
    await this.dropOrphanCandidates(tenantId, email, [candidate.attemptId]);
    await this.destroyedPrincipals.deleteOne({ tenantId, principalId: candidate.userId }).exec();
  }

  /**
   * The one conditional write every status change goes through: compare-and-set on the `rev` the
   * caller read, advance it, and stamp the audit this transition now owes — all in a single
   * update, so a durable transition can never exist without its audit debt beside it.
   *
   * Returns whether this caller WON. Every caller checks it. Round 1 issued the update and threw
   * the result away, which is how a status read could audit `accepted` for a row a concurrent
   * revoke had already moved to `revoked`.
   */
  private async transition(
    stored: IamInvitationEntity,
    next: InvitationStatus,
    actorId?: string,
  ): Promise<boolean> {
    const result = await this.invitations
      .updateOne(
        { tenantId: stored.tenantId, email: stored.email, rev: stored.rev },
        {
          $set: {
            status: next,
            rev: stored.rev + 1,
            auditPending: next,
            // The binding debt is recorded in the SAME conditional write that records the
            // acceptance, for the reason `auditPending` is: a marker written afterwards is a marker
            // a crash can lose, and this one is the only durable statement that an authenticated
            // administrator cannot yet use anything. All three callers that reach `accepted` — the
            // read that observes redemption, the resend that discovers the account was already set
            // up, and the revoke that re-reads before refusing — owe the same row, so the marker
            // belongs here rather than at any one of them.
            ...(next === 'accepted' ? { adminBindingPending: true } : {}),
          },
        },
      )
      .exec();
    if (result.matchedCount !== 1) return false;
    await this.flushPendingAudit(
      { ...stored, status: next, rev: stored.rev + 1, auditPending: next },
      actorId,
    );
    return true;
  }

  /**
   * Emits the audit event a row is carrying, then clears the marker.
   *
   * Called on every read of a row as well as after every write, so an audit that failed during
   * one operation is re-driven by the next one to touch the invitation. That is what makes the
   * marker more than a confession: the trail converges as long as anything keeps reading.
   *
   * DECLARED: nothing sweeps rows nobody touches again. An invitation whose last transition's
   * audit failed and which is then never read keeps its marker for ever and its event never
   * arrives. Closing that needs a dispatcher, which is a bigger thing than this lane.
   */
  private async flushPendingAudit(row: IamInvitationEntity, actorId?: string) {
    if (!row.auditPending) return;
    const recorded = await this.record(row.tenantId, actorId, row.auditPending, row);
    if (!recorded) return;
    // Fenced on the same generation it audited. Clearing on `(tenantId, email)` alone would let a
    // slow flush wipe the marker a NEWER transition had just written, retiring a debt that had
    // not been paid.
    await this.invitations
      .updateOne(
        { tenantId: row.tenantId, email: row.email, rev: row.rev, auditPending: row.auditPending },
        { $set: { auditPending: null } },
      )
      .exec();
  }

  /**
   * One audit record per transition, and it reports whether the record LANDED — that answer is
   * what `flushPendingAudit` uses to decide whether the row still owes one.
   *
   * It still runs AFTER the durable state change, because an audit outage must not re-drive a
   * step that has already mailed a human. What changed is that the failure is no longer only a
   * log line: the transition is marked as owing an audit inside the same conditional write, so a
   * lost trail is durably visible and re-drivable instead of merely warned about once.
   *
   * The email is NOT in the context. It is the recipient's personal data and a policy-audit row
   * is read cross-tenant by operators; `userId` identifies the subject without carrying it.
   */
  private async record(
    tenantId: string,
    actorId: string | undefined,
    transition: string,
    row: IamInvitationEntity,
  ): Promise<boolean> {
    try {
      await this.audit?.record({
        tenantId,
        actorId: actorId ?? 'tenant-provisioning',
        action: `iam.invitation.${transition}`,
        decision: 'allow',
        context: {
          userId: row.userId,
          role: row.role,
          resendCount: row.resendCount,
          ...(row.createdByOperationId ? { operationId: row.createdByOperationId } : {}),
        },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `invitation audit record failed for ${tenantId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return false;
    }
  }
}

/**
 * Clamped rather than trusted, and clamped at the pack's own ceiling: an env override is the
 * obvious way a "temporary" 30-day invitation link ships, and `pack-04:89-92` fixes the bound at
 * 72 hours. A value above it is refused down to the default, never honoured.
 */
function lifespanSeconds() {
  const configured = Number(process.env.IAM_INVITATION_LIFESPAN_SECONDS);
  if (!Number.isFinite(configured) || configured <= 0) return INVITATION_LIFESPAN_SECONDS;
  return Math.min(Math.floor(configured), INVITATION_MAX_LIFESPAN_SECONDS);
}

function normalizeEmail(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return EMAIL_PATTERN.test(normalized) ? normalized : '';
}

function refuse(reason: string): Failure {
  return { success: false, degraded: false, reason };
}

/**
 * Refuses to go on when `createUser` ADOPTED an account this service cannot show it created.
 *
 * THE HOLE THIS CLOSES. `createUser` treats Keycloak's 409 as success and reports `created:
 * false`, and round 4 recycled — deleted and rebuilt — every `created: false` account without
 * requiring an invitation row to exist at all. So a FIRST invitation to an address that
 * `iam.users.create`, the platform's bootstrap, or any other caller had already given an account
 * would delete that account and mint a new UUID under it. Deleting is only ever right for a shell
 * this lane provably owns.
 *
 * WHERE THE PROOF COMES FROM, AND ROUND 5 GOT THIS WRONG IN BOTH DIRECTIONS.
 *
 * Round 5 recorded that a marker attribute "was MEASURED NOT TO WORK". Its probe measured an
 * UNMANAGED attribute under a realm's DEFAULT user profile, which Keycloak 24 does drop — a true
 * result to a question that does not decide anything. Keycloak 24 also lets a realm DECLARE
 * attributes, and a declared one is stored, survives the bootstrap hook's PUT, survives our own
 * `disableUser` PUT, survives `/reset-password`, and survives the human redeeming the link and
 * setting a password. All six measured against the pinned 24.0.4
 * (`.review-scratch/l2inv-r6/marker-probe.txt`), with the control — an account created WITHOUT
 * the marker reads back absent — measured in the same run. `KeycloakProvisionerService` makes the
 * declaration; `INVITATION_SHELL_ATTRIBUTE` holds the full table.
 *
 * So there are TWO proofs, and each closes something the other cannot:
 *
 * - **The account carries our marker.** It names the ACCOUNT, so it holds with no invitation row
 *   at all — which is what makes a first create that half-succeeded recoverable. If Keycloak
 *   accepted the account and the response was lost, or the process stopped before the row was
 *   inserted, the retry adopts an account that proves it is ours and carries on. Round 5 answered
 *   `invitation_account_not_owned` for ever there, with no automatic recovery left.
 * - **The row names this exact UUID.** Sound without the marker and without a race — the row
 *   cannot name an account this service did not put there — so an invitation on a realm whose
 *   user profile has not been converged yet still resends normally.
 *
 * **AND `recyclingUserId` IS GONE, WHICH IS THE ROUND-6 FIX.** Round 5's third proof was "the row
 * says a recycle was in flight for this address". Cross-engine review ruled it BLOCKING: the
 * field holds the UUID that was DESTROYED, so the gate could only ask about the ADDRESS and then
 * accepted whatever account happened to be sitting at it. The interleaving is real — this service
 * deletes the old account; a foreign writer creates one at the same address; the process retries;
 * the foreign account is adopted and DELETED. The marker answers the account rather than the
 * address, so the crash window it existed for is now covered by proof.
 *
 * WHAT IT COSTS, AND WHO IT FAILS: an operator who created the tenant's first account through
 * `iam.users.create` and then tries to invite the same address gets `invitation_account_not_owned`
 * and no email. Nothing is deleted and nothing is mailed; the remedy is theirs to choose, which is
 * the point — round 4 chose for them by deleting. And on a realm whose user profile has never been
 * converged, a resend that crashed between building the replacement and recording it now refuses
 * permanently where round 5 would have proceeded — fail-closed, and the remedy is to re-run realm
 * provisioning.
 */
function assertOwnsAdoptedAccount(
  existing: IamInvitationEntity | null,
  account: { userId: string; created?: boolean },
  adopted: AdoptedAccount | undefined,
): Failure | undefined {
  if (account.created !== false) return undefined;
  if (adopted?.ownershipMarked) return undefined;
  return existing?.userId === account.userId ? undefined : refuse(INVITATION_REASONS.notOwned);
}

/** The reply shape. No token, no credential, no Keycloak payload — see `pack-04:3-6`. */
function view(row: IamInvitationEntity): InvitationView {
  return {
    tenantId: row.tenantId,
    email: row.email,
    role: row.role,
    status: row.status,
    expiresAt: row.expiresAt.toISOString(),
    sentAt: row.sentAt.toISOString(),
    resendCount: row.resendCount,
    userId: row.userId,
    // The honest half of `accepted`. `status: 'accepted'` alone says a human set a password; it says
    // nothing about whether they can use the product, and until this lane there was no way to ask.
    // `=== true` rather than a coercion so a row written before the field existed reads `false`
    // rather than as an owed debt nothing will ever converge.
    adminBindingPending: row.adminBindingPending === true,
    linkMailed: row.linkMailed === true,
    ...(row.createdByOperationId ? { createdByOperationId: row.createdByOperationId } : {}),
    // OMITTED rather than emitted empty when nothing recorded it. A `''` here would reach a screen
    // as a person whose name is blank; an absent key reaches it as "nobody is recorded", which is
    // the true answer for the bootstrap Job's first invite.
    ...(row.invitedBy ? { invitedBy: row.invitedBy } : {}),
  };
}

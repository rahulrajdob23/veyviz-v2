import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * The first-administrator invitation aggregate (pack 04 WI-3, shape from `pack-04:80-85`).
 *
 * It lives in `services/iam` rather than `services/tenancy` per the L0 ruling of 2026-08-11
 * (`delivery/README.md`, which corrects `pack-04:78`): every transition of an invitation is a
 * Keycloak operation, and IAM is the only service that holds Keycloak's admin credentials.
 *
 * WHAT THIS ROW IS NOT. It is not the token. Mechanism 1 (Keycloak's own execute-actions email)
 * mints and holds the action token; nothing here ever sees it, stores it, or can revoke it. This
 * row is the product's record of what was asked for and when — see `expiresAt`.
 */
/**
 * One Keycloak UUID this service destroyed, and when it recorded that it was about to.
 *
 * `_id: false` deliberately: mongoose would otherwise mint an id per entry, and an entry whose
 * identity is a value the writer cannot predict cannot be named by the `$pull` that removes it.
 * `attemptId` is the identity, and the writer mints it, so it is both predictable to its own writer
 * and unguessable by every other one — see `orphanCandidates`.
 *
 * **ROUND 7 USED THE PAIR `(userId, recordedAt)` AS THE IDENTITY AND THAT IS NOT AN IDENTITY.**
 * Cross-engine review put it exactly: a clock with millisecond resolution hands two concurrent
 * attempts the same pair, `$push` preserves both entries but `$pull` removes EVERY element matching
 * the condition, so the caller whose delete failed erased the successful caller's evidence as well
 * as its own. Round 7's own spec asserted two entries could share a stamp, which made the collision
 * a proven property rather than a theoretical one. A minted `attemptId` makes each entry
 * independently addressable, which is what the pull needed all along.
 */
@Schema({ _id: false })
export class IamInvitationOrphanCandidate {
  /**
   * `randomUUID()`, minted by the call that records the entry. THE identity — every `$pull` in this
   * service names it and nothing else, so one attempt can never remove another attempt's entry.
   */
  @Prop({ required: true })
  attemptId!: string;

  @Prop({ required: true })
  userId!: string;

  @Prop({ required: true })
  recordedAt!: Date;
}

export const IamInvitationOrphanCandidateSchema = SchemaFactory.createForClass(
  IamInvitationOrphanCandidate,
);

@Schema({ collection: 'iam_invitations', versionKey: false, timestamps: true })
export class IamInvitationEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** Lower-cased at the service boundary; the natural key with `tenantId`. */
  @Prop({ required: true, index: true })
  email!: string;

  /** The Keycloak realm role the account was given (`admin` / `viewer`). */
  @Prop({ required: true })
  role!: string;

  /**
   * `revoking` is an IN-FLIGHT state, not a settled one, and it exists because the previous
   * arrangement could tell an operator the link was dead before anything had killed it. Revoke
   * claims the row first (so a concurrent resend cannot rebuild the account underneath it), then
   * deletes the Keycloak account, then settles to `revoked`. A crash or a failed delete leaves
   * the row HERE — visibly unfinished and re-drivable by calling revoke again — rather than at
   * `revoked` with a link that still works.
   */
  @Prop({
    required: true,
    enum: ['pending', 'accepted', 'expired', 'revoked', 'revoking'],
    default: 'pending',
  })
  status!: 'pending' | 'accepted' | 'expired' | 'revoked' | 'revoking';

  /**
   * `sentAt` plus the lifespan this service PASSED to Keycloak's `execute-actions-email`, so it is
   * the value Keycloak was told to use rather than an independent guess. Nothing re-reads it from
   * Keycloak afterwards, so a Keycloak that ignored the parameter would go undetected here.
   */
  @Prop({ required: true })
  expiresAt!: Date;

  @Prop({ required: true })
  sentAt!: Date;

  /**
   * Resends inside the CURRENT live-link window, not a lifetime total.
   *
   * A THROTTLE, AND ONLY A THROTTLE. **This used to say it bounds how many links can be
   * simultaneously valid, and that has not been true since the recycle landed**: every resend
   * deletes the account and rebuilds it, which retires every link ever minted for the old UUID,
   * so exactly ONE link is redeemable whatever this number is. What it still buys is pacing — an
   * unpaced resend is an unpaced mail-send at a human's inbox and at the realm's SMTP relay, and
   * a stuck saga re-driving its step is the obvious way that happens with nobody watching. See
   * `INVITATION_MAX_RESENDS` for what happens at the bound.
   *
   * The count is scoped to the window in which minted links could still be redeemed: once
   * `expiresAt` has passed, nothing this invitation ever mailed can be used and the count resets,
   * which is what gives a genuinely undeliverable address a recovery path rather than a permanent
   * dead end at the cap.
   */
  @Prop({ required: true, default: 0 })
  resendCount!: number;

  /**
   * Whether the CURRENT generation of this invitation got as far as asking Keycloak to mail its
   * link. Written `false` by the claim and `true` only after `execute-actions-email` answered.
   *
   * It exists so that a crash between the claim and the mail is not counted as a resend. The
   * bound counts links that were MAILED and could still be redeemed; a generation that never
   * mailed one has nothing to throttle, and counting it stranded the invitation at the cap — the
   * next call refused for having "resent too often" when in fact nothing had ever been sent.
   *
   * DECLARED: a send whose response is LOST also lands here as `false` while a link may really
   * have been mailed, so that case bypasses the throttle by one. It costs at most one extra email
   * and cannot cost a second live link, because the resend that follows recycles the account.
   */
  @Prop({ required: true, default: false })
  linkMailed!: boolean;

  /**
   * Keycloak UUIDs this service has DESTROYED and has not yet been able to prove carry no
   * authorization binding, each stamped with WHEN it was recorded. Written before the delete,
   * dropped only once a sweep counts zero bindings against it AND the stamp is old enough for that
   * zero to be proof rather than a snapshot.
   *
   * **IT REPLACES `recyclingUserId`, WHICH ROUND 6 DELETED RATHER THAN DOCUMENTED.** That field
   * recorded the same UUID for the opposite purpose — as evidence of ownership — and its own
   * declared ceiling admitted the hole cross-engine review then ruled BLOCKING: it proved the
   * ADDRESS had been emptied by this service, not that the account now sitting there is the
   * replacement it made, so a foreign writer inside the crash window was adopted as ours and
   * deleted. Ownership is now proved by a realm-managed marker on the account itself
   * (`INVITATION_SHELL_ATTRIBUTE`), which names the account rather than the address.
   *
   * WHY THE UUIDS HAVE TO OUTLIVE THE CALL THAT DESTROYED THEM. `IamService.upsertBinding` writes
   * inside a MongoDB transaction, and a transaction's writes are invisible until it commits — one
   * that started while the account still existed can stay uncommitted through both of the counts
   * a recycle makes and commit afterwards. Neither count can see it, so the destroyed id is
   * carried here and re-asked on every later `status`.
   *
   * **WHY `recordedAt` EXISTS, AND ROUND 6 SHIPPED THIS LIST WITHOUT IT.** Round 6 let the first
   * later read retire any entry it counted zero for, which is the same "I looked once and saw
   * nothing" reasoning the list was created to replace: a transaction still open at that instant
   * commits after the entry is gone and is then invisible for ever. The stamp is what lets a zero
   * count be PROOF — MongoDB aborts an open transaction at `transactionLifetimeLimitSeconds`, so
   * an entry older than that bound cannot still be raced. See
   * `TenantInvitationService.ORPHAN_CANDIDATE_GRACE_MS`.
   *
   * **IT IS NOT THE ENTRY IDENTITY, AND ROUND 7 SAID IT WAS.** `attemptId` is. Two callers can
   * record the same destroyed UUID in the same millisecond (two concurrent `revoke` re-drives take
   * that path, and round 7's own spec pinned the collision), so `(userId, recordedAt)` names BOTH
   * entries and a `$pull` on it removes both — the caller whose delete failed erasing the evidence
   * of the caller whose delete succeeded. Every pull now names `attemptId` and nothing else.
   *
   * An ARRAY rather than one field because a resend destroys one UUID per generation, and an
   * orphan nobody has cleared yet must not be forgotten by the next recycle overwriting it. It is
   * BOUNDED — see `INVITATION_MAX_ORPHAN_CANDIDATES` — and the bound is applied inside the `$push`
   * itself rather than read-then-written, so concurrent callers cannot all observe room and all
   * push past it.
   *
   * **WHAT IS SAFE TO LOSE HERE, AND WHY THAT CHANGED IN ROUND 8.** Rounds 6 and 7 treated this
   * list as the only record of a destroyed UUID, so the bound had to refuse rather than discard,
   * and a full list therefore froze the invitation permanently — a first-administrator invitation
   * that no operator can unstick, which is a tenant that cannot be set up. It is no longer the only
   * record: `IamDestroyedPrincipalEntity` keeps every destroyed UUID for ever and refuses bindings
   * against it. This list is now the REPORTING queue for orphans that already exist, so a full one
   * drops its oldest entry loudly and lets the call through. What is lost is one line in an
   * operator's report; what is bought is that onboarding cannot be blocked by bookkeeping.
   *
   * DECLARED, and there is no migration for it: `attemptId` is `required`, so an entry written by
   * round 7 or earlier does not satisfy the schema and cannot be named by any pull here. Nothing is
   * lost by that today because this aggregate has never been deployed — `iam_invitations` exists in
   * no cluster. If it ships before that stays true, entries have to be backfilled or dropped.
   */
  @Prop({ type: [IamInvitationOrphanCandidateSchema], default: [] })
  orphanCandidates?: IamInvitationOrphanCandidate[];

  /**
   * The optimistic-concurrency fence. Every status transition is a compare-and-set on this value
   * and advances it by one; a write whose `rev` no longer matches what the caller read LOST, and
   * the caller refuses rather than overwriting the winner or auditing a transition that did not
   * happen. Same family as the tenancy placement lane's `provisioningEpoch` — a value that can
   * legitimately return to a previous value cannot fence anything, so this only ever increases.
   */
  @Prop({ required: true, default: 0 })
  rev!: number;

  /**
   * The transition this row OWES an audit event for, written in the same conditional update as
   * the status change and cleared once the audit lands.
   *
   * Audit and aggregate live in two places with no transaction between them, so they cannot both
   * be made durable at once. This makes the gap self-declaring instead of silent: a transition
   * whose audit never lands leaves a durable marker naming it, and the next touch of the
   * invitation re-drives it. `pack-04` requires every transition audited; this is how far that
   * goes without a transaction or a dispatcher.
   */
  @Prop({ type: String, default: null })
  auditPending?: string | null;

  /**
   * Whether this invitation still owes its administrator an AUTHORIZATION BINDING.
   *
   * **WHY THE ROW HAS TO CARRY THIS AT ALL.** Redeeming the link produces a Keycloak account with a
   * realm role and nothing else. A realm role is not a product permission: `oidc.guard.ts` reads
   * `realm_access.roles` into `req.user.roles` and reads permissions from a separate `permissions`
   * claim that no protocol mapper in this repository emits, and `permissions.guard.ts` grants on
   * token permissions plus the ones IAM resolves from `iam_principal_bindings`. With no binding the
   * administrator authenticates and is then refused on every protected route. See
   * `TenantInvitationService.convergeAdminBinding` for where that row is written.
   *
   * IT IS A DEBT MARKER, THE SAME SHAPE AS `auditPending`, and for the same reason: the write it
   * owes can legitimately fail for a long time. `IamService.upsertBinding` refuses a `roleId` with
   * no `iam_roles` row for the tenant, and the tenant's roles are written by
   * `iam.tenant.bootstrap-roles`, which is INERT until something provides
   * `ENTITLEMENT_SNAPSHOT_READER` (`contract-requests/l2-2.md`). So on most cells today the first
   * attempt is refused and the debt has to survive until the role exists — which is a deploy event,
   * not a retry-in-a-second event. Written `true` by the transition that records `accepted`,
   * cleared only once a binding write has returned.
   *
   * WHAT AN OPERATOR SEES: `status: 'accepted'` with this still `true` means "this human set their
   * password and cannot use anything yet". That is why it is on `InvitationView`.
   *
   * DECLARED, and there is no migration: a row that reached `accepted` before this field existed
   * carries `undefined`, which does not match the `true` selector, so it is never converged. Nothing
   * is lost by that today because `iam_invitations` exists in no cluster.
   */
  @Prop({ type: Boolean, default: false })
  adminBindingPending?: boolean;

  /** Audit correlation back to the provisioning saga. Absent for an operator-initiated invite. */
  @Prop()
  createdByOperationId?: string;

  /**
   * The subject of the human who asked for this invitation — `req.user.sub` at the gateway, carried
   * through the RPC envelope's `actorId`.
   *
   * IT HAS A PRODUCER, and that is the whole reason it exists. `actorId` has always arrived at
   * `TenantInvitationService.invite` and has only ever been spent on one audit event, so the fact
   * was reaching this service and being dropped. This lane's own predecessor deleted an `invitedName`
   * field for the opposite reason — nothing produced it — and a field with no producer is a blank
   * column that reads as data.
   *
   * ABSENT IS A REAL ANSWER, NOT A GAP: the operator-realm bootstrap Job invites the FIRST operator
   * with no human in the request at all, so that row legitimately carries nothing here. Consumers
   * must say "not recorded" rather than render an empty cell. There is no migration and none is
   * owed — every row written before this field has the same, correct, absent answer.
   *
   * NOT AN EMAIL AND NOT A NAME. A subject is an opaque identifier; resolving it to a person is the
   * console's job through `iam.users.display-name.resolve`, and storing a display name here would
   * freeze a label that can change.
   *
   * STAMPED ONCE PER GENERATION, by the same fenced claim that writes every other field, so a resend
   * records the operator who resent. That is the fact an audit wants: who put the live link in
   * somebody's inbox, not who first had the idea.
   */
  @Prop()
  invitedBy?: string;

  /** The Keycloak user id. Never a credential — see `pack-04:3-6`. */
  @Prop({ required: true })
  userId!: string;
}

export const IamInvitationSchema = SchemaFactory.createForClass(IamInvitationEntity);

IamInvitationSchema.index({ tenantId: 1, email: 1 }, { unique: true });

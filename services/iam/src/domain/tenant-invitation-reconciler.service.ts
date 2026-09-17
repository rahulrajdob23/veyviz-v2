import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process.
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import type { Model } from 'mongoose';
import { IamInvitationEntity } from '../models/iam-invitation.model';
import { TenantInvitationService } from './tenant-invitation.service';

/** How many rows one cycle converges. Matches the outbox dispatcher's own per-pump bound. */
export const RECONCILER_BATCH = 25;

/**
 * Drives the reads `TenantInvitationService` converges on, so that a row nobody looks at again
 * still converges.
 *
 * **A FOURTH DEBT ARRIVED WITH THE ADMINISTRATOR BINDING, AND IT IS THE ONE THIS POLLER EXISTS
 * FOR.** The other three are owed because a call failed and a retry fixes it. `adminBindingPending`
 * is owed because the tenant has no `prod.admin` role yet, which is cleared by a deploy or by
 * `iam.tenant.bootstrap-roles`, and NOTHING reads a settled invitation again on its own — so
 * without this poller an accepted administrator would stay locked out of the product for ever after
 * the role appeared. `status()` already converges it; this finds the rows.
 *
 * **WHY IT IS ONE RECONCILER AND NOT THREE.** This service has three read-driven convergences and
 * every round since round 5 has declared all three as the same ceiling: an unsent audit event
 * (`flushPendingAudit`), an unreported orphan candidate (`sweepOrphanCandidates`), and a `revoking`
 * row whose delete never landed (`revoke`). Cross-engine review ruled that shared scope is not a
 * reason to close none of them, and it is right — but it is a reason not to build three pollers.
 * `status()` already flushes the audit and sweeps the candidates on every read, and `revoke()`
 * already re-drives an unfinished revocation, so the whole of this class is: find the rows that owe
 * one of those three things, and call the method that already does it.
 *
 * NOTHING NEW IS IMPLEMENTED HERE ON PURPOSE. A reconciler that reimplemented the sweep would be a
 * second copy of the rule, and this programme has been burned twice by a second thinner copy of a
 * write path. If a convergence is wrong, it is wrong in one place.
 *
 * THE SELECTION IS THE WHOLE DESIGN. It reads only rows that are actually owed something —
 * `auditPending` set, `status: 'revoking'`, at least one orphan candidate, an unwritten
 * administrator binding, or a `pending` invitation whose acceptance nobody has looked for yet.
 *
 * **THAT LAST CLAUSE IS NEW, AND ITS ABSENCE WAS THE WHOLE OF A LIVE DEFECT RATHER THAN A MISSED
 * OPTIMISATION.** This header used to end with "and no Keycloak call is made for a `pending`
 * invitation that is simply waiting for a human", stated as a virtue. Measured on staging on
 * 2026-08-17, tenant `manga`: the human accepted the invitation, set their password, authenticated
 * against Keycloak, and `iam_principal_bindings` held ZERO rows for the tenant. The chain is
 * arithmetic once laid out:
 *
 *  - `adminBindingPending` is written by exactly one place, the `accepted` transition in
 *    `TenantInvitationService.transition`. It is the fourth clause's trigger, so that clause can
 *    only ever fire for a row somebody has ALREADY observed accepting.
 *  - Acceptance is observed by exactly one place, `TenantInvitationService.status`. Keycloak calls
 *    nothing back; there is no event, no webhook, nothing (see that class's header).
 *  - The only caller of `status` in the deployed customer path is the tenancy saga's `activate`
 *    step, and `activate` runs after `verify`, which parks for ever on every cell because
 *    `TENANCY_VERIFICATION_BASE_URL` is supplied by no chart.
 *
 * So the row stays `pending` for ever, the fourth clause never matches the row it was written for,
 * and the marker that exists to say "this human cannot use anything yet" is never set on the human
 * it describes. **The four selectors were a closed loop with no entrance.** Selecting `pending`
 * opens it: `status` is the call that both observes the acceptance and converges the binding, in
 * that order, inside one invocation.
 *
 * **IT REPAIRS THE ROWS THAT ARE ALREADY BROKEN, and that is not a side effect — it is why this is
 * the trigger rather than either alternative.** A row stuck `pending` since provisioning is
 * indistinguishable from one created a second ago, so the first cycle after this ships converges
 * every administrator who has been locked out since their tenant was created. No migration, no
 * backfill script, no operator action, nothing for anybody to remember to run.
 *
 * **WHY NOT AT DISPATCH, AND WHY NOT AT FIRST SIGN-IN.** Both were considered and both leave a hole
 * this does not:
 *
 *  - At dispatch: `convergeAdminBinding`'s header already measured it. Every resend DELETES the
 *    Keycloak account and mints a fresh UUID (`recycleAccount`), so a binding written at invite
 *    time names an id Keycloak will never reissue — and it authorises an account nobody has yet
 *    proved they control.
 *  - At first sign-in: it heals only whoever signs in, and it puts a Keycloak read and a Mongo
 *    write inside the gateway's guard chain for every request from any principal that resolves no
 *    permissions — which a legitimately unprivileged viewer does on every request they ever make.
 *  - The shape this deliberately does NOT copy is the platform operator's. That path fixed the
 *    identical defect by calling `status` straight from the bootstrap Job
 *    (`operator-realm-bootstrap.service.ts:ensureInvitation`), which works only when a human
 *    re-runs a deploy. It is the same call; what makes this one hole-free is that it runs on our
 *    clock and needs no external event at all.
 *
 * **A STILL-`pending` ROW IS SWEPT BUT IS NOT COUNTED AS WORK, AND THAT SPLIT IS WHAT MAKES THE
 * CLAUSE AFFORDABLE.** Round 1 of this lane counted it, and a review measured what that cost: a page
 * of 25 pending rows pins `startAdaptivePoller` at its 5-second active interval for as long as any
 * invitation is unredeemed — which in normal operation is always — at three Keycloak round trips per
 * row per cycle, one of them a full `admin-cli` password grant. That is ~17,000 administrator sign-ins
 * a day per unredeemed invitation per replica, against the same Keycloak that serves customer
 * sign-in. Two changes fix it and neither weakens the repair:
 *
 *  - `reconcileOnce` reports work only for the four RETRY debts. The fifth clause is a WATCH, not a
 *    debt: nothing here can clear it, only the human can, so keeping the poller hot to re-ask is
 *    spend with no event behind it. Repair latency becomes one idle interval — 60 s instead of 5 s —
 *    for an administrator who has been locked out for days. The rows are still converged on the very
 *    cycle they are read; only the interval changes.
 *  - `KeycloakAdminService` now caches the admin token for its lifetime less a skew, so the grant is
 *    once per cycle rather than once per row. That is the half that had to be fixed at the source:
 *    every one of that class's twelve callers opened with its own password grant.
 *
 * TWO ROWS STILL CHURN FOR EVER, and the second was missed by round 1's declaration:
 *
 *  1. A `pending` row whose Keycloak account was deleted out of band. `settleStatus` reports
 *     `account_missing` and cannot transition it.
 *  2. A `pending` row that Keycloak says is redeemed with NO password credential — `settleStatus`
 *     returns `invitation_account_tampered` from a branch taken BEFORE `next` is computed, so such a
 *     row can never reach `expired` either. It is reachable without anybody misbehaving: the chart's
 *     Keycloak bootstrap Job PUTs `requiredActions: []` over any account whose email matches one it
 *     seeds (measured at `KeycloakAdminService.disableUser`'s neighbours, and the same mechanism
 *     `revoke`'s header records).
 *
 * Both now cost one warn line and three Keycloak calls per IDLE interval rather than per active one,
 * which is the whole of what the split above buys them. Neither is silenced: a row nobody can settle
 * is exactly the row an operator should keep being told about.
 *
 * **WHAT IT DOES NOT COVER, and both are real:**
 *
 * 1. **It converges rows, so it cannot see a link with no row.** The one case this service has that
 *    produces a live Keycloak link outside the state machine is an `execute-actions-email` whose
 *    response was lost before any row existed — which is precisely why `invite` writes the row
 *    BEFORE the mail (see that method's header). Every schedule that reaches a mailed link through
 *    the current code leaves a row behind, so this is a residual of a path the ordering already
 *    closed rather than an open one; it reopens the moment anybody reverses that order.
 * 2. **It does not repair an orphaned binding, it reports one.** An orphan candidate that stays
 *    bound is logged on every cycle and never cleared, because moving somebody's authorization to a
 *    different identity is not this lane's decision to take silently (see
 *    `assertNoAuthorizationState`). The operator still has to act; what changed is that they are
 *    told without having to read the invitation first. It also means a permanently bound candidate
 *    produces a warn line every idle interval for ever — noisy on purpose, since the alternative is
 *    an authorization grant nobody mentions again.
 *
 * **IT SWEEPS RATHER THAN RE-READING THE SAME PAGE, AND AN UNSORTED `limit(25)` WAS HEAD-OF-LINE
 * STARVATION.** Cross-engine review rated it low on the grounds that nothing is lost, and that is
 * true of the markers; it is not true of the humans. `upsertBinding` refuses a `roleId` with no
 * `iam_roles` row, and `iam.tenant.bootstrap-roles` is inert until something provides
 * `ENTITLEMENT_SNAPSHOT_READER` — so on every cell today **every** owed row is unsatisfiable, and an
 * unsorted page of 25 permanently refusable rows is the page this reconciler would re-read for ever.
 * The twenty-sixth customer's administrator would never be converged even after the role appeared.
 * That is the NORMAL case at rollout, not an edge case.
 *
 * The sweep is a keyset scan over `_id` — sorted, resumed from where the last cycle stopped, and
 * back to the head when a page comes back short. It needs no new field, no new index (`_id` is the
 * default one) and no write, and it makes the fairness bound arithmetic rather than probabilistic:
 * **every owed row is visited within `ceil(owed / RECONCILER_BATCH) + 1` cycles**, whatever the
 * rows ahead of it do. `_id` is stable and unique, so no row can be skipped or seen twice inside
 * one pass.
 *
 * DECLARED, not covered by any test here: every IAM replica runs its own copy, so N pods converge
 * the same row N times, and each keeps its own cursor — they sweep the same queue out of phase,
 * which spreads load rather than concentrating it. Every path they drive is compare-and-set fenced,
 * so the losers refuse with `invitation_state_changed` and change nothing — the cost is duplicated
 * Keycloak reads, not a wrong answer. The start jitter spreads the cycles; nothing leases the row.
 * The cursor is in memory, so a restart resumes the sweep from the beginning; that costs a repeated
 * page, never a skipped one.
 */
@Injectable()
export class TenantInvitationReconciler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TenantInvitationReconciler.name);
  private poller?: AdaptivePoller;
  private running = false;
  /**
   * Where the last cycle stopped. `undefined` means "start at the beginning of the queue" — both on
   * the first cycle and after a page came back short, which is what makes the sweep wrap.
   */
  private cursor?: unknown;

  constructor(
    @InjectModel(IamInvitationEntity.name)
    private readonly invitations: Model<IamInvitationEntity>,
    private readonly invitationService: TenantInvitationService,
  ) {}

  onModuleInit() {
    this.poller = startAdaptivePoller({ activeIntervalMs: 5_000, maxIdleIntervalMs: 60_000 }, () =>
      this.reconcileOnce(),
    );
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /**
   * One cycle. Returns whether it found work, which is what makes the poller speed up or back off.
   *
   * Public so the suite can drive exactly one cycle rather than waiting on a timer — a test that
   * slept would be a test of `setTimeout`.
   */
  async reconcileOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      const owed = await this.page(this.cursor);
      // A page shorter than the batch is the END of the queue, so the next cycle starts again from
      // the head. That is the whole of the wrap, and it is deliberately not a re-query in the same
      // cycle: a partial last page costs one adaptive-poller backoff tick and nothing else, and the
      // fairness bound below is unaffected by it. A branch that re-asked here would be five lines
      // and an extra query to avoid one backoff, and no honest test could redden it.
      this.cursor =
        owed.length === RECONCILER_BATCH
          ? (owed[owed.length - 1] as { _id?: unknown })._id
          : undefined;
      for (const row of owed) await this.converge(row);
      // WORK MEANS A RETRY DEBT, NOT A ROW THAT WAS READ. Every row above has already been converged
      // by the time this returns; what this answer decides is only whether the poller stays at its
      // 5-second interval or backs off to 60. The four original debts are owed because a call FAILED
      // and will succeed on a retry, so re-asking soon is spend with an event behind it. A row that is
      // merely still `pending` is owed nothing by us — only the human can clear it — so counting it
      // held the poller hot for the entire 24-hour lifespan of every unredeemed invitation. See the
      // class header for the measurement. `status !== 'pending'` also covers `adminBindingPending`,
      // which is only ever set on an `accepted` row; `auditPending` and `orphanCandidates` are named
      // explicitly because both DO occur on a pending row — `invite` writes `auditPending: 'sent'` on
      // the row it claims — and collapsing them into the status test would have slowed a retry that
      // trunk already ran at five seconds.
      return owed.some(
        (row) =>
          row.status !== 'pending' ||
          row.auditPending != null ||
          (row.orphanCandidates?.length ?? 0) > 0,
      );
    } catch (error) {
      // A failed cycle is the poller's idle signal, so it backs off rather than hammering a broken
      // dependency. Nothing is lost: the rows still owe what they owed and the next cycle re-reads.
      this.logger.warn(`invitation reconcile cycle failed: ${message(error)}`);
      return false;
    } finally {
      this.running = false;
    }
  }

  /**
   * One page of owed rows, in `_id` order, starting strictly after `after`.
   *
   * The selection is unchanged and is still the whole design: only rows that are actually owed
   * something. What is new is the ORDER and the resume point — see the class header for why an
   * unsorted page was starvation rather than a cosmetic defect.
   */
  private page(after: unknown) {
    return this.invitations
      .find({
        ...(after === undefined ? {} : { _id: { $gt: after } }),
        $or: [
          { auditPending: { $ne: null } },
          { status: 'revoking' },
          { 'orphanCandidates.0': { $exists: true } },
          // The fourth debt, and the one whose clearing event is furthest away. The others are
          // owed because a call failed and will succeed on a retry; this one is owed because the
          // tenant has no `prod.admin` role yet, and that arrives with a DEPLOY or with a saga
          // step, not with a retry. Nothing reads an accepted invitation again on its own, so
          // without this selector the administrator stays unauthorised for ever after the role
          // appears — see `TenantInvitationService.convergeAdminBinding`.
          { adminBindingPending: true },
          // THE FIFTH, AND THE ONE THAT LETS THE FOURTH EVER FIRE. `adminBindingPending` is set by
          // the `accepted` transition, acceptance is observed only by `status`, and nothing in the
          // deployed customer path calls `status` — so the four clauses above were a closed loop
          // with no entrance and the administrator of every customer stayed bound to nothing. See
          // the class header for the measurement. `status` is deliberately the SAME call the other
          // clauses use: it observes the acceptance and converges the binding in one invocation,
          // and a row that settles either way leaves this selector by itself.
          { status: 'pending' },
        ],
      })
      .sort({ _id: 1 })
      .limit(RECONCILER_BATCH)
      .lean<IamInvitationEntity[]>()
      .exec();
  }

  /**
   * `revoke` for a claimed revocation, `status` for everything else, and nothing else at all.
   *
   * `revoke` is the only one of the two that ENFORCES — it re-drives the Keycloak delete and
   * settles the row — and it also flushes the audit and is refused safely on a row that has moved.
   * `status` covers the other three debts, the administrator binding included. Neither is called
   * with an actor id, so the audit records
   * `tenant-provisioning` rather than impersonating an operator who did not ask for this.
   */
  private async converge(row: IamInvitationEntity) {
    try {
      const result =
        row.status === 'revoking'
          ? await this.invitationService.revoke(row.tenantId, row.email)
          : await this.invitationService.status(row.tenantId, row.email);
      if ('degraded' in result && result.degraded) {
        // The email is deliberately absent: this line is read cross-tenant and the address is the
        // recipient's personal data. Same rule as `record`'s audit context.
        this.logger.warn(
          `invitation reconcile left ${row.tenantId}/${row.userId} unsettled: ${result.reason}`,
        );
      }
    } catch (error) {
      this.logger.warn(`invitation reconcile failed for ${row.tenantId}: ${message(error)}`);
    }
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'unknown error';
}

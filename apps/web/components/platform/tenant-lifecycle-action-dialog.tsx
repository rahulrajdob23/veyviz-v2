'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Loader2,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  ShieldAlert,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { approveTenant, runLifecycleAction } from '@/lib/platform/operator-client';
import { forgetApprovalNotice, recordApprovalNotice } from '@/lib/platform/approval-notice-store';
import {
  LIFECYCLE_ACTION_COPY_KEYS,
  LIFECYCLE_ACTION_MESSAGE_KEYS,
  buildActionBody,
  lifecycleActionAlwaysConfirms,
  lifecycleActionTakesReason,
  lifecycleConsequenceKey,
  lifecycleFailureMessageKey,
  lifecycleReasonIssue,
  nextWriteAttempt,
  refusalNeedsConfirmSlug,
  reopenKeepsRequest,
  writeOutcomeWithoutOperation,
  type LifecycleActionFailureStatus,
  type PlatformOperationAccepted,
  type PlatformWriteOutcome,
  type TenantLifecycleAction,
} from '@/lib/platform/operator-portal';

/** A `Record` rather than a chain of ternaries, so adding a sixth action cannot silently reuse one. */
const ACTION_ICONS: Record<TenantLifecycleAction, typeof PauseCircle> = {
  approve: CheckCircle2,
  suspend: PauseCircle,
  reactivate: PlayCircle,
  retry: RotateCcw,
  delete: Trash2,
  // `ShieldAlert`, not a second `Trash2`. The two acts sit next to each other in this map and are one
  // press apart on screen; an operator scanning icons must not read "delete" twice.
  purge: ShieldAlert,
  'accept-verification': BadgeCheck,
};

/**
 * Every write an operator makes to one customer's lifecycle, as a dialog rather than an inline button.
 *
 * A dialog because playbook § 5 requires a typed reason — "every override has a name and a reason
 * attached, visible" — and because these acts are felt by the customer. An inline button with no reason
 * box would make the audit record read "somebody suspended them at some point".
 *
 * ONE COMPONENT FOR ALL FIVE. They differ by copy keys, by the endpoint segment, and by which fields
 * their body carries; a second copy would be a second place for the unknown-outcome handling below to be
 * got wrong, and that handling is the whole reason this file is careful.
 *
 * THE IDEMPOTENCY KEY IS MINTED WHEN THE DIALOG OPENS, NOT WHEN IT IS SUBMITTED, and it is minted
 * again only on a DEFINITIVE refusal.
 *
 * This is the recorded defect this console has already paid for once, in the create path: the owner
 * PERSISTS BEFORE IT REPLIES, so an answer this screen could not classify does not mean nothing
 * happened. Telling an operator "nothing changed" on that branch invited a retry, the retry minted
 * a fresh key, and one business became two customers.
 *
 * So on `unavailable`, and only there:
 *   - the outcome is stated as UNKNOWN,
 *   - the reason box is LOCKED — an edited reason under the same key is refused as an idempotency
 *     fingerprint conflict, and a new key on a request that may already have been written is a
 *     second operation,
 *   - the operator is told that pressing the button again sends the SAME request, which cannot
 *     produce a second effect,
 *   - the key is kept.
 *
 * On a 400 or a 409 the opposite holds: the owner looked, answered, and claimed the key doing so.
 * The operator is about to be told to correct something, so the next attempt must carry a new key
 * or this screen would be refusing them for following its own instruction.
 *
 * **THE ONE EXCEPTION IS THE DELETION CONFIRMATION, and it is deliberate.** The owner's
 * `tenancy_deletion_confirmation_required` is a 400, but it is a 400 that asks for MORE of the same
 * request rather than for a corrected one — and the owner checks it ABOVE its replay lookup, stating in
 * as many words that nothing is written and no idempotency key is consumed. So that branch keeps the key
 * and resends the identical body with `confirmSlug` added. Minting a fresh key there would turn one
 * decision into two operations on the exact request the operator was asked to confirm.
 *
 * TWO ACTIONS SEND NO KEY AT ALL. Retry and accept-verification are refused by the owner if they carry
 * one, so `buildActionBody` omits it and `frozen` stays reachable through the same `unavailable` branch —
 * their idempotency is the owner's compare-and-set on the operation state, which is why there is nothing
 * for a key to deduplicate.
 */
export function TenantLifecycleActionDialog({
  action,
  tenantId,
  tenantSlug,
  tenantName,
  adminEmail,
  disabled = false,
  onAccepted,
  onNoticeChanged,
}: {
  action: TenantLifecycleAction;
  tenantId: string;
  /**
   * The customer's own slug — what the operator types back to confirm a deletion.
   *
   * Passed in rather than read here, because it is on the row and on the header the operator is already
   * looking at. It is compared by the OWNER, never on this side: a console that checked the typed name
   * itself would be a second copy of the rule, and the place a future edit could make it optional while
   * the owner went on accepting the call.
   */
  tenantSlug: string;
  /** The business name, for the approve title. An operator approving from a list needs to see it. */
  tenantName: string;
  /**
   * The address the invitation will go to, when the record carries one.
   *
   * PASSED IN, NEVER FETCHED, and absent on the list by construction: `platformTenantRowSchema` omits
   * it, so a list row cannot supply one and the no-address consequence is what a list approval shows.
   * The detail screen reads the full record and can. See `lifecycleConsequenceKey`.
   */
  adminEmail?: string;
  disabled?: boolean;
  onAccepted: (accepted: PlatformOperationAccepted | null) => void;
  /**
   * The approval-notice store changed, so the screen should re-read it.
   *
   * The notice is written HERE rather than by the caller, because it has to be written BEFORE the
   * request leaves — that is what makes a reload during the request read as `interrupted` rather than
   * vanish. The screens own rendering it, so they need telling when it moved.
   */
  onNoticeChanged?: () => void;
}) {
  const t = useTranslations('platform.lifecycleAction');
  const copy = LIFECYCLE_ACTION_COPY_KEYS[action];
  const takesReason = lifecycleActionTakesReason(action);
  /** Purge's box is up before the first attempt; every other action waits for the owner to ask. */
  const alwaysConfirms = lifecycleActionAlwaysConfirms(action);

  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [idempotencyKey, setIdempotencyKey] = React.useState('');
  const [showIssue, setShowIssue] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [outcome, setOutcome] =
    React.useState<PlatformWriteOutcome<PlatformOperationAccepted> | null>(null);
  /**
   * What the operator has typed into the confirm box, and whether the box is showing at all.
   *
   * `confirmRequired` is raised ONLY by the owner's own refusal, never guessed here. Whether a deletion
   * needs the typed name depends on the customer's state and on whether their identity realm exists —
   * a step record this console has not read — so a console that decided for itself would either demand
   * a typed name from a customer who never provisioned or wave one through for a customer whose cameras
   * are recording.
   */
  const [confirmRequired, setConfirmRequired] = React.useState(alwaysConfirms);
  const [confirmSlug, setConfirmSlug] = React.useState('');

  // Approve carries no body at all, so it asks for no reason and is never held back by one. A box
  // whose contents the route discards would collect the record `reasonHint` promises to keep.
  const reasonInvalid = takesReason && lifecycleReasonIssue(reason);
  /** Non-blank is all this side checks. The owner compares it, and refuses a name that is not theirs. */
  const confirmMissing = confirmRequired && confirmSlug.trim().length === 0;

  const openChanged = (next: boolean) => {
    setOpen(next);
    // THE PROMISE HAS TO SURVIVE THE ONE EXIT AN OPERATOR ACTUALLY TAKES. On an unknown outcome
    // this dialog tells them that pressing the button again sends the SAME request and cannot
    // produce a second effect — and Cancel, Escape and a click on the overlay all land here, so
    // reopening used to mint a fresh `crypto.randomUUID()` and make the next attempt a second
    // operation. The operator had just been promised otherwise, and nothing on screen said the
    // promise had lapsed.
    if (next && !reopenKeepsRequest(outcome)) {
      // One key per user INTENT. A key minted per submit would make the second click after a slow
      // first one a second suspension with a second audit record.
      setReason('');
      setShowIssue(false);
      setOutcome(null);
      // Back to the action's own baseline, NOT to false. Reopening the purge dialog with the box hidden
      // would let the operator submit a body the schema refuses, and the 400 would name a field the
      // screen never showed them.
      setConfirmRequired(alwaysConfirms);
      setConfirmSlug('');
      setIdempotencyKey(crypto.randomUUID());
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setShowIssue(true);
    if (reasonInvalid || confirmMissing || submitting) {
      return;
    }

    setSubmitting(true);
    setOutcome(null);
    /**
     * THE PENDING NOTE IS WRITTEN BEFORE THE REQUEST LEAVES, not after it answers, and only for the
     * approval — it is the one action here that mails a person and cannot be repeated.
     *
     * A reload during the request therefore finds a `submitting` in the store, which
     * `hydrateApprovalNotices` downgrades to `interrupted` — "an approval was sent and its outcome is
     * unknown" — instead of losing the fact entirely, which is what happened before and is why an
     * operator could not tell a slow approval from one that never went.
     */
    if (action === 'approve') {
      recordApprovalNotice(tenantId, 'submitting');
      onNoticeChanged?.();
    }
    try {
      /**
       * APPROVE IS THE ONE ACTION THAT DOES NOT OPEN AN OPERATION. It answers 200 with the tenant —
       * `approvedBy` is written before the owner replies — where the other five answer 202 with
       * `{ tenantId, operationId, state }`. The handle is dropped rather than faked, so no caller can
       * follow an operation nobody opened. Every refusal branch below is shared and must not fork.
       */
      const result =
        action === 'approve'
          ? writeOutcomeWithoutOperation(await approveTenant(tenantId))
          : await runLifecycleAction(
              action,
              tenantId,
              buildActionBody(action, { reason, idempotencyKey, confirmSlug }),
            );

      if (result.status === 'accepted') {
        if (action === 'approve') {
          // The owner answered 200, so `approvedBy` is durable. `canApproveTenant` reads this and
          // withholds the button until the re-read lands — the owner's own report was that it came
          // straight back on a customer he had just approved.
          recordApprovalNotice(tenantId, 'approved');
          onNoticeChanged?.();
        }
        setOpen(false);
        onAccepted(result.data);
        return;
      }
      if (action === 'approve') {
        // THE OWNER LOOKED AND ANSWERED, so the note is dropped rather than downgraded: the failure
        // line below states the outcome exactly, and leaving "an approval was sent, outcome unknown"
        // beside a refusal would tell the operator two contradictory things at once. Leaving it as
        // `submitting` would be worse — the button would stay withheld for the rest of the tab's
        // life on a customer nobody approved.
        forgetApprovalNotice(tenantId);
        onNoticeChanged?.();
      }
      // THE OWNER IS ASKING FOR THE TYPED NAME, so the box goes up and the request is held intact.
      // Checked before `nextWriteAttempt`, because this is the one 400 that must NOT mint a new key:
      // the owner runs the confirmation above its replay lookup and writes nothing, so the resend is
      // the same decision rather than a corrected one.
      if (refusalNeedsConfirmSlug(result)) {
        setConfirmRequired(true);
        setShowIssue(false);
        setOutcome(result);
        return;
      }
      if (nextWriteAttempt(result.status) === 'newRequest') {
        // The owner answered and claimed this key doing so. The operator is about to be told to
        // correct something; the corrected request needs a key of its own.
        setIdempotencyKey(crypto.randomUUID());
      }
      setOutcome(result);
    } catch {
      // The request never reached the BFF. That is an unknown outcome, not a failure: see the
      // header. `unavailable` is what freezes the form and keeps the key.
      if (action === 'approve') {
        // Dropped rather than kept as `submitting`, for the same reason the definitive-refusal branch
        // drops it: the `unavailable` copy tells the operator that approving again is safe, and
        // withholding the button would strand them on the one branch that says to press it again.
        forgetApprovalNotice(tenantId);
        onNoticeChanged?.();
      }
      setOutcome({ status: 'unavailable' });
    } finally {
      setSubmitting(false);
    }
  };

  const failure = outcome && outcome.status !== 'accepted' ? outcome : null;
  // `hidden` is the realm refusal — the BFF answered 404 for the whole area without calling
  // upstream. It must not fall through to the unknown-outcome copy, which would send an operator
  // to go and check on a change nobody ever tried to make.
  const failureStatus: LifecycleActionFailureStatus = !failure
    ? 'unavailable'
    : failure.status === 'hidden'
      ? 'refused'
      : failure.status;
  const failureDetail =
    failure && (failure.status === 'rejected' || failure.status === 'conflict')
      ? failure.detail
      : undefined;
  /** Only two statuses carry the owner's code, and only those two members of the union declare it. */
  const failureCode =
    failure && (failure.status === 'rejected' || failure.status === 'conflict')
      ? failure.code
      : undefined;

  /**
   * THE SENTENCE — chosen by `lifecycleFailureMessageKey`, not here.
   *
   * This was a three-branch expression inline in this file, and inline in this file it could not be
   * executed by anything: `jest.config.cjs` matches `*.spec.ts` under `testEnvironment: 'node'`, so no
   * test in this package can load a `.tsx`. A reviewer measured that exact consequence twice on this lane
   * — a decision deleted from a component, suite still green — so the decision moved next door where a
   * test drives it, and this line passes it what it knows.
   *
   * `failureStatus` rather than `failure.status`: `hidden` is folded onto `refused` above, because a
   * console that cannot see the console area and one refused permission are the same sentence to an
   * operator.
   */
  const failureKey = failure
    ? lifecycleFailureMessageKey(action, { status: failureStatus, code: failureCode })
    : LIFECYCLE_ACTION_MESSAGE_KEYS[failureStatus];

  /**
   * The outcome is unknown, so the request is frozen rather than the operator invited to edit it.
   *
   * A confirmation request is NOT frozen: the operator has something to add, which is the whole point of
   * that branch, so the form stays live while the request stays intact.
   */
  const frozen =
    failure && !confirmRequired ? nextWriteAttempt(failure.status) === 'sameRequest' : false;
  const ActionIcon = ACTION_ICONS[action];

  return (
    <Dialog open={open} onOpenChange={openChanged}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={disabled}>
          <ActionIcon className="mr-2 h-4 w-4" aria-hidden="true" />
          {t(copy.submit)}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          {/* The approve title NAMES THE CUSTOMER, because this dialog is opened from a row in a
              list of them and the mis-click on the neighbouring row is what it defends against. */}
          <DialogTitle>{t(copy.title, { name: tenantName })}</DialogTitle>
          <DialogDescription>{t(copy.description)}</DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={submit}>
          {/* WHAT THIS IS ABOUT TO DO. For an approval that is a sign-in link to one named human,
              sent once, with no resend anywhere in the product — so the address is named when the
              record carries one, and the copy says the screen cannot show it when it does not.
              `lifecycleConsequenceKey` makes that choice where a test drives it. */}
          <p className="text-muted-foreground text-sm">
            {t(lifecycleConsequenceKey(action, { adminEmail }), { email: adminEmail ?? '' })}
          </p>

          {takesReason ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="platform-lifecycle-reason">{t('reason')}</Label>
                <Textarea
                  id="platform-lifecycle-reason"
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={frozen}
                />
                <p className="text-muted-foreground text-xs">{t('reasonHint')}</p>
              </div>

              {showIssue && reasonInvalid ? (
                <p className="text-destructive text-sm">{t('reasonInvalid')}</p>
              ) : null}
            </>
          ) : null}

          {/* THE TYPE-THE-NAME CONFIRMATION, raised by the owner and never guessed by this screen.
              It shows the customer's own name to copy — the operator is looking at it anyway, and a
              confirmation you cannot read is a confirmation people paste around. What it defends
              against is the mis-click on the wrong row, which no boolean and no generated nonce can. */}
          {confirmRequired ? (
            <div className="grid gap-1.5">
              <Label htmlFor="platform-lifecycle-confirm">{t('confirmLabel')}</Label>
              <Input
                id="platform-lifecycle-confirm"
                value={confirmSlug}
                autoComplete="off"
                onChange={(event) => setConfirmSlug(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t('confirmHint', { slug: tenantSlug })}
              </p>
              {showIssue && confirmMissing ? (
                <p className="text-destructive text-sm">{t('confirmMissing')}</p>
              ) : null}
            </div>
          ) : null}

          {failure ? (
            <div className="border-destructive/40 space-y-1 rounded-md border p-3" role="alert">
              <p className="flex items-center gap-2 text-sm font-medium">
                {failureStatus === 'refused' ? (
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="text-destructive h-4 w-4" aria-hidden="true" />
                )}
                {t(failureKey)}
              </p>
              {frozen ? <p className="text-muted-foreground text-sm">{t('sameRequest')}</p> : null}
              {failureDetail ? (
                <p className="text-muted-foreground text-xs">
                  {t('ownerDetail', { detail: failureDetail })}
                </p>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => openChanged(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              {submitting ? t(copy.submitting) : t(copy.submit)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

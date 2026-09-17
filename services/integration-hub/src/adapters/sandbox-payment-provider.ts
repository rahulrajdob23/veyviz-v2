/**
 * The sandbox payment adapter (pack 13 § 10).
 *
 * The owner's requirement, stated exactly: _"That doesn't mean turn the payment feature off. But
 * say if it's staging, payment of INR 0 is qualified as paid."_
 *
 * THIS IS AN ADAPTER, NEVER A BRANCH. There is no environment test in the activation path — the
 * activation path is `BillingService.applyProviderEvent`, and it cannot tell which adapter signed
 * the bytes it is verifying. What this class does is ISSUE those bytes: it emits real events,
 * HMAC-signed with a staging-only key, which then go through the same verification, the same
 * replay window, the same inbox and the same idempotency as a Razorpay event would. Staging
 * exercises MORE of the path than a stubbed test, not less.
 *
 * It is selected only by `resolvePaymentProviderMode`, which throws at boot outside a sandbox
 * environment. That is guard 1 of the three.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  PaymentCheckoutInput,
  PaymentCheckoutResult,
  PaymentRefundInput,
  PaymentRefundResult,
  PaymentWebhookRawBody,
  PaymentWebhookVerification,
  RecurringPaymentCancellationInput,
  RecurringPaymentCancellationResult,
  RecurringPaymentEvent,
  ReconcilablePaymentProvider,
  RecurringPaymentSubscriptionSnapshot,
  RecurringPaymentSubscriptionInput,
  RecurringPaymentSubscriptionResult,
  RecurringPaymentWebhookVerification,
} from '@veyviz/shared/dist/domain/integration-providers';

export const SANDBOX_SIGNATURE_HEADER = 'x-veyviz-sandbox-signature';
export const SANDBOX_TIMESTAMP_HEADER = 'x-veyviz-sandbox-timestamp';
export const SANDBOX_EVENT_ID_HEADER = 'x-veyviz-sandbox-event-id';

/**
 * Replay window. Five minutes is the value both chosen providers use for their own webhook
 * timestamp tolerance, so a test that passes here is testing the same window production will run.
 */
export const SANDBOX_REPLAY_WINDOW_SECONDS = 300;

export type SignedProviderWebhook = {
  rawBody: Uint8Array;
  headers: Record<string, string>;
  providerEventId: string;
};

/**
 * A sandbox settlement is INR 0. It is a real ledger amount, not an absent one: the activation
 * rule is "no activation without a RECORDED payment", and a recorded payment of zero satisfies it
 * while a skipped payment does not.
 */
export const SANDBOX_AMOUNT_MINOR = 0;

export class SandboxPaymentProvider implements ReconcilablePaymentProvider {
  /**
   * What this fake provider will say when the reconciliation sweep asks it. Empty by default, and
   * `getSubscription` THROWS on a ref it does not know — which the sweep reads as "the provider
   * could not be asked" and leaves the tenant untouched. That default is the honest one: a sandbox
   * that invented a confident answer would make the pack 13 § 14 reconciliation drill
   * ("make the provider unreachable; the tenant must not move in either direction") impossible to
   * run, because there would be no way to make it unreachable.
   */
  private readonly snapshots = new Map<string, RecurringPaymentSubscriptionSnapshot>();

  /**
   * The signing key comes from Secret Manager through a CSI file mount, never from the repo and
   * never from a command line. It is REQUIRED: an adapter that signs with an empty key verifies
   * anything, which is the same as not verifying at all.
   */
  constructor(private readonly signingKey: string) {
    if (!signingKey.trim()) {
      throw new Error(
        'The sandbox payment adapter requires a signing key. Set BILLING_SANDBOX_WEBHOOK_SECRET_FILE ' +
          '(CSI mount) or BILLING_SANDBOX_WEBHOOK_SECRET.',
      );
    }
  }

  async createCheckout(input: PaymentCheckoutInput): Promise<PaymentCheckoutResult> {
    return {
      checkoutUrl: `veyviz-sandbox://checkout/${encodeURIComponent(input.intentId)}`,
      providerRef: `sandbox_pay_${input.intentId}`,
    };
  }

  async refund(input: PaymentRefundInput): Promise<PaymentRefundResult> {
    return { providerRef: input.providerRef, status: 'refunded' };
  }

  /** Sandbox-only control surface: what this provider will answer the sweep with. */
  setSubscriptionSnapshot(snapshot: RecurringPaymentSubscriptionSnapshot): void {
    this.snapshots.set(snapshot.providerSubscriptionRef, snapshot);
  }

  /** Sandbox-only control surface: make the provider unreachable for this ref. */
  forgetSubscriptionSnapshot(providerSubscriptionRef: string): void {
    this.snapshots.delete(providerSubscriptionRef);
  }

  async getSubscription(input: {
    providerSubscriptionRef: string;
  }): Promise<RecurringPaymentSubscriptionSnapshot> {
    const snapshot = this.snapshots.get(input.providerSubscriptionRef);
    if (!snapshot) {
      throw new Error(
        `sandbox provider cannot answer for ${input.providerSubscriptionRef}: no snapshot set`,
      );
    }
    return snapshot;
  }

  async createSubscription(
    input: RecurringPaymentSubscriptionInput,
  ): Promise<RecurringPaymentSubscriptionResult> {
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: `sandbox_sub_${input.subscriptionId}`,
      providerMandateRef: `sandbox_mandate_${input.subscriptionId}`,
      /**
       * A REAL URL, because the mandate approval is a real step and a signup that returns nowhere
       * to go is not a signup. It is a `veyviz-sandbox://` scheme rather than an http one so it is
       * unmistakable in a staging screenshot and cannot be confused with a live provider page; the
       * approval itself is completed by emitting a signed `subscription_created` event, which is
       * what makes the whole approval path testable without a browser.
       */
      authorizationUrl: `veyviz-sandbox://mandate/${encodeURIComponent(input.subscriptionId)}`,
      status: 'mandate_pending',
    };
  }

  async cancelSubscription(
    input: RecurringPaymentCancellationInput,
  ): Promise<RecurringPaymentCancellationResult> {
    return {
      subscriptionId: input.subscriptionId,
      providerSubscriptionRef: input.providerSubscriptionRef,
      status: input.effective === 'immediate' ? 'cancelled' : 'cancellation_pending',
    };
  }

  /**
   * The one-off surface. Present because `RecurringPaymentProvider extends PaymentProvider`; the
   * subscription path uses `verifyRecurringWebhook` below. Refuses rather than throwing, matching
   * the contract's own note about RCA class 2.
   */
  verifyWebhook(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
  ): PaymentWebhookVerification {
    const verified = this.verifySignedEnvelope(rawBody, headers);
    if (!verified.ok) return { ok: false, reason: verified.reason };
    return { ok: false, reason: 'the sandbox adapter emits recurring events only' };
  }

  /** The shared contract's shape. It has no room for the provider's event id — see below. */
  verifyRecurringWebhook(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
    now: Date = new Date(),
  ): RecurringPaymentWebhookVerification {
    const verified = this.verifySignedWebhook(rawBody, headers, now);
    return verified.ok ? { ok: true, event: verified.event } : verified;
  }

  /**
   * The intake's shape, and the one it actually calls.
   *
   * `RecurringPaymentWebhookVerification` carries the event and nothing else, so a caller using it
   * has no verified id to key idempotency on and would have to reach for an UNSIGNED header — at
   * which point a single genuine event can be re-presented under any number of fresh ids and paid
   * for each time. The wider return type is declared here rather than by widening the shared
   * contract, which is pinned member-by-member by an L0 gate.
   */
  verifySignedWebhook(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
    now: Date = new Date(),
  ):
    | {
        ok: true;
        event: RecurringPaymentEvent;
        providerEventId: string;
        signedAtIso: string;
      }
    | { ok: false; reason: string } {
    const verified = this.verifySignedEnvelope(rawBody, headers, now);
    if (!verified.ok) return { ok: false, reason: verified.reason };

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(rawBody).toString('utf8'));
    } catch {
      return { ok: false, reason: 'signed body is not valid JSON' };
    }

    const event = parsed as RecurringPaymentEvent;
    if (!event || typeof event !== 'object' || typeof event.kind !== 'string') {
      return { ok: false, reason: 'signed body is not a recurring payment event' };
    }
    return {
      ok: true,
      event,
      providerEventId: verified.providerEventId,
      signedAtIso: verified.signedAtIso,
    };
  }

  /**
   * Produce a signed event exactly as a provider would put it on the wire. The intake then
   * verifies it with the code above — the sandbox never hands the intake a pre-trusted object.
   */
  emit(
    event: RecurringPaymentEvent,
    occurredAt: Date,
    providerEventId: string,
  ): SignedProviderWebhook {
    const rawBody = Buffer.from(JSON.stringify(event), 'utf8');
    const timestamp = Math.floor(occurredAt.getTime() / 1000).toString();
    return {
      rawBody,
      providerEventId,
      headers: {
        [SANDBOX_TIMESTAMP_HEADER]: timestamp,
        [SANDBOX_EVENT_ID_HEADER]: providerEventId,
        [SANDBOX_SIGNATURE_HEADER]: this.sign(rawBody, timestamp, providerEventId),
      },
    };
  }

  private sign(rawBody: Uint8Array, timestamp: string, providerEventId: string): string {
    // Timestamp AND event id are inside the signed material, not merely beside it. Signing the
    // body alone would let a genuine old event be replayed forever by rewriting the timestamp
    // header; leaving the event id unsigned would let one signed event be re-presented under a
    // fresh id, which walks straight past the inbox's uniqueness and charges twice. The whole
    // idempotency story rests on the id being something the provider said, not something the
    // caller chose.
    return createHmac('sha256', this.signingKey)
      .update(timestamp)
      .update('.')
      .update(providerEventId)
      .update('.')
      .update(rawBody)
      .digest('hex');
  }

  private verifySignedEnvelope(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
    now: Date = new Date(),
  ): { ok: true; providerEventId: string; signedAtIso: string } | { ok: false; reason: string } {
    const lower = lowerCaseKeys(headers);
    const signature = lower[SANDBOX_SIGNATURE_HEADER];
    const timestamp = lower[SANDBOX_TIMESTAMP_HEADER];
    const providerEventId = lower[SANDBOX_EVENT_ID_HEADER];
    if (!signature || !timestamp || !providerEventId) {
      return { ok: false, reason: 'missing sandbox signature, timestamp or event id header' };
    }

    const signedAtSeconds = Number(timestamp);
    if (!Number.isFinite(signedAtSeconds)) {
      return { ok: false, reason: 'sandbox timestamp header is not a number' };
    }
    const skewSeconds = Math.abs(now.getTime() / 1000 - signedAtSeconds);
    if (skewSeconds > SANDBOX_REPLAY_WINDOW_SECONDS) {
      return {
        ok: false,
        reason: `sandbox event is outside the ${SANDBOX_REPLAY_WINDOW_SECONDS}s replay window`,
      };
    }

    const expected = Buffer.from(this.sign(rawBody, timestamp, providerEventId), 'utf8');
    const provided = Buffer.from(signature, 'utf8');
    // Length-check first: `timingSafeEqual` throws on a length mismatch, and a throw here would
    // become a 500 rather than a recorded refusal.
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return { ok: false, reason: 'sandbox signature does not verify' };
    }
    return {
      ok: true,
      providerEventId,
      // The provider's OWN timestamp, and it is covered by the HMAC. `subscription_created` carries
      // no timestamp in its body, so this is the only provider-authored time available for it.
      signedAtIso: new Date(signedAtSeconds * 1000).toISOString(),
    };
  }
}

function lowerCaseKeys(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

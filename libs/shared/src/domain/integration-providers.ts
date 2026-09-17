/**
 * Third-party integration interfaces (pack 12 design rule 1).
 *
 * Owned by L0. These are the stable, provider-agnostic interfaces every payment and
 * notification adapter implements, so switching or adding a provider is an adapter and never a
 * rewrite. **No provider SDK type may ever appear in this file** — not Razorpay's, not
 * PhonePe's, not AiSensy's, not FCM's. A provider type here would leak the provider into every
 * service that imports the barrel, which is exactly what this layer exists to prevent.
 *
 * Types only: no runtime code, no credentials, no transport. Provider keys live in Secret
 * Manager, mounted CSI, per environment (pack 12 rule 6).
 *
 * **Delivery truth arrives async.** A resolved `send()` means the provider accepted the
 * message, not that anyone received it; a customer landing on a success URL proves nothing.
 * Real outcomes arrive later as provider callbacks into the webhook intake (pack 12 rules 3
 * and 4), and are recorded as distinct states. Never render "accepted" as "delivered" — the
 * WhatsApp dry-run "success while sending nothing" incident is the standing warning.
 *
 * This module is reachable from the browser through the `@veyviz/shared` barrel, so it stays
 * free of Node built-ins.
 */

/**
 * ONE deliberate deviation from pack 12 as written: the pack spells `verifyWebhook(rawBody:
 * Buffer, ...)`. `Buffer` is a Node global that requires `@types/node`, and `libs/shared`
 * compiles browser-safe without it. `Uint8Array` is the structural supertype — `Buffer` extends
 * it — so a Node adapter passes its `Buffer` through unchanged and no cast is needed at any
 * call site. The signature stays raw bytes, which is the load-bearing part: signature
 * verification happens on the raw body BEFORE parsing.
 */
export type PaymentWebhookRawBody = Uint8Array;

/** Amounts are integer minor units (paise, cents). Never floats, anywhere on this path. */
export const PAYMENT_CURRENCIES = ['INR', 'USD'] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

export type PaymentCheckoutInput = {
  tenantId: string;
  intentId: string;
  amountMinor: number;
  currency: PaymentCurrency;
  description: string;
  successUrl: string;
  cancelUrl: string;
  /** = intentId; provider-enforced. */
  idempotencyKey: string;
};

export type PaymentCheckoutResult = {
  checkoutUrl: string;
  providerRef: string;
};

export type PaymentRefundInput = {
  providerRef: string;
  amountMinor: number;
  idempotencyKey: string;
};

export type PaymentRefundResult = {
  providerRef: string;
  status: 'refunded' | 'pending';
};

export type PaymentEvent =
  | {
      kind: 'payment_succeeded';
      intentId: string;
      providerRef: string;
      amountMinor: number;
    }
  | { kind: 'payment_failed'; intentId: string; reason: string }
  | { kind: 'refund_completed'; providerRef: string };

/**
 * `verifyWebhook` returns a discriminated result rather than throwing, so a forged or replayed
 * event is an ordinary refused outcome the intake records — not an exception some catch turns
 * into a successful empty result (RCA class 2).
 */
export type PaymentWebhookVerification =
  | { ok: true; event: PaymentEvent }
  | { ok: false; reason: string };

export interface PaymentProvider {
  createCheckout(input: PaymentCheckoutInput): Promise<PaymentCheckoutResult>;
  verifyWebhook(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
  ): PaymentWebhookVerification;
  refund(input: PaymentRefundInput): Promise<PaymentRefundResult>;
}

/** Provider-neutral billing periods supported by both Razorpay and PhonePe recurring products. */
export type RecurringPaymentCadence = 'monthly' | 'yearly';

export type RecurringPaymentMandate = {
  /** Maximum amount the customer authorizes for one provider-initiated debit. */
  maxAmountMinor: number;
  currency: PaymentCurrency;
  /** ISO 8601 timestamp. Required because mandate duration is commercial policy. */
  expiresAt: string;
};

export type RecurringPaymentSubscriptionInput = {
  tenantId: string;
  /** Veyviz-owned stable id. Provider references never become aggregate identity. */
  subscriptionId: string;
  planId: string;
  cadence: RecurringPaymentCadence;
  amountMinor: number;
  currency: PaymentCurrency;
  description: string;
  customerReference: string;
  mandate: RecurringPaymentMandate;
  returnUrl: string;
  idempotencyKey: string;
};

export type RecurringPaymentSubscriptionResult = {
  subscriptionId: string;
  providerSubscriptionRef: string;
  providerMandateRef: string;
  authorizationUrl?: string;
  status: 'mandate_pending' | 'active';
};

export type RecurringPaymentCancellationInput = {
  subscriptionId: string;
  providerSubscriptionRef: string;
  /** Required: cancellation timing is caller policy, never an adapter default. */
  effective: 'immediate' | 'period_end';
  reason: string;
  idempotencyKey: string;
};

export type RecurringPaymentCancellationResult = {
  subscriptionId: string;
  providerSubscriptionRef: string;
  status: 'cancelled' | 'cancellation_pending';
};

/**
 * Recurring delivery truth. Exactly these five facts cross the provider boundary; provider SDK
 * event names and payloads stay inside Razorpay/PhonePe adapters.
 */
export type RecurringPaymentEvent =
  | {
      kind: 'subscription_created';
      tenantId: string;
      subscriptionId: string;
      providerSubscriptionRef: string;
      providerMandateRef: string;
    }
  | {
      kind: 'subscription_renewed';
      tenantId: string;
      subscriptionId: string;
      providerSubscriptionRef: string;
      providerPaymentRef: string;
      amountMinor: number;
      currency: PaymentCurrency;
      periodStartsAt: string;
      periodEndsAt: string;
    }
  | {
      kind: 'renewal_failed';
      tenantId: string;
      subscriptionId: string;
      providerSubscriptionRef: string;
      attemptedAt: string;
      reason: string;
    }
  | {
      kind: 'subscription_cancelled';
      tenantId: string;
      subscriptionId: string;
      providerSubscriptionRef: string;
      effectiveAt: string;
    }
  | {
      kind: 'mandate_revoked';
      tenantId: string;
      subscriptionId: string;
      providerSubscriptionRef: string;
      providerMandateRef: string;
      revokedAt: string;
    };

export type RecurringPaymentWebhookVerification =
  | { ok: true; event: RecurringPaymentEvent }
  | { ok: false; reason: string };

/**
 * Additive recurring surface. Existing adapters and consumers remain valid PaymentProvider
 * implementations; only recurring adapters opt into these methods.
 *
 * A distinct recurring verifier preserves PaymentProvider's existing return type. Widening its
 * `verifyWebhook` event union would break exhaustive one-off consumers.
 */
export interface RecurringPaymentProvider extends PaymentProvider {
  createSubscription(
    input: RecurringPaymentSubscriptionInput,
  ): Promise<RecurringPaymentSubscriptionResult>;
  cancelSubscription(
    input: RecurringPaymentCancellationInput,
  ): Promise<RecurringPaymentCancellationResult>;
  verifyRecurringWebhook(
    rawBody: PaymentWebhookRawBody,
    headers: Record<string, string>,
  ): RecurringPaymentWebhookVerification;
}

/**
 * What the provider says the subscription's state is, asked rather than waited for.
 *
 * `mandateState` and `status` are separate because they answer different questions: the mandate is
 * permission to charge, the status is whether the last charge worked. A revoked mandate on an
 * otherwise-active subscription is the normal shape of "this will fail at the next renewal", and
 * collapsing the two loses it.
 */
export type RecurringPaymentSubscriptionSnapshot = {
  providerSubscriptionRef: string;
  mandateState: 'pending_customer_approval' | 'active' | 'paused' | 'revoked' | 'failed';
  /**
   * The provider's own word for the subscription's state. Provider-specific by nature — Razorpay
   * says `active|halted|cancelled`, PhonePe says something else — so a caller must not switch on it
   * without mapping it. `live` below is the neutral question a caller actually needs answered.
   */
  status: string;
  /**
   * Whether the provider considers this subscription to be running. The adapter maps its own
   * vocabulary onto this; a caller that guessed from `status` would guess differently per provider.
   */
  live: boolean;
  currentPeriodEndsAt: string | null;
  /**
   * What the provider says it last successfully collected, and `null` when it will not say.
   *
   * REQUIRED FOR A RECONCILED RENEWAL TO BE RECORDED AT ALL. The activation rule is "no activation
   * without a RECORDED payment"; a sweep that advanced the period while inventing an amount would
   * satisfy the rule with a number nobody collected. `null` therefore means the sweep leaves the
   * tenant exactly where it is and raises the alarm count — the same treatment as an unreachable
   * provider, because a provider that will not say how much it took has told us nothing usable.
   */
  lastPaymentAmountMinor: number | null;
  currency: PaymentCurrency | null;
};

/**
 * ADDITIVE, and deliberately a SEPARATE interface rather than a method added to
 * `RecurringPaymentProvider` (pack 13 § 11 spells it as the latter).
 *
 * Two reasons, both measured. `RecurringPaymentProvider`'s body is pinned member-by-member by
 * `tools/contracts/tenancy-contract-set.test.mjs`, which is L0's gate and not L7's to edit. And an
 * added method is a BREAKING change to every implementor, which is the one thing the recurring
 * extension was careful not to be — the file's own note says so: "`RecurringPaymentProvider`
 * extends rather than replaces `PaymentProvider`, so a one-off-only adapter stays valid and no
 * merged code changes." Extending again keeps that property.
 *
 * WHY IT HAS TO EXIST AT ALL: pack 13 § 4's reconciliation sweep is only correct if a period that
 * ended with no webhook becomes a QUESTION for the provider. Without this method the sweep has
 * nothing to ask, and its only available behaviours are to assume paid or to assume unpaid — the
 * two things the pack says it must never do.
 */
export interface ReconcilablePaymentProvider extends RecurringPaymentProvider {
  getSubscription(input: {
    providerSubscriptionRef: string;
  }): Promise<RecurringPaymentSubscriptionSnapshot>;
}

/** Compile-time compatibility proof: every recurring provider is usable by an untouched caller. */
type Assert<T extends true> = T;
type _RecurringProviderPreservesPaymentProvider = Assert<
  RecurringPaymentProvider extends PaymentProvider ? true : false
>;
type _ReconcilableProviderPreservesRecurring = Assert<
  ReconcilablePaymentProvider extends RecurringPaymentProvider ? true : false
>;

export type NotificationChannel = 'email' | 'whatsapp' | 'push';

export type NotificationLocale = 'en' | 'ar';

export type NotificationMessage = {
  tenantId: string;
  to: string;
  templateId: string;
  locale: NotificationLocale;
  variables: Record<string, string>;
  idempotencyKey: string;
};

export type NotificationSendResult = {
  providerMessageId: string;
};

export interface NotificationProvider {
  channel: NotificationChannel;
  /**
   * Resolving means the provider ACCEPTED the message. Delivery truth arrives asynchronously
   * through provider callbacks into the same webhook intake (pack 12 rule 4).
   */
  send(msg: NotificationMessage): Promise<NotificationSendResult>;
}

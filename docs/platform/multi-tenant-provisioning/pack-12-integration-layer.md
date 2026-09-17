# Pack 12 — Third-Party Integration Layer (Payments, Notifications, Outbound Hooks)

> **SCOPE CORRECTED 2026-08-10 BY THE PRODUCT OWNER. Social-media publishing is OUT OF
> SCOPE and removed from this programme - see D9 in `context/DECISIONS.md`.** The signed
> outbound-hook mechanism, approved-destination allowlist and tenant-scoped subscriptions
> stay: they are real, they exist, and provisioning needs them to onboard an external AI
> receiver. Everything below about social targets, social adapters or a social content
> policy is superseded and must not be built. The outbound event scope is also narrower
> than parts of this document imply: three domains only - watchlist, topology, forensics -
> with no general catalogue for alert.created, camera.offline or visitor.logged.

**Outcome:** one place where Veyviz talks to the outside commercial world — payment
gateways, email/WhatsApp/push providers, and outbound webhooks (including social-media
posting when the owner defines it) — behind provider-agnostic interfaces, so switching
or adding a provider is an adapter, never a rewrite, and no product service ever holds a
provider credential or provider-specific code.

**Depends on:** Pack 01 (tenancy events to react to), Phase-0 email enablement.
**Feeds:** Pack 04 (invitation delivery), Pack 09 (checkout + margin guard), Pack 06
(dunning/suspension on failed payment — later), alerts/reports channels.
**Owner decisions:** **D3 — TAKEN 2026-08-09: Razorpay + PhonePe**, both behind the one
interface below; a tenant activates only on a recorded payment. **D9 — TAKEN 2026-08-09:
social publishing is OUT of scope, removed rather than deferred.**

> **CORRECTION at the top, because the wording below overstated what exists.** Design
> rule 5 reads as though the outbound dispatcher already covers the product's events. It
> does not. `services/integration-dispatcher` carries exactly **three** domains —
> watchlist, topology, forensics — on a **closed** event list. There is no
> `alert.created`, no `camera.offline`, no `visitor.logged`. A dispatcher existing is not
> the same as those events being available. Read rule 5 as "the mechanism exists for
> three domains", never as "outbound is covered".

> **A SECOND CORRECTION, and it blocks recurring billing.** The `PaymentProvider`
> interface below — as written here and as merged in
> `libs/shared/src/domain/integration-providers.ts` — is a **one-off payment** interface.
> It has no subscription, no mandate, no renewal, no cancellation and no dunning event,
> so **a monthly or yearly plan cannot be expressed in it**, and WI-8 below has no
> `renewal_failed` event to fire on. Both chosen providers bill recurring through
> customer-approved **mandates** (Razorpay Subscriptions / UPI AutoPay / e-mandate;
> PhonePe UPI AutoPay), which are asynchronous and do not exist at checkout time. The
> additive fix — `RecurringPaymentProvider extends PaymentProvider` plus five new events —
> is specified in
> [pack 13 § 5](./pack-13-plans-entitlements-and-billing.md#5-the-contract-gap-that-blocks-recurring-billing--fix-this-first).
> **Do not build adapter WI-3 against the one-off interface and call payments done.**

**Plans, entitlements and overrides are pack 13, not this pack.** This pack moves money
and messages; [pack 13](./pack-13-plans-entitlements-and-billing.md) decides what a tenant
is allowed to do as a result — including the Free tier, monthly/yearly subscriptions, and
operator grants (trial, comped, contributor). The seam: this pack's ledger is the only
thing that may say "paid"; pack 13's resolver is the only thing that may say "allowed".

## Current state (verified)

- Notifications: alerts email + AiSensy WhatsApp code paths exist in the alerts/reports
  services with per-tenant recipients in settings; ~~every channel is off in committed
  values; staging has no sender identity (00-current-state C5). Push has no credentials
  anywhere; `pushProviderMode: no-send`.~~
  **SUPERSEDED 2026-08-14 (session 18):** staging has email **on** (`report-email-enabled` and
  `alerts-email-enabled` both `'true'`) with the sender `product.services@veyviz.com` and five
  live Secret Manager SMTP secrets — register **O-4**. The FCM push identity now exists in
  `veyviz-staging` and is adopted by Terraform. **Remaining: no email has been sent from staging
  and no realm in the running Keycloak carries an `smtpServer` block.**
- `services/integration-dispatcher` exists and already does tenant-scoped outbound
  delivery with health probes split from liveness (task log 2026-08-03) — it is the
  natural home for outbound webhooks; do not build a second dispatcher.
- **No payment/billing code exists anywhere** (C20). Greenfield.

## Design rules

1. **Adapters, one per provider, behind stable interfaces owned by L0** in
   `libs/shared` (types only; no provider SDK ever leaks into a product service):

```ts
// libs/shared — types only. Amounts are integer minor units; never floats.
export interface PaymentProvider {
  createCheckout(input: {
    tenantId: string;
    intentId: string;
    amountMinor: number;
    currency: 'INR' | 'USD';
    description: string;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string; // = intentId; provider-enforced
  }): Promise<{ checkoutUrl: string; providerRef: string }>;
  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string>,
  ): { ok: true; event: PaymentEvent } | { ok: false; reason: string };
  refund(input: {
    providerRef: string;
    amountMinor: number;
    idempotencyKey: string;
  }): Promise<{ providerRef: string; status: 'refunded' | 'pending' }>;
}
export type PaymentEvent =
  | { kind: 'payment_succeeded'; intentId: string; providerRef: string; amountMinor: number }
  | { kind: 'payment_failed'; intentId: string; reason: string }
  | { kind: 'refund_completed'; providerRef: string };

export interface NotificationProvider {
  channel: 'email' | 'whatsapp' | 'push';
  send(msg: {
    tenantId: string;
    to: string;
    templateId: string;
    locale: 'en' | 'ar';
    variables: Record<string, string>;
    idempotencyKey: string;
  }): Promise<{ providerMessageId: string }>;
  // Delivery truth arrives async via provider callbacks -> the same webhook intake.
}
```

2. **A new small service `services/integration-hub`** hosts the payment adapters and
   the provider-webhook intake (raw-body signature verification **before** parsing;
   replay-window check; idempotency on `intentId`/`providerMessageId`; every event
   written to an inbox collection before any side effect — the outbox pattern this
   repo already uses, pointed inward). Notification adapters live where the callers
   already are (alerts/reports own sending today) but implement the shared interface,
   so consolidation into the hub later is mechanical, not a rewrite.
3. **Money truth is an append-only ledger** (`integration-hub` Mongo): every checkout,
   event, and refund with provider refs. The entitlement snapshot activation (Pack 09)
   reads "paid" from this ledger, never from a redirect URL — a customer returning on
   the success URL proves nothing; only the verified webhook does.
4. **Delivery truth, not send truth**, for notifications: sent / provider-accepted /
   delivered / failed as distinct recorded states (the WhatsApp dry-run "success while
   sending nothing" incident is the standing warning). The invitation flow (Pack 04)
   surfaces "invitation email failed" as its own state — never a silent green.
5. **Outbound hooks / social**: integration-dispatcher gains a generic signed outbound
   event (`tenant event -> registered destination`), reusing its existing per-tenant
   subscription + allowlist machinery and Pack 07 WI-3's approved-destination registry.
   A "post an alert summary to X/Instagram/WhatsApp-group" becomes: one adapter + one
   approved destination + one tenant setting. **No concrete social adapter is built
   until D9 names the targets and the content policy** (what is allowed to leave the
   platform — clips? thumbnails? counts only? — is a privacy decision, owner-only).
6. **Secrets**: provider keys live in Secret Manager, mounted CSI like every other
   secret; per-environment; never in values files; webhook endpoints are per-environment
   URLs registered with the provider by the operator (runbook step, documented).

## Work items

| WI  | What                                                                                                                      | Notes                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `integration-hub` scaffold + full monorepo registration (C13 checklist from pack 01 WI-1)                                 | includes the image-boots-in-container proof (delivery 03 rule)                                                                             |
| 2   | Webhook intake core: signature-verify, replay window, inbox, idempotency                                                  | opus-reviewed at xhigh — money path                                                                                                        |
| 3   | Payment ledger + `PaymentProvider` adapter #1 (per D3) + sandbox-mode E2E                                                 | provider sandbox in staging only                                                                                                           |
| 4   | Wire Pack 09: checkout step (auto-approve mode) reads ledger truth                                                        | operator-approved mode needs none of this — launch is not blocked on D3                                                                    |
| 5   | `NotificationProvider` conformance for the existing email + WhatsApp paths; delivery-truth states surfaced in settings UI | includes staging sender enablement evidence                                                                                                |
| 6   | Push provider adapter — **blocked on owner procurement** (FCM/APNs/Expo credentials, the store-release NO_GO list)        | interface ready, adapter dark                                                                                                              |
| 7   | Outbound-hook generic event in integration-dispatcher + approved-destination enforcement                                  | social adapters deferred to D9                                                                                                             |
| 8   | Dunning/suspension events into Pack 06 lifecycle (payment_failed -> grace -> suspend)                                     | **needs pack 13 WI-5's `renewal_failed` event first — it does not exist in the merged union.** Ladder + policy knobs are pack 13 § 7 (D11) |
| 9   | `RecurringPaymentProvider` contract extension, Razorpay + PhonePe subscription adapters, metering                         | **specified in pack 13** (WI-5/6/7/12); built by this lane                                                                                 |

## Verification

- Webhook forgery/replay drills: bad signature refused, replayed event idempotent,
  out-of-window refused — automated, per adapter.
- Ledger property test: no code path activates an entitlement without a
  `payment_succeeded` row (auto-approve mode) — asserted by test, not convention.
- Notification truth drill: kill the SMTP relay in staging; the invitation flow
  reports failure visibly (RCA class 2 check) and retries per policy.
- Gates: new service trips contracts catalog regen, data-authority + its checker list,
  cloudbuild, size budgets, helm render + parity, i18n for any UI (delivery 03).

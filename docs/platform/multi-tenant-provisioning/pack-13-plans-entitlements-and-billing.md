# Pack 13 — Subscriptions, Entitlements, Super-Admin Grants and GST Invoicing

**Outcome:** Veyviz bills the way a normal SaaS bills. Every tenant holds a monthly or
yearly subscription. A failed renewal gets three days, then service stops. Only a super
admin can put a tenant on a trial or a sponsored free tenure, and that tenure is
configurable and always bounded. Every rupee collected produces a GST-compliant tax
invoice, and every refund produces a credit note. Staging exercises the whole of that
path with zero-rupee payments through the real code, not around it.

**Depends on:** Pack 01 (tenant aggregate — `planId`/`entitlementRevision` already exist),
Pack 12 (payment adapters + webhook intake + money ledger), Pack 03 (the catalog
projection is how entitlement reaches consumers).
**Feeds:** Pack 06 (suspension is the end of the dunning ladder), Pack 07 (per-camera AI
grid is billed and enforced from here), Pack 09 (signup prices from this catalogue and
cannot provision without a recorded payment), Pack 02 (the operator portal is where a
grant is issued and audited), Pack 11 (see § 8 — the device-certificate correction).

## 0. Owner decisions — TAKEN 2026-08-09, this pack implements them

| #           | Decision                                                                                                        | Consequence                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **D3**      | Razorpay + PhonePe, one interface                                                                               | Both adapters; activation only on a recorded payment                                             |
| **D10**     | ~~Free tier with basic AI~~ **THERE IS NO FREE TIER.** Only monthly or yearly subscriptions                     | The `free` plan is deleted from the design. Free access exists only as a super-admin grant (§ 7) |
| **D11**     | **Grace period is 3 days. Then everything stops.**                                                              | A two-state ladder, not four (§ 8)                                                               |
| **D12**     | **Only a super admin may grant a tenant free access** — trial or sponsored — **and the tenure is configurable** | `platform.subscriptions.grant`, bounded end date mandatory (§ 7)                                 |
| **D13**     | **GST invoicing is mandatory**                                                                                  | § 9, and it constrains signup (GSTIN capture) and refunds (credit notes)                         |
| **STAGING** | Payments stay ON in staging; an **INR 0 payment qualifies as paid**                                             | A sandbox _adapter_, never a bypass branch (§ 10)                                                |

**HELD, NOT BUILT — the limited free preview.** The owner floated "see the live feed for
2 cameras, 1 minute at a time, free", then held it: _"lets just hold this concept. there
is no free."_ Recorded so it is not lost and not built. If it returns it is a **demo
surface**, not a plan: a time-boxed, camera-count-boxed, recording-free, AI-free preview
that never creates a tenant. Do not model it as a plan tier — a plan tier with a
one-minute limit would put a stopwatch into the entitlement resolver, which is the wrong
place for it.

## 1. Current state (verified 2026-08-09 on `origin/integration/mtp`)

Three hooks exist; nothing behind them does.

- **`planId` is a free-form string with no catalogue.** `services/tenancy/src/models/tenant.model.ts:67`
  declares it required; `tenancy.service.ts:406,:420,:427` validates only that it is
  non-empty text. Today `planId: "banana"` provisions a tenant.
- **`entitlementRevision` is a counter with no snapshot.** `tenant.model.ts:73`, carried
  through `identity-provisioner.ts:34`, `ai-integration.model.ts:224` and
  `libs/contracts/src/tenancy-commands.ts:124,:133,:414`, whose comment names "the
  single-writer entitlement snapshot (WI-5)". **Nothing computes it.**
- **The catalog projection has no entitlement surface.**
  `libs/shared/src/domain/tenant-catalog-projection.ts:209-217` carries `revision`,
  `generatedAt`, `discovery`, `workspaceCatalog`, `reportCatalog`,
  `operationsLedgerConfig`, `allowlists`, `lifecycle` — and nothing else. There is no
  channel to deliver a snapshot even once one exists.
- **`PaymentProvider` cannot express a subscription.**
  `libs/shared/src/domain/integration-providers.ts` has `createCheckout` / `verifyWebhook`
  / `refund` and three events (`payment_succeeded | payment_failed | refund_completed`).
  No subscription, no mandate, no renewal, no cancellation. **Monthly and yearly billing
  — the only two things we now sell — are not expressible in the merged contract.** § 11.
- **`services/integration-hub` is a scaffold** (17 files: bootstrap, health, mongo, boot
  proof). No adapter, no ledger, no intake, no invoice.
- `permission-catalog.ts:85` reserves `platform.entitlements.manage`.
- **No billing state in the lifecycle enum** (`tenant-catalog-projection.ts:157-175`):
  `SUSPENDED` exists but does not distinguish non-payment from an operator/abuse action.
  They need different customer messages, different reactivation paths, and different
  data-retention obligations.
- **No invoice, no tax, no GSTIN anywhere in the repo.** Greenfield.

## 2. The model we are copying, and why

Stripe Billing is the de-facto standard shape and the one Anthropic, OpenAI and most SaaS
run on or imitate. We copy its **state machine, its clock, its dunning and its entitlement
split** — not its API. Adopting the shape means every engineer who has seen SaaS billing
before already knows this system, and it means a future migration onto a billing vendor is
an adapter swap rather than a redesign.

Four ideas, and all four are load-bearing:

1. **A subscription is a state machine driven by a clock and by provider events**, not a
   boolean. Statuses below are Stripe's, kept name-for-name deliberately.
2. **Billing truth and product truth are separate.** The subscription says what was paid.
   The **entitlement snapshot** says what is allowed. One resolver maps the first to the
   second, and product code only ever reads the second. (Stripe shipped exactly this split
   as its Entitlements API after years of customers building it themselves.)
3. **The renewal clock is ours, and it reconciles.** Providers send webhooks; webhooks get
   lost. A period that ended with no event is a question to ask the provider, never an
   assumption in either direction.
4. **Invoices are immutable and sequentially numbered.** Corrections are credit notes.
   This is not a preference — under GST it is the law (§ 9).

### The subscription status machine

```
                   first payment confirmed
  incomplete ──────────────────────────────► active ◄──────────┐
      │                                       │ │              │
      │ 24h no payment                        │ │ renewal      │ payment
      ▼                                       │ │ succeeded    │ succeeded
  incomplete_expired                          │ └──────────────┘
                                              │
   trialing ──── trial ends, payment ok ──────┤
      │                                       │ renewal failed
      │ trial ends, no payment method         ▼
      └──────────────────────────────────► past_due  (GRACE: 3 days, D11)
                                              │
                                              │ grace elapsed / dunning exhausted
                                              ▼
                                          suspended_nonpayment
                                              │
                                              │ payment succeeded
                                              └──────────────► active

  cancelled  ── set from active/past_due by customer or operator; runs to period end
```

`sponsored` is **not** a status — it is a grant (§ 7) that sits beside a subscription in
`active` on a zero-price basis. Keeping it out of the status enum is what stops comped
tenants polluting revenue reporting (§ 7, the MRR rule).

## 3. Plans — monthly and yearly only

A plan is data, not code: seeded, versioned, editable only by
`platform.entitlements.manage` through the operator portal. **There is no free plan.**

| Field                       | Notes                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `planId`, `version`         | Published versions are immutable. Repricing = a new version; existing subscriptions keep theirs until their next renewal. |
| `term`                      | `monthly` \| `yearly` — those two, nothing else                                                                           |
| `priceMinor`, `currency`    | Integer minor units. Yearly is a **price**, not a code path.                                                              |
| `limits`                    | `EntitlementLimits` (§ 5)                                                                                                 |
| `perCameraAiPriceMinor`     | Pack 07: billed per camera × service pair from go-live                                                                    |
| `sacCode`, `taxRatePercent` | § 9 — the tax treatment is a property of the plan, not a hardcode                                                         |
| `publiclyListed`            | Off for negotiated/legacy plans so they never appear on signup                                                            |

### THE PRICING MODEL — usage-based per camera (owner-set 2026-08-12, supersedes the shape table above)

**The bill is not a fixed bucket. It is computed per camera, per AI service enabled on that
camera, every month.** A plan sets the _rate card_, the _retention_, the _support tier_, the
_available AI services_, and a _minimum billable camera count_ — never a hard camera cap.
Cameras are unlimited; you pay for what each one runs. This is exactly the pack-07 per-camera
grid as billing truth (§ 5, `maxCameraAiAssignments` is the counted thing, not `maxCameras`).

**Per-camera AI rate card (₹/camera/month, GST 18% added on top):**

| AI service         | `starter`       | `business` |
| ------------------ | --------------- | ---------- |
| Motion + Intrusion | ₹250            | ₹250       |
| Face recognition   | ₹500            | ₹500       |
| Tracking           | ₹1,000          | ₹1,000     |
| Number-plate (LPR) | — (not offered) | ₹1,000     |

**Recording mode (per camera, a storage choice, not an AI service):**

- **Full event recording** — recorded video clips for events, retained for the plan window.
- **Images-only** — event snapshots without recorded video (cheaper storage; owner-requested).

**The two launch plans:**

|                              | `starter`                             | `business` (proposed — owner to confirm)                              |
| ---------------------------- | ------------------------------------- | --------------------------------------------------------------------- |
| **Minimum billable cameras** | 2                                     | 10                                                                    |
| **Monthly floor**            | **₹500 + GST** (2 × Motion+Intrusion) | **₹2,500 + GST** (10 × Motion+Intrusion)                              |
| **Camera cap**               | none — add as many as you want        | none                                                                  |
| **AI available**             | Motion+Intrusion, Face, Tracking      | + Number-plate (LPR)                                                  |
| **Retention**                | 90 days                               | 180 days                                                              |
| **Recording modes**          | full or images-only                   | full or images-only                                                   |
| **Support**                  | standard                              | priority                                                              |
| **Extras**                   | —                                     | multi-site dashboards · scheduled email/WhatsApp reports · API access |
| **Yearly**                   | pay 10 months, get 12 (≈17% off)      | pay 10 months, get 12                                                 |
| `enterprise`                 | —                                     | negotiated, unlisted, operator-created (Tier D per D7)                |

**How a bill is computed** (`starter`, worked example): a shop with 4 cameras — 2 on
Motion+Intrusion, 1 also on Face, 1 on Tracking = (2×250) + (1×500) + (1×1000) = ₹2,000/month

- 18% GST = ₹2,360. If it had only 1 camera on Motion+Intrusion, the **₹500 floor** applies
  (2-camera minimum), + GST = ₹590.

**Consequences for the entitlement model (§ 5):** `maxCameras` is NOT a hard cap — it is a
_minimum billable count_ (`minBillableCameras`) plus "unlimited above". The resolver counts
`maxCameraAiAssignments` for the per-camera grid; `allowedAiServices` differs by plan (LPR is
`business`-only); `recordingRetentionDays` is 90 / 180; a new `recordingMode` per-camera value
carries full/images-only. The monthly charge is derived from the grid × rate card × count,
floored at the plan minimum — the subscription amount is **computed from usage, not a fixed
`priceMinor`**. Update §5's `EntitlementLimits` and the plan schema (T3-6) accordingly.

**STAGING SEED — unblocks the customer chain now.** Seed exactly these two plans (₹0 charged
in staging via the sandbox adapter, § 10; the rate card still drives the computed line items so
the invoice math is exercised). This is the plan catalogue `tenancy.service.ts` validates
`planId` against.

**Launch set (superseded shape, kept for history):** the earlier table read
`starter`/`business`/`enterprise` with fixed camera buckets (10/50) — that is **wrong for this
product**; the model is usage-based per the table above. `enterprise` remains negotiated,
unlisted, operator-created.

### OWNER ANSWERS 2026-08-12 — lapsed sign-in, yearly mechanics, per-tier screens

**A lapsed customer keeps a PAY-ONLY sign-in.** During the 3-day grace, full access. After
service stops (`suspended_nonpayment`), the customer can still LOG IN — but every product
screen refuses and routes them to a single "your subscription lapsed — pay to restore" page
with the pay action. Locking them out entirely would remove the one path by which they pay us,
so this is deliberate: stopped = product off, billing screen on. Reactivation on payment
restores everything within the Pack 06 SLA. (Clarifies § 8: "everything stops" means the
product stops, never the ability to sign in and pay.)

**Yearly = pay 10 months, get 12, charged once.** The yearly amount is `10 × the computed
monthly bill` (the per-camera × service grid × rate card), taken as one payment up front,
covering 12 months, renewing annually. Two months free is a _price_, never a separate code
path — the monthly computation runs, then ×10 for the yearly term. A mid-year camera/AI change
is prorated against the remaining months of the paid year.

**Screens per tier** — **SUPERSEDED 2026-08-19 by owner decision D15 (next section): features
are NOT welded to tiers.** The table below is retained as history only; the tier column pair no
longer gates any product feature. Read D15.

| Screen / capability                                        | `starter` | `business` | `enterprise` |
| ---------------------------------------------------------- | --------- | ---------- | ------------ |
| Live wall, Alerts, Recordings, Cameras & Sites, mobile app | ✓         | ✓          | ✓            |
| Per-camera AI purchased (Motion/Intrusion, Face, Tracking) | ✓         | ✓          | ✓            |
| Multiple sites (create/edit)                               | ✓         | ✓          | ✓            |
| **Cross-site / head-office rollup dashboard**              | —         | ✓          | ✓            |
| **Number-plate (LPR) screens**                             | —         | ✓          | ✓            |
| **Scheduled email/WhatsApp reports**                       | —         | ✓          | ✓            |
| **API access**                                             | —         | ✓          | ✓            |
| Priority support                                           | —         | ✓          | ✓            |
| Negotiated / custom                                        | —         | —          | ✓            |

These map to the entitlement snapshot's `allowedAiServices` + a menu/capability set the resolver
carries; a screen a plan does not include is hidden (not shown-then-refused), same as the mobile
capability-pack pattern. Enforce off the snapshot once T1-4 is live. **Per D15, the set the
resolver carries is the customer's MODULE SET, not a tier lookup.**

### OWNER DECISION D15 — 2026-08-19 — MODULES DECOUPLED FROM TIERS

The per-tier screen map above encoded features into tiers ("LPR = business only"). The owner
ruled that wrong for this product: a customer's feature set is dynamic and composed per
customer, on ANY tier. Real orders the model must serve without new code: Business with
Analytics but no LPR · Watchlist plus only dashboard+alerts · LPR+Analytics without Watchlist ·
Forensics+alerts and nothing else · LPR+Operations-Ledger+dashboard+alerts and nothing else —
and combinations nobody has predicted yet. The operator composes; the code never enumerates.

**The four-layer model, binding:**

1. **Tier** (`starter` / `business` / negotiated) carries ONLY capacity + service level:
   minimum cameras, retention days, multi-site, scheduled reports, priority support, API
   access — and therefore the floor price. **A tier never gates a product feature.**
2. **Modules** are sellable feature packs, à-la-carte on any tier, each with its own price
   line in the versioned rate card: `analytics`, `lpr`, `watchlist`, `forensics`,
   `operations-ledger`, and future ones. Forensics and Operations Ledger — previously
   platform-side only — become customer-sellable modules under this decision. Module keys map
   1:1 onto the existing capability-pack catalog (`libs/shared/src/domain/
capability-pack-catalog.ts`), which already bundles each module's menus, routes and
   permissions — the mechanism exists; only the mapping source changes.
3. **The per-camera AI grid stays billing truth** beneath the modules (owner ruling 2026-08-12,
   unchanged): which camera runs motion/intrusion, face, tracking, LPR.
4. **The entitlement snapshot** (§ 5) carries `tier attributes + moduleSet + camera grid`,
   resolved by the one resolver function. Screens and permissions follow the module set.
   Super-admin grants (D12) gift modules with an expiry — unchanged, now module-scoped.

**Console requirement (money track):** the customer detail page gains **Plan & Features** —
tier picker, module checkboxes, live price preview from the rate card, changes versioned and
effective per the repricing rules, grants with expiry alongside. Until that screen ships, module
composition is not operator-possible and must not be claimed.

**D15a — the entitlement fence (owner-accepted 2026-08-19, from a live review finding):**
today NOTHING stops a starter customer's own admin from self-granting business-tier abilities
through ordinary role editing — the pricing is unenforced against a paying customer's own
admin. The fence, binding: **a tenant admin can assign only abilities the tenant's own
moduleSet + tier attributes include.** Role editing stays free WITHIN that universe; abilities
outside it are not offered (hidden, never shown-then-refused — same ruling as screens). An
active super-admin grant (D12) extends the universe for its tenure; expiry shrinks it back,
and roles holding expired abilities lose them on next resolution, recorded, never silently.
Enforced at the IAM write path (server-side), not just the role-editor UI. This fence IS
D15's enforcement — without it, modules are pricing theatre.

**Schema consequence:** the plan schema gains `modules[]` with per-module price lines (extends
the T3-6 register gap: `publiclyListed`, `sacCode`, `term`, `version`, now `modules`); the
resolver keys menus/permissions on `moduleSet`; the per-tier screen map is not an input
anywhere. Migration: existing tenants' implicit tier-features convert to an explicit module set
(`starter` → base modules; `business` → base+LPR+reports+rollup) — recorded, reviewable,
per-tenant, never silent.

**D15b — drawing is a BASE TOOL, not a module (owner-ruled 2026-08-19, in his own words:
"drawing is not a feature that depends on a purchase or features like analytics, lpr, watchlist,
forensics etc. its an independent tool"):** the drawing/zone/rule surface belongs to no module
and to no tier. Every customer has it, on any plan, with any module set. It is NOT inside
`analytics` — an earlier framing of this question offered that reading and the owner rejected it.

The consequence chain, stated so no lane re-derives it wrongly: drawing a zone and setting a rule
on it is base product; the ALERT a crossed rule raises is base product (BILL-001 already gives
Alerts to every tier). What a customer must buy for that chain to produce anything is the
**per-camera AI service** on the camera in question — no AI on that camera means no measurements
arrive, so no rule can fire, without any entitlement gate needing to exist for it. The `analytics`
module remains the analytics SCREENS and reports built on top of stored measurements — dashboards,
trends, footfall — not the ability to draw or to be alerted.

**Fence consequence (D15a):** the drawing/rule permission keys are therefore part of every
tenant's ability universe and must never be fenced out by module composition. A fence that
withholds them is a defect, not a tier.

**D15c — a suspended customer receives NOTHING outbound (owner-ruled 2026-08-19, in his own
words: "suspended customer should not receive alerts emails, whatsapp or report or anything").**
This WIDENS the earlier ruling, which named only alert emails and WhatsApp. The binding rule:
while a customer is in a stopped lifecycle state, **no outbound message of any kind leaves the
platform on their behalf** — alert email, alert WhatsApp, push notification, scheduled report
email, report attachment delivery, digest, or any future channel. Alerts and reports are still
RECORDED in-product (the customer's own history stays complete and truthful; suspension is a
commercial state, not a data-loss event), and reactivation must NOT backfill a flood of the
messages withheld during suspension.

**This is a LIVE DEFECT today, not a refinement.** Measured 2026-08-19: there is no lifecycle
check anywhere in `services/alerts` (zero occurrences of `tenant_suspended`, `lifecycleState`
or `enforceTenantNotStopped`), the gateway's suspension guard runs only on human-session
branches, and the analytics rule path reaches alert creation over internal RPC which no guard
touches. The scheduled-report sender must be checked on the same basis — the ruling covers it
explicitly and it has not been audited. Every WhatsApp sent to a suspended customer is also a
direct cost to the platform.

**Enforcement principle:** the check belongs at the point of DELIVERY (the outbox claim/send
path), not at each producer. A producer-side check is a list that grows silently every time a
new sender is written; a delivery-side check covers every channel that exists and every channel
added later, which is the same reasoning D15a applies to the IAM write path.

**D15c CARVE-OUT — sign-in mail keeps working (owner-ruled 2026-08-20).** Asked and
answered explicitly, because "or anything" and BILL-001 pull in opposite directions here.
Keycloak sends two customer-facing messages OUTSIDE every delivery outbox: the staff
invitation (`services/iam/src/domain/tenant-invitation.service.ts:648` ->
`keycloak-admin.service.ts:654`, `execute-actions-email`) and the self-service password
reset served by the realm SMTP block (`keycloak-provisioner.service.ts:426`, `:1069`).

**Both keep working for a suspended customer.** The reason is BILL-001's pay-only
sign-in: a lapsed or suspended customer must be able to reach the billing screen and pay
to restore service. Blocking password reset would lock out anyone who has forgotten their
password, leaving a telephone call as the only route back — which turns a commercial state
into a support incident and costs us the payment we are trying to collect.

Everything else stays blocked exactly as D15c states: alert email, alert WhatsApp, push,
scheduled report email, report attachment delivery, digest, the outbound integration feed,
and any future channel.

**Boundary, so this does not widen by drift:** the carve-out covers mail whose ONLY purpose
is to let an existing user authenticate to their own account. It is not a general exemption
for "anything Keycloak sends", and a new realm-level email of any other kind is covered by
D15c rather than by this paragraph.

**D15d — "API access" is NOT a sellable module until it is a real product surface
(owner-ruled 2026-08-20: "do as per recommendation").** D15 layer 2 lists API access
among the sellable modules and BILL-001 gives it to `business`. Both were written against
a capability name, not against a measurement. Measured 2026-08-20 in
`libs/shared/src/domain/capability-pack-catalog.ts:146-164`, the `integrations` pack is
`metadataOnly: true`, declares `menuIds: []`, and grants exactly
`integrations.subscriptions.read|write` and `integrations.webhooks.deliver`. Together
with D9's closed event list that means what would actually be sold today is:

- **outbound only.** Veyviz pushes to a customer-supplied address; a customer's software
  cannot ask Veyviz for anything. There is no read API. "Give me my alerts from last
  week" and "list my cameras" have no door at all.
- **a narrow feed.** Only `watchlist.person.upsert|delete`, `watchlist.policy.upsert`,
  `topology.site|zone|camera.upsert|delete`, `forensics.search.requested|cancelled`.
  **Alerts do not travel this path** — alerts reach people, by email, WhatsApp and the
  app, never a customer's system.
- **no screen.** `menuIds: []` and `metadataOnly: true` mean a customer granted it sees
  nothing new and cannot enter their own destination address; someone would have to
  configure it for them out of band.

**Ruling: leave it off the sellable list.** The operator console's Plan & Features screen
must not offer API access as a tickable module while that is the state of it. This is the
same principle as `operations-ledger` — D15 names it sellable and no capability pack
exists, so composing it is refused by name rather than silently offered.

**Consequence for BILL-001's tier table:** the `business` row's "API access" line is
DEFERRED, not withdrawn. No customer has been sold it and no invoice references it, so
nothing needs unwinding. It returns to the sellable list when — and only when — three
things exist: a customer-facing screen to register a destination and see delivery
history, a documented event catalogue the customer can subscribe to, and a decision on
whether a read API is part of the offer. Each is its own work item, and none is in
flight.

**Recorded so it is not re-derived:** the outbound webhook mechanism itself is real and
built (`services/integration-dispatcher`, signed delivery, tenant-scoped destinations).
What is missing is the product around it. This ruling is about what may be SOLD, not about
deleting a working mechanism.

### REPRICING — raising per-camera rates over time, the fair way (owner-required 2026-08-12)

Market prices grow, so the rate card must be changeable — but a customer must never be
silently re-charged mid-term. The standard SaaS shape, and the one this pack adopts:

- **The rate card is versioned and immutable once published.** Raising "Face ₹500 → ₹600" is
  **publishing a new rate-card version**, never editing the old one. `platform.entitlements.manage`
  only; every publish audited (who, when, old → new).
- **A subscription pins the rate-card version it was created/last-renewed under.** Its monthly
  bill is always computed against its _pinned_ version. Changing the card does **not** re-rate a
  live subscription — this is what stops a customer's bill jumping without warning.
- **New signups get the newest published card immediately.**
- **Existing customers move to the new card at their NEXT RENEWAL, after advance notice.** Monthly
  customers get a T-30 notice (email + in-app) before the higher rate applies at their next
  renewal; a yearly customer keeps their rate for the whole paid year and is notified before it
  renews. They can cancel before the new rate takes effect — that is what makes a price rise fair
  and defensible.
- **Grandfathering is expressible:** an operator can pin a specific customer (or a legacy plan
  version) to an old card indefinitely — a negotiated hold, same mechanism as an unlisted plan.
- **Never retroactive.** A published invoice is immutable (§ 9); a rate change can only affect
  future periods, never a period already billed.

**Work item (adds to the pack-13 WI list):** rate-card versioning on the plan catalogue
(version, `effectiveFrom`, immutable-once-published); subscription pins `rateCardVersion`;
the renewal clock (§ 4) re-rates a subscription to the current card **only at renewal** and only
after the notice fired; operator "publish new rate card" screen (`platform.entitlements.manage`,
audited); the T-30 price-change notice reuses the pack-12 notification path (same unowned-delivery
seam as dunning, T3-4). Property-test: a live subscription's computed bill never changes until its
own renewal boundary, and never for an already-issued invoice.

**P0, one line:** `tenancy.service.ts:420` must stop accepting any non-empty string and
validate `planId` against this catalogue. Everything downstream assumes a plan means
something.

Upgrades take effect immediately with a prorated charge; downgrades take effect at period
end. A downgrade that would put the tenant below what they are already using (more cameras
than the new plan allows) is **refused at the point of change with the reason**, never
accepted and silently enforced later by cutting cameras off.

## 4. The billing clock — "payment status updated after the allowed period"

This is the mechanism the owner asked for, and it is where SaaS billing systems are
usually got wrong.

**Two independent drivers, deliberately:**

1. **Provider-driven.** The mandate charges at period end; the provider sends
   `renewal_succeeded` or `renewal_failed`; the intake records it and the subscription
   advances. This is the fast path and handles ~all normal renewals.
2. **Our reconciliation sweep** — the safety net. Every N minutes, find subscriptions
   where `currentPeriodEnd <= now(clock)` and no terminal event has been recorded for that
   period. For each, **ask the provider** `getSubscription()` and act on its answer.

**The rule that makes driver 2 correct, and it is RCA class 2 in its purest form: a
missing webhook is not evidence of anything.** It must never silently keep a lapsed tenant
active, and it must never suspend a paying customer because our own listener dropped a
message. The sweep converts silence into a question, and only the provider's answer moves
the state. If the provider is unreachable, the subscription stays where it is, the failure
is recorded and alarmed, and **the tenant is not touched** — an outage on our side or
theirs is not the customer's fault.

**Implementation constraints this repo has already paid for:**

- The sweep query is `{status: {$in: ['active','trialing','past_due']}, currentPeriodEnd: {$lte: now}}`
  with a compound index on exactly that pair. **Not a full-collection scan.** The reports
  scheduler ran `distinct()` every minute across the whole collection and burned 180m of
  CPU doing nothing anyone asked for; that defect is recorded and must not be re-created
  here.
- Claim/lease per subscription, copied from the IAM outbox pattern already used by the
  tenancy operation engine — two schedulers must never charge the same period twice.
- Every renewal attempt is idempotent on `{subscriptionId, periodStart}`. A retried sweep,
  a duplicated webhook and a manual operator retry all converge on one outcome and one
  invoice.
- The sweep is **off by default in a new environment and switched on explicitly**, and its
  health probe reports "last successful sweep at T" — a billing clock that stops is
  invisible otherwise, which is exactly how a 5 KB nightly backup went unnoticed for
  twelve days here.

## 5. The entitlement resolver — one function, deterministic, ordered

Owned by L1, in `libs/shared` as a pure function so the gateway, the web BFF and tenancy
compute the identical answer from identical input. The projection comment at
`tenant-catalog-projection.ts:13` already promises "ONE function"; this is it.

```
resolveEntitlement({ plan, subscription, grants, holds, now }) -> EntitlementSnapshot
```

Precedence, in this order and no other:

1. **Compliance holds** (legal hold, abuse suspension, deletion pipeline) — can only
   REMOVE. Nothing below restores what a hold takes away.
2. **Grants** — can only ADD or EXTEND. A grant can never reduce a tenant below what they
   paid for, so a mis-typed comp cannot silently downgrade a paying customer.
3. **Subscription status** — `active` / `trialing` → plan in full. `past_due` → plan in
   full (the 3 days are grace, not degradation). `suspended_nonpayment` /
   `incomplete_expired` / ended `cancelled` → the stopped set (§ 8).
4. **Plan limits.**

Every field carries its `source`, so the portal answers "why does this tenant have 20
cameras" with "plan gives 10, grant `g_7f21` (sponsored, ends 2027-03-01) adds 10" rather
than a number with no provenance. **A limit with no provenance is how a comp becomes
permanent.**

```ts
export type EntitlementLimits = {
  maxCameras: number;
  maxSites: number;
  maxCameraAiAssignments: number; // pack 07: the camera x service grid IS billing truth
  allowedAiServices: readonly string[];
  recordingRetentionDays: number;
  exportsEnabled: boolean;
  whatsappEnabled: boolean;
  apiAccessEnabled: boolean;
  supportTier: 'standard' | 'priority';
};

export type EntitlementSnapshot = {
  revision: number; // = tenant.entitlementRevision, monotonic
  resolvedAt: string; // ISO-8601 with offset
  planId: string;
  planVersion: number;
  state: 'active' | 'trialing' | 'grace' | 'stopped' | 'suspended';
  stateReason:
    | 'ok'
    | 'trial'
    | 'sponsored'
    | 'payment_failed'
    | 'trial_expired'
    | 'grant_expired'
    | 'cancelled'
    | 'operator_suspended'
    | 'compliance_hold';
  limits: EntitlementLimits;
  sources: Record<keyof EntitlementLimits, string>;
  effectiveUntil: string | null; // when this snapshot MUST be recomputed
};
```

`effectiveUntil` matters: a trial ending at midnight, or a grace window expiring, must
degrade **without anyone calling anything**. A consumer holding a snapshot past
`effectiveUntil` treats it as stale — not as permission.

## 6. Reading entitlement — the three states, mandatory everywhere

If the snapshot cannot be read, that is **`unresolved`**, never "no plan" and never "no
cameras". Every read site handles exactly three outcomes:

| Outcome          | Behaviour                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| resolved-allowed | proceed                                                                                            |
| resolved-refused | refuse **and name the reason to the user** ("your subscription ended on 3 March — pay to restore") |
| unresolved       | serve **last known good**, say the check is unavailable, retry, alarm                              |

Degrading a paying customer because our own lookup failed is the same defect that once
printed "Segments: 0" over a failed request and "System healthy" from a failed stats
fetch. On a billing surface it also generates a support ticket and a refund.

## 7. Super-admin grants — trial and sponsored (D12)

Only a holder of the new permission **`platform.subscriptions.grant`** may issue one. This
is deliberately separate from `platform.entitlements.manage` (which edits the price list):
giving away revenue and editing the price list are different powers and should be
separately grantable.

```ts
export type EntitlementGrant = {
  grantId: string;
  tenantId: string;
  kind: 'trial' | 'sponsored' | 'partner' | 'contributor' | 'migration' | 'goodwill';
  planId: string; // which plan they get for free
  adds?: Partial<EntitlementLimits>; // optional extras ON TOP; ADDITIVE only
  effectiveFrom: string;
  effectiveUntil: string; // MANDATORY - tenure is always bounded (D12)
  onExpiry: 'require_payment' | 'suspend';
  reason: string; // required, free text, shown in the portal AND to the tenant
  createdBy: string;
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  revokedBy?: string;
  revokedAt?: string;
  revokeReason?: string;
};
```

Rules, none negotiable:

- **The tenure is configurable and always bounded.** `effectiveUntil` is required. A
  perpetual grant is not expressible. If one is ever genuinely needed, it is a new decision
  and it takes a second approver — an end date is the only thing that guarantees somebody
  looks at the arrangement again.
- **Append-only.** Revoking writes a revocation, never an edit or a delete. Who gave whom a
  free year, when, and why, must survive.
- **Expiry is automatic and needs no job to be correct.** The resolver takes `now`; an
  expired grant simply stops contributing. The sweep exists to recompute snapshots and send
  notice, never to be the thing that enforces expiry.
- **A grant never lifts a compliance hold, never bypasses tenant isolation, never crosses
  a tenant boundary.** Guaranteed by the precedence order in § 5, and shipped with a test
  proving it.
- **Expiring grants are announced** at T-30 / T-7 / T-1 to the tenant admin **and** into
  the operator queue. A sponsored year ending in silence, with a customer's cameras going
  dark unannounced, is worse than the invoice.
- **The customer can see it** on their own billing screen — "Contributor grant: Business
  plan free until 1 Mar 2027". Hiding it produces the support ticket that starts "why did
  my cameras stop".
- **Comped tenants are excluded from revenue metrics.** A sponsored tenant is not MRR. If a
  comp is modelled as a paid subscription, every revenue number the business runs on is
  wrong — this is why `sponsored` is a grant and not a subscription status.
- **`trial` converts or stops.** `onExpiry: 'require_payment'` moves the subscription to
  `incomplete` with a payment prompt; `'suspend'` goes straight to stopped. There is no
  third option where a trial quietly continues.

## 8. What "everything stops" means — precisely (D11)

Three days of grace, then service stops. Two states, not four:

| Stage                              | Trigger                | Customer keeps                                                  | Stops                                                                       |
| ---------------------------------- | ---------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `active`                           | —                      | everything                                                      | —                                                                           |
| `grace` (`past_due`)               | first `renewal_failed` | **everything, unchanged**                                       | nothing. Retries + notice on day 0, 1, 2                                    |
| `stopped` (`suspended_nonpayment`) | 3 days elapsed         | data already recorded, retained per the plan's retention window | web login, phone, live view, recording ingest, AI, exports, API, publishers |

The dunning schedule inside the 3 days: retry at +0h, +24h, +48h; notice on each
(email + in-app banner + WhatsApp where enabled), the day-2 message stating plainly that
service stops tomorrow. Escalating and unmissable — a security system going dark must
never be a surprise.

### Three things that stopping must NOT do

1. **Stopping is not deleting.** Footage already recorded is retained for the plan's
   retention window and then handled by the **Pack 06** lifecycle with its holds and
   approvals. Billing may stop a service; **only Pack 06 may delete.** A failed card must
   never be able to destroy a customer's evidence.
2. **Stopping must not revoke device certificates — and two packs currently disagree.**
   Pack 06 WI-2 says certificates are "**not** revoked on suspend (reactivation must not
   require vendor re-onboarding); they are refused while suspended". Pack 11 rule 2 says
   suspension "**revokes** the device certificates". **Pack 06 is correct and pack 11 is
   corrected by this pack.** Revoking a device cert on a 3-day payment lapse means
   re-enrolling every box — an engineer visit per site, to recover from a card that
   expired. Suspension refuses stream authorization; identity survives.
3. **Reactivation is one click and takes seconds.** A successful payment runs a saga:
   record → resolve → recompute snapshot → bump revision → project → confirm every
   consumer acked. Same SLA as suspension (humans ≤ 60 s, machine ingest ≤ 120 s, per
   Pack 06). Nobody re-enrols anything, nobody visits a site, nobody re-onboards a vendor.

**One question for the owner, with a recommendation.** Stopping recording ingest at day 3
leaves the customer's premises unmonitored. That is their choice to make about their own
bill, and the notices above make it informed — so the recommendation is: **stop it, as
written.** If instead you want recording to continue while everything else stops (an
argument exists: a security product going dark has physical consequences a CRM does not),
say so and it becomes a plan-level flag. Do not decide this silently in code.

## 9. GST invoicing (D13)

**Mandatory.** Every collected payment produces a tax invoice; every refund produces a
credit note. This is legal compliance, not a feature — and every field below exists
because CGST Rule 46 asks for it.

> **A qualified CA signs this off before the first live invoice.** Everything below is the
> engineering shape, verified against the rules as understood, and it is not tax advice.
> Rates, thresholds and the e-invoicing turnover trigger change; the design keeps all of
> them as **data**, never as constants in code, precisely so a change is a configuration
> edit and not a release.

### The invoice document

| Field                                                                                 | Source                                                                                                                          |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Supplier legal name, address, **GSTIN**                                               | Platform billing-entity config (per environment)                                                                                |
| **Invoice number** — consecutive, unique per financial year, ≤16 chars, `A-Z 0-9 - /` | § 9.1                                                                                                                           |
| Date of issue                                                                         | Billing clock                                                                                                                   |
| Recipient name, address, **GSTIN** if registered                                      | Captured at signup (§ 9.3)                                                                                                      |
| **SAC code** + description                                                            | Plan (`sacCode`; SaaS subscription is typically **997331**, licensing services for the right to use software — the CA confirms) |
| Taxable value (post-discount)                                                         | Ledger                                                                                                                          |
| **CGST + SGST, or IGST** — rate and amount                                            | § 9.2                                                                                                                           |
| **Place of supply** with state name                                                   | § 9.2                                                                                                                           |
| Reverse charge applicability                                                          | Config; not typical for domestic B2B SaaS                                                                                       |
| Signature / DSC                                                                       | Platform config                                                                                                                 |

India's financial year runs **1 April – 31 March**; the numbering series resets there, not
in January.

### 9.1 Invoice numbering — the part that is easy to get wrong

A monotonic sequence per **(billing entity, financial year, series)**, allocated inside the
same transaction that issues the invoice. **Never** derived from a timestamp, a UUID, or a
count of existing rows.

- **Gaps are an audit problem.** If a number is allocated and the invoice then fails, the
  number must still be accounted for — issue a voided invoice for it rather than skipping.
- **Issued invoices are immutable.** A wrong invoice is corrected by a credit note plus a
  new invoice. There is no edit path, and the API must not offer one.
- Test/staging invoices use a **separate series** (§ 10) and can never consume a real
  number.

### 9.2 Place of supply and the tax split

Determined per invoice, stored on it, never recomputed later:

- **Recipient in the same state as the supplier** → CGST + SGST (9% + 9% at the current
  18% rate).
- **Recipient in a different Indian state** → IGST (18%).
- **B2B registered** → place of supply is the recipient's registered location.
  **B2C** → the address on record; absent that, the supplier's location.
- **Recipient outside India, paid in convertible foreign exchange** → export of services,
  **zero-rated**, supplied under LUT (or with IGST and a refund claim). Requires the LUT
  reference on the invoice and forex-receipt evidence retained.

The supplier state comes from the billing-entity config, so a future second entity does not
need a code change.

### 9.3 Capture, at signup, before checkout

- **GSTIN** (optional — a B2C customer has none): 15 characters, `2-digit state code +
10-char PAN + entity number + 'Z' + check digit`. Validate the format and the check digit
  locally; verifying against the GSTN API is a later enhancement, not a launch blocker.
  Store the legal name exactly as registered.
- Billing address with **state**, because that is what selects the tax split.
- The GSTIN is what lets a business customer claim input credit. Getting it wrong or
  missing it costs them money and produces a support ticket and a credit note.

### 9.4 Credit notes

Issued on any refund, cancellation, or downward revision. Carries its own sequence, cites
the original invoice number and date, and reverses the same tax heads in the same
proportion. Under Section 34 a credit note must be declared by the earlier of **30 November
following the end of that financial year** or the date of the annual return — so a refund
policy allowing arbitrary backdated refunds is a compliance problem, not just a finance
one. The refund path therefore refuses to credit an invoice past its declarable window and
routes the case to an operator.

### 9.5 E-invoicing (IRN) — build the hook, not the integration

E-invoicing through the IRP (invoice registration portal), producing an IRN and a signed
QR code, becomes mandatory above an aggregate-turnover threshold (₹5 crore at the time of
writing). Below it, a normal tax invoice is correct.

Design for it now, integrate when the threshold is crossed: the invoice document carries
nullable `irn`, `ackNo`, `ackDate`, `signedQr`; an `EInvoiceProvider` interface sits beside
`PaymentProvider`; and the switch is **configuration**, not a rewrite. Attempting the
integration before it is required is work with no user.

### 9.6 Build or buy

Recommendation: **generate the invoice ourselves, keep the numbering and the ledger,** and
treat any accounting package (Zoho Books, ClearTax, Tally) as an **export**, not as the
system of record. Reason: the invoice must be issued in the same transaction as the money
event to keep numbering sound, and an outbound API call inside that path is a failure mode
you cannot recover from cleanly. Providers' own invoicing products (Razorpay Invoices) are
tied to the provider — the moment there are two providers, which is now the case, an
invoice can no longer live inside either.

## 10. Staging — the whole product testable, payments still on

The owner's requirement, stated exactly: _"That doesn't mean turn the payment feature off.
But say if it's staging, payment of INR 0 is qualified as paid."_

**The answer is an adapter, never a branch.** A `if (env === 'staging')` in the activation
path is precisely the RCA class-3/class-4 shape that eventually ships: a decoy config, a
gate that fails open, one deploy away from letting production activate tenants for free.

### `SandboxPaymentProvider`

A third adapter implementing the same `RecurringPaymentProvider` interface as Razorpay and
PhonePe, selected by `PAYMENT_PROVIDER_MODE = razorpay | phonepe | sandbox`. It:

- issues checkouts and subscriptions of `amountMinor: 0` that **succeed immediately**;
- **emits real events into the real webhook intake**, signed with a staging-only key from
  Secret Manager — so signature verification, replay-window checks, the inbox, idempotency
  and the ledger are all exercised, not bypassed. **Staging must exercise MORE of the path
  than a stubbed test, not less;**
- writes real ledger rows with `isTest: true` and `amountMinor: 0`, so the activation rule
  ("no activation without a recorded payment") is unchanged and untouched;
- supports the whole lifecycle — mandate approval, renewal success, and **renewal failure
  on demand**, so the 3-day dunning ladder can actually be tested;
- produces invoices in a **separate test series** that can never consume a real GST number,
  clearly marked, never filed.

### Three guards, because this is the one adapter that must never run in production

1. **Fail-closed at boot.** If `PAYMENT_PROVIDER_MODE=sandbox` resolves in a production
   environment, the service **throws at startup** and crash-loops. It does not warn, and it
   does not fall back — a service that will not start is a visible failure; a service that
   quietly accepts free payments is not.
2. **A deploy gate.** `validate-helm-runtime-chart.mjs` gains a rule: production values may
   never render sandbox mode, and a test-series invoice prefix may never appear in a
   production render. Ships with a mutation test proving the rule goes red — per
   delivery/03, and because the public-IP validator already shipped once as a gate that
   could not fail.
3. **Visible in the product.** Every staging screen that shows billing carries a
   test-mode marker, and every test invoice says so on its face. Nobody should ever be
   unsure which mode they are looking at.

### The billing test clock

A 3-day grace period cannot be tested by waiting three days, and a yearly renewal cannot be
tested at all without one. `BillingClock` is injected everywhere the billing code asks the
time:

- production: system time, and the advance endpoint **does not exist** (same boot
  assertion as above);
- non-production: system time plus a stored offset, advanced only through a
  `platform.billing.clock.advance`-gated endpoint, every advance written to the audit log.

This is what makes the owner's ask — "ensure I can test the entire product" — actually
true: sign up, pay ₹0, run a tenant, advance the clock 30 days, watch the renewal, force a
failure, watch the 3-day ladder, pay again, watch reactivation. Minutes, not months.

## 11. The contract gap that blocks all of this — fix it first

`PaymentProvider` as merged is a **one-off payment** interface. Both chosen providers bill
recurring through **mandates**, which are asynchronous customer-approved objects that do
not exist at checkout time (Razorpay Subscriptions / UPI AutoPay / e-mandate; PhonePe UPI
AutoPay).

Stated plainly: **as merged, a customer can pay once and can never be charged again.** No
renewal can succeed or fail, no mandate can be revoked, and pack 12 WI-8 ("payment_failed
→ grace → suspend") has no event to fire on. Since there is now no free tier, every single
tenant depends on this working.

**L0 contract request (additive; nothing merged changes shape):**

```ts
export type PaymentSubscriptionInput = {
  tenantId: string;
  subscriptionId: string;
  planId: string;
  planVersion: number;
  term: 'monthly' | 'yearly';
  amountMinor: number;
  currency: PaymentCurrency;
  startAt: string;
  trialEndsAt?: string;
  idempotencyKey: string; // = subscriptionId
};

export type PaymentMandateState =
  | 'pending_customer_approval'
  | 'active'
  | 'paused'
  | 'revoked'
  | 'failed';

export interface RecurringPaymentProvider extends PaymentProvider {
  createSubscription(
    i: PaymentSubscriptionInput,
  ): Promise<{ providerRef: string; approvalUrl: string; mandateState: PaymentMandateState }>;
  cancelSubscription(i: {
    providerRef: string;
    atPeriodEnd: boolean;
    idempotencyKey: string;
  }): Promise<{ providerRef: string; cancelsAt: string | null }>;
  getSubscription(i: { providerRef: string }): Promise<{
    mandateState: PaymentMandateState;
    status: string;
    currentPeriodEnd: string | null;
  }>;
}
```

with `PaymentEvent` extended by:

```
| { kind: 'mandate_approved';       subscriptionId: string; providerRef: string }
| { kind: 'mandate_revoked';        subscriptionId: string; providerRef: string; reason: string }
| { kind: 'renewal_succeeded';      subscriptionId: string; providerRef: string;
    amountMinor: number; periodStart: string; periodEnd: string }
| { kind: 'renewal_failed';         subscriptionId: string; providerRef: string;
    reason: string; attempt: number }
| { kind: 'subscription_cancelled'; subscriptionId: string; effectiveAt: string }
```

`RecurringPaymentProvider` **extends** rather than replaces `PaymentProvider`, so a
one-off-only adapter stays valid and no merged code changes.

**A mandate approval is a second customer interaction**, minutes to hours after checkout.
The 10-minute signup SLA (Pack 09) is therefore measured on the **first payment**;
auto-renewal setup completes afterwards and must never sit on the provisioning critical
path.

## 12. The RCA classes, applied here by name

- **Class 2 (failure as a successful empty result) — the dangerous one.** § 6's three
  states, and the § 4 rule that a missing webhook is a question rather than a verdict.
- **Class 3 (a gate that fails open).** The entitlement gate derives its facts by walking
  the code, never from a hand-maintained list a new screen can be absent from (WI-17). The
  sandbox-mode gate ships with a mutation test.
- **Class 4 (config that changes nothing).** Every plan limit lands with the code that
  enforces it plus a test proving that changing the limit changes behaviour. A limit field
  nobody reads is worse than no field — it will be sold.
- **Class 1 (heavy client at module scope).** Razorpay/PhonePe SDKs are constructed lazily
  inside the adapter, never at import. `libs/shared` stays SDK-free and browser-safe.

And one specific to money: **never trust a redirect.** A customer landing on the success
URL proves nothing. Only a signature-verified webhook, written to the inbox before any side
effect, may activate or renew.

## 13. Work items

| WI  | What                                                                                                                                                                                                                                                                          | Model / review       | Notes                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------- |
| 1   | **Plan catalogue** model, seed, versioning; `planId` validated against it (`tenancy.service.ts:420`)                                                                                                                                                                          | sonnet / sol         | P0. No free plan exists                                                     |
| 2   | **`resolveEntitlement`** + snapshot type (L0 contract request)                                                                                                                                                                                                                | **opus xhigh** / sol | precedence order is the security argument; property-tested                  |
| 3   | Entitlement snapshot written by tenancy, single writer, `entitlementRevision` bumped                                                                                                                                                                                          | opus / sol           | the WI-5 the contracts comment already promises                             |
| 4   | **Entitlement surface on the catalog projection** + consumer ack (`tenant-catalog-projection.ts:209`)                                                                                                                                                                         | opus / sol           | additive; the coherence `superRefine` must cover it                         |
| 5   | **`RecurringPaymentProvider`** contract extension + event union (§ 11)                                                                                                                                                                                                        | sol / **opus**       | blocks 6–9; L0 merges                                                       |
| 6   | **Subscription aggregate + status machine** (§ 2) with the full transition table tested                                                                                                                                                                                       | **opus xhigh** / sol | statuses are Stripe's, name-for-name                                        |
| 7   | Razorpay adapter: subscription create/cancel/get, mandate + renewal webhooks                                                                                                                                                                                                  | sol / **opus xhigh** | sandbox creds only; no live keys in any environment                         |
| 8   | PhonePe adapter, same interface (UPI AutoPay mandate)                                                                                                                                                                                                                         | sol / **opus xhigh** |                                                                             |
| 9   | **Money ledger** in integration-hub; the only activation truth; append-only                                                                                                                                                                                                   | opus / sol           | `isTest` flag                                                               |
| 10  | **Billing clock**: renewal sweep (indexed, leased, idempotent) + provider reconciliation (§ 4)                                                                                                                                                                                | **opus xhigh** / sol | a missing webhook is a question, never a verdict                            |
| 11  | **Dunning ladder**: 3-day grace, retries at 0/24/48h, escalating notices, then stop (§ 8)                                                                                                                                                                                     | opus / sol           | + the two new lifecycle states                                              |
| 12  | **Suspension semantics fix**: certificates refused, not revoked; correct pack 11 rule 2                                                                                                                                                                                       | opus / sol           | otherwise a 3-day lapse costs an engineer visit per site                    |
| 13  | **Super-admin grants** (§ 7): model, append-only store, `platform.subscriptions.grant`, bounded tenure, portal create/revoke, audit row                                                                                                                                       | opus / sol           | comped tenants excluded from revenue metrics                                |
| 14  | Grant + trial expiry notices (T-30/7/1) and operator queue items                                                                                                                                                                                                              | sonnet / sol         | uses pack 12 notification providers                                         |
| 15  | **GST invoicing** (§ 9): document, transactional numbering per FY, place-of-supply and tax split, immutability, PDF, retention                                                                                                                                                | **opus xhigh** / sol | CA sign-off before the first live invoice                                   |
| 16  | **Credit notes** (§ 9.4) incl. the declarable-window refusal                                                                                                                                                                                                                  | opus / sol           |                                                                             |
| 17  | **Entitlement enforcement gate** — structural, derived, mutation-tested (§ 12)                                                                                                                                                                                                | **opus** / sol xhigh | never a supplied list                                                       |
| 18  | **`SandboxPaymentProvider`** + boot assertion + deploy gate + test-invoice series (§ 10)                                                                                                                                                                                      | opus / sol xhigh     | the gate's mutation test is mandatory                                       |
| 19  | **Billing test clock** + `platform.billing.clock.advance`, absent in production (§ 10)                                                                                                                                                                                        | sonnet / **opus**    | this is what makes staging testable                                         |
| 20  | Daily **metering** rollup, idempotent per `{tenantId, date}`                                                                                                                                                                                                                  | sonnet / sol         | invoice lines + the "is this comp worth it" question                        |
| 21  | Customer billing screen: plan, usage, invoices, grants with reason + end date, pay-now                                                                                                                                                                                        | sonnet / sol         | en + ar in the same PR                                                      |
| 22  | Operator billing surfaces: subscription state, grant issue/revoke, invoices, credit notes, revenue excluding comps                                                                                                                                                            | sonnet / sol         | `platform.entitlements.manage` + `platform.subscriptions.grant`             |
| 24  | **Offline payment recording** — an operator records a bank-transfer/NEFT/cheque payment against an issued invoice (enterprise customers pay this way, not by checkout). Writes the same ledger row, same activation truth, audit-logged, `platform.entitlements.manage` gated | opus / sol           | closes the enterprise gap: negotiated customers never touch a checkout page |
| 25  | **Dispute/chargeback intake** — provider dispute webhooks recorded in the ledger; a disputed payment moves the subscription to `past_due` (grace ladder, never instant stop); operator queue item                                                                             | sonnet / sol         | small but real: a chargeback today would be invisible                       |
| 23  | E-invoicing hook (nullable IRN fields + `EInvoiceProvider` interface), **no integration**                                                                                                                                                                                     | sonnet / sol         | § 9.5 — build the seam, not the client                                      |

**Lane ownership** — no new lane; the existing matrix absorbs this. **L0**: contract
changes (2, 4, 5). **L1**: resolver, snapshot, projection surface, plan catalogue, grants,
dunning-to-lifecycle, the suspension fix (1, 2, 3, 4, 11, 12, 13). **L7**: adapters,
subscription aggregate, ledger, billing clock, invoicing, credit notes, sandbox, test
clock, metering (5–10, 14–16, 18–20, 23). **L3**: operator surfaces (22). **L8**: customer
billing screen + signup pricing and GSTIN capture (21, § 9.3). **L10**: the two gates
(17, 18's rule).

## 14. Verification

- **Status-machine table test** (WI-6): every transition in § 2 asserted, and every
  transition NOT in it refused. A subscription cannot go `suspended_nonpayment → active`
  except through a recorded payment.
- **Resolver property tests** (WI-2, exhaustive not exemplary): a grant can never reduce a
  limit; a hold always wins; an expired grant contributes nothing at `now`; a paying
  customer with a mis-typed comp never loses entitlement; the result depends on precedence,
  not input order.
- **Dunning drill, on the test clock:** force `renewal_failed`, advance 24h/48h/72h, assert
  the three notices went out, that nothing degraded during grace, that stop happened at day
  3, that **no data was deleted** and **no certificate was revoked**, and that paying
  restores everything within the Pack 06 SLA.
- **Reconciliation drill:** drop the webhook entirely. The sweep must ask the provider and
  act on its answer. Then make the provider unreachable: the tenant must not move in
  either direction, and an alarm must fire.
- **Out-of-order and forgery drills** per adapter: a `renewal_succeeded` arriving after a
  `mandate_revoked` must not reactivate; bad signature refused; replay idempotent; events
  applied by provider timestamp with an idempotency key, never arrival order.
- **Unresolved-entitlement drill (class 2):** make the entitlement read fail; assert no
  screen and no service renders "no cameras" or "no plan" — every one reports _unresolved_
  and serves last-known-good.
- **Invoice conformance:** every Rule-46 field present; numbering strictly sequential with
  no gaps across a simulated financial-year boundary and a forced mid-issue failure;
  intra-state vs inter-state vs export each produce the right heads; a credit note reverses
  exactly; an issued invoice cannot be mutated by any code path.
- **Sandbox containment:** production render refuses sandbox mode (mutation-tested); the
  service refuses to boot in production with sandbox configured; a test invoice number can
  never appear in a real series.
- Standard bundle: contracts catalog regen, data-authority registration for the new
  collections, cloudbuild + size budget for integration-hub, helm render + parity, i18n
  en+ar, and the container-boot proof on integration-hub's first real merge.

## 15. Owner items still open

| Item                                                                                   | Why it needs you                                              |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Prices** for `starter` and `business`, monthly and yearly                            | Only you can set them; the catalogue shape is ready           |
| **Billing entity details**: legal name, address, state, GSTIN, DSC                     | Every invoice carries them; no invoice can issue without them |
| **CA sign-off** on § 9 before the first live invoice, and confirmation of the SAC code | Tax law, not engineering                                      |
| **Razorpay + PhonePe merchant accounts** (sandbox first, live later)                   | Procurement; sandbox unblocks all of WI-7/8                   |
| **Does recording stop at day 3, or continue?** (§ 8, recommendation: stop)             | A physical-safety judgement about your customers' premises    |
| Whether a **perpetual** grant should ever be possible (§ 7, currently not expressible) | Recommendation: keep it impossible                            |

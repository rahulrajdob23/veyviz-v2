# Pack 09 — Self-Service Signup and the 10-Minute SLA

**Outcome:** a prospective customer answers a short questionnaire — plan, camera count,
sites, region, AI on/off, company details — and, for Tier S, goes from submit to
invitation email in ≤ 10 minutes with a live progress page. "Like delivering a pizza":
the kitchen (Packs 01–04) is what makes it possible; this pack is the counter, the
order ticket, and the promise on the box.

**Depends on:** Packs 03 + 04 complete and certified in staging. Owner decisions D3
(payments / approval mode) and D7 (whether Tier D is sold at launch).

## Current state (verified)

- The only public signup surface is `apps/web/app/[locale]/register` — a single-tenant
  cookie-setter that redirects to Keycloak's hosted registration, which is disabled on
  every realm (`registrationAllowed: false`). There is nothing to extend; this is a new
  surface.
- No billing/commerce integration exists anywhere in the repo (C20).
- Capacity is a real constraint, not a formality: the current cell has run at an exact
  CPU reservation tie, and measured burn is ~5× the owner's cost ceiling with 4 tenants
  [task-log records]. Per-namespace billing labels were enabled 2026-08-03, so
  per-tenant cost data accumulates from then.

## The honest SLA arithmetic (Tier S)

| Segment | Budget |
| --- | --- |
| Intent validation + placement + reservations | < 30 s |
| Keycloak realm + clients + roles | 30–60 s |
| IAM role bootstrap | < 15 s |
| Catalog projection observed by all consumers | ≤ 60 s (cache TTL bound) |
| Verification canary | 1–3 min |
| Invitation email dispatch + delivery | < 2 min (provider-dependent) |
| **Total** | **~4–7 min typical; 10 min is the P95 promise** |

What is **excluded** from the promise, stated on the progress page: camera hardware
onboarding (physical), AI vendor onboarding (their key ceremony, Pack 07), Tier D
infrastructure (hours, D7), and email delivery delays outside our control.

## Work items

### WI-1 — Questionnaire → tenant intent

- Public (unauthenticated) flow on the web app: plan, camera count, number of sites,
  region, AI interest, WhatsApp/email preferences, company + first-admin email. Output
  is a `tenant intent` (Pack 01 DRAFT tenant + entitlement snapshot draft) — nothing is
  provisioned yet.
- Abuse controls from day one: rate limits per IP, email verification of the first-admin
  address **before** provisioning starts (the verification email is also the earliest
  smoke test of the tenant's email deliverability), disposable-domain policy, and a
  global kill switch.
- Strings en+ar; no tenant enumeration (the flow never reveals whether a slug/realm
  exists — slug is assigned, not chosen, or checked only after email verification).

### WI-2 — Approval mode and payments (owner decision D3)

Launch modes, switchable per plan:

1. **Operator-approved** (recommended launch): intent lands in the Pack 02 operations
   queue; one click by a `platform.tenants.approve` holder starts the saga. Removes the
   fraud/cost risk while the margin data (WI-5) accumulates.
2. **Auto-approved**: policy checks replace the human (verified email + plan payment +
   capacity green). Requires D3's payment provider integrated: checkout before
   provisioning, webhook confirms → saga starts. Payment integration is scoped here but
   built only after D3.

### WI-3 — Capacity + placement guard

- Per-cell capacity model in tenancy: tenant cap, reserved headroom (CPU/memory from
  the cell's known envelope), camera-count budget. Placement (Pack 03 step 3) refuses
  when a cell is full and queues the intent with an honest ETA instead of overselling
  a cell into eviction territory.
- Cell registry starts with two rows (staging, production shared cell) and is the hook
  for Tier D later.

### WI-4 — Customer-visible progress page

- Tokenized public status URL (no login yet — the customer has no account until the
  invitation): shows the saga's step timeline in customer words ("Setting up your
  secure workspace", "Verifying isolation", "Sending your invitation"), never internal
  identifiers.
- Terminal states: done (check your email), needs-attention (we'll contact you), with
  operator alerting on any intent stuck > SLA.

### WI-5 — Quota enforcement + margin guard

- Entitlement limits (cameras, sites, streams, retention days, publishers) enforced at
  the owning services' write paths (topology camera registration, recordings retention,
  publisher creation) reading the entitlement snapshot — enforcement points enumerated
  and each carries a test.
- Margin guard before auto-approval GA: per-tenant cost readout from the billing export
  (labels enabled 2026-08-03) joined against plan price; an owner-facing report in the
  portal. Auto-approve stays off for any plan whose measured unit economics are
  negative — this is a product rule, encoded, not a hope.

### WI-6 — The demo drill

A scripted, repeatable staging drill: submit questionnaire → stopwatch → invitation
email in a real inbox → first login → Live/Alerts screens render for the empty tenant →
wrong-tenant probe fails. This drill is the pack's definition of done and becomes a
recurring canary (weekly in staging) so the 10-minute promise cannot silently rot.

## Additions from the owner's journey walkthrough (2026-08-04)

- **The questionnaire grows a camera plan, not just a count**: cameras grouped by the
  tenant's own structure (sites, floors/areas, zones) so Pack 03's topology bootstrap
  creates named placeholders, and — per camera — the AI services chosen (counting,
  activity, watchlist, LPR, combinations). That grid is the pricing input and lands on
  the entitlement snapshot (see pack-07 "Per-camera model — corrected"). Pricing is
  computed from **measured** per-camera carry cost (the 2026-08-03 cost session), not
  guesswork; the margin guard (WI-5) reads the same grid.
- **Business identity capture (genuineness)**: legal/business name, contact person,
  address, and a tax/registration field (exact fields = owner decision) collected
  before approval. This is the first link of Pack 11 WI-1's identity chain — no
  connector enrolment token exists until these are captured and payment/approval has
  happened.
- **Optional floor map per site** at signup (image/PDF), stored by topology and used
  by the existing dashboard FloorMap view — full mechanics in Pack 11 WI-6. Skippable;
  also available later from the first-run checklist.
- **The setup handoff**: on activation the customer lands on the Pack 11 WI-7
  first-run checklist (installer → cameras → video → calibration → AI → notifications
  → invite team), and the progress framing becomes the **three clocks**: workspace
  ≤ 10 min (ours), video at the customer's pace, AI per camera as each calibrates.
  The 10-minute promise applies to the first clock only and the product says so.

## Repo gates this pack will trip

`check:i18n` (public flow + progress page + emails); C14 if new commands; the public
routes are new unauthenticated surface — extend the web/gateway rate-limit and
tenant-isolation source rules accordingly.

## Verification

- WI-6 drill, ten consecutive runs, P95 ≤ 10 min recorded.
- Abuse: unverified email never provisions; rate limit trips; kill switch stops intake
  without breaking in-flight sagas.
- Oversell: a full cell refuses placement and the customer sees the honest queue
  message, not a timeout.

# 04 — Lane Handoffs

One section per lane: mission, sources, owned paths (authoritative copy in the README
matrix), contracts provided/consumed, gate bundle (run before every push), and the
definition of done. Agent/model assignments are in 02; the working rules in 03 apply to
every lane without restatement. Every lane ends at **staging evidence** (NOT_READY
stands until the owner lifts it).

Contract requests to L0 are files: add
`docs/platform/multi-tenant-provisioning/delivery/contract-requests/<lane>-<n>.md`
(what, why, exact types/commands, consumers) in your lane branch; L0 implements on
`mtp/l0-contracts` and merges first in the next train.

---

## L0 — Contracts steward

**Mission:** sole writer of shared surfaces; keeps generated files regenerated, never
hand-merged; sequences merge windows.
**First deliverables (G2, from the packs):** tenancy RPC command set
(`tenancy.tenant.list/get/create`, `tenancy.operation.get/list`, `tenancy.catalog.get`,
component-status report commands), the catalog projection document schema (the five C1
surfaces + revision), platform permission keys (pack 05 WI-1 list), purge command names
(one per authority in `SERVICE_DATABASE_AUTHORITIES` + iam), and the pack-12 interfaces.
Platform-scope RPC uses `tenantId: 'platform'` (C3) — the adapter change is exactly none.
**Gate bundle:** `pnpm run contracts:guardrails && pnpm run architecture:guardrails && pnpm run deploy:config:test && pnpm run check:i18n`.
**Done:** every other lane's contract requests closed ≤ 1 train behind; zero hand-edits
to generated files in history.

## L1 — Tenancy control plane

**Mission:** packs 01 + 03 (saga engine + catalog projection; identity steps execute in
L2's services via RPC) **+ pack 13 WI-1/2/3/4/9/11 — the plan catalogue, the entitlement
resolver, the snapshot, its projection surface, grants, and the lapse ladder.**

**Pack 13 is not optional polish and its P0 is one line:** `tenancy.service.ts:420`
accepts any non-empty string as `planId`, so today `planId: "banana"` provisions a
tenant. `entitlementRevision` (`tenant.model.ts:73`) is a counter with no snapshot behind
it — `libs/contracts/src/tenancy-commands.ts:124` already names "the single-writer
entitlement snapshot (WI-5)" that nothing computes. Build the catalogue and the resolver
before anything else in this lane consumes `planId`. **`resolveEntitlement` is opus work
at xhigh with a sol review** — its precedence order (holds remove, grants only add,
subscription, plan) is the whole security argument, and a grant that could reduce a limit
or lift a compliance hold is a data-loss bug wearing a pricing hat.

**Owner decisions taken 2026-08-09 and binding on this lane:** there is **no free tier**
— only monthly and yearly subscriptions, so seed no free plan. Grace is **3 days**, then
everything stops. Free access exists **only** as a super-admin grant
(`platform.subscriptions.grant`), trial or sponsored, with a **configurable, mandatory
end date** — a perpetual grant must not be expressible.

**WI-12 is a cross-pack correction this lane owns:** pack 06 WI-2 (certificates refused,
not revoked, on suspend) is correct; pack 11 rule 2 said "revokes" and has been corrected
in the document. Implement the pack 06 semantics. With a 3-day grace, revoking device
certificates on non-payment means re-enrolling every box — an engineer visit per site to
recover from an expired card.
**Key intrinsics:** collections and state machines exactly as pack 01 WI-2/WI-3 (states,
operation fields, claim/lease copied from the IAM outbox pattern); import-parity test
(tenancy DB → projection == today's Helm helpers, field-for-field) is the keystone
proof; consumer switchovers one flag per consumer in pack 03 WI-4 order, and the
reports rule + chart validator update ride the same PR (C2/C11).
**Consumes:** L2 handlers (`iam.keycloak.ensure-*`, `iam.tenant.bootstrap-roles`),
L0 contract set. **Provides:** `tenancy.catalog.get` + the shared cached client spec
(implemented by L0 in libs/shared).
**Gate bundle:** L0 bundle + `pnpm --filter @veyviz/tenancy build && pnpm --filter @veyviz/tenancy test` + `pnpm run check:tenant-isolation` + helm parity (`node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce`) + the container-boot proof on first merge.
**Done:** G1 then G3 evidence: staged failure-injection matrix green; duplicate-create
idempotent; kill-and-resume at every step; four imported tenants byte-identical
projection.

## L2 — Identity & IAM

**Mission:** pack 03 WI-2/WI-3 + pack 04. **Phase 0 first**: the C7 swallow-catch fix
(narrow to duplicate-key, spec proving a failed insert surfaces and rolls back) and the
C8 `rs.status()` verification — nothing else in this lane builds on an unverified
transaction path. Then: Keycloak runtime provisioner (port the Job's ensure-\* logic
into IAM-owned commands; converge-only; never touches passwords; realm SMTP block),
role bootstrap from entitlement snapshots (zero bindings until invite acceptance),
invitation aggregate + one-time links (never a password anywhere), `createUser` +
required-actions in the Keycloak admin client, `preserveExistingPasswords: true`
across values (via L0), upgrade drill proving no password resets.
**Gate bundle:** L0 bundle + `pnpm --filter @veyviz/iam build && pnpm --filter @veyviz/iam test` + tenant-isolation source (IAM rules move with any touched shape).
**Done:** G3 jointly with L1; invitation E2E in staging (real inbox, expiry/resend/
revoke negatives, zero credentials in logs — grep-tested).

## L3 — Web: operator portal + first-run checklist

**THE OPERATOR PLAYBOOK IS THIS LANE'S ACCEPTANCE SCRIPT**
(`docs/platform/multi-tenant-provisioning/operator-playbook.md`). Every scenario marked
TODAY or SOON must be walkable click-by-click exactly as written when the screen ships —
every state, including § 13's rule that a tenant parked on missing configuration shows
*Waiting (needs operator attention)* as its own list state, never a plain "provisioning"
spinner (review finding, 2026-08-11: the job record tells the truth and the screen hid it).
A flow change updates the playbook in the same PR.

**Mission:** pack 02 (read-only portal), pack 05 UI (grant flow, banner, expiry), pack
11 WI-6/WI-7 UI (floor-map upload/placement, checklist).
**Rules that bite here:** BFF-only (browser never calls services); operator realm
sign-in with customer-realm 404 on the whole area; payload discipline (statuses and
counts, never tenant business data — schema-asserted); every string en + ar in the same
PR; the checklist rows read the same state the operator inventory reads.
**Gate bundle:** L0 bundle + `pnpm --filter @veyviz/web lint && pnpm --filter @veyviz/web test` + `pnpm run check:i18n`.
**Done:** G4: portal live on staging showing real derived statuses; checklist drives a
real tenant through rows 1–8 with honest failure states (RCA class 2 tested per row).

## L4 — AI enablement

**Mission:** pack 07 + its corrected per-camera addendum. Order: aggregate module
(after G1) → destination registry consult-first in `assertAllowedWebhookTarget` →
**layer-4 ingest checkpoint** (refuse + flag out-of-assignment results; extends the
existing agent/camera validation) → revocation push invalidation (gateway cache evict
≤ 60 s; Pack 06 consumes it) → staged canary with `WRONG_CAMERA_REFUSED` testing
layer 4 → registry assignment filtering (submitted to L6 for the topology seam).
**Gate bundle:** L0 bundle + device-identity + api-gateway filtered builds/tests +
tenant-isolation source.
**Done:** G5: stub-vendor E2E on a staging tenant; revoke → edge refusal ≤ 60 s
measured; out-of-assignment result refused + flagged + visible in portal.

## L5 — Redis publisher

**Mission:** pack 08 WI-1..WI-6 exactly as written (G1–G12 are verified facts with
file:line — re-verify nothing, re-litigate nothing). WI-7 (HA) is D4, owner-gated.
Migration discipline: dual key-schema with per-publisher cutover flag; every gate/test
pinning the old `TENANT_KEY_PATTERN` moves in the same PR; `libs/shared` type changes
(canary `customerVisibleWrite` unpinned, rejection-code enum) go through L0.
**Gate bundle:** L0 bundle + both redis-publisher service builds/tests + tenant-isolation source.
**Done:** G5: kill-the-bridge-mid-batch drill (zero lost, zero duplicate
customer-visible), forgery drill both key schemas, revoke ≤ 60 s, canary reaches
CUSTOMER_VISIBLE truthfully.

## L6 — Connector & camera intake

**Mission:** pack 11. Split: connector repo (installer, enrolment, discovery,
URL-template table, loud-failure preflights) + this repo (public mTLS door switched on
and proven in staging with the negative proofs; per-camera video-arriving state from
ingest; floor-map storage + placement APIs in topology; calibration gating surface).
**Cross-repo rule:** every connector change lands in the release manifest (pack 10
WI-5); tarballs are rebuilt by `build.py`, never hand-assembled (recorded incident),
and the bundle-freshness guard stays mutation-proven.
**Gate bundle (this repo):** L0 bundle + topology build/tests + helm parity +
tenant-isolation source.
**Done:** G6: the no-human drill — spare PC + one IP camera + one NVR: signup → enrol
→ discover → match → video arriving → calibrate → AI live; identity-chain negatives;
laptop-sleep honesty drill.

## L7 — Integration layer

**Mission:** pack 12 as written **+ the money half of pack 13** — WI-5 to 10, 14 to 16,
18 to 20 and 23: the recurring contract extension, the subscription status machine,
Razorpay + PhonePe mandate adapters, the money ledger, the **billing clock** (renewal
sweep + provider reconciliation), **GST invoicing and credit notes**, the **staging
sandbox adapter and test clock**, and daily metering. Order: pack 12 WI-1→2, then
**13-WI-5** (contract), then 13-WI-6 (status machine), 13-WI-9 (ledger), 13-WI-18
(sandbox — it is what makes everything after this testable), 13-WI-10 (clock), then
pack 12 WI-3, 13-WI-7/8 (adapters), 13-WI-15/16 (invoicing), then pack 12 WI-5→7.
Pack 12 WI-6 stays dark until the owner procures push credentials; pack 12 WI-8 waits on
13-WI-5 giving it a `renewal_failed` event to fire on. Money paths get the xhigh review
pairing (02).

**Three owner decisions taken 2026-08-09 shape this lane:** there is **no free tier**, so
every tenant depends on recurring billing actually working. Grace is **3 days** with
retries at 0/24/48h. And in **staging, payments stay ON with an INR 0 payment qualifying
as paid — via a sandbox ADAPTER, never an `if (staging)` branch in the activation path.**
That branch is the RCA class-3/4 shape that eventually ships; the adapter emits real
signed events through the real intake so staging exercises MORE of the path, not less.
It ships with a boot assertion (refuse to start in production), a mutation-tested deploy
gate, and a separate test invoice series that can never consume a real GST number.

**Build the billing test clock early (13-WI-19 is L7-adjacent).** A 3-day grace cannot be
tested by waiting three days and a yearly renewal cannot be tested at all without it.

**Read pack 13 § 5 before writing a single adapter line.** The merged `PaymentProvider`
is one-off only — no subscription, no mandate, no renewal, no cancellation. Building a
Razorpay adapter against it produces a product that can charge a customer exactly once.
The fix is additive (`RecurringPaymentProvider extends PaymentProvider` + five events),
goes through L0, and is a **sol-implements / opus-reviews** pairing.

**Two non-negotiables on this path:** a customer landing on the success URL proves
nothing — only a signature-verified webhook written to the inbox before any side effect
may activate or renew; and subscription events must be applied by **provider timestamp
with an idempotency key, never by arrival order** (a `renewal_succeeded` arriving after
a `mandate_revoked` must not reactivate a tenant).

**Gate bundle:** L0 bundle + integration-hub + dispatcher builds/tests + container-boot
proof on first merge.
**Done:** webhook forgery/replay **and out-of-order** drills green per adapter (a
`renewal_succeeded` arriving after a `mandate_revoked` must not reactivate); ledger
property test (no activation without a recorded payment); the SMTP-kill drill shows
visible failure, not silent green; the **dunning drill on the test clock** walks 0/24/48h
notices then stop at day 3, with nothing deleted and no certificate revoked, and payment
restoring service within the Pack 06 SLA; the **reconciliation drill** (drop the webhook
entirely — the sweep asks the provider; make the provider unreachable — the tenant does
not move in either direction and an alarm fires); **invoice conformance** across a
simulated financial-year boundary with no numbering gaps; and **sandbox containment**
(production render refuses sandbox mode, mutation-proven; the service refuses to boot in
production with sandbox configured).

## L8 — Signup & commerce

**Mission:** pack 09 + its additions (per-camera grid, business-identity capture,
optional floor map, three-clocks progress page, capacity + margin guards) **+ pack 13
WI-21, the customer billing screen** (WI-13 is super-admin grants; the billing screen is WI-21 — corrected 2026-08-12 per loose-ends 08 T-note) (plan, usage against limits, grants shown with their
reason and end date, invoices). Launch mode operator-approved; auto-approve behind L7
WI-3/4 + a green margin readout.

**Signup prices from the plan catalogue (pack 13 § 3), never from a hard-coded table** —
a price in two places is a price that disagrees. **There is no free plan to offer** (D10):
signup always ends in a monthly or yearly subscription, and provisioning still requires a
recorded payment. The **10-minute SLA is measured on the first payment**: a recurring
mandate is a second, asynchronous customer approval that can land minutes to hours later,
so mandate setup must never sit on the provisioning critical path.

**Signup captures GSTIN and a billing address with state** before checkout (pack 13 § 9.3)
— optional for a consumer, but it is what selects CGST+SGST vs IGST on the invoice, and
getting it wrong costs a business customer their input credit. Validate the 15-character
format and check digit locally; do not block signup on a GSTN API call. A grant a customer
holds is shown to that customer with its reason and end date; hiding it invites the
support ticket that starts "why did my cameras stop".
**Gate bundle:** L0 bundle + web lint/tests + i18n + rate-limit/abuse tests.
**Done:** G7: ten consecutive staged drills, P95 ≤ 10 min recorded (this is what makes
the promise sayable); kill-switch, unverified-email, and full-cell negatives.

## L9 — Mobile

**Mission:** the three recorded defects (Home isEmpty rule blanking a live tenant;
AlertCard High==Critical tones; `dangerHigh`/`dangerHighSoft` palette + contrast-gate
entry) + the fresh-tenant phone sign-in proof once G3/G4 land. Contracts stay strictly
additive; no server work in this lane.
**Gate bundle:** `cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render && node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs` (render-suite flake: one rerun allowed, two failures = real).
**Done:** defects closed with render tests; device proof per the repo's on-device rules
(uiautomator text, never screenshots-as-evidence).

## L10 — Certification & gates

**Mission:** pack 10 **+ pack 13 WI-15, the entitlement enforcement gate.** That gate
must enumerate entitlement-gated surfaces **by walking the code** and prove each reads
the resolver rather than a raw plan/subscription field — never from a hand-maintained
list of gated features, because a new screen that forgets to ask is the exact failure
mode. The public-IP validator already shipped once reading an inventory its own caller
supplied, and a reviewer built ten violations that passed it. Ships with a mutation test.
Standing duties from day one: mutation-test every gate rule
change from other lanes; keep the worklist/evidence gates' re-baseline moving
(owner-acknowledged); build the failure-injection suite as L1 lands steps; convert
product-proof scripts to library form for the canaries; schedule the drills (suspend,
restart, forgery, 10-minute) as recurring staging jobs whose silence is itself an
alert; assemble the cross-repo release manifest.
**Gate bundle:** the umbrella set + its own gate self-tests.
**Done:** G8: the fresh dated live-verification record on staging, all scheduled
canaries green two consecutive weeks, gates catalog-driven with mutation proofs.

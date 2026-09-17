# Multi-Tenant Provisioning Program — Execution Packs

**Status: PLAN. Nothing in this directory is built.** Written 2026-08-04 on branch
`claude/veyviz-multitenant-status-nq6ikd`. Every "current state" claim in these packs was
re-verified against this repository on that date (file:line references included); claims about
the external AI control-plane repository and the connector repository are recorded from the
owner's cross-repo review and are marked as **unverified here** — this repository's session
scope cannot read them.

## What this program delivers

Today, adding one customer to Veyviz is a 21-step engineering runbook: hand-edit two config
files, a validator, and Terraform, then run a Cloud Build + Helm deployment, then verify by
hand (`docs/operations/hosted-tenant-provisioning-handbook.md`; the handbook itself states
"The hosted Veyviz application currently has no safe Create tenant button").

When this program is complete:

1. A customer (or a Veyviz operator on their behalf) picks a plan, a camera count, a region,
   and answers a short questionnaire.
2. The platform provisions the tenant automatically — login realm, roles and permissions,
   product modules, mobile access — with a visible progress timeline.
3. The first administrator receives an invitation (never a password) and signs in.
4. Optionally, AI analytics and an external Redis publisher are enabled per tenant with
   one guided flow instead of manual certificates and ACL fragments.
5. Veyviz staff run all of it from an operator console: every tenant, its health, its
   provisioning timeline, suspend/reactivate/delete, and audited time-limited support access.

## The honest "pizza in 10 minutes" answer

10-minute provisioning is achievable **only** for the standard tier, and only because every
step is a runtime API call. It is physically impossible for any step that runs Terraform or a
Helm deploy. The program therefore commits to two explicit tiers:

| Tier                   | What it is                                                                                     | Target time                                           | How                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **S — Shared cell**    | Tenant lands on a pre-provisioned shared cell with warm capacity                               | **≤ 10 min** from submit to invitation email          | Keycloak admin API + IAM bootstrap + runtime catalog projection + automated verification. Zero Terraform, zero Helm, zero image builds. |
| **D — Dedicated cell** | Tenant gets its own cell (own cluster/databases per the existing Terraform tenant-cell module) | Hours, scheduled, with a customer-visible status page | Existing Cloud Build → Terraform → Helm pipeline driven by the same saga, asynchronously.                                               |

Everything in the current repo that requires a deploy to add a tenant (Helm `tenantCatalog`,
mobile allowlists, Keycloak bootstrap job, Terraform secret bindings) must move to runtime for
Tier S to exist. That migration is the heart of Packs 01–03.

## Target architecture (summary)

```mermaid
flowchart LR
    SIGNUP["Self-service signup /<br/>Operator create"] --> CP["services/tenancy<br/>Platform Control Plane<br/>(tenant aggregate, operations,<br/>entitlements, saga)"]
    PORTAL["Operator Portal<br/>(apps/web platform area)"] --> CP
    CP --> KC["Keycloak provisioner<br/>(realm, clients, roles, invite)"]
    CP --> IAM["IAM bootstrap<br/>(roles, permissions)"]
    CP --> CATALOG["Runtime tenant catalog<br/>projection (replaces Helm<br/>tenantCatalog env JSON)"]
    CP --> DI["device-identity<br/>(service clients, certs)"]
    CP --> RPL["redis-publisher lifecycle<br/>(publishers, ACLs)"]
    CP --> IAC["IaC reconciler<br/>(Tier D only:<br/>Terraform/Helm)"]
    CP --> VER["Verification canaries<br/>(positive + wrong-tenant proof)"]
    CATALOG --> CONSUMERS["web · api-gateway · reports ·<br/>analytics · topology ·<br/>mobile-experience"]
```

One canonical tenant record, one operation timeline, one derived readiness state. Keycloak,
IAM, the catalog projection, device-identity, and the Redis lifecycle remain the executing
authorities for their own domains — the control plane tells them the desired state and records
what they observed.

## Diagrams

Eleven Excalidraw diagrams live in [`diagrams/`](./diagrams/) - the separable views
(architecture, saga flow, lifecycle states, catalog migration, operator portal, AI
enablement architecture and flow, Redis publisher pipeline) plus two combined canvases:
`09-combined-platform-architecture` and `10-combined-end-to-end-journey`. Each ships as an
editable `.excalidraw` scene and a static `.svg` preview, and the colour palette doubles as
a build map (red = does not exist today, green = verified working). See
[`diagrams/README.md`](./diagrams/README.md).

## The packs

| Pack                                                         | Title                                                                                                                                                                                      | Depends on                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [00](./00-current-state.md)                                  | Current state, uncalled-out dependencies, and blockers                                                                                                                                     | — (read first)                                                               |
| [01](./pack-01-control-plane.md)                             | Platform control plane service (`services/tenancy`)                                                                                                                                        | Phase 0 unblocks                                                             |
| [02](./pack-02-operator-inventory.md)                        | Operator inventory: health read model + read-only portal                                                                                                                                   | 01                                                                           |
| [03](./pack-03-provisioning-saga.md)                         | Tenant creation saga + runtime tenant catalog                                                                                                                                              | 01                                                                           |
| [04](./pack-04-first-admin-and-credentials.md)               | First-admin invitation and credential delivery                                                                                                                                             | 03, notifications on                                                         |
| [05](./pack-05-platform-rbac-and-support-access.md)          | Platform RBAC, JIT support access, audited tenant entry                                                                                                                                    | 01; gates 02's write actions                                                 |
| [06](./pack-06-lifecycle-suspend-delete.md)                  | Suspend / reactivate / delete / retention                                                                                                                                                  | 03, 05                                                                       |
| [07](./pack-07-ai-enablement-orchestrator.md)                | One-click AI enablement (service clients, certs, subscriptions)                                                                                                                            | 01, 03                                                                       |
| [08](./pack-08-redis-publisher-hardening.md)                 | Redis publisher: identity binding, durability, per-publisher readiness                                                                                                                     | independent start; 07 for portal wiring                                      |
| [09](./pack-09-self-service-signup.md)                       | Self-service signup + plan questionnaire + 10-minute SLA machinery                                                                                                                         | 03, 04; commerce decision                                                    |
| [10](./pack-10-certification.md)                             | Integrated certification + gate updates                                                                                                                                                    | all                                                                          |
| [11](./pack-11-connector-and-camera-onboarding.md)           | Connector self-onboarding, NVR/DVR/IP camera intake, floor maps, first-run checklist                                                                                                       | 03, 09; public mTLS door proven                                              |
| [12](./pack-12-integration-layer.md)                         | Third-party integration layer: payments, notifications, outbound/social hooks                                                                                                              | 01; D3 (taken: Razorpay + PhonePe); D9 taken: social publishing OUT of scope |
| [13](./pack-13-plans-entitlements-and-billing.md)            | Subscriptions (monthly/yearly — **no free tier**), entitlement resolver, billing clock + 3-day dunning, super-admin trial/sponsored grants, **GST invoicing**, staging sandbox payments    | 01, 12; D10–D14 taken; **D15 + D15a taken 2026-08-19**                       |
| [14](./pack-14-drawing-analytics-rules-and-notifications.md) | Drawing/zone editor, durable analytics, dynamic rules, notification repair — the drawing→measurement→rule→alert→notification chain. **Adoption riders override the plan body on conflict** | 07, 13; riders R1–Rn verified against code                                   |

**Delivery handoff:** [`delivery/`](./delivery/) turns these packs into parallel-team
execution — lanes L0–L10 with a file-ownership matrix, worktree/branch/merge mechanics
from `codex/product-readiness-integration`, per-agent model+effort roster (Claude +
Codex sol), the two-reviewer protocol, and the RCA-derived working rules.

Pack 11 was added 2026-08-04 from the owner's end-to-end journey walkthrough: it covers
the one step packs 00–10 missed — getting video from the customer's building to us with
no engineer present — plus per-site floor-map upload and the first-run checklist. The
same walkthrough corrected pack 07's per-camera AI model (billing-first: inform /
supply / checkpoint / watch, hard read-walls deferred behind a privacy trigger) and
extended pack 09's questionnaire (per-camera AI grid, business-identity capture,
three-clocks framing).

Pack 14 was adopted 2026-08-19 by owner ruling: it covers the drawing → measurement → rule
→ alert → notification chain — the zone/line drawing editor, durable analytics storage,
dynamic rule evaluation, and the repair of notification delivery — and runs **before** the
remaining pack 12/13 money work (the webhook door, provider dashboards, live-money wiring),
with the seven in-flight billing review defects finishing and merging first (carve-out, also
owner-ruled). The document is two parts: **Part I, adoption riders**, verified against the
current trunk (the plan body was authored against an older commit and predates Helm
revisions 14–22); and **Part II, the plan itself, verbatim**. **Where a rider and the plan
body conflict, the rider wins** — read Part I before trusting any line of Part II. Decision
D15 below supersedes pack 13's per-tier screen map; a reader relying on that older table
should read D15 first.

## Phase sequencing

```mermaid
flowchart TD
    P0["Phase 0 — Unblock<br/>staging up (DNS, Tailscale, apply) ·<br/>notifications on in staging ·<br/>IAM permission-write fix ·<br/>Keycloak bootstrap idempotency"] --> P1
    P1["Phase 1 — See<br/>Pack 01 control plane ·<br/>Pack 02 read-only inventory"] --> P2
    P2["Phase 2 — Create<br/>Pack 03 saga + runtime catalog ·<br/>Pack 04 invitations"] --> P3
    P3["Phase 3 — Operate safely<br/>Pack 05 platform RBAC/JIT ·<br/>Pack 06 lifecycle"] --> P5
    P2 --> P4["Phase 4 — Enable AI<br/>Pack 07 AI orchestrator ·<br/>Pack 08 Redis hardening<br/>(08 can start in Phase 1)"] --> P5
    P5["Phase 5 — Sell<br/>Pack 09 self-service signup"] --> P6
    P6["Phase 6 — Certify<br/>Pack 10"]
```

**Critical path to the 10-minute demo:** Phase 0 → Pack 01 → Pack 03 → Pack 04 → Pack 09.
Packs 02, 05, 06, 07, 08 widen the product but do not gate the first automated tenant.

**Phase 0 is not optional.** ~~There is currently no environment to build this against
(staging is blocked on owner-side DNS, Tailscale credentials, and the Terraform apply
approval; production is `NOT_READY`), invitation email cannot be sent anywhere (every
notification channel is off in committed values),~~ and the exact IAM write path the saga needs
fails in production today. Details and evidence in
[00-current-state.md](./00-current-state.md).

**SUPERSEDED 2026-08-14 (session 18): the struck half is dead.** There IS an environment —
`veyviz-staging` is deployed and serving, 31 of 31 Deployments ready. Its DNS landed 2026-08-12,
its Tailscale credentials are real, and the Terraform apply has run through the sanctioned
script. Email is enabled in the staging values with the sender `product.services@veyviz.com`
(register **O-4**). **What is still true: no email has been sent from staging and no realm in the
running Keycloak carries an `smtpServer` block — configuration is present, delivery is unproven.**

## Rough sizing (engineer-weeks, honest guesses, not commitments)

| Pack | Size | Notes                                                                                      |
| ---- | ---- | ------------------------------------------------------------------------------------------ |
| 01   | 3–4  | Half of it is monorepo registration overhead (catalog, gates, Helm, budgets, CI)           |
| 02   | 3–4  | Read model + portal screens (en+ar)                                                        |
| 03   | 6–8  | The saga, the Keycloak runtime provisioner, and the catalog migration are each substantial |
| 04   | 2–3  | Plus owner-side email deliverability work                                                  |
| 05   | 3–4  | Token/claims work in gateway + web session                                                 |
| 06   | 4–6  | Per-owner-service purge commands dominate                                                  |
| 07   | 4–6  | Includes the two known device-identity security fixes                                      |
| 08   | 4–6  | Consumer-group migration must be done carefully against live streams                       |
| 09   | 3–4  | Excluding payment integration (owner decision pending)                                     |
| 10   | 3–4  | Plus staging soak time                                                                     |

Total ≈ 35–49 engineer-weeks of focused work; Packs 02/05, 07/08 parallelize across two
engineers, so a two-person team lands the critical path in roughly one quarter and the full
program in roughly two.

## Owner decision register (blocking, decide before the pack that needs it)

| #    | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Needed by | Recommendation recorded in |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------- |
| D1   | Control plane lives in this repo as `services/tenancy` (recommended) vs. promoting the external AI control plane                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pack 01   | Pack 01                    |
| D2   | Runtime catalog distribution mechanism: runtime-config plumbing (recommended) vs. GitOps auto-PR loop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pack 03   | Pack 03                    |
| D3   | ~~Payment provider~~ **TAKEN 2026-08-09: Razorpay + PhonePe**, both behind one interface; activation only on a recorded payment. Whether signup is self-serve or operator-approved at launch still stands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Pack 09   | Pack 09, DECISIONS.md      |
| D4   | Redis HA shape: managed Redis/Valkey vs. self-run cluster (cost decision)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Pack 08   | Pack 08                    |
| D5   | Data retention and deletion SLAs per plan; legal-hold policy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Pack 06   | Pack 06                    |
| D6   | Support-access policy defaults (approval quorum, customer visibility, grant duration)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pack 05   | Pack 05                    |
| D7   | Whether Tier D (dedicated cell) is sold at launch or deferred                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Pack 09   | Pack 09                    |
| D8   | ~~Phase 0 unblocks: staging DNS records, Tailscale OAuth credentials, Terraform apply approval, SMTP account for invitations~~ — **SUPERSEDED 2026-08-14 (session 18): all four are done and none is an owner decision.** DNS landed 2026-08-12 (`ingest-staging.veyviz.com` resolves to `136.69.109.31`, register O-3); Tailscale credentials are real and that namespace passes the workload-liveness gate; the Terraform apply has run through the sanctioned script; and the SMTP account exists — sender identity in the staging values plus five live Secret Manager secrets, register O-4. Remaining gap is engineering's, not the owner's: no email has been sent from staging and no realm in the running Keycloak carries an `smtpServer` block | Phase 0   | 00-current-state           |
| D9   | ~~What "social media integrations" means~~ **TAKEN 2026-08-09: OUT of scope, removed not deferred.** The outbound dispatcher covers exactly three domains (watchlist, topology, forensics) on a closed event list — no `alert.created`, no `camera.offline`, no `visitor.logged`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pack 12   | Pack 12, DECISIONS.md      |
| D10  | ~~Free tier with basic AI~~ **TAKEN 2026-08-09: THERE IS NO FREE TIER.** Only monthly or yearly subscriptions. Free access exists only as a super-admin grant. The limited "2 cameras, 1 minute" preview is HELD, not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Pack 13   | Pack 13                    |
| D11  | ~~Lapse policy~~ **TAKEN 2026-08-09: 3 days grace, then everything stops.** Retries at 0/24/48h with escalating notices                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Pack 13   | Pack 13                    |
| D12  | ~~Who may issue a free grant~~ **TAKEN 2026-08-09: super admin only** (`platform.subscriptions.grant`), trial or sponsored, **tenure configurable and always bounded** — perpetual grants are not expressible                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Pack 13   | Pack 13                    |
| D13  | ~~GST invoicing obligations~~ **TAKEN 2026-08-09: GST invoicing is MANDATORY.** Tax invoice per payment, credit note per refund, GSTIN captured at signup, place-of-supply tax split, per-financial-year sequential numbering. CA sign-off before the first live invoice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pack 13   | Pack 13                    |
| D14  | **Staging** — payments stay ON; an **INR 0 payment qualifies as paid** via a sandbox _adapter_ (never a bypass branch), plus a billing test clock so a 3-day grace is testable in minutes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Pack 13   | Pack 13 § 10               |
| D15  | **TAKEN 2026-08-19: modules decoupled from tiers.** Tier carries ONLY capacity + service level (min cameras, retention, multi-site, scheduled reports, priority support, API access, floor price) and never gates a feature; features become sellable **modules** (`analytics`, `lpr`, `watchlist`, `forensics`, `operations-ledger`, future) à-la-carte on any tier, each with its own rate-card price line; the resolver keys menus/permissions on the tenant's `moduleSet`, not a tier lookup. **Supersedes pack 13's per-tier screen map** (retained as history, no longer gates anything)                                                                                                                                                            | Pack 13   | Pack 13                    |
| D15a | **TAKEN 2026-08-19: the entitlement fence, enforcing D15.** A tenant admin may assign only abilities the tenant's own moduleSet + tier attributes include; role editing stays free WITHIN that universe, abilities outside it are hidden, never shown-then-refused; an active super-admin grant (D12) extends the universe for its tenure and expiry shrinks it back, roles losing expired abilities on next resolution, recorded, never silently. Enforced at the IAM write path server-side, not just the role-editor UI — without it, modules are pricing theatre                                                                                                                                                                                      | Pack 13   | Pack 13                    |

## Standing constraints (inherited, non-negotiable)

- Tenant isolation is absolute; every new surface ships with a wrong-tenant negative proof.
- Server contract changes are additive (`mobile.v1.p0` strictly additive).
- No production deployment, flag enablement, or cloud mutation is authorized by this plan;
  the release verdict is `NOT_READY` until the owner lifts it.
- The browser talks only to the web BFF; the phone talks only to the API Gateway. The
  operator portal follows the same pattern.
- Passwords are never persisted, logged, emailed, or placed in URLs.

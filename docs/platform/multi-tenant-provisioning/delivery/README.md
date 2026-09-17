# Delivery Plan — Building the Envisioned System with Parallel Teams/Agents

**Status: EXECUTION HANDOFF. Written 2026-08-04.** This directory turns the twelve
execution packs (one level up) into a delivery machine: who builds what, in which
worktree, on which branch, with which model at which effort, reviewed by whom, merged in
what order — so multiple teams or agent workflows build simultaneously **without
touching the same files**.

Read order for any new team/agent joining:

1. This file (the lanes and the ownership matrix).
2. [`03-working-rules-from-the-fights.md`](./03-working-rules-from-the-fights.md) — binding rules distilled from this product's RCA record. Non-negotiable.
3. [`01-git-worktrees-branches-merges.md`](./01-git-worktrees-branches-merges.md) — exact git mechanics.
4. [`02-agents-models-reviews.md`](./02-agents-models-reviews.md) — model/effort roster and the two-reviewer protocol (Claude + Codex sol).
5. [`04-lane-handoffs.md`](./04-lane-handoffs.md) — your lane's mission, owned paths, contracts, and definition of done.
6. [`07-product-media-flow-and-public-doors.md`](./07-product-media-flow-and-public-doors.md) — **how the product's video actually flows, and the five public doors.** Mandatory before any media, ingress, load-balancer, address or quota work, and before describing product behaviour to the owner. Added 2026-08-10 because this model was written down nowhere and two sessions reconstructed it wrongly from memory.
7. [`08-loose-ends-register.md`](./08-loose-ends-register.md) — **the tickable checklist of every gap, unowned pack-seam and modularity risk** the four-auditor sweep found (2026-08-12), with owners and tiers that extend the work order. Part of the WORK ORDER: work the tiers in order, tick items off in-file, never delete. Read it before picking a lane — it is where the packs' assumed-someone-else-owns-it work lives.
8. The pack documents your lane implements (packs 00–13, one level up) and diagrams 01–11.

**Two facts from 07 that overturn earlier documents, stated here so nobody misses them:**
the in-use address quota counts **forwarding rules, not addresses** (so sharing one IP across
services buys no headroom, and there is no phantom fourth address); and **SD/HD video reaches
the hub on demand, not continuously**, with `direct`-mode HD_AI never crossing a hub door and
vendor alerts arriving on the **ingest API** door rather than the camera door.

## Base and integration branches (verified on origin 2026-08-04)

- Owner-named base: **`codex/product-readiness-integration`** (exists on origin, `c3b697a8`).
- The plan itself (packs, diagrams, this delivery directory) lives on
  **`claude/veyviz-multitenant-status-nq6ikd`** (`159fb4e+`).
- **Step 0 of the whole program** (see 01-git): create `integration/mtp` from the base
  and merge the plan branch into it — docs-only, one expected conflict in
  `context/CURRENT_TASK.md` (keep both histories, newest entry on top). Every lane
  branches from `integration/mtp`; nothing branches from the plan branch directly.

## The lanes

Eleven lanes. A lane = one worktree, one branch, one owning team/agent-workflow, one
reviewer pair. **L0 is special: it is the serialization point for every file more than
one lane needs.**

| Lane                           | Mission                                                                                                                                                                                                      | Implements                                                                          | Runs in                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------- |
| **L0 Contracts steward**       | Single writer for all shared surfaces (see matrix). Turns other lanes' contract _requests_ into merged contract changes, first                                                                               | parts of every pack                                                                 | Phase 1, then continuous      |
| **L1 Tenancy control plane**   | `services/tenancy`: aggregate, operations, saga engine, catalog projection, **plan catalogue + entitlement resolver + grants**, **D15 module-set resolver keying (not started)**                             | packs 01, 03 (engine + projection), **13** (WI-1/2/3/4/9/11), **13 D15** (resolver) | Phase 1–2                     |
| **L2 Identity & IAM**          | Keycloak runtime provisioner, IAM bootstrap + the C7/C8 write-path fixes, invitations, **D15a entitlement fence at the role-write path (not started)**                                                       | packs 03 (WI-2/3), 04, **13 D15a**                                                  | Phase 1–2                     |
| **L3 Web: portal + checklist** | Operator console (read-only first), first-run checklist, floor-map UI, **D15 Plan & Features screen (not started)**, **pack 14 drawing/zone editor UI (not started)**                                        | packs 02, 05 (UI), 11 (WI-6/7 UI), **13 D15** (console screen), **14** (drawing UI) | Phase 1–3                     |
| **L4 AI enablement**           | AiIntegration module (inside tenancy, after L1 scaffold gate), device-identity extensions, layer-4 ingest checkpoint, fast revocation                                                                        | pack 07 (+ addendum)                                                                | Phase 2–4                     |
| **L5 Redis publisher**         | Identity binding, consumer groups, per-publisher state, leased ACL, staged canary — **pack 14 absorbs remaining pack 08 scope (rider R3, not started)**                                                      | pack 08, **14** (absorbs pack 08 remaining WIs)                                     | Phase 1–4 (independent start) |
| **L6 Connector & intake**      | Installer, enrolment chain, NVR/DVR/IP intake, public mTLS door, video-arriving truth, floor-map storage (topology side), **pack 14 drawing/measurement/rule chain, topology side (not started)**            | pack 11 (+ connector repo), **14** (topology side)                                  | Phase 2–4                     |
| **L7 Integration layer**       | Payment gateway abstraction, **subscriptions + mandates + money ledger + metering**, notification providers (email/WhatsApp/push), outbound webhooks, **pack 14 notification-delivery repair (not started)** | pack 12, **13** (WI-5/6/7/8/12), **14** (notification repair)                       | Phase 2–5                     |
| **L8 Signup & commerce**       | Public signup flow, questionnaire + per-camera grid, **pricing from the plan catalogue**, customer billing screen, progress page, capacity guard, margin guard                                               | pack 09 (+ additions), **13** (WI-13)                                               | Phase 4–5                     |
| **L9 Mobile**                  | The three known open defects; verify fresh-tenant sign-in end to end once L1/L2 land                                                                                                                         | (existing task-log items)                                                           | Phase 3+                      |
| **L10 Certification & gates**  | Catalog-driven gates, failure-injection suite, scheduled drills, cross-repo release manifest                                                                                                                 | pack 10                                                                             | Continuous, closes last       |

**On mobile (the owner's assumption, corrected only slightly):** mostly right — the
phone is a consumer of strictly-additive `mobile.v1.p0` contracts, and provisioning work
is server-side (the runtime allowlists land in L1's catalog). L9 stays small: the three
recorded UI defects (Home blanking when no site resolves; High/Critical alerts painted
identically; the missing `dangerHigh` palette token + its contrast gate), plus one
end-to-end proof that a freshly provisioned tenant can sign in on the phone with zero
deploys. No platform risk lives there. What mobile **cannot** do yet is push
notifications — no FCM/APNs/Expo credentials exist anywhere; that dependency belongs to
L7 and is an owner procurement item, not code.

**On pack 14 (added to the rows above, 2026-08-19, not started):** the lane columns show
which existing file-ownership areas its work will fall under once it starts, but pack 14
itself does **not** run as a lane-split delivery the way packs 01–13 do. Its own adoption
rider R1 preserves a **single implementation branch**, `mtp/drawing-analytics-repair-v1`,
merged phase-by-phase (Phase A–H) through the standing review/merge train — not split
across L1/L3/L5/L6/L7 worktrees. Treat the lane cells above as "who reviews/owns this area
once it lands," not as separate concurrent branches to open.

## The file-ownership matrix (the anti-collision contract)

A lane writes ONLY inside its owned paths. Anything else is a request to the owning
lane (normally L0). CI cannot enforce this yet — reviewers must (both reviewers reject
any diff outside the lane's column).

| Path                                                                                                                                                                                                                                | Owner                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `libs/shared/**`, `libs/contracts/**` (generated catalog), `libs/data-authority/**`, `libs/internal-rpc/**`                                                                                                                         | **L0 only**                                                                                                                     |
| Root `package.json`, `pnpm-workspace.yaml`, `.github/workflows/**`, `cloudbuild.images.yaml`, `deploy/helm/veyviz-hub/values.yaml` + committed values files, `deploy/k8s/**` shared bases, the two generated `runtime-bundle*.yaml` | **L0 only** (lanes submit the source change; L0 runs the renderers and merges)                                                  |
| `apps/web/i18n/messages/**` (en+ar catalogs)                                                                                                                                                                                        | **L0 merges**; lanes add keys via request files                                                                                 |
| `services/api-gateway/src/app.module.ts`, `api-domain.module.ts` (module wiring)                                                                                                                                                    | **L0 only** — history: double-registration built two caches per process                                                         |
| `services/tenancy/**` core (aggregate, ops, saga engine, catalog, signup module boundary, **plan catalogue, entitlement resolver call site, grants**)                                                                               | L1                                                                                                                              |
| `services/tenancy/src/modules/ai-integration/**` (after L1's scaffold gate G1)                                                                                                                                                      | L4                                                                                                                              |
| `services/tenancy/src/modules/signup/**` (after G1)                                                                                                                                                                                 | L8                                                                                                                              |
| `services/iam/**`, `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`                                                                                                                                                  | L2                                                                                                                              |
| `services/api-gateway/src/api/internal/iam-*`                                                                                                                                                                                       | L2                                                                                                                              |
| `services/api-gateway/src/api/platform/**` (new dir)                                                                                                                                                                                | L1 (routes) / L3 (BFF consumption)                                                                                              |
| `apps/web/app/[locale]/platform/**`, `apps/web/app/web-api/platform/**`, checklist + floor-map screens                                                                                                                              | L3                                                                                                                              |
| `apps/web/app/[locale]/signup/**` (new public dir), `web-api/signup/**`                                                                                                                                                             | L8                                                                                                                              |
| `services/device-identity/**`, `services/api-gateway/src/auth/mtls-*`                                                                                                                                                               | L4                                                                                                                              |
| `services/redis-publisher-*/**` + their helm templates                                                                                                                                                                              | L5                                                                                                                              |
| `services/topology/**` (intake, floor maps, calibration surfaces, AI camera registry changes)                                                                                                                                       | L6 (registry assignment filter: L4 submits, L6 merges — the one negotiated seam; document each such change in both lanes' logs) |
| Connector repository (separate repo)                                                                                                                                                                                                | L6                                                                                                                              |
| `services/integration-dispatcher/**`, new `services/integration-hub/**` (packs 12 + 13: adapters, subscriptions, ledger, metering), notification provider config                                                                    | L7                                                                                                                              |
| `apps/mobile/**`                                                                                                                                                                                                                    | L9                                                                                                                              |
| `tools/security/**`, `tools/deploy/*gate*`, `tools/product-proof/**`, `tools/quality/**`                                                                                                                                            | L10 (with the same-commit rule: a lane that breaks a string gate updates the rule in its own PR and L10 reviews it)             |
| `services/api-gateway/src/api/iam/**` (tenant-scoped IAM HTTP surface)                                                                                                                                                              | L2 — added 2026-08-11, extends the `api/internal/iam-*` row above; it is IAM's own contract surface                             |
| `services/alerts/**`, `services/reports/**` (the two delivery outboxes and the SMTP adapter)                                                                                                                                        | **No lane may edit these.** Consume `enqueueAndSend` through its published interface; a change to either is an L0 request       |
| `apps/web/app/[locale]/invite/**`, `apps/web/app/web-api/invite/**` (invitation acceptance)                                                                                                                                         | L3 — added 2026-08-11; L3 already owns the non-signup authenticated web surfaces                                                |
| `apps/web/lib/platform/**`, `apps/web/components/platform/**`, `apps/web/i18n/messages/platform.ts`                                                                                                                                 | L3 (same-commit rule, ruled 2026-08-12 — see below)                                                                             |
| `context/CURRENT_TASK.md`                                                                                                                                                                                                           | append-only, newest-on-top, every lane at its stage boundaries; conflicts resolved by keeping both entries                      |

**The `apps/web` platform surfaces carry the same same-commit rule as `tools/security/**`,
ruled 2026-08-12 by L0 while closing `mtp/l1-project-catalog`round 5.** These paths had no column
at all, which read as "nobody may touch them" and in practice meant a lane that broke an operator
screen could only file a contract request against a lane that does not exist yet. **L3 owns them.**
A lane whose server-side change makes one of these screens state something false about a tenant may
correct the rendering in its own commit — narrowest possible diff, no refactoring, no restyling, a
test that reddens if the false rendering returns, and L3 reviews it. It may not build a feature
there. The first use is`contract-requests/l1-14.md`: every tenant the provisioning saga created
read "configuration behind" forever, and the alternative to this rule was shipping that.

### L0 ruling, 2026-08-11 — the invitation aggregate lives in `services/iam`, not `services/tenancy`

`pack-04:78` puts the invitation aggregate in `services/tenancy` (which the matrix row above
assigns to L1). `delivery/04-lane-handoffs.md:78` puts "invitation aggregate + one-time links" in
**L2**'s mission. Both cannot hold, and two lanes writing one aggregate is precisely how one lane
overwrites another.

**It is L2's, in `services/iam`.** Three reasons, in order of weight:

1. **Data authority follows the operations.** Every state transition of an invitation is a Keycloak
   operation — issue an action token, expire it, invalidate and reissue it on resend, kill it on
   revoke — and acceptance writes the tenant's **first role binding**, which is IAM's authority and
   nobody else's. Putting the row in tenancy would make tenancy the owner of a record whose every
   transition it has to ask IAM to perform.
2. **IAM already declares it expects to do this.** `services/iam/src/domain/tenant-role-bootstrap.service.ts:41-43`
   says in source, today, that it creates roles and zero bindings because _"the first binding is
   written when an invited admin accepts (pack 04), where there is a human identity to bind."_
3. **`delivery/04-lane-handoffs.md` is the lane-binding document** for scope, per `delivery/03`.
   Where a pack and a handoff pack disagree about which lane writes a file, the handoff pack wins;
   the pack stays authoritative on **what** is built.

**Consequence for the saga.** `pack-04:80-85` requires the activation step to see `status: pending`
at minimum. That is now a cross-service read over the existing internal RPC seam — the same seam
tenancy already uses for `iam.tenant.bootstrap-roles` — not a local collection read. Tenancy owns
the question; IAM owns the answer.

**This corrects `pack-04:78`.** Read that line as `services/iam`.

## Phase gates and merge order

Merges into `integration/mtp` happen in dependency order; a lane may keep building past
a gate in its own worktree, but cannot merge past an unmet gate.

```
G0  Step-0 merge done; Phase-0 unblocks verified (staging up, email sender live,
    IAM C7/C8 fixed by L2, preserveExistingPasswords on)   <- owner + L2
G1  L1 scaffold merged: services/tenancy builds, renders in both helm bundles,
    all umbrella gates green, four tenants imported with the parity proof
G2  Contract set v1 merged by L0: tenancy RPC commands, catalog projection doc
    schema, platform permission keys, PaymentProvider + NotificationProvider
    interfaces (pack 12), purge command names
G3  Saga end-to-end in staging (L1+L2): create -> verify -> ACTIVE -> invitation,
    failure-injection matrix green
G4  Read-only portal live on staging (L3), catalog consumers switched (L1, one
    at a time, flags per consumer)
G5  AI enablement end-to-end with a stub vendor (L4), layer-4 checkpoint proven;
    Redis restart/forgery/revocation drills green (L5)
G6  Connector drill: real spare PC + one IP camera + one NVR, no human (L6)
G7  Signup drill: ten consecutive runs, P95 <= 10 min recorded (L8, uses L7 payments
    in operator-approved mode)
G8  Certification: pack 10 WI-6 fresh live verification; gates catalog-driven (L10)
```

Merge cadence: short-lived branches, **rebase-then-merge trains at most 2 working days
apart** per active lane (the RCA record is unambiguous: long-lived divergence in this
repo dies in salvage). L0 merges land **first** in every train.

## What "go live" means here

Nothing in this plan changes the standing rule: the release verdict is `NOT_READY` and
no production deployment, flag enablement, DNS change, or cloud mutation is authorized
by these documents. The delivery target is **staging, fully certified (G8)**; the owner
lifts NOT_READY explicitly, then the existing Cloud Build → Terraform → Helm path ships
it. Every lane's definition of done ends at staging evidence, not production.

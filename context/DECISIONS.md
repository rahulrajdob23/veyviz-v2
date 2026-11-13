# Decisions

## Current Defaults

- Root `AGENTS.md` is the canonical shared rules file consumed by Codex.
- `AGENTS.human.md` is the human-edited source of truth for stable shared guidance.
- `CLAUDE.md` and `GEMINI.md` stay thin wrappers that import `AGENTS.md`.
- Changing task state lives in `context/`, not in `AGENTS.md`.

## Dashboard RCA repair — human-authorized decisions (2026-10-29)

- Repair the existing Gated Community / Aluva / Floor Entrance journey. Reuse its camera identity and existing Dashboard. The human subsequently authorized a genuine scoped service client publishing explicitly simulated continuous data from this machine.
- Topology owns approved measurement configuration; Analytics owns measurements, crossing calculations and analytical reads; Recordings owns media metadata/playback; Gateway owns authorization/routing; Dashboard presents owner responses. Use compatible APIs/events, never cross-service database reads or duplicated counting logic.
- A direct area reading remains a measured value. The existing separately evidenced whole-site estimate retains its stated meaning. Entry/exit totals do not depend on an opening count. Never invent a baseline, current value or zero, and preserve historical readings during interruptions.
- Customer screens remain simple. Technical diagnoses stay restricted. Freshness and older-reading timestamps must remain truthful.
- Begin Mongo qualification at2GiB RAM,0.5GB WiredTiger cache and existing50GB disk. Attribute memory use and qualify waste reductions before increasing memory; do not delete correctness/audit data to relieve load.
- Broad staging restart refusal remains binding. One Root release owner controls effects through the existing canonical Cloud Build/Helm route; qualify full render/hooks/protected workload differences before any narrow rollout.
- Initial execution window11:38:55–17:38:55UTC is capped.15-minute owner checks,30-minute Root reports and hourly critical-path reviews apply. No silent next-day continuation or expiry extension. Functional repair and24-hour stability qualification are separate; source/build/sample evidence does not close the original acceptance assertions.
- Live changing owners, checkpoints, failures and next actions are in CURRENT_TASK.md and the linked implementation artifacts. These decisions do not award completion or authorize a new runtime lease.
- Subsequent explicit human approval extends the execution cap to01:08IST30October (conservative hard stop19:38:00UTC29October), solely for narrow rollout and existing-page proof. All rollout scope, rollback reserve and qualification requirements remain intact; remaining RCA work is still open.

## OCCUPANCY-001 - A Drawn Area or Zone Carries Its Own Capacity, and Density Is Never Invented (2026-08-26)

- **Decided by the Product Owner, answering VIP1 question Q2's tail with one word: "yes."** A drawn
  area or zone must be able to carry its own capacity.
- **Second instruction, same message, about the fabricated density figure: "fix it."** Done — see
  the closing section.

### The ruling

- **Capacity belongs on the thing being measured.** A drawn area, a zone, and a counting scope may
  each carry their own capacity. Today the product has **exactly one** capacity field — an optional
  number on a floor (`services/topology/src/models/agent.model.ts:44`) — and the dashboard shows a
  zone tile as a percentage of the whole **floor's** capacity, which is arithmetically meaningless
  for one zone. That is what this decision ends.
- **Occupancy is measured, never derived.** The AI reports how many people it can see in a scope,
  each sample, and the newest reading replaces the last. The product must not compute occupancy by
  adding entries and subtracting exits — that number drifts forever and is only ever "corrected" by
  a daily reset that assumes every building on the platform is empty at 07:00 server time.

### CAPACITY AND AREA ARE TWO DIFFERENT FIELDS. Do not conflate them.

This is the distinction that makes the decision implementable, and getting it wrong is how the
original defect happened:

| Field        | Unit          | What it enables                         | Where it comes from                                                                          |
| ------------ | ------------- | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| **capacity** | people        | utilisation — "82 of 120", "68% full"   | the **customer** types it. A business fact they know                                         |
| **areaSqm**  | square metres | density — "1.7 people per square metre" | the **customer** measures it, or the **provider** confirms it by calibration. Never inferred |

**Utilisation is safe; density is a physical unit and is governed by the standing rule.** A
percentage of a capacity the customer set is their own statement about their own space. A
people-per-square-metre figure is a physical measurement, and `PRODUCT_DEFINITION.md` is explicit:

> Veyviz must not invent the second result from the first. ... Never display physical units unless
> the provider explicitly supplies them.

So capacity may be added freely. **Area may be added, but a density derived from it must be
withheld whenever the area is absent** — it may never fall back to a default, an average, or an
assumption.

### What this does not decide

- **Whether capacity is required or optional.** Optional is the safe default: a scope without one
  shows a headcount and no utilisation, which is honest.
- **Whether a zone's capacity is inherited from its floor when unset.** Inheritance is a convenience
  that can silently produce a wrong denominator, so it should be an explicit product choice rather
  than a default someone adds later.
- **Whether the provider can supply an area through calibration.** That is a Feature Recipe question
  for the calibration work, not this decision.

### Consequences that bind

- **New scope-level capacity is topology + web work**, and lands with the Camera AI Setup surface
  (Pack 02B / 02F) rather than being bolted onto the old path.
- Reports currently leaves utilisation undefined with the in-source comment _"can be computed if
  capacity is set on zone."_ **That comment stops being aspirational once this lands** and the
  figure becomes computable.
- Zone tiles must stop showing a percentage of the floor's capacity. Until a zone has its own,
  showing **no** percentage is correct; showing the wrong denominator is not.

### The density fix, done 2026-08-26 on the owner's instruction

`services/analytics/src/services/analytics-queries.service.ts` rendered the store directory's
density as `occupancy / 40` — **a hardcoded 40 square metres for every store, on every floor, of
every tenant** — and shipped it to customers as `"N ppl/sqm"`. Nobody measured those stores.

Fixed: the formula is kept but only runs against a real `areaSqm` on the drawn area. With no area —
which is every row today, because no such field exists yet — the figure is **withheld as `—`**,
never fabricated and never defaulted. When scope-level area lands under this decision, the same
line starts reporting a true density with no further change.

Four tests pin it in `analytics-queries.service.spec.ts`, and they are mutation-proven: restoring
the hardcoded `40` reddens three of them. They also pin the opposite mistake — withholding is not
deleting, so a genuinely known area still produces a real figure, and the headcount itself is still
reported, because that number IS known.

**Not fixed here, and named so it is not mistaken for done:** the KPI card labelled "Density" on the
Analytics screen is a **people count**, not a per-area figure — a mislabelling rather than a
fabrication. And the store dwell estimate on the same table divides by an assumed 08:00–24:00
trading day. Both are separate items.

---

## NOTIFY-002 - An Alert Type With No Severity List Notifies NOBODY. Notification Is Opt-In (2026-08-26)

- **Decided by the Product Owner, in his own words, answering VIP1 question Q1:** _"An alert type
  with no severity list set - need not message anyone."_
- **The ruling:** absence of `notifyOnSeverities` means **notify nobody**, not notify everyone.
  Notification is **opt-in**. A person is messaged only because someone deliberately said they
  should be.
- **What it reverses.** `services/alerts/src/notification.service.ts:348-357` today only skips a
  severity when `notifyOnSeverities` is **explicitly set and excludes it**. Absent means notify
  **every** severity to **every** registered WhatsApp number and email address. That is fail-open
  on the surface where fail-open is most expensive, and it is now decided against.
- **This also matches the direction the notification-screen design already took** (session 27): a
  drawn rule MEASURES ONLY until somebody deliberately turns notification on. Same principle, now
  applied to the alert type itself.

### The consequence that MUST ship in the same change, measured before recording this

**19 alert types are seeded. Exactly ONE of them sets `notifyOnSeverities`** —
`cameras_offline`, `['high','critical']` (`libs/shared/src/domain/alert-type.ts:197`). Every other
seed leaves the field absent.

So a naive fail-closed change **silences 18 of 19 seeded alert types**, including:

```text
fire   intrusion   glass_break   fight   unattended_baggage
perimeter   tamper   watchlist_match   crowd_threshold_exceeded
```

**Shipping the default flip on its own would stop fire and intrusion alerts from reaching anyone.**
That is the opposite of the intent, so it is recorded here as a binding implementation constraint
rather than left for someone to discover after a deploy:

> **The seeds must be given explicit `notifyOnSeverities` lists in the same change that makes
> absence mean silence.** The default becomes opt-in for anything a customer creates; the shipped
> taxonomy carries its own explicit lists so nothing that notifies today goes quiet.

The seed values themselves are a product choice, not an engineering one. The safe starting point is
each type's existing `defaultSeverity` and above — `fire` and `intrusion` are seeded `critical`,
`glass_break`/`fight`/`perimeter` `high` — which preserves today's reach for the serious ones while
making the quiet ones quiet. **If the owner wants different lists, they are one edit each.**

### What this does not decide

- **Which severities each seeded type should carry.** The paragraph above proposes
  defaultSeverity-and-above as the safe preserving default; it is not an owner ruling.
- **Whether an explicitly EMPTY list stays distinct from an absent one.** After this change both
  mean silence, so the distinction stops mattering for behaviour — but the UI must still be able to
  show a customer that a type is deliberately silent rather than unconfigured.
- **Recipient groups and per-person channel preference**, which remain NOTIFY-001 and Pack 02D
  territory. This decision is only about the severity gate.

---

## LEDGER-001 - The Operations Ledger Rule Engine Is Discarded, and the Whole Feature Is Stale Pending a Revamp (2026-08-21)

- **Decided by the Product Owner in his own words:** _"Operations Ledger both have rule
  engines - discard it. and mark it stale for revamping what the actual operations ledger must
  do. today its too mixed and doesnt serve the purpose of operations ledger. thats why we dont
  even have that in the application for customers yet."_

### The ruling

- **The Operations Ledger's rule engine is DISCARDED.** Not deferred, not deprioritised. The
  product has exactly one rule engine and it is the pack-14 Analytics engine that consumes
  drawing measurements and owns episodes and alerts.
- **The whole Operations Ledger feature is marked STALE, pending a revamp** of what an
  operations ledger should actually be. Nothing new is built on the current shape, and the
  current shape is not what gets finished.
- **It stays unreachable by customers**, which is already true today and is now deliberate
  rather than accidental. `operationsLedger` is declared by **no capability pack**, so no
  plan sells it and no customer navigation reaches it — this is recorded as a permanent
  exception in `tools/architecture/check-menu-module-agreement.test.mjs`
  (`MENUS_NO_CAPABILITY_PACK_DECLARES`).

### Why, measured rather than asserted

Two rule engines exist and they are **not a copy of one another** — that was checked before
this decision, and a duplicate would have been the easier problem:

|        | pack-14 Analytics engine                   | Operations Ledger engine                                     |
| ------ | ------------------------------------------ | ------------------------------------------------------------ |
| input  | drawing measurements from camera analytics | operational events                                           |
| owns   | episodes, alerts                           | monitored areas, contexts, observations, exceptions          |
| output | an alert a customer is notified about      | an exception staff review, authorise, escalate and report on |

They overlap in **meaning** — restricted presence, dwell, occupancy, time-of-day and
contextual conditions all appear in both — with **no ownership boundary between them**. That
is the defect. Two engines that can both form an opinion about the same real-world event, with
nothing deciding which opinion is authoritative, can disagree about whether one event was
authorised. That is worse than either engine alone.

### The correction the owner made to my description, recorded because I got it wrong

I first described the Operations Ledger as _"a tamper-evident audit log book"_. **He rejected
that, correctly.** It is not an audit log. It is an **operational exception workflow**:
monitored areas and contexts, rules over them, observations turned into exceptions, and staff
who review, authorise, escalate and report on those exceptions.

That distinction is the whole reason the current shape does not serve its purpose — it grew a
rule engine because it was modelled as a detector, when what it needs is the workflow that
begins _after_ something has been detected.

### What this does NOT decide

- **Whether the Operations Ledger is ever built.** The revamp is a fresh design, and it may
  conclude the feature is unnecessary.
- **What happens to the existing code.** It is not deleted here. Deleting a service that owns
  its own database is its own change with its own proof, and nothing routes to it today.
- **The audit trail.** Alerts already emit `alerts.ledger.audit.v1` into the ledger. Whether a
  revamped ledger keeps that intake is part of the revamp, not settled here.

### Consequences that bind now

- No lane may add to, extend, or fix the Operations Ledger rule engine.
- No capability pack may declare `operationsLedger` until the revamp produces a design.
- `MenuRouteGate` already refuses the route on the permission matcher rather than the static
  menu flag, so a stale shell cannot render and then 403 — that behaviour must not regress.

---

## NOTIFY-001 - Severity Decides Who Gets Told. The Message Template Does Not (2026-08-21)

- **Decided by the Product Owner in his own words:** _"let notification be sent based on the set
  severity and not on how the campaign template. template can remain the same for all."_ Recorded
  here on his instruction after being carried in a chat log and nowhere else for a day, which is
  exactly how a decision gets rebuilt wrong by the next person.

### The ruling

- **Severity is the routing key.** Whether a person is notified, on which channel, and how urgently,
  is decided by the severity set on the alert. Nothing else routes.
- **ONE WhatsApp template serves every alert, at every severity.** The template is not a
  per-severity asset, not a per-alert-type asset, and not a routing input. Adding a second template
  is a new decision, not an implementation detail — each one needs provider approval before it can
  send, so template count is a procurement cost, not a code cost.
- **Consequence that constrains the build:** a single template has a FIXED set of parameter slots.
  Every alert, of every type and severity, must be expressible in those same slots. The slots in use
  today are **site, alert type, camera, location and time**. A rule that needs to say something those
  five cannot carry cannot be notified by WhatsApp until the owner approves a second template.

### What this does NOT settle, and must not be inferred

Open, and owned by the notification-policy work (pack 14 phase E):

- **Which severities notify at all**, and on which channel.
- **Quiet hours**, per recipient or per severity.
- **Suppression** — deduplication windows, cooldowns, and whether many events become one message.
  **This is the one that decides whether the product is usable.** Today a doorway rule that fires 400
  times in an hour sends 400 messages and the customer has no control that stops it. A customer whose
  phone does that once turns notifications off, and then the 03:12 intruder is never seen.
- **Escalation** — whether an unacknowledged alert is re-sent, to whom, after how long.
- **Who sets the severity** — the operator drawing the rule, the customer, or the alert taxonomy.

---

## RETENTION-001 - Measurement History Is Kept 90 Days, and a 100-Camera Cell Needs 150Gi to Hold It (2026-08-20, SCOPE CORRECTED 2026-08-21)

**SCOPE CORRECTION, 2026-08-21, owner-directed.** The 150Gi below is derived from the pack-14 R7
gate -- **100 cameras at 1 fps for 90 days**. It is the size for a cell carrying that load. It is
NOT a size every cell adopts, and it must never be applied to a cell that is not running it.

On 2026-08-21 I applied it to `veyviz-staging`, whose volume was measured at **579MB of 49GB --
2%**. It did not fit the region's SSD allowance, and rather than questioning the number I asked
the owner to raise a Google quota. **That ask was withdrawn.** The number was wrong for the cell,
the quota was not the problem, and the failed apply aborted the machine-ingress certificate that
was queued in the same run -- so a volume nobody needed stopped a connector from being able to
trust the hub.

**The binding rule that comes out of it: volume size follows a cell's own MEASURED usage, never a
retention figure derived for a different load. Never request a quota increase to make a number fit
that has not first been checked against the cell it is being applied to.**

- **Decided by the Product Owner in his own word — "90days" — then, shown the arithmetic, he chose to
  grow the disk rather than shorten the window.** Both halves are his; neither is a reading somebody
  took.
- **The ruling:** `measurement_history` and the minute rollups are kept **90 days**. The hour/day
  ("long") rollups are kept **13 months**, deliberately — 90 days would delete the year-over-year
  series pack-14 §2.4 names, and they cost under a gigabyte. He was shown that deviation as a
  deviation and kept it. **It is an approved decision, not an unapplied instruction.**
- **The volume goes from 50Gi to 150Gi**, and the two must ship together. This is the part that is
  easy to get wrong later: the TTLs alone do not make 90 days fit, and the volume alone keeps nothing.

### The arithmetic, derived twice independently and agreeing

Both the implementing lane and its adversarial verifier derived these from the BSON document and
index shapes rather than from each other. At the pack-14 R7 gate — 100 cameras, 1 fps, two
measurement kinds each:

| line                                           | figure                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| raw 5-second history                           | **~0.74-0.85 GiB/day on disk** -> 90 days ~**67 GiB**                                                              |
| reports (minute + hour + day)                  | **~0.055 GiB/day** -> 90 days ~**5 GiB**                                                                           |
| per camera                                     | **~0.008 GiB/day**                                                                                                 |
| 90 days on the CURRENT 50Gi volume             | fits at **58 cameras**, or **~46-47** at a realistic 80% WiredTiger ceiling                                        |
| 90 days at the full 100-camera gate            | needs **150Gi**. **100Gi is NOT enough** — 81.4 GiB at an 80% ceiling is ~102 GiB before any other service's share |
| 30 days of raw detail (the option he declined) | ~22 GiB, would have fit today                                                                                      |

The 48h inbox TTL holds a **standing ~4.9 GiB**, so usable headroom on the 50Gi volume was ~45 GiB —
and that volume is `replicas: 1` serving **every service's database**
(`deploy/helm/veyviz-hub/values.yaml:636-637`), so 45 GiB was always an upper bound.

### What filling the disk actually does, because it is not "analytics degrades"

WiredTiger fails its checkpoint on ENOSPC and mongod aborts with a fatal assertion. There is no
secondary to fail over to, so the StatefulSet pod crashloops. **Every other service loses its
database at the same moment: nobody signs in, the Live wall loses its camera list, alerts stop being
recorded, reports stop.** The ingest door behaves correctly on the way down — `inTransaction` throws
rather than degrading, the Redis entry stays pending, and no frame is silently half-applied — but
that is the only consolation. This is the consequence the owner was deciding against, and it is
recorded here in those terms so nobody re-derives it as a surprise.

**Named and NOT built:** a Prometheus alert on `kubelet_volume_stats_available_bytes` < 20%. The
metric is already scraped, so it is cheap. It belongs to whoever owns the volume growth.

### The trap that makes this expensive to change later

**Setting a first TTL is free. Changing one after it ships costs a `mongodbIndexMigrations` Job**
(Helm pre-upgrade), because `autoIndex` only ever **ADDS** an index — it never changes or removes
one. So the 90 written now is the number that is expensive to move, and that is why the arithmetic
above was derived twice before it was written down rather than after.

### Sequencing, owed to the owner as scheduled infrastructure work

The volume growth is a Terraform change and joins the WI-8 certificate reissue in the queue of
owner-scheduled runs. Both must land **before** the connector box is connected:

1. Terraform (Foundation) — reissue the ingest certificate with the SAN list the hub actually hands
   out, and grow the measurement volume 50Gi -> 150Gi.
2. Helm (Runtime) — restart the pods so the new certificate is picked up.

---

## V1 Handoff Scope

- The initial handoff pack is intentionally minimal:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- `PLANS.md`, `SESSION.json`, and helper handoff shell scripts are out of scope for v1.

## Caveman Decisions

- Caveman stays external to the repo for compression.
- The repo commits Caveman session hooks and repo-local Codex auto-start config.
- Caveman auto-start is part of the default repo behavior and can make Codex responses more terse.
- On Windows, this may still require manual `$caveman` activation because Caveman documents Codex hooks as currently disabled there.

## Deployment Defaults To Preserve

**`veyviz-staging` is the only environment. There is no production. Do not use the word.**
Corrected 2026-08-09 after this section was measured as one of four auto-loaded files still
declaring `veyviz-product` production — the root cause of agents repeatedly framing staging work as
production work and repeatedly asking the owner for authorisation he had already given.

- Project: `veyviz-staging`
- Cluster: `veyviz-staging-gke-asia-south1`
- Namespace and Helm release: `veyviz-staging`
- All mutations use Cloud Build, Terraform, and Helm only.
- Docker Compose and the historical GCP VM profile are local/legacy mirrors, not an authority.
- `veyviz-product`, `vevyiz-tenants`, `surveillance-demo-490508` and `veyviz-phase-3` are **not**
  environments and must not appear in a report. `veyviz-product` in particular is an unbuilt config
  file: no cluster, no service, no data.

## COST-001 - Target Budget ~USD 196-200/month, Owner-Set (2026-08-09)

- **Status:** Taken by the Product Owner as a line-by-line target table against the measured run
  rate. Supersedes the bare "$200 ceiling" as the operative cost plan: every line now has a named
  owner and a required change.
- **Reconciled against the billing export** (ten complete days 2026-07-29..2026-08-07,
  `veyviz-product`, converted from INR at ~95.6/USD). The run-rate column matches measurement
  closely: node compute $175 vs measured $175.64; GKE management $73 vs $72.74; Redis $46 vs
  $45.83; Prometheus $34 vs $33.73; Cloud SQL $33 vs $32.54; disks $24 vs $23.93; LB
  forwarding-rule minimums $40 vs $40.01. Table totals $599 vs $584 measured; the gap sits in the
  NAT and transfer lines.
- **The LB forwarding-rule line is correctly marked "keep".** Both bundles measure exactly 730.6
  hours — one month, not a multiple — so it is a bundled minimum already paid, and the
  shared-media rule stays inside it. Not an addition.
- **Media-LB processing at $20-25 is confirmed** independently: 2,476 GiB at `$0.01/GiB` = $24.76.

### RISK 1 — the largest single saving rests on the one premise measurement has NOT established

`Cloud NAT $132 -> $7` is **$125 of the ~$400 reduction**, and $7 is essentially NAT IP plus
gateway uptime alone (measured $3.64 + $2.04). Reaching it assumes **substantially all** 2,476
GiB/month of NAT data processing is camera and TURN hairpin traffic.

**That attribution is unproven and billing cannot prove it** — the SKU carries no `resource.name`
and no labels, so the per-namespace cost labels enabled 2026-08-03 never reach it. If a material
share is image pulls, package fetches or Google APIs missing private access, that share does not
move and the line lands well above $7.

**Only VPC flow logging settles it**, and it must run on `veyviz-product` — staging carries no
camera traffic to measure. That is an owner-gated production mutation.

### RISK 2 — the GKE $73 -> $0 line needs a production cluster REBUILD, and costs HA

The free tier is one **zonal** cluster per billing account. Measured today:

- `veyviz-product-gke-asia-south1` location is `asia-south1`, a **region** — the cluster is
  **regional** and does not qualify. A cluster's location is immutable, so this is a
  destroy-and-recreate of production and it gives up multi-zone control-plane availability.
- `veyviz-staging-gke-asia-south1` is already **zonal** (`asia-south1-b`) and sits on a **separate
  billing account** (`01E6FC-36CED9-0DDBE8`), so staging qualifies on its own credit.

Cheap for staging, expensive for production. **The $0 is not free.**

### Other notes

- `node compute $175 -> $57-63` is consistent: measured 4,383 core-hours / 730.6 = exactly
  **6 vCPU** continuous, matching the live pools (`app-e2` e2-standard-4 + `rollout-e2`
  e2-standard-2). One e2-standard-2 baseline reaches ~$49 before CUD. **CUD is a 1-3 year
  financial commitment** and should follow validation of the single-node shape, as the table says.
- `Memorystore $46 -> $0` is already the staging configuration (`redis_mode: in-cluster`); this is
  a production change. It adds memory pressure to the one baseline node at the same time as node
  count drops, so the two must be validated together, never separately.

## TENANT-001 - Wildcard Subdomain Is the Only Tenant Router (2026-08-09)

- **Status:** Taken by the Product Owner, in his own words, on 2026-08-09. Not yet built.
- **Decision:** The product moves to wildcard subdomain addressing, `tenant.veyviz.com`. **The Host header / URL is the only thing that may establish tenant identity.** Trusting client-side state for tenant routing is the surface area this decision exists to eliminate.
- **Consequence, accepted explicitly by the owner:** a user who opens a generic login bookmark with no tenant subdomain is **rejected** — they are at the wrong front door and must update their bookmark to their workspace URL. There is no fallback, no guess, and no default realm.
- **The strict security test STAYS.** `apps/web/middleware.spec.ts:60` — "does not let a stale tenant cookie bypass workspace discovery" — is **not** to be retired, loosened, or deleted. The owner refused the retirement explicitly when offered it. Anything that needs that test weakened to pass is the wrong design.
- **What must stop being trusted** (mapped 2026-08-09, all still live): the `vv_tenant` cookie and the `x-veyviz-tenant` header (`apps/web/middleware.ts:191-197`), the `?tenant=` query parameter (`middleware.ts:264-269`, `app/[locale]/login/page.tsx:15-24`), `localStorage.vv_login_identifier_pref.tenantRealm`, and the fallback chain in `apps/web/lib/auth/tenant.ts:42-55` which today ends in a hardcoded `'master'` realm. `pages/api/auth/[...nextauth].ts:118-129` is the one that actually picks the Keycloak realm and must be converted first.
- **Certificate consequence, and it changes what the owner provisions at the registrar:** the deployed path is a GKE `ManagedCertificate` (`deploy/helm/veyviz-hub/templates/public-app-ingress.yaml:15-24`) with a single `spec.domains` entry, and **Google-managed certificates do not support wildcards**. GCP Certificate Manager does, and the edge module already provisions Certificate Manager certificates, so this is a switch of issuing path rather than a blocker. DNS becomes one `*.veyviz.com` record instead of per-name records.
- **Edge consequence:** `deploy/terraform/modules/global-edge/main.tf:123` currently injects a _static, per-deployment_ tenant header (`x-veyviz-tenant: <tenant_id>`) — one tenant per edge. Host-derived routing replaces that, and `main.tf:687-689` (which strips any client-supplied copy of the header) becomes load-bearing rather than defence in depth.
- **Verification bar set by the owner:** report back when it is **manually verified in a browser**, not when unit suites are green. Three rounds of the sign-in fix shipped green unit suites over a front door nobody had opened.

## MOBILE-003 - Pre-v2 Mobile Shells Retired (2026-07-31)

- **Status:** Taken and executed. Closes the retirement decision MOBILE-002 left open, and fully supersedes MOBILE-001 (its two-shell coexistence and cutover rules no longer describe anything in the tree).
- **Removed:** `apps/mobile-next/` (the earlier candidate app), `tools/mobile-next/` (its build and gate scripts), `apps/mobile/src/native/` (the v1 shell: `NativeApp.tsx`, its screens, push stack, media coordinator and component library), `apps/mobile/src/stitch/` (the Stitch proof harness runtime), `apps/mobile/assets/stitch-source/` and `assets/stitch-runtime/` (the 18.3 MB of Stitch design upload that only the deleted generator ever read), the 15 top-level v1 render tests under `apps/mobile/tests/render/`, `.github/workflows/mobile-next.yml` and `cloudbuild.mobile-next-ci.yaml`. Roughly 30 MB in all.
- **Retired gate tooling removed with it,** because each one read a file that no longer exists and crashed on sight: `tools/mobile/check-mobile-control-ledger.mjs` (checked the 47 Stitch screens against `docs/mobile-v1/mobile-control-ledger.json`; the root `mobile:test:ledger` script went with it), `check-customer-release-target.mjs` and its test (existed only to keep the two shells' app identities apart — one shell left, no subject), `generate-sanitized-stitch-runtime.mjs` and its accessibility test (generated the deleted `runtimeScreenAssets.generated.ts`), and `import-stitch-assets.mjs` / `import-additional-screens.mjs` / `capture-stitch-bff-population.mjs` (fed only that generator). `apps/mobile/RECOVERY_PROVENANCE.md` pointed at the deleted design evidence and was corrected rather than left lying; the evidence is recoverable from Git history and from the external archive that file names.
- **`apps/mobile/src/redesign-v2/` is the only mobile interface.** `App.tsx` mounts it unconditionally. The `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` flag that used to choose between the shells is deleted outright — the module, its contract test, the `env.d.ts` declaration, all three `eas.json` build profiles and the build-profile assertion that policed them. A flag with one possible answer is a decoy, and a build profile that still set it invited someone to believe it still chose something.
- **`apps/mobile/src/native/` still exists and must not be finished off.** Nine files survive there because v2 video depends on them: `media/NativeLiveVideoSurface.tsx` (the live picture), `media/nativeLiveGridPlaybackPool.ts` (which camera gets a stream), `media/NativeAlertEvidenceVideoSurface.tsx` (alert evidence), `media/NativeRecordingVideoSurface.tsx` (recording playback), plus `components/VeyvizText.tsx`, `components/MaterialIcon.tsx` and `theme.ts` that those four read. Also `App.contract.test.mjs` (the only guard on the recent-apps privacy shield). Deleting the folder wholesale removes all video from the product.

  **Corrected 2026-08-03:** this entry used to list a ninth file, `hooks/useNativeSdPreview.ts`, as "dead, retained only because a v2 render test still mocks its path". That reason had gone stale — the mock was removed at some earlier point, and a search of all 71 files under `tests/render/v2/`, plus `jest.setup.ts` and `jest.config.cjs`, finds no reference to either `useNativeSdPreview` or `native/hooks`. The file was deleted and the `hooks/` folder is now empty, so **eight** files survive here, not nine. Recording the correction rather than silently editing the count: a retention reason that outlives the thing it describes is how dead code becomes permanent.

- **CI:** replaced by `.github/workflows/mobile.yml`, which runs the v2 gates (contract suite + typecheck, render suite, `checkV2Tokens`, `checkV2Contrast`) and keeps the mobile-runtime and backend/web verification blocks unchanged. **Declared coverage loss:** the retired workflow ran a real Android assemble as compile proof; `apps/mobile` has no equivalent candidate builder, so the v2 app is not compile-proven in CI.
- **`libs/mobile-runtime` now has no consumer.** `apps/mobile-next` was its only one. It is still a built, lint-listed workspace package and its CI steps are retained so it does not rot untested. Its fate is a **separate open decision**.
- **Known flake in the v2 render suite, not caused by this retirement.** Two full runs of the same tree were taken here: one green at 572/572, one with a single 15-second timeout in `tests/render/v2/typography.render.test.tsx`. An earlier report named a different test (`auth-controller.render.test.tsx`) failing the same way. Two different tests failing on two different runs of identical code is a slow-host timing flake, not a breakage — and deleting suites reduces contention rather than adding it. It is nonetheless real, and the CI job added here will hit it. Worth a deliberate look at the timeouts on the tests that mount the whole app; it is not this lane's to fix.

## MOBILE-002 - mobile-v2 Is the Product Mobile App (2026-07-31)

- **Status:** Recorded at the Product-Owner-directed merge of `codex/mobile-brainstorm-v1` into `codex/web-simplification-v1`. Supersedes MOBILE-001's designation of `apps/mobile-next` as the candidate.
- **Product app:** the mobile-v2 redesign at `apps/mobile/src/redesign-v2/`. Its gates on the source branch were green (contract 694/694, render 569/569 across 80 suites, typecheck clean). It has not yet rendered live video on a device — do not claim that until a frame is seen.
- **`apps/mobile/src/native/`:** the v1 shell. **Retired and deleted 2026-07-31** — see MOBILE-003 below for what survives inside that folder and why.
- **`apps/mobile-next/`:** left in place from the MOBILE-001 plan. Its retirement was an open Product Owner decision when this was written; that decision was **taken and executed on 2026-07-31** (MOBILE-003).
- **Merge resolution rule applied:** for files changed on both lines, `apps/mobile/**` took the mobile branch's bytes wholesale, because that is exactly what its gate run proved. The web-side native-file line (H265-capable WebRTC runtime, HEVC negotiation, fullscreen live recovery from the cft mobile lane) remains in git history and must be re-evaluated with its own gate run before any of it is re-applied.
- **Fingerprint-as-credential (accepted, deferred):** the owner wants fingerprint to replace username+password at sign-in and to survive sign-out, banking-app style. Today fingerprint only resumes a held session and sign-out destroys the enrolment. Needs a durable device-bound credential, server-side device registration, and a "forget this phone" control. Design intervening auth work so it can carry this; treat "owner had to type a password again" as a product failure. (Recorded on the mobile branch 2026-07-31, commit `3e5a39ef`; deliberately restated here because it was previously only in the task log.)

## MOBILE-001 - Two-Shell Coexistence and Cutover (2026-07-25, fully superseded)

- **Status:** Fully superseded and no longer describes the tree. MOBILE-002 made the mobile-v2 redesign inside `apps/mobile` the product app; MOBILE-003 deleted `apps/mobile-next` and the v1 shell outright on 2026-07-31, so there is no second shell to coexist with, no cutover to gate and nothing to roll back to. Retained for history only — do not implement from this section.
- **`apps/mobile-next`:** the candidate customer application. Active development continues; do not block or interrupt the team working in it.
- **`apps/mobile`:** frozen as reference and rollback. Do not delete it, and do not develop in it. Changes are limited to what is required to keep it building.
- **`libs/mobile-runtime`:** the shared runtime for both shells. It stays shared; do not fork it per shell. The existing forked copies under `apps/mobile/src/services/` are part of the frozen shell and are not the shared authority.
- **Package collision:** the two shells keep distinct identities so neither build can silently overwrite or be mistaken for the other. `apps/mobile` is `ai.veyviz.mobile.v1`; `apps/mobile-next` is `ai.veyviz.mobile.next.preview`. Neither identity may change to match the other, and no build may ship an identity that differs from the `android.package` declared in its own `app.json`. `tools/mobile-next/check-android-rc-config.mjs` enforces the second half by comparing the generated `android/app/build.gradle` applicationId against `app.json` whenever an `android/` tree is present.
- **One app on the test device:** the device under test carries a single Veyviz app at a time, and it is the candidate. The frozen shell is a rollback artifact to reinstall if the candidate fails, not a co-installed app. Distinct identities exist to keep the two builds unambiguous, not to run them side by side.
- **Cutover gate:** cutover requires screen-by-screen and finding-by-finding parity between the two shells, evidenced, not asserted. Parity is a precondition, not a post-cutover cleanup task.
- **Release gate:** cutover additionally requires `apps/mobile-next` to pass the full same-APK Pukalakkatt and KGF device test — one exact committed APK, credentials entered manually on-device, never through ADB.
- **Retirement:** cut over once, then retire the legacy shell. Retirement follows a successful cutover; it does not precede or accompany it.

## AUTH-001 - Release Authentication Architecture (2026-07-25, supersedes the 2026-07-21 decision below)

- **Status:** Approved by the Product Owner. In-app credential sign-in is the canonical and only customer authentication flow.
- **Customer Release Flow:** The customer mobile application collects the operator identifier and password in its own native form and posts them to the API Gateway. It does not hand off to the system browser, and it does not embed a WebView for sign-in.
- **Rationale:** A native application that redirects to a browser to authenticate offers no advantage over the existing PWA at `app.veyviz.com`. In-app sign-in is a primary reason to distribute a native application at all, so it is the customer path rather than an exception to it.
- **Broker Boundary:** The API Gateway remains the only credential broker. The mobile client posts a strict tenant/account/password/device contract to `POST /api/mobile/v1/auth/login` and to no other endpoint.
- **Client Security:** Unchanged. The mobile client holds no client secret. The Keycloak confidential client secret is delivered to the API Gateway from Secret Manager by CSI file mount and never reaches the device.
- **Credential Safety:** Unchanged and mandatory. Passwords are never persisted, never logged, and never placed in a URL or query string. The login screen clears password UI state before awaiting the response.
- **Fail-Closed Requirements:** Unchanged and mandatory. Tenant mismatch fails closed. Independent IP, tenant, tenant-account, and tenant-device rate-limit buckets fail closed. Tokens persist only in encrypted secure storage, with rotation and local logout revocation.
- **Accepted Trade-offs:** This flow cannot support tenant-federated identity providers (corporate Google, Microsoft, or SAML sign-in) and cannot present interactive MFA or step-up challenges through the Keycloak browser UI. Accepting those limits is part of this decision.
- **Compliance Boundary:** This flow is not an ASVS L2 attestation. Do not claim ASVS L2 for the mobile sign-in path in customer or audit material.
- **Retained Option:** The system-browser Authorization Code with PKCE S256 implementation stays in `libs/mobile-runtime` unwired, so a future federated or MFA-required tenant can be served by enabling it rather than rebuilding it. It is not part of the customer path and must not be wired into `apps/mobile-next` without a new decision.
- **Deployment Consequence:** The Gateway control `mobileApi.nativeCredentialLoginEnabled` is default-off and its tenant allowlist is currently limited to `kgf-studio` and `pukalakkatt-builders`. Customer rollout requires enabling it for the customer tenants. That is a deployment change and is not authorized by this decision.
- **Emergency Kill Switch:** Set `mobileApi.nativeCredentialLoginEnabled=false`, or disable the confidential Keycloak client. Sign-in then fails closed for every tenant.

## Superseded - Customer Release Authentication & Direct Grant Exception Decision (2026-07-21)

Superseded on 2026-07-25 by AUTH-001 above. Retained for history; do not implement from this section.

- **Customer Release Flow:** The canonical authentication mechanism for the customer release is **system-browser OIDC Authorization Code Flow with PKCE S256**. The customer build will use this OIDC PKCE flow exclusively.
- **Legacy Credential Broker:** The direct username/password broker is an **internal-only transitional fallback** that is **default-off** and **explicitly excluded from customer builds**.
- **Exception Context:** This internal-only fallback is restricted to compatibility restoration for internal studios, not for customer release distribution, and is not ASVS L2 compliant.
- **Credential Safety:** Credentials used in the legacy broker must never be persisted, logged, or placed in URLs.
- **Client Security:** Mobile client has no client secret. Keycloak client secrets are held exclusively on the API Gateway by CSI file mounts. The public PKCE client remains direct-grant-disabled.
- **Activation Scope:** Active only under explicit override controls (`mobileApi.nativeCredentialLoginEnabled=true`) and restricted to studio testing scopes (`kgf-studio` and `pukalakkatt-builders`).
- **Emergency Kill Switch:** Set `mobileApi.nativeCredentialLoginEnabled=false` or disable the direct grant confidential Keycloak client.

## BASELINE-001 Reassessment - Unsupported Mobile Controls (2026-07-21)

- **Context:** Unsupported features on the mobile client (specifically live snapshots, audio toggle, and video export options) need a clear, consistent UX pattern.
- **Options compared:**
  - **Option A (Hide Controls):** Completely hide the UI elements from screens and video surfaces when the underlying capabilities are unsupported.
  - **Option B (Capability Notices):** Retain the UI elements on screen but show a dialog, warning, or toast stating that the feature is not supported in this version.
- **Selected Choice:** **Option A (Hide Controls)**.
- **Rationale:** Hiding unsupported controls provides a premium feel, prevents clutter, avoids customer frustration of dead controls, and is the standard for high-fidelity native apps. Showing capability notices would distract the user with features they cannot use, cluttering the mobile workspace.
- **Implementation:** Set the target state of the affected controls (`LIVE-FULLSCREEN-SNAPSHOT`, `LIVE-FULLSCREEN-AUDIO`, `LIVE-FULLSCREEN-MORE`, `RECORDING-EXPORT`, `RECORDING-DETAIL-EXPORT`, `EVIDENCE-SAVE-SNAPSHOT`, `EVIDENCE-DOWNLOAD-CLIP`, `EXPORT-START`, `EXPORT-SHARE`) to `hidden` in the component contract ledger. The mobile client will conditionally render these UI elements based on the capabilities object returned from the API Gateway.

## MEDIA-004 - Staging Is Rebuilt, Not Migrated (2026-08-08)

- **Status:** Taken by the Product Owner, in his own words: _"discard anything existing in
  staging and only build our new shape. not old one. old is old. we want the current product
  up in staging."_
- **What it settles:** Pack A's deliverable asks for "zero-destroy proof for retained data
  resources, or an explicit migration list". It resolves to **neither** - there is nothing to
  retain. The staging MongoDB data disk was measured `READY`, `users` empty, never attached to
  any instance, and zero snapshots exist in the project. No customer data has ever lived in
  `veyviz-staging`.
- **Consequences, all of which SIMPLIFY the work:**
  - No migration procedure is designed or built. The old public-node shape is destroyed and the
    four-IP shape is built once.
  - **No temporary regional IP quota raise.** Pack H2 permits one only "if the cutover migration
    itself cannot fit". There is no cutover, so the permission never applies.
  - `prevent_destroy` on the MongoDB disk still stands as a guard for PRODUCTION. For staging
    the disk is dropped out of Terraform management rather than the guard being loosened - a
    temporarily weakened `prevent_destroy` is exactly the edit that gets forgotten and ships.
  - The orphan empty 50 GB disk left in `asia-south1-a` by the earlier zone move is covered by
    this decision and may be deleted.
- **What it does NOT authorise:** anything in production. `NOT_READY` stands until the owner
  lifts it in his own words.
- **Owner-facing consequence, recorded so it is not forgotten at cutover:** the owner will need
  to REMOVE the old staging DNS records at Hostinger as well as add the new ones. The old
  addresses must be listed for him when the new ones are emitted, not left for him to find.

## D3 - Payment Providers: Razorpay and PhonePe (2026-08-09, confirmed 2026-08-10)

- **Decided by the Product Owner, twice, in his own words: "lets use razorpay phone pe" then
  "yes confirmed".** Not Stripe.
- Both sit behind pack 12's `PaymentProvider` interface. No product service holds a provider
  credential or provider-specific code; keys live in Secret Manager, mounted CSI.
- Activation stays ledger-truth: a tenant goes ACTIVE on a recorded payment, never on a webhook
  alone. Webhook intake needs signature verification, replay protection and idempotency.
- India-market providers, so INR settlement.
- Unblocks the auto-approve half of self-service signup (pack 09 / gate G7). Operator-approved
  mode never depended on it and already works.

## GUARD-001 - The Tenancy Guard Gate Is CLOSED. No Further Rounds, Under Any Condition (2026-08-12)

- **Decided by the Product Owner, in his own words, after being shown that rounds 10, 11 and 11b all
  went into one internal tool in a single session while a customer still could not sign in:**

  > _"B — but with a hard stop: when the running two-line fix lands, the guard work is CLOSED
  > regardless of any further review findings. Write the remaining holes down as known items. Then in
  > order: merge the email, close the permission gap so an invited admin actually sees screens, deploy
  > to staging. No new guard rounds under any condition."_

- **What this supersedes.** The earlier standing exception — _"hold the catalog lane unless the
  verdict shows an unguarded command can ship TODAY"_ — is **withdrawn**. It was met three times in
  one session and each fix produced a new finding, which is the pattern the owner is ending. **A
  future review finding against `tools/security/tenancy-guard-provenance.mjs`, of any severity
  including a reproduced live bypass, is a recorded known item. It is not a reason to reopen the
  lane, and it does not need re-escalation to the owner — he has already answered it.**
- **What "closed" covers:** `tools/security/tenancy-guard-provenance.mjs` and its test. The lane
  merges once the in-flight correction lands, with no further review cycle.
- **What the owner accepted, stated as what fails rather than as a limitation.** The gate refuses far
  more than it did ten rounds ago, and every residual shape needs a developer to deliberately
  construct something nobody has written. The known-open ones at the time of this decision are: a
  decorator applied across two statements (`const apply = MP({cmd}); apply(C.prototype,'h',d);`),
  which registers a real handler and is confirmed by `Reflect.getMetadata`; anything reached by
  runtime reflection; a canonical guard whose body verifies nothing; and anything outside
  `services/tenancy/src`. **A source-level gate cannot close this family** — see the recommendation
  below.
- **The real closure, deliberately NOT built and not authorised here.** A registration-time assertion
  in the service's own bootstrap — `ListenerMetadataExplorer` to enumerate every registered pattern
  and `Reflect.getMetadata(GUARDS_METADATA, ctor)` to read its guards, failing the pod's boot — sees
  reflection, hand application, inheritance and dynamic modules, none of which any source gate can.
  Roughly twenty lines. It is `services/**`, it is a separate decision, and it must not be smuggled in
  as a guard round.
- **Binding order of work from this decision, and nothing jumps it:** merge the guard lane, merge the
  administrator-email lane, close the permission gap so an invited administrator actually sees
  screens, then deploy to `veyviz-staging`.

## D9 - Social-Media Publishing Is OUT OF SCOPE (2026-08-10)

- **Decided by the Product Owner. Removed from the multi-tenant provisioning programme entirely.**
  Not deferred, not "pending a target" - out.
- **The owner's correction, which is the record:** the passage that introduced this conflated three
  separate things - the real signed outbound-webhook mechanism, a hypothetical generic
  business-integration feature, and an unapproved social-publishing feature. Only the first is
  grounded in the repository. Social-media publishing was never requested, was never identified as
  a provisioning dependency, and no social adapter exists in either inspected repository.
- **Also corrected: the outbound event scope was overstated.** `integration-dispatcher` defines
  exactly three domains - `watchlist`, `topology`, `forensics` - and a closed event list
  (`watchlist.person.upsert/delete`, `topology.site|zone|camera.upsert/delete`,
  `forensics.search.requested`, `forensics.job.cancelled`). There is NO general subscription
  catalogue for `alert.created`, `camera.offline`, `visitor.logged`, `incident.created` or
  `recording.available`. Those would each need their own contract, permissions and delivery rules,
  and must not be described as covered merely because a dispatcher exists.
- **Notifications to people are already built and are not this.** AI fires an alert -> stored ->
  shown in the Alerts tab -> WhatsApp and/or email sent to the recipients registered for that alert
  type in the alert taxonomy. That is the notification system. Nothing in pack 12 replaces it.
- **What provisioning DOES owe**, and the only outbound scope it carries: configure a tenant-scoped
  approved external-AI integration - service-client identity, approved HTTPS destination, supported
  event domains only, signing-secret reference, outbound network permission, one synthetic signed
  event, verify the receiver accepts it, record Ready or Failed.
- If social publishing is ever wanted it is a separate product programme with its own decisions on
  platform, customer-owned account and OAuth, allowed event categories, human approval, redaction of
  faces and number plates, retention, deletion and regional legal compliance. It does not enter
  provisioning without explicit written approval.

## BILL-001 - The Three Billing Answers, and What They Reverse (2026-08-12)

- **Decided by the Product Owner, recorded in `pack-13-plans-entitlements-and-billing.md`.** These
  close owner-list items 12, 13, 14 and 15. Nothing here is a proposal.
- **A lapsed customer keeps PAY-ONLY sign-in.** After service stops they can still log in, and every
  screen routes to "pay to restore". Locking them out would remove the path they pay us through.
  **This REVERSES what is currently seeded.** `l1-17.md` raised it as an owner question, a reviewer
  correctly refused the permissive reading as an invention on top of an approved row, and the seed
  went to `degradedEntitlements: []`. The owner has now answered the question the other way, so the
  seed must become the pay-only capability set - and it is now DATA THE OWNER SUPPLIED rather than a
  reading somebody took. The dunning notices reach them by email either way.
- **Yearly = 10 x the computed monthly bill.** One payment up front, covering 12 months, renewing
  annually. "Two months free" is a **price**, never a separate code path: the monthly computation
  runs unchanged and is multiplied by ten. A mid-year camera or AI-service change prorates against
  the remaining months of the paid year. This lifts the refusal `computeMonthlyCharge` currently
  raises for any cadence but `monthly`, which was deliberately left refusing because `/12` and `/10`
  were both wrong until the owner said which.
- **The per-tier screen map is settled.** Both tiers get Live, Alerts, Recordings, Cameras & Sites,
  the mobile app, multiple sites, and whatever per-camera AI was purchased. `business` adds the
  cross-site rollup dashboard, the Number-plate screens, scheduled email/WhatsApp reports, API
  access and priority support. `enterprise` adds negotiated items. **Screens outside the tier are
  HIDDEN, never shown-then-refused** - the same pattern BASELINE-001 chose for unsupported mobile
  controls, so the product is consistent about it.
- **Two corrections to the mapping that shipped**, both mine rather than the owner's: `starter` was
  seeded with the cross-site dashboard and with `analytics`, and the approved table gives the
  cross-site rollup to `business` only. Forensic search stays in neither tier, which the owner has
  not contradicted.

## LEGAL-001 - The Staff Console Is Exempt From the Customer Legal Gate (2026-08-15)

- **Delegated by the Product Owner and taken here. His to reverse.** The trigger was live: the owner
  signed in to the operator console as `cloud.admin@veyviz.com` on realm `veyviz-operators` and the
  whole console refused him behind a legal-acceptance screen.
- **Decision: a session on the configured platform operator realm is exempt from the legal
  acceptance gate.** Staff are not customers. The three active documents the gate enforces
  (`privacy_policy`, `ai_acceptable_use_policy`, `terms_and_conditions`, version 2026-05-03) are
  **customer end-user terms** — they are written for the party that operates cameras on their own
  site. A Veyviz staff member has no cameras, no site and no customers; their obligations to Veyviz
  are contractual, not click-through.
- **Explicitly REJECTED, and the owner forbade it in his own words: seeding the customer documents
  onto the operator realm.** That is not merely the tidier-looking option, it is a falsification.
  `legal_acceptances` is an audit record whose whole value is that every row is true, and a row
  reading "this staff member accepted the customer end-user terms" is a statement about a party that
  never agreed to them.
- **Keyed on `PLATFORM_OPERATOR_REALM`, read through `readPlatformOperatorRealm()` — the same
  function `PlatformRealmGuard` uses**, so the realm gate and this exemption cannot drift apart. Not
  on a role (a customer-tenant admin can bind any catalog key inside their own tenant), not on a
  path prefix, not on an email domain.
- **Fails closed, in this guard's own sense of the word:** "closed" here means _withhold the
  exemption and run the acceptance check_, never _reject the request_. An unset, empty or whitespace
  realm yields `undefined`, nothing matches, and every caller is gated exactly as before. A cell that
  forgets the key loses the exemption, never the gate. Pinned by three cases in
  `services/api-gateway/src/auth/legal-acceptance.guard.spec.ts`.
- **If staff-specific terms are ever wanted, this exemption NARROWS rather than disappears.** It
  would become a new document type with its own acceptance flow and its own audience; the exemption
  stays as "exempt from the _customer_ documents" and the staff documents gate the staff realm.
- **Second half, defence in depth:** `apps/web/app/web-api/platform/_upstream.ts` now classifies a
  gateway 428 as its own `legal` result and relays it at 428 with the upstream body, rather than
  collapsing it into a 502 fault. 401/403 still become `refused` → 403, deliberately: telling a 403
  from a 404 on this area would map which routes exist.

## PROV-001 - Launch Is Operator-Approved Only (2026-08-12)

- **Decided by the Product Owner, answering T3-1 in `delivery/08-loose-ends-register.md`.**
- **Do not build machine auto-approve.** A paid webhook records the payment; the tenant then waits
  for an operator to approve it. The saga refusing a non-human principal
  (`operator-assertion.ts:205-208` refuses any principal that is not a `user`) is **correct
  behaviour, not a defect**, and stays exactly as written.
- **This is RULED, not open.** It does not need re-escalation and must not reappear as an owner
  question. Auto-approve, if ever wanted, is a separate decision needing its own system-issued
  machine-approval assertion design.
- **Product consequence, and it is the reason T2-1 matters:** approval is now a human act on a
  screen, so the operator console's approve action is on the critical path to a customer going live,
  not a convenience.

## DEPLOY-002 - Staging Builds From the Connected GitHub Repository (2026-08-12)

- **Taken here, not by the owner, and recorded because it changes how every future deploy runs.**
- The Builds phase used to upload a ~15 MB source tarball from the operator's machine. On
  2026-08-12 that stopped working entirely: eight probes over half an hour landed zero bytes while
  1 KB uploads to the same bucket and prefix succeeded throughout, and a bare `gcloud storage cp` of
  the same file outside the script failed identically. The build and the deploy are Google-to-Google
  and were never affected - only the source hand-off ran over the operator's network.
- **Staging now submits a 2nd-gen Cloud Build repository resource with `--revision=<commit SHA>`**,
  so Google fetches the source from GitHub itself and nothing leaves the operator's machine. The
  wrapper defaults it; a flag an operator must remember is a flag that gets forgotten on the one run
  where the network is down.
- **A build TRIGGER was considered and rejected.** It would put the build definition in a second
  place that has to be kept in sync with `cloudbuild.images.yaml`. The positional-source form needs
  no trigger at all.
- **Provenance is strengthened, not weakened.** `Get-SourceProvenance -RequirePushed` already
  refused a dirty worktree, a remote that is not `$DeclaredSourceRepository`, and a HEAD not
  reachable from the pushed upstream. Those three refusals used to be belt-and-braces around a
  tarball made from local bytes; they are now what makes it safe for Google to fetch by SHA.
- **Known and accepted:** `--config` is still read from LOCAL disk in all three modes - gcloud
  inlines the build steps into the submitted Build message rather than fetching them. That is not a
  hole only because the clean-worktree refusal makes the local `cloudbuild.images.yaml` the committed
  one and `_RELEASE_CONFIG_DIGEST` pins its bytes. Stated so nobody re-derives it as a surprise.
- **Unchanged consequence worth carrying:** any commit to trunk between the Builds and Runtime
  phases still forces a full rebuild under a new RunId. The orchestrator says so in its own refusal
  text. Freeze trunk for the duration of a deploy, or expect to pay ~50 minutes.

## 2026-10-16 — Gate counting and alert policy
Human selected: keep Gate counting; leave the person-present alert off. Temporary clearly labelled alert-delivery test may be used with exact inverse. Preserve all authorized AI feeds and parallel uses.


## 2026-11-08 — REC-02.cloud-http-20261108

The human selected "Keep private HTTP streaming" for cloud recordings in the redesigned screen. Root verified direct user message01a1bbc4-8c14-7303-bd61-f40ea123fe5a in Recordings chat01a1bb63-a70a-7fb1-88a5-1abbc77c5949. Existing authorized private HTTP explicit Play is the selected cloud transport; no new cloud WebRTC reader is required for that choice. Direct NVR/connector WebRTC/TURN remains separate required work with actual capability and field proof. No runtime effect, provider action, connector upgrade or pack acceptance follows from this decision. Evidence: artifacts/veyviz-readiness-963d39125/handoff-r3-20261108/correction/recordings-cloud-http-decision.json.

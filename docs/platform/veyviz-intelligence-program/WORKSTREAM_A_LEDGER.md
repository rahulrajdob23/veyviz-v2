# VIP1 — Workstream A Ledger

The owner's Stage 1 instruction is **"protect what already works."** This ledger measures each of
his six live-chain corrections against trunk `71e59597` **before anything is built**, because
several were partly done and a blanket "fix all six now" would have rebuilt existing work.

**The scheduling rule is his: per item, on evidence — never as a blanket.** Cheap and genuinely
live is fixed early, because it protects the product customers use today. Expensive rides the new
path and lands with its pack.

Every row below was measured by reading the code end to end and citing file:line. Nothing here is
inferred from a log entry; where a claim is inferred rather than reproduced, it says so.

---

## Verdicts at a glance

| #   | Correction                                        | Verdict         | Cost      | Decision                                       |
| --- | ------------------------------------------------- | --------------- | --------- | ---------------------------------------------- |
| 1   | V1 rule replacement must be one transaction       | **BROKEN LIVE** | trivial   | **FIX NOW**                                    |
| 2   | Store measurements outside a rule's schedule      | **BROKEN LIVE** | small     | **FIX NOW**                                    |
| 3   | Mixed-unit Alert Type thresholds                  | **BROKEN LIVE** | medium    | ride the new path (Pack 02D) — **with a hold** |
| 4   | One incident episode, not one alert per sample    | new engine only | large     | ride the new path (Pack 03)                    |
| 5   | Email / WhatsApp / push, one decision             | **split**       | see below | part fix-now, part 02D, **one owner question** |
| 6   | Never notify without a persisted incident + alert | **BROKEN LIVE** | medium    | **FIX NOW**                                    |

Two further items surfaced during the measurement and earn early lanes on their own merits, plus
two questions that are genuinely the owner's.

---

## 1. Saving a rule can delete it — BROKEN LIVE, fix now

`services/topology/src/services/ai-rule-criteria.service.ts:152-172` performs **two separate,
un-sessioned writes**: an `updateMany` that deactivates the current rule, then a `create` for the
new one. No `startSession`, no `withTransaction`, no `.session(...)` anywhere in the file
(measured: zero hits).

The order cannot simply be swapped — `ai-rule-criteria.model.ts:65-68` declares a unique partial
index on `active: true`, so creating before deactivating violates it. **Deactivate-first is forced
by the schema, which means a transaction is the only correct fix.**

**What the customer gets.** They edit a rule — say the dwell time on a restricted area — and press
save. If anything fails in the window between the two writes (a Mongo hiccup, a primary step-down,
a pod restart), the old rule is already off and the new one never arrives. **Zero active rows.**
Every subsequent detection from the camera then 404s at the machine door
(`validateMeasurementIngest`, `:207-227`), and the rule simply vanishes from the list. Nothing tells
them. They find out when an incident happens and no alert comes.

**Why it is trivial to fix:** `TopologySyncOutboxService.withTransaction` already exists in this
same service and **four sibling services already use it** (cameras, sites, camera-calibrations,
drawing-revisions). `AiRuleCriteriaService` simply never injected it. Roughly ten lines plus one
test that fails the create inside the transaction and asserts the old rule survives. Staging Mongo
is a proven replica set (`rs0`, transactions confirmed, session 24).

**Named risks:** `withTransaction` re-runs its callback on a transient error, so the callback must
hold only the two writes and no non-idempotent side effect — it currently has none. On a
non-replica-set deployment the wrapper refuses cleanly instead of half-applying, which is the right
direction. No wire, contract, chart or dependency change.

**Not measured:** whether this has already bitten a customer on the cell. No query was run for
rules with zero active rows.

## 2. Observations outside a rule's schedule are thrown away — BROKEN LIVE, fix now

`services/api-gateway/src/api/topology/ai-rule-measurements.service.ts:48-73`: when topology's
validation replies `accepted: false`, the gateway **returns before ever calling analytics**. A
second, harsher `enabled` check discards the same way. The measurement is not stored anywhere.

**Locked decision 6 already settles the product question** — _"Observations are stored regardless
of rule schedule. Schedules control incident evaluation, not data collection."_ No owner decision
is owed.

**What the customer gets.** A camera watching a yard outside its armed hours still sees people, and
the product discards every one of those observations. Later, when they widen the schedule, or ask
"was anyone in the yard before 22:00", or want a footfall chart covering the whole day, the answer
is a hole. Not "nobody was there" — **"we never looked."**

**Why it cannot wait for the new path:** every hour this stays live is a permanent gap in a
customer's history that **the VIP1 build cannot backfill**, because the data was never written.
That is what separates this from the other expensive items.

Scoped narrowly: write the history row; keep incident evaluation, perimeter effects, broadcast and
ledger side effects gated exactly as they are today.

## 3. Mixed-unit thresholds — BROKEN LIVE, rides Pack 02D, with a hold

Measured in Pack 00 and unchanged here. The seeded `ai_rule_dwell_threshold` is
`{low: 0, medium: 60, high: 300}` in **seconds** against a schema capping at 100, surviving only
because seed inserts bypass validation. Three consumers hold three different meanings for one
field: camera-offline reads it as **percent, as real trigger policy**; watchlist reads 0–1
confidence; the V1 ai-rule path **never reads it at all**.

**The hold, and it is binding:** `camera-offline-watch.service.ts:840-865` must be given a named
replacement severity profile **before** the field is reshaped. Remove it first and the cell's
outage detection silently falls back to hardcoded constants and stops respecting any tenant's
settings. This also requires a **data migration on the staging cell** for rows already written.

## 4. One incident, not one alert per sample — rides Pack 03

Built for the new engine only, on unmerged `mtp/pack14-phase-d-rules` (durable suppression windows
keyed on occurrence time, critical-cannot-be-suppressed). The old live chain still storms. This is
the largest of the six and is exactly what Pack 03 exists to build; salvage verdicts are in
`SALVAGE_MAP.md`.

## 5. One notification decision — split three ways

**Email and WhatsApp already share one decision.** `NotificationService.notify` is the class's only
public method; both channels pass one severity check, draw recipients from the same routing on the
alert, and use the same delivery outbox and idempotency key. **This half is already done** — the
session-27 claim that only email and WhatsApp adapters are registered is confirmed true of the
alerts service.

**Mobile push is a completely separate path — BROKEN, but dark.** It lives in
`services/mobile-experience/src/services/mobile-push-delivery.service.ts`, never observes
`NotificationService.notify`, polls a different outbox, uses a **different recipient list** (device
registrations and camera access, not the alert type's list), and applies **no severity logic at
all**. Two different clocks, two different populations.

> **HOLD, recorded here because it is the only thing owed now: mobile push must not be enabled on
> the cell before Pack 02D lands.** It sends nothing today, so nobody is being messaged
> inconsistently. Switch it on first and a customer who muted a severity still gets pushed every
> alert on their cameras.

**One genuine owner question** is carried below.

## 6. Messages sent about incidents that do not exist — BROKEN LIVE, fix now

The bypass is real and it is the `alerts.notify` RPC. `AppService.handleAlert`
(`services/alerts/src/app.service.ts:1617-1703`) parses the payload, builds an **in-memory** event,
sends it to the notifier, and returns `{acknowledged: true}`. **There is no `save`, no
`new alertModel`, no workflow event.** The alert id it echoes back is whatever the caller supplied.

The repository already half-knew: `app.service.ts:1943` carries the comment _"handleAlert is
reachable on its own as well ('alerts.notify'), and nothing enqueues anything on that path"_, and
two producers deliberately chose `alerts.create` instead, saying so in comments.

**Three live callers reach it:**

1. **LPR flag-to-authorities via analytics** (`analytics.service.ts:3788-3793`) — reachable from a
   live gateway route `POST /lpr/visit-sessions/:id/authority-flag`. Measured: **no shipped web or
   mobile button calls it**, so exposure today is API-only.
2. **The LPR service's own authority flag** (`lpr-authority.service.ts:622-627`) — and this one
   **hardcodes `severity: 'high'`** and never consults the taxonomy.
3. **The LPR escalated-decision notification** (`:583-585`) — worst of the three for diagnosis,
   because its id _looks_ like a real alert id (`lpr-escalated:...`) but is minted at decision time
   and matches no row. Anyone debugging searches the alerts collection, finds nothing, and
   reasonably concludes the alert was deleted.

**What the customer gets.** A WhatsApp message or email about an incident that exists nowhere in the
product. They open the Alerts list and it is not there. They cannot acknowledge it, cannot open its
evidence, cannot find it in a report, and the dashboard counts exclude it. It looks like the app
lost their alert.

**The fix is at the three callers, not at `handleAlert`** — `handleAlert` is also the shared notify
step of the compliant `create()` path, so making it persist would double-write. Plus refusing an
unresolvable id at `alerts.service.ts:243`. **All three close in one lane**; closing two of three
still leaves locked decision 8 violated.

**Named risk:** `alerts.create` resolves the alert type and throws if `lpr_authority_flagged` or
`lpr_visit_escalated` is not configured for a tenant — so a button that today sends silently would
start erroring. **Check the seed first.** And on a cell where WhatsApp and email are live, moving
caller 2 off its hardcoded `high` changes who gets messaged.

---

## Two more early lanes, earned on their own evidence

### A. Every WhatsApp message carries a machine key — trivial, and it works on day one

Today a 3am message reads `Veyviz site / line_crossing / Front door / zone-reception / 21 Aug 03:12`
— a taxonomy key and an internal zone id in front of a customer.

Commit `19a03a32` on `mtp/pack14-phase-d-rules` fixes it. **A correction to this program's own
earlier note, which understated it:** it is not eleven lines in one file and it does **not** depend
on a producer that does not exist. It is **six files, 95 insertions, and it ships its own producer**
— `app.service.ts:669` populates `payload.alertTypeLabel` and `payload.locationLabel` on the live
`create()` path, and that payload was verified to reach the message. It improves messages the day it
deploys.

Cherry-pick **four of the six files**; the other two are a dispatcher that does not exist on trunk,
so a plain cherry-pick will conflict. Purely additive: an alert type with no configured label falls
back to exactly today's output, so no message can lose a slot. Add `payload.zoneName` into the
location fallback chain while porting.

**Slot 1 still reads the literal `'Veyviz site'` for everyone. This commit does not fix that and it
must not be described as fixed.**

### B. Reports say "0" when the truth is "we could not look" — small, and it is the owner's own rule

The Pack 00 question is settled: **BROKEN LIVE.** `services/reports` binds eight domain collections
— cameras, alerts, occupancy, footfall, perimeters, recordings — on its **own** database, and
nothing anywhere writes them there. Every real-world figure in every report is computed from
nothing.

**The rendering is the part that must not wait.** With every source empty:

- the executive summary renders _"with 0 total entries and 0 alerts in the selected window"_;
- the Total Alerts and Net Footfall tiles render `0`;
- **worst: `systemUptimePct` returns `100` when there are zero rows** — "never looked" renders as
  "everything perfect".

The code already gets part of this right and the fix is scoped, not a rewrite: occupancy KPIs
correctly return `undefined` rather than `0`.

**Measured on the cell, read-only, counts only:** every reports collection is empty
(`report_settings=0`, `report_scheduled_ticks=0`, no deliveries), and `_veyviz_index_migrations=1`
— the service has booted and created its schema but **no report has ever been generated on
`veyviz-staging`**. So **nobody has been shown a false report yet. The first person to press
Generate gets one**, because nothing refuses an empty scope.

That is precisely why the rendering fix lands early and the data-source fix rides Pack 08: it is the
only thing standing between the first report anyone runs and a confident lie, and it stays correct
forever after, because even with real sources there will always be windows with genuinely no data.

---

## Both red baseline gates are flakes, not defects — a correction to this program's own report

Both were re-measured, and **both earlier framings in `BASELINE_REPORT.md` were wrong**:

- **`architecture:guardrails`** — the artifact does **not** record a proof as never run. It carries
  `statusClass: 'runtime-proof'`, `liveProofPassed: true`. Running the checker directly exits 0;
  its test alone passes 3/3. It fails **only** inside the parallel test bundle. A test-parallelism
  flake, not a real gap. Worth a one-line fix in a lane already touching `tools/architecture/`.
- **`api-gateway` live-control** — run in isolation **twice**, both 11/11 pass, deterministically,
  in 4–6.5s against the 217.5s the same file took inside the full 1184-test run; the two flagged
  tests are the only two that exercise the real retry-then-wait branch. **No defect in
  `LiveControlClient` retry, timeout or 503 translation.** A CI-resourcing flake under heavy
  parallel load. Re-flag only if it fails in isolation.

I reported the api-gateway one to the owner as possibly a real defect on the live video surface.
It is not. Measuring it was the right call; the answer is that it is harmless.

---

## Questions that are genuinely the owner's

Neither blocks any work. Both are appended to the OWNER ACTIONS list in `context/CURRENT_TASK.md`.

**Q1 — ANSWERED 2026-08-26. An alert type with no severity list notifies NOBODY.**
The owner's words: _"An alert type with no severity list set - need not message anyone."_
Notification is **opt-in**. Recorded as **NOTIFY-002** in `context/DECISIONS.md`.

**The constraint that ships with it, measured before recording:** 19 alert types are seeded and
**exactly one** sets `notifyOnSeverities` (`cameras_offline`, `alert-type.ts:197`). Flipping the
default alone would **silence 18 of 19 — including `fire`, `intrusion`, `glass_break`, `fight`,
`perimeter` and `watchlist_match`.** So the seeds must be given explicit lists **in the same
change**. The safe preserving default is each type's own `defaultSeverity` and above; the exact
lists are the owner's to adjust and are one edit each.

**Q2. Where should occupancy actually be measured from?**
`occupancy_events` has **no producer anywhere in the product** — one repo-wide hit, the model
definition itself. Unlike the other seven collections this cannot be fixed by pointing Reports at
the right database, because **there is no right database**. Peak occupancy, current occupancy, the
occupancy trend graph, the time-of-day breakdown and the whole Floor Performance table have never
had a possible source. Until this is answered every occupancy figure must render as unavailable
rather than as a number — which is exactly what early lane B does.

---

## Lane plan

**Early lanes (Stage 1, protecting the live product), in this order:**

| Lane                   | Scope                                                                   | Cost    | Why first                                                                                  |
| ---------------------- | ----------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `wsa-rule-transaction` | one transaction around ai-rule activate                                 | trivial | a save that deletes the rule being saved                                                   |
| `wsa-store-always`     | store the measurement, gate only evaluation                             | small   | every hour is unbackfillable history loss                                                  |
| `wsa-notify-truth`     | all three `alerts.notify` bypasses together                             | medium  | locked decision 8; check the alert-type seeds first                                        |
| `wsa-message-language` | cherry-pick `19a03a32`, four of six files                               | trivial | removes machine text from the most customer-facing surface                                 |
| `wsa-report-honesty`   | unavailable renders as unavailable, never 0 or 100%                     | small   | the first report anyone runs is currently a confident lie                                  |
| `wsa-notify-optin`     | NOTIFY-002: absence means silence, AND give the 19 seeds explicit lists | small   | the owner decided it; shipping the flip WITHOUT the seed lists silences fire and intrusion |

**Riding the new path:** mixed-unit thresholds (02D, camera-offline replacement first), incident
episodes (03), push unification (02D, **with push held off until it lands**), reports data source
(08), `occupancy_events` (blocked on Q2).

**No action:** both red gates (flakes, labelled).

# VIP1 — Corrections to the plan, and live defects found in passing

Produced at Pack 00 against trunk `71e59597`.

**Standard of evidence, stated up front so nothing here is over-trusted.** Every item below was
measured by a Pack 00 agent with a file:line or a git command cited in `SOURCE_INVENTORY.md` /
`SALVAGE_MAP.md`. The orchestrator independently re-ran only what is marked
**[ORCHESTRATOR-VERIFIED]**. Everything else is **[LANE-MEASURED]** — better than an assumption,
weaker than a proof, and the owning lane re-verifies before acting. That distinction is the whole
point of this document: this program's dominant defect class is a claim that proves less than it
sounds like.

---

## Part 1 — Corrections to the program's own planning documents

The reconciliation document says of itself: _"Re-derive anything that matters before acting on it —
this file will go stale the way every planning file here eventually has."_ It went stale in eight
places within a day. That is not a criticism of it; it is the rule working.

### C1. `mtp/pack14-phase-c-ingest` is NOT diverged. It is three commits unpushed. [LANE-MEASURED]

`REPO_RECONCILIATION.md` §2 records it as **diverged** — local `8722597f` vs origin `ab0aa24a` —
and the orchestrator prompt repeats it as a thing Pack 00 must note.

**Measured:** `git merge-base mtp/pack14-phase-c-ingest origin/mtp/pack14-phase-c-ingest` =
`ab0aa24a`, and `git merge-base --is-ancestor origin/… local` returns **true**. Origin is a strict
ancestor. Local is three commits **ahead** and simply never pushed. It is a fast-forward, not a fork.

**Why it matters:** "diverged" implies a reconciliation problem needing a human decision. There is
none. It also means **the three unpushed commits exist nowhere but this machine** — and C2 shows
they are the most important commits in the whole salvage set. They should be pushed before anything
else, because a disk failure would take them.

### C2. `isFrameNewerThanState` — the function the plan says to keep — is the function that was measured wrong. [LANE-MEASURED]

`REPO_RECONCILIATION.md` §2 names `isFrameNewerThanState` (counter-epoch/restart correctness, 44
mutations RED) as the valuable thing on the phase-C branch.

**Measured:** the three unpushed commits (`24ea7da5`, `5babc1ee`, `8722597f`) **replace** it with
`decideOwnership`, because three adversarial rounds found `isFrameNewerThanState` wrong. Two
earlier commits on origin had already patched it twice (_"one row, one owner — the rule only worked
for two tidy publishers"_).

**Why it matters:** a lane told to "port `isFrameNewerThanState`, it has 44 mutations behind it"
would port the defect and inherit its test suite as reassurance. **Port `decideOwnership` and its
whole test table instead.** The 44-mutation figure belongs to the superseded version.

### C3. `drawing-rule-engine.service.ts:519` does not exist on trunk. [LANE-MEASURED]

The 2026-08-22 research — quoted in `REPO_RECONCILIATION.md` §8 as a design input and in
`CURRENT_TASK.md` as "measured and load-bearing" — cites
`drawing-rule-engine.service.ts:519` sending `{measurable: true}` and **throwing the reading away**.

**Measured:** `git ls-tree` confirms that file exists **only** on the unmerged branch
`mtp/pack14-phase-d-rules`. It is not on `integration/mtp` at all. Worse, the corresponding **live**
V1 code does the opposite: `analytics.service.ts:1100-1211` and `:1408-1472` carry
`queueDepth`/`occupancy`/`subjectCount`/`dwellSeconds` all the way into both the analytics record
and the alert's `payload.metrics`.

**Why it matters:** the defect is real but it is on an unmerged branch, not in the product
customers use. A lane that treats the citation as describing trunk will diagnose the wrong system
and "fix" code that is already correct.

### C4. The live V1 rule path does not read Alert Type thresholds at all. [LANE-MEASURED]

The threshold story is more specific than "the same field holds three units". Measured:

| Consumer                                                                | Reads                                                                                                       | Semantics                                                                      | Status                                               |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `camera-offline-watch.service.ts:840-865`                               | `thresholds.low` / `.medium`                                                                                | **percent, as real trigger policy** — not routed through any severity resolver | **live and load-bearing**                            |
| `watchlist-alert-policy.service.ts:133,334` → generic `resolveSeverity` | `payload.score`/`similarity`/`confidence`                                                                   | 0–1 confidence                                                                 | live                                                 |
| the V1 ai-rule path, `analytics.service.ts:1480-1514`                   | **the rule's own** `queueDepthThreshold` / `crowdThreshold` / `dwellThresholdSeconds` / `presenceThreshold` | per-rule                                                                       | live — **and it never reads `alertType.thresholds`** |

So the seeded `ai_rule_dwell_threshold {low:0, medium:60, high:300}` in seconds is **out-of-schema
data that nothing on the ai-rule path actually consumes**. It is still a real defect — a future
validation tightening or a migration that re-parses existing rows will reject or corrupt it — but
it is not the live trigger policy.

**Why it matters:** camera-offline is the one consumer that would genuinely break. Any redesign
must give it a **named replacement severity profile before the field is touched**, or the cell's
outage detection silently falls back to hardcoded constants and stops respecting tenant settings.

### C5. ADR-009's dual-boolean analytics-flags defect is already closed. [LANE-MEASURED]

`REPO_RECONCILIATION.md` §2 carries it as a found-and-deliberately-not-fixed defect
(`currentAnalyticsEnabled:false` + `historyAnalyticsEnabled:true` counting no footfall at all).

**Measured:** ADR-009 at `ab0aa24a:628` now reads that the combination is **refused at the
activation door**, and the bullet describing it as accepted was itself rewritten. Carry the
**refusal** into the new binding schema; do not re-discover the defect.

### C6. `CAMERA_ONLINE_THRESHOLD_MS` is already fixed on trunk. [LANE-MEASURED]

`context/CURRENT_TASK.md`'s session-24 entry lists it as a live ConfigMap drift defect.
**Measured:** `deploy/k8s/base/analytics/analytics-service/configmap.yaml:24` now carries the value
with an explanatory comment. A lane trusting the log would re-fix it.

The other three named drift instances were **not** re-verified and remain open as written.

### C7. Pack 14 Phase C does not exist on trunk in any form. [LANE-MEASURED]

Grepped across `services/analytics`, `services/redis-publisher-bridge` and `services/alerts`: zero
hits outside the `libs/shared` contract file. No `measurement_inbox`, no V2 current-state, no
`rule_episodes`, no dead letters. Pack 14 is real on trunk **through Phase B only** — contracts,
flags, and Topology-side storage and routes.

**Why it matters:** Pack 02C/04 is greenfield on trunk, but **not** greenfield against the unmerged
branch. Build from the salvage map, not from scratch and not from trunk.

### C8. `mtp/delivery-provider-callbacks` is already merged. [LANE-MEASURED]

`git rev-list --count 71e59597..4f9a8ba5` = **0**; its tip is an ancestor of trunk. §2 lists it
among the unmerged. Nothing to salvage. (`backup/delivery-callbacks-wip` is a different branch and
**is** genuinely unmerged and substantial.)

### C9. The phase-D rule engine ran no tests and no mutations. [LANE-MEASURED]

§2 credits `mtp/pack14-phase-d-rules` with "232 tests, 10+ mutations RED". That is true of the
**later dispatcher commits** (`1d3ad4c5`, `830ffcc3`). The ~2,000-line rule engine itself
(`0907c36c`) landed in one commit whose **own message states it ran no tests and no mutations, and
that every behavioural claim in it is a hypothesis.**

**Why it matters:** the test count is real but does not cover the engine. Treating it as
engine-proven is exactly the "gate that proves less than it claims" pattern this repo keeps paying
for.

### C10. Two smaller structural corrections. [LANE-MEASURED]

- **A fifth rule intent exists.** `ai-rule-criteria.model.ts:37` declares `count_zone` in its schema
  enum alongside the four the web panel offers. It has **no drawing UI and no evaluator branch**. A
  migration or deletion script that hardcodes four intents will silently mishandle any `count_zone`
  row. Whether any writer ever populated it is **unknown** and must be checked against the cell
  before deletion.
- **The ownership table is missing a row.** The validator's author flagged, correctly, that the
  plan's §13.3 has an **Integration Steward** row (shared module registration, global package
  manifests, gateway root bundle registration, conflict resolution) that the brief omitted. The
  orchestrator holds that role; the row is added to the charter and owed to the validator's table.

---

## Part 2 — Live defects found in passing

None of these were the task. All are on the deployed cell today. They are recorded here so they are
tracked rather than admired, and the ones that are cheap and genuinely live become early lanes under
Workstream A.

### D1. A deleted customer's number plates survive tenant deletion — and purge reports success. [LANE-MEASURED] — PRIVACY

Four LPR models (`lnpr_events`, `lpr_visit_sessions`, `lpr_vehicle_policies`, `lpr_purpose_catalog`)
are **registered in analytics** but declared owned by `lpr.tenant.purge` against a **different
service's database**. A completed purge answers `ok` for every owner while number-plate text —
personal data — stays in `veyviz_analytics`.

**Why this is the most serious item in this document:** number plates are personal data, the product
treats them as such everywhere else (masking is the default, last two characters only), and a
deletion that reports success while retaining them is the difference between a bug and a broken
promise to a customer. Named in ADR-009; not fixed.

### D2. The forensics match score is not withheld. [LANE-MEASURED] — STANDING RULE VIOLATION

`services/forensics` forwards a `confidence` (match) score straight to the gateway response with no
redaction anywhere in the pipeline. The standing product rule is absolute and long-recorded:
**match score withheld end to end; never displayed, inferred, or given a field.**

Compounding it: `ForensicsResultSchema` is `.passthrough()` (`forensics.types.ts:319`), so **any**
field an external AI processor sends beyond the declared schema rides through the projection
unfiltered. The score is the known leak; passthrough is the shape that lets the next one through
too. Both should close in one change.

### D3. Reports has been showing zeros for its entire life. [SETTLED 2026-08-26 — LIVE-VERIFIED]

`services/reports` queries eight models — agents, cameras, alerts, live_states, occupancy_events,
perimeters, perimeter_events, recordings — bound to **reports' own isolated database**, which the
data-authority catalog does not list as reports-owned. **No code anywhere in the repo writes those
collection names into that database.**

If that holds, every real figure in every report ever generated — occupancy, footfall, camera
health, alert breakdowns — has been zero or undefined, masked by fallback text, while the report
still "succeeds" and produces a plausible PDF. **A report that says "0 alerts" when the truth is "we
never looked" is precisely the lie this product must not tell.**

**SETTLED. It is true, and it is worse than stated.** The code claim was confirmed by reading, and a
read-only count on the cell confirmed the effect. With every source empty the executive summary
renders _"0 total entries and 0 alerts"_, and `systemUptimePct` returns **100** — "never looked"
rendering as "everything perfect". Additionally **`occupancy_events` has no producer anywhere in the
product** — one repo-wide hit, the model definition itself — so occupancy, the trend graph and the
Floor Performance table never had a possible source and cannot be fixed by repointing a database.

**Blast radius today is zero:** no report has ever been generated on `veyviz-staging` (every reports
collection measured empty; the schema exists only because the service booted). **The first person to
press Generate gets the false report** — nothing refuses an empty scope. The rendering fix is an
early lane for exactly that reason; the data-source fix rides Pack 08. See `WORKSTREAM_A_LEDGER.md`.

### D4. Any alert type with no severity list notifies everyone, at every severity. [LANE-MEASURED]

`notification.service.ts:348-357`: `notify()` only skips a severity when `notifyOnSeverities` is
**explicitly set** and excludes it. Absent means notify everything to every registered address.
Fail-open on the surface where fail-open is most expensive. Known since session 27, still on trunk.

### D5. Every WhatsApp message the product has ever sent carries machine text. [LANE-MEASURED]

`buildAisensyPayload` (`notification.service.ts:801-830`): slot 1 falls through to the literal
`'Veyviz site'` because **no production path populates a tenant or site name on the alert**; slot 2
sends the taxonomy **key** (`line_crossing`), not the human label that exists on the same record.

**CORRECTED 2026-08-26 — the sentence that stood here was wrong, and it would have caused this fix
to be deferred for a reason that does not exist.** It read: _"an eleven-line fix exists on
`mtp/pack14-phase-d-rules` (`19a03a32`) — but it reads a `payload.alertTypeLabel` field nothing
currently writes, so on its own it changes nothing until a producer is added."_

**Measured:** `19a03a32` is **six files, 95 insertions, and it ships its own producer.**
`app.service.ts:669` populates `payload.alertTypeLabel` and `payload.locationLabel` on the live
`create()` path, and that payload was traced through `toAlertEvent` into the notify event. **It
improves messages the day it deploys**, on the ordinary AI/vendor alert path, waiting on nothing.
Cherry-pick four of the six files — the other two are a dispatcher that does not exist on trunk.
Scheduled as an early lane; see `WORKSTREAM_A_LEDGER.md`.

Slot 1's literal `'Veyviz site'` is **not** fixed by that commit and must not be described as fixed.

### D6. A lapsed customer still resolves to the full plan. [LANE-MEASURED] — BILL-001 UNENFORCEABLE

`EntitlementResolutionService` (tenancy) never reads integration-hub's live `subscriptions`
collection, and reports subscription status as resolved-and-absent **unconditionally**. A cancelled
or lapsed subscription still grants everything. BILL-001's pay-only-sign-in rule cannot be enforced
until these two services talk. This is a data-authority gap, not a documentation gap.

### D7. Two api-gateway tests fail on trunk — RESOLVED 2026-08-26 as a flake, NOT a defect

`live-control.client.spec.ts`: a retry test exceeds its 5s timeout (the suite alone runs 217s), and
`translates readiness owner unavailability` receives a bare `TypeError` where a
`{status: 503, message: 'MediaMTX control API unavailable'}` shape was expected. `LiveControlClient`
talks to MediaMTX — the live video control surface. A `TypeError` instead of a translated 503
suggested the error-translation path throws rather than translates.

**RESOLVED: it does not.** Run in isolation twice, the file passes **11/11**, deterministically, in
4–6.5s against the 217.5s it took inside the full 1184-test run. The two flagged tests are precisely
the only two exercising the real retry-then-wait branch. No defect exists in `LiveControlClient`'s
retry, timeout or 503 translation — this is a CI-resourcing flake under heavy parallel load.
**Re-flag only if it fails in isolation.** The same round found the `architecture:guardrails` red is
also a flake: that artifact genuinely records its proof as passed, and the checker exits 0 when run
on its own.

### D8. Suspension does not stop outbound messages on trunk. [LANE-MEASURED]

`git grep -n "suspend" services/alerts/src` returns **zero hits**. Trunk's delivery outbox has no
suspension gating at all, so S22 — a suspended tenant keeps recording observations and incidents but
sends nothing externally — is unimplemented. `mtp/suspension-stops-outbound` implements exactly this
and is judged `KEEP_AS_IS`.

---

### D9. Two numbers on one screen both claim to be occupancy, computed incompatibly. [ORCHESTRATOR-VERIFIED]

In one file, `services/analytics/src/services/analytics-queries.service.ts`, the field
`trueOccupancy` means two different things:

- **line 309** (`getGlobalKpis`, the Analytics KPI tile) —
  `$sum($subtract(totalIn, totalOut))` over `type:'footfall', is_mall_entry:true` rows.
  **Derived from crossings.**
- **line 541** (the trend chart) — `$avg(count)` where `type:'perimeter'`.
  **Directly measured level.**

Both reach the customer's Analytics screen. **They will disagree by mid-afternoon**, and the tile
beside them (`densityStores`/`densityCommon`) sums directly-measured `latestCount`, making three
figures on one screen answering "how many people are here" two different ways.

Read and confirmed at both line numbers by the orchestrator after two agents disagreed about it —
the more specific agent was right. This is the conflation the owner suspected, and it has a name.

**The foundations are not the problem.** All three live ingest doors carry occupancy as a **level**,
never a delta; `MEASUREMENT_KINDS` on trunk already separates `occupancy` from `line_crossing` as
first-class kinds. The vocabulary is right. Only this one query surface derives.

**Two comments assert the reverse of what ships** — `analytics.service.ts:277` and
`perimeter.model.ts:37` both describe `latestCount` as holding the footfall tally
(`totalIn - totalOut`), while the write at `:1916` is `latestCount: deltaIn + deltaOut`. Anyone
reading the model to answer this exact question would reach the wrong conclusion. Sixth recorded
instance in this repo of a comment stating the opposite of the code, and it is on the precise field
in question.

### D10. A cron zeroes every tenant's counters at 07:00 server time, worldwide. [LANE-MEASURED]

`analytics.service.ts:2280` — `@Cron('0 7 * * *') resetAll()` sets `latestCount`, `latestIn`,
`latestOut`, `totalIn`, `totalOut` to zero on **every perimeter row of every tenant**, with no
per-tenant timezone and no per-site opening hour.

It is the **only** thing bounding the drift of the derived occupancy figure — a correction by
demolition rather than by measurement. Three consequences: "total visitors" really means "since 7am
on a server clock"; a customer in another timezone gets the reset at an arbitrary local hour; and a
site **genuinely occupied at 7am is silently set to zero** and counts up from wrong. It also zeroes
the directly-measured level, which recovers on the next AI sample but shows a false zero until it
does.

A directly-measured level has none of these problems. It is correct again on the very next frame.

### D11. FIXED 2026-08-26 — people-per-square-metre was computed from a hardcoded 40 m². [ORCHESTRATOR-VERIFIED, FIXED]

`analytics-queries.service.ts:1443` renders store density as `${(occupancy / 40).toFixed(1)} ppl/sqm`
— **40 square metres for every store, on every floor, of every tenant.** It is shown to customers on
the analytics store directory.

The product definition is explicit and this is the exact case it forbids:

> Veyviz must not invent the second result from the first. ... Never display physical units unless
> the provider explicitly supplies them.

A physical unit derived from a count with an invented area is precisely "inventing the second result
from the first". Scenario **S28** covers it.

**FIXED on the owner's instruction ("fix it").** The formula is kept but only runs against a real
`areaSqm` on the drawn area; with no area — every row today — the figure is **withheld as `—`**,
never defaulted. Four tests pin it and they are mutation-proven: restoring the hardcoded `40`
reddens three. Full analytics suite **242/242**, up by exactly the four added. The owner also
approved scope-level capacity — see **OCCUPANCY-001**, which records why capacity (people) and
area (square metres) are two different fields and only the second is governed by the physical-unit
rule.

### D12. A customer-facing document sends AI vendors to a consumer that was deleted. [LANE-MEASURED]

`docs/ai-service-occupancy-redis-contract.md` opens by naming
`services/topology/src/services/occupancy.service.ts` as the consumer of the contract. **That file
was deleted on 2026-07-11.** `docs/redis-external-publisher-access.md:114-130` likewise describes a
live consumer writing `occupancy_camera_rollups` behind an `OCCUPANCY_PERSIST_RAW_EVENTS` flag —
neither the collection name nor the env var exists in any source file anywhere in the tree.

A vendor handed this document builds to `img:stream` / `people_count` and **sends into a void**,
which the bridge then correctly refuses. Worse, `tools/quality/redis-publisher-contract.test.mjs:93`
asserts the document still says it — **a passing test pinning a document that describes deleted
code**, which is how the error survives.

Also dead: the api-gateway websocket relays a realtime message of `kind: 'occupancy'`
(`realtime-ws.service.ts:263-269`) that nothing publishes any more; the deleted service was its only
producer.

### D13. A dead camera's last reading is shown as current occupancy, forever. [LANE-MEASURED]

A drawn area's people-count is stored as "the last thing the AI said". One query path filters
readings older than a staleness threshold; **the dashboard snapshot path does not**, and will keep
presenting a dead camera's final count as current occupancy indefinitely.

This is the program's own "cannot tell must never be reported as clear" rule, broken on the Live
dashboard. Small fix, and it belongs with whichever lane makes occupancy honest.

### D14. Occupancy has almost no capacity to be measured against. [LANE-MEASURED — OWNER QUESTION]

There is exactly **one** capacity field in the product: an optional number on a floor. There is none
on a camera, a zone, a drawn area or a counting line. The dashboard's zone tiles show a percentage
of the whole **floor's** capacity, which is arithmetically meaningless for a single zone, and
Reports leaves utilisation undefined with the in-source comment _"can be computed if capacity is set
on zone"_ — no such setting exists.

Occupancy is usually only meaningful against a capacity ("82 of 120"). **ANSWERED 2026-08-26: yes,
a drawn area or zone carries its own capacity** — recorded as **OCCUPANCY-001**. It is topology +
web work and lands with the Camera AI Setup surface, not bolted onto the old path. Until it does,
a zone tile must show **no** percentage rather than a percentage of the floor's capacity.

---

## What happens to each of these

- **Part 1 corrections** are binding on the lanes immediately and are reflected in
  `SALVAGE_MAP.md`, `SOURCE_INVENTORY.md` and `PROGRAM_STATE.json`. The source planning documents
  are **not** edited — they are the owner's record of what was planned, and a correction that
  rewrites the plan to match reality destroys the evidence that reality differed.
- **Part 2 defects** are triaged in `WORKSTREAM_A_LEDGER.md` against the owner's rule: cheap and
  genuinely live is fixed early, expensive rides the new path — **per item, on evidence**. D1, D2
  and D3 are candidates to raise with the owner directly, because two of them are promises to a
  customer rather than engineering defects.

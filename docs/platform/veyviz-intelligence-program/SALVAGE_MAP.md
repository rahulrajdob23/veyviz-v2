# VIP1 Salvage Map

Produced at Pack 00 against trunk `71e59597`. **45 branch/commit judgments** across every
unmerged branch in the repository, not only the one the source plan named.

The verdicts are the plan's four, plus `ALREADY_MERGED` for branches whose substance is
already on trunk:

| Verdict          | Meaning                                                        |
| ---------------- | -------------------------------------------------------------- |
| `KEEP_AS_IS`     | cherry-pickable onto VIP1 essentially unchanged                |
| `REIMPLEMENT`    | the behaviour is wanted; VIP1's new contracts change its shape |
| `TEST_IDEA_ONLY` | the code goes, the test or mutation idea must survive          |
| `DROP`           | superseded or dead                                             |
| `ALREADY_MERGED` | its substance is on trunk; verified, not assumed               |

## Conflicting verdicts, and how they were resolved

Three branches received a blanket `DROP` from the broad sweep and a measured `REIMPLEMENT`
from the lane that actually inspected them. **The measured verdict wins in every case, and
the conflict is recorded rather than silently resolved** — a sweep that says "superseded"
without naming what superseded it is an opinion, not a measurement.

- **`mtp/synthetic-camera` -> `REIMPLEMENT`.** The sweep lane returned a blanket DROP ("pure proof/documentation work"). The connector lane MEASURED it (`git merge-base --is-ancestor mtp/synthetic-camera mtp/wi8-hub-side` = YES) and found it is the synthetic-camera harness itself, a strict subset of wi8-hub-side. **The measured verdict wins.** It is harness material for S37.
- **`mtp/chain-proof-harness` -> `REIMPLEMENT`.** The sweep lane returned a blanket DROP. The connector lane read it: 2,341 lines of AI-event-to-notification proof harness, all new test tooling. **The measured verdict wins.** It is harness material for S38 and for proving the notification chain end to end.
- **`mtp/integration-hub-deploy` -> `REIMPLEMENT`.** The sweep lane returned a blanket DROP ("not in Phase 0 scope"), which is a scheduling statement, not a salvage verdict. The commerce lane measured it as the integration-hub deploy wiring on a STALE base — a direct dependency for Commerce. **The measured verdict wins**, rebased rather than dropped.

## KEEP_AS_IS (3)

### `TOPOLOGY CORRECTION — mtp/pack14-phase-c-ingest is NOT diverged`

_tip `local 8722597f / origin ab0aa24a` · ahead: D=34, C-local=31, C-origin=28, backup=32 commits ahead of 71e59597 (git rev-list --count). All four share merge-base 6eae0cab with trunk; trunk carries 75 commits they lack. · merged: NO — `git branch --contains` for 8722597_

**Holds:** Nothing extra. It is the same history at three depths.

**Tests:** n/a

**Reason:** MEASURED, and the brief's premise is false. `git merge-base mtp/pack14-phase-c-ingest origin/mtp/pack14-phase-c-ingest` = ab0aa24a, and `git merge-base --is-ancestor origin/… local` returned TRUE. Origin is a STRICT ANCESTOR. Local is 3 commits AHEAD and simply unpushed — a fast-forward, not a fork. Nothing on origin is missing from local. `backup/pack14-phase-c-wip` (3b10b356) is likewise not a fork: merge-base with local = 8722597f, i.e. it is local + exactly ONE commit. So the three refs are a straight line: ab0aa24a -> 8722597f -> 3b10b356. There is no reconciliation work and no lost bytes. This row is a fact, not a salvage item.

**Target lane:** Pack 00 salvage map — correct the REPO_RECONCILIATION 'diverged' entry

**Defect knowledge to carry (survives even if the code does not):**

> The reconciliation doc recorded 'diverged local vs origin'. A branch that is merely unpushed reads identically to a diverged one in `git branch -v` output (both show a different SHA than origin). Anyone acting on the doc would have planned a merge that is actually a push. Also load-bearing: mtp/pack14-phase-d-rules CONTAINS ab0aa24a (verified with --is-ancestor) but does NOT contain the 3 unpushed C commits — see the decideOwnership row.

### `mtp/pack14-phase-d-rules @ 19a03a32 — WhatsApp slot 2 and slot 4 human language`

_tip `19a03a32` · ahead: 1 of the 6 D-only commits · merged: NO_

**Holds:** The two-line fallback change plus the payload plumbing that supplies alertTypeLabel and locationLabel.

**Tests:** notification.service.spec.ts +64 lines in this commit. NO mutation sweep declared.

**Reason:** Eleven lines in services/alerts/src/notification.service.ts, read in full. It changes slot 2 from `this.safeAisensyString(alert.type, 'Alert')` to `this.safeAisensyString(alert.payload?.alertTypeLabel, alert.type, 'Alert')` and prepends `alert.payload?.locationLabel` to slot 4's fallback chain. Purely additive, preserves every existing fallback, touches the sender that is LIVE on staging today, and fixes a customer-facing defect on the OLD path as well as the new one. It does not depend on any pack-14 contract. Cherry-pick it early and independently of the rest.

**Target lane:** Immediate live-cell defect fix, outside VIP1 lanes — this is a customer-visible wording bug on revision 26

**Defect knowledge to carry (survives even if the code does not):**

> EVERY WhatsApp message this product has ever sent has carried the taxonomy KEY in slot 2 — a customer reads `line_crossing`, not 'Line crossed'. The human label was on the same record all along (AlertTaxonomySnapshotV1.label) and was simply never read. NOTIFY-001 fixes the template at five slots (site, alert type, camera, location, time), so slot content is the ONLY lever available without buying provider approval for a second template — which makes getting these five right disproportionately valuable. Bears on S20: because the label is snapshotted onto the alert rather than resolved at send time, renaming an Alert Type leaves historical messages unchanged, which is S20's required truth.

### `mtp/suspension-stops-outbound`

_tip `a0a63111 (14 commits ahead of 71e59597; ` · merged: NO — measured with `git merge-base --is-_

**Tests:** Present, not run here (read-only inspection): delivery-outbox.service.spec.ts +330 lines (alerts), +241 (mobile-experience), +211 (reports); tenant-delivery-gate.test.mjs +180 (libs/shared, node:test); delivery-outbox.test.mjs +61 (libs/shared); tenant-report-catalog.reader.spec.ts +41; delivery-query.dto.spec.ts +30; report-delivery-status.spec.ts +35; integration-dispatcher/src/lib.test.mjs +126 (new file, egress-half pin named in the commit message). Gate/mutation status: unmeasured by me.

**Reason:** Directly implements the binding rule I was told to check against (S22 / decision 8: suspended tenant keeps observations/incidents, external delivery suppressed). Measured on trunk: `git grep -n "suspend" services/alerts/src` returns ZERO hits — trunk's delivery-outbox has no suspension gating at all today. This branch adds it as one shared authority (`libs/shared/src/domain/tenant-delivery-gate.ts`, 211 lines) consumed identically by all four outbound channels: alerts outbox, reports outbox, mobile-experience (push) outbox, and integration-dispatcher (the outbound-webhook feed to external systems, which the branch measured had ZERO lifecycle check of any kind before this). Also: web UI reads a withheld send as "suspended" not "failed" (apps/web/lib/report-delivery-status.ts, delivery-truth.ts); Helm/k8s wiring (network policy admits all 4 owners to tenancy, chart parity `--enforce` byteDelta 0 on both profiles per the commit's own report); a documented BILL-001-driven carve-out (mail that lets an already-suspended customer authenticate to pay stays open); and a deliberate asymmetry recorded in-source — integration-dispatcher's withheld events REPLAY on reactivation (cursor-based idempotent sync) where the three outboxes' withheld sends are terminal (`suppressed_by_policy`), because dropping a cursor-synced upsert would leave the customer's own system permanently missing a person/camera. Commit messages read as reviewed, careful engineering (named LOW-3/LOW-5 residuals, corrected a stale line-number comment, corrected a measurably-false docstring claim about channel coverage).

**Target lane:** VIP1 Alerts lane (delivery/suspension gating — the shared TenantDeliveryGate belongs at the same layer VIP1's outbox/dispatcher own)

**Defect knowledge to carry (survives even if the code does not):**

> 1. Gate at the SENDER, not at the feed owner — device-identity's config feed fails open (keeps last-good config on RPC failure with nothing expiring it), so filtering there would leave a suspension-blip window where delivery continues. 2) A verdict other than `send` from the dispatcher's gate must stop before any read/write — no cursor advance — specifically so withheld events replay rather than being lost, unlike the three outboxes' terminal suppression. 3) The D15c carve-out is narrow: only mail that lets an EXISTING suspended user authenticate to their own account (invitation/password-reset) stays open, because BILL-001 requires pay-only sign-in to survive suspension. 4) A suppressed lifecycle event was deliberately NOT emitted on one downstream stream because that stream maps any unknown event type to failed/critical, which would push a false critical alert to the very customer the suppression protects.

## REIMPLEMENT (15)

### `mtp/pack14-phase-d-rules @ 0907c36c — the rule engine, evaluator, episode model, ledger/business outbox dispatchers`

_tip `0907c36c` · ahead: 1 of the 6 D-only commits atop ab0aa24a · merged: NO_

**Holds:** evaluateDrawingRuleCondition with a THREE-STATE algebra (true/false/unavailable) and correct all/any folding; six predicate kinds (occupancy_count, queue_depth, presence_count, individual_dwell, detection_confidence, lpr_policy_outcome, line_crossing_count); isDrawingRuleScheduleActive with IANA tz, midnight-wrap windows and fail-closed on an invalid timezone; episode lifecycle open/update/evidence_lost/closed with falseSince, cooldownUntil, evidenceLossGraceSeconds; MEASUREMENT_V2_RULE_ENGINE_MODE off|shadow|active defaulting 'off' in both kustomize source and rendered bundle.

**Tests:** drawing-rule-engine.service.spec.ts 542 lines / 6 `it`; drawing-rule-evaluator.spec.ts 203 lines / 5 `it`; rule-lifecycle-ledger.spec.ts 84 lines. No mutation sweep exists for any of it — the commit says so in its own body. Treat every count as UNMEASURED, not as passing.

**Reason:** ~2,000 lines of drawing-rule engine (drawing-rule-engine.service.ts 1047, drawing-rule-evaluator.ts 265, rule-episode.model.ts 205, analytics-business-outbox-dispatcher.ts 173) landed in ONE commit whose own message states: 'it ran no tests and no mutations. Every behavioural claim below is a hypothesis until a Claude verifier measures it.' MEASURED: `git log ab0aa24a..71661f62 -- <those paths>` returns EXACTLY this one commit — no later commit ever touched them. So the engine was never verified, and its spec is thin (drawing-rule-engine.service.spec.ts = 6 `it` blocks statically counted for 1047 lines; evaluator spec = 5). Separately, VIP1 §2 replaces the geometry-owns-nothing contract wholesale (scope `scene` first-class, feature recipes, observation/quality split), so the shapes change anyway. The DESIGN is the salvage, not the code.

**Target lane:** VIP1 rule/incident pack (Packs 04–06)

**Defect knowledge to carry (survives even if the code does not):**

> (1) THE NUMBER IS THROWN AWAY AT THE ALERT BOUNDARY. drawing-rule-engine.service.ts:519 builds the RuleEpisodeOpenCommandV1 with `evidence: { measurable: true, measurementKinds }` — a boolean and a list of kinds. The evaluator DOES compute it: PredicateDecision.measuredValue is populated on every non-unavailable branch, and it is persisted on the episode as `lastDecision`. It just never crosses into the alert. Consequence: severity banding on a measurement, a message that says HOW MANY, the dashboard, and any suppression that can tell 'rising' from 'still above the line' are all impossible, and none can be added later without re-plumbing this field. VIP1 must carry the reading on the incident contract from day one. (2) SHAPE-6 / S09 IS INVERTED. Absence rules ('nobody at reception for ten minutes') are expressed as a comparison; with no measurement, compareCandidates returns `unavailable` (evaluator, `values.length === 0`), the engine at :300 walks the markEvidenceLost path, and the episode goes quiet and then closes. Fail-quiet is RIGHT for 11 of 12 rule shapes and DANGEROUS for absence — a dead camera satisfies 'nobody is there' perfectly. The engine has ONE uniform unavailable policy and no per-shape override. S09's required truth ('cannot tell / health incident, not false absence') is NOT met by this code. (3) compareCandidates DECIDES with `values.some(...)` but REPORTS `Math.max(...values)`. With two bindings and a `lte` comparison, a value of 2 can make the predicate true while the reported measuredValue is 40 — a number on the wire that contradicts its own verdict. (4) The engine sits on top of Phase C's ORIGIN ownership model, not the corrected one (see the decideOwnership row) — every counting claim it makes inherits an ingest rule later proven to bank 0 of 380 crossings.

### `mtp/pack14-phase-d-rules @ 1d3ad4c5 + 830ffcc3 — AlertsRuleEpisodeNotificationDispatcher (the wire) and its critical-bypass hardening`

_tip `830ffcc3` · ahead: 2 of the 6 D-only commits · merged: NO_

**Holds:** Outbox-drain dispatcher on the existing ledger-dispatcher pattern, calling the EXISTING NotificationService.notify() — no second sender. Durable Mongo suppression (alert_notification_windows, unique tenantId+ruleId+severity) with sentCount/suppressedCount/suppressedByReason counters. Six ordered gates: no_recipients -> severity_below_floor -> severity_policy -> stale_replay -> cooldown -> send. COOLDOWN_MS 600_000 for medium and high; STALE_AFTER_MS 900_000. Suppression is ON by default with NO switch to turn it off — the only env var, ALERTS_RULE_EPISODE_NOTIFICATIONS_ENABLED, disables the whole dispatcher, not the suppression.

**Tests:** alerts-rule-episode-notification-dispatcher.spec.ts, 646 lines, 18 `it` — see the TEST_IDEA_ONLY row for the individual titles, which are the part that must survive verbatim.

**Reason:** This is the highest-value code in the whole salvage group and it was genuinely measured (commit bodies cite dispatcher 17/17 then 18/18, full alerts gate 221/221 then 222/222; I statically counted 18 `it` blocks in the spec, which corroborates the 18/18 claim). It closes a confirmed live defect — the rule engine wrote `alerts.rule-episode.created.v1` into alerts_workflow_outbox and NO dispatcher drained that eventType, so a rule fired, an alert was recorded, and nobody was told. But the class is bound to the pack-14 shapes: it reads AlertEntity.notificationPolicySnapshot, keys windows on tenantId+ruleId+severity, and hardcodes the four-grade severity ladder. VIP1 introduces recipient groups with per-person floors and a separate grading-profile indirection (NOTIFY-001 + the 2026-08-22 owner decisions), so the policy read and the window key both change shape. Keep the ALGORITHM, rewrite the reads.

**Target lane:** VIP1 notification/delivery pack (Pack 07)

**Defect knowledge to carry (survives even if the code does not):**

> (1) SUPPRESSION IS KEYED ON OCCURRENCE TIME, NEVER ARRIVAL TIME. claimSend filters `cooldownUntil <= occurredAt` and sets `cooldownUntil = occurredAt + cooldown`; occurredAt is `new Date(alert.ts)`. This is what makes a 40-minute backlog replay safe — an arrival-time key would fire the whole backlog at once the moment connectivity returned. Directly S25 (warehouse/link outage, durable backlog). (2) CRITICAL BYPASSES STALE, COOLDOWN AND EXPLICIT SEVERITY POLICY — verified by reading the guards, each carries an explicit `severity !== 'critical'` conjunct — and the ONLY thing that can hold a critical is recipientCount === 0, which is physically true (no destination exists) rather than a policy. That ordering is deliberate and easy to destroy in a rewrite. (3) AN EMPTY notifyOnSeverities ARRAY IS A TRAP. NotificationService treats `[]` as truthy and therefore suppresses EVERY severity; the dispatcher guards with `policy?.notifyOnSeverities !== undefined` so absence is preserved as absence rather than collapsing to []. A rewrite that normalises undefined to [] silently mutes the product. (4) COOLDOWN IS CLAIMED ONLY ON attemptCount === 1, so a NotificationService rejection retries WITHOUT re-burning the window — otherwise a flapping provider spends the customer's whole hourly budget on failed sends. (5) THE PLAN'S OWN ARITHMETIC WAS WRONG AND THE TEST CORRECTED IT: 400 events five seconds apart spans 33m15s, not an hour, and produces four windows, not one. The shipped test models 400 events across one hour and pins SIX sends. (6) toEvent() re-expands `notifications` for critical into an explicit {whatsapp, email} pair — a subtle divergence from the non-critical path that a refactor will flatten without noticing. (7) NOT PROVEN ANYWHERE: this has never run against a real tenant, a real Mongo replica set, or a live provider. `sentCount` means dispatcher-admitted, NOT provider-accepted. (8) DELIVERY DEDUPE COLLIDES WITH ESCALATION: the delivery outbox dedupes on alert id alone, so an S07 severity-rise resend on an already-open incident is silently swallowed unless the transition carries its own idempotency key. S07 is NOT met by this code.

### `mtp/pack14-phase-d-rules @ 71661f62 — TopologySiteNameResolver and slot 1`

_tip `71661f62` · ahead: 1 of the 6 D-only commits — the branch tip · merged: NO_

**Holds:** TopologySiteNameResolver (89 lines) + the @Optional() injection and resolveSiteName() try/catch in app.service.ts + the siteName field on AlertEntity + `...(alert.siteName ? { siteName: alert.siteName } : {})` in both the AI path (app.service.ts) and the rule path (dispatcher toEvent()).

**Tests:** app.service.site-name.spec.ts, 179 lines, 3 `it`. topology-site-name-resolver.service.spec.ts, 88 lines. Thin for a network-calling service on the alert hot path.

**Reason:** The INTENT is right and must survive: snapshot the site name onto the alert AT CREATION and carry it into slot 1, keeping the 'Veyviz site' literal only as a genuine lookup failure. The MECHANISM is wrong enough that porting it as-is would ship a new defect. Read in full at services/alerts/src/services/topology-site-name-resolver.service.ts: resolve() issues `{cmd:'sites.list'}` — the WHOLE site list for the tenant — over internal TCP on EVERY alert create, with no cache, no memo, and a 1500 ms timeout sitting synchronously in the alert-creation path. One camera flapping produces one full topology RPC per alert.

**Target lane:** VIP1 incident/alert-type pack (Pack 05/06) — reimplement as a bounded per-tenant memo, or better, have topology push site names into the projection the engine already reads

**Defect knowledge to carry (survives even if the code does not):**

> (1) SLOT 1 HAS ALWAYS BEEN THE LITERAL STRING 'Veyviz site'. The fallback chain was alert.tenant?.name -> payload.tenantName -> payload.siteName -> 'Veyviz site', and a grep found NONE of the three populated anywhere in the alert path — not in app.service.ts (the AI path) and not in the new dispatcher. Every 3am WhatsApp message has named a site that does not exist. (2) THE FIX IS DELIBERATELY REFUSING TO INVENT: on lookup failure resolveSiteName returns undefined and the literal stands, because a WRONG site name on a 3am alert is worse than a generic one. That refusal must be carried into VIP1 explicitly — it is exactly the 'could not tell must never be reported as something' rule the VIP1 forbidden-substitution list is built on. (3) THE RESOLVER FAILS SILENT IN THREE PLACES that all look identical to a working lookup returning nothing: no client, no INTERNAL_SERVICE_TOKEN in env, and a caught RPC error. Only the third logs. A cell missing the token gets 'Veyviz site' forever with no signal. (4) N+1 on the alert hot path, as above. (5) The whole thing is @Optional(), so a wiring mistake degrades to the old broken behaviour silently rather than failing a gate.

### `mtp/pack14-phase-c-ingest @ 24ea7da5 + 5babc1ee + 8722597f — decideOwnership (the 3 UNPUSHED commits)`

_tip `8722597f` · ahead: 3 commits ahead of origin ab0aa24a; 31 ahead of 71e59597 · merged: NO — unpushed. origin/mtp/pack14-phase-c_

**Holds:** decideOwnership() with a four-clause cross-instance rule, read in full at 8722597f:services/analytics/src/services/measurement-v2-ingest.service.ts:903. observedOwnershipLeaseMs(): lease = 3 x the owner's own last observed inter-frame gap, clamped [15 s, 5 min], measured on the ANALYTICS clock; a one-frame owner gets the 5-min learning ceiling. candidateShowsLiveCadence(): an older-clock replacement must produce two live frames whose publisher-time gap and analytics-time gap agree within 2x — constant clock offset cancels out of both. candidateSourcesAfterObservation(): bounded 8-entry evidence array keyed by sourceInstanceId. Plus the within-owner tie-break: event time leads, `sequence >` breaks only an EXACT tie.

**Tests:** measurement-v2-ingest.service.spec.ts grows 51 -> 68 `it` blocks across these three commits (statically counted at each tip). The spec header carries a self-indexing MUTATION TARGET table — ~35 entries, each naming the defect and the exact `it` that reddens for it, written so the list 'cannot go stale into a number that disagrees with what runs'. Named mutations include: derive lease from display freshness -> the freshness sweep; replace observed lease with a constant cap -> the 30 s recovery test; remove the 15 s floor -> the fast-publisher stall; remove the 5-min ceiling -> the 200 s recovery; widen exact-tie `>` to `>=` -> the sequence-reuse assertion; let replay record candidate evidence (M13); promote without prior evidence (M15); let replay promote a candidate (M16); ignore gap disagreement (M17); accept zero gaps (M18). ADR-009 carries a customer-language outcome table (~18 rows) giving the exact banked figure for each situation — 360/380, 27/29, 81/89, 3450/3600, 0/3600 for a frozen clock, and so on.

**Reason:** THE MOST IMPORTANT THING IN THIS SALVAGE GROUP AND IT IS NOT ON ORIGIN AND NOT IN PHASE D. It REPLACES isFrameNewerThanState — the function the brief names as the thing worth keeping — with decideOwnership, because isFrameNewerThanState was measured WRONG. Commit 24ea7da5's body: 'Three adversarial verifications in a row returned changes-required on reproduced failures… whenever that lease was shorter than the phase offset between two publishers, every frame became a handover, every handover a fresh counter epoch, and footfall banked exactly zero: 0 of 380 real crossings at five different legal settings.' The ownership problem is real and permanent for any multi-publisher ingest, so VIP1 needs this logic — but VIP1's observation contract changes the frame shape, so it is a rewrite of a proven RULE rather than a cherry-pick.

**Target lane:** VIP1 observation-ingest pack (Pack 03) — port the RULE and the whole test table, not the file

**Defect knowledge to carry (survives even if the code does not):**

> (1) THE ROOT DEFECT IS A CATEGORY ERROR AND IT WILL BE MADE AGAIN: ownership of a camera's state row was decided by the binding's `freshnessThresholdSeconds` — an OPERATOR'S DISPLAY-STALENESS PREFERENCE standing in for a MACHINE-LIVENESS question. A customer setting a tile-refresh preference silently zeroed their footfall. VIP1 must keep display preference and machine liveness in different namespaces so they cannot be confused again. (2) A SINGLE-PREVIOUS-OWNER RULE IS DEFEATED BY THREE PUBLISHERS: A->B->C->A never asks about A, so the row trades every frame, each trade reads as a first sight of the other's counter epoch, and footfall contributes ZERO FOREVER — measured at 92 discontinuities and countIn 0 for 30 real crossings at N=3. The fix is a DISPLACED SET, not a last-owner pointer. Directly S12 (counter restart / new epoch, no double count). (3) THE H1 RESTART BUG, worth carrying verbatim: recency was `sequence > lastSequence || clockIsNewer`. An OR consults the sequence even when the clock has already said the frame is OLDER, so after a restart resets the sequence a replayed pre-restart frame with a high sequence beat the live row and ROLLED THE TILE BACK — an occupancy tile measured at 44 dropping to 4 with occurredAt 60 s earlier and staying there; a footfall run that banked 19/19 clean banked 0 with the backlog interleaved. BOTH ANSWERED `accepted`. S12. (4) SATURATION MUST NOT BECOME A SILENT ZERO: once the 8-entry displaced list is full, an unseen source is REFUSED while the row is live, so N>=10 behaves like N=9 instead of collapsing to zero. (5) DECLARED CEILINGS, kept honest in the ADR: an unlearned owner can hold a stale tile for 5 minutes; a publisher slower than the 5-min cap can be declared dead between frames; and a replay deliberately paced like live capture is INDISTINGUISHABLE from live capture with the contract's present facts (F5 — the wire carries no trusted capture/session time). VIP1 should put a trusted capture time on the observation contract and close F5 by construction. (6) THE RETENTION FACTOR: a round-3 defect made every frame history-due once a state row stopped advancing, writing 4.2x the history rows — ~4.04 GiB/day retained instead of ~0.85, ~280 GiB instead of ~67 over ninety days. Fixed here. ANY RETENTION ARITHMETIC TAKEN AGAINST A BUILD WITHOUT THAT FIX IS WRONG BY THAT FACTOR — including anything sizing a disk (cf. RETENTION-001). (7) PHASE D DOES NOT CONTAIN THESE THREE COMMITS (verified: D contains ab0aa24a but its 6 commits are all alerts-side plus the one engine commit). So the D rule engine reasons over measurements produced by the ownership model that banks 0 of 380.

### `mtp/pack14-phase-c-ingest @ a09828c7 + 17e293e0 + 0526d0b8 + c96671b7 — the durable inbox, the outbox drainer, the V2 HTTP/RPC doors`

_tip `c96671b7` · ahead: part of the 28 on ab0aa24a · merged: NO_

**Holds:** Durable inbox + read position surviving restart + seven collections (a09828c7); topology outbox drained to analytics and a V2 HTTP door on the gateway (17e293e0); the five exit cases over a store that really rolls back (0526d0b8); exactly three new commands in the internal-command-catalog and only those (c96671b7). Plus measurement-v2-normalizer.ts (223 lines, payload hashing), measurement-v2-stream.worker.ts (245), measurement-v2-store.fake.ts (229) and measurement-frames-v2.controller.ts on the gateway.

**Tests:** measurement-v2-ingest.service.spec.ts (68 `it` at local tip, 1673 lines on the three-dot diff), measurement-v2-normalizer.spec.ts (285), measurement-v2-stream.worker.spec.ts (292), measurement-v2.controller.spec.ts (249), measurement-v2.model.spec.ts (110), legacy-measurement-adapters.spec.ts (132).

**Reason:** The ingest DOOR is the right architecture and VIP1 needs exactly this shape — a durable inbox with a restart-surviving read position, one transaction per frame, and a dead-letter store. But VIP1 §1 replaces the frame with a Veyviz-standard OBSERVATION carrying its own quality, and adds ClickHouse alongside Mongo, so CanonicalCameraMeasurementFrameV2 and the seven collections are re-drawn. Port the transaction discipline and the result vocabulary; rewrite the schemas.

**Target lane:** VIP1 observation-ingest pack (Pack 03)

**Defect knowledge to carry (survives even if the code does not):**

> (1) THE RESULT VOCABULARY IS FOUR-VALUED AND THE FOURTH VALUE IS THE SUBTLE ONE. Read at measurement-v2-ingest.service.ts:276-301: same eventId + same payloadHash -> `duplicate` (S10, one accepted result); same eventId + DIFFERENT hash -> `conflict` plus a dead-letter row plus ZERO business mutation (S11, exactly its required truth); and crucially a redelivered frame that was previously REJECTED returns the STORED VERDICT `rejected`, not `duplicate` — the in-source comment says why: 'telling the publisher "duplicate" would read as "we have it".' That distinction is invisible in a spec and load-bearing on the wire. (2) inTransaction() wraps the whole ingest body, so a part-applied frame is neither accepted nor rejected and the publisher retries (S26 — no ack, retryable failure). The in-source note flags the converse risk: without it, a write error inside a transaction leaves an idempotency record and the redelivery applies the same observation TWICE, which for a counting measurement is a wrong number rather than a duplicate row. (3) The dead-letter uses `$setOnInsert` deliberately — a `$set` overwrites the FIRST occurrence, which is the only one that explains what happened (declared mutation M10). (4) A `$lt`-guarded projection filter raises a duplicate-key ERROR rather than a silent no-op when a newer row exists — the interleaved-delivery and equal-sequence controls (M3) exist because read-then-write lost updates. (5) 01feffbe records one missing token producing fifty warnings every five seconds, forever — a log-volume defect that reads as noise and is a wiring failure.

### `backup/pack14-phase-c-wip @ 3b10b356 — candidate-source evidence expiry and atomic array update`

_tip `3b10b356` · ahead: 1 commit ahead of local 8722597f; 32 ahead of 71e59597 · merged: NO_

**Holds:** Three additions on top of decideOwnership: (a) candidate evidence EXPIRES after five minutes, so two candidate frames three hours apart no longer count as a matching cadence pair; (b) the evidence array is refreshed with ONE ATOMIC MONGO PIPELINE from the stored row, so concurrent rivals both retain their observation instead of last-writer-wins erasing one; (c) when all eight evidence slots are full AND the owner is already dead, the next live overflow source takes ownership immediately — saturation settles on an owner instead of becoming a permanent silent zero. Plus a substantially expanded measurement-v2-store.fake.ts (+134 lines) to model the atomic pipeline.

**Tests:** measurement-v2-ingest.service.spec.ts grows 68 -> 73 `it` blocks. ADR-009's customer outcome table gains four rows, each with a measured figure: 'Dead future-clock owner; eight one-frame identities fill the evidence set' -> banks 3,450 of 3,600, owner ai-real, tile 3,600, 'No hard zero remains at the bound'; 'Dead future-clock owner; eight rivals stay active but never prove cadence' -> same result; 'Two candidate frames arrive three hours apart' -> the second does NOT replace the owner; and a survivors-publishing-10s-apart table splitting 3,450/3,420 by survivor count. UNVERIFIED — no gate run, no mutation sweep, committed --no-verify.

**Reason:** REAL, UNIQUE, UNFINISHED WORK — 517 lines across five files, and its own commit body says 'none of it anywhere else'. Verified: merge-base with mtp/pack14-phase-c-ingest is 8722597f, so it is exactly ONE commit on top of the local tip. It was committed with --no-verify as a deliberate byte-exact snapshot: 'Not reviewed, not gate-checked, must not be merged as-is… Anyone resuming should run the gates first and expect work.' Its three findings are correct and needed; the code is a snapshot, not a candidate.

**Target lane:** VIP1 observation-ingest pack (Pack 03) — fold the three findings into the decideOwnership rewrite; do not port the bytes

**Defect knowledge to carry (survives even if the code does not):**

> (1) EVIDENCE WITH NO EXPIRY IS NOT EVIDENCE OF LIVENESS. Without the 5-minute bound, a candidate frame from three hours ago pairs with one now and the two-gap agreement test passes on a dead publisher. Any 'prove you are alive' scheme needs a staleness horizon on the proof itself, not only on the subject. (2) READ-MODIFY-WRITE ON A SHARED BOUNDED ARRAY IS LAST-WRITER-WINS. Two rivals observing concurrently each read the array, each append themselves, and the second write erases the first — so a source can never accumulate the two observations it needs and the row never releases. Fixed with an atomic update pipeline computed server-side from the stored document. This is a general trap for ANY bounded-set-on-a-document design in VIP1. (3) A BOUND THAT REFUSES EVERYTHING AT SATURATION TURNS A SAFETY MECHANISM INTO AN OUTAGE. The saturation refusal from 24ea7da5 protects a LIVE row correctly; applied to a DEAD row it means eight junk identities can permanently freeze a camera's counts. The rule must be conditioned on owner liveness, not on set fullness alone. All three bear on S12 (counter restart) and S25 (recovery after an outage repopulates rivals).

### `mtp/pack14-phase-d-rules — alert.model.ts / alert-notification-window.model.ts / alerts-outbox.store.ts / alerts.controller+service (the supporting schema slice)`

_tip `830ffcc3` · ahead: spans 1d3ad4c5, 081c50e5, 830ffcc3 and 71661f62 · merged: NO_

**Holds:** The six new alert fields, the notification-window aggregate with its unique compound index and per-reason suppression counters, and the event-type-scoped outbox claim/recover pair.

**Tests:** alert-idempotency.spec.ts (+12 lines this branch); the window model is exercised through the dispatcher's 18 controls, including 'registers the dispatcher and its durable uniquely keyed Mongo model' which asserts the index rather than assuming it.

**Reason:** Schema and store changes that make the dispatcher possible: AlertEntity gains ruleId, siteName, notifiedAt, notifySuppressedReason, notificationPolicySnapshot and taxonomySnapshot; AlertNotificationWindowEntity is new (45 lines, unique on tenantId+ruleId+severity); AlertsOutboxStore gains claimDueByEventType / recoverStaleClaimsByEventType. VIP1 replaces the alert aggregate with an incident carrying alert-type snapshots and recipient-group references, so the fields are re-named and re-homed — but every one of them exists for a reason that survives.

**Target lane:** VIP1 incident + notification packs (Packs 05–07)

**Defect knowledge to carry (survives even if the code does not):**

> (1) THE POLICY MUST BE SNAPSHOTTED ONTO THE ALERT, NOT RESOLVED AT SEND TIME. notificationPolicySnapshot and taxonomySnapshot are read by the dispatcher; because they are frozen at creation, S20 (Alert Type renamed -> historical snapshot unchanged) and S21 (recipient preference changes -> new alerts use new preference, old audit remains) are satisfied structurally rather than by a rule someone has to remember. VIP1 must keep this: a delivery that re-resolves policy at send time cannot answer either scenario. (2) notifySuppressedReason ON THE ALERT ITSELF is what makes a silent non-delivery explainable — without it, 'why did nobody get told' has no answer anywhere. The reasons are a closed union (no_recipients, severity_below_floor, severity_policy, stale_replay, cooldown), and suppressedByReason.<reason> counters on the window give the aggregate view. Both halves are needed: the row explains ONE alert, the counter explains a PATTERN. (3) recoverStaleClaimsByEventType exists because a claimed-then-crashed row is otherwise stranded forever; a dispatcher with claim but no recovery loses exactly the alerts that were in flight when a pod died. S49 (two workers claim the same analysis -> lease/idempotency creates one result) and S25. (4) claimDueByEventType is scoped to ONE eventType with a batch of 25 — the 'claims only the rule-episode-created event type' control exists because a dispatcher that claims broadly steals rows from its siblings, and that failure is invisible until two dispatchers run together.

### `mtp/razorpay-adapter-r2`

_tip `ace35c29` · ahead: 4 commits ahead of 71e59597, 293 commits BEHIND it (git rev-list --left-right --count 71e59597...mtp/razorpay-adapter-r2 = 293\t4). Branch-side diff: 14 files, +3678/-118. Merge base f9e5671f. · merged: NO — measured. `git branch --contains ac_

**Holds:** Razorpay adapter (1246 lines) + spec (1257 lines), billing.service.ts rewritten (+290/-118 region), new billing.service.spec.ts (435 lines), billing-commands.ts contract additions (+29), integration-providers.ts, subscription.model.ts (+12: chargeMinor, mandateCeilingMinor, mandateExpiresAt), mongo-billing.store.ts (+6), sandbox adapter (+45), mutation sweep grown to 126 entries with a filtered-run mode that labels its own output so a partial run cannot be mistaken for a full one. Behavioural fixes over 39e0a458: real charge carried service->adapter; commercial term separated from authorization deadline (distinct total_count vs expire_by); ordering moved onto the signed top-level created_at; existing-subscription lookup before any second create; X-Refund-Idempotency sent as a header merged before auth; subscription.completed records the captured payment BEFORE the terminal transition; subscription.authenticated accepted in Razorpay's documented shape (no invented token entity); NaN date guards at both request comparisons. PROV-001 SAFE — measured: the branch-side diff over services/integration-hub + libs/contracts contains ZERO occurrences of auto-approv/activateTenant/lifecycleState/provisionTenant; it touches subscription+entitlement state only, never tenant lifecycle. BILL-001 yearly x10 is NOT on this branch — the cadence table lives in libs/contracts/src/billing-entitlements.ts which is already on trunk (71e59597:1721 carries the owner's 'monthly computation runs, then x10' text).

**Tests:** razorpay-payment-provider.spec.ts = 54 tests, billing.service.spec.ts = 82, billing-provider.spec.ts = 10 (measured by /^\s\*(it|test)\(/ over the blobs at ace35c29). Mutation sweep = 126 entries, up from 101 at 39e0a458 (+25 measured; the round-3 reviewer reported +24 then +2). NOT re-measured here: pass totals, contracts:check, RED-before-code history and mutation outcomes — the round-3 reviewer could not measure them either, for the same read-only reason (the test runner deletes/writes .tmp/test-dist, the mutation runner edits source and runs `git checkout`). Treat 'integration-hub 236 -> 259' as a CLAIM, not a measurement.

**Reason:** The behaviour is wanted (D3: Razorpay + PhonePe) and the cryptographic core is sound and worth copying almost verbatim — raw-byte HMAC-SHA256 with length check and timingSafeEqual deciding acceptance, signed-body idempotency key that never touches X-Razorpay-Event-Id, strict `<` ordering on the signed created*at, integer minor-unit arithmetic with no division by 100 and no secret logging. But it CANNOT be cherry-picked: (a) SEVEN HIGH money defects are open at this tip, verdict changes-required, and the owner has the provider paste ON HOLD until they close; (b) it is 293 commits behind trunk and its base f9e5671f predates the trunk billing-entitlements.ts rewrite — that file alone drifted +573/-14 lines between ace35c29 and 71e59597, so the review's own file:line anchors into libs/contracts are already stale against trunk; (c) VIP1's Commerce lane changes the shape anyway — findings 1 and 2 both say the missing piece is a durable tenant-bound QUOTE owned by the catalogue/usage side, which does not exist on this branch and is new VIP1 contract surface; (d) there is no gateway webhook ingress and no PhonePe adapter (measured: services/integration-hub/src/adapters/ holds only razorpay-* and sandbox-\_).

**Target lane:** Commerce (Pack 02A/09) — the seven-defect enumeration below IS the S30 payment-webhook-replay test plan

**Defect knowledge to carry (survives even if the code does not):**

> THE SEVEN OPEN HIGHs at ace35c29, from logs/reviews-20260814-s20/codex-razorpay-adapter-r2-round3.md (verdict changes-required). Every file:line below was re-read out of the ace35c29 blobs with `git cat-file -p` and the context matches — they are accurate against the BRANCH, and stale against trunk for libs/contracts. This list is the S30 test plan; each bullet is one required interleaving. (1) NO AUTHORITATIVE COMMERCIAL CALLER — services/integration-hub/src/billing-command.controller.ts:26, billing.service.ts:348, adapters/razorpay-payment-provider.ts:474. Customer bought `starter`; a token-bearing caller sends `business` with the matching business amount and any planVersion/pinnedRateCardVersion it likes; the adapter's static-map check agrees and the customer is overcharged — the versions are persisted but never verified, and no non-test sender computes these fields from catalogue or usage. (2) STATIC RAZORPAY PLAN CANNOT CARRY A USAGE/GST PRICE OR THE CLAIMED CEILING — libs/contracts/src/billing-entitlements.ts:1306 and :1361 (branch line numbers; that file is +573 lines on trunk), adapter:482, :527, :536. Two tenants on one plan compute different per-camera GST-inclusive totals, so only one can equal the single static map amount — the other signup is refused or must submit a price that is not its own; and mandateCeilingMinor is compared LOCALLY and never sent, so a Rs590 charge with a Rs1000 claimed ceiling does not actually authorize a later Rs800 debit. (3) DOUBLE MANDATE ON A RACED RETRY — billing.service.ts:381 (insert), :447 (lookup), :470 (POST), adapter:599 (scan). Request A inserts the pending row; retry B sees the row exists while A's POST is still in flight; B's provider scan sees nothing; B POSTs; A's POST also lands — two mandates, two monthly debits forever. Malformed collection responses also degrade to `null` rather than throwing, and the fetch endpoint paginates beyond 100 so a first page can legitimately miss it. The sequential fixture passes by construction. (4) DUNNING TIE — EQUAL-SECOND CAPTURED PAYMENT CAN FINISH past_due — domain/subscription-status.ts:167, :258, :282, billing.service.ts:1040. A captured renewal and a failure carry the identical signed second; success arrives first, advances the period and records the money; the failure arrives second and, admitted by strict `<`, sets past_due — the payer who PAID enters dunning and can be suspended. The reconciliation sweep cannot repair it because the provider period end already equals the local period end. subscription-status.ts:167 says so in its own comment: 'two events at the identical instant apply in arrival order'. (5) REFUND KEY VALIDATOR ADMITS PROVIDER-INVALID AND COLLIDING KEYS — adapter:374, :943. `headerSafeIdempotencyKey` accepts any printable ASCII 1..max, but Razorpay requires >=10 chars and only letters/digits/hyphen/underscore, so key `r1` passes locally and the refund returns 400 — the customer is never refunded. Worse, the validator calls `.trim()`, so `' refund-key-1'` and `'refund-key-1'` silently collapse into ONE dedupe key and two genuinely distinct credits share it. No non-test caller durably reuses the key or body across retries. (6) A SECOND CHARGE DISCARDED AS A DUPLICATE — billing.service.ts:826, mongo-billing.store.ts:316, models/subscription-period.model.ts:47. Two mandates capture pay_A and pay_B for the same subscription and period; the first period row inserts, the second hits the unique index on {subscriptionId, periodStart} and E11000 is deliberately treated as success — the customer is debited twice, the ledger records one debit, and automatic refund detection cannot even see the second payment. There is no payment ledger unique on the provider payment reference. (7) AN OLD UNSEEN SIGNED PAYMENT IS DROPPED BEFORE THE DURABLE INBOX — adapter:841 (staleness check ahead of everything), billing.service.ts:741, mongo-billing.store.ts:347. First payment captured, earlier webhook deliveries fail, the retry lands at 24h+1s through network or clock skew; the adapter refuses it BEFORE the inbox, the signup row stays `incomplete`, and the sweep leases only product-on statuses — so the customer has paid, receives no service, and the signup can later be expired or cancelled. Razorpay retries failed webhooks over roughly 24 hours, so this is at the boundary by construction. PLUS ONE MEDIUM THAT WILL BITE A DEPLOY: subscription.model.ts:38 and mongo-billing.store.ts:55 make chargeMinor/mandateCeilingMinor/mandateExpiresAt REQUIRED with no migration and no compatible reader — an existing subscription document without mandateExpiresAt makes `document.mandateExpiresAt.toISOString()` throw on EVERY read, so webhooks and sweeps can never update that row again. PLUS ROUND-1 HIGH #6, STILL OPEN AND UNCOUNTED BY ROUND 3 (it was out of that review's scope): there is no gateway raw-body billing webhook ingress — services/api-gateway/src/main.ts at ace35c29 registers bodyParser.raw for exactly two paths, /api/alerts/provider-delivery-callbacks/v1 and /api/reports/provider-delivery-callbacks/v1, and no billing/razorpay/webhook file exists anywhere under services/api-gateway/src. The round-3 reviewer wrote the constraints that route must satisfy and they should be lifted into the VIP1 lane verbatim: preserve the original bytes, base64 them without parse/reserialize, forward the signature unchanged, derive the tenant from trusted routing and let the signed notes CONFIRM it, return a retryable failure for `conflict`, treat an applied/settled duplicate as success, and NEVER adopt X-Razorpay-Event-Id.

### `mtp/wi8-hub-side`

_tip `bf3e8741` · ahead: 21 commits ahead of 71e59597 (measured: git rev-list --count) · merged: NO — measured: git merge-base --is-ances_

**Tests:** synthetic-camera.test.mjs (217 lines, unit-level per diff --stat, NOT executed by me — read-only branch inspection), media-hostname-parity.test.mjs (113 lines, new), machine-ingress-profile.test.mjs (22-line delta) — all measured as file sizes from diff --stat only; pass/fail status not verified since running tests would require checkout/build which is prohibited here

**Reason:** Two distinct halves, different verdicts folded into one because they are one branch. HALF A (superseded): commit bc6b11c8 'the certificate carries the media names the hub hands connectors' fixes the exact same WI-8 SAN-mismatch defect (mqtt_server_additional_dns_names / mtls SAN derived from a single ingestDomain field instead of the two real connector door names) that trunk independently fixed on 2026-08-21 via 5cc67682 + 70aecbd9 (session 27, already deployed — cert version 2 live in Secret Manager per CURRENT_TASK.md). wi8-hub-side's shape (a shared tools/deploy/media-hostnames.mjs module feeding three consumers, plus its own media-hostname-parity.test.mjs) is a DIFFERENT and arguably cleaner implementation of the same fix, but merging it now would fight trunk's already-shipped version and revert unrelated files trunk has since touched (measured: its tfvars/values.yaml diffs against trunk also touch RETENTION-001 volume-size lines and DNS name lists that have moved). DROP the cert-fix code itself; the single-source-of-truth module IDEA (media-hostnames.mjs feeding generator + Helm profile + SAN list from one declaration) is worth re-deriving cleanly against current trunk if VIP1's Topology/connector work wants it, hence not a flat DROP. HALF B (genuinely new, valuable): tools/proof/ — synthetic-camera.mjs (711 lines) + synthetic-camera.test.mjs (217 lines) + sandbox/docker-compose.yml + README.md (245 lines) is a real, well-built provision/enrol/status/teardown harness against the PRODUCTION device-identity/topology APIs (real camera record, real enrolled device, real CA-signed certificate, real publish ticket) for one named tenant, with proven teardown ordering (revoke-before-delete) and documented gaps (no per-id GET routes, VerneMQ ACL re-render not checked). This did not exist on trunk (verified: tools/proof/synthetic-camera.mjs and media-hostnames.mjs are both absent from 71e59597) and is exactly the kind of harness Pack 02B (provider status readback) and Certification S37 (1,000-camera ingest) would extend from — but it targets today's device-identity/topology contracts, and VIP1's Topology lane changes those contracts (new drawing/measurement/rule surfaces per Pack 02B), so the harness's CLI shape and its provision/status/teardown proof discipline should be REIMPLEMENTed against VIP1's new contracts rather than cherry-picked verbatim.

**Target lane:** Topology (Pack 02B provider config/status) for the synthetic-camera harness shape; Certification (S37) as the load-test seed pattern. The cert/SAN fix itself: none — already closed on trunk.

**Defect knowledge to carry (survives even if the code does not):**

> Two independent lanes fixed the identical WI-8 'one field naming three doors' defect five days apart (wi8-hub-side Aug 20, trunk session 27 Aug 21) with different code shapes — worth noting for VIP1 planning that this defect class (a single config field asked to name multiple distinct public endpoints) has now recurred at least three times per the session log's own count.

### `mtp/synthetic-camera`

_tip `7d32ae52` · ahead: 8 commits ahead of 71e59597 (measured) · merged: NO — measured: git merge-base --is-ances_

**Tests:** synthetic-camera.test.mjs, 67 lines (measured via diff --stat; earlier/smaller than wi8-hub-side's 217-line version of the same file — not run)

**Reason:** Confirmed by measurement (git merge-base --is-ancestor mtp/synthetic-camera mtp/wi8-hub-side = YES) to be a strict ancestor/subset of mtp/wi8-hub-side — it IS the synthetic-camera harness (407-line synthetic-camera.mjs, 67-line test, sandbox compose, 205-line README; wi8-hub-side later grew the harness to 711/217/245 lines respectively with revoke-ordering and per-id-route fixes). No independent verdict is needed beyond wi8-hub-side's Half B above: same code, earlier/smaller snapshot. Judge and salvage via wi8-hub-side, not this branch, since wi8-hub-side is the more-fixed, more-complete version of the same thing.

**Target lane:** Topology (Pack 02B) — same as wi8-hub-side; this branch is redundant with it and adds nothing wi8-hub-side lacks.

**Defect knowledge to carry (survives even if the code does not):**

> None beyond what wi8-hub-side's entry already carries — this is its earlier snapshot before the revoke-before-delete and per-id-route-is-fake-404 fixes were added.

### `mtp/chain-proof-harness`

_tip `737af807` · ahead: 11 commits ahead of 71e59597 (measured) · merged: NO — measured: diff --stat 71e59597...mt_

**Tests:** chain-proof.test.mjs, 569 lines (measured via diff --stat; not executed — out of scope for read-only branch inspection)

**Reason:** Not in my assigned salvage group (connector-topology) by subject matter — this is an AI-event-to-notification proof harness (publish-ai-event.mjs, configure-alert-type.mjs, read-alert.mjs, read-delivery.mjs, run-chain-proof.mjs, chain-proof-lib.mjs, chain-proof.test.mjs — 2341 lines total, all new tools/proof/ files), squarely Alerts/Notify domain (NOTIFY-001, pack14-phase-d-rules), not Topology/connector. Judged per the task's instruction ('judge on S37/S38 usefulness') rather than dropped as out-of-scope. It is genuinely valuable for VIP1's Alerts lane and for Certification: the session 27 log records the rule-engine-to-WhatsApp wire as 'unit-proven and has never run against a real tenant... a live provider' — this harness is exactly the missing end-to-end proof (publish a synthetic AI event -> assert an alert row -> assert a delivery row) that closes that gap, and its poll-loop/CLI pattern generalizes to a load scenario for S38 (5,000-camera analysis: fire N synthetic events, assert N deliveries land within budget). It must be REIMPLEMENTed rather than kept as-is because VIP1 replaces the alert-type/rule-severity contracts it drives (configure-alert-type.mjs targets the OLD ai-rule-criteria/alert-taxonomy shape being superseded) and because pack14-phase-d-rules — the wire it would prove — is itself unmerged, on its own branch, not yet part of VIP1's baseline.

**Target lane:** Alerts/Notify (pack14-phase-d-rules successor) primarily; Certification (S38) secondarily for its load-proof pattern.

**Defect knowledge to carry (survives even if the code does not):**

> Its own commit history documents three defects it fixed IN ITSELF worth carrying as test ideas: (1) the harness's expected-channel-set and alert-type inputs must come from the product's own recipient rules, not a hand-copied drifted mirror (336daedc — same 'trimmed/drifted mirror reads as absence' class this repo has hit repeatedly elsewhere); (2) file:line citations in harness output must be re-derived from the files themselves, not hardcoded (5865bf7d); (3) 118a356e removed duplicate handshake/list/drawing calls paid for twice per run — an efficiency note for whoever rebuilds the harness against VIP1 contracts.

### `mtp/integration-hub-deploy`

_tip `8bb013be` · ahead: 1 commit ahead of 71e59597 (measured) · merged: NO — measured: git diff --stat 71e59597._

**Tests:** NONE new — the commit's only test-adjacent touches are updates to existing gate scripts (tools/architecture/check-database-authority-catalog.mjs, check-database-config-schema.mjs, tools/contracts/tenancy-contract-set.test.mjs, tools/deploy/render-greenfield-target-profile.test.mjs) needed to accommodate the new entries, not new test files.

**Reason:** Single commit branched from a STALE base (merge-base with trunk is befcbfef, well before the pack-14 phase B/C purge-reassignment work, the RETENTION-001 150Gi documentation, the WI-8 cert DNS-name fix, and the tenancy retry/delete/purge/accept-verification machinery all landed). Measured directly: git diff 71e59597 mtp/integration-hub-deploy -- libs/contracts/src/tenancy-commands.ts shows the branch would DELETE 706 lines of since-added purge/retry/accept-verification documentation and logic if merged as-is; its database-authority.ts diff would revert the runtime-config-to-topology purge delegation (tenantPurgeDelegatedTo field) and topology's pack-14 collection declarations; its tfvars diff would strip the two connector media DNS names (stream-ingest-staging, mqtt-ingest-staging) the WI-8 fix added and would remove the explicit mongodb_data_disk_size_gb key. So the branch CANNOT be merged wholesale — it would regress real, deployed fixes. HOWEVER the branch's actual payload — wiring services/integration-hub (which DOES exist on trunk with real subscription/subscription-period models, verified via git ls-tree) into deploy plumbing that trunk genuinely lacks — is real and needed for VIP1 Commerce (Pack 12/13, D3 Razorpay/PhonePe). Measured trunk gaps this branch would have filled: cloudbuild.images.yaml has NO integration-hub-service build step (confirmed absent); veyviz-staging tfvars has no integration-hub secret refs or service-to-secret mapping (confirmed absent); libs/data-authority/src/database-authority.ts has no 'integration-hub' ServiceDatabaseAuthority entry at all (confirmed absent — grep for 'integration-hub' returns nothing on trunk's copy). Those three additions (Cloud Build step, tfvars secret wiring, database-authority entry with subscriptions/subscription_periods/provider_event_inbox/notification_deliveries collections) should be REIMPLEMENTed cleanly against current trunk rather than cherry-picked, since the surrounding files have moved too far.

**Target lane:** Commerce (Pack 12/13 — the integration-hub-service deploy wiring is a direct dependency for D3 Razorpay/PhonePe going live on veyviz-staging).

**Defect knowledge to carry (survives even if the code does not):**

> None beyond the wiring gap itself: trunk's integration-hub SERVICE CODE exists (models, domain logic) but is entirely unbuildable and undeployable today — no Docker build step, no database authority declaration, no Terraform secret plumbing. That gap is real and should be flagged to the Commerce lane regardless of this branch's fate.

### `mtp/delivery-diagnosability`

_tip `a9965624 (1 commit ahead of 4f9a8ba5, wh` · merged: NO — `git merge-base --is-ancestor a9965_

**Tests:** notification.service.spec.ts +133 lines (AiSensy reason-extraction and bounding cases); delivery-outbox.service.spec.ts +49; delivery-proof-sanitization.spec.ts +68 (new file, api-gateway); app.service.mobile-alert-query.spec.ts +55 (an unrelated tangent — reproduces a deleted-camera alert-history-loss bug, bundled into the same commit). None run here; commit message itself states no gates/mutations were run.

**Reason:** Genuinely unmerged (not an ancestor of 71e59597; confirmed the api-gateway sanitizer and delivery-outbox files it touches do not carry this diff on trunk). Fixes three real, measured diagnosability holes named in its own commit: (1) apps-gateway's delivery-proof sanitizer was silently dropping the alerts owner's computed `state`/`providerAcceptanceState`/`dryRun` truth fields before they reached the browser — the whole point of the customer-delivery-state distinction never left the gateway; (2) the same sanitizer's email-redaction regex was destroying SMTP `providerMessageId` values because an angle-bracket message id is shaped like an email address, killing the one handle for chasing a bounced message with the relay; (3) a permanently-failed notification wrote no log line at any level. Also widens AiSensy error-reason extraction to distinguish template/campaign/opt-in rejections while bounding and redacting the raw response. Downgraded from KEEP_AS_IS to REIMPLEMENT only because its own commit message is explicit that it is unverified — implemented by codex in a sandbox that could not write git metadata, so it ran NO mutations and NO gates; the allowlist widening in particular is security-sensitive (it is closed-enum per field, not a passthrough, which is the right shape, but that claim itself needs a Claude verification pass before it should land) — a fresh implementation against VIP1's actual delivery-state contract, informed by this diff, is safer than cherry-picking an unreviewed security-adjacent change verbatim.

**Target lane:** VIP1 Alerts lane (delivery-truth surfacing / diagnosability)

**Defect knowledge to carry (survives even if the code does not):**

> The email-redaction regex in a shared sanitizer will eat any field shaped like an address, including message ids — that class of bug (a generic protective regex silently destroying a specific-format identifier) is worth a standing test in whatever sanitizer VIP1 ships. Also: a security-sensitive allowlist widening must be enum-checked per field, never done by admitting key names, and that discipline should carry forward even though this exact diff should not.

### `backup/delivery-callbacks-wip`

_tip `ed738a68 (1 commit on top of 4f9a8ba5)` · merged: NO — `git merge-base --is-ancestor ed738_

**Tests:** brevo-delivery-callback-v1.spec.ts — new file, 153 lines, table-driven over every documented Brevo event type; delivery-outbox.service.spec.ts +258 lines; notification.service.spec.ts +66 lines. None run here; commit explicitly disclaims gate/lint verification.

**Reason:** Genuinely unmerged and substantial — confirmed trunk's provider-delivery-callback-v1.ts is a generic HMAC verifier supporting only `'delivered' | 'read'` states, with no Brevo-specific adapter anywhere in the tree (`git cat-file -e 71e59597:services/alerts/src/services/brevo-delivery-callback-v1.ts` fails: path does not exist). This WIP adds an inbound Brevo delivery-callback path so the product learns whether a message it handed to the provider was actually delivered, bounced, or spam-flagged — today it only knows it was accepted for sending. Includes: a monotonic delivery-state lattice (`accepted → delivered/failed/indeterminate → read`, terminal states cannot regress, ordered by receipt not provider timestamp); a documented Brevo event→state truth table with an explicit refusal to treat email 'opened' pixels as proof of human read; bearer-token auth compared in constant time, fail-closed on any auth misconfiguration; replay/idempotency via a SHA-256 event-identity fence; tenant isolation done by having the callback carry NO trusted tenant claim and instead looking up the server-owned delivery-job row by (provider, channel, providerMessageId), refusing zero-or-multiple matches; a partial unique Mongo index preventing duplicate SMTP provider ids; and an explicit, well-reasoned refusal to build an AiSensy/WhatsApp callback at all because AiSensy's docs don't establish an authenticated webhook contract or a guaranteed per-recipient message id — guessing one would manufacture false evidence. Verdict is REIMPLEMENT rather than KEEP_AS_IS only because the branch's own commit message says it is unreviewed, ungated, and was committed with --no-verify specifically to preserve exact bytes rather than a tidied version — 'anyone resuming this should run the gates first and expect work, not treat green as inherited.' The design (truth table, state lattice, correlation-by-lookup rather than trusted-tenant-in-payload) is the valuable, reusable part and should survive into VIP1's delivery-evidence contract even if the exact diff needs a gate-passing rewrite.

**Target lane:** VIP1 Alerts lane (provider delivery evidence / notification traceability — same S22/decision-8 family)

**Defect knowledge to carry (survives even if the code does not):**

> The truth-table discipline is the reusable idea even if the code is rewritten: never promote a tracking-pixel 'opened' event to a customer-facing 'read' state; never let a campaign/request id (which can span many recipients) be promoted into per-recipient delivery evidence — only a response field that explicitly names one message may correlate a later callback (this same distinction is called out separately by mtp/delivery-diagnosability's AiSensy fix, so it is a pattern this codebase has hit twice); a provider callback must carry no trusted tenant claim and must instead be correlated by looking up the server's own record, refusing ambiguous matches, rather than trusting a tenant field on the wire.

### `backup/pack14-phase-c-wip`

_tip `3b10b356 (32 commits ahead of 71e59597, ` · merged: NO for the tip delta (3b10b356 not an an_

**Tests:** For the tip delta only: measurement-v2-ingest.service.spec.ts +289/-lines (extensive rewrite), measurement-v2-store.fake.ts +134, measurement-v2.model.ts +8, an ADR doc reworked (+66/-lines). Not run here; commit disclaims gates.

**Reason:** MISASSIGNMENT FLAG, stated plainly: this branch's subject is analytics measurement-ingest (Phase C of pack-14: camera/source disambiguation, freshness sweeps, occupancy footfall), not delivery or tenant-suspension. Its own commit message says so — 'It sits on top of mtp/pack14-phase-c-ingest' — and I verified: the parent commit 8722597f is not an ancestor of baseline, and none of services/analytics/src/services/measurement-v2-ingest.service.ts exists on trunk at all (`git cat-file -e` fails). REPO_RECONCILIATION.md already names mtp/pack14-phase-c-ingest (diverged local vs origin) as a separate salvage item outside my group; this backup branch is that lane's own backup pointer, not a delivery-suspension artifact. Only the branch's OWN tip commit (3b10b356 itself, 517 lines across 5 files) is content not already present on mtp/pack14-phase-c-ingest — it adds candidate-source evidence handling to the ingest path (which of two sources reporting on the same camera is believed, and how long a source stays a 'candidate' before its evidence goes stale; new symbols `activeCandidateSources`, `candidateSourcesAfterObservation`). That delta is real, unreviewed (--no-verify, 'must not be merged as-is') work, but it belongs to whichever VIP1 lane owns storage-layer measurement ingest, not Alerts/delivery. Recommend re-routing this branch to that salvage group rather than acting on it here.

**Target lane:** VIP1 Analytics / measurement-ingest lane — NOT delivery-suspension; flag for reassignment to whoever owns the pack14-phase-c-ingest salvage

**Defect knowledge to carry (survives even if the code does not):**

> None specific to delivery/suspension. For whoever picks up the underlying lane: the commit history includes a documented publisher-restart bug (footfall counting froze forever after a restart because sequence numbers reset — 'isFrameNewerThanState' fix) and a disk-retention finding (90 days of raw measurement history needs volume growth) that are already independently recorded in this repo's DECISIONS.md (RETENTION-001) and CURRENT_TASK.md (session 24), so that part of the history is not new information — only the final candidate-source-evidence commit is.

## TEST_IDEA_ONLY (2)

### `mtp/pack14-phase-d-rules @ 081c50e5 — the 18 dispatcher controls`

_tip `081c50e5` · ahead: 1 of the 6 D-only commits · merged: NO_

**Holds:** n/a — tests only.

**Tests:** 18 `it` blocks, titles read verbatim from 71661f62:services/alerts/src/services/alerts-rule-episode-notification-dispatcher.spec.ts — 'registers the dispatcher and its durable uniquely keyed Mongo model'; 'starts with zero configuration and stops only on explicit false'; 'sends a first high alert with snapshotted recipients and occurrence context'; 'bounds 400 high episodes across one hour to six sends' (S06); 'keeps cooldown windows independent across three rules'; 'keeps cooldown windows independent across three tenants' (S24); 'suppresses low severity and records the reason on window and alert'; 'drops an entirely stale 40-minute replay without a sender call' (S25); 'uses occurrence time for replayed cooldown windows' (S25); 'retains suppression when a second dispatcher instance uses the same store' (S49); 'retries when NotificationService rejects without reclaiming cooldown'; 'publishes suppressed rows instead of retrying them as failures'; 'does not burn cooldown when recipients are absent' (S31); 'claims only the rule-episode-created event type'; 'never drops a critical alert because it is stale'; 'never puts critical alerts behind an automatic cooldown'; 'never lets an explicit severity policy silence critical alerts'; 'records an explicit alert-type severity policy before cooldown'. Also carries a hand-written Mongo fake whose filter interpreter THROWS on any operator it does not implement ('notification store does not implement $x') rather than silently returning everything — that pattern alone prevents a class of fake-green.

**Reason:** The code these pin is REIMPLEMENT, but the eighteen questions they ask are contract-independent and each one names a way a surveillance product lies to a customer at 3am. Every VIP1 notification implementation must answer all eighteen regardless of what the classes are called. This is the single most transferable artifact in the salvage group.

**Target lane:** VIP1 notification/delivery pack (Pack 07) — port the titles first, then write the code that satisfies them

**Defect knowledge to carry (survives even if the code does not):**

> The four critical-cannot-be-silenced tests exist because ROUND ONE SHIPPED WITHOUT THEM and 830ffcc3 had to add them. A severity ladder written the obvious way puts critical inside the same suppression pipeline as everything else. Also: the tenant-isolation and rule-isolation cooldown tests are the only thing standing between one noisy rule and every other rule in the tenant going quiet — a window keyed on tenant alone is the natural mistake.

### `mtp/pack14-phase-c-ingest @ 60597748 + fb49ae63 + de95d0be + 4e7394ae + 6c20fb4b — the R9 transaction-support probe`

_tip `6c20fb4b` · ahead: part of the 28 on ab0aa24a · merged: NO_

**Holds:** The probe, its fake-mongo double, and its self-test.

**Tests:** 235-line node:test suite over the probe itself. Live result already recorded on staging: setName rs0, isWritablePrimary true, wire 21, all five collections created, 7 documents committed and read back, abortSurvivors 0. The probe deliberately leaves five empty collections behind.

**Reason:** A 528-line standalone CJS gate (tools/product-proof/check-measurement-v2-transaction-support.cjs) plus a fake-mongo harness (160 lines) and its own node:test suite (235 lines), that asks the LIVE cell whether it can actually run the multi-document transactions the ingest path depends on. VIP1's storage layer changes (ClickHouse enters, Mongo's role narrows), so the specific probe is re-scoped — but the QUESTION it asks, and its refusal to let a successful CONNECT masquerade as a successful TRANSACT, must be carried. That single distinction is what the whole tool exists for.

**Target lane:** VIP1 storage/foundation pack — port as a VIP1 readiness gate before any lane depends on transactional writes

**Defect knowledge to carry (survives even if the code does not):**

> FOUR SELF-INFLICTED FAILURES IN FIVE COMMITS, each a distinct class of gate defect and all four recur in VIP1's own gates: 60597748 — the probe must refuse to let CONNECT look like TRANSACT (a gate that proves less than it claims, this repo's dominant defect class). fb49ae63 — the operator credential MAY NOT ENUMERATE, so a gate must never ask it to list; enumeration-shaped checks fail for permission reasons that read as absence. de95d0be — the probe was asking a database THIS CELL DOES NOT HAVE; a gate hardcoding an environment's shape is a gate that goes red for the wrong reason. 6c20fb4b — the gate WEDGED ITSELF on exactly the failures it exists to detect, i.e. the error path was untested. And 4e7394ae is the sharpest: 'restore the database fix my own mutation sweep deleted' — a mutation sweep's blanket restore destroyed a real fix. That is the same incident class as the standing rule 'restore mutations by NAMED FILE, never git checkout -- .'

## ALREADY_MERGED (3)

### `mtp/pack14-phase-c-ingest — the dual-boolean analytics-flags finding (ADR-009)`

_tip `ab0aa24a` · ahead: n/a · merged: NO to trunk — merged into the branch's o_

**Holds:** The superRefine refusal at the activation door.

**Tests:** Covered inside the shared measurement-v2 contract test and the ingest spec's flag arms.

**Reason:** ALREADY_MERGED into the branch's own history, and the brief's framing of it as an open accepted defect is STALE — measured. ADR-009 at ab0aa24a:628 reads: 'A binding with currentAnalyticsEnabled: false and historyAnalyticsEnabled: true is now REFUSED AT THE ACTIVATION DOOR — this bullet used to record it as an accepted defect.' DrawingMeasurementBindingActivationRequestSchema refuses the combination in a superRefine (4 superRefine occurrences present identically at ab0aa24a, 8722597f and 71661f62), so every writer of a binding is covered rather than one route, and the customer meets a 400 with a reason. NOT merged to trunk 71e59597 — it lives only on these branches.

**Target lane:** VIP1 feature-recipe / binding pack — carry the refusal into the new binding schema

**Defect knowledge to carry (survives even if the code does not):**

> WHY THE COMBINATION IS FATAL, both halves measured rather than reasoned: (1) for line_crossing, crossings-per-minute is the DIFFERENCE between two cumulative totals and the previous total lives on the suppressed current-state row — so with current analytics off, no row is written, every frame is a first sight of its epoch, and THE NUMBER A CUSTOMER READS IS A FLAT ZERO RATHER THAN A WRONG ONE. 40 real crossings produced 0 state rows and countIn 0 on every grain while every frame answered `accepted`; a round-4 verifier reproduced it at 39 crossings, 0 banked. (2) for EVERY kind, the five-second history sampling floor is bookkept in lastHistoryAt on that same row, so with no row there is NO FLOOR AT ALL and history writes at the full publisher frame rate — measured at 40 rows for 40 frames, i.e. 86,400 rows per measured thing per day at 1 fps against the 17,280 the retention arithmetic is sized on. That is a 5x disk blow-up from a checkbox. {current:false, history:false} stays legal. THE GENERALISABLE LESSON: two independent booleans with no rule tying them, where one silently owns the bookkeeping the other depends on. VIP1 should make the dependency structural (history derives from current) rather than re-refuse a combination at a door.

### `mtp/camera-status-threshold`

_tip `0cb13c12` · ahead: 0 commits ahead of 71e59597 · merged: YES — measured with git merge-base --is-_

**Reason:** Its tip commit is an ancestor of trunk's tip — the branch's content is fully present on 71e59597 already. This matches the report in the reconciliation doc; verified rather than trusted, per instructions. No salvage action needed.

**Target lane:** n/a — already on trunk, VIP1 inherits it automatically.

**Defect knowledge to carry (survives even if the code does not):**

> The branch name (camera-status-threshold) matches a live defect named in CURRENT_TASK.md session 24 — analytics-service using a hardcoded 15,000ms CAMERA_ONLINE_THRESHOLD_MS while topology-service ships 60,000ms, so a camera can read offline on one surface and online on another at the same moment. Since this branch is merged, that specific fix is presumably in trunk; worth a spot-check by the Topology lane that the fix actually closed the drift (not verified further here — out of scope for this inspection, which only confirms ancestry).

### `mtp/delivery-provider-callbacks`

_tip `4f9a8ba5` · merged: YES — measured with git merge-base --is-_

**Tests:** NONE — no unique commits.

**Reason:** This branch has ZERO commits ahead of baseline despite its name suggesting provider-callback work. `git rev-list --count 71e59597..4f9a8ba5` = 0, and `git merge-base --is-ancestor 4f9a8ba5 71e59597` is true. Its tip is an ordinary trunk merge commit ('Merge analytics camera-online threshold into integration/mtp', the fourth of a four-lane merge train from session 24) — `git branch --contains 4f9a8ba5` lists integration/mtp itself plus a dozen other current branches including several mtp/vip1-\* lanes. This is a stale branch pointer left over from before the branch's own delivery-provider-callback work was either abandoned or never started; it holds no delivery-provider-callback content of its own to salvage.

**Target lane:** n/a — nothing to place

**Defect knowledge to carry (survives even if the code does not):**

> None specific to this branch. Note for the record: whatever provider-callback work this branch name was meant to hold appears to have been redone as backup/delivery-callbacks-wip instead (see below), which is based on this same commit and is where the actual Brevo callback work lives.

## DROP (19)

### `mtp/pack14-phase-c-ingest @ 4540efa1 + 3cdb052d + 653c1283 — the earlier ownership rounds (ON ORIGIN)`

_tip `653c1283` · ahead: part of the 28 commits on origin ab0aa24a · merged: NO_

**Holds:** The superseded isFrameNewerThanState (same-instance sequence, cross-instance clock, unseen instance, declared epoch forces state forward) and its 44-mutation sweep.

**Tests:** The 44 mutations RED cited in the brief belong to THIS layer. They were not lost — the spec grew 51 -> 68 `it` across the successor commits and the mutation index was rewritten to name the new function. Do not treat '44 RED' as a current measurement of anything on the tip.

**Reason:** SUPERSEDED BY THE THREE COMMITS ABOVE, in the same file. 4540efa1 ('a publisher restart froze occupancy and stopped footfall for good') introduced isFrameNewerThanState; 3cdb052d and 653c1283 patched it twice more ('one row, one owner — the rule only worked for two tidy publishers'). 24ea7da5 then deleted the function outright and renamed it decideOwnership. Carrying these into VIP1 would reintroduce the freshnessThresholdSeconds lease. The brief asks to salvage isFrameNewerThanState; MEASURED, that symbol no longer exists at the branch's own tip.

**Target lane:** None — do not port. Their VALUE is entirely in the defect narrative, already captured in the decideOwnership row.

**Defect knowledge to carry (survives even if the code does not):**

> THE PROCESS LESSON IS THE SALVAGE: four consecutive rounds of fixing this one function, three of them passing their own adversarial review, and the fourth reviewer still reproduced 0 of 380 crossings. Each round fixed a path the previous fixture never reached. The pattern that broke it was finally naming the QUESTION ('ownership is machine liveness') instead of patching the ANSWER. a01b573a and 973733c3 and 89ba51bd in this same range are all commits whose messages say a control the author wrote was WORTHLESS and the mutation sweep is what said so — including '89ba51bd: my own H1 branch survived its mutation, so it was code no test could hold'. Budget for a mutation sweep on this logic in VIP1; a passing suite here has repeatedly meant nothing.

### `mtp/pack14-phase-c-ingest @ cf0886b9 + 6a6ac66c + 4143684d + 78bab519 — legacy adapters flag, dead serialiser deletion, projection revision maps, duplicate partial index`

_tip `78bab519` · ahead: part of the 28 on ab0aa24a · merged: NO_

**Holds:** n/a — superseded by VIP1's no-V1-compatibility rule (Veyviz_Intelligence_Architecture §2.1) and by the new projection contracts.

**Tests:** legacy-measurement-adapters.spec.ts (132 lines) — its only value is as a worked example of driving an adapter through a flag; the adapters themselves go.

**Reason:** Housekeeping bound to pack-14's own shapes, with no behaviour VIP1 wants. cf0886b9 gives the legacy-adapters flag its first reader defaulted to today's behaviour — VIP1 §2 decision 1 explicitly removes the V1 path rather than flagging it, so a legacy-adapter flag is dead on arrival. 6a6ac66c DELETES a canonical serialiser 'its own mutation could not redden'. 4143684d and 78bab519 are a projection cast fix and a duplicate partial index on the same key. None carry forward.

**Target lane:** None

**Defect knowledge to carry (survives even if the code does not):**

> TWO REUSABLE RULES. (1) 6a6ac66c: code whose own mutation cannot be made to redden any test is code no test holds — the correct response is DELETE, not write a test for it. That is a cheap, mechanical way to find dead code in VIP1 and it was applied here rather than argued about. (2) 78bab519: a PARTIAL index duplicating a FULL index on the same key is invisible in review and costs write throughput plus a migration to remove. VIP1's ClickHouse/Mongo split doubles the surface for this; a gate that diffs declared indexes against rendered ones would catch it. Also carried from 6eae0cab (the merge base, on trunk): a NUL-byte claim in an earlier report did not hold, and there is a deploy-ORDER note — the Phase C index drop must be sequenced, which is the same Terraform-then-Helm ordering trap RETENTION-001 records.

### `mtp/pack14-phase-d-rules @ 0907c36c (ledger slice) — AlertsLedgerOutboxDispatcher, AnalyticsBusinessOutboxDispatcher, operations-ledger-domain.service, rule-lifecycle-ledger`

_tip `0907c36c` · ahead: a slice of the first D-only commit · merged: NO_

**Holds:** alerts-ledger-outbox-dispatcher.ts (103 lines), analytics-business-outbox-dispatcher.ts (173), operations-ledger-domain.service.ts (+64 in topology), libs/shared/src/domain/operations-ledger.ts (+12), and enqueueLedgerFromEpisode call sites inside the engine at the open/evidence-lost/close transitions.

**Tests:** alerts-ledger-outbox-dispatcher.spec.ts (65), analytics-business-outbox-dispatcher.spec.ts (112), rule-lifecycle-ledger.spec.ts (84). The GENERIC half — an outbox dispatcher pattern with claim/recover-stale/mark-published — is already better represented by the notification dispatcher row; nothing unique is lost.

**Reason:** DECISIONS.md LEDGER-001 (2026-08-21) DISCARDS the Operations Ledger rule engine and marks the whole feature STALE pending a revamp, in the owner's own words, and binds: 'No lane may add to, extend, or fix the Operations Ledger rule engine' and 'No capability pack may declare operationsLedger until the revamp produces a design.' These four artifacts route rule-episode lifecycle events INTO that ledger (alerts.ledger.audit.v1 and analytics.rule\_\* events) — exactly the intake LEDGER-001 leaves unsettled. Porting them into VIP1 would extend a discarded feature and would re-create the two-engines-one-event ambiguity LEDGER-001 exists to end.

**Target lane:** None. If VIP1 wants an audit trail of rule lifecycle it designs one against the incident aggregate, not against operationsLedger.

**Defect knowledge to carry (survives even if the code does not):**

> THE EVENT VOCABULARY IS THE SALVAGE AND IT IS FREE. The engine emits three distinct lifecycle facts — analytics.rule_evidence_lost.v1, analytics.rule_episode_closed.v1, and the open command — with a close REASON enum (operator_resolved, schedule_ended, evidence_lost among them). VIP1 needs exactly those three transitions on its incident aggregate regardless of where they are recorded. Also carried: enqueueLedgerFromEpisode is called INSIDE the same Mongo session as the episode state change, so the audit fact and the state change commit or roll back together — an audit row written outside the transaction is the standard way an audit trail ends up disagreeing with the thing it audits. Finally, note the constraint LEDGER-001 records: the two engines overlap in MEANING (restricted presence, dwell, occupancy, time-of-day) with NO ownership boundary, so both could form an opinion about one real event with nothing deciding which is authoritative. VIP1's single-incident junction ('every path produces an incident, and nothing may notify without one') is the structural answer.

### `mtp/razorpay-adapter`

_tip `39e0a458` · ahead: 1 commit ahead of 71e59597, 293 commits BEHIND it (git rev-list --left-right --count 71e59597...mtp/razorpay-adapter = 293\t1). Merge base is f9e5671f, not the baseline. · merged: NO — measured. `git branch --contains 39_

**Holds:** First cut of the Razorpay ReconcilablePaymentProvider (no SDK, fetch + injectable transport, 1066 lines), its 902-line spec, module wiring, and 80 lines added to the billing mutation sweep. Three design decisions worth carrying verbatim into VIP1: (1) the webhook idempotency key is derived from SIGNED content (event name + provider payment id), NOT from `X-Razorpay-Event-Id` — that header sits outside Razorpay's HMAC, so one captured genuine webhook can be re-presented under unlimited fresh header ids, each claiming its own inbox row and each charged; (2) NOT a hash of raw bytes either, because a retry that re-serialised the same event would hash differently and be charged twice; (3) staleness window is 24h not 5 minutes, because Razorpay retries failed deliveries for hours and a 5-minute bound drops genuine money to look strict.

**Tests:** services/integration-hub/src/adapters/razorpay-payment-provider.spec.ts = 41 tests; billing.service.spec.ts = 72; billing-provider.spec.ts = 10 (measured by counting /^\s\*(it|test)\(/ in the blobs at 39e0a458). Mutation sweep = 101 entries (counted by tuple file-constant lines). Commit claims integration-hub 189 -> 236 tests, 0 fail — NOT re-measured here (read-only mandate; the test runner writes .tmp/test-dist and the mutation runner runs `git checkout`).

**Reason:** Superseded WITHIN the salvage group, not by trunk. Measured: `git branch --contains 39e0a458` lists BOTH razorpay branches, so mtp/razorpay-adapter-r2 contains this exact commit as its first commit and adds three more on top (9fdca405 fix, 8a564e47 test, ace35c29 docs). Cherry-picking this tip separately would only re-introduce the six money defects r2 already closed. Nothing here exists that r2 does not. Its VALUE is entirely the round-1 defect list (below), which the Commerce lane must keep as regression cases even though six are closed on r2 — a reimplementation on VIP1 contracts can re-open every one of them.

**Target lane:** Commerce (Pack 02A/09) — as regression history only

**Defect knowledge to carry (survives even if the code does not):**

> ROUND-1 SEVEN HIGHs (logs/2026-08-14-razorpay-adapter-findings.md), six of which r2 closed — keep all seven as S30 regression cases: (R1-1) adapters/razorpay-payment-provider.ts:450 — BillingService.providerSubscriptionInput() passed amountMinor:0 while the adapter demands exact agreement with the mapped plan price; a Rs500 plan arrives as 0 paise and throws before Razorpay is contacted, so NO paid subscription could be created at all. (R1-2) :477 — createSubscription ignored input.idempotencyKey; an accepted POST whose response is lost is retried and creates a SECOND recurring mandate. (R1-3) :352 — refund idempotency placed in `notes`, but Razorpay dedupes on the `X-Refund-Idempotency` HEADER; a lost refund response retried issues a second credit. (R1-4) billing.service.ts:950 — recurring payments ordered by periodStartsAt instead of the signed envelope timestamp, so a Sept-1 failure then a Sept-2 success leaves the payer past_due. (R1-5) adapter:458 — mandate.expiresAt used as BOTH subscription lifetime and Razorpay `expire_by`, yielding total_count:1; the September subscription completes after one charge and October is never billed. (R1-6) services/api-gateway/src/main.ts:102 — NO billing webhook ingress preserves/forwards raw body; Razorpay's first successful payment reaches no usable endpoint. **STILL OPEN on r2** — measured: main.ts at ace35c29 has exactly two bodyParser.raw routes, /api/alerts/provider-delivery-callbacks/v1 and /api/reports/provider-delivery-callbacks/v1, and `git ls-tree -r ace35c29 services/api-gateway/src | grep -i billing|webhook|razorpay` returns nothing. (R1-7) adapter:223 — subscription.completed always mapped as cancellation, discarding the captured payment it carries; the final charge never enters the ledger. Also three MEDIUM test-quality findings whose IDEA must survive: the creation test bypassed BillingService with a handcrafted amountMinor:50000 and survived the exact two mutations already live in the real caller; the refund test never captured request headers; the constant-time test only asserted that the SOURCE contains `timingSafeEqual` and survived a mutation where Buffer.compare actually decided acceptance.

### `mtp/l0-availability`

_tip `c1a547ae` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: health controller readiness check improvements

**Tests:** 32 test lines added

**Reason:** Superseded by later implementations on trunk. Health readiness checks have been improved and deployed through other lanes.

**Target lane:** Certification/drop

### `mtp/l0-availability-forensics`

_tip `2908c67e` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: forensics readiness check fix

**Tests:** 44 test lines added

**Reason:** Superseded by later implementations. Forensics health readiness is already handled in current trunk.

**Target lane:** Certification/drop

### `mtp/l0-availability-gateway`

_tip `f27c98f9` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: gateway readiness check fix

**Tests:** 27 test lines added

**Reason:** Superseded by later implementations. Gateway readiness is handled through other merged lanes.

**Target lane:** Certification/drop

### `mtp/l0-contracts`

_tip `56a87889` · ahead: 2 commits · merged: NO_

**Holds:** 2 commits: tenancy-service scaffold in helm bundles

**Reason:** Superseded by contract changes in merged lanes. Tenancy-service rendering and CI builds are handled through pack14-phase-b and D15 merges.

**Target lane:** Certification/drop

### `mtp/l1-tenancy`

_tip `1d26701d` · ahead: 11 commits · merged: NO_

**Holds:** 11 commits: early tenancy engine work with lease, idempotency, fingerprint adoption

**Tests:** ~400 lines of test additions

**Reason:** Superseded by later work. Early tenancy scaffold and lease/idempotency logic was refined and integrated into later merged lanes (D15, tenancy work).

**Target lane:** Certification/drop

### `mtp/l2-identity`

_tip `eceda6eb` · ahead: 17 commits · merged: NO_

**Holds:** 17 commits: IAM service guards, scope mappers, Keycloak reconciliation

**Tests:** ~600 lines of test additions

**Reason:** Superseded by more sophisticated implementations on trunk. IAM guard coverage, scope mapping, and Keycloak reconciliation were redesigned and merged separately.

**Target lane:** Certification/drop

### `mtp/l3-operator-realm-plumbing`

_tip `a8e2e7cd` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: PLATFORM_OPERATOR_REALM plumbing

**Tests:** Test file exists on trunk with more coverage

**Reason:** Superseded by more complete implementation on trunk. PLATFORM_OPERATOR_REALM and platform realm plumbing are already deployed with additional URL-safety validation and case-sensitivity handling.

**Target lane:** Certification/drop

### `mtp/l8-signup`

_tip `43c9fcee` · ahead: 2 commits · merged: NO_

**Holds:** 2 commits: partial sign-in enumeration fixes (KILLED MID-RUN, UNVERIFIED per branch message)

**Tests:** NONE - branch marked UNVERIFIED

**Reason:** Superseded by more complete tenant resolution logic on trunk. Early enumeration fixes replaced by fuller platform operator realm handling with URL-safety checks.

**Target lane:** Certification/drop

### `mtp/l9-mobile`

_tip `cd729960` · ahead: 4 commits · merged: NO_

**Holds:** 4 commits: mobile codec capability announcement to gateway

**Tests:** Test changes included

**Reason:** Superseded or deferred. Mobile codec announcement (pack e) not in VIP1 Phase 0 scope.

**Target lane:** Certification/drop

### `mtp/l11-media-edge`

_tip `79ae9b9d` · ahead: 2 commits · merged: NO_

**Holds:** 2 commits: media certificate names and DNS emission (marked UNREVIEWED)

**Reason:** Superseded by WI-8 media work or later deployment changes. Certificate and DNS work was refined and merged through wi8-hub-side.

**Target lane:** Certification/drop

### `mtp/l14-media-telemetry`

_tip `4d6f6156` · ahead: 6 commits · merged: NO_

**Holds:** 6 commits: telemetry route observation endpoint, metrics, scrape path

**Tests:** Test additions included

**Reason:** Out of VIP1 Phase 0 scope. Media telemetry (Pack G) is not part of the initial certification packs.

**Target lane:** Certification/drop

### `mtp/salvage-zone-otherssession`

_tip `baf32438` · ahead: 3 commits · merged: NO_

**Holds:** 3 commits: preserved unverified work from second session (control-plane rule, media-input, zone fix)

**Tests:** NONE - marked as unverified preservation

**Reason:** Explicitly marked UNVERIFIED salvage work from earlier session. Control-plane rule, media-input work, and zone fix not validated.

**Target lane:** Certification/drop

### `mtp/trunk-red-gates`

_tip `5bcb8ab2` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: gate fixes for four reds trunk could not show plus one additional gate

**Reason:** Single gate fix for trunk-only issues that were already handled through other merged lanes and gate runs.

**Target lane:** Certification/drop

### `mtp/provisioned-tenant-access`

_tip `a08c7708` · ahead: 5 commits (including one merge from trunk) · merged: NO_

**Holds:** 5 commits: IAM plan-based permission rules, delete verb closure, fence facts (D15a, D15b)

**Tests:** ~100 lines of IAM fixture tests

**Reason:** IAM fence/access control work related to D15 module-set, but not merged in the main D15 lane. Plan-based permission rules were redesigned in the D15 merge.

**Target lane:** Certification/drop

### `mtp/chart-ingress-comment`

_tip `85ff66b6` · ahead: 1 commit · merged: NO_

**Holds:** Single commit: documentation correction about machineIngress.mode configuration

**Tests:** NONE - documentation only

**Reason:** Pure documentation correction about tailscale vs public-lb ingress mode. Corrects a comment in Helm values but does not change behavior.

**Target lane:** Certification/drop

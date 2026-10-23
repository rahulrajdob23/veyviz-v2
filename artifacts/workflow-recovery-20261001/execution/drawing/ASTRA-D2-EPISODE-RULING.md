# D2 episode ruling — original contract and remaining decisions

2026-10-02. Astra-medium read-only source judgment. No implementation or runtime proof. Complements ASTRA-D2-CONSUMER-RULING.md and ASTRA-D2-WIRE-CONTRACT.md.

## Binding original behavior

Source: docs/platform/multi-tenant-provisioning/pack-14-drawing-analytics-rules-and-notifications.md, section 2.5, lines 551–578.

- Only explicitly targeted rules under the later wire ruling evaluate; each is independent. Measurements continue outside a rule schedule and without a rule. Opening a schedule requires a fresh measurement.
- A false-to-true transition opens one episode. Repeated true observations update that episode, not a new alert. Separate queue/crowd rules produce separate episodes.
- False evidence must remain false for clearDurationSeconds before closure. A true observation before the clear interval completes cannot close the episode.
- A new occurrence after closure and cooldown creates a new episode. Schedule ending closes an existing episode with schedule_ended.
- Stale/unavailable evidence cannot open an incident. Telemetry loss marks the existing episode evidence_lost. After evidenceLossGraceSeconds it STILL REMAINS OPEN until a fresh clearing measurement or authorized operator resolution. Grace is NOT an automatic close timeout. Missing evidence is not false or zero.
- Severity uses the rule override or the selected Alert Type default. A rule without an Alert Type is measurement-only under libs/shared/src/domain/measurement-v2.ts.

The shared DrawingRuleEpisodePolicySchema accepts zero for all three durations. Zero clear duration removes the waiting interval after an actual fresh false observation. Zero cooldown removes the waiting interval after actual closure; it does not make repeated true observations create alerts. Zero evidence-loss grace never makes absence clear an incident.

## Persistence, replay and correction limits

Pack-14 lines 499–515: inbox uniqueness is tenantId + eventId; same canonical payload hash is duplicate; different hash under the same identity is conflict/DLQ with no projection or alert. Late sequence values may populate valid history but cannot replace newer current state. Product alert identity is tenantId + ruleId + episodeId. An event-ID conflict is not an authorized correction.

ADR-009 decision 3 (lines 131–135) and pack-14 ingest algorithm require inbox, measurements, state, episode and business outbox writes in one Analytics Mongo transaction; acknowledgment follows commit. Restart must reload persisted episode/ordering/deadline state rather than interpret a resumed true stream as a new occurrence. Recovery reuses the same episode/outbox identity. Transaction abort must expose none of the partial transition.

The six actual new collections require real tenant-scoped purge plus both registries, using logical names measurementInbox, measurementCurrentState, measurementHistory, ruleEpisodes, analyticsBusinessOutbox, measurementDeadLetters for physical snake_case collections. Do not declare the three unused rollup/config collections merely because the broad schema checklist contains them; any separately persisted configuration collection must of course be registered too.

## Missing original decisions — do not present an invented algorithm as the contract

The original section is behavior prose, not a complete temporal algorithm. The ADR explicitly leaves later runtime design undecided. Exact-source search found no further definition for:

1. Event-time versus receipt/wall-clock timing of clear duration and cooldown; source-instance ordering ties and replacement.
2. Whether cooldown starts at opening or closure; whether true first seen during cooldown is later eligible without a new false-to-true edge.
3. Whether a gap interrupts/resets a partially accumulated clear interval; how fresh false after evidence loss resumes it.
4. What observable action, beyond waiting, occurs at grace expiry; the original forbids closure but specifies no additional notification/action.
5. Whether a valid historical replay can generate historical episodes/outbound work; source only prevents duplicate effects and late current-state overwrite.
6. Whether canonical rule revision replacement or withdrawal closes an open episode and with what reason.
7. An amendment/retraction protocol for already committed measurements or Alerts. Same event ID with changed content is explicitly conflict, not correction.

Implement the source-fixed transitions and persistence now. Root must freeze the missing temporal choices before claiming full episode activation. This is a narrow decision gap, not permission to permanently refuse the requested integration.

Recommended conservative completion decisions for root review (NEW decisions, not attributed to pack-14): use occurredAt for ordered evidence transitions; wall time only for freshness/schedule timers; cooldown anchored at persisted closure; require a fresh true observation at/after expiry to open, never a timer-only reopen; reset pending clear interval across evidence loss; grace expiry adds no implicit closure or send; late/replayed frames cannot retroactively mutate current episodes; no corrections without a separately authorized protocol. Freeze revision-withdrawal behavior explicitly with Topology before implementation.

## Focused executable oracles

- false, true, true gives one persisted episode/outbox identity; duplicate delivery and restart preserve it.
- true, false, true before clear duration leaves that same episode open; fresh continuous false completing duration closes once.
- missing evidence beyond grace never closes and never creates a fresh episode; all-zero policy still obeys that rule.
- schedule end closes once with schedule_ended; schedule opening without fresh evidence does not reopen.
- Mongo failure between episode and outbox rolls back inbox/current/history/episode/outbox together; retry creates one result.
- altered duplicate writes conflict evidence only; late history cannot move current state backward or duplicate an incident.
- Add exact boundary/time/replay/revision tests after root freezes the missing decisions above. No test may merely mirror an unreviewed implementation choice.

## Recommended engineering defaults after root follow-up

These resolve missing implementation details; they are not quotations or claims about the original source.

1. Persist closedAt in event time and set cooldownUntil = closedAt + cooldownSeconds. A fresh true observation during cooldown stores the measurement but opens nothing. A subsequent fresh true at or after cooldownUntil may open, even if the condition stayed true throughout cooldown. Do not require a second false edge: that would permanently lose a continuing occurrence suppressed during cooldown. Do not reopen merely because a wall timer expires. At equality, expiry has passed.
2. Clear evidence uses ordered occurredAt. Persist clearSince and lastEvidenceAt. Any true, unavailable/unmeasurable input or freshness-breaking gap resets clearSince. A new fresh false starts a new interval; another fresh false may close when its occurredAt - clearSince >= clearDurationSeconds, provided no gap broke continuity. A first fresh false closes immediately when clearDurationSeconds is zero. A wall timer alone must not convert absence into clearing evidence.
3. Persist the accepted sourceInstanceId/sequence and event-time watermark. A lower/equal sequence or earlier occurredAt cannot advance episode/current state. A sequence increase with a backwards timestamp may enter valid history but not drive a temporal transition. Never compare sequence numbers across source instances as though they shared an epoch. A changed source requires an explicit fresh source handover policy; arrival order alone cannot allow delayed old-instance frames to take authority back.
4. Use wall time only to detect stale evidence and schedule boundaries. Persist evidence-loss onset/deadline and mark evidence_lost on restart if the last measurement is already stale. Grace expiry does not close, create an alert or imply a send. Schedule end can close with schedule_ended independently of missing evidence, as the original specifies. Persist a recovered scheduled closure at its actual schedule boundary, not at process restart time, to avoid extending cooldown accidentally.
5. Duplicate frames have no new effects. A late/stale replay may repair history but not current episodes. Blanket history-only treatment of ALL replay is safe against delayed notification floods but intentionally omits never-processed recovered incidents, so it cannot prove no-lost-incidents recovery. If selected as the first implementation, record that limitation and recovery coverage. Preferred later extension: previously unseen, still-fresh replay in valid source/event order uses the same transactional evaluation as live; historical incident reconstruction and outbound suppression need a separate reviewed policy.
6. Persist all transition times/state and one active episode per tenant/rule in the same transaction as inbox and outbox. On transaction retry, derive decisions from fresh persisted state and retain stable episode/outbox identity; process-local caches/timers cannot decide uniqueness. Restart does not restart cooldown or reuse a pre-gap clearSince.

Additional exact tests: true at cooldownUntil-1ms suppressed and at equality opens once; no follow-up evidence produces no timer-open; sustained true through cooldown opens on the next fresh true; false-gap-false cannot close using the pre-gap interval; process restart across cooldown preserves original deadline; restart across stale interval clears pending clearSince and preserves the active episode; lower sequence/backdated timestamp and old source-instance replay cannot mutate current episode; two concurrent true frames produce one active episode/outbox; explicitly test the chosen replay coverage limitation or fresh-replay recovery path.

## Root-selected temporal defaults

Root selected cooldown anchored at closedAt; sustained true opens on fresh evidence after expiry; previously unseen fresh ordered replay uses the same idempotent transaction as live while stale replay is history-only. Missing evidence never clears. Source-instance/calibration changes reset pending clear progress and cannot borrow elapsed false duration; they do not automatically close an open episode. Source handover must still prevent a delayed previous instance from reclaiming current authority.

## Binding persistence collision review

Source: shared DrawingMeasurementBindingV1Schema permits independent measurementBindingId, objectClass, currentAnalyticsEnabled, historyAnalyticsEnabled and freshnessThresholdSeconds. Pack-14 lines 499–505 instead list current uniqueness without binding identity and history uniqueness without binding identity. These are inconsistent for multiple same-kind bindings on one geometry.

REJECT the proposed general solution of coalescing identical observations into one physical row keyed only by geometry/kind, enabling it when any supplied binding allows the relevant store, and rejecting conflicting same-frame observations. It protects only one frame. Counterexample: frame 1 supplies person binding A/current-enabled occupancy 2; frame 2 supplies vehicle binding B/current-enabled occupancy 5 on the same geometry/kind. The original unique key overwrites A. Equal values in one frame do not establish equivalent object classes, future values, independent freshness or presentation policies. Unioning correlations across frames falsely refreshes a sibling which supplied no observation; replacing correlations loses its last known current value.

Minimum recommended explicit amendment (not silently attributed to the original pack): add measurementBindingId to current and history unique keys. Current key = tenantId + registryId + geometryId + measurementKind + measurementBindingId. History key = tenantId + eventId + geometryId + measurementKind + measurementBindingId. Each row retains binding revision/hash, object class, calibration, measurement time and source ordering. Apply current/history controls per supplied binding independently, never OR them across siblings. An absent binding receives no new value, correlation or freshness. New binding revisions invalidate/reconcile stale current correlation explicitly; immutable history retains the revision actually measured.

These are new local collections, so changing the proposed index definition before deployment is much smaller than engineering a shared document with per-binding slots. If retaining the original physical unique keys is mandatory, the only exact general alternative is per-binding value/timestamp/flag subrecords inside each physical row; that is more complex and must not masquerade as a scalar shared observation. A restrictive publication rule admitting only one binding per geometry/kind would also avoid collision but would withhold requested independent authoring and is not recommended.

Multiple binding rows must NOT be naively summed for site occupancy or footfall: independently bound observations may measure the same people. Site contribution remains explicit owner policy; scalar equality is not evidence of distinct or identical subjects.

Durable counter ordering/control independent of current/history display flags is approved. Scope it to the explicit binding/source/epoch; do not discard counter control when both display flags are false, and do not merge independent binding counters merely because geometry/kind match. Inbox deduplication can protect transport events but a usable counter checkpoint must remain durable beyond relevant inbox retention and load transactionally. Replay must neither double-increment nor move the counter backward.

Required checks: two same-geometry/kind bindings with different classes and values coexist; alternating single-binding frames preserve the absent sibling's timestamp/value; one current-only plus one history-only binding honors both controls without shared-row leakage; identical supplied values retain separate binding correlation; duplicate observation for the SAME binding with conflicting facts rejects; revised/withdrawn binding cannot serve stale current as active; counter flags-off restart/replay produces no duplicate increment; downstream aggregation does not sum duplicate coverage by accident.

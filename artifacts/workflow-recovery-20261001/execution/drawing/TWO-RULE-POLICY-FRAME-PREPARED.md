# MR04 native policy-frame preparation

Prepared only. Parent owns serial execution; no runtime pass or full MR04 acceptance is claimed.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/two-rule-policy-frame-real-owner.cjs
```

Requires the existing replica-set Mongo at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`, installed root dependencies, and fresh native Gateway, Analytics, Alerts, Topology and shared output. No PostgreSQL, Redis, Docker, credentials, external worker, browser, deployment or database startup. Existing nine-case `two-rule-frame-alerts-real-owner.cjs` and its original receipt are unchanged.

The runner reuses that proven wiring in this new artifact: actual strict Gateway HTTP controller/guard/service → authenticated native Analytics TCP → real Mongo frame/episode/outbox transactions → actual Analytics outbox dispatcher → authenticated native Alerts TCP → real Alert, incident, daily detection, journal and change records. Each scenario has a separate UUID database (`workflow_two_rules_<32hex>`, 51 characters), unique tenant and synthetic camera/site inputs. Independent cold Mongo queries are authoritative. No product success response, completed row or applied worker result is fabricated.

Two supported independent bindings, queue_depth10 and occupancy_count15, share one geometry and AlertType but retain distinct rule/revision/hash/episode identities. Both native rule targets and complete validated observations are sent on every frame; no worker schedule prefilter is used. The native owner projection validates and persists each scenario's input, and its actual rule/binding/geometry correlation metadata is retained. Drawing publication/compilation remains a separate gate: initial validated projection input is an explicit synthetic seam. Comparisons stay `gte`, preserving the existing fixture; this proof does not redefine threshold equality.

The schedule fixture starts Monday `2026-10-05T04:29:59Z`. Queue has the actual supported `windows` schedule, Monday10:00–10:01 in Asia/Kolkata; crowd remains always active. Queue12 and occupancy20 are supplied throughout.

| UTC frame time | Queue outcome | Crowd outcome |
|---|---|---|
| 04:29:59 | Outside window; no episode/detection | Open, detection1 |
| 04:30:00 | Open, detection1 | Observe, detection2 |
| 04:30:59 | Observe, detection2 | Observe, detection3 |
| 04:31:00 | Same queue episode closes `schedule_ended`; no closing detection | Observe, detection4; same incident active |

Cold final counts must be queue2 detections/1 closed incident and crowd4 detections/1 active incident, with one queue close intent and seven exact delivered outbox receipts. The schedule end is half-open at the native evaluator, not inferred from a worker response. Queue's exact closedAt and reason must match the end boundary.

The separate reset/cooldown fixture gives queue clearDuration10seconds/cooldown20seconds, while crowd stays continuously true. Offsets are relative to its declared event clock; occupancy20 remains true at every frame.

| Offset seconds | Queue input | Required cold queue state |
|---|---|---|
| 0 | True | Open episode1, detection1 |
| 1 | False | Clearing; clearSince1 |
| 5 | True | Same episode observes, detection2; clearSince removed |
| 6 | False | Clearing restarts at6 |
| 15 | False | Nine continuous clearing seconds; same incident active, clearSince6 |
| 16 | False | Close `condition_cleared`; cooldownUntil36; no detection |
| 35 | True | Cooldown suppresses queue reopen/detection |
| 36 | True | Boundary allows new episode2/incident2, detection3; predecessor is episode1 |

Cold final counts must be queue3 detections/2 incidents (one closed, one active) and crowd8 detections/1 active incident. There must be one queue close intent, twelve exact delivered outbox receipts, and three opening-only local notification submissions. Workflow handoff occurs for every actual source detection (eleven here, six in the schedule case), including observes; exact captured workflow aggregate IDs must equal native source Alert IDs. Source Alert IDs, rule/episode/incident membership, sourceEventIds and event-time timestamps are independently matched against the predeclared per-frame table; closure must not create a source detection or journal/change/daily increment. The crowd remains active across queue reset, close, suppression and reopen.

Every frame uses a new eventId and increasing sequence with the actual persisted projection hashes. Exact HTTP replay after each delivery must return duplicate and leave cold counts, identities, intents, states and leaf counts unchanged. A caller publisher override must fail the strict HTTP schema before the first inbox row. Before and after native delivery snapshots retain the actual pending/delivered boundary; ACKs must match tenant/rule/episode/operation/incident/source event. Exact leaf IDs are captured before assertions; opening-only notification IDs are independently matched to source Alerts, and replay must preserve both leaf ID lists.

Fixture clock changes only process-local `Date.now` during each HTTP frame and its native delivery, setting it to event time+1000ms to meet actual replay/freshness checks. It is restored in finally; the host clock is unchanged. Analytics initializes its native indexes and its interval sweep is then stopped using the actual lifecycle method; dispatcher intervals are not started. This deliberately proves frame-driven schedule/reset/cooldown, not autonomous sweep, restart, lost evidence, DST or physical sensor accuracy. Native frame freshness60seconds is retained; all relevant evidence gaps here are within that bound.

Synthetic principal middleware and bounded permission/camera grants are declared input seams; actual machine certificate, Device Identity and human IAM acceptance are not claimed. Storage is disabled. Notification and downstream workflow leaves are capped local recorded sinks, not email/WhatsApp/provider delivery or durable downstream workflow proof. No external messages, deployment or database cleanup occurs. Fixtures and unique timestamp/UUID receipts/stage files remain retained, including failures; no latest receipt is overwritten.

Preflight pins35 inspected source hashes for native core and every directly loaded product file, checks source/dist freshness, records both hashes and the harness hash, and refuses changes during execution. Source indexes/imports are not proof. Per-operation deadlines, 90-second scenario bounds and a 210-second process watchdog bound runtime. Syntax and read-only pin checks are preparation checks only. Parent serializes all launches.

The first runtime failure was an incorrect fixture workflow-count oracle (incident count instead of per-detection count), retained in the original failure receipt and two-rule-policy-frame-before-effects-oracle.cjs. Source AppService performs workflow handoff for each detection, while observes suppress notifications; the repaired fixture checks that actual contract. Original failure stage and bounded stack are retained before cleanup stages. No product behavior or other oracles changed.

Actual root execution: first baseline failed at schedule secondframe with correct3detections/2incidents but fixture workflowcount wrongly keyed to incidentopenings; retained two-rule-policy-frame-2026-10-02T13-14-47.137Z-6f8ae757-07f8-43c5-bfaf-b4fb045fe0a4.json and originalrunner. Native AppService source verified workflowperdetection/notificationopeningonly; Jev advisory selection capture-effects0.99 (MR04-EFFECTS-JEV.json) did not waive checks. Fixture now asserts exact native source IDs/opening IDs, boundedcaps, replay invariance and no closeeffects. Corrected actual2sequences/14checkpoints PASS two-rule-policy-frame-2026-10-02T13-20-56.567Z-3047ee62-1761-4705-9485-4f84e9377cd6.json; productsource unchanged. Limits above remain.

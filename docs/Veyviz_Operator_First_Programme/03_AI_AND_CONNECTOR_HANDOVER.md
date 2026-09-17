# AI and Connector handover — operator-first programme

## Status and how to use this guide

This is the forward implementation guide for the source handoffs preserved in `sources/two_handoffs_original/`. The original deployed ingest path remains until each replacement is implemented, advertised and jointly tested. The target JSON examples in `examples/` are contract-lock candidates, not proof that a URL is live. The current registered AI service identity is reused. P0 is closed; do not rebuild machine ingress as part of this guide.

The vendor must respond using the matrix at the end. Complete deployed routes, model limits, measured timing and storage credentials come from the current endpoint bundle and qualification evidence. A plan does not supply unknown performance facts.

## 1. Three different things must arrive independently

### Original finding — send immediately

At 10:02:00 camera AI detects a possible fall. It uploads the selected evidence through the current approved path and sends the current alert payload. Veyviz saves the original source event, customer alert and downstream delivery work. A message can now reach the configured recipient.

The AI must not wait for a second model to review the picture or for a person description to finish. It must not submit an updated first alert with the same ID but a changed body. The original claim is evidence and remains unchanged.

### Picture Review — send later as a separate record

At 10:02:04 the qualified second model completes its examination of ONE selected image. It references the original source's complete identity and the selected artifact/hash. The result may be confirmed, rejected or unavailable. Veyviz associates it with the SAME alert and shows it in the Picture Review section.

It does not delete the original finding, close the incident, change staff resolution or create another alert merely because it arrived. A timeout changes the review state, not the original alert's existence. The reviewer never receives unrestricted camera or database access.

### Person or vehicle description — send after sufficient tracking evidence

The tracker can send a completed or meaningfully updated track summary later. A track can be associated with one or more original source events by validated references, or exist without an alert. This supports database search. No camera/time guessing is allowed to associate it. Search coverage includes indexing progress so the UI distinguishes “no match in indexed data” from “this period is not indexed yet.”

## 2. Who starts Picture Review

The source handoff specifies receiving/storage/display but does not fully specify dispatch. The proposed programme design is: Veyviz creates a review job AFTER the base and image are durably available, only for an operator-enabled qualified reviewer. This proposal requires the supplier to confirm request shape, image access, result path, supported models and deadlines before activation.

If the current AI service already starts review, it can remain the initiator after the same association/security proof. Record exactly one active initiator per assignment. Never enable both and pay for the same review twice.

An early callback receives retryable `base_not_committed`; the provider retains it until the agreed deadline. A future approved durable pending queue may acknowledge `pending`, but must not describe pending as applied. No guessed fixed timeout is imposed by this document.

## 3. Current-to-target data changes

| Existing working behavior to preserve | Required enhancement | Who implements |
|---|---|---|
| Current AI alert/evidence upload | Full source identity, immutable original record, durable receipt, explicit source vs customer classification | AI + Alerts/Evidence owners |
| Original alert shown in UI | Separate qualified Picture Review block and staff action history | Alerts + Web |
| Calibration/topology sync | Explicit requested/applied configuration revision and failure reason | Topology + AI |
| Current numeric observations | Known metric, unit, scope, method, observation time and quality | AI + Analytics |
| Footfall deltas | Exact event ID and conservation across retries/restarts; no sampling away crossings | AI + Analytics |
| Service-client mTLS/private Redis | Same canonical business event across adapters, no identity from user-supplied tenant | AI + platform |
| Current reports | Frozen owner facts, seal association and independent claim validation | Reports + Intelligence |
| Basic connector heartbeat | Camera-specific frame liveness plus declared support for stream metrics | Linux/Windows Connector |
| Person detection | Completed/revised structured tracks with nested attributes and evidence refs | AI + Forensics |
| Static settings/role defaults | Operator grants, provider certification, per-camera checks and activation trial | Platform + Topology + AI |

## 4. Identity and immutable content

For each source event, use the agreed full identity:

`authenticated tenant + publisherId + producerGeneration + contractVersion + eventFamily + eventId`.

The tenant is derived from mTLS or a tenant-scoped private publisher identity. A payload tenant is an echo and mismatches are rejected. A generation differentiates a restarted producer from an old live producer; it is not a way to bypass deduplication. One active owner is fenced per assigned source.

Retried event identity and canonical business content remain identical. Transport attempt times/wrappers do not change the event. Same identity/digest is a duplicate. Same identity/changed business content is a conflict. A later observation with the same value at a different time is fresh evidence, not a duplicate.

Base references include the complete source identity. Provider-local track IDs are scoped by tenant, publisher, generation and camera. Neither display names nor timestamps are unique identities.

A progress cursor advances over contiguous accepted sequences only. Receiving 103 before 102 does not mean 102 was stored. Track missing ranges, replay outcomes and producer restarts. The current last hash cannot validate every arbitrary old retry; keep the approved bounded receipt evidence and immutable discrete source identity indexes. Rebatching must preserve frame IDs.

## 5. Transport selection and acknowledgements

Configuration, readiness, trial results, base alerts, picture reviews, LPR events, completed tracks and forensics job results use the advertised authenticated APIs unless an existing approved source path is explicitly retained.

Frequent scalar/state observations may use the approved PRIVATE Redis publisher with TLS/ACL. Where private connectivity is absent, use the same payload through HTTPS batch. Do not create publicly reachable Redis. Do not invent a stream name absent from the provider's allowlist.

A batch may mix cameras only within the same authenticated tenant/publisher scope. Each frame still has identity, order, source/config and time. Canonical content is the same whether delivered via Redis or HTTPS; normal operation does not publish both. Failover preserves IDs and explicit negotiated replay behavior.

`XADD` proves placement into a temporary buffer, not final application commit or evidence durability. Consumers acknowledge after the owner transaction. A separate application receipt/status is required wherever the supplier needs to know data was fully applied. An HTTP success must distinguish applied/duplicate/pending/rejected and per-frame outcomes. A partial batch cannot hide rejected frames.

Never delete a local evidence object merely because a stream write succeeded. Local deletion requires Veyviz's durable evidence receipt for the verified object and metadata association.

## 6. What to emit and keep

**Inference cadence is internal to AI.** Do not transmit one row per processed video frame.

For person presence and slowly changing states, emit changes and approved bounded heartbeats. For frequently changing numeric measurements, use the recipe's accepted acquisition and history method. An active heartbeat is evidence of current observation, not another alert. For exact discrete crossings, every unique crossing must be delivered—never sample one every five seconds. Full-day totals, each hour and exports must agree with accepted exact events.

The provider qualification declares maximum batch frames/bytes/delay, active and idle cadence, freshness, contiguous observed-through meaning, retry/spool recovery and disk-full behavior. These are measured/configured per feature. They are not universal 10-second/60-second defaults. Timers cannot fill missing image coverage.

For a quiet multi-tenant deployment, a one-second flush may send partially filled batches. Capacity calculations use actual batch occupancy and bytes, not the theoretical maximum 100. Batching reduces overhead, not the need to inspect 100 inner records. No silent drops under pressure.

## 7. Measurement payload families

| Family | Required meaning | Important optional fields / limits |
|---|---|---|
| Direct numeric reading | Metric, numeric value, unit, method, scope, time, status/quality, config/provider versions | Confidence only if produced; capacity/area explicit and separate |
| Discrete crossing | Unique identity, boundary/direction, event time, exact delta/object count, counter epoch if present | Track reference optional; duplicate retry same ID |
| State reading | State enum, observation interval/freshness, scope, method and quality | No hidden inference of continuous interval from silence |
| Person/vehicle track | Scoped track ID/revision, start/end, known attributes or explicit unknown, provider/config/quality | Best crop/recording/baseRefs, not per-frame images |
| Identity outcome | Entity scheme, recognition state and canonical ref when matched; camera/time/quality | Unreadable != unmatched != denied; access decision remains Veyviz |
| Activity/safety | Named classified action/state or confidence, feature/method/version, observation interval | One-shot classification may have no confidence; profile must handle it |
| Heatmap/distribution | Grid/scope/calibration version, window, cells and method/coverage | No pixels presented as real metres; no perperson identity required |
| Health | Producer layer, subject, observed/received times, actual metric/status/reason and support declaration | Unsupported metric not zero; Hub detects missing heartbeat |

All target families are closed schemas. Required/optional definitions are frozen by Contract Steward with positive/negative provider fixtures before publication. “Metadata” is not a substitute for a contract. `core-contracts.json` covers selected strict examples; remaining original supplier fields remain in the preserved source contracts and require the source pack qualification, not silent schema replacement.

## 8. Concrete event example files

Open the JSON files in `examples/`, each mapped to a strict schema definition in `INDEX.json`:

- `base_alert.json`: initial one-shot finding781, no confidence required.
- `picture_review.json`: later qualified result referencing event781 and selected image.
- `late_person_track.json`: completed track42 linked to original event; structured red upper clothing and black backpack.
- `queue_rule.json`: ordinary controls produce count>10, hold120seconds, clear30seconds; fixture numbers only.
- `queue_profile.json`: people bands, never seconds or confidence.
- `wrong_entry_profile_without_confidence.json`: fixedHigh classification.
- `missing_confidence_policy.json`: explicit fixed fallback.
- `camera_offline_percentage_profile.json`:0..100 percent metric distinct from0..1 confidence.
- `staff_resolution.json`: human command append-only, no AI source mutation.
- `available_zero.json` and `unavailable_fact.json`: genuine zero vs missing data.
- `site_timezone.json`: confirmed IANA site policy, not browser guess.

The new target schema version is named `target-1` to prevent accidental use as a live endpoint version. The Contract Steward replaces it with the published negotiated contract version only after its matching handler and provider acceptance tests exist.

## 9. Person search taxonomy and privacy

The colour/accessory taxonomy source is included. Canonical spelling is shared by provider, database and query parser. Preserve per-field observed/unknown/not-supported status and confidence where measured. `other` retains its raw label.

Keep accessory type and colour together: a red backpack and a black handbag must not become a black backpack match. Same for multiple carried objects. Do not silently expand the user's “red” request to include maroon; any approximate search expansion is visible and editable.

Descriptions may be free text for safe display, but structured attributes carry search meaning. Person tracks do not become watchlist identities. Optional apparent-age/presentation fields are disabled unless approved for that tenant/provider and never treated as verified sex, gender identity or identity. No sensitive inference is required for initial search.

When the user selects no camera, Veyviz searches authorized indexed records across their permitted scope. It does not ask AI to scan every video. The language parser returns a typed filter plan. Veyviz injects permission context and compiles parameterized owner queries. Larger LLM narrative is optional after facts; no additional model is required to return a row.

## 10. Picture cost and custody

Preserve the handoff's current N100 alert/evidence process. One selected image is the review default; do not run a second model on all cameras continuously. One best track crop is the initial forensics proposal if the operator enables it. Extra quality-diverse crops or clips require demonstrated value and retention/cost policy; no permanent frame archive.

Evidence record stores artifact ID, owner tenant, media type/size/hash/object generation, source association and lifecycle. Storage service owns private object access. Signed URLs are temporary access, never durable record IDs. Images uploaded to Veyviz custody are not merely provider-held opaque links; verify readback. External provider-held track artifacts require an explicit custody/deletion contract. Return unavailable after expiry, never silently substitute another image.

Legal hold and expiry policy applies to source/review/media/search/report copies, not just one list. UI access is checked even when background TTL deletion has not yet removed an expired document.

## 11. Connector responsibilities: Linux and Windows

Use the same versioned data shape, tested on both actual operating-system bundles. Connector reports its heartbeat and camera-specific reachability, connection state, last decoded frame, FPS/resolution and supported reconnect/error/clock metrics. Veyviz must learn which metrics a platform cannot supply.

AI reports last analysed frame/output, input-quality problems and configuration/model status per active feature. Hub observes arrival time and expected cadence. A healthy Connector with an unplugged camera is not a healthy camera; live video with stopped AI is not active analytics.

Required staging cases: disconnect one camera while Connector remains online; stop AI while video continues; freeze picture; lower FPS/change resolution; move the camera; reconnect broker; corrupt clock; replay old healthy state; wrong-tenant camera. Each must produce precise health and readiness changes, not an empty scene.

## 12. Configuration and readiness

Veyviz operator selects packages/features/cameras in the existing platform console. Customer/installer configures a granted feature inside the existing Drawing workspace. AI receives only inputs it needs: camera/stream access by current scoped mechanism, feature recipe/output requirements, scope geometry, taxonomy/policy versions, evidence/emission needs and configuration revision. Recipients and human contact secrets are not AI inputs.

Configuration states are requested/delivering/applying/applied/rejected/drift/stale/superseded. Provider declares whether target-map changes support hot reload; use a controlled restart if not proven. Previous applied setup remains reported separately from a new requested revision. Rule-only threshold changes stay in Hub unless the current integration explicitly requires a corresponding provider revision.

Provider certification is model+recipe+cell-specific. Per-camera readiness checks compare actual values with approved profile limits; unsupported or unmeasured checks are not pass. Trial results include valid output and evidence-readback under the exact applied revision. Hub determines activation; supplier cannot declare a purchased feature active globally.

## 13. Incident continuation and response

One active observation authority is selected per assignment. Measurement-driven incidents use rule+subject and quality-covered hold/clear state. A per-person dwell subject includes the local track; zone presence can remain true while people change. A direct AI event supports continuation only when it supplies a stable sourceEpisodeId and ordered opened/updated/closed lifecycle under an accepted contract.

Single-shot alerts must not be merged into one incident solely because their descriptions or timestamps are similar. Configured case grouping may relate them but is labelled grouping, not visual proof of identity.

Staff actions belong to Veyviz. The AI cannot acknowledge, assign, resolve, suppress or reopen a customer case. A second AI review saying rejected cannot undo a safety notification. Late descriptions change search/read projections, not source evidence or staff decisions.

## 14. Responses and retry rules

| Response meaning | Supplier action |
|---|---|
| applied | Commit confirmed for declared owner boundary; record receipt |
| duplicate | Same immutable event already handled; stop retry |
| retry_later / base_not_committed | Keep original identity/body; retry under negotiated deadline/backoff |
| pending | Durable pending only if specifically supported; poll/callback receipt; do not call final applied |
| invalid schema/unit/source reference | Repair integration; do not replay unchanged invalid body forever |
| identity-content conflict | Quarantine for investigation; do not mint IDs to bypass conflict |
|401/403/revoked | Stop affected authority and raise operator remedy; no retry storm |
|429/temporary5xx/network timeout | Bounded backoff with jitter and same event; honor Retry-After |
| expired cursor on config/watchlist changes | Fresh same-tenant snapshot then resume returned cursor |

No provider should receive another tenant's existence/content through an error. All retry/status/evidence endpoints are authenticated and request-scoped.

## 15. Facts, reports and model replies

AI numeric output is not a report. Veyviz builds metric-qualified facts with method/unit/time/scope/coverage. Daily and optional six-hour calculations produce stable fact snapshots; weekly/monthly figures are recalculated from current authoritative data. Previous approved summaries are memory only.

A model receiving a frozen facts package must return the same package seal plus explicit supported claim IDs and values. The seal alone is not correctness. Veyviz independently checks wrong numbers, unsupported claims, permissions and missing-data language; deterministic report output remains when review fails. Rule changes are advisory only and require normal authorized user action.

## 16. Source-specific acceptance tests

Run the original handoff matrix, not only the new examples. The 1,000-crossing fixture contains 50 duplicates and must produce 950 accepted unique events; per-hour/day/live/export totals must agree. The 100 numeric-answer cases must use facts from the same source scope and not fabricated fallbacks.

Additionally prove initial alert arrives without review latency; image readback matches source; early/duplicate/conflicting/wrong-tenant review; late descriptions under same baseRef; source unchanged; per-track vs zone continuity; staff action races; missing confidence; Connector/AI liveness; source replay gap recovery; retention/purge; no unintended external messages. Measured provider invocation count, bytes, latency, CPU/GPU/memory and retry behavior are recorded separately from simulation.

## 17. Supplier response required before affected activation

For each activated feature/payload/transport return:

| Field | Required answer |
|---|---|
| Capability status | SUPPORTED_NOW / CHANGE_REQUIRED / NOT_SUPPORTED / NEEDS_MEASUREMENT |
| Current deployed contract | Actual version, endpoint/stream from approved bundle, identity/purpose |
| Target accepted contract | Published version and fixture IDs; no broad “V4 compliant” claim |
| Model/recipe/config | Exact versions, supported scopes/fields and unsupported outputs |
| Event identity | Generation/sequence/idempotency, conflict/rebatch behavior |
| Review initiation | Exactly one initiator, approved image access and deadlines |
| Evidence | Upload/custody/readback/receipt/expiry/delete behavior |
| Cadence/capacity | Measured internal processing vs outbound events, batch occupancy, delay, spool/recovery |
| Health | Connector fields and AI fields, each actual supported/unsupported |
| Qualification | Profile limits and measurement artifacts, permitted warnings |
| Tests | Actual source/provider/staging/manual outcomes, date and responsible owner |
| Remaining gap | Exact feature/field unavailable and plan to supply; no pretend default |

A missing supplier response blocks only that unproven capability's activation. It does not authorize a fake passing readiness card or deletion of the requirement.

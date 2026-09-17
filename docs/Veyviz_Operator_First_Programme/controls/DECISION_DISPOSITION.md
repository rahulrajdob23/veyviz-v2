# Decision disposition — do not silently invent supplier commitments

All 28 source questions are preserved below. Owner intent is distinguished from a proposed implementation and a value that requires runtime/provider measurement. A blocker gates only the affected activation; it is not permission to fabricate a value.

## DEC-01 — Exact message identity, versions and content fingerprints
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Use full source identity plus canonical digest; transport attempt IDs never replace event identity. Pin canonical serialization and cryptographic algorithm in CONTRACT_LOCK with cross-language fixtures.

Source question: Approve the versioned base/review/measurement/health/fact/receipt envelopes, canonical immutable fields, comparison algorithm and replay response. Never replace full identity with camera name/time.

## DEC-02 — Full event identity versus abbreviated review pseudocode
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Expand baseRef to tenant-authorized publisherId, producerGeneration, contractVersion, eventFamily and sourceEventId. Do not associate by camera/time.

Source question: Retain both source passages unchanged. Obtain an explicit full base-reference/review-key design consistent with the required association behavior; record how the shorthand is expanded.

## DEC-03 — One durable acceptance across actual Veyviz data owners
**Disposition: MEASURE_AT_EXECUTION.**
Inspect actual Alerts owner connection/models. Source/alert/evidence link/outbox commit within that owner database; external upload durability is separately proven; other services consume idempotently.

Source question: Approve the actual owner/transaction boundary after repository inspection. Do not claim multiple independent writes are atomic. Block acceptance enablement until the chosen mechanism and failure proof meet both requirements.

## DEC-04 — Early-review holding, retries and deadlines
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Return retryable base_not_committed for early callbacks and require provider spool to a negotiated deadline. No unbounded pending queue and no hard-coded four-second expiry.

Source question: Select the strategy, time limit, waiting-state owner and quarantine outcome. Tests use the approved values, not an invented four-second timeout.

## DEC-05 — Who starts Picture Review and supplies its selected image
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Proposed Veyviz-owned review dispatch after base and selected evidence commit; disabled until supplier accepts job request/auth/deadline. Existing vendor initiator may be retained if certified; exactly one initiator per assignment.

Source question: Decide whether the vendor or Veyviz starts reviews, which alerts qualify, how the selected image is authorized, and who implements/proves the requester. Intake work may proceed; do not claim the end-to-end review process exists without this decision.

## DEC-06 — Approved review model, text limits and certainty scale
**Disposition: MEASURE_AT_EXECUTION.**
Provider/model/prompt qualification, text bounds and score-display permission must be explicit. Keep raw model output and match scores internal; safe qualified description may render.

Source question: Name allowed model/prompt versions, qualification evidence, text bounds and display/validation rules. Certainty is never labelled measured accuracy.

## DEC-07 — Multiple review attempts and follow-up notifications
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Retain all attempts; deterministic qualified display revision; no extra notification merely because review/enrichment arrives. Any follow-up is a separate approved delivery policy.

Source question: Choose multi-attempt customer presentation and whether any follow-up message is in scope. Do not create another alert or enable follow-up sends by assumption.

## DEC-08 — Missing, timed-out and local-advisory review meaning
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Explicit queued/running/not-requested/confirmed/rejected/timed-out/unavailable states; timeout owner is review dispatcher; local advisory cannot change original alert or workflow.

Source question: Approve state transitions/wording and who records timeout or missing when a reviewer never sends. Local advisory remains non-authoritative absent separate approved contract and qualification.

## DEC-09 — Incident grouping, staff transitions, assignment and recipient policy
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Condition state and staff workflow separate. Same rule+scope+episode identity; per-track dwell requires track. Append-only staff actions with expected version; direct single-frame event cannot prove continuity.

Source question: Approve grouping/clear/reopen/suppress behavior, expected-version conflict response, staff rights and notification policy. Decide the explicitly noted assignment gap without inventing a full workflow.

## DEC-10 — Severity metrics, comparison and custom-row migration
**Disposition: OWNER_INTENT_CONFIRMED_IMPLEMENTATION_REVIEW.**
Form-based triggers; fixed/numeric/confidence/state severity profiles; explicit units. Known legacy rows mapped, ambiguous customer rows require operator review; migrate Camera Offline before removing thresholds.

Source question: Approve known-row maps and validator contract. Unknown custom rows are quarantined for operator review, never guessed.

## DEC-11 — Retention, legal holds and deletion records
**Disposition: MEASURE_AT_EXECUTION.**
Read current approved class-specific retention and legal-hold policy. No unconditional 48h or source-field TTL borrowed from old plans. Record each policy version; enforce query expiry independent of TTL cleanup.

Source question: Choose policies for raw crossings, direct samples, rollups, source events, reviews, evidence, report snapshots and audit; approve hold authorization/release and orphan grace. No infinite retention or 48-hour receipt rule is imported from the ZIP.

## DEC-12 — Evidence integrity and local-delete receipt semantics
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Durable evidence receipt references verified object generation/hash/owner and metadata commit. Redis XADD and metadata-only HTTP success do not authorize provider local deletion.

Source question: Agree upload-validation contract and the receipt that permits local deletion. Preserve retryable pending proof and legal holds; never delete at HTTP-connect success alone.

## DEC-13 — Publisher ownership and setup-receipt sequencing
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
One active publisher/authority mode per assignment, expected config/applied revision, producer generation fencing. Configuration restart/reload must match demonstrated provider support.

Source question: Approve source authority registration/change and receipt ordering/version behavior. Preserve the old working setup when new setup is rejected.

## DEC-14 — Health cadence, freshness, complete-through and controlled restart
**Disposition: MEASURE_AT_EXECUTION.**
Provider-approved per-feature emission cadence, active/idle freshness and contiguous observed-through. Batch max/delay measured. Exact crossings never sampled; silence is unavailable, not absent.

Source question: Agree expected source set, reporting cadence, late-data rule, complete-through calculation and stale/offline limits. Target-map change remains a controlled restart until separate live-reload proof is accepted.

## DEC-15 — Metric dictionary, exterior boundaries and opening balance
**Disposition: OWNER_INTENT_CONFIRMED_IMPLEMENTATION_REVIEW.**
Keep direct area people, crossings and mall_occupancy_estimate distinct. Estimate requires operator-approved complete exterior coverage and opening baseline; no fallback to every line.

Source question: Approve metric dictionary and per-site boundary/baseline setup. Until valid, mall estimate is unknown; never choose all-footfall or arbitrary area sums.

## DEC-16 — Canonical ownership, Legal provider and actual service interfaces
**Disposition: MEASURE_AT_EXECUTION.**
Audit actual owners/config and data authority, including IAM/integration-hub and Legal. Correct mapped ownership; do not infer vendor naming equals product physical DB.

Source question: Choose canonical registry/provider decision and actual snapshot/acceptance owners. Do not migrate Legal data or update secrets merely to make a checker pass.

## DEC-17 — Unavailable numerical value in the provided type
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Introduce available/unavailable discriminated fact projection with value null only on unavailable branch and explicit reason. Version it; never silently change old number-only consumer.

Source question: Approve the additive representation and mapping while preserving distinctions. Do not silently use0, omit value, add null or coerce every state to good. Preserve the original source type as supplied.

## DEC-18 — Authoritative timezone and business-day start
**Disposition: OWNER_CONFIRMED.**
Suggest browser IANA timezone; site admin confirms. Store site IANA/business-day boundary as versioned policy. Daily rollover never zeros current measurements. Viewer timezone separate.

Source question: Approve the IANA timezone/day-start authority, opening-baseline/time-range handling and second-zone acceptance fixture. Total, peak, trend and report must share the same range.

## DEC-19 — Capacity, retention-backed replay and operating limits
**Disposition: MEASURE_AT_EXECUTION.**
Operator supplies/approves target SLO/budget based on actual cell measurement. Test rates, recovery, load and query boundaries; no invented deployment sizing.

Source question: Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

## DEC-20 — Partial-data report example versus narrative-suppression rule
**Disposition: PROPOSED_CONSERVATIVE_DEFAULT.**
Incomplete evidence produces structured partial facts/caveats. Hide unsupported narrative by default; any partial narrative display requires explicit qualified policy.

Source question: Product must decide whether any incomplete report may contain narrative and what quality policy permits it. Until resolved do not enable partial-data narrative or silently choose the permissive reading. Preserve report facts/coverage.

## DEC-21 — Report fact seal format and frozen-input contract
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Frozen facts have versioned canonical hash and IDs; model echoes bundle seal. Cryptographic seal verifies association, not truth of generated sentences.

Source question: Approve canonical safe fact package, seal/version, output schema and immutable run association. Missing/mismatched seal hides writer text.

## DEC-22 — What validates a same-seal unsupported report sentence
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Verify returned claims IDs, values/units, permissions, unsupported language. Reject same-seal wrong content; deterministic report fallback remains usable.

Source question: Record the missing validation scope and obtain an approved method or constrained output. Do not claim the later v8 ZIP’s separate number/causal validation plan is already part of these two handoffs.

## DEC-23 — Model/provider selection and numeric-answer evaluation limits
**Disposition: MEASURE_AT_EXECUTION.**
Actual model accuracy/capacity/latency/cost/camera limits are provider acceptance evidence; no plan can certify them without test.

Source question: Select approved writer/retrieval provider, tool limits and latency/cost targets. Keep report writer non-interactive even if another product assistant has a fact tool. Exact numeric matching and authorization gates are already mandatory.

## DEC-24 — Stable pagination and safe error contracts
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Stable sorted cursor pagination; bounded pages/time ranges; typed conflict/retry/rate-limit errors. Search functions compile allowlisted filters, never arbitrary SQL.

Source question: Define versions, cursor/order, safe error fields and request correlation using the actual application conventions. No arbitrary limit/page-size is asserted as source requirement.

## DEC-25 — Exact UI/role coverage and privacy wording
**Disposition: OWNER_CONFIRMED.**
Reuse drawing/admin tools, Taxonomy, contact settings and platform console. Generate screen images before UI code, map every element, implement responsive/i18n/RTL, verify authorization.

Source question: Approve actual routes/surfaces and role permissions, state wording and privacy labels for this scoped work. Keep required named screens and states; do not import other redesign scope.

## DEC-26 — Live environment authorization, supplier evidence and missing underlying references
**Disposition: EXECUTION_AUTHORITY_GATED.**
This delivery is a plan only. Codex may execute staged work when started by owner under repo approvals. No live/provider/security claim follows from package tests.

Source question: Name the selected repo/environment and explicitly allowed tests/mutations. Obtain vendor outbox/masking/delete/restart/corruption proof and any needed full appendix. Never represent local mocks or source coverage as vendor/runtime certification.

## DEC-27 — API transition, retention/rollback window and removal date
**Disposition: OWNER_INTENT_CONFIRMED_IMPLEMENTATION_REVIEW.**
No permanent stale V1 burden; bounded expand/migrate/read-compare/cutover/retire transition for rolling clients. Source-path receipts/readers must remain coherent during transition.

Source question: Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

## DEC-28 — Exact cutover timing for resets and reader migration
**Disposition: PROPOSED_FOR_CONTRACT_REVIEW.**
Stop harmful reset only after source D02 counter/day read strategy is tested. Count backfill marked pre-cutover unavailable where exact events were never saved; never invent historical corrections.

Source question: Preserve both descriptions and approve the operational controlled-test versus customer-read sequence. Specify when live-reset stop and legacy-read retirement become safe; no replacement execution schedule is imposed here.

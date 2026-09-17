# Owner decisions and source ambiguities

No decision below has been made by generating this package. They preserve missing details and internal tensions rather than silently replacing the source. Source priorities remain unchanged.

### DEC-01 — Exact message identity, versions and content fingerprints

**Source gap/tension:** The sources require stable identity and changed-body conflicts but do not supply complete field types, canonical serialization, fingerprint algorithm or maximum sizes for every event family.

**Decision required:** Approve the versioned base/review/measurement/health/fact/receipt envelopes, canonical immutable fields, comparison algorithm and replay response. Never replace full identity with camera name/time.

**Source:** EDGE §4 association and §8 pseudocode; DATA P0-3

**Status:** Not decided by this package.

### DEC-02 — Full event identity versus abbreviated review pseudocode

**Source gap/tension:** EDGE §4 requires full customer/publisher/version/family/event identity, while §8 findSourceEvent(customer, baseEventNumber) and reviewKey omit some dimensions.

**Decision required:** Retain both source passages unchanged. Obtain an explicit full base-reference/review-key design consistent with the required association behavior; record how the shorthand is expanded.

**Source:** EDGE R2, §4, §8

**Status:** Not decided by this package.

### DEC-03 — One durable acceptance across actual Veyviz data owners

**Source gap/tension:** The handoff requires one durable save for source/alert/evidence link/notification work and separately rejects copying a vendor single-database layout.

**Decision required:** Approve the actual owner/transaction boundary after repository inspection. Do not claim multiple independent writes are atomic. Block acceptance enablement until the chosen mechanism and failure proof meet both requirements.

**Source:** EDGE R1,R5,R8 and §8/§10

**Status:** Not decided by this package.

### DEC-04 — Early-review holding, retries and deadlines

**Source gap/tension:** The handoff allows bounded holding OR retry-later, but does not set duration, retry count or expiry policy.

**Decision required:** Select the strategy, time limit, waiting-state owner and quarantine outcome. Tests use the approved values, not an invented four-second timeout.

**Source:** EDGE R2, §4

**Status:** Not decided by this package.

### DEC-05 — Who starts Picture Review and supplies its selected image

**Source gap/tension:** The handoff specifies review intake/storage/display but does not define dispatch ownership, trigger selection, reviewer image access or the job-start request.

**Decision required:** Decide whether the vendor or Veyviz starts reviews, which alerts qualify, how the selected image is authorized, and who implements/proves the requester. Intake work may proceed; do not claim the end-to-end review process exists without this decision.

**Source:** EDGE R3, §5–§8; absence of a dispatch specification

**Status:** Not decided by this package.

### DEC-06 — Approved review model, text limits and certainty scale

**Source gap/tension:** Safe bounded descriptions and qualified customer output are required; approved models/prompts, length limits, content policy and numeric certainty scale are unspecified.

**Decision required:** Name allowed model/prompt versions, qualification evidence, text bounds and display/validation rules. Certainty is never labelled measured accuracy.

**Source:** EDGE R3,R10,R11

**Status:** Not decided by this package.

### DEC-07 — Multiple review attempts and follow-up notifications

**Source gap/tension:** Review numbers are required but latest-versus-all attempts, supersession and notification after a review are not specified.

**Decision required:** Choose multi-attempt customer presentation and whether any follow-up message is in scope. Do not create another alert or enable follow-up sends by assumption.

**Source:** EDGE R2–R3; no follow-up notification rule supplied

**Status:** Not decided by this package.

### DEC-08 — Missing, timed-out and local-advisory review meaning

**Source gap/tension:** The source enumerates states but leaves exact timing, missing-result representation and customer display permission partly undefined.

**Decision required:** Approve state transitions/wording and who records timeout or missing when a reviewer never sends. Local advisory remains non-authoritative absent separate approved contract and qualification.

**Source:** EDGE R3 and §10

**Status:** Not decided by this package.

### DEC-09 — Incident grouping, staff transitions, assignment and recipient policy

**Source gap/tension:** The eleven-observation example is not a universal grouping window; allowed staff transitions/roles, assignment fields and episode notification timing are not fully supplied.

**Decision required:** Approve grouping/clear/reopen/suppress behavior, expected-version conflict response, staff rights and notification policy. Decide the explicitly noted assignment gap without inventing a full workflow.

**Source:** EDGE R4,R8 and §12

**Status:** Not decided by this package.

### DEC-10 — Severity metrics, comparison and custom-row migration

**Source gap/tension:** DATA provides unit bounds and an example versioned profile, but exact per-metric policies, migration mappings for custom rows and comparison/band semantics need agreement.

**Decision required:** Approve known-row maps and validator contract. Unknown custom rows are quarantined for operator review, never guessed.

**Source:** DATA P1-7

**Status:** Not decided by this package.

### DEC-11 — Retention, legal holds and deletion records

**Source gap/tension:** Neither handoff supplies retention durations, legal-hold lifecycle or exact audit-retention rules for every data class.

**Decision required:** Choose policies for raw crossings, direct samples, rollups, source events, reviews, evidence, report snapshots and audit; approve hold authorization/release and orphan grace. No infinite retention or 48-hour receipt rule is imported from the ZIP.

**Source:** EDGE R5,R11,§9; DATA leadership decision3

**Status:** Not decided by this package.

### DEC-12 — Evidence integrity and local-delete receipt semantics

**Source gap/tension:** Evidence type/size/fingerprint and receipt-based local deletion are required, but exact size limits, integrity algorithm, receipt durability point and cleanup timing are unspecified.

**Decision required:** Agree upload-validation contract and the receipt that permits local deletion. Preserve retryable pending proof and legal holds; never delete at HTTP-connect success alone.

**Source:** EDGE R5,§5,§9

**Status:** Not decided by this package.

### DEC-13 — Publisher ownership and setup-receipt sequencing

**Source gap/tension:** One authoritative base publisher and requested/applied versions are required; transfer of ownership and out-of-order receipt rules are unspecified.

**Decision required:** Approve source authority registration/change and receipt ordering/version behavior. Preserve the old working setup when new setup is rejected.

**Source:** EDGE R2,R6,R12,§4

**Status:** Not decided by this package.

### DEC-14 — Health cadence, freshness, complete-through and controlled restart

**Source gap/tension:** The source requires these states/markers but gives no universal cadence, lateness threshold or proof of target-map live reload.

**Decision required:** Agree expected source set, reporting cadence, late-data rule, complete-through calculation and stale/offline limits. Target-map change remains a controlled restart until separate live-reload proof is accepted.

**Source:** EDGE R6–R7

**Status:** Not decided by this package.

### DEC-15 — Metric dictionary, exterior boundaries and opening balance

**Source gap/tension:** The data handoff requires Product-signed meaning, a complete non-overlapping exterior set and explicit opening baseline, without defining a customer-specific policy.

**Decision required:** Approve metric dictionary and per-site boundary/baseline setup. Until valid, mall estimate is unknown; never choose all-footfall or arbitrary area sums.

**Source:** DATA P0-1,P0-4,Delivery Phase0,Leadership1

**Status:** Not decided by this package.

### DEC-16 — Canonical ownership, Legal provider and actual service interfaces

**Source gap/tension:** DATA names Legal provider conflict and missing IAM/Integration Hub rows; the final provider decision and full runtime inventory must be measured/approved.

**Decision required:** Choose canonical registry/provider decision and actual snapshot/acceptance owners. Do not migrate Legal data or update secrets merely to make a checker pass.

**Source:** DATA P1-6,Leadership2; EDGE final instruction

**Status:** Not decided by this package.

### DEC-17 — Unavailable numerical value in the provided type

**Source gap/tension:** MeasurementV2 declares value:number but later requires unknown/unavailable results; its quality states also differ from EDGE provisional/offline vocabulary.

**Decision required:** Approve the additive representation and mapping while preserving distinctions. Do not silently use0, omit value, add null or coerce every state to good. Preserve the original source type as supplied.

**Source:** DATA target contract/P0-1; EDGE R7,R10

**Status:** Not decided by this package.

### DEC-18 — Authoritative timezone and business-day start

**Source gap/tension:** Asia/Kolkata is an example; the source requires a tenant/site authority but does not select a default boundary or resolve conflicting site settings.

**Decision required:** Approve the IANA timezone/day-start authority, opening-baseline/time-range handling and second-zone acceptance fixture. Total, peak, trend and report must share the same range.

**Source:** DATA P0-2 and Delivery Phase0

**Status:** Not decided by this package.

### DEC-19 — Capacity, retention-backed replay and operating limits

**Source gap/tension:** Cameras2000, flush 500 ms and history 30 days describe examples/current behavior, not a chosen future service target.

**Decision required:** Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

**Source:** DATA P1-8 and Leadership3–4

**Status:** Not decided by this package.

### DEC-20 — Partial-data report example versus narrative-suppression rule

**Source gap/tension:** EDGE R9 freezes a 7-of-8-camera example and describes a writer result, but its engineering requirement says missing data suppresses writer text; §8 uses quality.isUnsafeToDescribe.

**Decision required:** Product must decide whether any incomplete report may contain narrative and what quality policy permits it. Until resolved do not enable partial-data narrative or silently choose the permissive reading. Preserve report facts/coverage.

**Source:** EDGE R9 and §8 report-writing pseudocode

**Status:** Not decided by this package.

### DEC-21 — Report fact seal format and frozen-input contract

**Source gap/tension:** The handoff requires an echoed exact seal but does not specify canonicalization, provider response schema, scope of the sealed content or late responses.

**Decision required:** Approve canonical safe fact package, seal/version, output schema and immutable run association. Missing/mismatched seal hides writer text.

**Source:** EDGE R9,§6,§8

**Status:** Not decided by this package.

### DEC-22 — What validates a same-seal unsupported report sentence

**Source gap/tension:** The sources require checked facts and call saveValidatedWriterSummary but do not supply an arbitrary-prose claim-check algorithm. A correct echoed seal associates inputs; it alone does not establish truth of every sentence.

**Decision required:** Record the missing validation scope and obtain an approved method or constrained output. Do not claim the later v8 ZIP’s separate number/causal validation plan is already part of these two handoffs.

**Source:** EDGE R9,§6,§8; source gap

**Status:** Not decided by this package.

### DEC-23 — Model/provider selection and numeric-answer evaluation limits

**Source gap/tension:** The sources permit a lightweight model, a larger model trade-off and deterministic templates; no required model/provider or p95 cost/latency target is supplied.

**Decision required:** Select approved writer/retrieval provider, tool limits and latency/cost targets. Keep report writer non-interactive even if another product assistant has a fact tool. Exact numeric matching and authorization gates are already mandatory.

**Source:** DATA P2-9; EDGE report writer boundary

**Status:** Not decided by this package.

### DEC-24 — Stable pagination and safe error contracts

**Source gap/tension:** EDGE traceability references stable feeds, safe errors and request references but the underlying detailed appendix/page contract is not included.

**Decision required:** Define versions, cursor/order, safe error fields and request correlation using the actual application conventions. No arbitrary limit/page-size is asserted as source requirement.

**Source:** EDGE §11 rows5.8 and7.6

**Status:** Not decided by this package.

### DEC-25 — Exact UI/role coverage and privacy wording

**Source gap/tension:** The sources require web/mobile and named screen states but do not prescribe the v8 94-screen inventory, language rollout or a full role matrix.

**Decision required:** Approve actual routes/surfaces and role permissions, state wording and privacy labels for this scoped work. Keep required named screens and states; do not import other redesign scope.

**Source:** EDGE R10–R11 and §§7,12

**Status:** Not decided by this package.

### DEC-26 — Live environment authorization, supplier evidence and missing underlying references

**Source gap/tension:** The handoff explicitly authorizes no deployment/cloud/vendor activation. It summarizes an external contract’s sections/appendices without supplying that full external contract or edge code.

**Decision required:** Name the selected repo/environment and explicitly allowed tests/mutations. Obtain vendor outbox/masking/delete/restart/corruption proof and any needed full appendix. Never represent local mocks or source coverage as vendor/runtime certification.

**Source:** EDGE Status,§11,§12; DATA Scope/Release gates

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.

### DEC-28 — Exact cutover timing for resets and reader migration

**Source gap/tension:** DATA correction says remove the live reset; its Delivery Phase3 schedules final retirement. EDGE lists read migration before one-camera canary, whereas DATA Phase2 describes canaries before switching reads.

**Decision required:** Preserve both descriptions and approve the operational controlled-test versus customer-read sequence. Specify when live-reset stop and legacy-read retirement become safe; no replacement execution schedule is imposed here.

**Source:** EDGE R12/§9; DATA P0-2 and Delivery Phases1–3

**Status:** Not decided by this package.

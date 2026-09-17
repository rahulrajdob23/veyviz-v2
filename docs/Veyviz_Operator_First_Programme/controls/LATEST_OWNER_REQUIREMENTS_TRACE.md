# Latest owner request — implementation trace
Every item below is a requirement of this programme, not a statement that the feature is deployed.

## U01 — P0 fixed; do not restart ingest repair
Implementation: `00_START_HERE.md`.
Packs: SET-01;REL-01.
UI/test: Ordinary regression smoke only.
Acceptance: P0 remains closed unless an actual new regression occurs.

## U02 — Attached ZIP first; no dropped source instructions
Implementation: `controls/SOURCE_JOB_TEST_TRACE.csv`.
Packs: FIX-E01..FIX-E12;FIX-D01..FIX-D09.
UI/test: R1A-R1D source jobs/cases.
Acceptance: Original 21 packs,169 jobs,149 cases preserved and individually dispositioned.

## U03 — Reuse Drawing under admin/tools
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §1,5,6`.
Packs: CFG-02.
UI/test: S16,S17,S18,S23-S28.
Acceptance: Existing page/canvas reused; no duplicate geometry authority.

## U04 — Actual form controls not natural-language authoring
Implementation: `ui/maps/rule-editor.json`.
Packs: CFG-02;RUL-01.
UI/test: Queue controls: count gt10,hold120seconds,clear30seconds.
Acceptance: Roundtrip saved numeric typed condition and form; readable sentence output only.

## U05 — How saved rules are applied
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §6`.
Packs: CFG-02;CFG-03;RUL-01.
UI/test: Requested/AI applied/Rule active/Delivery configured.
Acceptance: Concurrent saves conflict; provider and evaluator acknowledge required revision.

## U06 — Practical feature suitability qualification
Implementation: `packs/CFG-03.md`.
Packs: CFG-03.
UI/test: S15,S20-S22.
Acceptance: Record each actual check and certified limit; UNKNOWN cannot become ready.

## U07 — Defined Camera Role categories and supplies
Implementation: `contracts/CAMERA_ROLE_REGISTRY.json`.
Packs: CFG-01;ADM-01.
UI/test: S13,S80.
Acceptance: 14 role profiles with feature refs/scope recommendations/checks; custom roles supported.

## U08 — Linux/Windows Connector health and MQTT
Implementation: `packs/HLT-01.md`.
Packs: HLT-01.
UI/test: S12,S45;R5.
Acceptance: Separate agent heartbeat,frame health,AI input/output health and receipt liveness; real OS proofs.

## U09 — Continuous incident recognition not timestamp guessing
Implementation: `packs/RUL-01.md`.
Packs: RUL-01;FIX-E04.
UI/test: S37,S38.
Acceptance: Covered measurements or explicit provider episode; one-shot source stays one-shot.

## U10 — Nothing versus unavailable
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §12,16`.
Packs: HLT-01;RUL-01;DSH-01.
UI/test: Dashboard health;rule absent-state negatives.
Acceptance: Missing AI despite live Connector marks unknown; no false empty/cleared.

## U11 — Typed severity with percentages/confidence and direct classes
Implementation: `contracts/core-contracts.json`.
Packs: FIX-D07;ALT-01.
UI/test: S29-S31.
Acceptance: Fixed/number/confidence/state methods; missing confidence fallback not fabricated.

## U12 — Existing Operational and Suspicious Taxonomy
Implementation: `packs/ALT-01.md`.
Packs: ALT-01.
UI/test: S29,S30.
Acceptance: Reuse current type keys/categories/custom types; current seeds and legacy migration.

## U13 — Existing registered WhatsApp/email settings reused
Implementation: `packs/ALT-02.md`.
Packs: ALT-02.
UI/test: S32-S36.
Acceptance: Contacts not duplicated; same eligible recipient decision; honest delivery status.

## U14 — Acknowledgement/assignment/resolution records
Implementation: `contracts/core-contracts.json`.
Packs: FIX-E04;ALT-03.
UI/test: S38,S40.
Acceptance: Append-only action/transition with actor,version,reason; condition and workflow independent.

## U15 — Efficient useful history; do not lose crossings
Implementation: `packs/DAT-01.md`.
Packs: FIX-D03;FIX-D08;DAT-01.
UI/test: R1A;R3;reference simulations.
Acceptance: 950 unique source fixture records; gap-aware states; no unsupported percentile reconstruction.

## U16 — Exact DB/query routing from user input to result
Implementation: `reference_code/structured_person_search.sql`.
Packs: SRH-01;SRH-02.
UI/test: S46-S51.
Acceptance: Existing Forensics PostgreSQL; owner APIs for other data; parameterized bounded query.

## U17 — Base alert now, later descriptions and Picture Review
Implementation: `03_AI_AND_CONNECTOR_HANDOVER.md`.
Packs: FIX-E01;FIX-E02;FIX-E03;SRH-01.
UI/test: S38,S40,S50.
Acceptance: FullbaseRef exact linkage; no base overwrite/realert/automatic staffresolution.

## U18 — Representative evidence cost/custody
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §10,16,17`.
Packs: FIX-E05;SRH-01.
UI/test: S43,S44.
Acceptance: Verified Veyviz evidence custody; bounded bestcrop; no per-frame image uploads.

## U19 — All search types; tools to correct owner without SQL model
Implementation: `packs/SRH-02.md`.
Packs: SRH-02.
UI/test: S46-S51,S55-S59.
Acceptance: Tracks/events/recordings/metrics/story allowlisted tools; permissions injected by backend.

## U20 — Complete story retrieval with no fabricated missing stages
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §18`.
Packs: FIX-E02;SRH-02;INT-02.
UI/test: S38,S50,S64.
Acceptance: Immutable event,review,evidence,actions,delivery; absent stages explicitly not available.

## U21 — Access controls at every stage
Implementation: `controls/RBAC_MATRIX.csv`.
Packs: SET-01;all packs.
UI/test: Every API/control/eventstream/media/export.
Acceptance: Tenant entitlement+userpermission+objectscope; worker identities; revocation and cached data.

## U22 — Viable Business Meaning/EDA frontend to backend
Implementation: `packs/INT-01.md`.
Packs: FIX-D05;FIX-D09;INT-01;INT-02.
UI/test: S55-S67.
Acceptance: Owner facts and coverage; bounded asynchronous runs; advisory only; stored action lifecycle.

## U23 — Capability-adaptive home dashboard in product terms
Implementation: `ui/maps/dashboard.json`.
Packs: DSH-01;DSH-02.
UI/test: S04.
Acceptance: Existing shell; permitted modules from operator grants; no mall slots for home; clickthrough map.

## U24 — Image generation first then element map then image-to-code
Implementation: `ui/IMAGE_GENERATION_AND_CODE_GATE.md`.
Packs: All UI packs.
UI/test: 94screen briefs;per-release approval.
Acceptance: Actual images+hash+map+approval+verified skill required before UI coding; none claimed generated here.

## U25 — Timezone detected/suggested then site authority confirmed
Implementation: `01_MASTER_PRODUCT_AND_IMPLEMENTATION.md §22`.
Packs: ADM-01;DSH-02;CFG-02.
UI/test: S03,S16;DST tests.
Acceptance: IANA site timezone versioned; browser cannot silently alter remote site; explicit search preview.

## U26 — Operator console first; customer payment last
Implementation: `packs/ADM-01.md`.
Packs: ADM-01;PAY-01 held.
UI/test: S70,S78,S85-S88.
Acceptance: Use existing tenantfeatures/inventory; usercheckout remainsheld; lifecycle safeguards retained.

## U27 — All packages end-to-end including optional ones
Implementation: `controls/FEATURE_LIFECYCLE_MATRIX.csv`.
Packs: FEAT-01;ADV-01;ADV-02.
UI/test: 65 feature records;94screenmap.
Acceptance: Operator grant through readiness/setup/results/evidence/retire mapped per feature.

## U28 — Exact new priority release order
Implementation: `controls/RELEASES.json`.
Packs: SET-01;REL-01.
UI/test: R1A-R1D ->R2->R3->R4-R7;R8held.
Acceptance: No later customer release before prior gates; independent preparations allowed.

## U29 — Parallel worktrees avoid real code/resource conflicts
Implementation: `controls/RESOURCE_OWNERSHIP.json`.
Packs: SET-01;all lanes.
UI/test: ownership check + merge-result proof.
Acceptance: Exclusive service/path/schema/i18n/migration/deploy leases; no shared writable workingdirectory.

## U30 — Steady staging rollout with mock and manual tests
Implementation: `verification/MANUAL_STAGING_CHECKLIST.md`.
Packs: REL-01;QA-01.
UI/test: Every release.
Acceptance: Actual human manual signoff separate from Playwright; state SOURCE/MOCK/LIVE/MANUAL explicit.

## U31 — Do not repeat speculative known facts
Implementation: `source_evidence/VERIFIED_BASELINE.json`.
Packs: SET-01.
UI/test: Current sourceSHA/route mapping.
Acceptance: Pinned observed source; target proposed IDs; run-time UNKNOWN until measured.

## U32 — Crossing-derived estimate vs direct occupancy consistency
Implementation: `packs/FIX-D01.md`.
Packs: FIX-D01;FIX-D02;DSH-01.
UI/test: Analytics/Reports/Dashboard.
Acceptance: Different metric names and baseline/boundary prerequisites; no sum of overlapping camera counts.

## U33 — No new database/model cost for speculative expansion
Implementation: `packs/BEN-01.md`.
Packs: BEN-01 held;ADV-02 optional.
UI/test: Optionalgate.
Acceptance: Initial Mongo+PostgreSQL; no 3-year parallel DB; provider embeddings optional.

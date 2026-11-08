# Recordings R3 — finite fast-track recovery plan

Independent Astra medium refinement, 2026-11-09. Applies to authorized source implementation, Cloud qualification and file handoff only. Read with review.md. No source/runtime effects performed by this reviewer. Actual controller inspected: full-source-preparation/source-check.sh, selectors.json and gates.cjs; original qualified failure snapshot 0cdc79ad, Cloud 9edb4786. Successor is not frozen. Existing paid Cloud framework, private custody, DB fixtures, image pins and release authority stay intact.

## Decision: one pipeline, compilation first, then the complete current selected source suite

Do not create a separate scout. The actual runner already has every needed compiler command, but runs ten service/client typechecks after its test groups. Move those existing commands before the group loop, along with the existing Tenancy test compilation, and gate the loop on all required compile statuses. Preserve existing prerequisite builds, the global deadline, status names, per-command caps, unconditional final gate, both DB stops, sealing, retention and cleanup. This is a bounded ordering correction, not a new runner or bypass.

Do not add delta-selection/reuse machinery now. The current gate requires each selected file to execute and has no consumed-input receipt-reuse path. The current app repairs span IAM, Gateway, shared authority/config, Recording, Alerts, Forensics, Tenancy, Web and mobile; almost every app group is affected or was blocked. Proving a reusable transitive input closure for a tiny passing group costs more than rerunning it. Therefore the next candidate should run all existing 14 selected source groups, plus the newly required mobile client/caller files. This remains a focused source campaign, not a full-product/runtime campaign.

Reuse connector 34903957's 110-pass source receipt on af667aef if connector inputs remain unchanged. Retain historical app passes accurately; they are not promoted to a successor-wide pass. Future failure repair may reuse matching app receipts only through an already supported, independently checked consumed-input mechanism; otherwise prefer one honest selected-suite rerun over hastily weakening gates.

## Stage 1 — close a finite repair batch

Root maintains one table with failure, classification, owner, commit and exact next assertion. No additional investigative lanes. Existing ownership remains:

- Storage: factory guard and directly used SDK dependency declarations; Root alone joins the lock importer from qualified resolutions.
- Cleanup: jose verifier and recovery-safe TTL assertions.
- Historical: upload domain typing and Tenancy test types.
- Integration: real PG AI inbox fixture, Forensics return type, authority collection declaration and duplicate SMTP removal.
- Defaults: Alerts owner-pointer/redrive/inline-media fixtures and one bounded multistage timeout.
- Catalog: IAM/declarative contract expectations while preserving explicit-only destructive grants.
- Browser: Web/native timing/context fixtures and the real typed recording DELETE idempotency request path.
- Root: Gateway compile cascade and individual residual failures, migration fixture, lock, assembly, request and receipts.

Root's updated Gateway classification identifies an actual machine-export rejection gap and a possible Recording query ACL bug. These are product issues until source and negatives establish otherwise. Do not fix them by loosening expected permissions. Resolve the two query cases and machine-export case before candidate freeze; trace UUID/current-certificate fixtures must model valid proof and retain invalid-proof negatives.

Each lane must return a final commit, callers/tests/config reached, and no remaining edits inside its lease. Shared locks/config/request files have one writer. Do not infer readiness from a worker saying its local file is done.

## Stage 2 — freeze and controller preparation, no application execution

Root freezes one clean candidate SHA/tree after all required commits, including the last Browser/Gateway fixes. Freeze the candidate's relevant contracts, UI originals/design disposition, package/lock versions and test selections. Candidate construction consumes that SHA, not a moving working tree. Any later application change creates a successor; it cannot borrow the running candidate's identity.

Before constructing the request:

1. Add the Browser lane's direct mobileApiClient/veyvizPorts DELETE tests to mobile-tap. The inspected selector currently contains only accessResolution, historical runtime, WebRTC adapter, export download and playback runtime files. Compilation alone cannot prove the new header is sent. Retain existing selected files.
2. Confirm no required file is missing and exact test paths are distinct. Preserve gates.cjs's zero-pending/skip/todo, per-file named assertions and exact suite checks. Its minTests=1 floors are not a substitute for selecting new behavior tests.
3. Inspect final caller options and actual client emission: canonical DELETE gets the validated idempotency key; authorization is unchanged; automatic mutation retry remains off; unrelated paths receive no key. Preserve the existing private headers on media results, user-only export admission, current camera authority and explicit destructive grants.
4. Verify qualified lock importer entries match final package declarations without local dependency resolution. Reuse rendered unique-key evidence only if exact template inputs match. Confirm authority declaration reaches generated catalog validation.
5. Apply only the compiler ordering change described below; keep custody inventories unchanged unless adding a genuinely new output. Controller-parse/hash the final consumed helper files and validate request sizes, arguments, frozen SHA/tree and deadline hierarchy. Do not rely on validation of an earlier constructed request.

Use the existing entry points in full-source-preparation: prepare.py --revision <SHA>, construct-main.py --revision <SHA>, then validate-main.py <actual-request> --revision <SHA>. Root must inspect what each command consumes and retain the resulting immutable request hash. Submit once through the existing submission journal; provider lookup precedes any retry.

## Stage 3 — exact next Cloud order

Keep existing startup and source/setup/tooling/derived-catalog sequence, contracts-build followed by shared-build/rpc-build/data-authority-build. Keep both real DB preflights and existing fixture guards. No local compiler/test execution.

Within the prerequisite-success branch, execute the existing compile commands in this order:

1. recordings-tsc
2. gateway-tsc
3. mobile-tsc
4. forensics-tsc
5. tenancy-compile (existing full test compilation)
6. tenancy-tsc
7. iam-tsc
8. alerts-tsc
9. signaling-tsc
10. web-tsc
11. mobile-experience-tsc

Continue independent compiler diagnostics even when one fails, bounded by the existing global budget. Do not run application test groups unless all required compilers pass. A failed compile must leave those groups non-success/NOT_RUN; do not overwrite their statuses with zero. Always proceed through the existing final gate and external DB-stop/custody paths. This prevents another long compile-cascade run without hiding independent compiler errors.

After compile success, run the existing groups serially in this order, with original group-specific fixture/tool guards:

1. contracts-tap — shared shape admission
2. iam — default/grant/rebootstrap assertions
3. gateway — actual auth/media/query/export assertions
4. recordings — owner behavior and actual selected-media processing
5. recordings-mongo — transactional deletion/write fences/native uncertainty
6. tenancy-tap — purge ownership and partial-failure behavior
7. tools-tap — migrations, registration, authority and rendered config
8. forensics — native custody plus newly non-skipped real PG AI inbox
9. signaling-tap — source/transport identity and historical controls
10. web — passive selection, explicit Play, seek/context/file actions
11. mobile-tap — runtime plus added actual request client/caller checks
12. mobile-render — context changes, retry, exit and old-frame handling
13. mobile-experience — existing export projection compatibility
14. alerts — changed owner-media/redrive cases and longer real Mongo scenarios

Do not fail-fast after the first assertion failure: collect the remaining independent groups within the existing deadline. This one run should distinguish remaining behavioral defects, not create one paid job per failing assertion. Do not parallelize DB/test groups now; existing serial isolation and global reserve are known. A timeout remains a failed check, never a permission to grow the budget silently.

## Stage 4 — interpret and close, with explicit stop rules

Root authenticates actual results and custody before editing current claims. Classify every nonzero as setup/compiler, assertion, fixture identity, timeout, skip/missing execution or custody failure. Compiler-blocked assertions are NOT_RUN. Gates.cjs already verifies per-file execution and no skips; preserve that oracle.

If a compiler fails, repair that boundary and its callers, not its downstream expected values. If a behavior assertion fails, use its exact expected actor/scope/state and observed result to classify source versus fixture. Another identical failure without new evidence, or two distinct failed approaches, stops the affected action under RUN's bounded alternative-review rule; do not spin unchanged jobs or build a tooling project. Keep unrelated completed work and evidence.

If the compile barrier unexpectedly consumes nearly the entire source budget, stop test expansion and retain truthful deadline failures. Inspect actual phase durations before any revised bounded request. Do not invent progress from the opaque current step. Public updates should name the current visible phase and last completed verified boundary; no private payload logging or new progress dashboard is needed.

## Stage 5 — required handoff versus preserved release proof

**Must be complete before calling this a qualified source handoff:** all authorized source paths and direct caller/config closure; frozen source/request identities; affected compile success; actual execution and pass of selected required tests with zero skips; matching custody/cleanup; original archive preservation; updated STATUS/SCOPE-MATRIX/HANDOFF; exact migration/activation/compatibility instructions; explicit capability and remaining-proof dispositions. A remaining source bug is not reclassified as field proof to finish faster.

**Preserved for the existing authorized release/field owners:** compatible old-reader migration and rollback execution; removal of the actual old export TTL and verification of recovery references; digest-pinned staging installation and convergence; actual actor grant/revoke/rebootstrap/tenant-camera denials; native-provider hold/version/unknown-write recovery; recorder/direct/forced-TURN/decoded-frame UTC and sustained cleanup; supported phone behavior; real browser visual/accessibility/house-TSX comparison. Original TSX/layout behavior stays the design baseline—no UI redesign to simplify testing. Explicit Play and passive selection remain requirements; a signaling ACK is not a new decoded frame.

Actual PostgreSQL process restart/crash durability remains NOT_RUN. The new test establishes client-pool reconnect persistence only. Do not create a new persisted fixture protocol solely for this batch. It is permissible to state the selected Cloud suites passed with this limitation; it is not permissible to claim equivalence to the previous engine-close/reopen oracle, all recovery proof, or full acceptance. If the original contractual source gate explicitly requires process restart before handoff, that row remains blocked; no supplied evidence establishes such a pre-handoff requirement. Preserve the recovery obligation for the existing release plan, without waiving it.

## Self-challenge and resulting safeguards

| Dynamic counterexample | Failure effect | Minimum guard / revised plan |
|---|---|---|
| Browser finishes a fix while Cloud checks the earlier SHA | A passing result is attached to untested code | Freeze after final lane acknowledgements; late code creates a successor. Do not amend qualified identity. |
| Compile errors block dozens of suites; later one real ACL assertion also fails | Root calls everything a fixture issue or counts unexecuted tests | Compile barrier first, then independent per-assertion classification. Resolve query ACL/machine-export source cases before freeze. |
| Optional DB env absent, zero tests or PGlite substitute | Green status conceals missing transactional proof | Keep marked real DB preflights, required AI inbox execution and exact per-file no-skip gate. |
| Bootstrap restores removed destructive grants, or role revokes between admission and side effect | Unauthorized delete/export/purge despite a green default-set test | Preserve explicit default-empty sets, grant provenance, current authority at destructive boundary, replay/partial-purge negatives; no expected-set relaxation. |
| Native initialization outcome is unknown, legacy writer outlives expiry, or retry sees HEAD404 | Recovery pointers disappear while a write can still arrive | Keep native-state CAS/journals, source barriers, exact-version/hold proof and pending status; TTL removal tested separately. Never equate timeout/404 with settled absence. |
| Selection/seek/reconnect produces a late callback or an old decoded frame | Wrong recording/frame/action displayed; Play or time proof fabricated | Existing context-generation teardown tests plus actual client tests; preserve no-autoplay selection and new decoded-frame criterion. Hardware/frame UTC stays field proof. |
| SDK/shared authority or SMTP edits collide across lanes | Compiles pass against mismatched generated/config/package state | One writer for shared files, package-lock/caller closure, exact derived catalog and strict rendered unique-key checks before freeze. |
| Reordered compilers fail and script exits before private cleanup | Diagnostic loss or fixture/custody failure | Run wrapper records statuses, groups are gated rather than process-aborted, gates and existing stop/seal/retain path stay unconditional. |
| Separate scout/delta optimizer saves a few tests but duplicates setup or invalidates custody | More cost and a new controller defect | One existing pipeline; rerun 14 focused groups now. Reuse unchanged connector only. Do not add delta framework or concurrent fixture execution. |
| Database client reconnect is described as crash recovery | False durability award | Name the narrow assertion and keep actual server restart/crash NOT_RUN in every receipt/handoff. |
| Old reader cannot consume a changed index/schema after image rollback | Rollback loses recovery access or stalls outstanding jobs | Handoff explicitly identifies compatibility/migration order and outstanding-writer handling; sole release owner executes the reviewed route. Source pass does not authorize blind rollback. |

The revised fast path is deliberately one finite repair batch, one immutable compile-first qualification, and one factual file handoff. It cuts redundant setup and speculative analysis, not architecture, design, authorization or recovery obligations.

Skipped: source edits, runtime actions and broad re-audit. Risk: qualification may expose additional real failures; they must be repaired or reported as open, never absorbed into fixture changes or release-proof labels.

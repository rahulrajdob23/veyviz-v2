# SET-01 execution baseline — 2026-09-05

Initial intake record: reconciliation was in progress at capture. See R1A_HANDOFF.md and PROGRAM_STATE.json for current source progress and remaining activation gates. No deployment has run.

## Source and separate working copies

Fetched `origin/integration/mtp`: `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`. Local checkout matches. Only initial untracked content was the supplied programme.

Selected `mtp/operator-first-integration`, working copy `E:/vw/integration/.worktrees/operator-first-integration`, based on that exact SHA. Historical `mtp/vip1-integration` has zero unique commits and is 30 commits behind current source; its merge ledger records no implementation merges. Its unfinished lanes remain intact. The owner-first programme supersedes the earlier execution order, not the code already merged.

Three separate detached source-audit copies use that same SHA and disjoint source-ID assignments recorded in `LEASES.json`. These are source auditors, not product writers. Heavy builds/tests run serially: initial free memory measured 2,034,278,400 bytes of 16,780,849,152; E: free space measured 94,246,551,552 bytes.

Preserved dirty work:

- `E:/vw/vp-fx`: Forensics owner facade.
- `E:/vw/vp-rule`: AI rule criteria service and its spec.
- All other pre-existing working copies were clean in the initial status inventory. No reset, clean, stash or overwrite performed.

## Complete source package

All 371 entries in the supplied SHA-256 manifest existed and matched before execution. The original ZIP and two original handoff files are retained. Original verifier: 146 checks passed, 975 source units, 21 source packs, 169 implementation jobs, 149 verification cases. Programme verifier: 113 passed. Reference algorithms: 20 passed.

These are PACKAGE_OR_REFERENCE_ONLY results. They do not certify Veyviz behavior. Both supplied verifiers overwrite generated result files; execution now uses an isolated package copy. The original generated reports were restored byte-for-byte from their supplied archives after the first run. `jsonschema` was installed in a task-local artifact folder; no repository dependency/lockfile was changed.

## Staging baseline, read live and separately from source

Target: `veyviz-staging`; cluster context `gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1`; namespace/release `veyviz-staging`.

Helm revision 30, status deployed, last updated 2026-09-03. Analytics, Topology, Gateway, Legal and Web digest metadata reports source `aa1588014190618e5b75692c3d3f12c09afd0c84` and origin build `fa258098-b15d-43c0-9dda-bb14c7834bc6`. This is image provenance, not evidence that current source was deployed. Relevant deployments report one ready replica each. Sanitized inventory is under `artifacts/operator-first/staging-*-before.json` in the original workspace.

No runtime mutation, source canary or provider test has run. No external notification test mode has been proved. P0 remains CLOSED_OWNER_CONFIRMED; only ordinary smoke is in scope. Checkout/subscriptions remain held; operators control grants.

## Reconciliation constraints

The source reset, sampled-crossing and process-cache issues remain in current Analytics. Existing fixes must stay: `getGlobalKpis` already restricts exterior entry lines; current drawing revision and calibration-readiness services are reusable. The separate legacy KPI path still has broader fallback behavior. R1A's reset/counter cutover therefore carries explicit D04/D05/E07 consumer obligations; a backend-only change cannot count as whole-release acceptance.

Existing shared measurement-frame V2 contracts and this handoff's outward MeasurementV2 fact projection are different contracts. Preserve the existing wire envelope; name and version an additive fact projection explicitly rather than overwriting the current `measurement-v2` types.

All 28 decisions in `controls/DECISION_DISPOSITION.md` remain authoritative with their distinct statuses. Owner decisions are binding; proposed contracts need review, provider capabilities need supplier proof, and retention/capacity numbers cannot be invented. Detailed execution dispositions follow in the consolidated reconciliation artifact.

## Design and credentials

Installed image-to-code skill read: `C:/Users/rahul/.codex/plugins/cache/openai-curated-remote/product-design/0.1.53/skills/image-to-code/SKILL.md`. This is discovery/read evidence only, not an image-to-code implementation claim. No images generated, approved or converted. Staging browser opened at sign-in; authenticated screen capture is pending. No customer screen changed.

Owner supplied `C:/secure/staging-creds.txt` for staging authentication. Contents stay private. The file has one tenant credential pair; no separate viewer pair was identified. Authenticated role and permitted scope must be measured, never inferred from filename.

Manual verification: NOT_RUN. A person must record the eventual UI results; browser automation cannot sign this gate.

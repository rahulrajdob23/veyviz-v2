# Veyviz execution packs

**R3.2 scheduling amendment.** All 28 packs remain in scope. Select the closest-to-delivery eligible work using current evidence and actual dependencies. One owner controls staged releases, with up to two disjoint productive implementation or feature-proof lanes, including development during a release wait. Limit work in progress to three total lanes and one active rollout. U1’s approved two-image pair authorizes only that rollout. Keep all actual dependency, field, authority and feature-proof gates.


**R3.1 submission correction.** Use prompts/STOP-PAID-RETRIES.txt in the existing session and recovery/PRE-SUBMIT.md at the actual provider submit boundary, including paid preflights. Never rewind an installed or accepted feature.

**Delivery recovery edition, 2 November 2026 IST.** Bundle ID U1-RECOVERY-20261102-R3. The original design baseline is 963d39125. The current GitHub integration revision reviewed is 0968220c70b6afb47b87e715d70d9e2306c116c3. The seven-day report records two control gates passed, 16 partial and ten untouched non-control packs, zero non-control pack completions, and a paused run. Check actual checkout, provider and staging state before any effect.

## Do this now

1. Extract the ZIP into a **new, empty folder** outside all source worktrees and ledgers. Example: extract to E:/vw/veyviz-handoff-20261102 so the bundle file is E:/vw/veyviz-handoff-20261102/veyviz-packs/BUNDLE-ID.txt. If your unzip tool adds another folder, use the actual directory containing that file as PACK_ROOT.
2. Return to the **same paused coordinator chat** in the original repo. Paste: “Resume now. PACK_ROOT is E:/vw/veyviz-handoff-20261102/veyviz-packs. Read BUNDLE-ID.txt and execute prompts/RECOVER-NOW.txt from that folder. Keep the existing ledger and worktrees. Advance the closest-to-delivery eligible packs under the R3.2 schedule, including the approved U1 staging release and its focused proof when ready.” Replace only the example path if necessary.
3. Do not launch START in a new worktree, overlay a dirty checkout or rerun the setup packs. The repo's docs/veyviz-packs and older sibling copies can shadow the corrections. The root records this absolute PACK_ROOT and bundle ID at the top of the operational handoff; worker prompts and future resumes resolve here. The superseding owner scope removes historical checklist closure; retain all actual safety, security and staging constraints.
4. Resume in the existing thread. Name the product outcome each active owner will finish and which ready change owns the staging slot. Report a specific blocker only for the work it affects. Act on the assignments immediately. For a new chat, supply the same PACK_ROOT and use prompts/RESUME.txt.

## Operating order

Start with recovery/NEXT.md and select the closest-to-delivery eligible work. For U1, reuse exact qualified images, check the real effective Cloud Build payload, verify timing, run the approved image-pair change when warranted, and prove the real user flow. Continue disjoint productive work during waits. All 28 work orders, feature-specific gates and one complete final campaign remain. Pack Z1 supplies the release readiness decision on a frozen composition. Only veyviz-staging is an established rollout destination here. A later customer release requires its own named target, verified approval and operations plan.

| File | Use |
|---|---|
| recovery/NEXT.md, RELEASE-SOURCE.md, PREFLIGHT.md | First release decision, verified candidate pins, execution location, recovery clocks and failure boundaries |
| recovery/PACK-RESUME.md and PRODUCT-DIAGNOSIS.md | Report-to-pack takeover and source-grounded next actions for partially implemented lanes |
| controls/RECOVERY-TOOLS.md | Optional no-effect job-config and recovery-dispatch checks |
| design/PRODUCT.md | Customers, operator journeys, UI by role, source-bound 2D canvas and definition of success |
| design/DATA.md | Transport, data ownership, recovery, data models and workload sizing |
| controls/SCHEDULE.md and manifest.json | Dependencies, write locks, model/effort, first and subsequent batches |
| controls/RUN.md | Start/resume behavior, worktree leases, root-only release, model routing, bounded retries |
| controls/ACCEPTANCE.md | Per-deployed-feature tests, release receipt, one integrated final run |
| controls/CROSSWALK.md | Optional source lookup for an already-selected feature |
| controls/TEST-SELECTORS.md and evidence/scenario-vectors.json | Existing verified test entry points and expected outcomes for disputed product behaviors |
| packs/ | One implementation work order per feature or release gate |
| code/ | Three source-matched Git patches with scoped regression-test changes; see code/README.md |
| prompts/ and profiles/ | Coordinator, worker and Astra instructions; optional model-role templates |
| evidence/ | Blank JSON handoff and release receipt. Copy into ignored working artifacts; never invent evidence |

The initial source is immutable for comparison. If your branch has gained commits, preserve them, check ancestry and reconcile only relevant changed seams. The previous audit's one-pod history measurements and isolated fault reproductions identify what to test. They do not confer a release PASS. The old temporary machine grant expired with 8,004 pending WAL items recorded. Keep that spool and live customer data intact. Simulated traffic, real AI, a human handset and partner providers have separately labelled results.

# Veyviz execution packs

**For the Veyviz engineering owner and the Codex coordinator.** Run in accumenbridge/veyviz-mobile-app-v2. Baseline codex/consolidated-work-20261101 at 963d39125aa84033b247e4365d53c5e5b38c3370, checked 2 November 2026 IST. The bundle is an implementation handoff. Its production-readiness result must come from builds, actual deployments and signed-off customer journeys.

## Start

1. Extract the archive beside the checkout. For the recorded Windows layout the folder should be E:/vw/veyviz-packs and the checkout E:/vw/veyviz-mobile-app-v2. If your checkout lives elsewhere, put the two folders next to one another. The package is input to Codex, outside the application tree.
2. Open a single Codex task in the existing integration checkout. Paste the contents of prompts/START.txt. The coordinator dispatches ready packs itself. No need to launch agents or paste each pack by hand.
3. The root creates or resumes a single work ledger under the repo's established ignored artifacts directory. It writes a short pointer into the existing context handoff. Every child receives one pack, a precise file lease and one acceptance target. If a new chat is needed, paste prompts/RESUME.txt.
4. Use prompts/STATUS.txt for a review of what is actually running and deployed. The coordinator automatically reaches the final gate; prompts/FINAL.txt is a recovery entry point if the chat changes at that point. The staging environment is the only rollout target identified in this checkout.

## What you should see

First get a named owner and a real acceptance assertion for the two-camera incident collision, the wrong current notice, and the live camera list limit. Those pieces can progress independently after the contract check. Customer value then arrives in vertical slices: correct measurements after restart, one owner for incoming AI data, one incident for an ongoing condition, exactly the notifications requested, a useful first screen, and the source-linked workflows in the final waves. A slice is demoable only on its verified deployment and authorised actors.

| File | Use |
|---|---|
| design/PRODUCT.md | Customers, operator journeys, UI by role, source-bound 2D canvas and definition of success |
| design/DATA.md | Transport, data ownership, recovery, data models and workload sizing |
| controls/SCHEDULE.md and manifest.json | Dependencies, write locks, model/effort, first and subsequent batches |
| controls/RUN.md | Start/resume behavior, worktree leases, root-only release, model routing, bounded retries |
| controls/ACCEPTANCE.md | Per-deployed-feature tests, release receipt, one integrated final run |
| controls/CROSSWALK.md | Trace November requirements back to earlier product/acceptance records |
| controls/TEST-SELECTORS.md and evidence/scenario-vectors.json | Existing verified test entry points and expected outcomes for disputed product behaviors |
| packs/ | One implementation work order per feature or release gate |
| code/ | Three source-matched Git patches with scoped regression-test changes; see code/README.md |
| prompts/ and profiles/ | Coordinator, worker and Astra instructions; optional model-role templates |
| evidence/ | Blank JSON handoff and release receipt. Copy into ignored working artifacts; never invent evidence |

The initial source is immutable for comparison. If your branch has gained commits, preserve them, check ancestry and reconcile only relevant changed seams. The previous audit's one-pod history measurements and isolated fault reproductions identify what to test. They do not confer a release PASS. The old temporary machine grant expired with 8,004 pending WAL items recorded. Keep that spool and live customer data intact. Simulated traffic, real AI, a human handset and partner providers have separately labelled results.

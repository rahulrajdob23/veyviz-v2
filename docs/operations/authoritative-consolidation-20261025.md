# Authoritative consolidation — 25 October 2026

## Source and ownership

Authoritative repository: `E:/vw/veyviz-mobile-app-v2`, GitHub `accumenbridge/veyviz-mobile-app-v2`, branch `master`.

Source merge `61f2f1aab` combines the existing authoritative fixes with qualified combined source `573e227eca6aaf73f0d0ed90b731c391d0a52fec`. Merge `28ceed09fe6c194baddae737682442ae5cd5e881` also retains the complete Alerts branch history through `c98496eda5c53f110808ea81886c4429ba0fb12a`, without changing the resulting source tree. Both merges are pushed normally; no reset or force-push.

Four conflicts were resolved explicitly: current task notes retain the authoritative status; the Gateway report-health test retains its Cloud-qualified type annotation; release preparation combines the workspace profile with the Topology archive-retry source binding; Python control tests retain both independent suites. No streaming, Signaling, MQTT bridge, runtime configuration controller or viewer-policy source changed in this consolidation.

The four previously untracked Rameez demo-seed files are now tracked. They are a dormant, explicitly invoked utility, not a configured live publisher or completed dashboard-data acceptance result. Their own readiness prerequisites still apply. No seed was executed.

The thirteen peer-policy changes remain reverted; the revert `f78a9b5ff3f033c4798398957313a2d393efaad8` and HD fix `dc5a3b7a5` remain ancestors. The connector bundle was not opened, changed, built, installed or deleted. The mobile checkout remains separate at `C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2`; its checkpoint `4881d69e8d0d34df572186e9a646686e38b43965` is already an ancestor of authoritative master, and its worktree was clean and equal to its remote branch when checked.

## Validation and staging

Merged-source no-effect Cloud qualification: `c915a130-ffe3-4d55-b142-9ec6665e3213`, `asia-south1`, **SUCCESS**. Actual results: **178 Python control tests, 783 Node guard fixtures, 22 migration fixtures and 4 seed contracts passed**, with no skipped/cancelled/todo TAP cases. Ten immutable original files were downloaded by exact generation, with native size/MD5 and local SHA-256 verification; receipt `artifacts/consolidation-20261025/checks-retention.actual.json`. The packet pins exact master `28ceed09` and uses the previously retained owner fixtures. All execution was in Cloud Build, with zero runtime effects or provider sends.

The initial packet was rejected by the Cloud API before any job was created. The corrected packet shares proof/tool volumes across their consumers, binds the existing dependency tree for ESM imports, and preserves full original command logs and explicit test counts. Astra reviewed the bounded packet before resubmission. Local request/response originals are under `artifacts/consolidation-20261025/` and `artifacts/notification-report-readability-20261025/live-status-fix/`.

Last read-only staging inventory: Cloud `8d9c91e3-df74-4637-9d65-1a5b7692c631`, SUCCESS, observed `2026-10-25T12:44:58.998896Z`. Helm revision **225**, deployed; selected controllers ready and generations observed. Existing pins:

| Workload | Deployed image digest | Original image source |
|---|---|---|
| Alerts | `c73a12ee3278d27c3b8ec7a5ac0b63c5a182ebf185603a8a0cd23681e543e38c` | `573e227e` |
| Gateway core and Alerts gateway | `059050ec472b2bfc4f818702277aae1a54c62a76a0105ce5b30cadac67107e97` | `b402fd44` |
| Web | `5b7d14c98513fcd2b37f7931bb8178f2f50ce4ca86c89cf6e7ccfbf90ac1bb72` | Retained release-225 pin |
| Reports owner and printer | `d3916d22c39f8ab46a340123233530e7cf20c16c584e5fd9f96331bdeb7bf6d7` | `b402fd44` |
| Topology | `f665d48845c3a356b0e4a368d6d0aa6c7d5d37a970c9073bd9544a040010cce3` | `25af5a90` |

This consolidation introduces no new application behavior requiring another rollout. Existing image-specific Cloud and staging receipts remain the evidence for the deployed fixes; images are not relabelled as built from merged master. Source-only release controls and the dormant seed utility are not running services. No staging deployment, provider send, configuration change or connector action was performed during reconciliation.

## Evidence custody and cleanup

All **6,589** ignored Alerts evidence files, **1,307,309,033 bytes**, were copied to the same relative location under authoritative `artifacts/alerts-workspace-20261025/`. Every source/destination SHA-256 matched, including a second verification before attempted retirement. Dirty Alerts context was preserved at `artifacts/consolidation-20261025/alerts-worktree-context.original.md`, SHA-256 `bb1ed20e357bcfb181cf65f18d2c0eaf435d3055c30197292784dcf1d4f05c8e`. The manifest is `artifacts/consolidation-20261025/alerts-evidence-custody.actual.json`. Private runtime evidence remains ignored locally and/or in its original immutable Cloud retention; it is not bulk committed to Git.

Cleanup of the three approved paths is **complete**. After native removal was rejected and recoverable archiving was unconfirmed, the human manually deleted these exact folders:

```text
C:\Users\rahul\.codex\worktrees\alerts-workspace
E:\vw\v41-drawing-measurement-capabilities-gate-20260912
E:\vw\v41-drawing-release-20260912
```

Root independently verified all three paths absent, inspected `git worktree prune --dry-run --verbose`, then ran `git worktree prune --verbose`. The orphan Alerts registration was removed; `git worktree list --porcelain` now contains exactly the authoritative repository and the retained mobile worktree. This confirms manual deletion and metadata cleanup, not successful execution of the previously queued recoverable archive. No additional source, staging, provider or connector changes were needed.

Keep the authoritative repository and mobile worktree. Other discovered `E:/vw` recovery bundles, old v1 Git worktrees and residual source directories have not been proved redundant and were left intact. This avoids deleting unique history or recovery material merely because a folder is old.

## Explicit residual product limits

- v3 WhatsApp is deployed with the currently approved static button. Meta refused the Dynamic-button edit under its active edit restriction; this is not completed by a Git merge. No further message was sent.
- The disposable archive live-upload timing variant still requires the two human confirmations previously deferred; no new timer or upload reservation was created.
- Neither this reconciliation nor its release-control checks establish completion of the 133-family acceptance programme or the dormant Rameez seed activation.

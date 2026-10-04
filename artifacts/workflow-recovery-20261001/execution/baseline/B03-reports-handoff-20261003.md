# B03 startup and reports handoff — 2026-10-03

| Item | Finding / next step |
|---|---|
| B03 script and receipt | `artifacts/workflow-recovery-20261001/execution/baseline/B03-staging-auth-navigation-20261003.cjs`; `artifacts/workflow-recovery-20261001/execution/baseline/B03-staging-auth-navigation-20261003.json` |
| Exact startup error | Not recoverable. The saved receipt has `failureStage=startup`, `failureClass=Error`; the script catch stores only `error.name` and discards `error.code`, message, and stack. The command result contained the safe JSON summary only; no separate B03 command log exists among execution artifacts. No credential values were emitted by the corrected attempt. |
| Escalation used | No. The recorded `node <B03 script>` command omitted `sandbox_permissions`, so it ran with the default sandbox. The output does not locate failure within Chromium launch/context/health preflight. Do not report `spawn EPERM` as observed. |
| Smallest next check, once lease is free | Run only `chromium.launch({headless:true})` under `sandbox_permissions=require_escalated`; capture `error.name`, `error.code`, and a sanitized first message line, then close immediately on success. If the launch check passes, run B03 once under the approved host escalation. Do not retry auth before this check. |
| Reports helper to reuse | `artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.cjs`; retained receipt `artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json`. It connects actual Alerts/Topology TCP owners, Mongo transactions, and Reports projection; its coverage manifest is synthetic, so product history authority remains unproved. |
| R08 | Distinguish missing owner, valid zero, stale owner, unsupported metric, and partial history; no invented totals; UI and PDF warnings must agree. |
| R09 | Verify every metric envelope has key/value/unit, authorized scope, interval/timezone, owner/version/watermark, calculatedAt/dataThrough, completeness, estimation method, and evidence reference or explicit unsupported reason; capture time cannot stand in for data-through. |
| R10 | Exercise hourly/daily updates, duplicates, late events, corrections, dimension changes, and contract bump; assert metric-specific delta/recompute, retained watermark/dedupe, bounded gap repair, and no blanket additive gauge/coverage math. |
| R11 | Shadow-read legacy and owner, reconcile per metric/scope, switch and roll back; retain a named divergence table, explicit output source, legacy data, and documented corrected semantics. |
| R17 | Cover insufficient history with an explicit unavailable reason and sufficient product-backed seasonal history with time-ordered held-out evaluation, stored method/range/error/horizon/interval/quality, no leakage, and an accepted error baseline. Existing helper's synthetic coverage cannot satisfy product history authority. |

No browser, auth flow, runtime, build, fixture, or ledger was accessed in this handoff step.

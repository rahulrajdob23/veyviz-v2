# Using this handoff

Give the extracted folder to the existing desktop Codex coordinator and run START-HERE.txt. Keep the original 28 work orders and their progress records.

## Sources verified for the timing decision

- [Staging wrapper](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/tools/deploy/invoke-veyviz-staging-deploy.ps1) pins the staging target and defaults its build source to the connected GitHub repository.
- [Release budgets](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/tools/deploy/narrow-runtime-operation-budget.json) and [enforcement](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1#L2586) require 71 minutes 30 seconds of remaining operation authority for the two narrow operation types described in the prompt. This is a reserve, not an elapsed-time prediction for every Helm update.
- The underlying release executor also validates a date-stamped historical attempt-ID format in this narrow-operation branch. The check couples these operations to historical naming. It is distinct from a 133-family test requirement. A future change to that wire format needs compatibility qualification with old execution records. Keep the established typed operation for the current run. [Operation identity checks](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1#L2605)
- [Last I5 provider record](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/docs/veyviz-packs/reconciliation-20261103/provider.latest.original.json) records 427.348 seconds from build start to finish, including installation with already qualified images. [Installed result](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/docs/veyviz-packs/reconciliation-20261103/STOP-HANDOFF.actual.md) records no staff grant and no D1 activation. The newer combined source had not been built together.
- [Pack test policy](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/docs/veyviz-packs/controls/ACCEPTANCE.md#L5) and [dependency graph](https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/5a5e38e49ecb7945533a6d25af5b4df1ace7dad3/docs/veyviz-packs/controls/manifest.json) set focused checks after each feature and a final full campaign. Ten packs were unstarted in the preserved ledger. On one path, camera incident isolation, AI takeover, durable intake, combined rule evaluation, incident policy, notifications, rule UI, pool supervision, native verification and final acceptance depend on one another. Parallel work on disjoint code or fixtures does not waive their deployment/acceptance prerequisites.
- The active application entry page was reached from this chat. Protected workflows, live cluster state, Cloud checks, source permissions, costs and installed revision today were not independently verified by that visit.

## Two independent patches

`routing.patch` is a documentation-only correction for the operational checkout. It points the coordinator to the existing authority for the 28 packs and removes competing release directions from the root instructions and runbook. It requires no application deployment. `ledger.patch` is a candidate product fix. Keep its source qualification separate from the guidance change. A clean apply establishes source compatibility only.

From the repository root, use `git apply --check "<extracted-directory>/ledger.patch"` and the equivalent command for `routing.patch`. Inspect each change before applying in the owned worktree. The candidate author has not submitted, built or installed these files. If newer code already fixes the case, use the test and skip the redundant code change.

## Ledger qualification

The expected customer action is that an operator's task update appears exactly once on its incident even after the incident has been acknowledged and resolved. The candidate changes the existing Ledger dispatcher only. It permits multiple history rows for the same verified opening but still refuses conflicting openings. It adds a unit case and extends a real Mongo integration fixture. Database schemas, public endpoints, message formats and other services are outside this code diff.

Use the repository Cloud Build test path for the exact candidate. Select these files in the existing service package environments.

```sh
pnpm --filter @veyviz/operations-ledger exec jest --runInBand --runTestsByPath src/services/ledger-fact-dispatcher.spec.ts src/alerts-triage-projection.service.spec.ts src/alerts-triage-purge.integration.spec.ts
```

The Mongo test conditionally skips without the existing disposable `ALERTS_INTEGRATION_MONGO_URI`. Confirm the new test actually ran, its assertions passed and the fixture cleaned up. Its outgoing RPC is mocked. A full downstream check needs the real scoped Alerts owner. If the triage producer changes, the existing relevant Alerts selector is `src/services/alerts-triage.service.spec.ts` under `@veyviz/alerts`. Reuse valid producer evidence otherwise.

Before rollout check that the conflict lookup stays within the existing query budget on representative data and that repeated canonical updates are distinguished from competing openings even when one appears later. Like the existing implementation, the candidate uses separate reads. Exercise the concurrent arrival case and owner-side rejection with matching deployed sources before claiming it is safe for mixed concurrent updates. Leave the candidate uninstalled if scope, correctness or timing cannot be proved.

After a qualified, authorized installation, use a task linked to a drawing-rule incident on the allowed camera. Acknowledge, resolve, commit a linked action, then replay the same action. Inspect the real Alerts history and the Ledger delivery result. Expect one incident action, one processed delivery and separate audit/history of both triage updates. Check genuine competing openings and wrong-camera access still refuse delivery. This acceptance belongs to I5, not to every pack.

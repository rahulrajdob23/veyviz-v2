# Existing second-batch UI followup

The second actual staging batch proved both fresh public IDs on the Alerts socket. Its API count reconciliation passed: four actual floor-scoped operational detections versus four independently enumerated owner detections. Analytics UI timed out after that reconciliation. The cold sheet failed before `ownedDialogEvidence`; the old receipt retained only `Error`, so it cannot identify the exact assertion.

The original second receipt, manifest, harness, wrapper and preparation note are preserved byte-for-byte in `second-batch-ui-failure/`. The receipt SHA-256 is `2f4e3ca2db1fb640895ba702c6fe7c235f47d5f27e5666a0ccffaa92a3aadd32`. Initial batch evidence is also unchanged.

## Source-supported selector correction

`apps/web/hooks/use-mock-data.ts:832` transforms agent names with `humanizeLocationLabel`; Analytics renders those transformed names in its desktop floor buttons (`analytics/page.tsx:1518`). The harness previously searched for the raw owned agent name. The prepared followup imports/transpiles the actual pure Web helpers, selects the transformed owned name, and verifies that the actual browser inventory response includes the exact owned floor ID. It then requires an actual infrastructure response scoped to that ID, independently reconciles its count, selects Operational, and checks the rendered owner label/count. No count oracle is relaxed or fixed to two.

Alert registry camera labels are transformed with `humanizeCameraLabel` (`use-mock-data.ts:926`); `alerts/page.tsx:1383` prefers that registry label in the sheet description. The prior raw camera-name expectation was inconsistent with that source. The followup uses the actual helper and exact owned registry name. Each desktop/phone/Arabic variant starts a separate cold page and requires its real alert-list response to contain exactly the second owned event ID before checking the dialog. Deep-link opening is driven by matching ID in `combinedAlerts` (`alerts/page.tsx:1689`); no title-only ownership assumption is used.

This source evidence identifies selector mismatches. It does not retroactively identify the sheet's original failing assertion or prove deployed UI behavior. The next actual receipt will retain exact named steps, only stack frames from this harness, bounded request paths/statuses, exact owned scope/membership, and numeric counts. Raw errors, customer snapshots, arbitrary UI labels and unrelated response bodies remain omitted.

## Prepared root-serialized commands

No browser/network/test was launched while preparing this change. Run from the repository root:

```powershell
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs --read-only-ui --self-check
rtk proxy powershell -NoProfile -File artifacts/workflow-recovery-20261001/execution/dashboard-alerts/run-staging-connected.ps1 -ReadOnlyUi
```

The last command uses the existing human bootstrap, keeping credentials/cookies in process memory. It sets business-write authority to `none`; every business POST/PUT/DELETE is refused by the harness and browser guard. Only existing auth discovery and socket-ticket issuance remain allowed. It reads the already retained second manifest and cold-verifies its two IDs without creation or replay. It does not request a new broadcast, Dashboard KPI or provider delivery verdict.

The independent receipt is `staging-ui-second-readonly.json`. The followup refuses to overwrite that receipt on a later run; preserve it first. No existing initial/second receipt or manifest is overwritten. Timeouts remain bounded at the existing 30 seconds. No product edits, deployment or staging business writes are included.

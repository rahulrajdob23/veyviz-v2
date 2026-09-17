# VIP1 Merge Ledger

Every merge into `mtp/vip1-integration`, and every phase-boundary merge from there into
`integration/mtp`. Append-only — a row is never rewritten, only superseded by a later row.

A lane's own gate count is a **claim**. The `Gates re-run on merge result` column records what
the orchestrator measured **after** the merge, which is the only number that counts.

## Into `mtp/vip1-integration`

| #   | Date       | Lane | Pack | Branch @ SHA                 | Reviews (correctness / product) | Gates re-run on merge result                | Merge SHA  |
| --- | ---------- | ---- | ---- | ---------------------------- | ------------------------------- | ------------------------------------------- | ---------- |
| —   | 2026-08-26 | —    | 00   | branch created at `71e59597` | —                               | baseline recorded, see `BASELINE_REPORT.md` | `71e59597` |

## Into `integration/mtp` (phase boundaries only)

| #   | Date | Phase closed | `vip1-integration` SHA | Full battery result | Surfaces dark? | Trunk SHA after |
| --- | ---- | ------------ | ---------------------- | ------------------- | -------------- | --------------- |
| —   | —    | —            | —                      | —                   | —              | —               |

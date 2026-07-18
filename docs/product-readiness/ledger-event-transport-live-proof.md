# Ledger Event Transport TPC Proof

## Scope

This TPC ledger closeout lane recovers the durable Operations Ledger runtime work from `codex/fpc-ledger-runtime` into `codex/tpc-ledger-closeout`.

## Result

Source and focused tests prove:

- Versioned queue envelopes dedupe into one tenant-scoped ledger write.
- Queue breach envelopes publish into durable outbox rows.
- Pending outbox rows replay into ledger events and checkpoints.
- Malformed durable outbox envelopes dead-letter with redacted payloads.
- Missing or stale calibration metadata dead-letters instead of producing false ledger events.
- Replay remains tenant-scoped.
- LPR visit decision events replay into the human decision trail.
- Calibration readiness and drawing calibration events publish durable outbox rows.

This lane does not claim live production replay from the deployed TPC release. Deployment and live UAT/proof lanes must still run against `vevyiz-tenants`.

## Validation

- `node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json`
- `pnpm --filter @veyviz/analytics test -- operations-ledger.service --runInBand`
- `git diff --check`

## Open Blockers

- `TPC_LEDGER_NOT_DEPLOYED`: ledger runtime changes are source/test proven, but not deployed from `codex/tpc-final-integration`.
- `TPC_LEDGER_LIVE_REPLAY_NOT_PROVEN`: live queue breach/LPR decision replay proof has not been captured from the deployed TPC release.

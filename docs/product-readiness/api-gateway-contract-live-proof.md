# API Gateway Contract TPC Proof

## Scope

This TPC gateway contracts lane recovers the command contract hardening from `codex/fpc-api-contracts` into `codex/tpc-gateway-contracts-closeout`.

## Result

Source and focused tests prove:

- Critical API Gateway internal commands are named through shared contract constants.
- Generated internal command catalog covers analytics queue breaches, LPR/native LPR, Operations Ledger, Forensics, reports, and alerts commands.
- High-risk command payloads validate envelopes before RPC dispatch.
- Public API route names for analytics, LPR, Operations Ledger, reports, and alerts remain stable.
- Native LPR routing still honors the authority flag path.

This lane does not claim that API Gateway has been fully thinned into pure routing. It closes the high-risk command drift contract proof while the larger architecture split remains a separately tracked production closure concern.

## Validation

- `node node_modules/typescript/bin/tsc -p libs/contracts/tsconfig.build.json`
- `node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json`
- `node node_modules/typescript/bin/tsc -p libs/internal-rpc/tsconfig.build.json`
- `pnpm --filter @veyviz/api-gateway test -- lpr-authority-routing.service --runInBand`
- `pnpm --filter @veyviz/api-gateway test -- internal-command-contracts --runInBand`
- `git diff --check`

## Open Blockers

- `TPC_GATEWAY_NOT_DEPLOYED`: source/test proof passed, but not deployed from `codex/tpc-final-integration`.
- `TPC_GATEWAY_THINNING_NOT_COMPLETE`: this lane hardens command contracts; full gateway thinning/facade migration remains unproven.

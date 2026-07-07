# Phase 12J-R2 Runtime Config Active Consumer Proof

## Objective

Prove the runtime-config controller source can enforce all active runtime-config targets:

- `acl` -> `vernemq`
- `processor` -> `cloud-processor`
- `transcoder` -> `live-transcoder`

## Result

The controller regression suite now includes an explicit active-consumer proof for an `enforce` request with all three targets. It verifies:

- generated ConfigMaps are produced for all three targets
- workload annotation patches are scoped to `StatefulSet/vernemq`, `Deployment/cloud-processor`, and `Deployment/live-transcoder`
- the status reason is `AllTargetsApplied`
- no unrelated workload writes are required

This phase does not claim production-candidate consumer mutation. It is a disposable runtime proof that must be followed by durable Helm/apply proof for the production-candidate runtime-config consumers before this blocker can be removed from the final production gate.

## Durable State

The existing 12J and 12J-R evidence remains the durable source path:

- runtime-config private DB ownership is carried forward from 12J
- Terraform and Helm source ownership are carried forward from 12J-R
- this R2 phase adds the active-consumer enforcement proof for the controller code path
- the disposable namespace live lane passed for zero-replica synthetic `vernemq`, `cloud-processor`, and `live-transcoder` consumers

## Remaining Blocker

The disposable namespace lane passed:

```powershell
powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1 -Namespace veyviz-runtime-config-r2-proof -Apply -Cleanup
```

The final gate remains blocked because this proof used a disposable namespace. Durable production-candidate Helm/apply proof for active runtime-config consumers is still required.

## Safety

This phase did not print secrets, commit tenant payloads, commit storage state, bypass auth, change mTLS behavior, or mutate active production-candidate consumers. It created and deleted only `veyviz-runtime-config-r2-proof`.

## Validation

- `pnpm --filter @veyviz/runtime-config-controller run test`
- `pnpm --filter @veyviz/runtime-config-controller run build`
- `node --test tools/architecture/check-phase-12j-r2-runtime-config-active-consumer-proof.test.mjs`
- `node tools/architecture/check-phase-12j-r2-runtime-config-active-consumer-proof.mjs`
- `git diff --check`
- `git diff --cached --check`

## Status

`productionReady=false`

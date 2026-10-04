# Tenant denial oracle correction

Post-lock actual PostgreSQL execution passed mixed task results, partial failure, empty/error tasks, duplicate callbacks, late callback monotonicity, and wrong human/machine callback identities. It then failed an assertion expecting 400 for a mismatched JWT/envelope tenant. The full failed run is retained in `forensics-tenant-denial-baseline.json`.

That assertion was incorrect. The runner helper sends envelope `tenant-a` while this negative signs JWT `tenant-b`. `requireInternalServiceJwt` validates the tenant claim against the envelope before returning verified context and raises `ForbiddenException` (403) for this mismatch. The domain's later defensive `BadRequestException` (400) is not the branch this request reaches. The harness now requires 403 and captures the sanitized actual status/name/message in its `rpcDenials` receipt.

The separate valid foreign-tenant case signs tenant-b and sends a tenant-b envelope for the tenant-a search ID. The existing tenant-qualified store read returns no record, and `getSearch` deliberately returns `{data:null}`. The harness checks that result separately, so an authentication mismatch cannot stand in for a valid scoped no-data proof.

No product source changed for this correction. Runner is frozen at SHA256 `3819bd72e99c8815b13169b991d93c337c29efe96711ea1431090171cee39b8e`. Coordinator rerun pending: `rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.cjs`. F05 callback correlation negatives remain held until the broad journey passes. No deployment or external notification occurred.

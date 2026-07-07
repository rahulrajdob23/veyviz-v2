# Phase 8C Recordings Runtime Fix Result

## Objective

Restore `recordings-service` readiness in `veyviz-qa` without mutating other services, deploy manifests, production config, IAM, secrets, or the database.

## Root Cause

`qa-reports-mongo` is backed by `emptyDir` and restarted after the Phase 5D least-privilege rollout. That restart removed the in-database `veyviz_recordings_app` user while `recordings-service` still referenced its app-user credential path. The service started, reached Mongoose startup, and then failed Mongo authentication.

## Live Mutation

- Namespace: `veyviz-qa`
- Deployment mutated: `recordings-service`
- Mutation type: env-preserving deployment patch
- Image: unchanged and still pinned by digest
- Secret handling: metadata references only; no secret values decoded or printed
- DB/user mutation: not performed

The patch kept the same recordings env names and corrected the Mongo authentication references to use existing QA Mongo root secret metadata with admin auth source, because DB/user mutation is outside the Phase 8C boundary.

## Validation

- `kubectl rollout status deployment/recordings-service -n veyviz-qa --timeout=300s`: passed
- `recordings-service`: Ready `1/1`
- `recordings-service` Service type: `ClusterIP`
- Ingress in `veyviz-qa`: absent
- TCP `health.live`: pass
- TCP `health.ready`: pass
- TCP `health.deep`: warn, with required checks passing and optional storage deep check still not implemented
- `node --test tools/architecture/check-phase-8c-recordings-runtime-fix-result.test.mjs`: passed
- `node tools/architecture/check-phase-8c-recordings-runtime-fix-result.mjs`: passed
- `pnpm --filter @veyviz/recordings run build`: passed after building workspace library dependencies
- `pnpm run architecture:guardrails`: passed in the merged Phase 8 branch
- `pnpm run contracts:check`: passed in the merged Phase 8 branch
- `pnpm run contracts:test`: passed
- `pnpm run contracts:guardrails`: passed in the merged Phase 8 branch
- `node tools/security/secret-hygiene-check.mjs`: passed
- `node tools/security/docker-build-context-check.mjs`: passed
- `git diff --check` and `git diff --cached --check`: passed

## What Was Not Changed

- No source changes under `services/recordings`
- No image build or push
- No deploy manifest edits
- No production config changes
- No tenant semantics changes
- No external contract changes
- No IAM changes
- No secret creation or secret value printing
- No DB migration, DB seed, DB delete, or DB user mutation
- No public ingress, LoadBalancer, or NodePort

## Residual Risks

The least-privilege recordings DB user remains non-durable while the QA Mongo stateful workload uses `emptyDir`. Restoring least-privilege auth requires a separately approved DB/user mutation or durable QA Mongo storage outside the Phase 8C mutation boundary.

## Rollback

Use `kubectl rollout undo deployment/recordings-service -n veyviz-qa`, then `kubectl rollout status deployment/recordings-service -n veyviz-qa --timeout=300s`.

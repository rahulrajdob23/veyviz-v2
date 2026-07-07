# Reports DB Opt-In Manual Non-Production Runbook

phase: 3G

## Status

Manual non-production validation runbook only; operator-run non-production validation only.

This runbook is the Phase 3G deliverable. Do not apply this overlay as part of Phase 3G. Phase 3G creates the operator instructions and evidence templates for a future human-run validation, and it makes no runtime, production, tenant, or deployment change.

Use this runbook only after a human operator explicitly approves a non-production validation window.

Do not apply this overlay to production.

Production config is unchanged. There is no Helm, Terraform, ArgoCD, Docker Compose, or .env.vm change in this phase. There is no NATS/service mesh change. There is no AI/service-client/mTLS/Redis contract change.

The only overlay in scope for a future non-production validation is `deploy/k8s/overlays/reports-db-opt-in/nonprod`. The opt-in flag in scope is `REPORTS_DATABASE_CONFIG_OPT_IN`.

## What This Validates

This future manual non-production validation proves that the reports service can start and serve tenant-authenticated reports paths with `REPORTS_DATABASE_CONFIG_OPT_IN=true` and reports-specific Mongo configuration.

It validates render output, non-production secret-file availability, reports readiness, reports API smoke behavior, tenant negative tests, rollback proof, and external-contract non-regression evidence.

## What This Does Not Validate

This runbook does not validate a production database cutover, production traffic, production secrets, production GitOps entrypoints, Helm, Terraform, Docker Compose, ArgoCD, Kubernetes base manifests, public route behavior, external AI behavior, Redis stream behavior, mTLS ingress behavior, NATS, or service mesh behavior.

DB isolation does not replace tenant authorization.

## Prerequisites

The operator must record these exact required approval fields before the future manual validation starts:

- `changeRecordId`
- `operator`
- `nonprodContext`
- `nonprodNamespace`
- `reportsImageTag`
- `renderedYamlSha256`

The operator must verify the target context and namespace are non-production and isolated from production traffic.

The operator must verify `Phase 3D, 3E, 3F approved` before any future manual validation.

The operator must verify that the reports image contains Phase 3D resolver behavior before any future manual validation.

The operator must verify non-production secret files exist at `/run/secrets/veyviz/reports-mongo-uri` and `/run/secrets/veyviz/reports-mongo-password` without printing secret values.

## Preflight Commands

Run these commands before any future non-production overlay application and record the outputs in the evidence template:

```powershell
node tools\architecture\check-reports-db-opt-in-validation-pack.mjs
node tools\architecture\check-reports-db-opt-in-nonprod-overlay.mjs
node tools\architecture\check-reports-db-opt-in-manual-nonprod-runbook.mjs
node tools\architecture\check-reports-db-opt-in-manual-validation-runbook.mjs
pnpm run architecture:guardrails
pnpm run contracts:guardrails
pnpm --filter @veyviz/reports run test -- mongo.module.spec.ts --runInBand
```

These commands do not apply the overlay. If any preflight command fails, do not proceed to render-only review or manual non-production apply.

## Render-Only Review

Run these commands before any future non-production overlay application:

```powershell
node tools\architecture\check-reports-db-opt-in-validation-pack.mjs
node tools\architecture\check-reports-db-opt-in-nonprod-overlay.mjs
node tools\architecture\check-reports-db-opt-in-manual-nonprod-runbook.mjs
node tools\architecture\check-reports-db-opt-in-manual-validation-runbook.mjs
kubectl kustomize deploy/k8s/overlays/reports-db-opt-in/nonprod
rg -n "reports-db-opt-in|REPORTS_DATABASE_CONFIG_OPT_IN" .env.vm.example docker-compose.vm.yml deploy\k8s\kustomization.yaml deploy\k8s\base deploy\k8s\argocd deploy\k8s\overlays\env deploy\k8s\overlays\platform-core deploy\k8s\overlays\cells deploy\k8s\overlays\tenants deploy\helm deploy\terraform
```

The production-path grep must return no matches. The `kubectl kustomize` command is render-only evidence. Do not apply rendered YAML during Phase 3G.

## Manual Non-Production Apply

Codex must not perform this step.

Only a human operator may run the following command, and only after the approval fields and render-only evidence are complete:

```powershell
kubectl apply -k deploy/k8s/overlays/reports-db-opt-in/nonprod --context <nonprod-context> --namespace <nonprod-namespace>
```

The placeholders must be replaced only with the approved `nonprodContext` and `nonprodNamespace` recorded in the evidence template.

## Runtime Verification

After the future operator-only apply, the operator must record reports pod readiness, reports service health, reports API smoke behavior through existing tenant-authenticated paths, and tenant negative tests.

Tenant authorization is unchanged. During any future non-production run, the operator must prove that tenant-scoped request context, service-client tenant binding, connector ownership, camera ownership, agent ownership, zone ownership, site ownership, realm binding, and cell binding remain enforced by the existing application paths.

Tenant authorization validation requires at least one same-tenant success proof and one cross-tenant denial proof.

## Rollback

Rollback is removing the non-production overlay application or unsetting `REPORTS_DATABASE_CONFIG_OPT_IN` in the non-production reports service config.

After rollback, rerun reports health checks, reports API smoke checks, and tenant isolation probes. Record `rollbackTestPassed`.

## Evidence To Capture

The operator must capture these exact required evidence fields:

- `renderedYamlSha256`
- `architectureGuardrailsPassed`
- `contractsGuardrailsPassed`
- `reportsUnitTestsPassed`
- `kustomizeRenderPassed`
- `secretFilesAvailable`
- `reportsPodReady`
- `reportsApiSmokePassed`
- `tenantNegativeTestPassed`
- `rollbackTestPassed`
- `externalContractsUnchanged`

Secret values, connection strings, private keys, tokens, cookies, and kubeconfig contents must not be written to evidence.

## Abort Conditions

Abort the future manual validation and roll back immediately if any of these exact abort conditions occur:

- `production context detected`
- `plaintext secret rendered`
- `missing reports DB secret file`
- `reports readiness failure`
- `reports API smoke failure`
- `cross-tenant data visibility`
- `external contract regression`

## External Contract Boundary

No public route, external AI/service-client contract, connector contract, Redis stream name, mTLS route, tenant semantic, NATS behavior, or service mesh behavior may change during this validation.

External AI and connector clients must continue using documented public machine-ingress, mTLS, and Redis contracts. They must not call internal Nest TCP services or depend on service database names.

## Evidence Template

The canonical evidence template is:

```text
artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json
```

Both evidence templates must include `approvedRunbookSections`, `requiredApprovalFields`, `requiredEvidenceFields`, and `abortConditions` exactly as approved for Phase 3G.

The compatibility evidence template path is:

```text
artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json
```

See also [DB Opt-In Expansion Gate](./db-opt-in-expansion-gate.md).

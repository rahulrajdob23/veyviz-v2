# Product Readiness Final Verification

## Scope

- Branch: `codex/product-readiness-integration`
- Base: `origin/codex/full-architecture-integration`
- Source HEAD before final verification commit: `dca6b8d85f7b5b161290df065a9bff97ecc360b3`
- Base SHA: `c04a514ebb53444d3f6b731314027352d6804b01`
- Divergence before final verification commit: `0 behind / 6 ahead`
- Environment targeted: source, mock-browser, Helm render, Cloud Build config, and Terraform validation only.
- Deployment run: no.

No production, staging, or UAT deployment was executed. No Cloud Build submit,
Terraform apply, Helm upgrade/install, direct `kubectl` mutation, manual Docker
build/push, Secret Manager edit, database migration, or live data mutation was
run.

## Product Fix Summary

- API Gateway LPR read/measurement routing preserves the `analytics.*`
  compatibility contract. `lpr_gate` AI-rule measurements now route to
  `analytics.ai_rule_measurements.ingest` instead of a native `lpr.*` command.
- Native LPR mirroring remains best-effort and non-authoritative. A native
  mirror failure logs a warning and does not fail canonical analytics-owned
  HTTP LPR ingestion/sessionization.
- The direct LPR traffic-switch evidence package is parked as not switched:
  `lprTrafficSwitched=false`, `apiGatewayRoutesUpdated=false`,
  `lprServiceTargetUsed=false`, and `lprPrivateDbUsed=false`.
- The Analytics queue card copy now matches selected-range behavior:
  `Queue breaches in selected range`.
- Helm shared and premium values now provide the required
  `phase12k-proof-tenant-id` runtime placeholder value.
- Deployment-readiness docs now reflect the current 22-image Cloud Build
  inventory and the remaining immutable digest requirement.

## Verification Run

### Source and API

- `node node_modules\jest\bin\jest.js --runTestsByPath src\api\topology\ai-rule-measurements.service.spec.ts --runInBand`
  - Passed: 5 tests.
- `node node_modules\jest\bin\jest.js --runTestsByPath src\services\analytics.service.spec.ts --runInBand --testNamePattern "native read-model mirror fails|mirrors accepted Redis LNPR compatibility events|ingests topology-validated queue measurements|records LPR visit decisions|routes LPR gate measurements"`
  - Passed: 5 tests.
- `node node_modules\jest\bin\jest.js --runTestsByPath src\services\operations-ledger.service.spec.ts --runInBand --testNamePattern "LPR visit decision|decision"`
  - Passed: 1 test.
- `node node_modules\jest\bin\jest.js --runTestsByPath src\api\topology\ai-rule-measurements.service.spec.ts src\api\analytics\analytics.service.spec.ts --runInBand --testNamePattern "LPR|native LPR|analytics compatibility|LPR gate|queue breach"`
  - Passed: 7 tests.
- `node node_modules\jest\bin\jest.js --runTestsByPath src\health\lpr-health.controller.spec.ts --runInBand --testNamePattern "preserving deferred optional warnings"`
  - Passed.

### Architecture Guardrails

- `node tools\architecture\check-phase-11g-direct-lpr-traffic-switch.mjs`
  - Passed.
- `node tools\architecture\check-phase-11g-r-authenticated-lpr-public-smoke.mjs`
  - Passed.
- `node tools\architecture\check-phase-11g-r2-authenticated-lpr-public-smoke.mjs`
  - Passed.
- `node tools\architecture\check-phase-8s-final-production-onboarding-gate.mjs`
  - Passed.
- `node --test tools\architecture\check-phase-11g-direct-lpr-traffic-switch.test.mjs tools\architecture\check-phase-11g-r-authenticated-lpr-public-smoke.test.mjs tools\architecture\check-phase-11g-r2-authenticated-lpr-public-smoke.test.mjs tools\architecture\check-phase-8s-final-production-onboarding-gate.test.mjs`
  - Passed: 23 tests.

### Web and Browser

- `node node_modules\next\dist\bin\next build`
  - Passed for `apps/web`.
  - Warnings only: local `next-intl` cache dependency, Node `DEP0169`, and auth Redis unavailable during static generation.
- `node node_modules\eslint\bin\eslint.js 'app/[locale]/analytics/page.tsx' tests/e2e/analytics-queue-breaches.spec.ts`
  - Passed with exit code 0.
  - Warning only: ESLint pages-directory warning from this app layout.
- `node apps\web\node_modules\@playwright\test\cli.js test --config apps\web\playwright.config.ts analytics-queue-breaches.spec.ts --project=chromium`
  - Passed: 1 Chromium mock-data test.

Chrome plugin status: Chrome plugin package not present; Chromium UI proof was
used instead. Repository inspection found browser/test harness support for
external `E2E_CHROME_EXTENSION_PATH`, but no committed WebExtension or Chrome
extension package.

### Build

- `node node_modules\typescript\bin\tsc -p libs\contracts\tsconfig.build.json`
  - Passed.
- `node node_modules\typescript\bin\tsc -p libs\internal-rpc\tsconfig.build.json`
  - Passed.
- `node node_modules\typescript\bin\tsc -p libs\shared\tsconfig.build.json`
  - Passed.
- `node node_modules\@nestjs\cli\bin\nest.js build` in `services/api-gateway`
  - Passed.
- `node node_modules\@nestjs\cli\bin\nest.js build` in `services/analytics`
  - Passed.

### Cloud Build

- `node tools\deploy\validate-cloudbuild-images.mjs cloudbuild.images.yaml`
  - Passed: 22 images.
- `node --test tools\deploy\validate-cloudbuild-images.test.mjs`
  - Passed: 4 tests.

No Cloud Build submit/build was run, so there are no build IDs, image digests,
SBOMs, provenance attestations, scans, or signing evidence from this session.

### Helm

- Premium and shared runtime validation passed.
- Premium and shared `--reject-placeholders` validation passed after the
  `phase12k-proof-tenant-id` values were supplied.
- `helm lint` passed for premium and shared values.
- `helm template` passed for premium and shared values.
- `node --test tools\deploy\generate-helm-image-values.test.mjs`
  - Passed: 2 tests.

Strict `--require-digests` production validation was not made green because this
session did not run Cloud Build and therefore did not generate approved
immutable digest values. That is the expected pre-deploy gate, not a source-code
failure.

### Terraform

- `node tools\deploy\validate-terraform-prod.mjs`
  - Passed: `OK terraform prod validation`.

`terraform plan` was not completed because the production environment requires
the configured GCS backend/remote state. Backend-disabled initialization
succeeded, but plan still required the configured backend. No backend, state, or
infra mutation was attempted without explicit deployment approval.

## Tests Not Run

- Live production smoke, protected-route matrix, and post-deploy health checks:
  skipped because no deployment was approved or executed.
- Cloud Build submit/build and image digest capture: skipped because deployment
  approval was not given.
- Terraform apply and Helm upgrade/install: skipped by user instruction.
- Full Chrome extension test: skipped because no Chrome plugin package is
  present in the repo.
- Full `pnpm --filter ... build` path: local `pnpm` attempted install/ignored
  build-script handling in this worktree. Equivalent TypeScript/Nest builds were
  run directly against the local workspace.

## Confirmations

- API Gateway LPR read paths remain `analytics.*` compatibility reads.
- Native LPR mirror is non-authoritative and best-effort in this phase.
- No direct `kubectl apply/edit/patch/delete` mutation was run.
- No manual Docker build/push was run.
- No unapproved DB migration or index was added.
- No live data mutation script was run.
- No deployment was run.

## Remaining Caveats

- Production-ready deployment still requires approved Cloud Build execution,
  generated image digests, digest-pinned Helm values, and a passing strict
  production digest gate.
- Terraform production plan needs the approved backend/remote state context.
- Live product proof cannot be claimed until Cloud Build, Terraform/Helm rollout
  approval, release convergence, and post-deploy checks complete.
- The observed live `app.veyviz.com/en` `Legal acceptance required` / `401`
  issue was not caused by this branch in this session because no deployment was
  performed.

## Rollback Notes

- No live rollback is required for this session because no live environment was
  changed.
- If the source commit must be backed out, revert the final Git commit on
  `codex/product-readiness-integration`.
- If this branch is later deployed through approved paths and needs rollback,
  use the previous Helm release revision and previous Cloud Build image digest
  values. Do not use direct `kubectl` mutation for rollback.

# Phase 12I AI / Service-Client / mTLS Validation

## Objective

Validate the external AI ingest, service-client registry, certificate lifecycle, mTLS contract, tenant scoping, application ingest response, LPR materialization, UI visibility, and audit/metrics/trace proof in the pre-onboarding production-candidate environment.

## Result

12I runtime proof is complete.

Final readiness is still blocked by cross-phase gates: 12N Terraform applied-state reconciliation, 12K runtime dispatch/replay/projection closure, 12L broader observability closure, 12M final regression, and 12Z final gate.

Current statuses:

- `statusClass=runtime-proof`
- `liveProofPassed=true`
- `externalAiIngestValidated=runtime-proof`
- `serviceClientRegistryValidated=runtime-proof`
- `serviceClientCertificateLifecycleValidated=runtime-proof`
- `mtlsContractValidated=runtime-proof`
- `tenantScopingValidated=runtime-proof`
- `productionReady=false`

## Runtime Proof

The proof uses the intended separate service-client mTLS edge:

`ingest.veyviz.com -> 34.128.157.9 -> veyviz-qa-ingest-https -> veyviz-qa-ingest-mtls -> veyviz-qa-ingest-api-core -> api-gateway -> topology/lpr/analytics`

Evidence recorded in the artifact:

- DNS resolves `ingest.veyviz.com` to `34.128.157.9`.
- `34.128.157.9` is the QA ingest global static IP.
- GCP forwarding rule `veyviz-qa-ingest-https` is attached and belongs to the QA ingest path.
- The public ingest edge requires client certificates with invalid clients rejected.
- A no-client-cert rejection passed.
- A synthetic tenant A service-client was created through the real Veyviz flow.
- A real tenant-scoped client certificate was issued and used from ignored temp files.
- The synthetic external AI harness sent a metadata-only non-customer payload.
- tenant A positive app JSON response passed.
- tenant B negative isolation passed.
- LPR read-model materialization passed.
- Browser UI visibility for the synthetic plate row passed.
- Audit/metrics/trace evidence was observed for the 12I app path.
- No certs, private keys, tokens, cookies, storage states, secret values, or raw payloads were printed or committed.

## Applied Source

Helm release `veyviz-qa` revision 67 is deployed in namespace `veyviz-qa`.

Helm release `veyviz-qa-runtime-patch` revision 9 is deployed in namespace `veyviz-qa`.

Applied digests recorded in the artifact:

- API Gateway: `sha256:bfc35fda975e258d08a99c9bd6be41ec2b0d687eed92e0bb35940667fce1aee2`
- Topology service: `sha256:3fcff7ca4b3a5ba07417979fbfad1196073861ed2100b0d3b4a6a4b2a262f5f9`
- Analytics service: `sha256:f513ae7addc2c41cc0c2f08901f1252253b35029fd7dfe4cb78366d5aa7c7464`
- LPR service: `sha256:ebcca313fda18257b5800331fb8a7f5ffe2b71899bef9bb6d1b6c7e59c1b9d70`

Source-backed fixes in this slice:

- API Gateway reads the internal service token from `INTERNAL_SERVICE_TOKEN_FILE` when the env value is not set.
- Topology enriches accepted AI measurement events with camera registry context.
- Shared AI measurement contracts allow the camera context fields.
- Analytics accepts enriched measurement context.
- LPR write controller injects the recognition materializer and materializes the LPR read model.
- QA Helm values pin the proven workload digests.

## Terraform / Helm Reconciliation

12I uses Terraform/Helm-backed source and applied Helm proof, but final 12Z still waits on broad 12N Terraform reconciliation.

Current 12N carry-forward truth:

- Terraform backend is `gs://veyviz-tfstate-veyviz-qa`, prefix `preonboarding/premium-cell`.
- Terraform init works.
- Existing live resources have been imported in part.
- The latest plan still is not safe for broad apply until remaining creates/updates are classified and controlled.
- `qaTerraformPlanSafeToApply=false`.

This does not invalidate 12I runtime proof. It blocks final production readiness.

## Reconciliation Table

| Item                                      | old/prod Terraform/Helm present? | current QA/preonboarding source present? | live veyviz-qa present? | applied/proven? | remaining action                                                            |
| ----------------------------------------- | -------------------------------- | ---------------------------------------- | ----------------------- | --------------- | --------------------------------------------------------------------------- |
| service-client CA secret source           | true                             | true                                     | true                    | partial         | Full final recovery remains tracked by 12N.                                 |
| ingest.veyviz.com DNS                     | unknown                          | true                                     | true                    | true            | Complete for 12I; final Terraform state reconciliation remains in 12N.      |
| ingest.veyviz.com managed certificate     | unknown                          | true                                     | true                    | true            | Complete for 12I; final Terraform state reconciliation remains in 12N.      |
| public mTLS ingest ingress/service route  | unknown                          | true                                     | true                    | true            | Complete for 12I via separate GCP mTLS edge and Helm-backed runtime path.   |
| synthetic external AI ingest app contract | unknown                          | true                                     | true                    | true            | Complete for 12I with synthetic service-client harness.                     |
| ingest audit metrics trace evidence       | unknown                          | not-applicable                           | true                    | true            | Complete for 12I app-path proof; 12L retains broader observability closure. |

## Remaining Final-Gate Blockers

12I itself is no longer the blocker.

Remaining blockers:

- 12N: Terraform import/apply reconciliation must reach a safe non-destructive plan and applied-state proof.
- 12K: runtime dispatch/replay/projection rebuild proof is still partial.
- 12L: broader runtime metrics scrape, alert evaluation, trace/correlation, log safety, and runbook proof is still partial.
- 12M: final regression waits for 12N, 12K, and 12L.
- 12Z: final production architecture gate waits for 12M.

## Safety

- `privateKeysCommitted=false`
- `secretValuesPrinted=false`
- `secretValuesDecoded=false`
- `tokensPrinted=false`
- `storageStatesCommitted=false`
- `tenantSemanticShortcutAdded=false`
- `authDisabled=false`
- `productionReady=false`

## Validation

- `node --test tools/architecture/check-phase-12i-ai-service-client-mtls-validation.test.mjs`
- `node tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs`
- `node tools/architecture/phase-12i-synthetic-external-ai-ingest-harness.mjs --dry-run`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium --reporter=line`
- `pnpm --filter @veyviz/web run test -- lib/calibration/advanced-ai-rule-contract.spec.ts --runInBand`
- `pnpm --filter @veyviz/analytics run test -- analytics.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/lpr run test -- lpr-write.controller.spec.ts --runInBand`
- `pnpm --filter @veyviz/lpr run test -- lpr-recognition-materializer.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/api-gateway run test -- ai-rule-measurements.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/topology run test -- ai-rule-criteria.service.spec.ts --runInBand`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

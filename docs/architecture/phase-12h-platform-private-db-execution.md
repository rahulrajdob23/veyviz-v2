# Phase 12H Platform Private DB Execution

## Objective

Execute and record private DB ownership evidence for the remaining platform split surfaces: policy-audit, device-identity, and runtime-config.

## Result

This phase is now a runtime-proof pass for platform private DB ownership:

- `policy-audit-service` private DB execution: `pass`
- `runtime-config` private DB execution: `pass` carried forward from 12J
- `device-identity` service package: `pass`
- `device-identity` private DB execution: `pass`

## Policy Audit

Policy-audit is live in `veyviz-qa` as a private `ClusterIP` service.

- DB target: `veyviz_policy_audit`
- App principal: `veyviz_policy_audit_app`
- Kubernetes Secret: `policy-audit-private-db`
- Secret keys observed by name only: `POLICY_AUDIT_DB_URL`, `POLICY_AUDIT_DB_PASSWORD`
- Image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/policy-audit-service@sha256:8d0446097ed3b6855b6244b62197e84e575bf59ccce9217f98f89dd34e5a1922`
- Service type: `ClusterIP`
- Health: live `pass`, ready `pass`, deep `pass`
- Traffic switched: `true`

No secret values, DB URLs, raw logs, raw tenant payloads, cookies, tokens, or storage states were printed or committed.

## Runtime Config

Runtime-config private DB execution remains `pass` from 12J:

- DB target: `veyviz_runtime_config`
- App principal: `veyviz_runtime_config_app`
- Controller health: `pass`
- Active target workload mutation: `false`

## Device Identity

Device-identity now has a workspace service package at `services/device-identity`.

- Package: `@veyviz/device-identity`
- Dockerfile: `services/device-identity/Dockerfile`
- Image build source: `ready`
- Local no-push image build: `pass`
- Local no-push image tag: `veyviz-local/device-identity-service:codex-source-check`
- Registry push: `true`
- QA image tag: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres`
- Immutable digest captured: `true`
- QA image digest: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a`
- Live rollout image tag: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres`
- Live rollout digest: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a`
- GKE Secret Manager CSI add-on: `enabled`
- CSI driver: `secrets-store-gke.csi.k8s.io`
- SecretProviderClass provider: `gke`
- ServiceAccount: `device-identity-service`
- Internal HTTP PKI secret: `internal-http-pki`
- SecretProviderClass mount: `pass`, mounted objects `3`
- Deployment readiness: `pass`
- Health surface: live `pass`, ready `pass`, deep `warn`
- Command surface recorded: device identity and service-client runtime command names
- DB target: `veyviz_device_identity`
- DB provider target: `postgresql`
- App principal target: `veyviz_device_identity_app`
- Kubernetes Secret target: `device-identity-private-db`
- Source DB probe: `runtime-proof`, `runtime-read-write-owner-proof`
- Source env contract: `DEVICE_IDENTITY_DB_URL_FILE`, `DEVICE_IDENTITY_DB_PASSWORD_FILE`, `DEVICE_IDENTITY_DB_NAME`, `DEVICE_IDENTITY_DB_USER`
- Terraform Secret Manager sources: `veyviz-prod-premium-cell-device-identity-db-url`, `veyviz-prod-premium-cell-device-identity-db-password`
- Helm/Kustomize workload source: `device-identity-service`
- Helm SecretProviderClass source: `device-identity-service-secret-manager-placeholder`
- Runtime bundles regenerated: default and cost-cell

Live preflight no longer blocks the pod rollout:

- `secretproviderclasses.secrets-store.csi.x-k8s.io` CRD: present
- `externalsecrets.external-secrets.io` CRD: missing
- `serviceaccount/device-identity-service`: present
- `secret/internal-http-pki`: present

Device-identity private DB ownership now passes in `veyviz-qa`.

Live TCP health returned ready `pass` with `device-identity.private-db-runtime` reason `private-db-runtime-read-write-owner-proof`. Deep health remains `warn` only because `device-identity.mtls-contract` remains deferred to 12I.

This phase does not change device mTLS behavior, service-client contracts, runtime-config behavior, tenant semantics, or production readiness.

## Safety

- `secretValuesPrinted=false`
- `secretValuesDecoded=false`
- `tenantPayloadsCommitted=false`
- `storageStatesCommitted=false`
- `deviceMtlsBehaviorChanged=false`
- `serviceClientContractChanged=false`
- `runtimeConfigBehaviorChanged=false`
- `productionReady=false`

## Rollback

```powershell
kubectl rollout undo deployment/device-identity-service -n veyviz-qa || true
kubectl delete deployment/device-identity-service service/device-identity-service serviceaccount/device-identity-service secretproviderclass/device-identity-service-secret-manager-placeholder -n veyviz-qa --ignore-not-found
gcloud container clusters update veyviz-qa-gke-asia-south1 --region asia-south1 --project veyviz-qa --no-enable-secret-manager
kubectl rollout undo deployment/policy-audit-service -n veyviz-qa || true
kubectl delete deployment/policy-audit-service service/policy-audit-service -n veyviz-qa --ignore-not-found
```

Do not delete the policy-audit DB, DB user, Kubernetes Secret, device-identity Secret Manager versions, or any retained Secret Manager versions during normal rollback without a separate data-retention approval.

## Validation

- `node --test tools/architecture/check-phase-12h-platform-private-db-execution.test.mjs`
- `node tools/architecture/check-phase-12h-platform-private-db-execution.mjs`
- `pnpm --filter @veyviz/device-identity run test`
- `pnpm --filter @veyviz/device-identity run build`
- `docker build -f services/device-identity/Dockerfile -t veyviz-local/device-identity-service:codex-source-check .`
- `docker build -f services/device-identity/Dockerfile -t asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres .`
- `docker push asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres`
- `gcloud artifacts docker images describe asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres --format="value(image_summary.digest)"`
- `gcloud container clusters update veyviz-qa-gke-asia-south1 --region asia-south1 --project veyviz-qa --enable-secret-manager --enable-secret-manager-rotation --secret-manager-rotation-interval=120s`
- `kubectl get crd secretproviderclasses.secrets-store.csi.x-k8s.io secretproviderclasspodstatuses.secrets-store.csi.x-k8s.io`
- `kubectl -n veyviz-qa get serviceaccount device-identity-service`
- `kubectl -n veyviz-qa get secret internal-http-pki`
- `kubectl -n veyviz-qa rollout status deployment/device-identity-service --timeout=300s`
- `kubectl -n veyviz-qa get secretproviderclasspodstatus`
- `kubectl -n veyviz-qa exec <device-identity-pod> -- node -e <health-command-smoke>`
- `node tools/k8s/validate-image-inventory.mjs`
- `node tools/k8s/validate-image-build-readiness.mjs`
- `node tools/k8s/validate-all-kustomize.mjs`
- `node tools/k8s/validate-service-pack-catalog.mjs`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

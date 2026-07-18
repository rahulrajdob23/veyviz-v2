# TPC Deployment Blocker Unlock Proof

## Decision

`PARTIAL_PASS`

Two apply-blocking deployment preconditions are now cleared:

- Provider credential Secret Manager payload versions are operator-owned, not Terraform-owned.
- Support images are digest-pinned in the live Helm overlay.

This does not claim production GO. It only removes the two deployment blockers that prevented the next Cloud Build/Terraform/Helm lane.

## Provider Secret Ownership

Operator-owned provider payload secrets:

- `vevyiz-tenants-premium-cell-alerts-smtp-password`
- `vevyiz-tenants-premium-cell-alerts-twilio-auth-token`
- `vevyiz-tenants-premium-cell-reports-smtp-pass`
- `vevyiz-tenants-premium-cell-reports-smtp-user`

Terraform still owns:

- Secret Manager secret shells.
- Secret accessor IAM bindings.

Terraform no longer owns:

- Provider credential payload versions.
- Provider credential random password state.

State cleanup completed with `terraform state rm` for the four provider secret-version resources and three old generated random-password resources. This removed Terraform ownership only; it did not delete live Secret Manager secrets or versions.

## Support Image Digest Pinning

Pinned support images in `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`:

- `haproxy`
- `clamav`
- `cloud-sql-proxy`
- `coturn`
- `mediamtx`
- `mongodb`
- `vernemq`
- `kubectl`

Digest source: read-only manifest metadata inspection. No local image build or push was run.

## Validation

Commands passed:

```text
terraform init "-backend-config=backend-vevyiz-tenants.hcl"
terraform validate
terraform plan "-var-file=../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json" "-out=tpc-secret-owner.plan"
terraform show -json tpc-secret-owner.plan
node tools/deploy/validate-helm-runtime-chart.mjs -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --require-digests
helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml
git diff --check
```

Terraform plan summary:

```json
{
  "changeCount": 0,
  "changes": []
}
```

## Remaining Deployment Work

Cloud Build, Terraform apply, Helm upgrade/install, rollout convergence, rollback proof, and live UAT still remain. This proof only clears the two previously blocking deployment preconditions.

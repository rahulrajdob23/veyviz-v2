# Proof And Recovery

## Required Run Artifacts

Keep only safe evidence under `artifacts/deploy/veyviz-product-greenfield/<RunId>/`:

- `release-run.json`
- redacted `bootstrap-state.plan.txt`, `foundation-no-edge.plan.txt`, and `edge.plan.txt`
- plan metadata JSON containing plan digest, source commit, config digest, and mode
- `cloudbuild-first-party.json` and `cloudbuild-external.json`
- `external-image-evidence.json`
- `image-signing-manifest.json`
- `image-signing-builds/*.json`
- `image-signing-summary.json`
- non-sensitive Terraform Helm/Tailscale runtime outputs
- generated runtime and digest-pinned Helm overlays
- `dns-handoff.json`
- `certificate-status-proof.json`

Keep binary Terraform plans outside Git. Keep rendered manifests containing generated PKI only in the OS temporary directory and delete them after validation.

## Runtime Acceptance

Record commands and results for:

- Terraform state/backend and final no-unintended-change plan;
- Cloud Build build IDs and immutable image digests;
- signature, SBOM, provenance, and verification success;
- Helm release status/history and every workload's desired/ready count;
- Mongo auth phase, explicit NetworkPolicy clients, authority proof, backup/readback;
- Runtime Config generation/targets/status and MQTT subscriptions;
- Tailscale operator/proxy readiness and scoped tags;
- public health, login, authenticated tenant discovery, owner API/UI flows, and tenant-negative tests;
- private media proxy and signed-URL leak checks;
- provider message/request IDs for enabled providers;
- observability, rollback, and restore/readback proof.

Healthy pods prove convergence only. They do not prove business acceptance.

## Stop Conditions

Stop the train and emit an exact blocker when:

- the active account/project, source commit, or config digest differs;
- a Terraform plan digest or saved plan differs from approval metadata;
- operator secret input is missing, unknown, placeholder, or would be printed;
- Cloud Build uses an ambient source bucket/service account;
- any image lacks a digest, signature, SBOM, provenance, or verification;
- Helm needs a direct Kubernetes mutation to converge;
- Mongo cannot complete bootstrap -> enforced promotion;
- Runtime Config lacks targets/status or MQTT requires wildcard access;
- DNS does not match Terraform outputs or certificates are not active;
- tenant isolation, provider acceptance, backup/restore, or rollback proof fails.

Do not relabel a blocked gate as passed. State owner, evidence, and next action.

## Rollback

### Terraform

Do not use destroy as rollback. Prepare a new reviewed plan that restores the previous committed configuration. Preserve state, buckets, generated credentials, and deletion-protected data.

### Helm

Use the approved Helm path only:

```powershell
helm rollback veyviz-product <reviewed-revision> `
  --namespace veyviz-product --wait --timeout 30m
```

Validate the target revision first. After rollback, prove workload convergence, Mongo authority, Runtime Config ownership, tenant isolation, and the affected business flow.

### Edge And DNS

On Edge failure, leave DNS unchanged. On DNS mismatch, reconcile Terraform outputs and external records. Never patch certificate or ingress objects.

## Final Decision

Issue `GO` only when every required current-path gate is true. Otherwise issue `NO_GO` with exact blocker ID, owner, evidence, and next action. Mock-only evidence cannot satisfy production provider, restore, stream, or external receiver gates.

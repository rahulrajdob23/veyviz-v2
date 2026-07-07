# GKE WIF And Secret Manager Command Plan

This Lane 6 plan is non-mutating.

No IAM binding, Secret Manager secret, secret version, GKE cluster, Kubernetes resource, DNS record, bucket, database, registry, Terraform state, or workload deployment is created by this lane.

The command generator emits placeholder command text only:

```powershell
node tools/gke/generate-wif-secret-manager-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
```

`--mode execute` is refused in this lane.

## Purpose

Lane 6 creates a reviewable Workload Identity and Secret Manager command plan. It requires the Lane 3 operator input validator before any command text is emitted and keeps all operator-owned values as placeholders.

The generated output states checked, skipped, and blocked counts and repeats that plan output is not authorization to execute.

## Command Categories

The generator emits command text for:

- Kubernetes ServiceAccount to Google ServiceAccount mapping.
- Workload Identity IAM binding templates.
- Secret Manager secret creation placeholders.
- Secret Manager IAM access placeholders.
- External Secrets and SecretProviderClass prerequisite checks.
- Per-service secret inventory for platform-core, alerts, external-ingest, watchlist, analytics/LNPR, recordings, forensics, reports, live-video/media, and runtime-config-controller.

## Security Boundaries

The plan distinguishes:

- Cloud access via WIF, which maps Kubernetes ServiceAccounts to operator-owned Google ServiceAccounts.
- Actual app secrets via Secret Manager, where values stay outside Git and are delivered by CSI file mount or approved External Secrets sync.
- Forbidden service-account JSON keys, private keys, credential-bearing URIs, and literal secret values in Git.

## Placeholder Safety

Generated text uses placeholders such as:

```text
<GCP_PROJECT_ID>
<K8S_NAMESPACE>
<KSA_NAME>
<GSA_EMAIL>
<SECRET_NAME>
<ENVIRONMENT_NAME>
<CELL_OR_TIER>
<WORKLOAD_NAME>
```

Real project IDs, service-account emails, Secret Manager resource IDs, DNS names, bucket names, secret values, private keys, and credentials must remain outside Git.

## Validation

Run:

```powershell
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/generate-wif-secret-manager-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node --test tools/gke/generate-wif-secret-manager-commands.test.mjs
git diff --check
```

Then scan changed files for real project IDs, service-account emails, credential values, private keys, DNS names, bucket names, Secret Manager resource IDs, and secret values. Placeholder resource shapes and role names are command-plan references, not committed credentials.

## Blocked Before Real WIF Or Secret Manager Execution

Real WIF and Secret Manager execution remains blocked until:

- an operator supplies approved input YAML outside Git
- KSA to GSA mappings are reviewed per namespace and workload
- GSA names and IAM scopes are approved without using service-account JSON keys
- Secret Manager names, replication posture, labels, and version rollout owners are approved
- Secret Manager IAM is scoped per secret or per reviewed prefix
- Cloud SQL, GCS, Secret Manager, and optional service-specific roles are approved separately
- External Secrets and SecretProviderClass CRDs/controllers are installed and reviewed
- generated Kubernetes Secrets carry backup-exclusion labels when sync is required
- a separate execute lane is explicitly approved

# GKE Bootstrap Command Plan

This Lane 5 plan is non-mutating.

No GKE cluster, node pool, IAM binding, Secret Manager secret, DNS record, bucket, database, registry, Terraform state, Kubernetes resource, or workload deployment is created by this lane.

The command generator emits placeholder command text only:

```powershell
node tools/gke/generate-gke-bootstrap-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
```

`--mode execute` is refused in this lane.

## Purpose

Lane 5 turns the greenfield bootstrap runbook into a reviewable command plan. It keeps all operator-owned values as placeholders and requires the Lane 3 operator input validator before any command text is emitted.

The generated output states checked, skipped, and blocked counts and repeats that plan output is not authorization to execute.

## Command Categories

The generator emits command text for:

- Artifact Registry prerequisite checks.
- GKE Standard regional cluster creation with private nodes and authorized-network placeholders.
- Node pool command plans for `apps-shared`, `media-edge`, and optional `batch-optional`.
- `kubectl` context setup checks.
- Namespace and foundation render validation.
- Secret Manager and Workload Identity prerequisite placeholders.
- cert-manager and public/private ingress prerequisite placeholders.
- Velero prerequisite placeholders.

## Placeholder Safety

Generated text uses placeholders such as:

```text
<GCP_PROJECT_ID>
<GCP_REGION>
<GKE_CLUSTER_NAME>
<CONTROL_PLANE_CIDR>
<AUTHORIZED_NETWORKS_CIDR>
<ARTIFACT_REGISTRY_REPOSITORY>
<GSA_EMAIL>
<SECRET_NAME>
<GCS_VELERO_BUCKET>
```

Real project IDs, regions, registry hosts, DNS names, service-account emails, bucket names, secret values, private keys, and credentials must remain outside Git.

## Validation

Run:

```powershell
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/generate-gke-bootstrap-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node --test tools/gke/generate-gke-bootstrap-commands.test.mjs
node tools/k8s/validate-all-kustomize.mjs
git diff --check
```

Then scan changed files for real project IDs, registry hosts, credentials, service-account keys, private keys, DNS names, bucket names, and secret values. Cloud API service-name literals and placeholder workload-pool shapes are command-plan references, not committed credentials.

## Blocked Before Real Bootstrap

Real GKE bootstrap remains blocked until:

- an operator supplies approved input YAML outside Git
- the GCP project, region, VPC, subnet, secondary ranges, and control-plane CIDR are approved
- private cluster and authorized-network values are approved
- Artifact Registry project, location, and repository are approved
- WIF, Secret Manager, cert-manager, ingress, Velero, database, Redis, Mongo, and GCS owners approve their inputs
- image publish, signing, scan, provenance, and digest evidence exists for real workloads
- a separate execute lane is explicitly approved

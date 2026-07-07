# QA GKE Create Command Resolution

## Phase

Phase 3K-T-PLAN resolves the GKE Autopilot create command syntax conflict found in Phase 3K-S. This is a plan-only command-resolution gate.

## Context

- Project id: `veyviz-qa`
- Project number: `283484529137`
- Active account: `quadbridgeltd@gmail.com`
- Active project: `veyviz-qa`
- Future cluster: `veyviz-qa-gke-asia-south1`
- Future region: `asia-south1`
- Future network: `veyviz-qa-vpc`
- Future subnet: `veyviz-qa-gke-subnet`
- Future node service account: `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`
- Plan-only status: true

No GKE cluster was created.

No cluster credentials were fetched.

No Kubernetes resource was created.

Cluster creation is not approved by this phase.

Cost approval is still required.

Operator approval is still required.

## Why Phase 3K-S Required Review

Phase 3K-S recorded a future create command that combined `--subnetwork=veyviz-qa-gke-subnet` with explicit secondary range flags. The read-only help check showed the secondary range flags exist, but also warned that the cluster secondary range flag cannot be used with the subnetwork option.

This phase resolves that conflict before any cost-bearing cluster creation phase.

## Local Help Findings

Read-only command reviewed: `gcloud container clusters create-auto --help`

Observed findings:

- `--cluster-secondary-range-name` is present.
- `--services-secondary-range-name` is present.
- `--subnetwork` is present.
- `--network` is present.
- `--service-account` is present.
- `--release-channel` is present.
- The help warning for combining cluster secondary range selection with subnetwork selection is present.

## Candidate A Analysis

Status: blocked.

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --cluster-secondary-range-name=veyviz-qa-gke-pods --services-secondary-range-name=veyviz-qa-gke-services`

Reason: the command combines the explicit subnetwork with explicit secondary range flags. Local help warns that this combination is incompatible.

## Candidate B Analysis

Status: recommended.

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`

Reason: the selected subnetwork already contains the planned pod and service secondary ranges:

- `veyviz-qa-gke-pods=10.52.0.0/16`
- `veyviz-qa-gke-services=10.53.0.0/20`

The local help exposes all required Candidate B flags and the incompatible secondary range flags are absent from the resolved command.

## Candidate C Analysis

Status: blocked.

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --cluster-secondary-range-name=veyviz-qa-gke-pods --services-secondary-range-name=veyviz-qa-gke-services`

Reason: without an explicit subnetwork, subnet selection is ambiguous. This plan requires the future cluster to use `veyviz-qa-gke-subnet`.

## Selected Decision

Decision: `resolved-command-selected`

Resolved future command:

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`

This command does not include `--cluster-secondary-range-name` or `--services-secondary-range-name`.

The next execution phase must still re-check the active account, active project, zero-cluster state, network, subnet, node service account, node IAM, operator approval, and cost approval immediately before execution.

## Tenant And External Contract Boundary

DB isolation does not replace tenant authorization.

Tenant authorization remains unchanged.

No external AI/service-client/mTLS/Redis contract change.

No public route, Redis stream name, mTLS route, tenant/cell/service-client/connector/camera/agent/zone/site semantic, NATS adoption, or service mesh adoption is introduced by this phase.

## Phase 3K-U-STD Supersession

After this command-resolution phase, the operator explicitly authorized QA Standard GKE infrastructure execution and rejected Autopilot for the QA cluster. Phase 3K-U-STD therefore supersedes the previous Autopilot-only execution path with the Standard GKE cluster `veyviz-qa-gke-asia-south1`.

The Standard execution created the cluster, fetched the QA kube context, created the `veyviz-qa` namespace and approved Kubernetes ServiceAccounts, applied Workload Identity, and pushed the `reports` and `api-gateway` QA images. It did not deploy application workloads, create application Services, create Ingress, change production config, change service source, change external contracts, or alter tenant semantics.

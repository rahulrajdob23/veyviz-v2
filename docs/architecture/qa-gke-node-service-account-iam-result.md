# QA GKE Node Service Account IAM Result

## Phase

Phase 3K-Q granted only the approved minimal IAM bindings for the QA GKE node service account.

## Context

- Project id: `veyviz-qa`
- Project number: `283484529137`
- Active account: `quadbridgeltd@gmail.com`
- Active project: `veyviz-qa`
- Service account: `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`
- Repository: `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa`

## Approved IAM Result

| Scope                  | Role                                        | Existed before | Command executed | Exists after |
| ---------------------- | ------------------------------------------- | -------------- | ---------------- | ------------ |
| `project:veyviz-qa`    | `roles/container.defaultNodeServiceAccount` | no             | yes              | yes          |
| `repository:veyviz-qa` | `roles/artifactregistry.reader`             | no             | yes              | yes          |

## Mutation Boundary

Only the two approved IAM bindings were added.

No unexpected IAM binding was added.

No broad Owner or Editor grant was added.

No Secret Manager Admin grant was added.

No Secret Manager Secret Accessor grant was added.

No Artifact Registry Writer grant was added.

No service account was created.

No service account key was created.

User-managed key count after this phase is `0`.

No GKE cluster was created.

No cluster credentials were fetched.

No Kubernetes resource was created.

No deployment occurred.

No production config changed.

No service source changed.

## QA Readiness Summary

The QA GKE node identity now has the minimal project permission required for future GKE node usage and repository-scoped image-pull access for the QA Docker repository.

The project still has no QA GKE cluster. Cluster creation remains blocked until a later approved phase, and no Kubernetes context or workload was changed by this IAM step.

Phase 3K-S-PLAN later consumes this node IAM result as a prerequisite for the final pre-cluster gate.

## Tenant And External Contract Boundary

Tenant authorization remains unchanged.

No external contract changed.

No external AI/service-client/mTLS/Redis contract changed.

Reports DB opt-in expansion remains blocked beyond reports. This phase does not approve any additional service DB split, secret access, cluster creation, workload deployment, runtime cutover, public route change, Redis stream change, mTLS route change, tenant semantic change, NATS adoption, or service mesh adoption.

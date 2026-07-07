# QA GKE Node Service Account Creation Result

## Phase

Phase 3K-P created only the approved QA GKE node service account identity.

## Context

- Project id: `veyviz-qa`
- Project number: `283484529137`
- Active account: `quadbridgeltd@gmail.com`
- Active project: `veyviz-qa`
- Requested service account: `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`
- Service account id: `veyviz-qa-gke-node`
- Display name: `Veyviz QA GKE Node Service Account`

## Result

| Field                        | Value          |
| ---------------------------- | -------------- |
| Existed before               | no             |
| Create command executed      | yes            |
| Exists after                 | yes            |
| User-managed key count after | 0              |
| Project IAM etag before      | `BwZTc0g0vy0=` |
| Project IAM etag after       | `BwZTc0g0vy0=` |

## Mutation Boundary

No IAM binding changed.

No service account key was created.

No GKE cluster was created.

No cluster credentials were fetched.

No Kubernetes resource was created.

No deployment occurred.

No production config changed.

No service source changed.

No Secret Manager access was granted.

No Artifact Registry Writer was granted.

No Artifact Registry Reader was granted.

No container default node service account role was granted.

## QA Readiness Summary

The QA project now contains the dedicated GKE node service account `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`. It has no user-managed keys and no IAM grants from this phase.

The project still has no QA GKE cluster. The future cluster must not use the default Compute Engine service account, and the node identity still needs a later approved IAM phase before any cluster creation.

Phase 3K-Q later granted only the two approved minimal IAM bindings after this service account was created.

## Tenant And External Contract Boundary

Tenant authorization remains unchanged.

No external contract changed.

No external AI/service-client/mTLS/Redis contract changed.

Reports DB opt-in expansion remains blocked beyond reports. This phase does not approve any additional service DB split, runtime DB cutover, workload deployment, public route change, Redis stream change, mTLS route change, tenant semantic change, NATS adoption, or service mesh adoption.

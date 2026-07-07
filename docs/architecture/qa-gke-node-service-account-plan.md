# QA GKE Node Service Account Plan

## Phase

Phase 3K-O-PLAN creates a plan-only QA GKE node service account and IAM boundary for a future QA Autopilot cluster.

## Read-Only Context

- Project id: `veyviz-qa`
- Project number: `283484529137`
- Active account: `quadbridgeltd@gmail.com`
- Active project: `veyviz-qa`
- Future cluster: `veyviz-qa-gke-asia-south1`
- Future region: `asia-south1`
- Future network: `veyviz-qa-vpc`
- Future subnet: `veyviz-qa-gke-subnet`

## Plan-Only Status

- Plan only: true
- No service account was created.
- No IAM binding changed.
- No service account key was created.
- No GKE cluster was created.
- No cluster credentials were fetched.
- No Kubernetes resource was created.
- No deployment was performed.
- No production configuration changed.
- No service source changed.

## Planned GKE Node Service Account

| Field              | Value                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------- |
| Service account id | `veyviz-qa-gke-node`                                                                    |
| Email              | `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`                                  |
| Display name       | `Veyviz QA GKE Node Service Account`                                                    |
| Purpose            | Minimally privileged service account for future QA GKE Autopilot cluster infrastructure |
| Created            | false                                                                                   |

The future QA GKE cluster must use this custom node service account and must not use the default Compute Engine service account.

## Future IAM Plan

| Principal                                                             | Role                                        | Scope                                                             | Executed | Reason                                                                                                                                              |
| --------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serviceAccount:veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com` | `roles/container.defaultNodeServiceAccount` | `project:veyviz-qa`                                               | false    | Allow the future Autopilot cluster to use a minimally privileged custom node service account instead of the default Compute Engine service account. |
| `serviceAccount:veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com` | `roles/artifactregistry.reader`             | `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa` | false    | Allow future QA workloads to pull images from the QA Artifact Registry repository.                                                                  |

## Denied Rules

- Do not use default Compute Engine service account for the future GKE cluster.
- Do not use default Kubernetes ServiceAccount for app workloads.
- Do not grant Owner.
- Do not grant Editor.
- Do not grant Secret Manager Admin.
- Do not grant Secret Manager Secret Accessor to the GKE node service account.
- Do not grant Artifact Registry Writer to the GKE node service account.
- Do not create service account keys.
- Do not use production service accounts.
- Do not reuse production secrets.
- Do not reuse production service-client certificates.
- Do not reuse production Redis credentials.
- Do not reuse production DB credentials.

## Future Command References

```text
NOT EXECUTED: gcloud iam service-accounts create veyviz-qa-gke-node
NOT EXECUTED: gcloud projects add-iam-policy-binding veyviz-qa --member=serviceAccount:veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --role=roles/container.defaultNodeServiceAccount
NOT EXECUTED: gcloud artifacts repositories add-iam-policy-binding veyviz-qa --location=asia-south1 --member=serviceAccount:veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --role=roles/artifactregistry.reader
NOT EXECUTED: gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: gcloud container clusters get-credentials
NOT EXECUTED: kubectl apply
NOT EXECUTED: helm upgrade
NOT EXECUTED: terraform apply
```

## Tenant And External Contract Boundary

DB isolation does not replace tenant authorization.

No external AI/service-client/mTLS/Redis contract change.

No tenant, realm, cell, service-client, connector, camera, agent, zone, site, tenant catalog, or tenant authorization behavior changes.

Reports DB opt-in expansion remains blocked beyond reports. This GKE node service account plan does not approve any additional service DB split, secret access, cluster creation, workload deployment, or runtime cutover.

## Phase 3K-P Creation Follow-Up

Phase 3K-P created or verified the `veyviz-qa-gke-node` service account only. It did not grant IAM, create service account keys, create a GKE cluster, fetch cluster credentials, create Kubernetes resources, or deploy workloads.

## Phase 3K-Q IAM Follow-Up

Phase 3K-Q applied only the two approved IAM bindings for the QA GKE node service account: project-scoped `roles/container.defaultNodeServiceAccount` and repository-scoped `roles/artifactregistry.reader`. It did not create a cluster, fetch cluster credentials, create Kubernetes resources, create keys, or deploy workloads.

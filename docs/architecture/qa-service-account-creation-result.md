# QA Service Account Creation Result

## Status

| Field                     | Value                                             |
| ------------------------- | ------------------------------------------------- |
| Phase                     | 3K-D                                              |
| Project ID                | `veyviz-qa`                                       |
| Project number            | `283484529137`                                    |
| Active account            | `quadbridgeltd@gmail.com`                         |
| Active project before set | `veyviz-qa`                                       |
| Active project after set  | `veyviz-qa`                                       |
| Mutation scope            | `create-approved-qa-google-service-accounts-only` |
| Resource type created     | Google service account                            |

Phase 3K-D created only the five approved QA Google service accounts. No IAM binding changed.

No service account key was created.

No Kubernetes ServiceAccount was created.

No namespace was created.

No GKE cluster was created.

No Secret Manager secret was created.

No DB was created.

No image was built.

No image was pushed.

No deploy or apply occurred.

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No public route, Redis stream name, mTLS route, tenant, cell, service-client, connector, camera, agent, zone, or site semantic changed.

No NATS or service mesh was added.

## Requested Accounts

| Service account                                                   | Existed before | Create command executed | Exists after |
| ----------------------------------------------------------------- | -------------- | ----------------------- | ------------ |
| `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | no             | yes                     | yes          |
| `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | no             | yes                     | yes          |
| `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   | no             | yes                     | yes          |
| `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`       | no             | yes                     | yes          |
| `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | no             | yes                     | yes          |

No unexpected service account was created by this phase.

## IAM And Key Boundary

The project IAM policy etag was `BwZTcl-6VQk=` before and after the service account creation commands. Phase 3K-D did not add, remove, or alter any IAM binding.

Service account key creation was not performed. Future access must be granted through a separately approved IAM and Workload Identity phase, not through long-lived keys.

## Updated QA Readiness Summary

| Area                           | Current state after Phase 3K-D                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| GKE clusters                   | none                                                                                     |
| Artifact Registry repositories | one Docker repository: `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa` |
| Secret Manager entries         | none                                                                                     |
| Google service accounts        | default Compute service account plus the five approved QA service accounts               |
| Network                        | `default` auto-mode VPC                                                                  |
| Firewall                       | default ICMP, internal, RDP, and SSH ingress rules still exist                           |
| Reserved addresses             | none                                                                                     |
| kubectl context                | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`                   |

QA remains not ready for reports DB opt-in validation because there is no QA GKE cluster, no QA namespace or Kubernetes ServiceAccounts, no Workload Identity binding, no Secret Manager metadata, no DB connection, no image plan, and no deployment window.

Phase 3K-E later created only empty QA Secret Manager metadata entries. It did not grant those service accounts access to secrets, create versions, store secret values, create Kubernetes ServiceAccounts, create namespaces, create DB resources, build images, or deploy workloads.

## Tenant And External Contract Boundary

This phase changes no external AI, service-client, mTLS, Redis, internal RPC, or tenant authorization contract. DB isolation does not replace tenant authorization or tenant-scoped filters. Future IAM, Workload Identity, DB, and deployment phases must continue to pass tenant context and preserve tenant, cell, service-client, connector, camera, agent, zone, and site semantics.

## Phase 3K-G Follow-Up

Phase 3K-G granted secret-level access only to the approved reports runtime, API Gateway runtime, and DB migration runner identities. It did not grant Secret Manager access to the image builder or validation runner identities and did not create service account keys, Kubernetes ServiceAccounts, namespaces, GKE clusters, DB resources, images, deployments, production config, service source, external contract, or tenant-authorization changes.

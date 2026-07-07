# QA Service Account And IAM Plan

Status: Phase 3K-C is plan-only. No resources were created. No IAM binding changed. No Kubernetes ServiceAccount was created. No deploy or apply occurred. No production config changed. No service source changed.

## Scope

This document records the QA service account, IAM, and Workload Identity map for project `veyviz-qa`. It is a planning gate only and is not approval to create service accounts, bind IAM, create a namespace, create Kubernetes ServiceAccounts, create secrets, create database resources, build images, push images, apply manifests, run Helm, run Terraform, or deploy workloads.

Tenant authorization remains unchanged. No public route, Redis stream name, mTLS route, tenant, cell, service-client, connector, camera, agent, zone, or site semantic changed. No external contract changed.

## Current QA State

| Field                         | Value                                                                  |
| ----------------------------- | ---------------------------------------------------------------------- |
| Phase                         | 3K-C                                                                   |
| Project ID                    | `veyviz-qa`                                                            |
| Project number                | `283484529137`                                                         |
| Active account                | `quadbridgeltd@gmail.com`                                              |
| Active project                | `veyviz-qa`                                                            |
| Planned namespace             | `veyviz-qa`                                                            |
| Plan-only                     | true                                                                   |
| GKE clusters                  | none                                                                   |
| Existing app service accounts | none                                                                   |
| Existing service accounts     | only `283484529137-compute@developer.gserviceaccount.com`              |
| Artifact Registry repository  | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa`                       |
| Current kubectl context       | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1` |

The current Kubernetes context points at a prod-like cluster. Phase 3K-C does not create or modify any Kubernetes resource.

## Planned Google Service Accounts

| Purpose                | Service account ID              | Email                                                             | Planned KSA                        | Future allowed IAM                                                      |
| ---------------------- | ------------------------------- | ----------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| Reports runtime        | `veyviz-qa-reports-runtime`     | `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | `veyviz-qa/reports-service`        | `secretmanager.secretAccessor` only on reports QA secrets               |
| API Gateway runtime    | `veyviz-qa-api-gateway-runtime` | `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | `veyviz-qa/api-gateway`            | `secretmanager.secretAccessor` only on gateway QA secrets               |
| QA validation runner   | `veyviz-qa-validation-runner`   | `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   | `veyviz-qa/qa-validation-runner`   | read-only validation permissions where possible                         |
| QA image builder       | `veyviz-qa-image-builder`       | `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`       | none                               | Artifact Registry writer only on repository `veyviz-qa`                 |
| QA DB migration runner | `veyviz-qa-db-migration-runner` | `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | `veyviz-qa/qa-db-migration-runner` | `secretmanager.secretAccessor` only on migration-specific QA DB secrets |

All entries above are planned only. No service account was created.

Phase 3K-D later created or verified the five planned Google service account identities only. No IAM bindings, service account keys, Kubernetes ServiceAccounts, namespaces, GKE clusters, secrets, DB resources, images, or deployments were created by that phase.

Phase 3K-E later created QA Secret Manager metadata only. It did not grant access to any service account, create secret versions, store secret values, create Kubernetes ServiceAccounts, create namespaces, create DB resources, build images, or deploy workloads.

Phase 3K-F later defines the future secret-level IAM binding map for the approved QA service accounts and secrets. It does not execute IAM bindings, grant secret access, create secret versions, store secret values, create service account keys, or deploy workloads.

## Planned Workload Identity Mappings

| Kubernetes ServiceAccount          | Google ServiceAccount                                             | Executed |
| ---------------------------------- | ----------------------------------------------------------------- | -------- |
| `veyviz-qa/reports-service`        | `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | false    |
| `veyviz-qa/api-gateway`            | `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | false    |
| `veyviz-qa/qa-validation-runner`   | `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   | false    |
| `veyviz-qa/qa-db-migration-runner` | `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | false    |

No Workload Identity binding changed. No Kubernetes ServiceAccount was created or annotated.

## Denied Rules

- Do not use the default Compute Engine service account for app workloads.
- Do not grant Owner.
- Do not grant Editor.
- Do not grant project-wide Secret Manager Admin to runtime service accounts.
- Do not grant Artifact Registry Writer to runtime service accounts.
- Do not reuse production service accounts.
- Do not reuse production secrets.
- Do not reuse production service-client certificates.
- Do not reuse production Redis credentials.
- Do not reuse production DB credentials.
- Do not create Workload Identity bindings before QA cluster, namespace, and KSA plan approval.

## Command Families

Every command family below is listed only so future reviewers can verify it remained unexecuted in Phase 3K-C.

| Command family                                       | Phase 3K-C status |
| ---------------------------------------------------- | ----------------- |
| `gcloud iam service-accounts create`                 | NOT EXECUTED      |
| `gcloud projects add-iam-policy-binding`             | NOT EXECUTED      |
| `gcloud iam service-accounts add-iam-policy-binding` | NOT EXECUTED      |
| `kubectl create serviceaccount`                      | NOT EXECUTED      |
| `kubectl annotate serviceaccount`                    | NOT EXECUTED      |
| `kubectl apply`                                      | NOT EXECUTED      |
| `helm upgrade`                                       | NOT EXECUTED      |
| `terraform apply`                                    | NOT EXECUTED      |

## Tenant And External Contract Boundary

No external AI, service-client, mTLS, Redis, internal RPC, or tenant authorization contract changed. Tenant authorization remains unchanged.

Future runtime work must continue to pass tenant context through every service extraction, internal communication layer, database connection, queue, and validation path. DB isolation does not replace tenant authorization or tenant-scoped filters.

The service-client certificate rules remain unchanged: service-client identities stay tenant-bound, and a single shared service-client certificate must not write for multiple tenants. Redis compatibility paths remain tenant-aware and private-network only.

## Next Phase Options

- Create QA service accounts only after explicit audit approval.
- Create QA namespace and Kubernetes ServiceAccounts only after QA cluster and namespace approval.
- Create Workload Identity IAM bindings only after the QA cluster, namespace, and KSA plan are approved.
- Create QA Secret Manager metadata only after the secret ownership plan is approved.
- Create reports DB connection plan only after identity and secret boundaries remain approved.

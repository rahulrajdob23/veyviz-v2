# QA Secret Access IAM Binding Plan

## Status

| Field                     | Value                                |
| ------------------------- | ------------------------------------ |
| Phase                     | 3K-F                                 |
| Project ID                | `veyviz-qa`                          |
| Project number            | `283484529137`                       |
| Active account            | `quadbridgeltd@gmail.com`            |
| Active project before set | `veyviz-qa`                          |
| Active project after set  | `veyviz-qa`                          |
| Plan-only                 | true                                 |
| Future role               | `roles/secretmanager.secretAccessor` |
| Binding scope             | secret-level only                    |
| Project IAM etag          | `BwZTcl-6VQk=`                       |

Phase 3K-F creates a plan only. No IAM binding changed.

No secret access was granted.

No secret version was created.

No secret payload was stored.

No secret payload was accessed.

No service account key was created.

No deploy/apply occurred.

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No public route, Redis stream name, mTLS route, tenant, cell, service-client, connector, camera, agent, zone, or site semantic changed.

No NATS or service mesh was added.

Secret access will be secret-level only.

There will be no project-level secretAccessor grant.

There will be no Secret Manager Admin grant.

Image builder must not read runtime secrets.

Validation runner has no runtime secret access in this plan.

## Planned Bindings

| Principal                                                                        | Future role                          | Future secrets                                                    | Scope             | Executed |
| -------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- | ----------------- | -------- |
| `serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | `roles/secretmanager.secretAccessor` | `veyviz-qa-reports-mongo-uri`, `veyviz-qa-reports-mongo-password` | secret-level only | false    |
| `serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | `roles/secretmanager.secretAccessor` | `veyviz-qa-internal-service-token`                                | secret-level only | false    |
| `serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | `roles/secretmanager.secretAccessor` | `veyviz-qa-reports-mongo-uri`, `veyviz-qa-reports-mongo-password` | secret-level only | false    |

The DB migration runner binding is for one-off migration/validation jobs only. It is not a standing runtime workload grant in this phase.

## Explicitly No Secret Access

| Principal                                                                      | Reason                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `serviceAccount:veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`     | Image builder should push images, not read runtime secrets.  |
| `serviceAccount:veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com` | Validation runner has no runtime secret access in this plan. |

## Denied Rules

- No project-level secretAccessor grant.
- No project-wide Secret Manager Admin grant.
- No runtime service account may receive Owner.
- No runtime service account may receive Editor.
- No runtime service account may receive Secret Manager Admin.
- No image-builder service account may receive Secret Manager access.
- No production secret may be referenced.
- No secret value may be recorded.
- No service account key may be created.

## Secret IAM Policy Baseline

All five secret-level IAM policies were read only. Each returned etag `ACAB` and no bindings.

| Secret metadata name                 | Existing secret-level bindings |
| ------------------------------------ | ------------------------------ |
| `veyviz-qa-reports-mongo-uri`        | none                           |
| `veyviz-qa-reports-mongo-password`   | none                           |
| `veyviz-qa-internal-service-token`   | none                           |
| `veyviz-qa-keycloak-admin-bootstrap` | none                           |
| `veyviz-qa-service-client-ca`        | none                           |

## NOT EXECUTED Commands

| Command family                                       | Status       |
| ---------------------------------------------------- | ------------ |
| `gcloud secrets add-iam-policy-binding`              | NOT EXECUTED |
| `gcloud projects add-iam-policy-binding`             | NOT EXECUTED |
| `gcloud iam service-accounts add-iam-policy-binding` | NOT EXECUTED |
| `gcloud secrets versions add`                        | NOT EXECUTED |
| `gcloud secrets versions access`                     | NOT EXECUTED |
| `kubectl apply`                                      | NOT EXECUTED |
| `helm upgrade`                                       | NOT EXECUTED |
| `terraform apply`                                    | NOT EXECUTED |

## Tenant And External Contract Boundary

This phase changes no external AI, service-client, mTLS, Redis, internal RPC, or tenant authorization contract. DB isolation does not replace tenant authorization or tenant-scoped filters. Future IAM execution, secret-value, Workload Identity, DB, and deployment phases must continue to pass tenant context and preserve tenant, cell, service-client, connector, camera, agent, zone, and site semantics.

## Phase 3K-G Follow-Up

Phase 3K-G applied the approved secret-level bindings from this plan only. It did not add project-level access, Secret Manager Admin, Owner, Editor, image-builder access, validation-runner access, secret versions, secret values, service account keys, Kubernetes resources, GKE clusters, DB resources, image builds, image pushes, deployment changes, production config changes, service source changes, external contract changes, or tenant authorization changes.

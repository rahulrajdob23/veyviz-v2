# QA Secret Access IAM Binding Result

## Status

| Field                     | Value                                         |
| ------------------------- | --------------------------------------------- |
| Phase                     | 3K-G                                          |
| Project ID                | `veyviz-qa`                                   |
| Project number            | `283484529137`                                |
| Active account            | `quadbridgeltd@gmail.com`                     |
| Active project before set | `veyviz-qa`                                   |
| Active project after set  | `veyviz-qa`                                   |
| Mutation scope            | apply approved secret-level IAM bindings only |
| Binding role              | `roles/secretmanager.secretAccessor`          |
| Binding scope             | secret-level only                             |
| Project IAM etag before   | `BwZTc0g0vy0=`                                |
| Project IAM etag after    | `BwZTc0g0vy0=`                                |

Only approved secret-level IAM bindings were added

No project-level secretAccessor grant was added

No Secret Manager Admin grant was added

No Owner or Editor grant was added

Image builder has no Secret Manager access

Validation runner has no Secret Manager access

Keycloak admin bootstrap secret has no access binding

Service-client CA secret has no access binding

No secret version was created

No secret payload was stored

No secret payload was accessed

No service account key was created

No Kubernetes ServiceAccount was created

No namespace was created

No GKE cluster was created

No DB was created

No image was built

No image was pushed

No deploy or apply occurred

No production config changed

No service source changed

No external contract changed

Tenant authorization remains unchanged

No public route, Redis stream name, mTLS route, tenant, cell, service-client, connector, camera, agent, zone, or site semantic changed.

No NATS or service mesh was added.

## Approved Binding Results

| Secret                             | Member                                                                           | Existed before | Add command executed | Exists after |
| ---------------------------------- | -------------------------------------------------------------------------------- | -------------- | -------------------- | ------------ |
| `veyviz-qa-reports-mongo-uri`      | `serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | no             | yes                  | yes          |
| `veyviz-qa-reports-mongo-password` | `serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | no             | yes                  | yes          |
| `veyviz-qa-internal-service-token` | `serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | no             | yes                  | yes          |
| `veyviz-qa-reports-mongo-uri`      | `serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | no             | yes                  | yes          |
| `veyviz-qa-reports-mongo-password` | `serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | no             | yes                  | yes          |

The reports Mongo URI and password metadata secrets now have secret-level access for the reports runtime identity and the DB migration runner identity. The internal service token metadata secret now has secret-level access for the API Gateway runtime identity.

## Secret IAM Policy Result

| Secret metadata name                 | Access bindings after Phase 3K-G     |
| ------------------------------------ | ------------------------------------ |
| `veyviz-qa-reports-mongo-uri`        | reports runtime, DB migration runner |
| `veyviz-qa-reports-mongo-password`   | reports runtime, DB migration runner |
| `veyviz-qa-internal-service-token`   | API Gateway runtime                  |
| `veyviz-qa-keycloak-admin-bootstrap` | none                                 |
| `veyviz-qa-service-client-ca`        | none                                 |

No unexpected binding was added by this phase.

## Secret Version Counts

| Secret metadata name                 | Version count |
| ------------------------------------ | ------------- |
| `veyviz-qa-reports-mongo-uri`        | 0             |
| `veyviz-qa-reports-mongo-password`   | 0             |
| `veyviz-qa-internal-service-token`   | 0             |
| `veyviz-qa-keycloak-admin-bootstrap` | 0             |
| `veyviz-qa-service-client-ca`        | 0             |

## Updated QA Readiness Summary

The `veyviz-qa` project remains not ready for reports DB opt-in runtime validation. Phase 3K-G adds only the approved secret-level IAM bindings for already-created empty Secret Manager metadata entries. The project still has no QA GKE cluster, no Kubernetes namespace, no Kubernetes ServiceAccount, no Workload Identity binding, no DB resources, no images built or pushed by this phase, and no deployed workloads.

Secret values remain absent and must be populated only through a later approved secure operator flow. Tenant authorization, tenant-scoped filters, service-client tenant binding, connector tenant binding, camera ownership, agent ownership, zone ownership, site ownership, and external AI/service-client/mTLS/Redis contracts remain unchanged.

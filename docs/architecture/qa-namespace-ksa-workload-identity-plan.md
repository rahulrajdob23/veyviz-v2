# QA Namespace, KSA, And Workload Identity Plan

Phase 3K-N-PLAN is plan-only.

## Status

| Field            | Value                       |
| ---------------- | --------------------------- |
| Phase            | `3K-N-PLAN`                 |
| Project ID       | `veyviz-qa`                 |
| Project number   | `283484529137`              |
| Active account   | `quadbridgeltd@gmail.com`   |
| Active project   | `veyviz-qa`                 |
| Future cluster   | `veyviz-qa-gke-asia-south1` |
| Future region    | `asia-south1`               |
| Future namespace | `veyviz-qa`                 |
| Plan only        | true                        |

No cluster credentials were fetched.

No namespace was created.

No Kubernetes ServiceAccount was created.

No Workload Identity binding was created.

No IAM binding changed.

NOT EXECUTED status: No kubectl apply occurred.

No deploy/apply occurred.

No production config changed.

No service source changed.

## Read-Only Inspection

The approved read-only inspection observed:

- active account: `quadbridgeltd@gmail.com`
- active project after set: `veyviz-qa`
- QA GKE clusters: 0
- project IAM policy binding count: 15
- project IAM policy etag: `BwZTc0g0vy0=`
- current kubectl context: `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`

Observed Google service accounts:

- `283484529137-compute@developer.gserviceaccount.com`
- `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com`

## Future Namespace And KSA Plan

The future namespace is `veyviz-qa`.

Planned Kubernetes ServiceAccounts:

| Namespace   | Kubernetes ServiceAccount | Purpose                        |
| ----------- | ------------------------- | ------------------------------ |
| `veyviz-qa` | `reports-service`         | reports runtime                |
| `veyviz-qa` | `api-gateway`             | API Gateway runtime            |
| `veyviz-qa` | `qa-validation-runner`    | QA validation checks           |
| `veyviz-qa` | `qa-db-migration-runner`  | QA DB migration and validation |

These resources are planned only. They were not created.

## Future Workload Identity Mapping

Workload Identity Federation for GKE is required before any QA app workload runs.

| Namespace   | Kubernetes ServiceAccount | Google ServiceAccount                                             | Executed |
| ----------- | ------------------------- | ----------------------------------------------------------------- | -------- |
| `veyviz-qa` | `reports-service`         | `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | false    |
| `veyviz-qa` | `api-gateway`             | `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | false    |
| `veyviz-qa` | `qa-validation-runner`    | `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   | false    |
| `veyviz-qa` | `qa-db-migration-runner`  | `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | false    |

## Future NOT EXECUTED Commands

Future context acquisition:

```text
NOT EXECUTED: gcloud container clusters get-credentials veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa
```

Future namespace and Kubernetes ServiceAccount creation:

```text
NOT EXECUTED: kubectl create namespace veyviz-qa
NOT EXECUTED: kubectl create serviceaccount reports-service --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount api-gateway --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount qa-validation-runner --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount qa-db-migration-runner --namespace=veyviz-qa
```

Future Kubernetes ServiceAccount annotations:

```text
NOT EXECUTED: kubectl annotate serviceaccount reports-service --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount api-gateway --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount qa-validation-runner --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount qa-db-migration-runner --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com
```

Future IAM Workload Identity User bindings:

```text
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com --project=veyviz-qa --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/reports-service]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com --project=veyviz-qa --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/api-gateway]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com --project=veyviz-qa --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/qa-validation-runner]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com --project=veyviz-qa --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/qa-db-migration-runner]
```

Other future mutation command families remain blocked in this phase:

```text
NOT EXECUTED: kubectl apply
NOT EXECUTED: helm upgrade
NOT EXECUTED: terraform apply
```

## kubectl Context Safety Gate

No kubectl mutation is allowed while current context is `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`.

No kubectl mutation is allowed while current context is gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1.

Future mutation must require:

```text
kubectl config current-context
```

The expected future context must contain:

- `veyviz-qa`
- `veyviz-qa-gke-asia-south1`

If the future context does not contain both strings, abort.

## Default ServiceAccount Policy

The default Kubernetes ServiceAccount is not allowed for app workloads.

The default Compute Engine service account is not allowed for app workloads.

Dedicated QA Google service accounts and dedicated Kubernetes ServiceAccounts must be used for the future validation path.

## Tenant And External Contract Boundary

DB isolation does not replace tenant authorization.

Reports DB opt-in expansion remains blocked beyond reports.

No external AI/service-client/mTLS/Redis contract change.

Tenant authorization, tenant-scoped filters, realm checks, cell checks, service-client tenant binding, connector tenant binding, camera ownership checks, agent ownership checks, zone ownership checks, and site ownership checks remain unchanged.

No public route changed.

No Redis stream name changed.

No mTLS route changed.

No tenant/cell/service-client/connector/camera/agent/zone/site semantics changed.

No NATS or service mesh was added.

# QA Standard GKE Bootstrap Result

## Phase

Phase 3K-U-STD created the operator-approved QA Standard GKE bootstrap.

This phase replaced the previous Autopilot-only 3K-U path after explicit operator authorization. It is not plan-only.

## Scope

| Field                 | Value                                                  |
| --------------------- | ------------------------------------------------------ |
| Project               | `veyviz-qa`                                            |
| Project number        | `283484529137`                                         |
| Active account        | `quadbridgeltd@gmail.com`                              |
| Cluster               | `veyviz-qa-gke-asia-south1`                            |
| Mode                  | Standard GKE                                           |
| Region                | `asia-south1`                                          |
| Node location         | `asia-south1-a`                                        |
| Machine type          | `e2-standard-2`                                        |
| Node count            | 1                                                      |
| Node service account  | `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com` |
| Workload pool         | `veyviz-qa.svc.id.goog`                                |
| Namespace             | `veyviz-qa`                                            |
| Reports image tag     | `qa-ceb6cd3bf5a1`                                      |
| API Gateway image tag | `qa-ceb6cd3bf5a1`                                      |

The cluster did not exist before this phase and exists after this phase.

## Cluster Command Executed

```text
gcloud container clusters create veyviz-qa-gke-asia-south1 --project=veyviz-qa --region=asia-south1 --node-locations=asia-south1-a --release-channel=regular --machine-type=e2-standard-2 --num-nodes=1 --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --enable-ip-alias --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com --workload-pool=veyviz-qa.svc.id.goog --workload-metadata=GKE_METADATA
```

The selected network is `veyviz-qa-vpc`.

The selected subnetwork is `veyviz-qa-gke-subnet`.

The cluster is Standard, not Autopilot.

The cluster uses VPC-native alias IPs. GKE allocated the live pod range as `gke-veyviz-qa-gke-asia-south1-pods-9d665e1b` with CIDR `10.232.0.0/14`, and the live service CIDR is `34.118.224.0/20`. The earlier named subnet ranges remain historical readiness inputs and were not passed as explicit create flags in this Standard execution.

## Kubernetes Bootstrap

Credentials were fetched with:

```text
gcloud container clusters get-credentials veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa
```

The verified kubectl context was:

```text
gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1
```

The `veyviz-qa` namespace exists.

The approved Kubernetes ServiceAccounts exist:

- `reports-service`
- `api-gateway`
- `qa-validation-runner`
- `qa-db-migration-runner`

The default Kubernetes ServiceAccount exists automatically but is not approved for app workloads.

## Workload Identity

The following Workload Identity bindings were applied:

| Kubernetes ServiceAccount | Google ServiceAccount                                             |
| ------------------------- | ----------------------------------------------------------------- |
| `reports-service`         | `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     |
| `api-gateway`             | `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` |
| `qa-validation-runner`    | `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   |
| `qa-db-migration-runner`  | `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` |

Each Kubernetes ServiceAccount was annotated with `iam.gke.io/gcp-service-account`.

## Images

The reports image was built and pushed:

```text
asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports:qa-ceb6cd3bf5a1
sha256:c0f63b764d776a4514c9a87ccf75b73afcdaf3965d0bba8f931f8c6f2962287d
```

The API Gateway image was built and pushed:

```text
asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway:qa-ceb6cd3bf5a1
sha256:88575c4f22f56ef93138b1dffaba2de856a65a6dce523b84785c6146b06aa75d
```

No image uses `latest`.

## Not Done In This Phase

No application workload Deployment was created.

No application Service was created.

No Ingress was created.

No reports DB Kubernetes secret was created; status is `skipped`.

No production config changed.

No service source changed.

No external AI/service-client/mTLS/Redis contract changed.

No tenant authorization or tenant semantics changed.

No NATS or service mesh was added.

## Remaining Before Runtime Validation

- Confirm reports DB URI and credential values are present.
- Prepare QA runtime deployment manifests.
- Deploy reports and API Gateway workloads in a later approved execution phase.
- Run tenant negative tests.
- Capture validation evidence.

## Cost And Teardown Note

This Standard GKE cluster now incurs cost through the GKE control plane and Compute Engine node resources until a separate approved teardown phase deletes it.

Do not run teardown from this phase.

# QA GKE Autopilot Cluster Plan

Phase 3K-I-PLAN is plan-only.

No GKE cluster was created.

No namespace was created.

No Kubernetes ServiceAccount was created.

No Workload Identity binding was created.

No deploy/apply occurred.

## Current QA Infrastructure State

| Item                    | Observed state                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Project                 | `veyviz-qa`                                                                                                       |
| Expected account        | `quadbridgeltd@gmail.com`                                                                                         |
| Region                  | `asia-south1`                                                                                                     |
| Artifact Registry       | Docker repository `veyviz-qa` exists in `asia-south1`                                                             |
| Google service accounts | five approved QA Google service accounts exist                                                                    |
| Secret Manager          | five approved QA metadata secrets exist with zero versions                                                        |
| Secret-level IAM        | approved secret-level bindings exist for reports runtime, API Gateway runtime, and DB migration runner identities |
| GKE clusters            | none                                                                                                              |
| Reserved addresses      | none                                                                                                              |
| Network                 | default auto-mode VPC only                                                                                        |
| Firewall                | broad default SSH, RDP, ICMP, and internal rules still exist                                                      |
| kubectl context         | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`                                            |

The five approved QA Google service accounts are:

- `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`
- `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com`

The five approved QA Secret Manager metadata entries are:

- `veyviz-qa-reports-mongo-uri`
- `veyviz-qa-reports-mongo-password`
- `veyviz-qa-internal-service-token`
- `veyviz-qa-keycloak-admin-bootstrap`
- `veyviz-qa-service-client-ca`

Each approved QA Secret Manager metadata entry has zero versions. No secret values were created or accessed in this phase.

## Recommended Cluster Target

| Target item       | Recommendation                                |
| ----------------- | --------------------------------------------- |
| Cluster           | `veyviz-qa-gke-asia-south1`                   |
| Mode              | Autopilot                                     |
| Region            | `asia-south1`                                 |
| Release channel   | regular                                       |
| Namespace         | `veyviz-qa`                                   |
| Workload Identity | Workload Identity Federation for GKE required |
| Logging           | enabled                                       |
| Monitoring        | enabled                                       |
| Network           | dedicated custom-mode QA VPC preferred        |
| Subnet            | `veyviz-qa-gke-subnet` after network phase    |

QA GKE cluster creation must wait for an approved network decision. The default target remains a dedicated custom-mode QA VPC before production-like validation.

## Cluster Creation Preconditions

- network strategy approved;
- dedicated QA VPC/subnet created or temporary default VPC exception explicitly approved;
- subnet secondary ranges decided;
- namespace/KSA plan approved;
- Workload Identity mapping plan approved;
- image build/tagging plan approved;
- reports DB connection plan approved or deferred explicitly;
- secret-value operator runbook approved;
- kubectl context safety gate approved.

## Autopilot vs Standard

Autopilot is default for QA because it reduces node management, limits node-level drift, and fits a validation environment where the platform should prove workload behavior without owning a full node-pool lifecycle.

Standard is allowed only in a later approved phase if Veyviz needs node-level control, custom node pools, privileged workloads, deterministic node sizing, or a workload behavior unsupported by Autopilot.

## Future Cluster Command

The future cluster command is documented only for review and must not be executed until the network decision and all cluster creation preconditions are approved.

```text
NOT EXECUTED: gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=<approved-network> --subnetwork=<approved-subnet>
```

## Planned Namespace And Kubernetes ServiceAccounts

Planned namespace:

- `veyviz-qa`

Planned Kubernetes ServiceAccounts:

- `reports-service`
- `api-gateway`
- `qa-validation-runner`
- `qa-db-migration-runner`

Future namespace and Kubernetes ServiceAccount commands:

```text
NOT EXECUTED: kubectl create namespace veyviz-qa
NOT EXECUTED: kubectl create serviceaccount reports-service --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount api-gateway --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount qa-validation-runner --namespace=veyviz-qa
NOT EXECUTED: kubectl create serviceaccount qa-db-migration-runner --namespace=veyviz-qa
```

## Planned Workload Identity Mappings

Workload Identity Federation for GKE is required before application workloads run in QA.

Planned mappings:

- `veyviz-qa/reports-service -> veyviz-qa-reports-runtime`
- `veyviz-qa/api-gateway -> veyviz-qa-api-gateway-runtime`
- `veyviz-qa/qa-validation-runner -> veyviz-qa-validation-runner`
- `veyviz-qa/qa-db-migration-runner -> veyviz-qa-db-migration-runner`

Future Workload Identity commands:

```text
NOT EXECUTED: kubectl annotate serviceaccount reports-service --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount api-gateway --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount qa-validation-runner --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: kubectl annotate serviceaccount qa-db-migration-runner --namespace=veyviz-qa iam.gke.io/gcp-service-account=veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/reports-service]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/api-gateway]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/qa-validation-runner]
NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com --role=roles/iam.workloadIdentityUser --member=serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/qa-db-migration-runner]
```

## Cost Controls

- No cluster was created.
- Autopilot remains the default cluster mode.
- No GPU is planned for the QA baseline.
- No production-sized workloads are planned.
- No public load balancer should be created until an ingress plan is approved.
- Avoid long-lived idle workloads in QA.
- Review logging and monitoring cost after a cluster exists.

## Security Controls

- Workload Identity Federation for GKE is required.
- No service account keys are allowed.
- The default Compute service account must not run app workloads.
- Production secrets must not be copied into QA.
- Production service-client certificates must not be copied into QA.
- Production Redis credentials must not be copied into QA.
- Production DB credentials must not be copied into QA.
- Broad public SSH/RDP exposure must not be used for the QA workload path.

## Tenant And External Contract Boundary

No external AI/service-client/mTLS/Redis contract changes.

No tenant/cell/service-client/connector/camera/agent/zone/site semantic changes.

DB isolation does not replace tenant authorization.

External AI and connector clients must continue to use the documented Hub-issued service-client or connector identity model, advertised endpoint bundles, tenant-bound mTLS certificates, and private Redis/RTSP paths where applicable. This phase changes no public route, Redis stream name, mTLS route, service-client bootstrap flow, connector bootstrap flow, camera identity, agent identity, zone identity, site identity, tenant catalog behavior, or tenant authorization behavior.

Reports DB opt-in expansion remains blocked beyond reports. A future QA GKE cluster does not approve any additional service DB split or runtime DB cutover.

## Phase 3K-J Network Dependency Update

Phase 3K-J created or verified the dedicated QA network/subnet dependency: `veyviz-qa-vpc` and `veyviz-qa-gke-subnet`. Cluster creation remains blocked until the remaining GKE creation preconditions are explicitly approved.

## Phase 3K-K Reports DB Connection Planning Update

Phase 3K-K-PLAN satisfies the reports DB connection planning precondition only. It does not satisfy the actual DB resource, secret-value, workload identity, GKE, deployment, tenant validation, or runtime cutover preconditions.

## Phase 3K-L Image Build And Tagging Planning Update

Phase 3K-L-PLAN satisfies the image build/tagging planning precondition only. No image artifact exists yet, no image digest is recorded yet, and cluster creation or deployment remains blocked until future approved phases complete the remaining preconditions.

## Phase 3K-M Secret Value Runbook Planning Update

Phase 3K-M-PLAN satisfies the secret-value runbook planning precondition only. It does not satisfy the actual secret-value runtime precondition because no secret version exists and no payload has been stored or accessed.

## Phase 3K-N Namespace, KSA, And Workload Identity Planning Update

Phase 3K-N-PLAN satisfies the namespace/KSA/WI planning precondition only. It does not satisfy the actual cluster, namespace, Kubernetes ServiceAccount, Workload Identity, or runtime precondition because no cluster credentials were fetched and no Kubernetes or IAM mutation occurred.

## Phase 3K-O GKE Node Service Account Planning Update

Phase 3K-O-PLAN adds the required future custom node service account precondition for QA GKE cluster creation. The future cluster must not be created with the default Compute Engine service account.

## Phase 3K-P GKE Node Service Account Identity Update

Phase 3K-P satisfies the node service account identity precondition by creating or verifying `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`. It does not satisfy the IAM or cluster creation preconditions because no IAM role was granted and no GKE cluster was created.

## Phase 3K-Q GKE Node Service Account IAM Update

Phase 3K-Q satisfies the GKE node service account IAM precondition by granting only the approved project-scoped node role and repository-scoped image-pull role. Cluster creation remains separate and unapproved.

## Phase 3K-S-PLAN Final Gate Update

Phase 3K-S-PLAN is the final plan-only gate before any QA GKE cluster creation. It records readiness, remaining blockers, cost notes, and abort conditions, but does not itself approve or perform cluster creation.

## Phase 3K-T-PLAN Command Resolution Update

Phase 3K-T-PLAN resolves the create command syntax by blocking the subnetwork-plus-secondary-range command and selecting the subnetwork-only command for future operator-approved execution:

NOT EXECUTED: `gcloud container clusters create-auto veyviz-qa-gke-asia-south1 --region=asia-south1 --project=veyviz-qa --release-channel=regular --network=veyviz-qa-vpc --subnetwork=veyviz-qa-gke-subnet --service-account=veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`

Actual cluster creation remains separate, cost-bearing, and unapproved by this plan-only phase.

## Phase 3K-U-STD Supersession

The Autopilot-only next step is superseded by explicit operator authorization for Standard GKE. Phase 3K-U-STD created the QA Standard GKE cluster `veyviz-qa-gke-asia-south1` in `veyviz-qa`/`asia-south1`, bootstrapped namespace and Workload Identity, and pushed the `reports` and `api-gateway` QA images. The historical Autopilot plan remains retained for audit history only and is no longer the active QA cluster execution path.

## Other Future Commands

```text
NOT EXECUTED: kubectl apply
NOT EXECUTED: helm upgrade
NOT EXECUTED: terraform apply
```

## Next Phase Options

- 3K-J-CREATE-NETWORK
- 3K-J-EXCEPTION
- 3K-K-PLAN
- 3K-L-PLAN
- 3K-M-PLAN
- 3K-N-CREATE-GKE

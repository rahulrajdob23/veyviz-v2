# QA GCP Foundation Provisioning Plan

Status: Phase 3J is plan-only. No resources were created. No deployment was performed. No APIs were enabled. No production configuration changed. No service source changed.

## Scope

This document records an executable-but-not-executed provisioning plan for the QA GCP foundation in project `veyviz-qa`. It is a planning gate only and must not be treated as approval to create cloud resources, deploy workloads, write secrets, build or push images, apply Kubernetes manifests, run Terraform, or alter tenant/runtime contracts.

## Current QA State

The read-only inspection for Phase 3J confirmed the following state:

| Area                           | Current state                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| Project                        | `veyviz-qa`                                                                              |
| Project number                 | `283484529137`                                                                           |
| Active account                 | `quadbridgeltd@gmail.com`                                                                |
| Billing                        | Billing visible and linked from the Phase 3I readiness inventory                         |
| Project lifecycle              | `ACTIVE`                                                                                 |
| GKE clusters                   | None                                                                                     |
| Artifact Registry repositories | None                                                                                     |
| Secret Manager entries         | None                                                                                     |
| Service accounts               | Only `283484529137-compute@developer.gserviceaccount.com`                                |
| VPC network                    | `default` auto-mode VPC                                                                  |
| Firewall                       | `default-allow-icmp`, `default-allow-internal`, `default-allow-rdp`, `default-allow-ssh` |
| Reserved addresses             | None                                                                                     |
| Current kubectl context        | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`                   |

The current kubectl context points at a prod-like GKE context. Future QA work must switch context deliberately before any human-approved QA apply window.

## Target QA Foundation

| Area                         | Recommended target                                    |
| ---------------------------- | ----------------------------------------------------- |
| Region                       | `asia-south1`                                         |
| Cluster name                 | `veyviz-qa-gke-asia-south1`                           |
| Cluster mode                 | GKE Autopilot by default                              |
| Namespace                    | `veyviz-qa`                                           |
| Artifact Registry repository | `veyviz-qa`                                           |
| Artifact Registry location   | `asia-south1`                                         |
| Secret Manager naming prefix | `veyviz-qa-`                                          |
| Workload identity            | Enabled before app workload deployment                |
| Network                      | Dedicated QA VPC preferred over default auto-mode VPC |
| Firewall                     | No broad SSH/RDP exposure                             |
| Reports DB opt-in validation | Non-production only                                   |

The QA foundation must remain isolated from production tenants, production secrets, production service-client credentials, production Redis credentials, and any production AI/mTLS integration contract.

## Provisioning Sequence

Every step below is a future action and is explicitly NOT EXECUTED in Phase 3J.

1. NOT EXECUTED: confirm active account `quadbridgeltd@gmail.com` and active project `veyviz-qa`.
2. NOT EXECUTED: enable only missing APIs after explicit approval. Command family: `gcloud services enable`.
3. NOT EXECUTED: create or select a dedicated QA network in `asia-south1`; avoid relying on the default auto-mode VPC unless explicitly approved.
4. NOT EXECUTED: review and lock down default firewall exposure, especially broad SSH/RDP/ICMP ingress.
5. NOT EXECUTED: create the Artifact Registry Docker repository `veyviz-qa` in `asia-south1`. Command family: `gcloud artifacts repositories create`.
6. NOT EXECUTED: create the minimal QA GKE foundation, preferably Autopilot unless Standard is required for a specific node-level control. Command family: `gcloud container clusters create`.
7. NOT EXECUTED: create namespace `veyviz-qa` only after the QA cluster context is explicitly selected.
8. NOT EXECUTED: create dedicated QA service accounts for workloads. Command family: `gcloud iam service-accounts create`.
9. NOT EXECUTED: bind Workload Identity only for required QA workloads and only with least-privilege IAM.
10. NOT EXECUTED: create Secret Manager metadata only after a secret naming and ownership plan is approved. Command family: `gcloud secrets create`.
11. NOT EXECUTED: create or connect reports DB only after a DB plan is approved.
12. NOT EXECUTED: build and push QA images only after the registry and image-tag plan is approved. Command family: `docker push`.
13. NOT EXECUTED: render the reports DB opt-in overlay for non-production validation.
14. NOT EXECUTED: apply the non-production overlay only during a human-approved validation window. Command family: `kubectl apply`, `helm upgrade`, `terraform apply`.

## API Enablement Plan

Phase 3J does not enable APIs. The read-only enabled API listing shows the following foundation-relevant services:

| API                                   | Phase 3J status                                                     |
| ------------------------------------- | ------------------------------------------------------------------- |
| `artifactregistry.googleapis.com`     | Enabled                                                             |
| `cloudbuild.googleapis.com`           | Enabled                                                             |
| `compute.googleapis.com`              | Enabled                                                             |
| `container.googleapis.com`            | Enabled                                                             |
| `iam.googleapis.com`                  | Enabled                                                             |
| `iamcredentials.googleapis.com`       | Enabled                                                             |
| `logging.googleapis.com`              | Enabled                                                             |
| `monitoring.googleapis.com`           | Enabled                                                             |
| `secretmanager.googleapis.com`        | Enabled                                                             |
| `serviceusage.googleapis.com`         | Enabled                                                             |
| `cloudresourcemanager.googleapis.com` | Missing from Phase 3J read-only API list; do not enable in Phase 3J |

Future API enablement, if required, must be isolated into a separately approved phase such as `Phase 3K-A: enable missing required API only`.

## GKE Plan

Autopilot is the default recommendation for QA because it reduces node operations, avoids production-sized node decisions, and keeps the initial cost footprint smaller. Standard GKE should be chosen only if a later approved QA requirement needs node-level control, custom node pools, privileged runtime behavior, or deterministic machine sizing.

No GKE cluster was created in Phase 3J. A future GKE phase must explicitly decide cluster mode, network, subnet, private/public endpoint posture, workload identity bindings, logging scope, monitoring scope, release channel, authorized networks, and rollback posture before creation.

## Artifact Registry Plan

The planned Docker repository is `veyviz-qa` in `asia-south1`. It is for QA images only. No repository was created in Phase 3J, and no image was built or pushed.

Future image promotion must define tag naming, immutability expectations, build provenance, SBOM/security scan expectations, and rollback tags before any image push.

Phase 3K-B later created only the Docker Artifact Registry repository `veyviz-qa` in `asia-south1`. It did not build or push images and did not deploy workloads.

Phase 3K-C later defines the planned QA service account and Workload Identity map. It creates no service accounts, IAM bindings, Kubernetes ServiceAccounts, namespaces, secrets, DB resources, images, deployments, Helm releases, Terraform resources, or Kubernetes applies.

Phase 3K-D later creates only the five approved QA Google service account identities. It creates no IAM bindings, service account keys, Kubernetes ServiceAccounts, namespaces, GKE clusters, secrets, DB resources, images, Helm releases, Terraform resources, or Kubernetes applies.

Phase 3K-E later creates and verifies only the five planned QA Secret Manager metadata entries. It creates no secret versions, stores no secret values, accesses no secret payloads, changes no IAM bindings, and grants no service account access.

## Secret Manager Plan

Phase 3J records names only. No Secret Manager entries were created, and no secret values are stored here.

Planned names:

- `veyviz-qa-reports-mongo-uri`
- `veyviz-qa-reports-mongo-password`
- `veyviz-qa-internal-service-token`
- `veyviz-qa-keycloak-admin-bootstrap`
- `veyviz-qa-service-client-ca`

Future secret work must create QA-only metadata first, then values only through an approved secure operator flow. QA must not reuse production tenant secrets, production service-client certificates, production Redis credentials, or production AI integration credentials.

Phase 3K-E completed the metadata-only step for the five planned names. Future values and access bindings still require separate approval.

## Reports DB Plan

The reports DB target is not decided in Phase 3J. Acceptable future options are:

- Managed MongoDB-compatible service.
- MongoDB Atlas.
- Temporary QA Mongo instance.
- Existing internal QA Mongo endpoint, if the operator provides one.

No DB was created, modified, restored, seeded, or connected in Phase 3J. DB isolation does not replace tenant authorization; all future reports validation must preserve tenant context and tenant-scoped filters.

## Cost Controls

- Use the smallest practical QA footprint.
- Avoid production-sized nodes.
- The earlier Autopilot recommendation is superseded for this QA path by operator-approved Standard GKE execution.
- Avoid public load balancers until an ingress plan is approved.
- Avoid reserved IP addresses until an ingress/DNS phase is approved.
- Use short log retention where configurable.
- Do not create production-sized buckets, Redis instances, DB tiers, or node pools.
- Separate expensive build/image operations from foundation provisioning.

## Security Controls

- Do not use the default Compute service account for app workloads.
- Create dedicated QA service accounts before workload deployment.
- Apply least-privilege IAM only for required QA workloads.
- Use Workload Identity before app deployment.
- Use Secret Manager and a later CSI or equivalent runtime secret delivery plan.
- Remove or avoid broad SSH/RDP exposure before placing workloads on the network.
- Do not store or copy production secrets into QA.
- Do not reuse production service-client certificates.
- Do not reuse production Redis credentials.
- Keep QA tenant, realm, cell, service-client, connector, camera, agent, zone, and site identities separate from production.

## Tenant And External Contract Boundary

Phase 3J changes no external contract. It creates a QA provisioning plan only and leaves AI, service-client, mTLS, Redis, internal RPC, tenant authorization, and runtime multi-tenancy behavior unchanged.

Future QA validation must preserve tenant context end to end. Any extracted service, queue, DB connection, or internal communication layer must natively accept and pass tenant context and must not bypass tenant-scoped filters.

## Next Phase Options

After Phase 3J, choose one deliberately:

```text
3K-A: enable missing required API only
3K-B: create Artifact Registry only
3K-C: create QA service account and Workload Identity plan only
3K-D: create minimal QA GKE foundation
3K-E: create QA Secret Manager metadata only
3K-F: create reports DB connection plan
```

Do not combine all five unless the cost and blast radius are explicitly approved later.

## Phase 3K-G Follow-Up

Phase 3K-G applied only the approved secret-level Secret Manager IAM bindings for reports runtime, API Gateway runtime, and DB migration runner identities. It did not create secret versions, store values, access values, grant project-level secret access, grant Secret Manager Admin, grant Owner or Editor, create service account keys, create Kubernetes ServiceAccounts, create namespaces, create GKE clusters, create DB resources, build or push images, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-H-PLAN Follow-Up

Phase 3K-H-PLAN recommends a dedicated custom-mode QA VPC before production-like validation. It creates a network/firewall plan only and does not create VPCs, subnets, firewall rules, reserved addresses, NAT/router resources, GKE clusters, Kubernetes resources, DB resources, images, deployments, production config, service source, external contract, or tenant-authorization changes.

## Phase 3K-I-PLAN Follow-Up

Phase 3K-I-PLAN defines the plan-only QA GKE Autopilot cluster target. Cluster creation remains blocked until the network decision and cluster preconditions are approved. It creates no cluster, namespace, Kubernetes ServiceAccount, Workload Identity binding, deployment, production config, service source, external contract, or tenant-authorization changes.

## Phase 3K-K-PLAN Follow-Up

Phase 3K-K-PLAN decides the future reports DB connection direction only. It does not create, connect, seed, migrate, or validate a DB, and it does not create secret versions or runtime configuration.

## Phase 3K-L-PLAN Follow-Up

Phase 3K-L-PLAN defines future QA image naming and tagging only. It does not build images, push images, grant Artifact Registry IAM, enable Container Scanning, deploy workloads, or change runtime configuration.

## Phase 3K-N-PLAN Follow-Up

Phase 3K-N-PLAN defines the namespace, Kubernetes ServiceAccount, Workload Identity, and kubectl context safety plan only. It does not fetch cluster credentials, create Kubernetes resources, change IAM bindings, or mutate Kubernetes.

## Phase 3K-O-PLAN Follow-Up

Phase 3K-O-PLAN defines the future GKE node service account plan only. It does not create the service account or grant IAM.

## Phase 3K-P Follow-Up

Phase 3K-P creates or verifies only the future GKE node service account identity. It does not grant IAM, create keys, create a cluster, fetch cluster credentials, or deploy workloads.

## Phase 3K-Q Follow-Up

Phase 3K-Q grants only the minimal approved IAM for the future QA GKE node service account. It does not create a cluster, fetch cluster credentials, create Kubernetes resources, create keys, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-S-PLAN Follow-Up

Phase 3K-S-PLAN captures the final pre-cluster readiness state for QA GKE creation. It creates no cluster, fetches no credentials, creates no Kubernetes resources, and deploys nothing.

## Phase 3K-U-STD Follow-Up

Phase 3K-U-STD supersedes the earlier Autopilot-only path with an operator-approved Standard GKE execution. The phase created `veyviz-qa-gke-asia-south1`, fetched the QA kube context, created the `veyviz-qa` namespace, created the four approved Kubernetes ServiceAccounts, applied Workload Identity, and pushed the `reports` and `api-gateway` QA images. It did not create application workloads, application Services, Ingress, DB resources, secret values, production config changes, service source changes, external contract changes, or tenant semantic changes.

## Phase 3K-V-STD Follow-Up

Phase 3K-V-STD deployed internal-only QA runtime smoke workloads: temporary QA MongoDB, reports, and API Gateway. It created ClusterIP Services only and no public Ingress, LoadBalancer Service, NodePort Service, production config change, service source change, external contract change, or tenant semantic change.

## Phase 3K-W-STD Follow-Up

Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts. The internal smoke verified public health, missing credential rejection, valid reports summary, valid reports recipients, missing permission rejection, and tenant-host mismatch rejection through local port-forward against ClusterIP Services only.

## Phase 3K-X-STD Follow-Up

Phase 3K-X-STD collected the final QA runtime validation evidence pack and made the ingress decision. The approved current path remains internal-only validation. Public QA ingress, DNS, and TLS require a separate explicit approval before any public exposure is created. This phase did not mutate live resources, deploy workloads, create public exposure, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-Y-STD Follow-Up

Phase 3K-Y-STD closes the Phase 3 QA Standard GKE runtime foundation. It performs no live mutation and documents that QA Standard GKE, internal runtime smoke, authenticated reports smoke, tenant-negative smoke, and ClusterIP-only exposure are complete for Phase 3. Public QA ingress, DNS, TLS, cleanup, teardown, production promotion, reports DB replacement, DB opt-in expansion, NATS, service mesh, CQRS, sagas, read models, and deeper health runtime implementation remain separate future phases requiring explicit approval.

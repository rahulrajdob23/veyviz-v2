# QA GCP Readiness Inventory

Phase 3I records a read-only inventory of the `veyviz-qa` GCP project before any QA provisioning or deployment. It creates no cloud resources and performs no deployment.

## Status

| Field                     | Value                     |
| ------------------------- | ------------------------- |
| Phase                     | 3I                        |
| Status                    | not-ready                 |
| Project ID                | `veyviz-qa`               |
| Active account            | `quadbridgeltd@gmail.com` |
| Active project before set | `veyviz-qa`               |
| Active project after set  | `veyviz-qa`               |
| Project number            | `283484529137`            |
| Lifecycle state           | ACTIVE                    |
| Read-only inventory       | true                      |

No resource was created.

No deploy or apply occurred.

No production config changed.

No external contract changed.

Tenant authorization remains unchanged.

No service source changed.

No public route, Redis stream name, mTLS route, tenant, cell, service-client, connector, camera, agent, zone, or site semantic changed.

No NATS or service mesh was added.

## Billing

Billing visibility was available. Billing is linked and enabled for `veyviz-qa`.

## Enabled API Summary

The captured enabled service list contains 51 services after Phase 3K-A.

| Required service                      | Status  |
| ------------------------------------- | ------- |
| `container.googleapis.com`            | enabled |
| `artifactregistry.googleapis.com`     | enabled |
| `secretmanager.googleapis.com`        | enabled |
| `cloudbuild.googleapis.com`           | enabled |
| `compute.googleapis.com`              | enabled |
| `iam.googleapis.com`                  | enabled |
| `iamcredentials.googleapis.com`       | enabled |
| `cloudresourcemanager.googleapis.com` | enabled |
| `logging.googleapis.com`              | enabled |
| `monitoring.googleapis.com`           | enabled |
| `certificatemanager.googleapis.com`   | enabled |
| `dns.googleapis.com`                  | enabled |
| `redis.googleapis.com`                | enabled |
| `sqladmin.googleapis.com`             | enabled |

## GKE Cluster Inventory

No GKE clusters were found in `veyviz-qa`.

## Artifact Registry Inventory

One Artifact Registry Docker repository now exists in `veyviz-qa`.

| Repository  | Location      | Format | Mode                | Description             |
| ----------- | ------------- | ------ | ------------------- | ----------------------- |
| `veyviz-qa` | `asia-south1` | DOCKER | STANDARD_REPOSITORY | Veyviz QA Docker images |

## Secret Manager Inventory

Five Secret Manager metadata entries now exist in `veyviz-qa`. They have zero versions. Phase 3K-G added only the approved secret-level IAM bindings for selected QA identities.

| Secret metadata name                 | Replication | Labels                                      | Version count |
| ------------------------------------ | ----------- | ------------------------------------------- | ------------- |
| `veyviz-qa-reports-mongo-uri`        | automatic   | `environment: qa`, `managed-by: phase-3k-e` | 0             |
| `veyviz-qa-reports-mongo-password`   | automatic   | `environment: qa`, `managed-by: phase-3k-e` | 0             |
| `veyviz-qa-internal-service-token`   | automatic   | `environment: qa`, `managed-by: phase-3k-e` | 0             |
| `veyviz-qa-keycloak-admin-bootstrap` | automatic   | `environment: qa`, `managed-by: phase-3k-e` | 0             |
| `veyviz-qa-service-client-ca`        | automatic   | `environment: qa`, `managed-by: phase-3k-e` | 0             |

Access after Phase 3K-G:

| Secret metadata name                 | Access bindings                      |
| ------------------------------------ | ------------------------------------ |
| `veyviz-qa-reports-mongo-uri`        | reports runtime, DB migration runner |
| `veyviz-qa-reports-mongo-password`   | reports runtime, DB migration runner |
| `veyviz-qa-internal-service-token`   | API Gateway runtime                  |
| `veyviz-qa-keycloak-admin-bootstrap` | none                                 |
| `veyviz-qa-service-client-ca`        | none                                 |

## Service Account Inventory

| Email                                                             | Display name                           | Disabled |
| ----------------------------------------------------------------- | -------------------------------------- | -------- |
| `283484529137-compute@developer.gserviceaccount.com`              | Compute Engine default service account | false    |
| `veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com`     | Veyviz QA Reports Runtime              | false    |
| `veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com` | Veyviz QA API Gateway Runtime          | false    |
| `veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com`   | Veyviz QA Validation Runner            | false    |
| `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`       | Veyviz QA Image Builder                | false    |
| `veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com` | Veyviz QA DB Migration Runner          | false    |
| `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`            | Veyviz QA GKE Node Service Account     | false    |

GKE node service account IAM after Phase 3K-Q:

| Service account                                        | Approved IAM                                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com` | project-scoped `roles/container.defaultNodeServiceAccount`; repository-scoped `roles/artifactregistry.reader` on `veyviz-qa` |

## Network Inventory

| Network   | Mode | Routing  | Notes                         |
| --------- | ---- | -------- | ----------------------------- |
| `default` | auto | regional | Default auto-mode VPC exists. |

Default firewall rules exist for ICMP, internal traffic, RDP, and SSH. No reserved addresses were found.

## kubectl Context Safety

Current context is `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`.

Phase 3I did not run any `kubectl apply`, `helm upgrade`, Terraform apply, or deployment command.

## Repo Guardrail Results

| Guardrail                             | Result |
| ------------------------------------- | ------ |
| DB opt-in expansion gate              | passed |
| Reports DB opt-in overlay checker     | passed |
| Manual non-production runbook checker | passed |
| Manual validation runbook checker     | passed |
| Architecture guardrails               | passed |
| Contract guardrails                   | passed |
| Secret hygiene                        | passed |
| Docker build context hygiene          | passed |
| Kustomize render                      | passed |

## Missing Prerequisites Before Reports DB Opt-In Nonprod Validation

- No QA GKE cluster exists.
- Five QA Secret Manager metadata entries exist with approved secret-level IAM access for selected QA identities, but no secret versions or values exist.
- Six dedicated QA Google service accounts now exist, including the QA GKE node service account, but no keys, Kubernetes ServiceAccounts, Workload Identity bindings, or namespace exist.
- The dedicated custom-mode QA VPC `veyviz-qa-vpc` and subnet `veyviz-qa-gke-subnet` now exist, but no QA GKE cluster, firewall hardening, reserved address, Cloud Router, or NAT exists.
- No reserved address exists.

## Next Provisioning Plan

- Prepare a Phase 3J provisioning plan only; do not create resources in Phase 3I.
- Confirm required APIs and explicitly decide whether to enable `cloudresourcemanager.googleapis.com`.
- Design a small cost-controlled QA GKE foundation before any application deployment.
- Create QA Artifact Registry, service accounts, secrets, network controls, and reports DB resources only after approval.
- Run reports DB opt-in non-production validation only after the QA foundation exists.

## Phase 3J Follow-Up

Phase 3J converts this readiness inventory into a plan-only QA GCP foundation provisioning plan. It creates no resources, enables no APIs, performs no deployment, and keeps the project in a not-ready runtime state until a later 3K phase is explicitly approved.

## Phase 3K-A API Baseline Update

Phase 3K-A enabled only `cloudresourcemanager.googleapis.com` in `veyviz-qa`. It created no resources, performed no deployment, changed no production config, changed no service source, and left tenant authorization unchanged.

## Phase 3K-B Artifact Registry Update

Phase 3K-B created only the Docker Artifact Registry repository `veyviz-qa` in `asia-south1`. It did not build or push images, enable APIs, change IAM, create a GKE cluster, create secrets, create database resources, run deployment commands, change production config, change service source, change external contracts, or change tenant authorization.

## Phase 3K-C Service Account IAM Plan Update

Phase 3K-C creates a plan-only service account, IAM, and Workload Identity map. It does not create service accounts, change IAM, create Kubernetes ServiceAccounts, create a namespace, create secrets, create DB resources, build or push images, apply manifests, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization. The current service account inventory still contains only the Compute Engine default service account.

## Phase 3K-D Service Account Creation Update

Phase 3K-D created only the five approved QA Google service accounts: `veyviz-qa-reports-runtime`, `veyviz-qa-api-gateway-runtime`, `veyviz-qa-validation-runner`, `veyviz-qa-image-builder`, and `veyviz-qa-db-migration-runner`. It did not change IAM bindings, create service account keys, create Kubernetes ServiceAccounts, create a namespace, create a GKE cluster, create Secret Manager secrets, create DB resources, build or push images, apply manifests, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-E Secret Manager Metadata Update

Phase 3K-E created only the five approved QA Secret Manager metadata entries: `veyviz-qa-reports-mongo-uri`, `veyviz-qa-reports-mongo-password`, `veyviz-qa-internal-service-token`, `veyviz-qa-keycloak-admin-bootstrap`, and `veyviz-qa-service-client-ca`. It did not create secret versions, store secret values, access secret payloads, change IAM bindings, create service account keys, create Kubernetes ServiceAccounts, create a namespace, create a GKE cluster, create DB resources, build or push images, apply manifests, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-G Secret Access IAM Binding Update

Phase 3K-G applied only the five approved secret-level `roles/secretmanager.secretAccessor` bindings for the reports runtime, API Gateway runtime, and DB migration runner identities. It did not add project-level secret access, Secret Manager Admin, Owner, Editor, image-builder access, validation-runner access, keycloak admin bootstrap access, service-client CA access, secret versions, secret values, service account keys, Kubernetes ServiceAccounts, namespaces, GKE clusters, DB resources, image builds, image pushes, deployments, production config changes, service source changes, external contract changes, or tenant authorization changes.

## Phase 3K-H-PLAN Network And Firewall Planning Update

Phase 3K-H-PLAN records a plan-only QA network and firewall hardening strategy. It documents the current default auto-mode VPC, broad default SSH/RDP/ICMP/internal firewall rules, no reserved addresses, no QA GKE cluster, and the prod-like current kubectl context. It recommends a dedicated custom-mode QA VPC before production-like validation and changes no network, firewall, GKE, deployment, production config, service source, external contract, or tenant authorization state.

## Phase 3K-I-PLAN QA GKE Autopilot Planning Update

Phase 3K-I-PLAN records a plan-only QA GKE Autopilot cluster target for `veyviz-qa`. It documents the recommended cluster `veyviz-qa-gke-asia-south1`, namespace `veyviz-qa`, planned Kubernetes ServiceAccounts, Workload Identity mappings, and the dependency on an approved dedicated custom-mode QA VPC before production-like validation. It creates no cluster, namespace, Kubernetes ServiceAccount, Workload Identity binding, deployment, production config, service source, external contract, or tenant authorization change.

## Phase 3K-J QA Network/Subnet Creation Update

Phase 3K-J created only the dedicated custom-mode QA VPC `veyviz-qa-vpc` and the GKE-ready subnet `veyviz-qa-gke-subnet` in `asia-south1`. The subnet primary range is `10.50.0.0/20`; secondary ranges are `veyviz-qa-gke-pods=10.52.0.0/16` and `veyviz-qa-gke-services=10.53.0.0/20`. It did not create firewall rules, reserved addresses, Cloud Router/NAT resources, GKE clusters, Kubernetes resources, Workload Identity bindings, DB resources, secret versions, images, deployments, production config changes, service source changes, external contract changes, or tenant authorization changes.

## Phase 3K-P GKE Node Service Account Creation Update

Phase 3K-P created only the approved QA GKE node service account `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`. It did not change IAM bindings, create service account keys, create a GKE cluster, fetch cluster credentials, create Kubernetes resources, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Phase 3K-Q GKE Node Service Account IAM Update

Phase 3K-Q granted only the approved minimal IAM to `veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com`: project-scoped `roles/container.defaultNodeServiceAccount` and repository-scoped `roles/artifactregistry.reader` on `veyviz-qa`. It did not grant broad admin roles, Secret Manager access, Artifact Registry write access, create service account keys, create a GKE cluster, fetch cluster credentials, create Kubernetes resources, deploy workloads, change production config, change service source, change external contracts, or alter tenant authorization.

## Cost-Risk Notes

- Billing is enabled, so later provisioning can incur cost.
- Phase 3K-U-STD created the operator-approved QA Standard GKE cluster `veyviz-qa-gke-asia-south1`; it now incurs Standard GKE and Compute Engine node cost until a separate approved teardown phase.
- Phase 3K-V-STD deployed internal-only QA runtime smoke workloads and ClusterIP Services in namespace `veyviz-qa`.
- Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts.
- Phase 3K-X-STD collected the final QA runtime validation evidence pack and recorded the ingress decision as `remain-internal-only-for-now`. It performed no live mutation and created no public Ingress, LoadBalancer Service, NodePort Service, production config change, service source change, external contract change, or tenant semantic change.
- Phase 3K-Y-STD closes the Phase 3 QA runtime foundation as read-only evidence, documentation, and checker work. It confirms Standard GKE, runtime smoke, authenticated reports smoke, tenant-negative smoke, and ClusterIP-only exposure are complete for Phase 3, while public ingress, cleanup, teardown, production promotion, and DB expansion remain separate future approvals.
- No reserved addresses, public Ingress, LoadBalancer Services, NodePort Services, production config changes, service source changes, or external contract changes were observed.
- One QA Docker Artifact Registry repository now exists and can incur storage or request costs if later phases push images.
- Six QA Google service accounts now exist. They have no keys; the QA GKE node service account has only the approved minimal node and image-pull IAM from Phase 3K-Q.
- Five QA Secret Manager metadata entries now exist. They have the Phase 3K-G approved secret-level bindings and zero versions, but future value phases can incur access risk if handled outside the approved secure operator flow.
- Default SSH, RDP, and ICMP firewall rules are broad and should be replaced or locked down before production-like QA exposure.
- The dedicated QA VPC and subnet now exist and can be used by a future approved GKE phase, but no GKE cluster, public load balancer, reserved address, Cloud Router, or NAT exists yet.
- A future QA foundation should use small node pools, explicit regions, and narrow retention defaults.

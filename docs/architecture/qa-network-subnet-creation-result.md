# QA Network Subnet Creation Result

Phase 3K-J creates only the dedicated custom-mode QA VPC `veyviz-qa-vpc` and the GKE-ready subnet `veyviz-qa-gke-subnet`.

## Execution Summary

| Item                           | Result                                |
| ------------------------------ | ------------------------------------- |
| Phase                          | 3K-J                                  |
| Project ID                     | `veyviz-qa`                           |
| Active account                 | `quadbridgeltd@gmail.com`             |
| Active project                 | `veyviz-qa`                           |
| Requested VPC                  | `veyviz-qa-vpc`                       |
| Requested subnet               | `veyviz-qa-gke-subnet`                |
| Region                         | `asia-south1`                         |
| Network mode                   | custom                                |
| Primary CIDR                   | `10.50.0.0/20`                        |
| Pods secondary range           | `veyviz-qa-gke-pods=10.52.0.0/16`     |
| Services secondary range       | `veyviz-qa-gke-services=10.53.0.0/20` |
| VPC existed before             | no                                    |
| Subnet existed before          | no                                    |
| VPC create command executed    | yes                                   |
| Subnet create command executed | yes                                   |
| VPC exists after               | yes                                   |
| Subnet exists after            | yes                                   |
| Secondary ranges exist after   | yes                                   |

Range collision check passed.

The first subnet create attempt failed because PowerShell parsed the comma-separated secondary range argument incorrectly before gcloud received it. No subnet was created by that failed attempt. The final subnet create used the same approved secondary ranges with the argument quoted for PowerShell.

## Created Resources

- VPC: `veyviz-qa-vpc`
- Subnet: `veyviz-qa-gke-subnet`

No other resource type was created.

## After-State

| Item               | State                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Networks           | `default`, `veyviz-qa-vpc`                                                               |
| Subnet count       | 43                                                                                       |
| QA subnet          | `veyviz-qa-gke-subnet` in `asia-south1`                                                  |
| Firewall rules     | `default-allow-icmp`, `default-allow-internal`, `default-allow-rdp`, `default-allow-ssh` |
| Reserved addresses | none                                                                                     |
| Cloud Routers/NAT  | none                                                                                     |
| GKE clusters       | none                                                                                     |
| kubectl context    | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`                   |

## Guardrail Statements

No firewall rule changed.

Default network was not modified.

Default firewall rules were not modified.

No reserved address was created.

No Cloud Router or NAT was created.

No GKE cluster was created.

No Kubernetes resource was created.

No Workload Identity binding was created.

No service account was created.

No IAM binding was changed.

No secret was created.

No secret version was created.

No database resource was created.

No image build or push occurred.

No deploy/apply occurred.

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No NATS or service mesh was added.

## QA Readiness Summary

The QA project now has a dedicated custom-mode VPC and one GKE-ready subnet with the approved secondary ranges. This satisfies the network/subnet dependency for the future QA GKE Autopilot cluster plan, but it does not approve cluster creation.

The project still has no QA GKE cluster, Kubernetes namespace, Kubernetes ServiceAccount, Workload Identity binding, reserved address, Cloud Router, NAT, DB resource, secret version, image build, image push, or deployment.

External AI/service-client/mTLS/Redis contracts remain unchanged, and tenant/cell/service-client/connector/camera/agent/zone/site semantics remain unchanged.
